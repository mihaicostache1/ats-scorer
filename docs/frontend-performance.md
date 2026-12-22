# Frontend performance (F-30)

What was measured on the production build of the web app, what was changed because of it, and
what is left. The API side at 10,000 candidates is in [performance.md](performance.md) (B-31); this
page only repeats API numbers where the web app's behaviour depends on them.

## Summary

- The charts' drawing code (Recharts, about 125 KB gzipped) is a separate chunk, loaded only when a
  fairness chart is on screen. A labelled glass skeleton of the chart's exact height holds its place,
  so nothing moves when it arrives (layout shift 0.000 in every run).
- The form dialogs ("Add candidate", "Invite user") load when they are first opened, or when someone
  reaches for the button. The form library and its validation schema are no longer part of the
  Candidates and Team pages: 54 KB less transferred on Candidates in Lighthouse (the analyzer's
  gzip estimate says about 90 KB for each of the two pages).
- The shell no longer ships zod. Client code read `NEXT_PUBLIC_*` through `@/env` (zod-validated);
  it now reads `lib/public-env.ts`, which has the same names and defaults without the library.
  `public-env.test.ts` fails if the two disagree.
- Opening a job for editing used to read every unranked candidate of the job in pages of 100, one
  full server-side load each, to say how many would be rescored. It now asks only when a change
  would rescore, reads at most three pages and says "about 10,000 candidates" when it stopped early.
