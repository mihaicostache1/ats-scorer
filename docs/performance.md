# B-31 performance at 10,000 candidates

## Workload and reproduction

The benchmark seeds one organization with 10,000 synthetic parsed CVs, 10,000 applications on one open job, three historical CV document records per candidate, and 384-dimensional synthetic vectors with the current embedding metadata. Seeding writes the parsed JSON and vectors directly. The harness scores the job before measuring ranked reads.

The API requests run through FastAPI using HTTPX's ASGI transport. PostgreSQL 17.11, pgvector 0.8.7, and Redis 7 run in Docker Desktop on an Apple M5 MacBook Pro with 24 GB RAM. Both runs use warmed caches and fresh, identically sized datasets. The baseline uses commit `518a4a2`.

- **Ranking** measures 12 sequential requests each for pages 1 and 200 at 50 ranked results per page, after a warmup request for each page. The benchmark checks the total of 10,000 ranked outcomes.
- **Rescoring** edits minimum experience through the job endpoint and executes the B-22 worker against the resulting durable request. Latency covers claim, inference, publication of all 10,000 outcomes, and queue completion. The harness makes the request due immediately, so the five-second debounce is outside the measurement.
- **Upload** posts 120 copies of a 5,075-byte synthetic PDF to distinct candidates with four requests in flight. It measures API acceptance, quota checks, local storage, duplicate checks, and Redis enqueue. Extraction and OCR run downstream. The harness raises rate limits in its own process to measure capacity.
- **Vector search** compares the top 50 results for eight source vectors against exact cosine search, using the same scope filters and UUID tie-break as the endpoint.

From `api/`, point `DATABASE_URL` and `DATABASE_MIGRATION_URL` at a disposable PostgreSQL database with pgvector available and `REDIS_URL` at disposable Redis. Run the migrations and benchmark:

```bash
alembic upgrade head
python -m scripts.benchmark_performance
```

The script prints timings, SQL call counts, recall, and summaries from `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)`. Pass `--reuse` to repeat on the synthetic tenant, or `--uploads 0` to skip uploads. For a baseline comparison, run the same harness against the baseline checkout with a fresh database.

## Results and targets

The targets below are provisional until the lead confirms them. Latencies are client-observed except for B-22 worker time. The 12-sample ranking p95 is the slowest observed request for each page.

| Metric | Baseline | Tuned | Provisional target |
|---|---:|---:|---|
| Ranked page 1 p50 / p95 | 1,734 / 1,812 ms | 569 / 611 ms | p95 ≤ 750 ms |
| Ranked page 200 p50 / p95 | 1,732 / 1,801 ms | 568 / 603 ms | p95 ≤ 750 ms |
| B-22 processing for 10,000 applications | 11.63 s | 6.82 s | ≤ 10 s |
| Accepted and queued PDF uploads | 9.29/s | 14.75/s | ≥ 15/s |
| Upload p50 / p95 | 425 / 517 ms | 264 / 337 ms | p95 ≤ 400 ms |

Upload throughput was 0.25 uploads/s below the proposed target in this run.

## PostgreSQL plans

The harness replays the captured SELECTs with `EXPLAIN ANALYZE`. Server execution time excludes result transfer, fingerprint comparison in Python, and serialization of the API response.

| Query | Baseline | Tuned | Plan change |
|---|---:|---:|---|
| Ranking outcomes | 96.3 ms | 109.4 ms | The covering index eliminates 10,000 per-candidate sorts. PostgreSQL now fingerprints eligible vectors, reducing data transfer and Python work. |
| B-22 input read | 43.5 ms | 24.9 ms | The same index changed the latest CV status subplan from a three-row index scan and sort to a one-row index-only scan. |
| Upload quota | 3.8 ms | 3.2 ms | The partial index removed the scan of 10,000 candidates for legacy paths. The sum still reads the 30,000 CV document records. |

Each ranking request used three SELECTs including authentication and the job lookup, on both pages and in both runs. The worker's SQLAlchemy statement executions went from 10,001 UPDATEs and 10 INSERT batches to two UPDATEs and one bulk INSERT call. The upload path used seven SELECTs and two INSERTs per request in both runs.

## HNSW

| Search settings | Smallest result count across eight queries | Mean recall@50 | Representative execution |
|---|---:|---:|---:|
| Exact cosine | 50 | 100% | 16.26 ms |
| `ef_search=40`, iterative scan off | 39 | 78.0% | 0.34 ms |
| `ef_search=40`, strict iterative scan | 50 | 96.0% | 0.47 ms |
| `ef_search=80`, strict iterative scan | 50 | 96.3% | 0.42 ms |
| `ef_search=120`, strict iterative scan | 50 | 98.0% | 0.50 ms |
| `ef_search=200`, strict iterative scan | 50 | 98.5% | 16.27 ms |

The similar-candidates endpoint uses `ef_search=120` and `strict_order` for its transaction. The representative query retained the HNSW index at 120 and chose a sequential scan at 200. Graph build parameters stay at the pgvector defaults.

## Implementation notes

- The ranked-list query sends job and candidate vector fingerprints for newly stored scores. It compares the score's input fingerprint and active model before ranking it. Existing scores retain their original fingerprint encoding until a rescore publishes a replacement.
- The latest-CV covering index supports the status lookup shared by ranking and rescoring. The partial legacy-keys index supports checking storage quota on organizations with legacy CV paths.
- B-22 flips the current flags in one update and inserts the new outcomes in bulk under the existing publication locks. The upload duplicate check reads scalar contact fields and normalizes identical name, email, and phone values once per candidate.
- Ranking applies pagination after checking freshness and building all three groups. The early and deep pages have comparable costs, so the API keeps numbered pagination and exact totals.
