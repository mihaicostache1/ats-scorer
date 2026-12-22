# README media

The screenshots and the walkthrough GIF in the [README](../../README.md#screenshots). Everything on them is synthetic: the Larkfield Software demo, built by `make demo-data` ([demo script](../demo-script.md)). No real person appears.

| File | Who | Screen | What it shows |
|---|---|---|---|
| [`walkthrough.gif`](walkthrough.gif) | Maya | Sign in, overview, a job, ranked candidates, "Why this score", the CV review | The core flow in 20 seconds, silent, 880 px wide |
| [`screenshots/01-sign-in.png`](screenshots/01-sign-in.png) | (signed out) | `/login` | The disclaimer under the form and the "Demo data" strip |
| [`screenshots/02-overview.png`](screenshots/02-overview.png) | Maya | `/overview` | Open roles and recently added candidates, dated over the last weeks |
| [`screenshots/03-ranked-candidates.png`](screenshots/03-ranked-candidates.png) | Maya | Senior Backend Engineer > Ranked candidates | The advisory note, stage counts, filters and the three groups |
| [`screenshots/04-score-explanation.png`](screenshots/04-score-explanation.png) | Maya | "Why this score" | What each part added, matched skills, model version |
| [`screenshots/05-cv-review.png`](screenshots/05-cv-review.png) | Maya | CV review of a candidate | The PDF beside the parsed fields |
| [`screenshots/06-pipeline-board.png`](screenshots/06-pipeline-board.png) | Maya | Pipeline board (F-31) | **Not captured yet**: this branch has no board. See [below](#adding-the-pipeline-board) |
| [`screenshots/07-compare.png`](screenshots/07-compare.png) | Daniel | Shortlist > Compare | Two shortlisted candidates side by side, read-only |
| [`screenshots/08-audit-log.png`](screenshots/08-audit-log.png) | Priya | Audit log, filtered to "Stage changed" | Maya's decisions, who and when |
| [`screenshots/09-fairness.png`](screenshots/09-fairness.png) | Priya | Fairness | The synthetic fairness report, impact ratios per group |

All are 1440 × 900, the light theme, at 100% zoom (the walkthrough recording is at 125%, see the [video guide](../walkthrough-video.md)).

## Refreshing them

They come from a script, so a refresh is one command and the set always matches the current product. From the repo root:

```bash
# 1. A fresh demo back end. For the dev stack: make demo-data. For a throwaway one on port 8010:
E2E_API_PORT=8010 bash scripts/e2e-stack.sh up

# 2. The web app, built against it with the demo flag on, and served on :3100 (the e2e stack accepts that origin)
cd web
NEXT_PUBLIC_MOCK_API=false NEXT_PUBLIC_DEMO_DATA=true NEXT_PUBLIC_API_URL=http://localhost:8010/api/v1 npm run build
npm run start -- -p 3100

# 3. In another terminal, from web/
npm run capture:media          # ONLY=screenshots or ONLY=gif for one of the two
```

[`web/scripts/capture-media.mjs`](../../web/scripts/capture-media.mjs) signs in as Maya, Daniel and Priya, writes `docs/media/screenshots/*.png` and `walkthrough.gif`, and needs the `chromium` build of Playwright (`npx playwright install chromium`) so the PDF renders, and `ffmpeg` on the PATH for the GIF.

Checks before committing a refresh:

- [ ] The stack was **freshly built** (`e2e-stack.sh down`, then `up`). Anything left over from testing, such as "E2E Candidate…" names, would show in the lists.
- [ ] `NEXT_PUBLIC_DEMO_DATA=true` was set at **build** time, or the "Demo data" strip and the demo line of the notice are missing.
- [ ] Each screenshot shows no "Possible duplicate" badge on most rows, dates that are not all the same day, and the disclaimer where it is meant to be.
- [ ] No password, token or real address is visible. (The demo password is never typed on screen in a screenshot; the GIF types it into a masked field.)
- [ ] The GIF is under about 5 MB. If it grows, lower `fps` or `scale` in the script rather than shortening the story.

## Adding the pipeline board

The board (F-31) is not in this branch, so `06-pipeline-board.png` is skipped and the GIF ends on the CV review. Once F-31 is merged, run `npm run capture:media` again: the script detects the board, saves `06-pipeline-board.png`, and the GIF then ends with a candidate dragged to Shortlisted and put back (the audit log keeps those two moves). Then add this row to the table in the README:

```markdown
| ![The pipeline board](docs/media/screenshots/06-pipeline-board.png) | **Pipeline board.** Drag a candidate between stages, or use the Move menu. Rejecting asks for a reason. |
```
