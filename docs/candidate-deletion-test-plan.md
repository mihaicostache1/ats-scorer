# Candidate deletion test plan (for B-21)

**Owner:** ML/DevOps lead (L-22) · **Reviewer:** backend developer (B-21) · **Status:** draft v1, 2026-11-29

This plan lists every place where data about a candidate can end up, what must be true after an admin deletes that candidate (US-17), and the test that proves it. B-21 implements and tests deletion against this list. If B-21 finds a place that is not listed here, add it in the same PR.

It is based on `main` at `527eda6`: models in `api/app/models/`, migrations `001` to `012`, the existing endpoint `DELETE /api/v1/candidates/{id}` ([candidates.py](../api/app/api/v1/endpoints/candidates.py)), and [ADR 001](candidate_deletion_decision.md). Checklist items covered: [privacy-ethics-checklist.md §4](privacy-ethics-checklist.md#4-retention-and-deletion).

## What "deleted" means

After `DELETE /candidates/{id}` returns 204:

1. No row in any table contains the candidate's personal data, CV text, data derived from the CV (parsed fields, embeddings, scores, explanations), or anything recruiters wrote about them (rejection reasons, stage-change reasons).
2. No stored file contains their CV.
3. What may remain is **only the candidate's UUID**, in audit events and as a foreign key that was set to NULL, plus counts and field names. No name, email, phone, location, filename, CV text or free text.
4. Data in other candidates, other organizations and the job itself is unchanged.
5. Anything outside the system's control (backups, provider logs) expires on a documented schedule.

## How to test

Use one fixture for every test in this plan: **a fully loaded candidate** with distinctive values that are easy to search for, for example name `Zelda Quintrell-Marsh`, email `zelda.qm.deltest@example.com`, phone `+40 799 000 111`, and a CV whose text contains the marker `DELTEST-7c1f`. The candidate has:

- two applications on two jobs, one moved through two stages with a free-text reason, one rejected with a `rejection_reason`;
- two uploaded CVs (one parsed, one failed with an `error_message`), with the filename `Zelda_Quintrell-Marsh_CV.pdf`;
- a corrected parsed profile (`parsed_data` differs from `parsed_data_original`);
- an embedding and `embedding_name_aliases`;
- a current and a superseded `application_scores` row with an explanation, and a legacy `scores` row;
- a `consent_records` row (inserted directly; no endpoint writes one yet).

Next to them, a **control candidate** in the same org and one in **another org** with the same email. After deletion, their data must be untouched.

The **leak sweep** (test D-20) searches the whole database for the distinctive values: every `text`, `varchar` and `jsonb` column of every table, found through `information_schema.columns`, so a column added later is covered without changing the test.

## Inventory

Status: **covered** = an existing test proves it · **partial** = some of it is tested · **to add** = no test yet · **gap** = the code does not do it yet.

### Database rows

| # | Where | Candidate data held | How it goes today | Expected after deletion | Test | Status |
|---|---|---|---|---|---|---|
| D-1 | `candidates` | `full_name`, `email`, `phone`, `location`, `raw_text`, `parsed_data`, `parsed_data_original`, `protected_attributes`, `consent_given_at`, `cv_file_path` | `db.delete(candidate)` | Row gone | `test_delete_candidate` | covered |
| D-2 | `candidates.embedding` (vector 384) and the HNSW index `idx_candidates_embedding_hnsw` | CV embedding, `embedding_name_aliases`, `embedding_model_version` | Goes with the row. Index entries are marked dead and physically removed by (auto)vacuum | A nearest-neighbour query with the deleted vector does not return the candidate's ID. Only the row going is tested; vacuum is documented, not tested | Query `ORDER BY embedding <=> :deleted_vector LIMIT 5` before and after | to add |
| D-3 | `applications` | `rejection_reason` (free text a recruiter wrote), stage, dates | ORM cascade and FK `ON DELETE CASCADE` | All of the candidate's applications gone, the control's kept | `test_delete_candidate` | covered |
| D-4 | `application_stage_history` | `reason` (free text), `overall_score` and `model_version` shown at the time | FK cascade from `applications` | Gone | `test_delete_candidate` | covered |
| D-5 | `application_scores` | `score`, `band`, `explanation` (includes `cv_phrase`, the CV's own wording for each matched skill), `inputs_hash` | FK cascade from `applications` on `(org_id, id)` | Current **and** superseded rows gone | Count by application ID before and after | to add |
| D-6 | `scores` (legacy table) | Component scores, `component_breakdown` | FK cascade on `candidate_id` and `application_id` | Gone | Count by candidate ID | to add |
| D-7 | `cv_documents` | `extracted_text` (full CV text), `original_filename` (often holds the name), `sha256`, `error_message`, `storage_key` | ORM cascade | All rows gone | Count by candidate ID | partial (files tested, rows not asserted) |
| D-8 | `consent_records` | `candidate_email_hash`, `ip_address`, `user_agent`, `notes` (free text) | FK `SET NULL`. The other columns are **kept** | **Decide in review**, see Q1. Proposed: keep `candidate_email_hash`, `consent_type`, `status` and the dates; set `ip_address`, `user_agent` and `notes` to NULL | Row has `candidate_id IS NULL` and no PII columns | gap |
| D-9 | `audit_events` | `target_id` = candidate UUID. `details` hold IDs, counts and field names (`changed_fields`, `has_reason`, `size_bytes`, `error_code`). `ip_address` and `user_agent` are the **recruiter's** | Kept by design | Events remain. None contains a distinctive value. The `delete_candidate` event has the admin's `user_id` and counts only | `test_delete_candidate` checks the delete event. The leak sweep (D-20) checks the rest | partial |
| D-10 | Duplicate warnings (computed from `candidates` per request, no table) | Matches on email or name | Nothing stored | A deleted candidate is never suggested as a duplicate | `test_suggestions_reflect_corrections_and_deletion_without_stale_ids` | covered |
| D-11 | `jobs`, `pipeline_stages`, `users`, `user_invitations`, `organizations` | None about candidates | Not touched | Job, its embedding and its other applications unchanged | `test_delete_candidate` (job still readable) | covered |
| D-20 | **Leak sweep** over every text, varchar and jsonb column | Anything missed above | n/a | No match for the name, email, phone, filename or `DELTEST-7c1f` | New test | to add |

### Files

| # | Where | Candidate data held | How it goes today | Expected after deletion | Test | Status |
|---|---|---|---|---|---|---|
| F-1 | CV files in storage (`LocalDiskStorage` under `STORAGE_LOCAL_DIR`, key from `cv_documents.storage_key`) | The original PDF | `storage.delete(key)` for each document, **after** the commit | Every file gone, the control's still there | `test_deleting_a_candidate_removes_their_cv_files` | covered |
| F-2 | A file whose delete fails (disk error, permission) | The PDF stays on disk with no row pointing to it | The error is logged and the request still returns 204 | Orphaned files are found and removed later. See Q2 | Make `storage.delete` raise: response is 204, the error is logged with IDs only, and the sweep removes the file | gap |
| F-3 | `candidates.cv_file_path` (legacy column) | A path to a file | Not used by any code; files are under `cv_documents` | Confirm nothing writes to it, then drop it in a migration or leave it out of scope | `grep` in review | to add |
| F-4 | Temporary files during OCR or extraction | CV images or text | `grep` finds no `tempfile` use in `api/app`. Tesseract and pdf libraries work in memory | Nothing written outside storage | Review only. Re-check whenever OCR changes | covered (by review) |
| F-5 | Staging (Render): local disk without a persistent volume | Uploaded PDFs | Lost on every deploy ([staging-deploy.md](staging-deploy.md)) | n/a, synthetic data only | n/a | n/a |

### Queues and caches

| # | Where | Candidate data held | How it goes today | Expected after deletion | Test | Status |
|---|---|---|---|---|---|---|
| Q-1 | Redis (Arq) job `extract_cv_text` | Argument is `cv_document_id` only. `keep_result=0`, so no results are stored | A job for a deleted document finds no row and stops | No output stored, no error loop | `test_deletion_during_parse_does_not_store_output` | covered |
| Q-2 | Redis (Arq) job `score_job` | Arguments are `org_id`, `job_id` and `model_version` | Scores the job's current applications | A job running while the candidate is deleted does not recreate `application_scores` for them, and does not fail the whole job | Delete between loading applications and publishing scores | to add |
| Q-3 | Redis (Arq) periodic job `embed_pending` | Reads candidates from the database. No candidate data in Redis | Embeds rows that are waiting | A candidate deleted mid-batch: the update affects 0 rows, no vector is written anywhere, the batch goes on | Delete between `embed_batch` and the write | to add |
| Q-4 | In-process caches (`lru_cache` and `cache` in `cv_parser.py` and `embedding_pipeline.py`) | Loaded models only, not candidate data | n/a | Still no candidate data | Review: the cached functions take no arguments | covered (by review) |
| Q-5 | Browser | Candidate JSON in memory. No `localStorage` use except theme and the dev-only labeling tool (synthetic data, not shipped). CV downloads send `Cache-Control: private, no-store` | Responses to candidate endpoints carry no cache header | After deletion, the profile page shows "not found" and the list no longer shows the candidate. Proposed: send `Cache-Control: no-store` on every `/candidates*` and `/applications*` response | API test for the header | gap (header) |

### Logs

| # | Where | Candidate data held | How it goes today | Expected | Test | Status |
|---|---|---|---|---|---|---|
| L-1 | API and worker application logs (stdout) | IDs only (`candidate=%s`, `cv_document=%s`, `application_id=%s`). Failed logins log the **user's** email, not a candidate's | n/a | Over the whole lifecycle in the fixture (create, upload, parse, correct, score, reject, delete), no log line contains a distinctive value | `caplog` over the full flow | to add |
| L-2 | Tracebacks from `logger.exception` | Stack only. Python does not print local variables by default | n/a | Same as L-1. If an error reporter (Sentry or similar) is added, turn off sending local variables and request bodies | Covered by L-1 | to add |
| L-3 | `cv_documents.error_message` | Extraction error text, which could quote CV content | Stored in the row, which is deleted (D-7) | Gone with the row. Never copied into logs or audit events | D-7 and L-1 | to add |
| L-4 | Uvicorn access logs | URL paths with UUIDs. Candidate search is a query parameter (`GET /candidates?search=`), so **a name or email typed into the search appears in the access log** | n/a | Decide in review, see Q3 | Review | gap |
| L-5 | Hosting logs: Render (API), Supabase (Postgres) | Whatever L-1 and L-4 write, plus Postgres logs (slow queries can include parameter values) | Kept by the provider | Retention written down in the [notice](candidate-notice-template.md) (`{{BACKUP_RETENTION}}`) and in staging-deploy.md, from the providers' current docs | Documentation | to add |

### Backups and copies outside the system

| # | Where | Candidate data held | Expected | Test | Status |
|---|---|---|---|---|---|
| B-1 | Supabase backups (depend on the plan; check the current one) | Full database copy, including the deleted candidate until the backup expires | Backups are not edited. Their retention is documented. If one is restored, deletions made since it was taken are applied again before the system is used. See Q4 | Documentation and a restore runbook | gap |
| B-2 | Local developer databases (Docker volume), `make seed`, `ml/` data, CI database `ats_test` | Synthetic data only | No real data, ever (checklist §7) | n/a | n/a |
| B-3 | Exports a user downloaded (US-18, not built yet) | Whatever was exported | Outside the system. The export screen should say so | When US-18 is built | n/a |

## Test cases for B-21

The "to add" rows above, as tests. Each runs against the fixture from [How to test](#how-to-test).

1. **D-20 leak sweep** (the most important one): delete the candidate, then search every text, varchar and jsonb column for each distinctive value. Expect no match. Run it with the control candidates present, to show the sweep can find them (a sweep that finds nothing at all proves nothing).
2. **D-2 embedding:** a nearest-neighbour query with the deleted vector does not return the candidate.
3. **D-5, D-6, D-7 counts:** `application_scores` (current and superseded), `scores` and `cv_documents` have no row for the candidate's applications or ID.
4. **D-8 consent record:** after Q1 is decided, the row has `candidate_id IS NULL` and only the columns that were agreed to keep.
5. **D-9 audit events:** every event about the candidate is still there, with its UUID, and none holds a distinctive value. A new `delete_candidate` event exists with the admin's `user_id`.
6. **F-2 failed file delete:** 204, error logged with IDs only, then removed by the sweep (or recorded for it).
7. **Q-2 and Q-3 races:** scoring and embedding jobs that overlap a deletion write nothing for the candidate and do not fail for the other candidates.
8. **Q-5 header:** candidate and application responses send `Cache-Control: no-store`.
9. **L-1 logs:** `caplog` over the full flow holds no distinctive value.
10. **Isolation:** deleting from org A with the same email as a candidate in org B leaves org B's candidate, files and scores untouched. Deleting another org's candidate returns 404. Recruiters and viewers get 403.
11. **Idempotence:** a second delete returns 404 and writes no second `delete_candidate` event. Already covered by `test_delete_candidate`; keep it when the test is extended.

## Questions for the backend review

- **Q1. Consent records.** ADR 001 keeps a SHA-256 of the email so consent can be shown later. A plain SHA-256 of an email can be reversed by guessing likely emails, so it is pseudonymous data, not anonymous. Options: keep it as the ADR says (and say so in the notice), use an HMAC with a server-side key, or delete the row. `ip_address`, `user_agent` and `notes` should go in every option.
- **Q2. Orphaned files.** Keep the after-commit order (correct: a failed commit must not leave rows without files). Add either a periodic sweep that deletes storage keys with no `cv_documents` row, or a small "pending file deletes" table that a retry job drains. Which one?
- **Q3. Search terms in access logs.** Options: switch candidate search to a request body, filter `search=` out of the access log, or accept it and document a short log retention.
- **Q4. Restores.** After a restore, how do we know which candidates to delete again? The `delete_candidate` audit events are restored too, and miss every deletion made after the backup. One option is a list of deleted candidate IDs kept outside the database (IDs only, no PII).
- **Q5. Anonymize instead of delete?** `candidates.is_anonymized` exists, but nothing uses it. US-19 (retention) may want anonymization. Out of scope for B-21 unless decided otherwise.

## Sign-off

| Role | Name | Date | Notes |
|---|---|---|---|
| Backend developer (B-21) | | | |
| ML/DevOps lead (L-22) | | | |
