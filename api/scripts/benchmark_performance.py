"""Measure ranking, B-22 rescoring, uploads and pgvector on a disposable migrated database."""

import argparse
import asyncio
import json
import math
import uuid
from collections import Counter
from pathlib import Path
from statistics import median
from tempfile import TemporaryDirectory
from time import perf_counter

from ats_scoring import EMBEDDING_MODEL_VERSION
from httpx import ASGITransport, AsyncClient
from sqlalchemy import event, select, text, update

from app.core.config import settings
from app.core.security import create_access_token
from app.db.session import SessionLocal, engine
from app.main import app
from app.models.candidate import Candidate
from app.models.job import Job
from app.models.job_rescore import JobRescore
from app.models.organization import Organization
from app.models.user import User
from app.services.pipeline_service import seed_default_stages
from app.services.rescoring import rescore_pending
from app.services.scoring_pipeline import score_job_applications

SIZE = 10_000
SLUG = "synthetic-b31"
VECTOR = [1.0] + [0.0] * 383

_SEED = """
WITH profiles AS (
    SELECT n, md5(:slug || n) AS seed,
           (ARRAY['Python', 'SQL', 'Docker', 'Rust', 'Go'])[1 + n % 5] AS skill
    FROM generate_series(1, :size) AS n
), inputs AS (
    SELECT n, left(seed, 8) || ' ' || right(seed, 8) AS name,
           seed || '@example.test' AS email, skill,
           ARRAY(SELECT random() + CASE WHEN axis = 1 + n % 8 THEN 2 ELSE 0 END
                 FROM generate_series(1, 384) AS axis)::vector AS embedding
    FROM profiles
)
INSERT INTO candidates (
    id, org_id, full_name, email, parsed_data, parsed_data_original,
    embedding, embedding_model_version, embedding_ready
)
SELECT md5(:slug || n || 'candidate')::uuid, :org_id, name, email,
       profile, profile, embedding, :embedding_version, true
FROM inputs CROSS JOIN LATERAL (
    SELECT jsonb_build_object(
        'schema_version', '1.1', 'source', 'parser',
        'contact', jsonb_build_object('name', name, 'email', email),
        'headline', 'Software Engineer',
        'summary', 'Built and maintained ' || skill || ' services.',
        'experience_years', n % 12,
        'skills', jsonb_build_array(jsonb_build_object('raw', skill, 'normalized', skill)),
        'confidence', jsonb_build_object('/skills/0/raw', 1.0)
    ) AS profile
) AS parsed
"""


def seed(reuse: bool) -> tuple[uuid.UUID, uuid.UUID, uuid.UUID]:
    with SessionLocal.begin() as db:
        org = db.scalar(select(Organization).where(Organization.slug == SLUG))
        if org is not None:
            if not reuse:
                raise ValueError(f"{SLUG} already exists. Pass --reuse for the benchmark fixture.")
            return (
                org.id,
                db.scalars(select(User.id).where(User.org_id == org.id)).one(),
                db.scalars(select(Job.id).where(Job.org_id == org.id)).one(),
            )
        org = Organization(name="Synthetic Performance Fixture", slug=SLUG)
        db.add(org)
        db.flush()
        user = User(
            org_id=org.id,
            role="admin",
            email="benchmark@example.test",
            full_name="Benchmark Admin",
            # Bandit B106: a placeholder, not an Argon2 hash, so no password signs in as this user.
            hashed_password="unused",  # nosec B106,
        )
        job = Job(
            org_id=org.id,
            title="Software Engineer",
            description="Build Python and SQL backend services",
            status="open",
            required_skills=["Python"],
            preferred_skills=["SQL"],
            min_experience_years=2,
            embedding=VECTOR,
            embedding_model_version=EMBEDDING_MODEL_VERSION,
        )
        db.add_all([user, job])
        stages = seed_default_stages(db, org.id)
        db.flush()
        applied = next(stage for stage in stages if stage.stage_type == "applied")
        db.execute(text("SELECT setseed(0.31)"))
        db.execute(
            text(_SEED),
            {
                "slug": SLUG,
                "size": SIZE,
                "org_id": org.id,
                "embedding_version": EMBEDDING_MODEL_VERSION,
            },
        )
        db.execute(
            text("""
                INSERT INTO applications (id, org_id, job_id, candidate_id, stage_id, applied_at)
                SELECT gen_random_uuid(), org_id, :job_id, id, :stage_id,
                       now() - row_number() OVER (ORDER BY id) * interval '1 second'
                FROM candidates WHERE org_id = :org_id
            """),
            {"job_id": job.id, "stage_id": applied.id, "org_id": org.id},
        )
        db.execute(
            text("""
                INSERT INTO cv_documents (
                    id, org_id, candidate_id, storage_key, original_filename, content_type,
                    size_bytes, sha256, status, created_at
                )
                SELECT gen_random_uuid(), org_id, id, 'synthetic/' || id || '/' || revision,
                       'synthetic.pdf', 'application/pdf', 2000, repeat('0', 64), 'parsed',
                       now() - revision * interval '1 day'
                FROM candidates CROSS JOIN generate_series(1, 3) AS revision WHERE org_id = :org_id
            """),
            {"org_id": org.id},
        )
        return org.id, user.id, job.id