- Pagination writes long counts with thousands separators ("Showing 1 – 20 of 10,300").
- No list fetches the whole data set. See [10,000 candidates](#10000-candidates).

## Lighthouse

### How to run it

Lighthouse measures a page it can open, and every page of the app is behind a sign-in, so the run
has to carry the session.

1. Build for the real API and serve it: `NEXT_PUBLIC_MOCK_API=false NEXT_PUBLIC_API_URL=<api>/api/v1 npm run build`, then `npm run start -- -p 3100`. The API's CORS allows `http://localhost:3100`.
2. Load the data: `scripts/e2e-stack.sh load` (see below), so the lists are long.
3. Open a Chromium with a **persistent profile**, sign in once (cookies are `httpOnly`, so the
   profile is what carries them), then run Lighthouse against that browser's debugging port. A fresh
   context lands on `/login` and you measure the login page.
4. Cold cache, mobile preset with simulated throttling (Lighthouse's default), median of at least
   three runs. Do not reuse storage between runs: a warm HTTP cache hides the bundle size.
5. Compare against a build of the base commit made the same way **in the same session**. Absolute
   TBT moves by 50 to 100 % with whatever else the machine is doing; a before/after taken minutes
   apart is the only reading to trust.

The runner used for this ticket lives outside the repository on purpose (it is a measuring tool,
not a test). Nothing in CI depends on Lighthouse.

### Results

Mobile, simulated 4x CPU and slow 4G, cold cache, signed in as an admin, 10,000 candidates in the
database. Median of 3. Base is the F-29 commit (`c381631`); after is this branch before the dialogs
were made lazy, measured back to back with the base. Candidates is shown again at the end with the
dialogs.

| Route         | Score (base → after) | LCP ms        | TBT ms        | JS transferred | Unused JS    | CLS   |
| ------------- | -------------------- | ------------- | ------------- | -------------- | ------------ | ----- |
| Overview      | 86 → 86              | 4011 → 3987   | 136 → 142     | 270 → 237 KB   | 71 → 47 KB   | ≈ 0   |
| Ranked list   | 84 → 84              | 4078 → 3937   | 172 → 202     | 292 → 259 KB   | 71 → 46 KB   | 0     |
| Fairness      | **66 → 77**          | 4557 → 4506   | **758 → 329** | 397 → 396 KB   | 149 → 146 KB | 0     |
| Audit log     | 80 → 87              | 4002 → 3789   | 344 → 165     | 279 → 247 KB   | 93 → 69 KB   | 0     |
| Candidates    | 87 → 87              | 3690 → 3691   | 163 → 198     | 295 → 294 KB   | 70 → 71 KB   | 0     |
| Candidates, with lazy dialogs | 87 → 88 | 3690 → 3568 | | 295 → **240 KB** | 70 → 46 KB | 0 |

How to read it:

- **LCP is dominated by something this ticket does not change.** Every page is client-rendered
  behind `RequireAuth`: the shell shows a skeleton until `GET /auth/me` returns, and the page's
  content needs its own request after that. Lighthouse's simulation puts that at about 4 s on a
  throttled phone. The same pages paint in about 0.6 s in a real browser on this machine. Moving
  the session check to the server (middleware or a server layout reading the cookie) would help every
  route at once; it changes how the app is authenticated and is not a performance tweak, so it is
  listed under [what is left](#what-is-left).
- **Fairness is the one page that moved a lot.** The chart code used to be evaluated during the
  page's first load, which was most of its 758 ms of blocking time. The same bytes still arrive on
  this page (the page needs the charts), but after the page is usable, and in a chunk of their own.
  The other routes never download it.
- **The shell lost about 33 KB gzipped** from the zod change, visible on Overview, Ranked and Audit.
  Next and React are about 174 KB gzipped and cannot move; Base UI (menus, buttons, dialog
  primitives), with its floating-ui dependency, is about 63 KB; the `cn` helper about 10 KB; icons
  about 10 KB.
- **TBT in two rows went up slightly** (Ranked 172 → 202, Candidates 163 → 198) with fewer bytes. At
  three runs and a machine with other work on it this is inside the spread; do not read it as a
  regression or as a result.
- **Backdrop blur.** A page has 3 to 14 elements with `backdrop-filter` and no long task points at
  paint: the heaviest main-thread items are script evaluation (about 760 ms on the fairness page
  under 4x throttling) and style/layout (about 200 ms). No change was made to the glass styling.

### Where the bytes are

`next analyze --output` writes the module graph per route to `.next/diagnostics/analyze/data/`.
Attributing the initial client JS of the Candidates page (about 391 KB gzipped, estimated, before
the dialogs were lazy): Next and React 174 KB, zod 69 KB, Base UI 52 KB, react-hook-form 14 KB,
lucide 11 KB, `cn` 10 KB, the app's own components about 30 KB. After the change the estimate for
that page is 296 KB (Team: 388 → 302 KB), and zod and react-hook-form are no longer in it. They
still load, as they should, on pages that use them on arrival (the analyzer shows zod on
`/retention` and on the fairness page, which parses its report with it); the dialog split covers the two list pages whose forms were behind a button. These
figures are the analyzer's gzip estimates; the table above is what Lighthouse saw on the wire.

The mock service worker bundle (about 108 KB gzipped) is emitted but is only downloaded when
`NEXT_PUBLIC_MOCK_API` is true, which is not the case for a build for the real API.

## Lazy charts

`components/fairness/comparison-chart-canvas.tsx` is the only file that imports Recharts.
`fairness-charts.tsx` keeps the figure's frame (caption, legend, the "Show the data table" details
with the numbers) and loads the canvas with `React.lazy`.

- **No layout shift.** The chart's slot is a fixed `h-64` box in both states. The skeleton is a glass
  panel (hairline border, faint cobalt tint) with six decorative bars; the chart replaces it in the
  same box. `e2e/seeded/lazy-charts.spec.ts` measures the figure's top and height before and after
  and the page's layout-shift total (under 0.02 in the test, 0.000 in practice).
- **Announced once.** The skeleton is one `role="status"` named "Loading chart: <title>", and its bars
  are `aria-hidden`. The title, legend and data table are on screen from the first paint, so the
  numbers are reachable by keyboard and screen reader while the drawing loads.
- **Reduced motion.** The shimmer is static under `prefers-reduced-motion` (the global rule ends
  animations at once), and the test checks both that and that it loops when motion is allowed.
- **Failure.** If the chunk can't be fetched (offline, a deploy replaced it), an error boundary shows
  an alert, "Couldn't load the chart. The table below has the same numbers.", with a "Try again"
  button (44 px) that fetches again. The test aborts the chunk, then lets it through and clicks.
- **Not preloaded on mount.** An earlier version started the import when the dashboard mounted. It
  competed with the page's own content and made the fairness LCP worse, so the chart's first render
  starts the import instead.

## 10,000 candidates

### Load it

```bash
E2E_API_PORT=8010 scripts/e2e-stack.sh up       # a throwaway stack, not your dev database
E2E_API_PORT=8010 scripts/e2e-stack.sh load     # +10,000 candidates, one open job, 10,000 audit events, scored
cd web && E2E_API_URL=http://localhost:8010/api/v1 npx playwright test -c playwright.seeded.config.ts large-lists
```

`api/scripts/load_fixture.py` takes `--size` and `--audit` (both default to 10,000) and `--org-slug`
(default `larkfield`). It writes through SQL the way the B-31 benchmark does (random 384-dimension
vectors, `@load.example.test` addresses, two CV documents each), then scores the job with the same
function the worker uses. It can be run again: existing rows are skipped. On this machine seeding
took 17 s and scoring 23 s. The spec skips itself when the fixture job is missing, so it does not
break a stack that was not loaded.

### What the app does with a long list

| Page                | Behaviour at 10,000                                                                                                       |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Candidates          | 10 per page, one request per page change; typing is one request after a 300 ms pause; page 500 is one request.            |
| Ranked list         | 20 per page, one request per change, filters and sort sent to the server; six stage counts are `per_page=1`.              |
| Audit log           | 50 per page, 6 requests on load and 3 per page change; users and jobs (for names) are read once and kept while paging.    |
| Job editor          | No request for the job's candidates on open; at most three pages when a change would rescore (was: all of them).          |
| DOM size            | Under 4,000 elements on every list page, at most 100 rows. No page renders more rows than it asked for.                   |
| Long tasks          | None over 500 ms on the list pages, while loading, paging, filtering and searching.                                       |

`e2e/seeded/large-lists.spec.ts` asserts the request counts, page sizes, filter parameters, DOM size
and long tasks, so a change that fetches a whole list or renders it all fails there. Sorting is
the ranked list's sort control (server-side); the Candidates table has no sortable headers and is
fixed name-ascending, so there is nothing to sort client-side.

Keyboard and screen reader behaviour of the lists did not change: the Pagination buttons are real
buttons with names, the result count is announced in a polite live region, and each loading area has
its one labelled status.

### What is slow, and is not the web app's

Two API behaviours dominate the time on these pages. Both are design choices recorded in
[performance.md](performance.md) and neither is a bug in the web app, so the web app was not
changed to hide them and the API was not rewritten in a frontend ticket. They are findings for a
follow-up.

1. **`GET /jobs/{id}/ranked-candidates` loads every application of the job** (candidate JSON and
   embedding fingerprints), computes status, filters and sorts in Python, and only then slices a
   page. It takes about 1.5 s on this machine (Docker on Windows) **whatever `per_page` is**:
   `per_page=1` costs the same. B-31's target is p95 ≤ 750 ms on an M5 Mac; this machine is slower
   than that, but the shape (cost proportional to the job's applications, not to the page) is what
   matters. Paging, filtering and sorting in SQL, or caching the computed ranking per scoring run,
   would make the page cost proportional to the page.
2. **`GET /candidates` builds a `DuplicateDetector` for the organization on every request.** It loads
   the names, emails and phones of all the organization's candidates and compares each listed row
   against them. About 380 ms at 10,000, linear in the organization's size (165 ms for a search with
   no results). The list uses the result for a "possible duplicate" badge. Computing it for the
   page's rows only, from an index, or on write, would remove it.

For comparison, the audit log answers in about 15 ms and jobs, users and fairness reports in 12 to
30 ms at the same size.

The web app is kind to both: one request per user action, no refetch of what it has, and the editor
no longer multiplies the ranked-list cost by the number of pages.

## What is left

- **Session check before first paint (LCP).** See the note under the table. A server layout that
  reads the cookie and renders the shell with the user would remove the "skeleton until
  `/auth/me`" step. It touches authentication, so it needs its own ticket and review.
- **The two API paths above.**
- **Lazy-loading the header menu and the rest of the shell.** About 60 KB gzipped of Base UI sits in
  every page. Splitting it would put a loading state in front of the navigation and the user menu
  that every page has, for a gain that is small next to the 174 KB floor, and keyboard and
  screen-reader users would pay first. Judged not worth it.
- **Real-device and desktop numbers.** Everything above is the mobile preset on one machine.
- **More than 10,000.** Not measured, as before ([known-limitations.md](known-limitations.md)).
