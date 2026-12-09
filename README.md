## Local development setup

Infrastructure (Postgres + pgvector, Redis) runs in Docker. The API and web app run natively.

### Prerequisites
- Docker Desktop (macOS/Windows) or Docker Engine + Compose plugin (Linux)
- Python 3.11+ and Node 20+
- Tesseract OCR (see below)

### Install Tesseract
| OS | Command |
|---|---|
| macOS | `brew install tesseract` |
| Ubuntu/Debian | `sudo apt update && sudo apt install -y tesseract-ocr` |
| Windows | `winget install UB-Mannheim.TesseractOCR`, then add `C:\Program Files\Tesseract-OCR` to PATH (or set `TESSERACT_CMD` in `.env`) |

Verify it with: `tesseract --version`

### Start infrastructure
```bash
cp .env.example .env          # Windows PowerShell: Copy-Item .env.example .env
docker compose up -d
docker compose ps             # both services should show "healthy"
```

If port 5432 or 6379 is already in use, change `POSTGRES_PORT` / `REDIS_PORT` in `.env` and update the database or Redis URLs to match.

### Stop / reset
```bash
docker compose down           # stop
docker compose down -v        # stop AND delete all data
```

### Run the apps
Install backend dependencies from `api/` with `pip install -r requirements-dev.txt`, then
run `alembic upgrade head`. This installs the shared `ml/` package and the pinned
spaCy `en_core_web_sm` model as well.

The API and worker use the restricted `ats_app` login in `DATABASE_URL`. Alembic
uses the owner login in `DATABASE_MIGRATION_URL`. Compose creates the runtime login
on a fresh database volume. For an existing volume, apply the migration as the owner,
then run `ALTER ROLE ats_app LOGIN;` and `\password ats_app` in an owner `psql` session.
Set `POSTGRES_APP_PASSWORD` and the runtime URL in `.env` to match the password chosen
for that role. The API and worker check the runtime login on startup.