def summarize_plan(plan: dict) -> dict:
    def nodes(node: dict) -> list:
        current = {
            key: node[key]
            for key in (
                "Node Type",
                "Relation Name",
                "Index Name",
                "Actual Rows",
                "Actual Loops",
                "Sort Method",
                "Rows Removed by Filter",
            )
            if key in node
        }
        return [current, *[item for child in node.get("Plans", []) for item in nodes(child)]]

    return {
        "ms": plan["Execution Time"],
        "shared_hit_blocks": plan["Plan"]["Shared Hit Blocks"],
        "shared_read_blocks": plan["Plan"]["Shared Read Blocks"],
        "nodes": nodes(plan["Plan"]),
    }


def timings(values: list[float]) -> dict:
    return {
        "p50_ms": round(median(values) * 1000, 2),
        "p95_ms": round(sorted(values)[math.ceil(len(values) * 0.95) - 1] * 1000, 2),
    }


def analyze(conn, sql: str, params: dict) -> dict:
    value = conn.exec_driver_sql(
        "EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) " + sql, params
    ).scalar_one()
    return summarize_plan(value[0])


def vector_benchmark(org_id: uuid.UUID) -> dict:
    base = """
        SELECT id FROM candidates
        WHERE org_id = %(org)s AND id <> %(source)s
          AND embedding_model_version = %(version)s AND embedding IS NOT NULL
          AND vector_norm(embedding) > 0
        ORDER BY {order} LIMIT 50
    """
    distance = "embedding <=> %(embedding)s::vector"
    with engine.begin() as conn:
        sources = conn.execute(
            text(
                "SELECT id, embedding::text FROM candidates WHERE org_id = :org ORDER BY id LIMIT 8"
            ),
            {"org": org_id},
        ).all()
        params = [
            {
                "org": org_id,
                "source": source,
                "version": EMBEDDING_MODEL_VERSION,
                "embedding": embedding,
            }
            for source, embedding in sources
        ]
        exact_sql = base.format(order=f"({distance}) + 0, id")
        exact = [set(conn.exec_driver_sql(exact_sql, values).scalars()) for values in params]
        results = {
            "postgresql": conn.exec_driver_sql("SHOW server_version").scalar_one(),
            "pgvector": conn.execute(
                text("SELECT extversion FROM pg_extension WHERE extname='vector'")
            ).scalar_one(),
            "exact": analyze(conn, exact_sql, params[0]),
        }
        sql = base.format(order=f"{distance}, id")
        for ef, scan in (
            (40, "off"),
            (40, "strict_order"),
            (80, "strict_order"),
            (120, "strict_order"),
            (200, "strict_order"),
        ):
            conn.execute(text(f"SET LOCAL hnsw.ef_search = {ef}"))
            conn.execute(text(f"SET LOCAL hnsw.iterative_scan = '{scan}'"))
            approximate = [set(conn.exec_driver_sql(sql, values).scalars()) for values in params]
            hits = sum(
                len(expected & actual) for expected, actual in zip(exact, approximate, strict=True)
            )
            results[f"ef_search_{ef}_{scan}"] = {
                "mean_recall_at_50": hits / sum(map(len, exact)),
                "minimum_rows": min(map(len, approximate)),
                **analyze(conn, sql, params[0]),
            }
        return results


