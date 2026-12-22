# ATS Scorer web app

Next.js (App Router) + TypeScript + Tailwind + shadcn/ui frontend. See the repository root `README.md`
for the full local setup (Docker, API) and `CLAUDE.md` for architecture notes.

## Run it

```bash
npm install
npm run dev          # http://localhost:3000 (or the next free port)
```

`NEXT_PUBLIC_MOCK_API` decides where requests go:

- `true` (the default): [MSW](https://mswjs.io) answers every API call in the browser, so no backend is needed.
  Sign in with `admin@demo.com`, `recruiter@demo.com` or `viewer@demo.com`, password `DevOnly123!`.
- `false`: requests go to the real API at `NEXT_PUBLIC_API_URL` (default `http://localhost:8000/api/v1`).

Restart `npm run dev` after changing it.

The app shows a slim "Demo data" banner above the header (and on the sign-in page) whenever the data is
synthetic: always with the mocks, and with a real API when `NEXT_PUBLIC_DEMO_DATA=true`. The demo
deploy (`deploy/compose.yaml`) sets it, and so should anything else that serves the Larkfield
organization from `make demo-data`. A real workspace leaves it off, and no banner is rendered.

### CV upload scenarios

With the mocks on, what happens to an uploaded CV is chosen by its **file name**, so every state of the
upload and processing flow can be reproduced by hand, in a test or in a demo. Put the marker between
separators (`-`, `_`, space or the dot), in any case: `alex-needs-review.pdf`, `Alex_Encrypted.PDF`. A name
with no marker takes the default. Status moves one step per status check, not with the clock, so a given
file always goes through the same states. The file itself must still be a real PDF (it starts with
`%PDF-` and ends with `%%EOF`), as the real API requires.

| Marker                                                 | What you see                                                                                         |
| ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------- |
| _(none)_ or `parsed`                                   | queued, extracting, parsed                                                                           |
| `needs-review`                                         | queued, extracting, needs review                                                                     |
| `extracted`                                            | queued, extracting, text extracted (all the real backend can do today)                               |
| `ocr`                                                  | parsed, with "OCR used" and 4 pages                                                                  |
| `slow`                                                 | seven checks in extracting before parsed (shows the backoff)                                         |
| `stuck`                                                | never leaves the queue                                                                               |
| `timeout`                                              | times out and retries by itself twice ("attempt 2 of 3"…), then fails "Gave up after 3 attempts."    |
| `encrypted`, `corrupt`, `no-text`, `too-many-pages`    | fails with the backend's exact message and a hint (retrying won't help)                              |
| `fail-then-ok`                                         | fails with a temporary error; **Retry** works                                                        |
| `queue-down`                                           | uploaded but already failed (`queue_unavailable`); the first **Retry** fails again, the second works |
| `poll-error`                                           | the first two status checks fail with a server error, then it recovers                               |
| `poll-lost`                                            | every status check fails: "We lost contact…" with **Check again**                                    |
| `upload-413`, `upload-415`, `upload-403`, `upload-404` | the server refuses the upload                                                                        |
| `upload-500`, `upload-offline`                         | the server fails / the request never arrives                                                         |

Files over 10 MB or that aren't PDFs are refused in the browser before anything is sent. A few CVs in
the fixtures start mid-processing (`waiting-in-queue.pdf`, `being-extracted.pdf`), so opening those
candidates shows polling picking up where it left off. The scenarios live in
`src/mocks/scenarios/cv-scenarios.ts`; `cv-scenarios.test.ts` runs every one through the real handlers
and fails if a scenario has no test.

## Users and invitations

The Users page (`/users`, admins only) and the accept-invite page (`/accept-invite`) use the B-15 API. In
mock mode, `src/mocks/handlers/users.ts` copies the real service's rules and
error texts, so the UI is written against real behaviour: the last active admin can't be demoted or
deactivated, you can't deactivate yourself, and every unusable invitation gets the same 400.

The demo org has extra members (`src/mocks/fixtures/users.ts`), with the usual password. `admin@demo.com`
is the **only** admin, so demoting or deactivating it shows the last-admin message; `former@demo.com` is
inactive and can't sign in. Open an invitation page with one of these fixed tokens (mock mode only):

