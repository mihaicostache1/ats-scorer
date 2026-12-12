# Contributing

Thanks for helping. This page is the short version of how we work. Setup for running the code is in the [README](README.md#quick-start) and the [development guide](docs/development.md).

## Ground rules

These hold for every change:

1. **The system ranks and explains. People decide.** Do not add anything that rejects, hides or contacts a candidate on its own, or hides candidates below a score.
2. **Synthetic or consented data only.** Never commit a real CV, a real name or a secret. Use the generator in `ml/synthetic/`. CI runs gitleaks over the whole history.
3. **The scorer never sees identity.** Anything that feeds the scorer or the embedder goes through `redact()`. Do not read names, contact details, dates, photos or gendered words in scoring code ([redaction](docs/ml/redaction.md)).
4. **No LLM or outside AI service** ([decision D2](docs/decisions.md#d2-no-llm)). A new outside service of any kind needs the [risk assessment](docs/risk-assessment.md) updated first.
5. **Tenant data is scoped by organization.** Use `get_tenant_db` for endpoints that read tenant data, and set `org_id` on every write.

## Workflow

1. Work from a ticket (`B-` backend, `F-` frontend, `L-` ML and DevOps) or open an issue first.
2. Branch from an up-to-date `main`: `feat/B-12-short-name`, `fix/…`, `chore/…`, `doc/L-32-short-name`, `test/…`.
3. Commit in the style of the history: `type(scope): what changed (TICKET)`, for example `feat(scoring): add per-organization model registry (B-27)`. Types: `feat`, `fix`, `docs`, `test`, `chore`, `perf`, `ci`.
4. Open a pull request with the [template](.github/pull_request_template.md) filled in. Keep it to one ticket. Attach before and after screenshots for UI changes.
5. CI must be green, and another team member reviews. Squash or merge as the reviewer prefers. Never push to `main`.

## Checks to run before you push

| Area | From | Commands |
|---|---|---|
| API | `api/` | `ruff check . && ruff format --check . && mypy app && pytest -q` |
| Web | `web/` | `npm run lint && npm run typecheck && npm test` and `npm run test:e2e` |
| ML | `ml/` | `ruff check . && ruff format --check . && pytest -q` |

- **API tests wipe the database** that `DATABASE_URL` points to. Use a throwaway database (CI uses `ats_test`), never one with data you care about. For `tests/test_hiring_flow.py`, use a separate Redis database such as `redis://localhost:6379/1`.
- The web e2e test needs `npx playwright install chromium` once.
- A pull request also runs [security scans](docs/security-scans.md): pip-audit, npm audit, Bandit and gitleaks. Each fails on a finding nobody has triaged. Fix it, or triage it with a ticket or a written reason in the ignore file next to the tool.

## Changing specific things

**The API.** [docs/openapi.yaml](docs/openapi.yaml) and [docs/api_spec.md](docs/api_spec.md) are the contract between the back end and the web app. Change the contract and the code in the same pull request, then run `npm run gen:api` in `web/` and update the typed helpers and the mock handlers (register new handler groups in both `browser.ts` and `server.ts`). Never hand-edit `web/src/api/generated/schema.ts`.

**The database.** Add an Alembic revision in `api/alembic/versions/` (numbered `0NN_name`). Every table that holds tenant data needs an `org_id`. If it holds personal data, add it to the [deletion test plan](docs/candidate-deletion-test-plan.md) and the [risk assessment inventory](docs/risk-assessment.md#what-personal-data-lives-where).

**The parsed-CV schema.** Bump `SCHEMA_VERSION`, update the changelog in [docs/ml/parsed-cv-schema.md](docs/ml/parsed-cv-schema.md), and ask the back-end and front-end developers to review.

**The scorer or its weights.** The `model_version` changes by itself when settings change. Then, in the same pull request:
1. Run the evaluation and the [fairness check](docs/ml/fairness-check.md), and commit the results.
2. Update the [model card](docs/ml/model-card.md), its JSON summary and its change log. A test fails until the summary names the current version.
3. Confirm the regression test passes, or explain why scores moved ([scorer regression](docs/ml/scorer-regression.md)).

**The web app.** Read `web/AGENTS.md`: this Next.js version has breaking changes, so check `web/node_modules/next/dist/docs/` before writing Next.js code. Follow [DESIGN.md](DESIGN.md). List pages keep their state in the URL (`components/jobs/` is the reference). Role checks in the UI are for convenience only: the API is the source of truth.

**Documentation.** Update the docs in the same pull request as the behaviour they describe. Put numbers next to the experiment that produced them, as the [model card](docs/ml/model-card.md) does.

## Reporting a problem

- A bug or a question: open an issue with the steps, what you expected, and what happened.
- **A security or privacy problem:** do not open a public issue. Tell the maintainers directly.