async def benchmark(org: uuid.UUID, user: uuid.UUID, job: uuid.UUID, uploads: int) -> dict:
    measurements: dict = {}
    statements: dict = {}
    counts: Counter = Counter()
    phase = ""

    def capture(conn, cursor, statement, params, context, executemany):
        if not phase:
            return
        verb = statement.lstrip().split()[0].upper()
        counts[phase, verb] += 1
        if verb == "SELECT":
            if "FROM applications JOIN jobs" in statement:
                statements.setdefault("rank", (statement, params))
            if "FROM applications JOIN candidates" in statement:
                statements.setdefault("rescore_inputs", (statement, params))
            if "sum(cv_documents.size_bytes)" in statement:
                statements.setdefault("upload_quota", (statement, params))

    token = create_access_token(str(user), str(org), "admin")
    event.listen(engine, "before_cursor_execute", capture)
    try:
        async with AsyncClient(
            transport=ASGITransport(app=app),
            base_url="http://benchmark/api/v1",
            headers={"Origin": "http://benchmark"},
            cookies={settings.ACCESS_COOKIE_NAME: token},
        ) as client:
            for page in (1, 200):
                url = f"/jobs/{job}/ranked-candidates?per_page=50&ranked_page={page}"
                (await client.get(url)).raise_for_status()
                phase = f"rank_{page}"
                samples = []
                for _ in range(12):
                    start = perf_counter()
                    response = (await client.get(url)).raise_for_status()
                    samples.append(perf_counter() - start)
                    assert response.json()["ranked"]["pagination"]["total_items"] == SIZE
                measurements[phase] = timings(samples)
                phase = ""

            with SessionLocal() as db:
                current = db.get(Job, job).min_experience_years
            (
                await client.patch(
                    f"/jobs/{job}", json={"min_experience_years": 3 if current == 2 else 2}
                )
            ).raise_for_status()
            with SessionLocal.begin() as db:
                db.execute(
                    update(JobRescore)
                    .where(JobRescore.job_id == job)
                    .values(run_after=text("now()"))
                )
            phase = "rescore"
            start = perf_counter()
            assert await rescore_pending({"sessions": SessionLocal}) == SIZE
            measurements["rescore_seconds"] = round(perf_counter() - start, 3)
            phase = ""

            if uploads:
                settings.UPLOAD_IP_RATE_LIMIT = settings.UPLOAD_USER_RATE_LIMIT = "100000/minute"
                pdf = (
                    Path(__file__).parents[1] / "tests" / "fixtures" / "cvs" / "C001.pdf"
                ).read_bytes()
                with SessionLocal() as db:
                    ids = db.scalars(
                        select(Candidate.id)
                        .where(Candidate.org_id == org)
                        .order_by(Candidate.id)
                        .limit(uploads)
                    ).all()
                semaphore = asyncio.Semaphore(4)
                uploaded = []
                samples = []

                async def upload(candidate_id: uuid.UUID) -> None:
                    async with semaphore:
                        start = perf_counter()
                        response = (
                            await client.post(
                                f"/candidates/{candidate_id}/cv",
                                files={"file": ("synthetic.pdf", pdf, "application/pdf")},
                            )
                        ).raise_for_status()
                        samples.append(perf_counter() - start)
                        assert response.json()["status"] == "queued"
                        uploaded.append(uuid.UUID(response.json()["id"]))

                try:
                    phase = "upload"
                    start = perf_counter()
                    await asyncio.gather(*(upload(id_) for id_ in ids))
                    measurements["upload"] = {
                        **timings(samples),
                        "requests": len(uploaded),
                        "pdf_bytes": len(pdf),
                        "per_second": round(len(uploaded) / (perf_counter() - start), 2),
                    }
                finally:
                    phase = ""
                    with SessionLocal.begin() as db:
                        db.execute(
                            text("DELETE FROM cv_documents WHERE id = ANY(:ids)"), {"ids": uploaded}
                        )
    finally:
        event.remove(engine, "before_cursor_execute", capture)

    with engine.connect() as conn:
        measurements["plans"] = {name: analyze(conn, *query) for name, query in statements.items()}
    measurements["sql_calls"] = {f"{name}:{verb}": count for (name, verb), count in counts.items()}
    return measurements


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--reuse", action="store_true", help="Reuse the synthetic benchmark tenant."
    )
    parser.add_argument("--uploads", type=int, default=120, help="Record this many PDF uploads.")
    args = parser.parse_args()
    if not 0 <= args.uploads <= SIZE:
        parser.error(f"--uploads must be between 0 and {SIZE}")
    org, user, job = seed(args.reuse)
    if not args.reuse:
        assert score_job_applications(SessionLocal, org, job) == SIZE
    with engine.connect().execution_options(isolation_level="AUTOCOMMIT") as conn:
        conn.exec_driver_sql("ANALYZE")
    with TemporaryDirectory(prefix="ats-b31-") as directory:
        settings.STORAGE_LOCAL_DIR = directory
        results = asyncio.run(benchmark(org, user, job, args.uploads))
    results["vector"] = vector_benchmark(org)
    print(json.dumps(results, indent=2))


if __name__ == "__main__":
    main()
