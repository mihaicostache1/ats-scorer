# ATS Scorer

An applicant tracking system (ATS) where a hiring team posts jobs, uploads candidates' PDF CVs and sees each job's applicants **ranked by fit, with an explanation for every score**.

> **The system ranks and explains. People decide.** No score ever rejects, hides or contacts a candidate. Every rejection is made by a person, with a reason, and is logged.

This is a student project. It runs on **synthetic data only**. It is not ready for real candidates: see [known limitations](docs/known-limitations.md).

![A 20-second walkthrough: Maya signs in, opens the ranked candidates for a job, asks why a candidate scored as they did, and reviews the parsed CV beside the PDF.](docs/media/walkthrough.gif)

*The GIF is silent and about 20 seconds. The [10-minute demo](docs/demo-script.md) covers all three people.*

## Why

A recruiter with 100 applications per job reads CVs for days, and the tools that rank them rarely say why. Opaque ranking is also where discrimination hides. This project tries to show that a ranking can be:

- **Explained.** Each score is the sum of five named parts (skills, meaning, experience, title, text), with the matched and missing skills listed, and the model version stored beside it.
- **Blind to identity.** Name, contact details, photo, dates and gendered words are removed before the scorer or the embedder sees a CV. A fairness check on synthetic candidates shows the effect.
- **Accountable.** Every decision has a person and a reason, the audit log is append-only, and a candidate's data can be exported and permanently deleted.
- **Self-contained.** No LLM and no outside AI service. The embedding model runs in our own worker.

The reasoning behind these choices is in the [decision log](docs/decisions.md).

## Screenshots

Larkfield Software, the synthetic demo company. Every candidate, CV and score is made up. The score is **advisory decision support**: it ranks and explains, and a person decides.

