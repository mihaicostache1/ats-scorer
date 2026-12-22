# L-32 demo bug bash

Everyone on the team runs the [L-32 demo script](demo-script.md) from setup through
Priya's candidate export. Use the script's numbered steps to identify findings.
See the [local preflight and its tickets](demo-bug-bash-preflight.md) before the team run.

## Reserve time and prepare

- Reserve 45 minutes for the whole team. Use 5 minutes to confirm setup, 25 minutes
  for individual walkthroughs, and 15 minutes to file tickets and triage.
- Pick a facilitator to record the build, collect each person's results, and check
  the ticket list at the end. Use the same commit or deployed build where possible.
- Follow the [demo setup](demo-script.md#setup) before the session. Use Larkfield's
  synthetic data and separate browser sessions for the three roles.
- Prefer a local demo stack per participant. If the team shares a demo VM, agree
  who will edit which synthetic candidates before Maya's steps. Use that same
  participant's changes for Daniel's shortlist and Priya's audit checks. Leave
  shared data in place at the end.

## Run the walkthrough

| Script section | What to verify |
| --- | --- |
| Setup and opening | All three accounts sign in. The backend job has ranked candidates, and Priya can open the latest fairness report. |
| Maya | The ranking and score explanation load. Filters and reset work. CV corrections persist. Only explicit stage actions shortlist or reject, and each rejection records its reason. |
| Daniel | The new shortlist entry appears. The ranked list and editing controls are unavailable. Comparison shows two or three shortlisted candidates across all sections. |
| Priya | Team roles and the invite dialog load. The audit log shows Maya's changes and the rejection reason. The fairness report and candidate export return the data described in the script. |
| Close and fallback | The script matches the current product. Check that the fallback recording is available and note any steps that needed it. |

Each participant records a result for each section. Use **Pass** for a completed
check, **Bug** with the ticket number for a problem, or **Blocked** with a reason
when the check could not run. If a bug blocks later steps, link its ticket
on those rows and continue with any independent steps. A fallback lets the demo
continue, so record the live failure separately.

## File and triage

1. Give each distinct bug a [GitHub issue](https://github.com/mihaicostache1/ats-scorer/issues/new?template=demo-bug.yml).
   Search for an existing ticket first and add your environment and reproduction
   details there when it covers the same bug. If the form is unavailable, the
   [issue chooser](https://github.com/mihaicostache1/ats-scorer/issues/new/choose)
   lets you open an issue with the same details.
2. On each ticket, record the persona and step, build and environment, reproduction
   steps, expected result, actual result, and impact. Include script and setup
   bugs. Keep passwords, tokens, and real candidate data out of tickets and
   screenshots.
3. Review all findings together. For a fixed bug, link the fix and record the
   retest result before closing. For every bug left open, write the reason in the
   issue with an owner and a next step. Call out any issue that blocks the demo.
4. Save the session record where the team can review it. Finish the bug bash once
   everyone has reported their coverage, each distinct bug has a ticket, and every
   open bug has a written reason.

## Session record

Copy this into the team's session notes and add one row per participant and one
per distinct bug.

```markdown
Date and time:
Facilitator:
Build or commit:
Environments:

| Participant | Setup | Maya | Daniel | Priya | Close and fallback |
| --- | --- | --- | --- | --- | --- |

| Finding | Ticket | Status | Fix and retest, or reason it remains open | Owner and next step |
| --- | --- | --- | --- | --- |

- [ ] Everyone's results and blocked steps are recorded.
- [ ] Every distinct bug links to a ticket.
- [ ] Every open ticket contains a written reason, owner, and next step.
```
