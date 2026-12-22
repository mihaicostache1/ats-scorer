# Known limitations

What this project does not do, or does not yet show. Read this before relying on a score or a number. Details and owners are in the [risk assessment](risk-assessment.md) and the [model card](ml/model-card.md#known-limits).

## Not ready for real candidates

The system has only ever held synthetic data. These must be closed, or accepted in writing by the employer, before a real candidate is processed ([risk assessment](risk-assessment.md#residual-risks-and-actions)):

- **Human-only assessment is not honoured (T1).** A candidate's request can be recorded, but the score is still shown, which contradicts the candidate notice. Do not use the notice as written.
- **No record of notice version or lawful basis per candidate (T2).**
- **No audit on real data (B1).** Proxy bias and real-population bias are not measured.
- **Backups, log retention and a restore runbook are not documented (O3).**
- **Hosting security is unverified (L5).**
- The [candidate notice](candidate-notice-template.md) is a template with placeholders, and the risk assessment is engineering guidance, not a formal DPIA or legal advice.

## Evidence for the scorer is thin

- **Synthetic data only.** The CVs and jobs are cleaner and more uniform than real ones. The scorer read the generator's parsed data, so parsing errors are not in the quality numbers.
- **One rater, 60 rated pairs, 6 jobs.** The rater also built the scorer. A re-rating of 30 pairs agreed with the first at weighted kappa 0.80. Differences of a few hundredths are noise.
- **The rated pairs set the weights, checked them and picked the bands,** so the reported metrics are optimistic. An unbiased number needs new pairs from a second rater.
- **Scores do not compare across jobs or model versions.** Read a list top-down within one job. Bands (strong 70+, moderate 50+) fit some jobs better than others, and only 5 of the 18 pairs rated "would shortlist" are in the strong band.
- **Skills match as text** after a small alias table, so related tools do not match. ESCO matching is optional and off unless `ESCO_SKILLS_CSV` is set.
- **The embedding range [0.80, 0.95] was measured on synthetic CVs.** Check it on real CVs.

## Fairness and redaction

- Redaction is rule-based and **English-first**. It reduces proxy bias; it does not remove it. Schools, employers, hobbies and affinity-group lines stay.
- The fairness check covers two synthetic groupings (gender, age band) and signals we wrote ourselves. It has no ethnicity, disability, religion or non-binary candidates. A pass is not evidence that real groups would be treated equally.
- Years of experience track age. Only a minimum is applied, so more years never lower a score, but the minimum can still disadvantage younger candidates for a role that does not need it.
- Whether recruiters read beyond the top of the list, or just accept it, is not measured (automation bias, W1).

## Parsing and languages

- Only **English** CVs and jobs are supported. The title rules and redaction are English-first.
- Parsing is rule-based plus spaCy `en_core_web_sm`. Unusual layouts, multi-column PDFs and scans can parse badly, and uncertain CVs go to manual review rather than the bottom of the list. Measured accuracy is on synthetic CVs ([CV extraction](ml/cv-structured-extraction.md)).
- The default review threshold (0.75) sends every synthetic CV to manual review, because the parser gives skills outside its taxonomy a confidence of 0.6. The demo lowers it to 0.5. Never lower it in production.

## Product gaps

- **No screen yet** for the fairness report (JSON from the API, admin only), candidate export, deletion or retention. The endpoints exist.
- No email, calendar or candidate portal. Invitations are links an admin shares.
- No multi-factor login. A downloaded export is outside the system's control (L3, L4).
- Scheduled retention deletion is off by default, and a candidate with no closed application is never due (O1, O2).

## Operations

- **The demo is one VM with no backups.** Oracle may reclaim an idle Always Free instance. `/register` is public, so anyone with the link could upload a real CV. Share the URL with reviewers only ([demo-deploy.md](demo-deploy.md#limits-and-follow-ups)).
- The web build downloads its font from Google Fonts, so it fails offline.
- Background jobs that run every 20 seconds start up to a minute late, so a new CV is scored within about a minute.
- The Render and Supabase staging setup has no worker.
- Not measured beyond 10,000 candidates ([performance.md](performance.md), [frontend-performance.md](frontend-performance.md)). At that size the ranked list takes about 1.5 s and the candidates list about 380 ms to load on a Windows dev machine, because the API reads the whole job or organization to answer one page; see the findings in [frontend-performance.md](frontend-performance.md#whats-slow-and-is-not-the-web-apps).
