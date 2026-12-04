# Privacy and ethics checklist

**Engineering guidance, not legal advice.** Owner: ML/DevOps lead · Last reviewed: 2026-12-04 (L-28) · Review at every sprint review and before any real-data use.
Drafted with AI assistance from public sources and not independently verified. Check each rule against the official text. See [scope](scope.md) for the stories referenced below (US-xx).

> **Core principle: the system ranks and explains. People decide.** No score ever rejects, hides or contacts a candidate by itself.

**What a tick means** (from L-28): the control is built and tested in this repository. What a deployment must still do (confirm rules, name people, set up hosting) is in the residual risks of the [risk-assessment.md](risk-assessment.md).

**Scope note.** While the project uses only synthetic or consented data, most legal duties below do not attach to you. They attach once a real employer uses the tool on real candidates. We build as if they already did.

## Checklist

### 1. Consent and lawful basis
- [ ] Each candidate record stores how the data was obtained, on what basis, when, and which notice version the candidate saw (US-02)
- [x] A template candidate notice exists in `/docs`: an automated tool helps rank applications, what it looks at, how to ask for human-only review, who to contact. Done in L-22: [candidate-notice-template.md](candidate-notice-template.md), version `1.0`, the value to store in `notice_version`. It has placeholders and must be filled in and checked before real use
- [ ] Only data needed to assess fit for the role is stored. No social media scraping or enrichment
- [ ] Keeping candidates in a talent pool beyond the process needs separate consent that can be withdrawn

