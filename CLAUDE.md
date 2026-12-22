# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Repository layout

Monorepo for a multi-tenant, AI-assisted Applicant Tracking System:

- `api/` — FastAPI + SQLAlchemy (sync) + Alembic backend (Python 3.11+, CI uses 3.12)
- `web/` — Next.js (App Router) + TypeScript + Tailwind + shadcn/ui (base-ui) frontend
- `ml/` — `synthetic/` (synthetic CV/job generator) and `embedding_spike/` (model comparison experiments); not part of the runtime
- `docs/` — scope, ERD, privacy checklist, and the **frozen API contract** (`openapi.yaml`, `api_spec.md`)
- `deploy/` — the demo deploy (L-30): Compose stack + Caddy on one VM, auto-deployed from `main` by `.github/workflows/deploy-demo.yml`; guide and measurements in `docs/demo-deploy.md`
- `.github/security/` — security scans (L-31): `security.yml` runs pip-audit, npm audit, Bandit and gitleaks on every PR, `zap-baseline.yml` scans the demo. Each fails on an untriaged finding; triaged ones (B-32 ticket or written reason) are listed here, in `.gitleaks.toml` and `.gitleaksignore`. Process and decisions in `docs/security-scans.md`

Postgres (pgvector/pg17) and Redis run in Docker; API and web are normally run natively.

## Commands

Infrastructure (from repo root): `cp .env.example .env && docker compose up -d` (`docker compose down -v` wipes data).

### API (run from `api/`)
```bash
pip install -r requirements-dev.txt
alembic upgrade head                 # apply migrations (URL comes from settings.DATABASE_URL)
uvicorn app.main:app --reload        # serves on :8000, docs at /docs, routes under /api/v1
ruff check . && ruff format --check .   # lint (CI runs both; line-length 100)
mypy app                              # strict mode
pytest -q                             # all tests
pytest tests/test_candidates.py::test_name -q   # single test
```
`make seed` (repo root) generates synthetic data and seeds a demo org (`admin@demo.com` / `recruiter@demo.com`, password `DevOnly123!`).

`make demo-data` builds the L-32 demo org, Larkfield Software, in the running Compose stack: 5 jobs, 300 synthetic candidates parsed and scored by the worker, a few decisions and the fairness report, with one login per persona (`maya@`, `daniel@`, `priya@larkfield.example`). It needs `CV_REVIEW_CONFIDENCE_THRESHOLD=0.5` for the worker. `scripts/demo-data.sh --vm` does the same on the demo VM. The 10-minute demo script and its setup: `docs/demo-script.md`.

**Tests need a live Postgres and are destructive**: the `db_engine` fixture runs `Base.metadata.create_all` against `settings.DATABASE_URL` and `drop_all` afterwards. Point `DATABASE_URL` at a throwaway database (CI uses `ats_test`), never your dev DB with data you care about.

### Web (run from `web/`)
```bash
npm install
npm run dev
npm run lint
npm run typecheck        # runs `next typegen && tsc --noEmit`
npm run format           # prettier (with tailwind plugin)
npm run gen:api          # regenerate src/api/generated/schema.ts from ../docs/openapi.yaml
npm test                 # Vitest + React Testing Library (src/**/*.test.tsx)
npx vitest run src/components/common/pagination.test.tsx   # a single test file
npm run test:e2e         # Playwright smoke test (e2e/), builds with mocks and serves on :3100
npm run test:e2e:seeded  # F-28: recruiter/viewer/admin flows against the real API; needs `scripts/e2e-stack.sh up` first
```
Both test layers run in CI (`web` and `web e2e` jobs, no API/DB needed); the seeded suite (`e2e/seeded/`, `playwright.seeded.config.ts`) has its own `web e2e (seeded)` job, which starts the Docker back end and the L-32 demo data (`docker-compose.e2e.yml`, `scripts/e2e-stack.sh`; see `web/README.md#seeded-end-to-end-tests-f-28`). First time only: `npx playwright install chromium`. The e2e test depends on mock fixtures (`admin@demo.com`, 25 jobs); details in `web/README.md#testing`. Pinned for Node 20 (CI): `vitest@4`, `jsdom@27`, `@testing-library/jest-dom@6.6` — newer majors need Node 22+.

`web/AGENTS.md` (imported by `web/CLAUDE.md`) warns that this Next.js version has breaking changes — consult `web/node_modules/next/dist/docs/` before writing Next.js code.

## API architecture

