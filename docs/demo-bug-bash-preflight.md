# L-32 bug bash preflight

On 2026-12-15, a local rehearsal exercised the L-32 demo data and persona
actions through the live API at `92999a7`. It used PostgreSQL 17 with pgvector,
Redis, and the worker without an embedding model. This record covers a single
preflight. The [team bug bash](demo-bug-bash.md) still needs each participant's
browser walkthrough, including the visual checks and the invite dialog.

## Results

| Script section | What passed | Findings |
| --- | --- | --- |
| Setup and opening | The seed parsed all 300 synthetic CVs and ranked all 450 applications across five jobs. All three persona accounts signed in. | [#119](https://github.com/mihaicostache1/ats-scorer/issues/119) |
| Maya | Read the backend job, ranking and score explanation, applied and cleared filters, downloaded a CV, saved a correction, shortlisted a candidate, and rejected another with a reason. The API required a reason for rejection. | |
| Daniel | Saw Maya's shortlist addition and compared two candidates. The API denied access to the full ranked list and denied a stage change. | |
| Priya | Read the team list, found Maya's correction and stage changes in the audit log, exported the audit CSV, opened the fairness report, and exported a candidate record. | [#120](https://github.com/mihaicostache1/ats-scorer/issues/120), [#121](https://github.com/mihaicostache1/ats-scorer/issues/121) |

## Open tickets

| Ticket | Reason it remains open | Next step |
| --- | --- | --- |
| [#119](https://github.com/mihaicostache1/ats-scorer/issues/119) | The script has no link to a team-accessible recording. | L-32 owner records or locates a rehearsal, links it, and checks access with a teammate. |
| [#120](https://github.com/mihaicostache1/ats-scorer/issues/120) | Audit details record that a reason exists. Showing the actual reason requires a different step in the demo or a review of what the audit log retains after deletion. | L-32 owner revises the walkthrough to show the reason in application history and verifies the step. |
| [#121](https://github.com/mihaicostache1/ats-scorer/issues/121) | The seed picks the latest report, dated 2026-12-12 in this run. The script still names the 2026-12-01 report. The headline ratios match. | L-32 owner updates the data setup notes and checks the narration against the active report. |