### 2. No protected attributes
- [x] Scorer input excludes name, contact, address, photo, date of birth, graduation years and gendered titles, and a test proves it (US-06). Done in L-14: `redact()` runs inside `score()` and the embedder, keeps only city or region and country, and computes years of experience before dropping dates. Tests check that no redacted value reaches the scorer and that a different name or gender-coded wording gives an identical score. See [redaction.md](ml/redaction.md)
  - Redaction reduces proxy bias but does not remove it: schools, employers, languages and hobbies stay, and the rules are English-first. Limits: [redaction.md#limits](ml/redaction.md#limits)
  - Stored CVs must be re-embedded once when `hybrid-1.1.0` is deployed, because older embeddings were built from unredacted text
- [ ] Special categories (health, ethnicity, religion, union membership, sexual orientation, political views) are never extracted or stored from CVs
- [x] No inference of protected traits (gender from a name, age from dates) and no emotion, personality, video or voice analysis. No code infers a trait or writes `candidates.protected_attributes`, and the scorer reads only redacted qualifications (L-14). The unused column should still be dropped (risk T4 in the [risk-assessment.md](risk-assessment.md))
- [ ] Demographic data for fairness audits is voluntary, stored apart from candidate records, and never reachable by the scorer
  - None is collected today: the fairness check uses synthetic groups. But `candidates.protected_attributes` sits on the candidate record and is in the candidate export, which goes against this rule (risk T4)

### 3. Humans decide
- [x] Scores are labelled advisory and every score is explained (US-09). A database check makes every stored score carry its explanation (B-18), and the advisory note is shown in the ranked list, shortlist and score detail
- [x] No auto-reject, auto-hide or threshold that removes candidates. The full list is always reachable (US-08). The ranked list shows every applicant by default, in three groups, and filters are set by the user (B-19)
- [x] Failed or low-confidence parses go to "needs manual review", never to the bottom of the ranking (US-08). The `needs_manual_review` group (B-19)
- [x] Every rejection has a human actor and a reason, and stores the score and model version shown at the time (US-10). A rejection needs a catalog reason, and stage history stores who moved it, the score and the `model_version` (B-20)
- [ ] Review is meaningful, not a rubber stamp: reviewers can see the evidence and disagree with one click
  - The evidence is there (explanations, CV download, full list). Whether recruiters really read beyond the top is not measured (risk W1)

### 4. Retention and deletion
- [x] Retention is set per organization. Proposed default: delete or anonymize 6 months after the process closes, confirmed against local rules (US-19). Built in B-23 and B-29: 6 months by default, a list of candidates due, extensions with a recorded basis, and a daily run
  - Scheduled deletion is opt-in (dry-run by default), and candidates with no closed application are never due (risks O1, O2). The 6 months must still be confirmed against local rules per deployment
- [x] Deletion removes the candidate row, CV files, parsed data, embeddings, scores and cached copies. Audit events keep only an ID (US-17). B-21, against the L-22 test plan
- [ ] Backup and log expiry is documented, and logs never contain CV text
  - Logs never contain CV text: tested in B-21. Backup and log expiry, and a restore runbook, are not documented yet (risk O3)
- [x] Deletion is tested end to end, including the vector column and file storage. `test_delete_candidate` with a leak sweep over every text column (B-21)
  - Every place candidate data can live, and the test for each: [candidate-deletion-test-plan.md](candidate-deletion-test-plan.md) (L-22, implemented in B-21)

### 5. Candidate rights
- [x] Access and export (US-18), correction (US-05) and erasure (US-17) are possible. Export bundle (B-23), profile and parsed-profile correction (B-14), deletion (B-21)
- [ ] A candidate can ask for a human-only assessment, and the procedure is written down
  - The request can be recorded through the API, but the score is still shown and the web app does not use the flag, although the notice promises recruiters will not see a score (risk T1, blocks real use)
- [ ] A named person answers requests within the legal deadline (one month under GDPR)

### 6. Fairness and accountability
- [x] Every score stores the model version and component breakdown. `application_scores.model_version` is required, and a database check makes every scored row carry its explanation, with each component's contribution (B-18, [score-explanation.md](ml/score-explanation.md))
- [x] Selection-rate ratios by group are checked on synthetic or consented test data before each scorer release (weeks 7-8). L-23 and L-24, run on `hybrid-1.2.0` on 2026-12-01 ([fairness-check.md](ml/fairness-check.md))
- [x] The learned ranker ships only if it beats the baseline and passes the same checks. Recruiter decisions can contain human bias, so they are not ground truth. Done in L-29: the gate is written down (quality margin, impact ratios at or above 0.80, explainability, real decisions), and applied to the four L-26 models. None passes, so none ships, and the backend loads no learned model ([experiments.md](ml/experiments.md#l-29-ship-decision-for-the-learned-ranker))
- [x] Known limits are written in `/docs/ml` (small synthetic data, proxies such as university or hobbies): [hybrid-scorer.md#limits](ml/hybrid-scorer.md#limits), [redaction.md#limits](ml/redaction.md#limits), [evaluation.md](ml/evaluation.md). Collected, with intended and out-of-scope use, in the model card (L-27): [model-card.md](ml/model-card.md)
- [x] A short risk assessment (DPIA-style) is written before real-data use: [risk-assessment.md](risk-assessment.md) (L-28). It lists what must be closed before real candidates are processed

### 7. Security
- [x] CV files are private, permission-checked and never served from a public path. Organization isolation is tested. Files are read only through the org-checked download endpoint, and `test_multitenancy.py` covers jobs, candidates, applications and CV documents
- [ ] TLS on staging and production, secrets outside the repo, encryption at rest on database and file storage
- [ ] Only synthetic or consented data in the repo, CI and screenshots. No real CVs sent to third-party services
- [ ] Dependency alerts are enabled

## Rules to check for your target market

Confirm the target market in the backlog session. Dates and details change, so verify each row.

| Rule | What it means for this project |
|---|---|
| **EU AI Act** (Regulation 2024/1689) | AI used to recruit or select people, including filtering applications and evaluating candidates, is classed as high-risk (Annex III). Duties include risk management, data governance, documentation, logging, human oversight and transparency, split between the builder (provider) and the employer (deployer). The date these duties apply was set for August 2026, but a postponement has been proposed, so check the current date |
| **GDPR** (EU, UK equivalent) | Data minimisation and storage limitation (Art. 5), a lawful basis (Art. 6), special categories (Art. 9), notices (Art. 13-14), access, correction and erasure (Art. 15-17), limits on decisions based solely on automated processing (Art. 22), impact assessments for risky processing (Art. 35). A human who rubber-stamps does not count as human involvement |
| **NYC Local Law 144** (in force since July 2023) | An employer using an automated employment decision tool to screen candidates for New York City jobs needs an independent bias audit within the previous year, a public summary of the results, and notice to candidates at least 10 business days before use, including how to request an alternative process. Audits report impact ratios by sex and race or ethnicity, including intersections. The law sets no pass mark. The four-fifths rule from US employment guidance is a common yardstick |
| **Other places to check** | Illinois (AI in employment decisions, effective January 2026), Colorado (high-risk AI law, effective date has been postponed), California (rules on automated decision systems in employment, from October 2025) |

*Reviewed by: ________________ Date: ____________*
