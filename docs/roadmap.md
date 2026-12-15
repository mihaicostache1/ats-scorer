# Roadmap

What comes next, in order. This is a proposal drawn from the [known limitations](known-limitations.md), the [residual risks](risk-assessment.md#residual-risks-and-actions) and the non-goals in [scope.md](scope.md#2-goals-and-non-goals), not a commitment. Items marked **blocker** must be done before any real candidate is processed. IDs such as T1 and B1 are the risk assessment's.

## 1. Before real use (blockers)

| Item | Why | Risk |
|---|---|---|
| Honour "human-only assessment": hide score, band and rank for flagged applications, in the API and the UI | The candidate notice promises it | T1, **blocker** |
| Store notice version, lawful basis and source per candidate; write consent records | Needed to show why data is held | T2, **blocker** |
| Bias audit on real or consented data, with a second rater for quality | Everything measured so far is synthetic and single-rater | B1, **blocker** |
| Document backup and log retention, write a restore runbook that re-applies deletions | Deleted data must not come back | O3, **blocker** |
| Verify hosting encryption and TLS, move to paid plans with backups | Free tiers have no guarantees | L5, **blocker** |
| Fill in and legally review the candidate notice; the employer completes a DPIA | The template has placeholders | [notice](candidate-notice-template.md) |

## 2. Finish the product

- Screens for what is API-only today: fairness report, candidate export, deletion, retention settings.
- Admin multi-factor login; a warning on the export screen that a downloaded file is the admin's responsibility (L3, L4).
- Start the retention clock from last activity for candidates with no closed application (O2). Set retention for audit events, receipts and invitations (O4).
- Drop the unused `protected_attributes` column (T4).
- A switch that turns off public registration on the demo.
- Self-host the web font so the build works offline.

## 3. Make the scorer better, with evidence

- A **second rater** and a larger rated set, drawn from real or consented CVs, so quality numbers stop being optimistic.
- **Per-job band calibration**, because the same score means different things in different jobs.
- Better skill matching: turn on and evaluate ESCO matching, so related tools match.
- **Other languages** for parsing and redaction, with the fairness check extended to match.
- Widen the fairness check: more groups, non-synthetic signals, and an independent audit where the law asks for one.
- Measure whether recruiters read past the top of the list (automation bias, W1).
- Revisit a **learned ranker** only once real recruiter decisions exist, and judge it against the criteria fixed in [L-29](ml/experiments.md#l-29-ship-decision-for-the-learned-ranker). A new scorer means a new model version, a model card update and a fairness rerun.

## 4. Later, and only if we decide to

- Email and calendar integration, and a candidate-facing portal (both are non-goals today).
- Shrinking the embedding model (int8) to fit small hosts. This is a new embedding version, so everything is re-embedded and re-evaluated ([demo-deploy.md](demo-deploy.md#limits-and-follow-ups)).
- A multi-VM or managed deployment with shared object storage for CVs.

## Not planned

Automatic rejection or hiding of candidates below a score, LLM scoring, and video, voice, emotion or personality analysis. These contradict the [core principle](privacy-ethics-checklist.md) or the [decisions](decisions.md).