- API: `uvicorn app.main:app --reload` (from the backend folder)
- Worker: `arq app.worker.WorkerSettings` (from the backend folder, in a second terminal)
- Web: `npm run dev` (from the web folder)
- Web tests: `npm test` and `npm run test:e2e` (from the web folder). See [web/README.md](web/README.md#testing).

API tests use PostgreSQL and Redis. Start both services, then run `pytest -q` from `api/`
with `DATABASE_URL` pointing to a disposable database and `REDIS_URL` pointing to Redis.
The Compose worker listens on Redis database 0. If the hiring-flow test uses that database,
the Compose worker can pick up the test's CV extraction job and skip it because the CV is
absent from the development database. Set `REDIS_URL` to a separate database, such as
`redis://localhost:6379/1`, to keep the test's Arq queue isolated. To run just that flow,
use `pytest -q tests/test_hiring_flow.py`.
The API uses Redis for request limits on login, CV upload, export, and deletion. The default
budgets, login cooldowns, and organization CV quota are in the [API contract](docs/api_spec.md#request-limits-and-cv-storage-quota-b-28).

### Background worker
Uploaded CVs are processed by an [Arq](https://arq-docs.helpmanual.io/) worker that reads jobs from Redis. The API only queues the work, so without a running worker an uploaded CV stays `queued`.

The worker extracts the text with PyMuPDF and uses Tesseract for scanned pages, then
parses it into the shared L-10 schema using spaCy and the L-11 skill normalizer. It
needs the same `.env` as the API (`DATABASE_URL`, `REDIS_URL`, `STORAGE_LOCAL_DIR`)
and must see the same storage folder. A CV goes `queued` → `extracting` → `extracted`
→ `parsed` or `needs_review`, or ends as `failed` with an error code. `docker compose up`
starts a worker container too. Docker builds use the repository root as their context:
`docker build -f api/Dockerfile .`.

Run `alembic upgrade head` from `api/` before starting the updated worker. The worker runs
candidate retention daily at 02:00 UTC. Each organization starts with dry-run reports. An
organization admin can enable scheduled deletions through its
[retention settings](docs/api_spec.md#candidate-retention).

Set `ESCO_SKILLS_CSV` in the worker environment to enable ESCO matching; otherwise L-11
uses its alias table and preserves other skills as free text. Parser setup, review
rules and the measured synthetic accuracy are in [CV structured extraction](docs/ml/cv-structured-extraction.md).

Recruiters and admins can correct a parsed CV with
`PATCH /api/v1/candidates/{id}/parsed-profile`. Corrections validate against L-10,
preserve the original parser snapshot, and record reviewer, timestamp and an audit
event. Apply migration `007_parsed_profile_review` before using the endpoint.
See the [parsed-profile API contract](docs/api_spec.md#patch-apiv1candidatesidparsed-profile)
for partial-update semantics and field errors.

### Embeddings (B-17)

Install and download the pinned L-6 model once from the repository root:

```sh
pip install -e 'ml[embeddings]'
python -m ats_scoring.embeddings download --to ml/models/multilingual-e5-small
```

Set `ATS_EMBEDDING_MODEL_DIR` in `.env` to the absolute path printed by the download.
Run `alembic upgrade head` from `api/`, then start the worker. For Compose, set
`ATS_WORKER_BUILD_TARGET=embedding-worker` and
`ATS_WORKER_EMBEDDING_MODEL_DIR=/models/multilingual-e5-small` in `.env`, then run
`docker compose up -d --build worker`.

The worker checks for pending embeddings every 20 seconds and processes batches for up
to a minute per run. It embeds parsed or reviewed profiles and job postings. An unfinished
or failed upload leaves the last saved profile available. Candidate embeddings use L-14
redacted qualifications, with current and prior known names removed. Edits that change
the input invalidate the stored vector in the same transaction. Embedding runs locally
and records the model name and revision. Compare vectors with the same recorded model version.

Run `make backfill-embeddings` from the repository root to fill missing vectors or
refresh existing vectors after a model revision change. It uses the same local model
and skips rows already processed with that version. It retries concurrent edits and exits
with a nonzero status if rows keep changing and need another run.

### User administration (B-15)

Admins can list workspace members, invite colleagues, change roles and deactivate accounts.
Invitations expire after 48 hours by default and are returned as a link for the admin to share;
no email service is required. Only a SHA-256 digest is stored. Reissuing an invitation invalidates
the older link, and accepting one creates the account atomically with its audit event.

Apply migration `008_user_invitations` before using these endpoints. Set `INVITE_ACCEPT_URL`
to the frontend's invitation form and optionally change `USER_INVITE_EXPIRE_HOURS` (1–720).
The form reads `#token=` from the link, asks for a name and password, and calls
`POST /api/v1/auth/accept-invite`; the new user can then sign in normally. The API does not send
email or render that form. See the [user-management contract](docs/api_spec.md#user-administration-b-15)
for endpoint details and protections.

### Demo Data (Dev-only)
You can populate the database with synthetic data (a demo organization, users, and 20 job postings) by running:
```bash
make seed
```
**Demo credentials (dev-only):**
- **Admin**: `admin@demo.com` / `DevOnly123!`
- **Recruiter**: `recruiter@demo.com` / `DevOnly123!`

## Folder Structure

- `/api` - Python FastAPI backend service, containing domain logic and vector store logic.
- `/web` - Next.js (App Router) frontend application using TypeScript, Tailwind CSS, and shadcn/ui.
- `/ml` - Machine-learning code and data tools. `/ml/ats_scoring` is the scoring package, `/ml/synthetic` generates the synthetic CV and job dataset.
- `/docs` - Project documentation.
- `.github/workflows` - CI pipelines for testing the API, Web and ML code.

## Documentation

- [Scope, personas and user stories](docs/scope.md)
- [Privacy and ethics checklist](docs/privacy-ethics-checklist.md)
- [API integration guide](docs/api.md), [OpenAPI contract](docs/openapi.yaml), and [endpoint notes](docs/api_spec.md)
- [Data model](docs/erd.md), [database migration runbook](docs/migration-runbook.md), and [candidate deletion decision](docs/candidate_deletion_decision.md)
- [UI wireframes](docs/ui_wireframes.md)
- [Synthetic CV and job dataset](ml/synthetic/README.md)
- [Embedding model and skill matching](docs/ml/embedding-model-and-skill-matching.md)
- [Scoring package](ml/README.md) and [parsed-CV schema](docs/ml/parsed-cv-schema.md)
- [Evaluation harness and rating process](docs/ml/evaluation.md)