- `app/main.py` mounts `api_router` (`app/api/v1/router.py`) at `/api/v1`; each resource lives in `app/api/v1/endpoints/*.py` and must be registered in the router. Layers: `endpoints` → `services` (`pipeline_service`, `audit_service`, `auth_service`, `storage`) → SQLAlchemy `models`, with Pydantic `schemas` for I/O. Schema changes need a new Alembic revision in `alembic/versions/` (numbered `00N_*`).
- **Auth** is cookie-based: JWT in an httpOnly `access_token` cookie (and refresh cookie), resolved by `get_current_user` in `app/core/dependencies.py`. Role guards: `get_current_admin`, `get_current_recruiter_or_admin`. Login is rate-limited with slowapi.
- **Multi-tenancy**: endpoints that touch tenant data should use `get_tenant_db`, which attaches a `do_orm_execute` listener adding `org_id == current_user.org_id` (via `with_loader_criteria`) to every SELECT on any model that has an `org_id` column. Writes must still set `org_id` explicitly. `tests/test_multitenancy.py` covers isolation.
- **Pipelines**: each org gets default pipeline stages via `seed_default_stages`; moving an application between stages records an `application_stage_history` row.
- **CV storage**: `app/services/storage.py` defines a `Storage` protocol with `LocalDiskStorage` (root from `STORAGE_LOCAL_DIR`, default `api/storage/`, git-ignored). Files are private — only readable through org-checked endpoints, never mounted statically. Obtain it via the `get_storage` dependency (tests override it with a tmp dir autouse fixture). Uploads are checked for real PDF content and capped by `MAX_CV_SIZE_BYTES`.
- Config is `pydantic-settings` in `app/core/config.py`, reading `.env` or `../.env`. `.env.example` uses a plain `postgresql://` URL; docker-compose and CI use `postgresql+psycopg://`.
- Tests (`tests/conftest.py`): `db_session` is a rolled-back transaction for model-level tests; `committed_db` + `create_user` + `login_as` are for HTTP tests where the app's own sessions must see committed data (`login_as` sets the auth cookie on `async_client`). `asyncio_mode = "auto"`.

## Web architecture

