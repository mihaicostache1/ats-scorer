# Candidate deletion test plan (for B-21)

**Owner:** ML/DevOps lead (L-22) · **Reviewer:** backend developer (B-21) · **Status:** draft v2, 2026-12-01, updated with the B-21 results

This plan lists every place where data about a candidate can end up, what must be true after an admin deletes that candidate (US-17), and the test that proves it. B-21 implements and tests deletion against this list. If B-21 finds a place that is not listed here, add it in the same PR.

v1 was based on `main` at `527eda6` (migrations `001` to `012`). v2 records what B-21 delivered in PR #67 (commit `102541e`, migrations up to `014_candidate_deletions`), the decisions it made on the review questions, and the points still open from its review. Other sources: [ADR 001](candidate_deletion_decision.md), the endpoint in [candidates.py](../api/app/api/v1/endpoints/candidates.py) and the cleanup service in [candidate_deletion.py](../api/app/services/candidate_deletion.py). Checklist items covered: [privacy-ethics-checklist.md §4](privacy-ethics-checklist.md#4-retention-and-deletion).

## How deletion works after B-21

1. `DELETE /api/v1/candidates/{id}` (admin only) removes every database row about the candidate **in one transaction**. In the same transaction it detaches the consent record, pseudonymizes related audit events and saves the candidate's storage keys in a `candidate_deletions` row (the deletion receipt).
2. A worker job, `purge_candidate_files`, runs every 20 seconds and deletes the files listed on due receipts. If a file cannot be deleted, it retries only the files that remain, after 1 minute and then after 2 minutes. After 3 failed attempts the receipt is marked `failed`.
3. Responses:
   - `202 Accepted`: the database rows are gone and file cleanup is pending. The body is the receipt (`id`, `status`, `attempts`, `next_attempt_at`) and the `Location` header points to `GET /candidates/{id}/deletion`.
   - `204 No Content`: the candidate had no files, so deletion is complete.
   - Repeating the request while cleanup is pending returns the same receipt. Repeating it after `failed` starts a new round of cleanup on the same receipt. Repeating it after `completed` returns `404`.

## What "deleted" means

After `DELETE /candidates/{id}` returns 204, or returns 202 and the receipt reaches `completed`:

1. No row in any table contains the candidate's personal data, CV text, data derived from the CV (parsed fields, embeddings, scores, explanations), or anything recruiters wrote about them (rejection reasons, stage-change reasons and notes). This is already true when the 202 is returned.
2. No stored file contains their CV.
3. What may remain is **only the candidate's UUID**, in audit events, the consent record's former link (now NULL) and the deletion receipt, plus counts. No name, email, phone, location, filename, CV text or free text.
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

**B-21 result:** `test_delete_candidate` in `api/tests/test_candidates.py` builds this fixture through the real endpoints and workers: CV upload, extraction (one failing with the marker in its error), parsing, profile correction, scoring twice, three stage moves with the marker as the note, and a consent row. It then runs the sweep before deletion, to prove the sweep finds every value, and again after the receipt completes.

## Inventory

