# Data protection risk assessment (L-28)

> **Engineering guidance, not legal advice, and not a formal DPIA.** A data protection impact assessment under GDPR Art. 35 is the duty of the employer that uses the system on real candidates (the controller), and may need its data protection officer. This page gives that employer, and this team, the technical facts and risks to start from. Drafted with AI assistance; check each rule against the official text.

| | |
|---|---|
| Version | 1.0, 2026-12-04, based on `main` at `1dcc998` (migrations up to `020`) |
| Owner | ML/DevOps lead (L-28). Depends on L-22 |
| Data inventory reviewed by | Backend developer: **pending**, see [Sign-off](#sign-off) |
| Data in use today | Synthetic only (L-5 generator, `make seed`). No real candidate has been processed |
| Review | Before any real-data use, and when a new kind of personal data, a new outside service or a new automated step is added |

**How to read it.** The [data flow](#data-flow) and the [inventory](#what-personal-data-lives-where) say what personal data exists and where. [Risks and mitigations](#risks-and-mitigations) rate what can go wrong, given the controls already built. [Residual risks](#residual-risks-and-actions) lists what is left, and which items must be closed before real candidates are processed. The checklist changes this assessment supports are at the end.

## The processing

An organization's recruiters upload candidates' CVs. The system extracts and parses the text, stores the CV and the parsed profile, computes an embedding, and scores each application against the job with the hybrid scorer ([hybrid-scorer.md](ml/hybrid-scorer.md)). Recruiters see a ranked, explained list and make every decision: stage moves, rejections with a reason, deletion. Admins also manage retention, exports, the audit log and the fairness report.

- **Data subjects:** candidates, and the organization's staff (users).
- **Roles:** the employer using the system is the controller. The team that builds and hosts it would be its processor.
- **Purpose:** help recruiters decide whose application to read first. The score is advisory: no score rejects, hides or contacts anyone ([privacy checklist](privacy-ethics-checklist.md), core principle).
- **Outside services:** only hosting. Render runs the API and Redis, and Supabase runs Postgres ([staging-deploy.md](staging-deploy.md)). There is no LLM or other AI service, no email sender, no analytics and no error reporter. The embedding model runs inside the worker (`grep` of `api/app` and `web/src` for outbound HTTP clients and such services finds none).

## Data flow

```mermaid
flowchart LR
    C([Candidate]) -->|CV, contact details| R([Recruiter])
    R -->|browser, httpOnly session cookie| W[Web app]
    W -->|HTTPS, /api/v1| A[API]

    subgraph Hosting["Hosting: Render and Supabase"]
        A -->|PDF upload| FS[(CV files<br/>private storage)]
        A <-->|rows| DB[(Postgres + pgvector)]
        A -->|job IDs, HMAC keys| RD[(Redis)]
        RD --> WK[Worker]
        WK -->|reads PDF| FS
        WK -->|OCR via pipes, parse| DB
        WK -->|redact, then embed and score| DB
        WK -->|delete files on receipt| FS
        WK -->|daily retention run| DB
        A -.->|IDs only| LG[(Logs)]
        WK -.->|IDs only| LG
        DB -.->|provider backups| BK[(Backups)]
    end

    A -->|exports: candidate JSON,<br/>audit CSV, pseudonymized decisions| AD([Admin download])
    ML[[ML: synthetic data only]] -.->|scorer code, fairness reports| A
```

Where the controls sit:

- **Redaction** runs inside the scorer and the embedder, so the score and the embedding never see the name, contact details, dates or gendered words (L-14). Stored data is not redacted, because recruiters need it.
- **Organization isolation** applies to every query on tenant data (`get_tenant_db`, `tests/test_multitenancy.py`).
- **CV files** are never served from a public path. They are read only through an org-checked endpoint, and every download is audited (`download_cv`).
- **Deletion** removes the database rows in one transaction, and the worker then deletes the files (B-21).

## What personal data lives where

Sources: the [deletion test plan](candidate-deletion-test-plan.md) (L-22, v2; its inventory IDs are given in brackets), the models in `api/app/models/`, and the [API spec](api_spec.md). "Goes" means what happens on deletion or at the end of retention.

### Candidates

| Where | Personal data | Who can see it | Goes |
|---|---|---|---|
| `candidates` (D-1) | Name, email, phone, location, full CV text (`raw_text`), parsed profile and its original version, `consent_given_at`. `protected_attributes`: a JSON column that **no code writes**, but which the candidate export includes | Admins and recruiters of the org. Viewers see shortlisted applications only | Deleted with the candidate |
| `candidates.embedding` (D-2) | CV embedding (384 numbers, from redacted text), name aliases removed before embedding | Nobody directly. Used for scoring and similar-candidate search | Deleted with the row. Index entries are removed by vacuum |
| `cv_documents` (D-7) | Extracted CV text, original filename (often the name), SHA-256 of the file, extraction error text | Admins and recruiters | Deleted with the candidate |
| CV files (F-1) | The original PDF | Through the org-checked download endpoint only | Deleted by the worker after the database rows go. Retried until done (1 to 32 minutes, then hourly) |
| `applications`, `application_stage_history` (D-3, D-4) | Stage, dates, rejection reason code, recruiters' free-text notes, and the score and model version shown at each decision | Admins and recruiters; viewers for shortlisted ones | Deleted with the candidate |
| `application_scores`, legacy `scores` (D-5, D-6) | Scores and explanations, which quote the CV's own phrase for each matched skill | As above | Deleted with the candidate |
| `decision_events` (D-12) | Reason code, score, rank and model version per stage move. No free text | Admins, as an export with HMAC pseudonyms instead of IDs | Deleted with the candidate |
| `candidate_retention_extensions` | `retain_until` and a free-text `basis` written by an admin | Admins | Deleted with the candidate |
| `consent_records` (D-8) | SHA-256 of the email, consent type and dates, IP, user agent, notes. **No code writes these rows yet** | Admins, in the candidate export | On deletion: unlinked, IP, user agent and notes cleared. The email hash and dates are **kept indefinitely** |
| `audit_events` (D-9) | Candidate UUID as the target, staff user ID, IP and user agent, operational details (IDs, counts, field names) | Admins (list and CSV export) | **Append-only, kept indefinitely.** Hold no candidate contact or CV data |
| `candidate_deletions` (D-13), `retention_purge_reports` | Candidate UUIDs; storage keys (random) until the files are deleted | Admins | Kept indefinitely. IDs only |
| Redis (Q-1 to Q-6) | Job arguments (IDs only). Rate-limit and login-failure keys are HMACs of the IP or email, not the values | Nobody | Jobs keep no results. Rate-limit keys expire with their window |
| Application and access logs (L-1 to L-5) | IDs only. Query strings are removed from candidate and application access-log lines. SQL parameter values are hidden in errors | Whoever operates the hosting | The hosting provider's log retention: **not documented yet** |
| Browser (Q-5) | Candidate JSON in memory while a page is open. `localStorage` holds UI preferences only (theme, layout), plus the dev-only labeling tool, which is not shipped | The signed-in user | Candidate and application responses send `Cache-Control: no-store` |
| Downloaded exports | Whatever an admin exported: a candidate's full bundle, the audit CSV, decision events | Whoever holds the file | **Outside the system's control** |
| Backups (B-1) | A full copy of the database | The hosting provider and its account owners | The provider plan's backup retention: **not documented yet**. A restore brings back candidates deleted since the backup |

### Staff (users)

| Where | Personal data | Goes |
|---|---|---|
| `users` | Name, email, password hash, role | Can be deactivated (tokens are rejected afterwards). **No deletion** |
| `user_invitations` | Invitee email, hash of the invite token | Kept after use or expiry |
| `audit_events` | User ID, IP address and user agent of every audited action | Append-only, kept indefinitely |
| Logs | A failed login logs the email that was tried | Hosting log retention |

### Not personal data

The ML side (`ml/`): evaluation pairs, the fairness set and the simulated decisions are generated, and fairness reports hold aggregate rates over synthetic groups. Local and CI databases hold synthetic data only.

## Risks and mitigations

Ratings are for the system **as it is now, if it were used on real candidates**: likelihood × severity, after the mitigations listed. Ticket IDs say where each mitigation is built and tested.

### Wrong rankings

| # | Risk | Mitigations in place | Rating |
|---|---|---|---|
| W1 | A qualified candidate is ranked low: a parsing error, a skill synonym the table does not know, an unusual title. Recruiters who read only the top never see them | The score is advisory and explained component by component (L-17, US-09). The full list is always shown, with no automatic cut or hiding (US-08, B-19). A CV that cannot be scored goes to "Needs manual review", never to the bottom with a zero. Recruiters can correct a parsed profile, which triggers a rescore (US-05, B-22). The UI wording avoids "reject", "pass" and percentages ([score-explanation.md](ml/score-explanation.md#bands-in-the-ui)) | **Medium.** People tend to trust a ranked list's top (automation bias). The quality evidence is 60 synthetic pairs from one rater ([evaluation.md](ml/evaluation.md), [experiments.md](ml/experiments.md#l-15-tuning-the-hybrid-scorers-weights)) |
| W2 | A score is misread: as a probability, compared across jobs, or mixed across model versions | Bands with fixed wording and help text (L-18). Every score stores its `model_version`, and a ranking never sorts two versions together: older scores show as "rescoring" (L-21, B-18) | **Low** |

### Bias

| # | Risk | Mitigations in place | Rating |
|---|---|---|---|
| B1 | The scorer treats candidates differently by gender, age or another protected trait, through identity details or proxies in the CV | Redaction before scoring and embedding (L-14). Experience counts only up to the job's minimum, so more years never lower a score. Fairness check before each release (L-23, L-24): with redaction, every synthetic group got the same shortlist rate (impact ratio 1.000), and without it, women 40 and over got 0.745. Admins see the reports (F-23, B-25) | **Medium.** Proxies stay: schools, employers, languages, hobbies, affinity groups. Redaction is English-first. The check covers two synthetic groupings only. No audit on real or consented data |
| B2 | A model learns recruiters' past biases | The learned ranker was tried on simulated decisions and not adopted (L-26). The scorer has fixed weights and does not learn from decisions | **Low** while nothing learns from decisions |

### Leaks and unauthorized access

| # | Risk | Mitigations in place | Rating |
|---|---|---|---|
| L1 | One organization, or a role, sees data it should not | Tenant filter on every query, with isolation tests (`test_multitenancy.py`). Role guards on every route: viewers see only shortlisted applications. CV files go only through the org-checked endpoint, and downloads are audited | **Low** |
| L2 | CV content ends up somewhere deletion does not reach: logs, temporary files, caches, outside services | Logs hold IDs only (tested over the whole candidate lifecycle). SQL parameters are hidden in errors. OCR uses pipes, so there are no temporary files. Candidate responses are not cached. No outside service receives candidate data (L-22, B-21) | **Low** |
| L3 | An exported file leaks: a candidate bundle, the audit CSV, decision events | Exports are admin-only, audited, rate-limited and `no-store`. Decision events use HMAC pseudonyms (B-23, B-26, B-28) | **Medium.** Once downloaded, a file is outside every control here |
| L4 | A staff account is taken over | Sessions in httpOnly cookies (JavaScript never sees a token). Access tokens last 15 minutes and refresh tokens 7 days. Login rate limits with growing cooldowns (B-28). Deactivating a user revokes their tokens | **Medium.** No multi-factor login. Every admin can export every candidate |
| L5 | The hosting provider or a backup is breached | Secrets are kept in the hosting dashboard, not the repo. Postgres runs on a managed provider | **Medium.** Encryption at rest and backup handling are the provider's and have not been checked against its current documentation. Staging uses free plans |

### Over-retention

| # | Risk | Mitigations in place | Rating |
|---|---|---|---|
| O1 | Candidates are kept long after their process ends | Retention per organization, default 6 months after the last application closes. A list of candidates due, bulk delete, and extension only with a recorded basis (US-19, B-23). A daily scheduled run (B-29) | **Medium.** Scheduled deletion is opt-in, and every organization starts in dry-run mode, so data stays unless an admin acts |
| O2 | **Candidates with no application, or one left active, are never due**: retention starts only when the last application closes | None | **Medium** |
| O3 | Deleted candidates survive in backups, and a restore brings them back | [30-day self-managed expiry and tested ledger replay](backup-restore.md) | **Medium.** Confirm provider windows, ledger replication and lifecycle rules per deployment |
| O4 | Pseudonymous remnants are kept forever: the consent email hash (a plain SHA-256, which can be reversed by guessing emails), audit events with candidate UUIDs and staff IPs, deletion receipts, purge reports. Staff accounts and invitations are never deleted | Remnants hold no contact or CV data. The audit log is append-only by design (B-26) | **Low to medium.** No retention period is set for any of them |

### Rights and transparency

| # | Risk | Mitigations in place | Rating |
|---|---|---|---|
| T1 | **A candidate's request for human-only assessment is not honoured.** The notice template promises that "recruiters will assess your application without seeing a score for it". The API records the request (`PATCH /applications/{id}/human-only-assessment`) but keeps scoring, and the web app neither records the request nor hides the score | The flag, who recorded it and when are stored and audited. The ranked list can be filtered on it | **High.** The system contradicts its own notice |
| T2 | The organization cannot show what a candidate was told or on what basis it holds their data | A notice template, version 1.0 (L-22). `consent_given_at` can be set by hand | **High for real use.** No record holds the notice version or lawful basis. Nothing writes `consent_records` |
| T3 | Special-category data (health, religion, union membership and so on) is stored because a candidate put it in their CV | The scorer and embedder never read it after redaction removes the labelled forms. Deletion and retention remove it with the CV | **Medium.** Full CV text is stored as written and shown to recruiters. Unlabelled mentions are not removed |
| T4 | A column meant for protected attributes is filled one day and reaches the scorer or an export | Nothing writes `candidates.protected_attributes`. The scorer reads only redacted parsed fields | **Low**, but the column contradicts the checklist rule that demographic data is stored apart from candidate records |
| T5 | A candidate cannot get their data, a correction or erasure | Export bundle (B-23), profile and parsed-profile correction (US-05, B-14), deletion with a receipt (B-21) | **Low** for the system. A named person and a deadline are the employer's to set |

Since L-22 v2 was written, `main` has closed the three points from the B-21 review. File cleanup now retries until done instead of giving up. The ranked list sends `no-store`. The audit log is append-only, so deletion adds an event with the admin's IP and user agent instead of rewriting older ones ([API spec](api_spec.md), deletion and audit sections).

## Residual risks and actions

What is left after the mitigations above. **Blocks real use** means it must be closed, or accepted in writing by the controller, before a real candidate is processed.

| # | Residual risk | Action | Owner | Blocks real use |
|---|---|---|---|---|
| T1 | Human-only requests are not honoured, contradicting the notice | Hide the score, band and rank for flagged applications in the API and the UI, and add a way to record the request in the app. Or change the notice. Until then, do not use the notice as written | Backend, frontend | **Yes** |
| T2 | No record of notice version or lawful basis | Store `notice_version`, the lawful basis and the source per candidate (US-02), and write `consent_records` where consent is the basis | Backend | **Yes** |
| B1 | Proxy bias and real-population bias are not measured | Run the fairness check before each release. Before real use, an audit on real or consented data, and for New York City roles an independent bias audit | ML/DevOps lead, employer | **Yes** |
| O3 | Backups and restores | Document the provider's backup retention and log retention, fill `{{BACKUP_RETENTION}}` in the notice, and rehearse the B-35 runbook on the deployment | ML/DevOps lead, backend | **Yes** |
| L5 | Hosting security unverified | Check encryption at rest and TLS against the provider's current documentation. Use paid plans with backups and a persistent disk for CVs | ML/DevOps lead | **Yes** |
| O2 | Candidates without a closed application are kept indefinitely | Start the retention clock from the candidate's last activity when there is no closed application, or list them for review | Backend | No, but before scheduled deletion is relied on |
| O1 | Scheduled deletion is off by default | The employer confirms the retention period against local rules and switches scheduled deletion on | Employer | No |
| W1 | Automation bias and quality measured on synthetic data only | Evaluate on real, consented CVs with a second rater. Train recruiters that the list is advisory, and watch whether they open candidates beyond the top | ML/DevOps lead, employer | No |
| L3, L4 | Downloaded exports; no multi-factor login | Add MFA for admins. Say on the export screen that a downloaded file is the admin's responsibility | Backend, frontend | No |
| O4 | Remnants and staff data kept indefinitely | Set retention for audit events, deletion receipts, purge reports, used invitations and deactivated users. Consider an HMAC instead of a plain hash for the consent email (L-22 Q1) | Backend | No |
| T3, T4 | Special categories in CV text; the unused `protected_attributes` column | Drop the column (it is in the export schema and the generated web types). Mention in the notice that the CV is stored as sent | Backend | No |

**Accepted for now:** the system holds only synthetic data, so none of the items above has harmed anyone. They become real duties on the first real candidate.

## Checklist changes

The [privacy checklist](privacy-ethics-checklist.md) is updated from this assessment. **A tick means the control is built and tested in this repository.** What a deployment must still do (confirm rules, name people, set up hosting) stays in the residual risks above.

| Item | Change | Evidence |
|---|---|---|
| §2 No inference of protected traits, no emotion, personality, video or voice analysis | Ticked | No code infers a trait or writes `protected_attributes`. The scorer reads redacted qualifications only (L-14) |
| §3 Scores labelled advisory and explained | Ticked | Every stored score carries its explanation, enforced by a database check (B-18). The advisory note is shown in the ranked list, shortlist and score detail |
| §3 No auto-reject or auto-hide; full list reachable | Ticked | Three groups, every applicant listed by default, filters set by the user (B-19, F-14) |
| §3 Failed parses go to "needs manual review" | Ticked | The `needs_manual_review` group (B-19) |
| §3 Every rejection has a human actor, a reason, and the score and model version shown | Ticked | A rejection needs a catalog reason. Stage history stores who moved it, the score and the `model_version` (B-20) |
| §4 Retention set per organization, default 6 months | Ticked, with the O1 and O2 notes | US-19, B-23, B-29 |
| §4 Deletion removes everything | Ticked | B-21, deletion test plan |
| §4 Deletion tested end to end, including vectors and files | Ticked | `test_delete_candidate`, with a leak sweep over every text column |
| §5 Access, correction and erasure are possible | Ticked | B-23, B-14, B-21 |
| §6 Selection-rate ratios checked before each scorer release | Ticked | L-23, L-24, run on `hybrid-1.2.0` on 2026-12-01 |
| §6 A short risk assessment is written before real-data use | Ticked | This page |
| L-34 final review (2026-12-12) | Every unticked item now carries a reason, an owner and its risk. Secrets outside the repo, synthetic-only data and dependency alerts ticked; the TLS and encryption-at-rest item split from them and left open | [Open items](privacy-ethics-checklist.md#open-items-at-v10-l-34) |
| §1, §3 meaningful review, §4 backup and log expiry, §5 human-only procedure and named person, §7 hosting, data and dependency items | Not ticked | Residual risks T1, T2, O3, L5 |

## Sign-off

| Role | Name | Date | Notes |
|---|---|---|---|
| Backend developer: data inventory reviewed | | | |
| ML/DevOps lead (L-28) | | | |
