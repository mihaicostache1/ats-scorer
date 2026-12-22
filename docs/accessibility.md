# Accessibility audit (F-27)

Target: WCAG 2.2 level AA across the web app. This page records how it was checked, what was found, what was fixed, which flows were verified and what is still not covered. The design rules are in [DESIGN.md §8](../DESIGN.md#8-accessibility-wcag-22-aa-target).

## Summary

- axe-core (WCAG 2.0, 2.1 and 2.2 A and AA, plus best-practice rules) reports **no violations** on 3 public pages and 15 signed-in pages (including `/how-scoring-works` and `/fairness`, served by the demo mocks) in the light and dark themes, and on the open rejection dialog, invite dialog and score panel.
- Against the real API, the same holds for `/how-scoring-works`, `/fairness`, `/audit`, `/retention`, `/users`, `/overview`, a job's ranked list with the score panel open, the audit-log drawer and the retention dialog.
- Lighthouse accessibility is **100** on `/`, `/login` and `/register` (Lighthouse 12.8, production build).
- Colour contrast is held by a unit test on the design tokens (`src/lib/contrast.test.ts`) and by axe in the e2e suite.
- **Not done:** no test with a real screen reader (NVDA, JAWS, VoiceOver), and no manual 1.4.12 text-spacing or 1.4.13 hover-content check. See [What is not covered](#what-is-not-covered).

## How to run it

From `web/`:

| Command | What it runs | Needs |
|---|---|---|
| `npm run test:a11y` | `e2e/accessibility.spec.ts`: axe on every route in both themes, open dialogs and panels, keyboard and focus flows, forced colours, reduced motion, 320px reflow, sign-in and form errors | Nothing; builds with mocks and serves on :3100 |
| `npm run test:a11y:live` | `e2e/accessibility-live.spec.ts`: the pages the mocks don't cover (fairness charts and tables, audit log and drawer, retention, "How scoring works", decision history) | The API on :8000 with the demo org (`make seed` or `make demo-data`) and `npm run dev` on :3000 with `NEXT_PUBLIC_MOCK_API=false`. Override with `A11Y_LIVE_URL`, `A11Y_LIVE_EMAIL`, `A11Y_LIVE_PASSWORD`. |
| `npx vitest run src/lib/contrast.test.ts` | Token contrast, both themes | Nothing |
| `npm run test:e2e` | Everything above except the live spec, with the other e2e tests (it is part of CI) | Nothing |

Lighthouse is not a dependency. It was run once: build and serve the app (`npm run build && npm run start -- -p 3100`), then `npx lighthouse@12 http://localhost:3100/login --only-categories=accessibility,best-practices --chrome-flags="--headless=new"` with `CHROME_PATH` set to Playwright's Chromium. Only public pages can be audited this way, because the session is a cookie.

### Why the scans are set up as they are

- **Glass makes contrast unmeasurable.** axe cannot compute a colour behind a translucent, blurred surface and reports "incomplete" instead. The scans run twice: once as is, and once with a style that makes glass opaque (the colour it falls back to, see DESIGN.md "Glass fallbacks"), with only `color-contrast` enabled. Passing both means the text is readable on the opaque fallback; the translucent version is bounded by the worst-case measurements in DESIGN.md.
- **Motion is reduced for the scans** (`reducedMotion: "reduce"`). Mid-animation frames blend colours, and one early run reported 4.44:1 on text that is 7:1 once the page stops moving.
- **`bypassCSP` is on in the scans only**, because injecting the opaque-glass stylesheet is otherwise blocked by the app's own CSP.
- **A scan with no violations proves less than it seems.** axe finds roughly a third of WCAG failures. The rest (reading order, whether a label makes sense, focus behaviour) is covered by the keyboard tests below and by the manual notes.

## Findings and fixes

Baseline: 36 scans (18 routes, two themes) before any change found serious violations on 30 of them.

### Names, labels and structure

| Finding | WCAG | Fix |
|---|---|---|
| Account menu, "Previous page", the back link and "Check CV" had an `aria-label` that did not contain the visible text, so a voice-control user saying what they see failed | 2.5.3 | The visible text is now part of the name: `backLinkName()`, a visible "Previous" button, and a `sr-only` suffix for the name instead of an `aria-label` |
| Empty and error states used a fixed `h3`, so pages skipped from `h1` to `h3` and a whole-page state had no `h1` | 1.3.1, 2.4.6 | `EmptyState` and `ErrorState` take `headingLevel` (default 2). States that replace a page pass `1`, so the route announcer reads them too |
| Two "Pagination" navs on one page, duplicate regions on the marketing page | 1.3.1 | `Pagination` takes a `label`; the ranked list names each group's pagination |
| `/login` and `/register` had no `main` landmark | 1.3.1 | The auth layout has a `header` and a `main` |
| Empty `<th>` in the ranked tables | 1.3.1 | `sr-only` "Actions" |
| Count badges used `aria-label` on a `span`, which is not allowed | 4.1.2 | Visible number hidden from assistive tech, the full phrase in `sr-only` text |
| `aria-describedby` on form fields pointed at description and message ids that were not rendered | 4.1.2 | `FormItem` tracks which ids exist; `FormControl` references only those |
| Rejection dialog `fieldset` carried `aria-required` and `aria-invalid`, which are not allowed on it | 4.1.2 | `role="radiogroup"` |
| Fairness "Report details" list had a wrapper `div` between `dl` and the term and value | 1.3.1 | `Fact` takes a `className`; no wrapper (found by the live scan) |
| The marketing product preview was a figure full of fake controls | 4.1.2 | `role="img"` with a description, the content `inert` |

### Colour and contrast

| Finding | WCAG | Fix |
|---|---|---|
| The outline of fields, checkboxes, selects and switches was `border-strong`: 1.6:1 on white (light) and 1.8:1 on a card (dark) | 1.4.11 | New `--control-border` token: `#78849C` light (3.8:1 on white), `#5F70A0` dark (3.5:1 on a card). Applied as `border-control`; the switch's off track uses it too |
| Placeholder text was `muted-foreground` at 80% opacity, about 3.8:1 | 1.4.3 | Full `muted-foreground` (6.3:1) |
| "Strong" score band: Ink text on light Cobalt inside a `.light` preview was 3.1:1, because `dark:` matches inside a nested `.light` scope | 1.4.3 | `text-primary-foreground` instead of a `dark:` override |
| An "Example data" label on a white marketing section was 2.5:1 when the OS was dark, because it followed the OS rather than the section | 1.4.3 | `light` and `dark` scope classes on each marketing section |

All text pairs in the tokens already met 4.5:1 and the DESIGN.md measurements hold; they are now enforced by `src/lib/contrast.test.ts` (66 checks). That test fails if `--control-border` goes back to the old value.

### Focus

| Finding | WCAG | Fix |
|---|---|---|
| Focus rings are box-shadows, which Windows High Contrast (forced colours) does not draw, so focus disappeared | 2.4.7, 2.4.13 | A `@media (forced-colors: active)` rule in `globals.css` draws a 2px `Highlight` outline on `:focus-visible`; the CV file chooser, which draws its ring on a label, gets the same. Verified by removing the rule: the outline goes from `solid 2px` to `none` |
| A focused element could end up under the sticky header | 2.4.11 | `scroll-padding-top: 4.5rem` on `html`. The Tab sweep checks that nothing in `main` lands under the header |

### Toasts

| Finding | WCAG | Fix |
|---|---|---|
| Toasts disappeared after a fixed 5 s whether or not they were being read, and success toasts used `role="alert"` (assertive) | 2.2.1, 4.1.3 | Errors and warnings last 10 s, others 5 s; the timer pauses while the pointer or focus is on the toast and resumes with the time left. Only errors and warnings use `role="alert"`; the viewport is a polite live region. `duration: 0` keeps a toast until dismissed |

### Motion

All CSS transitions and animations are behind the `--motion-*` tokens, which `prefers-reduced-motion: reduce` sets to near zero; staggered entrances, the hover nudge and glow, the loading pulse and the page transitions were all inspected. The one loop that stays under reduced motion is the spinner and the indeterminate bar, because they show that work is in progress. `e2e/accessibility.spec.ts` walks the main pages with reduced motion and fails on any other animation, transition or infinite loop, and checks that smooth scrolling is off. The fairness charts (Recharts, animated from JavaScript) are checked in the live spec: no running animation.

## Flows verified

"Keyboard" below means only Tab, Shift+Tab, Enter, Space, arrows and Escape, scripted in Playwright. It checks focus position and the accessibility tree, not what a screen reader says.

| Flow | Checked | By |
|---|---|---|
| Skip link | First Tab stop, visible, moves focus to `#app-main` | `accessibility.spec.ts` |
| CV upload (F-10) | The file chooser is reachable by Tab and shows a focus ring; the drop zone is a named group with its hint attached; a non-PDF is announced with `role="alert"`; progress is a polite live region; failed CV can be retried | `accessibility.spec.ts`, `cv-upload.spec.ts` |
| Parsed-CV review (F-11) | A field to check is reached, corrected and saved with only the keyboard (Ctrl+S); the divider is a `role="separator"` with arrow, Shift+arrow, Home, End and double-click reset, which is also the keyboard alternative to dragging (2.5.7) | `cv-review.spec.ts` |
| Ranked list, filters, stage controls (F-14, F-16, F-17) | axe clean in both themes; every Tab stop shows a focus indicator and is not under the header; the stage select is a labelled native `select` | `accessibility.spec.ts`, `candidates.spec.ts` |
| Rejection dialog | Opens from the stage select; focus moves in, 14 Tab and Shift+Tab presses never leave it; Escape closes it and focus returns to the select; axe clean once the reasons have loaded | `accessibility.spec.ts` |
| Score explanation panel | Opens from "Why this score", focus trapped, Escape returns focus to the button, axe clean | `accessibility.spec.ts`, `accessibility-live.spec.ts` |
| Invite dialog | Focus trapped, axe clean | `accessibility.spec.ts` |
| Audit-log detail drawer | Opens with Enter, focus trapped, Escape closes it and returns focus, axe clean | `accessibility-live.spec.ts` |
| Retention switch and warning dialog | Space on the switch opens the dialog, focus starts on Cancel, Escape leaves deletion off and focus returns to the switch | `accessibility-live.spec.ts` |
| Fairness charts | Each chart is a `figure` with a caption and a `details` that opens (Enter) to a real table with a caption | `accessibility-live.spec.ts` |
| Forms | Sign-in has `autocomplete` and allows paste (3.3.8). An invalid submit moves focus to the first invalid field, which has an `aria-describedby` that points only at rendered elements | `accessibility.spec.ts` |
| Reflow | No page scrolls sideways at 320px (400% zoom, 1.4.10), except the two-pane CV review, which is a tool and was checked at 390px (DESIGN.md) | `accessibility.spec.ts` |
| Dialog focus trap and return | Provided by Base UI. Its edge focus guards move focus on the next animation frame, so tests wait two frames after each Tab. A script that does not wait sees focus escape; a person never does | `accessibility.spec.ts` |

## What is not covered

- **No real screen reader.** Names, roles and live regions were checked through the accessibility tree and axe. How NVDA, JAWS or VoiceOver read the ranked table, the score meters, the charts' data tables and the toasts has not been heard. That is the most important gap.
- **Translucent glass contrast is bounded, not measured by a tool.** axe leaves about 400 nodes "incomplete" (`bgOverlap`, `elmPartiallyObscured`) on glass and on the review page's overlays. They pass on the opaque fallback, and DESIGN.md records the measured worst case over the ambient light. A new surface with very light text on a busy backdrop would not be caught.
- **1.4.12 Text spacing and 1.4.13 Content on hover or focus** were not tested manually. Tooltips and the title-attribute hints are the likeliest places to check.
- **Toasts and keyboard order.** A toast has a Dismiss button and pauses while focused, but its place in the Tab order was not tested, so a keyboard user may not get to it before it goes. Pages and forms that raise an error also show it inline, which is what should be relied on.
- **2.5.8 Target size (24px)**: axe's `target-size` rule found nothing, but it skips elements it cannot measure. Dense table controls are 32px by design.
- **Charts**: colour is never the only encoding and every chart has a table, but the chart SVG itself is not individually navigable, by design.
- **Zoom and text size** were tested by viewport width (320px), not by browser zoom or an enlarged system font.
- **Mock-only routes.** `/dev/components` is scanned; `/dev/labeling` is a development tool and is not part of the shipped app.
- **Chromium only.** Safari and Firefox focus and forced-colours behaviour is untested.
- **Lighthouse best-practices on `/login` and `/register` is 93**, not an accessibility matter: the signed-out session check returns 401 (an expected "console error"), and a CSP "issue" is listed that was not investigated (likely from Lighthouse's own injected styles, not confirmed).

## States and system pages (F-29)

- **Loading.** A skeleton is decorative (`aria-hidden`). Each section that shows skeletons carries one `role="status"` with a label that says what is loading ("Loading candidates"); tables put it in a visually hidden line before the table. Before F-29 every block announced "Loading", which a screen reader read out a dozen times.
- **Errors and empty states.** An error that appears without a navigation is announced (`role="alert"`); an empty state is a polite `status`. The crash page (`error.tsx`, `global-error.tsx`) is an `alert` and moves nothing, so focus stays where it was and "Try again" is the first control in the tab order.
- **403, 404, session ended.** One `h1` each; the route announcer reads it on navigation. The session-ended page is a polite status (the person is already on a page that tells them what happened) and its action sends them back to the address they were on.
- **Demo data banner.** An `aside` (landmark) named "Demo data". It is not a `role="note"`: axe's `region` rule flags content outside a landmark. Its badge text uses the foreground colour because the info tint was 4.49:1 on the dark popover.
- **Phones.** `e2e/mobile-hiring-manager.spec.ts` measures the shortlist, the score explanation and the compare view at 320, 360 and 390px: nothing scrolls sideways, every control is at least 44×44px and no text is under 12px. `e2e/system-pages.spec.ts` does the same for the 403, 404 and session-ended pages.
- **Reduced motion.** The new pages use the existing `animate-pop-in`, which finishes at once under `prefers-reduced-motion`; nothing in them loops.

## Lazy loading (F-30)

- **Charts.** The fairness charts' drawing code loads on demand. While it does, the chart's own box
  (the same fixed height as the chart) holds one `role="status"` named "Loading chart: <title>";
  the bars inside are `aria-hidden`. The title, legend and the "Show the data table" details are
  there from the first paint, so the numbers are reachable by keyboard and screen reader before
  the drawing exists. If the code can't be fetched the box becomes a `role="alert"` ("Couldn't load
  the chart. The table below has the same numbers.") with a 44 px "Try again" button.
- **Dialogs.** "Add candidate" and "Invite user" load on first open (`components/common/lazy-dialog.tsx`)
  and warm up on pointer, focus or touch of the button. While the code arrives, a visually hidden
  polite status says what is opening ("Opening the form to add a candidate"); then the dialog mounts
  as before, with its focus trap, Escape and focus return from `ui/dialog`.
- **Reduced motion.** The loading shimmer is static under `prefers-reduced-motion` and loops when
  motion is allowed. Both are asserted in `e2e/seeded/lazy-charts.spec.ts`.
- **Long lists.** Counts carry thousands separators in the visible text and the Pagination
  `nav`; the polite "N candidates found" announcement is unchanged. See
  [frontend-performance.md](frontend-performance.md).

## Pipeline board (F-31)

`/jobs/{id}/pipeline`: one column per stage, candidates as cards, built on dnd-kit. Moves go through the same hook and API as the stage select (F-16, B-20), so the rules are the same.

- **Two ways to move a card, neither needing a pointer.** Every movable card has a drag handle (a button named "Drag {name}") and a "Move" menu (named "Move {name} to another stage") listing the other stages. The menu is the plain alternative; the handle also works from the keyboard: focus it, Space or Enter picks the card up, Left and Right move it one column, Space or Enter drops it, Escape cancels. The handle's description says so, and a line above the board repeats it.
- **Announcements.** dnd-kit's live region names the candidate and the stage ("Picked up Alex Mercer, in Applied", "Alex Mercer is over Interview", "Dropped Alex Mercer on Interview", "Cancelled. Alex Mercer stays in Applied"), never "draggable item 3". dnd-kit reports "over the stage it started in" the moment a card is picked up, which replaced the pick-up message before it could be read, so that first echo is suppressed (`createBoardAnnouncements`). The result of the move comes from the polite status of `useStageMove` ("Moved Alex Mercer to Interview", or why it failed, also as a toast).
- **Rejecting.** Dropping on Rejected, or choosing it in the menu, opens the rejection dialog (reason required, note optional; focus trap, Escape closes). The card waits in Rejected, dimmed and marked "Waiting for a reason", and nothing is sent. Cancel or Escape puts it back and sends nothing; confirming sends the move with the reason.
- **Focus follows the card.** A card that changes column is a new element, so the browser drops focus; the board puts it back on the card's handle (or the card itself, in a final stage) once any dialog has finished closing.
- **Final stages.** Hired and Rejected are final (B-20 answers 409 to any move out of them). Their cards show a lock and "Final stage", have no handle and no menu, and the column heading says "a final stage". There is no "confirm moving out of Rejected" step, because the move could only fail.
- **Viewers.** No handles, menus, dialog or links to profiles, and only the shortlist stages (Shortlisted, Interview, Offer, Hired) from the shortlist endpoint, with a line saying so. The API refuses the writes and the full list anyway.
- **Structure.** The columns sit in a region named "Pipeline board"; each column is a group named by its `h2`, with a list of its cards. A column that is loading is one labelled status; a column that failed is an alert with "Try again".
- **Reduced motion.** The drop animation and the lift of the carried card are off (the `useReducedMotion` hook, because they are not CSS), nothing loops, and the drop-zone highlight is a ring and a tint, not movement.
- **Phones.** Handle, Move and "Show more" are 44px high at the `sm` breakpoint and below; the board scrolls sideways inside its own region, never the page.

Checked in `e2e/seeded/pipeline-board.spec.ts` (keyboard move, Escape, mouse drag, menu, rejection cancel and confirm, reduced motion, viewer) and by axe in both themes (`/jobs/{id}/pipeline` is in `WORKSPACE_PAGES`).

## When you add something

- Use `border-control` for the edge of anything a person must find (fields, checkboxes, toggles), `border` or `border-strong` only to separate regions.
- Use tokens for colour; do not use `dark:` for text that sits on a section with its own scope.
- Give an icon-only control a name that contains its visible text, if it has any.
- Page-replacing empty and error states: `headingLevel={1}`.
- A page that can be missing or off limits uses `NotFoundState` or `AccessDenied` (`components/common`), not a one-off `EmptyState`, so it gets the same frame, `h1` and way back.
- Skeletons get one labelled `role="status"` around them, never one each.
- Anything loaded on demand keeps its place at its final size (no layout shift), says what is loading in one status, and has a visible way to retry (`role="alert"` plus a button) if the code can't be fetched.
- Drag and drop always has a button alternative that does the same through the same code path, and announces in words, not ids.
- A form dialog opened from a list page goes through `lazyDialog` (`components/common/lazy-dialog.tsx`) so its form library is not part of the page.
- Add the new route to `WORKSPACE_PAGES` in `e2e/accessibility.spec.ts` (or `accessibility-live.spec.ts` if the mocks don't serve it).
- A new dialog or drawer should use `ui/dialog` or `ui/sheet` (Base UI): focus trap, Escape and focus return come with them.