| Link                                       | What it shows                                      |
| ------------------------------------------ | -------------------------------------------------- |
| `/accept-invite#token=demo-valid-invite`   | the form, for `new.colleague@demo.com` (recruiter) |
| `/accept-invite#token=demo-expired-invite` | the expired page, once the form is submitted       |
| `/accept-invite#token=demo-used-invite`    | the same expired page                              |
| `/accept-invite` (no token)                | the expired page straight away                     |

The token lives in the URL **fragment**, which browsers never send to a server, and goes to the API in
the request body; the page removes it from the address bar once read. Mock state is held in memory, so
a full page load resets it (invitations created on `/users` are gone after a reload).

## Theme

The sun/moon/monitor button in the header (and in the corner of the login and register pages) switches
between **Light**, **Dark** and **System**. System follows the operating system and is the default. The
choice is saved in the browser (`localStorage`, key `ats-theme`) and applied by a small script in `<head>`
before the first paint, so there is no flash of the wrong theme. Dark mode is the `.dark` palette in
`src/app/globals.css`, switched on by a `dark` class on `<html>`; use the theme tokens (`bg-background`,
`text-muted-foreground`, ...) in new components and add a `dark:` variant for any fixed colour.

To reset it, delete `ats-theme` in DevTools > Application > Local Storage. In Playwright, use
`test.use({ colorScheme: "dark" })` to emulate a dark OS (see `e2e/theme.spec.ts`).

## Dev-only routes and the labeling tool

A route file named `page.dev.tsx` or `route.dev.ts` exists **only while `npm run dev` runs**.
`next.config.ts` adds the `dev.tsx` / `dev.ts` page extensions for the dev server and for nothing else, so
`next build` and `next start` treat these files as ordinary unused files: the route is not compiled, not
traced into the standalone image and answers 404. `src/lib/dev-routes.ts` holds the rule. The first such
route is `/dev/labeling` (not linked from the app; type the URL).

**`/dev/labeling`** is the tool for rating the L-9 evaluation set (`ml/evaluation/`: 30 pairs, 3 jobs, 22 CVs).
It shows a CV in the browser's PDF viewer next to its job, and saves your progress in `localStorage`
(per name, so several raters can share a browser).

| Key                        | Does                                                                |
| -------------------------- | ------------------------------------------------------------------- |
| `0` `1` `2` `3`            | Rate the pair and move on                                           |
| `S`                        | Skip (leave it unrated; an existing rating is kept)                 |
| `U`, `Backspace`, `Ctrl+Z` | Undo the last rate or skip, as often as you like. Survives a reload |
| `←` `→`                    | Look at the previous or next pair without changing anything         |
| `E`                        | Export the CSV                                                      |
| `?`                        | Help                                                                |

Enter your name first (Enter in the box hands the keyboard to the shortcuts); it names the file. **Export CSV**
downloads `<name>.csv`: a copy of `ml/evaluation/pairs.csv` with the `rating` column filled in, which is what
L-9 reads. Save it in `ml/evaluation/ratings/` and run `python -m ats_scoring.evaluate` from `ml/`. Pairs you
did not rate stay empty, and L-9 ignores them. Keys go to the PDF viewer while it has the focus: click outside
it to use the shortcuts again. If `ml/evaluation/` is rebuilt, ratings saved for the old version are not applied;
the page offers to download them and start over.

**Adding another dev-only route:** name it `page.dev.tsx` / `route.dev.ts`, keep its code inside its folder,
do not import it or link to it from other code, and do not use the typed `PageProps<"…">` helpers (they do not
exist for a route a build leaves out). `src/app/dev/labeling/isolation.test.ts` and
`e2e/dev-routes.spec.ts` (which checks a real production build) will tell you if it leaks.

## Checks

```bash
npm run lint
npm run typecheck
npm run format       # prettier --write
```

## Testing

There are two layers:

| Layer            | Tool                                                                                                                          | Where                                | What it is for                                        |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ | ----------------------------------------------------- |
| Component / unit | [Vitest](https://vitest.dev) + [React Testing Library](https://testing-library.com/docs/react-testing-library/intro/) (jsdom) | `src/**/*.test.tsx` next to the code | One component or function at a time, fast, no browser |
| End-to-end smoke | [Playwright](https://playwright.dev) (Chromium)                                                                               | `e2e/*.spec.ts`                      | The real app in a browser, against the MSW mocks      |

### One-time setup

```bash
npm install
npx playwright install chromium     # downloads the browser Playwright drives (about 150 MB)
```

### Run the tests

```bash
npm test                  # component tests, once
npm run test:watch        # component tests, re-run on change

npm run test:e2e          # end-to-end smoke test
npx playwright test --headed        # watch the browser while it runs
npx playwright test --ui            # Playwright's interactive UI mode
npx playwright show-report          # open the HTML report from the last CI-style run
```

`npm run test:e2e` builds the app with `NEXT_PUBLIC_MOCK_API=true`, starts it on port **3100** (so it
never clashes with `npm run dev`), runs the tests and stops the server. The first run takes a minute
for the build. Locally Playwright reuses a server that is already running on 3100; in CI it always
starts a fresh one. A `"next start" does not work with "output: standalone"` warning in the output is
expected and harmless here.

On Windows PowerShell, if `npm` fails with "running scripts is disabled", either run
`Set-ExecutionPolicy -Scope CurrentUser -ExecutionPolicy RemoteSigned` once, or call `npm.cmd`
instead (for example `npm.cmd test`).

### What is covered

- `src/components/common/pagination.test.tsx`: an example component test. Renders `Pagination`, clicks
  its buttons like a user and checks what is shown. Copy it as a template.
- `e2e/login-to-jobs.spec.ts`: the flow from a signed-out visit to the jobs list. Redirect to
  `/login?next=…`, wrong password error, successful login back to `/jobs`, search and paging kept in the
  URL, and the session surviving a reload.
- `e2e/job-form.spec.ts`: create, edit, close and archive a job, and the list-to-detail link.
- `e2e/candidates.spec.ts`: the candidates list (search and paging in the URL), a profile, the empty and
  not-found states, and a viewer being kept out.
- `e2e/cv-upload.spec.ts`: uploading CVs and following them to parsed, needs review and failed, retry,
  files refused in the browser, a refused upload, and polling stopping when the page is left.
- `e2e/users.spec.ts`: user management (last-admin and self-deactivation messages, role change,
  deactivation, invite link and copy), a recruiter being kept out, accepting an invitation and signing
  in, and the expired-invite page.
- `src/mocks/handlers/users.test.ts`: the user-management mock's rules (last admin, self-deactivation,
  invitation tokens), run in Node.
- `src/mocks/scenarios/cv-scenarios.test.ts`: every CV upload scenario, run through the real mock
  handlers in Node. Add a scenario and this fails until it has a test.
- `src/components/candidates/use-cv-polling.test.tsx`: the backoff schedule and every way polling stops
  (final status, leaving the page, 404, repeated failures, time budget), with fake timers.

The end-to-end tests rely on the mock data: the demo accounts (`src/mocks/fixtures/auth.ts`), the extra
members and invitation tokens (`src/mocks/fixtures/users.ts`), 25 jobs (`src/mocks/fixtures/jobs.ts`)
and 28 candidates (`src/mocks/fixtures/candidates.ts`), of which Emilia Santos has no CV and no
applications. If you change those fixtures, update the numbers in the specs.

### Seeded end-to-end tests (F-28)

`e2e/seeded/` runs the three personas of the demo through the real stack: no mocks, the API, the
worker and Postgres from Docker, and the Larkfield Software organization that `make demo-data` builds
(L-32, [docs/demo-script.md](../docs/demo-script.md)). It is a separate suite with its own config,
`playwright.seeded.config.ts`, and `npm run test:e2e` does not run it.

```bash
scripts/e2e-stack.sh up        # from the repo root: back end + demo data, about 8 minutes the first time
cd web && npm run test:e2e:seeded
scripts/e2e-stack.sh down      # deletes the stack and its data
```

Next to a dev stack that already uses port 8000, start the test stack on another port and tell the
tests where it is: `E2E_API_PORT=8010 scripts/e2e-stack.sh up`, then
`E2E_API_URL=http://localhost:8010/api/v1 npm run test:e2e:seeded`. The stack is its own Compose
project (`ats-e2e`), so it doesn't touch the data of the dev one. `docker-compose.e2e.yml` lists what
differs: higher rate limits, the 0.5 review confidence the demo data needs, and the web origin the API
accepts (`http://localhost:3100`). Against a stack with another password, set `E2E_PASSWORD`.

| Spec                     | Persona                           | Covers                                                                                                                                                                                                                                                                                                                                                       |
| ------------------------ | --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `recruiter.spec.ts`      | Maya (recruiter)                  | creating, editing and closing a job; adding a candidate, uploading a PDF, reviewing and correcting what the parser read; the ranked list, and rejecting a candidate with a required reason                                                                                                                                                                   |
| `viewer.spec.ts`         | Daniel (viewer)                   | the shortlist Maya made, and that no page he can reach has a control that writes (no stage dropdowns, edit, reject, upload, invite or admin links)                                                                                                                                                                                                           |
| `pipeline-board.spec.ts` | Maya (recruiter), Daniel (viewer) | the pipeline board (F-31): moving a candidate by keyboard, by mouse and with the Move menu; Escape; dropping on Rejected (cancel snaps back and sends nothing, confirm is final); reduced motion; the viewer's read-only shortlist columns. Moves go back where they came from, except the rejection, which uses up one candidate of DevOps Engineer per run |
| `admin.spec.ts`          | Priya (admin)                     | inviting a colleague who joins and is then deactivated; the audit log exported as CSV; turning automatic deletion on and off behind its confirmation; the fairness dashboard                                                                                                                                                                                 |

The specs are independent and rerunnable on the same data: whatever a test creates has a name of its
own (`unique()` in `e2e/seeded/support/personas.ts`), a test that changes a setting puts it back, and
the rejection test takes the best candidate that nobody has decided on yet. What they do not do, because
the app has no screen for it yet: publish a draft job or apply a candidate to a job. The ranked list and
rejection therefore use a seeded job.

### Long lists: 10,000 candidates (F-30)

`e2e/seeded/large-lists.spec.ts` checks that no list page fetches or renders a whole data set (request
counts, page sizes, filter parameters, DOM size, long tasks). It needs the stack loaded with
10,000 candidates and skips itself otherwise:

```bash
E2E_API_PORT=8010 scripts/e2e-stack.sh load     # from the repo root, after `up`; adds the fixture job
E2E_API_URL=http://localhost:8010/api/v1 npx playwright test -c playwright.seeded.config.ts large-lists
```

`e2e/seeded/lazy-charts.spec.ts` holds back or fails the charts' script chunk to check the skeleton,
the retry, reduced motion and layout shift; it runs with the rest of the seeded suite. How to take
Lighthouse numbers, and what they were: [docs/frontend-performance.md](../docs/frontend-performance.md).

### Writing tests

- Component tests: name them `*.test.tsx` next to the component, import `describe`, `it`, `expect`
  and `vi` from `vitest` (there are no globals), and prefer queries by role or label
  (`getByRole`, `getByLabelText`) over test ids, as the example does.
- End-to-end tests: put them in `e2e/`, use role/label locators and Playwright's auto-waiting
  assertions (`await expect(...)`), never fixed sleeps. Keep this suite small: it is a smoke test.

### In CI

`.github/workflows/ci.yml` runs `npm test` in the `web` job and the Playwright smoke test in the
`web e2e` job. Neither needs the API, a database or Docker. When the e2e job fails, download the
`playwright-report` artifact from the run and open `index.html` (it includes a trace on retry).

The `web e2e (seeded)` job starts the back end with `scripts/e2e-stack.sh up` and runs the seeded
suite. When it fails, download `playwright-report-seeded` (trace of the first retry, screenshots, the
HTML report) and `e2e-backend-logs` (what the API and the worker said).