- **Typed API layer**: `src/api/generated/schema.ts` is generated from `docs/openapi.yaml` (don't hand-edit); `src/api/client.ts` builds an `openapi-fetch` client from it; `src/api/index.ts` exposes one helper per operation returning `{ data, error, response }`. When the contract changes, update `docs/openapi.yaml`, run `npm run gen:api`, then adjust helpers and mocks.
- **Mocking**: MSW handlers in `src/mocks/handlers/*` (with `fixtures/`) back both `mocks/browser.ts` (service worker, started by `MockProvider` when `NEXT_PUBLIC_MOCK_API=true`, which **defaults to true**) and `mocks/server.ts` (node/tests). Register new handler groups in both. `sessionGuard` (in `handlers/auth.ts`) is registered first and answers 401/403 for every non-`/auth/*` route, then falls through. Set `NEXT_PUBLIC_MOCK_API=false` and `NEXT_PUBLIC_API_URL` (default `http://localhost:8000/api/v1`) to hit the real API.
- **Auth**: httpOnly cookies set by the API (B-5); JavaScript never sees or stores a token. `apiClient` sends `credentials: "include"` and, on a 401 from a non-`/auth/*` call, refreshes once and replays the request. `SessionProvider` (`providers/session-provider.tsx`) restores the session via `GET /auth/me`; `useSession()` exposes `user`, `signIn`, `signUp`, `signOut`, `can(action)`. Routes: `/` is the public marketing page (`app/(marketing)/`, server-rendered, no session or mocks). `app/(platform)/layout.tsx` holds `MockProvider` + `SessionProvider` for everything that talks to the API: `app/(platform)/(auth)/{login,register,accept-invite}` are public, everything under `app/(platform)/(app)/` sits behind `RequireAuth` (client-side redirect to `/login?next=…`, or to `/session-expired?next=…` when a working session ended: `useSession().sessionEnded`; so it works with MSW and the real API alike). After sign-in the default destination is `/overview`. Role gating is UI-only — `lib/permissions.ts` (from docs/scope.md §4) + `<Can action="…">` and `requires` on nav items; the API stays the source of truth. API errors are FastAPI `{ detail }`; `lib/api-error.ts` turns them into form messages. Mock logins (same password as the real seed): `admin@demo.com`, `recruiter@demo.com`, `viewer@demo.com` / `DevOnly123!` (viewer is mock-only).
- **States and system pages (F-29)**: a missing or off-limits page uses `components/common/not-found-state.tsx` / `access-denied.tsx` (page or `within="section"`), built on `system-page.tsx`; unexpected render errors hit `app/(platform)/(app)/error.tsx` and `app/global-error.tsx` (error boundary props are `error` and `retry` in this Next.js). Skeletons are decorative; the section around them carries one labelled `role="status"`. `NEXT_PUBLIC_DEMO_DATA` (plus the mock API) shows the "Demo data" banner (`components/layout/demo-data-banner.tsx`). `lib/advisory-copy.test.ts` fails the build on UI wording that reads as pass/fail or a probability.
- **List pages keep their state in the URL** (`?q=&status=&page=`): parse with `lib/url-state.ts` (invalid values fall back to defaults), write with `router.push` (filters/pages) or `replace` (debounced typing), and wrap the component in `<Suspense>` because it calls `useSearchParams`. `components/jobs/*` (`/jobs`) is the reference implementation; `components/common/pagination.tsx` is reusable. The older `DataTable` is client-side only (no URL state, no server paging).
- Env vars are validated in `src/env.ts` (`@t3-oss/env-nextjs` + zod); add new ones there, including `experimental__runtimeEnv`. Client code imports `publicEnv` from `lib/public-env.ts` instead (same `NEXT_PUBLIC_*` names and defaults, no zod, so the library is not in every page's JS); add a new public variable to both, `public-env.test.ts` checks they agree.
- **Pipeline board (F-31)**: `components/pipeline/` (`/jobs/[id]/pipeline`) is a dnd-kit board that adds no API and no mocks. A move, by drag or by the Move menu, goes through `requestMove` in `pipeline-board.tsx` into `components/stages/use-stage-move.tsx` (optimistic, rollback) and `RejectionDialog`, so F-16's rules hold: Hired and Rejected are final (no handle, no menu, no "move out of Rejected" prompt, because the API answers 409). Admins and recruiters read each stage from `getRankedCandidates` (`stage_id`, ten per group, "Show more" for more); viewers read `getJobShortlist` and see only the shortlist stages. `board-model.ts` holds the pure arrangement (a card moved but not yet confirmed shows once, in its new column, and column counts follow it); announcements are `createBoardAnnouncements()` (one per board). Reduced motion is `lib/use-reduced-motion.ts`.
- **Loaded on demand (F-30)**: Recharts is imported only by `components/fairness/comparison-chart-canvas.tsx` and loaded with `React.lazy` behind a fixed-height glass skeleton (`fairness-charts.tsx`); import it nowhere else. Form dialogs on list pages go through `lazyDialog` (`components/common/lazy-dialog.tsx`). Numbers and how to measure: `docs/frontend-performance.md`. `scripts/e2e-stack.sh load` adds 10,000 candidates (`api/scripts/load_fixture.py`) for `e2e/seeded/large-lists.spec.ts`.
- UI: design tokens and rules are in `../DESIGN.md` and `src/app/globals.css`. Shared primitives in `src/components/ui` (shadcn), app chrome and `PageHeader` in `components/layout` (navigation in `nav-config.ts`), reusable states in `components/common`, explainable scoring in `components/scoring`, the public site in `components/marketing`; `/dev/components` is a component playground.
- **Dev-only routes** are files named `page.dev.tsx` / `route.dev.ts`. `next.config.ts` adds `dev.tsx`/`dev.ts` to `pageExtensions` only for `next dev` (`src/lib/dev-routes.ts`), so in `next build` / `next start` they are not routes, not compiled and not shipped. `/dev/labeling` (the F-13 labeling tool for the L-9 evaluation, under `src/app/dev/labeling/`) is the first. Keep such a route's code inside its folder, never import it from elsewhere and never link to it (`isolation.test.ts` and `e2e/dev-routes.spec.ts` enforce this), and don't use `PageProps<…>`/`RouteContext<…>` in them. `/dev/components` is not one of these and ships.

## Known mismatches to be aware of

- `docs/openapi.yaml` describes the planned API (including endpoints like `/candidates/upload`, `/orgs/current`, scores); the backend implements only a subset so far — check `api/app/api/v1/endpoints/` for what exists. The auth section (`/auth/register|login|refresh|logout|me`) matches the backend.
- Registered orgs in mock mode share the demo org's jobs/candidates fixtures.
- F-12 (`/users`, `/accept-invite`) uses B-15's endpoints (`/users*`, `/auth/accept-invite`, merged in PR #50). In mock mode they are served by `web/src/mocks/handlers/users.ts`, which mirrors B-15's rules and messages, including globally unique emails; `NEXT_PUBLIC_MOCK_API=false` exercises the real API.