| | |
|---|---|
| ![The sign-in page, with the advisory decision support note under the form](docs/media/screenshots/01-sign-in.png) | ![Maya's overview: open roles and recently added candidates](docs/media/screenshots/02-overview.png) |
| **Sign in.** The note under the form says what the system is and is not. | **Overview.** Open roles and new candidates, dated over the last weeks. |
| ![Ranked candidates for the Senior Backend Engineer role, with the advisory note and stage counts](docs/media/screenshots/03-ranked-candidates.png) | ![The score explanation: what each part added, matched skills and the model version](docs/media/screenshots/04-score-explanation.png) |
| **Ranked candidates.** A band and an order for one job, never a verdict. | **Why this score.** Five named parts, matched and missing skills, the model version. |
| ![The parsed CV review: the PDF on the left, the parsed fields on the right](docs/media/screenshots/05-cv-review.png) | ![Two shortlisted candidates compared side by side by the hiring manager](docs/media/screenshots/07-compare.png) |
| **CV review.** The recruiter checks the parse against the PDF and corrects it. | **Compare.** The hiring manager reads shortlisted candidates side by side, read-only. |
| ![The audit log filtered to stage changes made by the recruiter](docs/media/screenshots/08-audit-log.png) | ![The synthetic fairness report: impact ratios for gender, age band and both together](docs/media/screenshots/09-fairness.png) |
| **Audit log.** Who moved whom, and when. Entries can't be edited or removed. | **Fairness.** Shortlist rates by group on synthetic candidates. Evidence, not proof. |

How these were captured, and how to refresh them: [docs/media/README.md](docs/media/README.md). The video walkthrough: [docs/walkthrough-video.md](docs/walkthrough-video.md).

## How it works

```mermaid
flowchart LR
    U([Recruiter, hiring manager, admin]) --> W[Web app<br/>Next.js]
    W -->|REST, session cookie| A[API<br/>FastAPI]
    A <--> DB[(Postgres + pgvector)]
    A -->|CV PDF| FS[(Private CV storage)]
    A -->|job IDs| R[(Redis queue)]
    R --> K[Worker<br/>Arq]
    K -->|read| FS
    K --> P["1. Extract text<br/>PyMuPDF, Tesseract OCR"]
    P --> S["2. Parse CV<br/>spaCy, skill normalizer"]
    S --> D["3. Redact<br/>name, contact, dates, gendered words"]
    D --> E["4. Embed + score<br/>multilingual-e5-small, hybrid scorer"]
    E --> DB
    ML[[ml/ats_scoring<br/>shared package]] -.-> A
    ML -.-> K
```

1. A recruiter uploads a CV. The API stores the file privately and queues a job.
2. The worker extracts the text, parses it into a structured profile, and flags low-confidence parses for manual review.
3. The profile is **redacted**, embedded and scored against each job it applied to. The score has five components and an explanation.
4. The recruiter sees the ranked list, opens "Why this score", corrects the parse if needed, and moves candidates between stages. Hiring managers see shortlists only. Admins manage users, the audit log, the fairness report, export and deletion.

| Folder | What it is |
|---|---|
| [api/](api/) | FastAPI + SQLAlchemy + Alembic backend, and the Arq worker |
| [web/](web/) | Next.js (App Router) + TypeScript + Tailwind + shadcn/ui frontend. [web/README.md](web/README.md) |
| [ml/](ml/) | The scoring package (`ats_scoring`), the synthetic CV generator, the evaluation and fairness harness. [ml/README.md](ml/README.md) |
| [docs/](docs/) | Scope, API contract, data model, ML write-ups, privacy and risk documents |
| [deploy/](deploy/) | The demo deployment: Compose and Caddy on one VM |
| [scripts/](scripts/) | `demo-data.sh`, which builds the demo organization |

## Quick start

This takes about 20 to 30 minutes the first time, most of it Docker building images. It runs the real API, worker and database with 300 synthetic candidates. You don't need Python or Tesseract on your machine: they run inside Docker.

**You need:** [Git](https://git-scm.com), [Docker](https://docs.docker.com/get-docker/) with Compose v2 (Docker Desktop on macOS and Windows) running, [Node.js](https://nodejs.org) 20 or newer, `make`, and about 6 GB of free disk space and 4 GB of memory for Docker. On Windows, use WSL2 and run everything inside it. An internet connection is needed to pull images and to build the web app, which fetches its font from Google Fonts.

**1. Get the code and the settings.**

```bash
git clone https://github.com/mihaicostache1/ats-scorer.git
cd ats-scorer
cp .env.example .env
# The demo's synthetic CVs need a lower review threshold, or every one waits for manual review:
sed -i.bak 's/^# CV_REVIEW_CONFIDENCE_THRESHOLD=0.5/CV_REVIEW_CONFIDENCE_THRESHOLD=0.5/' .env
```

**2. Start the back end** (Postgres, Redis, API, worker). Don't start `web` from Compose: its image uses the mock API.

```bash
docker compose up -d --build postgres redis api worker
docker compose ps          # postgres and redis show "healthy", api and worker "running"
```

**3. Build the demo organization.** It generates 300 synthetic CVs, uploads them, and waits while the worker parses and scores them (about 2 minutes). Safe to run again.

```bash
make demo-data
```

**4. Start the web app against the real API.**

```bash
cd web
npm install
NEXT_PUBLIC_MOCK_API=false npm run dev
```

Open <http://localhost:3000> and sign in. The password is `DevOnly123!` for all three:

| Sign in as | Role | Sees |
|---|---|---|
| `maya@larkfield.example` | Recruiter | Jobs, ranked lists, CV review, decisions |
| `daniel@larkfield.example` | Hiring manager (viewer) | Shortlists only, read-only |
| `priya@larkfield.example` | Admin | Everything, plus team, audit log, fairness report |

The API is on <http://localhost:8000> (interactive docs at `/docs`).

**Stop and reset.** `docker compose down` stops everything and keeps the data. `docker compose down -v` also deletes all data.

### If it doesn't work

- **`api` and `worker` keep restarting, with `password authentication failed for user "ats_app"` in their log.** On Docker Desktop for Mac, Postgres can fail to create its restricted login on the first start. Fix it, and they recover on their own:
  ```bash
  docker compose exec -T postgres sh < api/scripts/init_app_role.sh
  ```
- **`make demo-data` says the threshold is too high.** Check that `.env` has the line `CV_REVIEW_CONFIDENCE_THRESHOLD=0.5` without a `#`, then `docker compose up -d worker` and run it again.
- **A port is taken** (5432, 6379, 8000, 3000). Change `POSTGRES_PORT` or `REDIS_PORT` in `.env`, or stop the other program.
- **The ranked list says "Not scored yet".** The worker is still busy. Wait a minute and reload. If it persists, `docker compose logs --tail 20 worker`.
- More in [docs/demo-script.md](docs/demo-script.md#troubleshooting-the-setup).

### Just look at the interface (no back end)

The web app ships with a mock API, so you can browse it without Docker:

```bash
cd web && npm install && npm run dev
```

Sign in with `admin@demo.com`, `recruiter@demo.com` or `viewer@demo.com`, password `DevOnly123!`. The data is fixed sample data, and nothing is saved.

## Demo

The **10-minute demo** follows three people at a fictional 60-person company, Larkfield Software, through the whole product: Maya ranks and decides, Daniel reads a shortlist, Priya audits the process and checks fairness. The step-by-step script, with what to click and what to say, is [docs/demo-script.md](docs/demo-script.md). Run Quick start first.

To record it, follow the [walkthrough video guide](docs/walkthrough-video.md). For team rehearsals, follow the [demo bug bash runbook](docs/demo-bug-bash.md).

A hosted version runs on one VM and redeploys from `main` ([docs/demo-deploy.md](docs/demo-deploy.md)). It is shared by link and holds synthetic data only. Never upload a real CV to it.

## Tests and checks

| Where | Command (from the folder) |
|---|---|
| API | `ruff check . && ruff format --check . && mypy app && pytest -q` (in `api/`) |
| Web | `npm run lint && npm run typecheck && npm test && npm run test:e2e` (in `web/`) |
| Scorer | `pip install -e ".[dev]" && pytest -q` (in `ml/`) |

The API tests need a live Postgres and Redis and **wipe the database they point at**. Use a throwaway one. Details, and how to run the API and worker natively, are in the [development guide](docs/development.md). CI runs all of it on every pull request, plus [security scans](docs/security-scans.md).

## Documentation

**Start here**
- [Decision log](docs/decisions.md): why it is an ATS, why no LLM, why hybrid scoring, why redaction
- [Known limitations](docs/known-limitations.md) and [roadmap](docs/roadmap.md)
- [Contributing](CONTRIBUTING.md) · [Changelog](CHANGELOG.md)
- [Project report and presentation outline](docs/report-outline.md)

**Product and scope**
- [Scope, personas and user stories](docs/scope.md) · [UI wireframes](docs/ui_wireframes.md)
- [API integration guide](docs/api.md) · [OpenAPI contract](docs/openapi.yaml) · [Endpoint notes](docs/api_spec.md)
- [Data model](docs/erd.md) · [Database migration runbook](docs/migration-runbook.md) · [Backup and restore](docs/backup-restore.md) · [Candidate deletion decision](docs/candidate_deletion_decision.md)

**The scorer**
- [Model card](docs/ml/model-card.md) · [Hybrid scorer](docs/ml/hybrid-scorer.md) · [Redaction](docs/ml/redaction.md)
- [Evaluation](docs/ml/evaluation.md) · [Fairness check](docs/ml/fairness-check.md) · [Experiments](docs/ml/experiments.md)
- [Embedding model and skill matching](docs/ml/embedding-model-and-skill-matching.md) · [Parsed-CV schema](docs/ml/parsed-cv-schema.md) · [Synthetic dataset](ml/synthetic/README.md)

**Privacy, security and operations**
- [Privacy and ethics checklist](docs/privacy-ethics-checklist.md) · [Risk assessment](docs/risk-assessment.md) · [Candidate notice template](docs/candidate-notice-template.md)
- [Security review](docs/security-review.md) · [Security scans](docs/security-scans.md)
- [Demo deploy](docs/demo-deploy.md) · [Staging deploy](docs/staging-deploy.md) · [Performance](docs/performance.md) · [Frontend performance](docs/frontend-performance.md)