Status: **covered** = a test proves it (test names refer to PR #67 unless marked otherwise) · **covered (by review)** = checked by reading the code · **partial** = some of it is tested · **open** = raised in the #67 review and not resolved yet · **to add** = no test yet · **gap** = the code does not do it yet.

### Database rows

| # | Where | Candidate data held | How it goes after B-21 | Expected after deletion | Test | Status |
|---|---|---|---|---|---|---|
| D-1 | `candidates` | `full_name`, `email`, `phone`, `location`, `raw_text`, `parsed_data`, `parsed_data_original`, `protected_attributes`, `consent_given_at`, `cv_file_path` | `DELETE` statement in the deletion transaction, after a `FOR UPDATE` lock on the row | Row gone | `test_delete_candidate` | covered |
| D-2 | `candidates.embedding` (vector 384) and the HNSW index `idx_candidates_embedding_hnsw` | CV embedding, `embedding_name_aliases`, `embedding_model_version` | Goes with the row. Index entries are marked dead and physically removed by (auto)vacuum | A nearest-neighbour query with the deleted vector does not return the candidate's ID. Only the row going is tested; vacuum is documented, not tested | `test_delete_candidate` (cosine-distance query before and after) | covered |
| D-3 | `applications` | `rejection_reason` (free text a recruiter wrote), stage, dates | FK `ON DELETE CASCADE` | All of the candidate's applications gone, the controls' kept | `test_delete_candidate` | covered |
| D-4 | `application_stage_history` | `reason` and `note` (free text), `overall_score` and `model_version` shown at the time | FK cascade from `applications` | Gone | `test_delete_candidate` (notes hold the marker) | covered |
| D-5 | `application_scores` | `score`, `band`, `explanation` (includes `cv_phrase`, the CV's own wording for each matched skill), `inputs_hash` | FK cascade from `applications` on `(org_id, id)` | Current **and** superseded rows gone | `test_delete_candidate` (controls keep their 2 and 1 rows) | covered |
| D-6 | `scores` (legacy table) | Component scores, `component_breakdown` | FK cascade on `candidate_id` and `application_id` | Gone | `test_delete_candidate` | covered |
| D-7 | `cv_documents` | `extracted_text` (full CV text), `original_filename` (often holds the name), `sha256`, `error_message`, `storage_key` | FK cascade on `candidate_id` | All rows gone | `test_delete_candidate` | covered |
| D-8 | `consent_records` | `candidate_email_hash`, `ip_address`, `user_agent`, `notes` (free text) | FK `SET NULL`. The deletion clears `ip_address`, `user_agent` and `notes` | `candidate_id` is NULL. `candidate_email_hash`, `consent_type`, `status` and the dates are kept (Q1) | `test_delete_candidate` | covered |
| D-9 | `audit_events` | `target_id` = candidate UUID. `details` hold IDs, counts and field names. `ip_address` and `user_agent` are the **recruiter's** | Kept. Every event about the candidate, their applications or their CVs is rewritten to target the candidate UUID, with `details`, `ip_address` and `user_agent` cleared. A new `delete_candidate` event holds the admin's `user_id` and the counts `applications_deleted` and `cv_files_scheduled` | Events remain with the candidate UUID. None contains a distinctive value, an application ID or a storage key | `test_delete_candidate` (counts each action and checks the audit API response) | covered, **open** (review point 3: B-21 also clears staff request data, and the `delete_candidate` event is written without the request) |
| D-10 | Duplicate warnings (computed from `candidates` per request, no table) | Matches on email or name | Nothing stored | A deleted candidate is never suggested as a duplicate | `test_suggestions_reflect_corrections_and_deletion_without_stale_ids` (on `main`) | covered |
| D-11 | `jobs`, `pipeline_stages`, `users`, `user_invitations`, `organizations` | None about candidates | Not touched | Job, its embedding and its other applications unchanged | `test_delete_candidate` (job response identical before and after) | covered |
| D-12 | `decision_events` (new in B-20, migration `013`) | `reason_code`, `score`, `rank` and `model_version` at the time of a stage move. No free text | FK cascade from `applications` on `(org_id, id)` | Gone | `test_delete_candidate` (3 events before, 0 after) | covered |
| D-13 | `candidate_deletions` (new in B-21, migration `014`) | `candidate_id`, `status`, `attempts`, and `storage_keys` until the files are deleted. New keys are random (`cvs/{org_id}/{random}.pdf`); a legacy `cv_file_path` could be any path | Created by the deletion. `storage_keys` is emptied as files are deleted. The row is kept with no end date | Holds only the UUID and random keys. When cleanup completes, `storage_keys` is empty | `test_delete_candidate`, `test_candidate_file_cleanup_retries_only_remaining_files` | covered. Retention of receipts not decided (Q6) |
| D-20 | **Leak sweep** over every text, varchar and jsonb column | Anything missed above | n/a | No match for the name, email, phone, filename or `DELTEST-7c1f`. Before deletion the sweep finds every value, including in the controls | `test_delete_candidate` (`_leak_sweep`) | covered |

### Files

| # | Where | Candidate data held | How it goes after B-21 | Expected after deletion | Test | Status |
|---|---|---|---|---|---|---|
| F-1 | CV files in storage (`LocalDiskStorage` under `STORAGE_LOCAL_DIR`, key from `cv_documents.storage_key`) | The original PDF | Keys saved on the receipt in the deletion transaction. `purge_candidate_files` deletes them after the commit | Every file gone, the controls' files still there with the same content | `test_delete_candidate`, `test_candidate_file_cleanup_retries_only_remaining_files` | covered |
| F-2 | A file whose delete fails (disk error, permission) | The PDF stays on disk | The receipt stays `retrying` and only the remaining files are retried, after 1 and 2 minutes. After 3 attempts it is `failed`: a warning with the receipt ID (no key) is logged and nothing else retries it. Sending `DELETE` again resets it to `pending` | Orphaned files are found and removed later | `test_candidate_file_cleanup_retries_only_remaining_files` | covered, **open** (review point 1: cleanup gives up after about 3 minutes, no admin list or alert shows `failed` receipts, and the error type is not logged) |
| F-3 | `candidates.cv_file_path` (legacy column) | A path to a file | No code writes to it. If it is set, the deletion adds it to the receipt's keys and the worker deletes that file | File deleted. Dropping the column is left for later | `test_candidate_file_cleanup_retries_only_remaining_files` (sets a legacy key) | covered |
| F-4 | Temporary files during OCR or extraction | CV images or text | **v1 was wrong here:** `pytesseract` writes each page image and its text to temporary files. B-21 removed `pytesseract` and Pillow and runs `tesseract stdin stdout` through pipes. `grep` finds no `tempfile` use in `api/app` | Nothing written outside storage | `test_ocr_sends_cv_image_through_pipes`. CI also runs real Tesseract (`test_real_tesseract_reads_a_scanned_l5_cv`) | covered. Re-check whenever OCR changes |
| F-5 | Staging (Render): local disk without a persistent volume | Uploaded PDFs | Lost on every deploy ([staging-deploy.md](staging-deploy.md)) | n/a, synthetic data only | n/a | n/a |

### Queues and caches

| # | Where | Candidate data held | How it goes after B-21 | Expected after deletion | Test | Status |
|---|---|---|---|---|---|---|
| Q-1 | Redis (Arq) job `extract_cv_text` | Argument is `cv_document_id` only. `keep_result=0`, so no results are stored | Parsing now locks the candidate before the document, in the same order as deletion and profile correction. A job for a deleted document finds no row and stops | No output stored, no error loop | `test_deletion_during_parse_does_not_store_output` (on `main`) | covered |
| Q-2 | Redis (Arq) job `score_job` | Arguments are `org_id`, `job_id` and `model_version` | Scores the job's current applications. A deleted application is skipped when scores are published | No `application_scores` row is recreated for the deleted candidate, and the other applications are still scored | `test_deletion_during_scoring_does_not_publish_erased_application_scores` | covered |
| Q-3 | Redis (Arq) periodic job `embed_pending` | Reads candidates from the database. No candidate data in Redis | A candidate deleted mid-batch is reported as a conflict and the rest of the batch is written | No vector written for the deleted candidate, the batch goes on | `test_deletion_during_embedding_does_not_interrupt_batch` | covered |
| Q-4 | In-process caches (`lru_cache` and `cache` in `cv_parser.py` and `embedding_pipeline.py`) | Loaded models only, not candidate data | n/a | Still no candidate data | Review: the cached functions take no arguments | covered (by review) |
| Q-5 | Browser | Candidate JSON in memory. No `localStorage` use except theme and the dev-only labeling tool (synthetic data, not shipped). CV downloads send `Cache-Control: private, no-store` | A middleware adds `Cache-Control: no-store` to every `/api/v1/candidates*` and `/api/v1/applications*` response, errors included | After deletion, the profile page shows "not found" and the list no longer shows the candidate. No candidate response is cached | `test_delete_candidate` (checks the header on stage moves, history, list, 202 and 404 responses) | partial, **open** (review point 2: `GET /jobs/{id}/ranked-candidates` returns `full_name` and scores without the header) |
| Q-6 | Redis (Arq) periodic job `purge_candidate_files` (new in B-21) | No arguments. The work list is the `candidate_deletions` table in Postgres | Picks due receipts one at a time with `FOR UPDATE SKIP LOCKED`, at most 20 per run. Deleting a file that is already gone is not an error, so a run that crashes can be repeated safely | Files removed. No candidate data in Redis | `test_candidate_file_cleanup_retries_only_remaining_files` (also checks the job is registered in `WorkerSettings.cron_jobs`) | covered |

### Logs

| # | Where | Candidate data held | How it goes after B-21 | Expected | Test | Status |
|---|---|---|---|---|---|---|
| L-1 | API and worker application logs (stdout) | IDs only (`candidate=%s`, `cv_document=%s`, `application_id=%s`, `deletion=%s`). Failed logins log the **user's** email, not a candidate's | n/a | Over the whole lifecycle in the fixture (create, upload, parse, correct, score, move, delete, file cleanup), no log line contains a distinctive value | `test_delete_candidate` (`caplog` over the full flow), `test_candidate_file_cleanup_retries_only_remaining_files` (no storage key in logs) | covered |
| L-2 | Tracebacks from `logger.exception`, and SQLAlchemy error messages | Stack only. Python does not print local variables by default. SQLAlchemy error messages used to include the SQL parameter values (for example an email on a constraint error) | The engine now uses `hide_parameters=True` | Same as L-1. If an error reporter (Sentry or similar) is added, turn off sending local variables and request bodies | Covered by L-1. `hide_parameters` checked by review | covered (by review) |
| L-3 | `cv_documents.error_message` | Extraction error text, which could quote CV content | Stored in the row, which is deleted (D-7) | Gone with the row. Never copied into logs or audit events | `test_delete_candidate` (the fixture's failed extraction puts the marker in the error) | covered |
| L-4 | Uvicorn access logs | URL paths with UUIDs. Candidate search is a query parameter (`GET /candidates?search=`) | A logging filter removes the query string from access-log lines for `/api/v1/candidates*` and `/api/v1/applications*` (Q3) | No search term in the access log | `test_candidate_access_logs_omit_search_terms` | covered. Nit from review: the filter depends on uvicorn's access-log record format, and the test builds that record by hand |
| L-5 | Hosting logs: Render (API), Supabase (Postgres) | Whatever L-1 and L-4 write, plus Postgres logs (slow queries can include parameter values) | Kept by the provider | Retention written down in the [notice](candidate-notice-template.md) (`{{BACKUP_RETENTION}}`) and in staging-deploy.md, from the providers' current docs | Documentation (L-22) | to add |

### Backups and copies outside the system

| # | Where | Candidate data held | Expected | Test | Status |
|---|---|---|---|---|---|
| B-1 | Supabase backups (depend on the plan; check the current one) | Full database copy, including the deleted candidate until the backup expires | Backups are not edited. Their retention is documented. If one is restored, deletions made since it was taken are applied again before the system is used. See Q4. The `candidate_deletions` receipts are in the same database, so a restore rolls them back too | [Runbook and tested replay](backup-restore.md) | verify provider expiry per deployment |
| B-2 | Local developer databases (Docker volume), `make seed`, `ml/` data, CI database `ats_test` | Synthetic data only | No real data, ever (checklist §7) | n/a | n/a |
| B-3 | Exports a user downloaded (US-18, not built yet) | Whatever was exported | Outside the system. The export screen should say so | When US-18 is built | n/a |

## Test cases for B-21

The "to add" rows from v1, as tests, with the B-21 result. Each runs against the fixture from [How to test](#how-to-test).

| # | Test case | B-21 test | Result |
|---|---|---|---|
| 1 | **D-20 leak sweep:** delete the candidate, then search every text, varchar and jsonb column for each distinctive value. Expect no match. Run it with the control candidates present, to show the sweep can find them | `test_delete_candidate` | done |
| 2 | **D-2 embedding:** a nearest-neighbour query with the deleted vector does not return the candidate | `test_delete_candidate` | done |
| 3 | **D-5, D-6, D-7 counts:** `application_scores` (current and superseded), `scores` and `cv_documents` have no row for the candidate's applications or ID. D-12 `decision_events` added | `test_delete_candidate` | done |
| 4 | **D-8 consent record:** `candidate_id IS NULL`, and only the columns agreed in Q1 are kept | `test_delete_candidate` | done |
| 5 | **D-9 audit events:** every event about the candidate is still there, with its UUID, and none holds a distinctive value. A new `delete_candidate` event exists with the admin's `user_id` | `test_delete_candidate` | done, see review point 3 |
| 6 | **F-2 failed file delete:** the request succeeds, the error is logged with IDs only, and the file is removed later | `test_candidate_file_cleanup_retries_only_remaining_files` | done, see review point 1 |
| 7 | **Q-2 and Q-3 races:** scoring and embedding jobs that overlap a deletion write nothing for the candidate and do not fail for the other candidates | `test_deletion_during_scoring_does_not_publish_erased_application_scores`, `test_deletion_during_embedding_does_not_interrupt_batch` | done |
| 8 | **Q-5 header:** candidate and application responses send `Cache-Control: no-store` | `test_delete_candidate` | done, see review point 2 |
| 9 | **L-1 logs:** `caplog` over the full flow holds no distinctive value | `test_delete_candidate` | done |
| 10 | **Isolation:** deleting from org A leaves org B's candidate with the same email, and their files and scores, untouched. Deleting another org's candidate, or reading its receipt, returns 404. Recruiters and viewers get 403 | `test_delete_candidate` | done |
| 11 | **Idempotence:** a repeated delete writes no second `delete_candidate` event. Changed by B-21: while cleanup is pending it returns `202` with the same receipt, and only after `completed` does it return `404` | `test_delete_candidate`, `test_candidate_file_cleanup_retries_only_remaining_files` | done |
| 12 | **OCR temp files (F-4, new):** OCR passes the page image to Tesseract through pipes | `test_ocr_sends_cv_image_through_pipes` | done |
| 13 | **Access log (L-4, new):** search terms are removed from candidate access-log lines, and other routes are unchanged | `test_candidate_access_logs_omit_search_terms` | done |

## Questions for the backend review

| # | Question | Outcome |
|---|---|---|
| Q1 | **Consent records.** ADR 001 keeps a SHA-256 of the email so consent can be shown later. A plain SHA-256 of an email can be reversed by guessing likely emails, so it is pseudonymous data, not anonymous. Options: keep it as the ADR says (and say so in the notice), use an HMAC with a server-side key, or delete the row. `ip_address`, `user_agent` and `notes` go in every option | **Decided in B-21:** keep the plain SHA-256 hash, clear `ip_address`, `user_agent` and `notes`. The [notice](candidate-notice-template.md) must say that a hash of the email is kept with the consent history, and that it is pseudonymous |
| Q2 | **Orphaned files.** A periodic sweep for keys with no `cv_documents` row, or a "pending file deletes" table drained by a retry job? | **Decided in B-21:** the table (`candidate_deletions`, D-13) and a retry job (Q-6). Open: how long cleanup keeps retrying, and how a `failed` receipt is noticed (review point 1) |
| Q3 | **Search terms in access logs.** Move search into a request body, filter `search=` out of the access log, or accept it and document a short log retention? | **Decided in B-21:** remove the query string from access-log lines for candidate and application routes (L-4) |
| Q4 | **Restores.** After a restore, how do we know which candidates to delete again? The `delete_candidate` audit events and the `candidate_deletions` receipts are restored too, and miss every deletion made after the backup. One option is a list of deleted candidate IDs kept outside the database (IDs only, no PII) | **Resolved in B-35.** [Replay the independent UUID ledger](backup-restore.md) before reopening traffic. |
| Q5 | **Anonymize instead of delete?** `candidates.is_anonymized` exists, but nothing uses it. US-19 (retention) may want anonymization | **Out of scope** for B-21, unchanged |
| Q6 | **Receipt retention (new).** `candidate_deletions` rows are kept with no end date. They hold only the candidate UUID once cleanup completes | **Open.** Proposed: keep them as long as audit events, since both hold only the UUID |

## Open points from the PR #67 review

These came up in the review of PR #67. The rows marked **open** above depend on them.

1. **Retry window (F-2, Q2).** Cleanup gives up after 3 attempts over about 3 minutes. After that, nothing retries a `failed` receipt, no screen or alert shows it, and the exception type is not logged. Asked for a longer backoff or a slow retry of `failed` receipts, a way for admins to list unfinished deletions or an alert, and the exception type (not the key) in the log.
2. **Cache header on ranked candidates (Q-5).** `GET /jobs/{id}/ranked-candidates` returns candidate names and scores without `Cache-Control: no-store`. Asked to add the route, or to send `no-store` on every authenticated API response.
3. **Audit request data (D-9).** B-21 clears `ip_address`, `user_agent` and `details` on every related audit event. The IP and user agent belong to staff and are what shows who accessed a CV. The new `delete_candidate` event has none. Asked to keep staff request data and non-personal details, or to confirm the current behaviour is intended.

## Sign-off

Sign once PR #67 is merged and the three open points are fixed or accepted.

| Role | Name | Date | Notes |
|---|---|---|---|
| Backend developer (B-21) | | | |
| ML/DevOps lead (L-22) | | | |
