# Decision log

Four decisions shape this project. Each has the choice, the reasons, what it cost us, and where the evidence is. Other decisions are listed [at the end](#other-decisions-written-down-elsewhere).

## D1. A recruiter-side ATS, not a tool for job seekers

**Choice.** We build the system a hiring team uses: jobs, candidates, a ranked and explained list per job, stages, decisions, audit. We do not build the other kind of "ATS scorer", where a job seeker uploads a CV and gets a score for how well it would pass an employer's filter.

**Why.**
- **A fit score only means something against one job and its other applicants.** Scores do not compare across jobs: the median score of a pair rated "would shortlist" ranges from 55 to 79 depending on the job ([model card](ml/model-card.md#metrics)). A ranked list for one job is the honest use. A single number for a lone CV invites false precision.
- **The harm and the safeguards sit on the employer's side.** Bias, automated rejection and data retention are decided where candidates are ranked. Only there can we enforce "people decide": rejection reasons, an append-only audit log, shortlists for hiring managers, fairness reports ([scope](scope.md#1-summary)).
- **A job-seeker tool would have nothing to check against.** Real employers' systems are closed, so we could not show that our score predicts what theirs does.

**Cost.** Much more to build and to protect: multi-tenancy, roles, retention, export and deletion, and a privacy duty that attaches the moment a real employer uses it ([risk assessment](risk-assessment.md)). It also has no user feedback loop yet: nobody outside the team has used it.

**Evidence.** [scope.md](scope.md) (goals, non-goals, personas), [privacy checklist](privacy-ethics-checklist.md).

> The "no ground truth" reason is our inference, not something measured or written down at the time. Edit this entry if the real reason was different.

## D2. No LLM

**Choice.** No large language model, and no outside AI service, anywhere in the product. Parsing uses PyMuPDF, Tesseract, spaCy and rules. Scoring uses a small embedding model (`multilingual-e5-small`) that runs inside our own worker. Explanations are written from templates.

**Why.**
- **Explainability.** The score is a weighted sum of five parts, and each sentence of the explanation is generated from one of them. It cannot invent a skill the CV does not have, and a recruiter can check every sentence against the CV.
- **Privacy.** A CV is personal data. With no LLM API, no CV text leaves our hosting. The [risk assessment](risk-assessment.md#the-processing) can truthfully say there is no outside AI service.
- **Reproducibility.** The same input gives the same score, so evaluations, regression tests and fairness reports stay valid until the model version changes ([model versioning](ml/model-versioning.md)). Scoring 1,000 candidates takes about 0.8 s on a laptop CPU with no network.
- **Cost and size.** The whole stack runs on one free VM, and scoring costs nothing per candidate.
- **Scope.** LLMs are a stated non-goal ([scope.md](scope.md#2-goals-and-non-goals)).

**Cost.** The scorer reads text as words and vectors, not as meaning in context. Skills match as text after a small alias table, so "Tableau" does not match "Power BI". It cannot summarize a CV or read an unusual layout well. We accepted a lower ceiling for a score we can explain and defend.

**Evidence.** [model card](ml/model-card.md), [embedding model decision](ml/embedding-model-and-skill-matching.md), [demo deploy memory measurements](demo-deploy.md).

## D3. Hybrid scoring: five explainable parts, not one model

**Choice.** The score is a weighted mean of five components, each from 0 to 100: skill overlap 0.30, embedding similarity 0.35, experience fit 0.10, title similarity 0.15, TF-IDF text similarity 0.10. A component that cannot be computed is left out and its weight is shared among the others. It never counts as 0. Version `hybrid-1.2.0`.

**Why.**
- **Embeddings alone were the best single signal** (per-job Spearman 0.834 on the first 30 rated pairs), but a vector cannot be explained. Skills, experience and title can be read and checked by a recruiter, and scoring still works when no embedding exists.
- **The hybrid beat the baseline** (skills + TF-IDF): per-job Spearman 0.809 against 0.740 on the first 30 pairs. The gain's 95% interval runs from 0.000 to +0.233, so it is real but small ([hybrid scorer](ml/hybrid-scorer.md#result-in-one-paragraph)).
- **The ranking is not sensitive to the exact weights.** Three nearby weightings gave the same per-job Spearman (0.809). We kept the one closest to the reasoned starting point instead of over-tuning on 60 pairs.
- **A learned ranker did not help.** Logistic regression and LightGBM, trained on simulated recruiter decisions, ranked worse than the hybrid on all four runs, and we have no real decisions to train on. Not shipped ([L-29](ml/experiments.md#l-29-ship-decision-for-the-learned-ranker)).
- **Experience only has a minimum.** More years never lower a score, because penalizing "too much" experience would penalize older candidates.

**Cost.** The weights were set by one person's reasoning and checked on 60 pairs from one rater, who also built the scorer. The numbers are optimistic. Weights fixed by hand will not fit every job equally well.

**Evidence.** [hybrid-scorer.md](ml/hybrid-scorer.md), [experiments.md](ml/experiments.md), [model-card.md](ml/model-card.md), [evaluation.md](ml/evaluation.md).

## D4. Redact before scoring, store the full CV

**Choice.** `redact()` removes the name, contact details, street address, photo references, date of birth and age, graduation years and all other dates, and gendered titles and pronouns from the parsed CV. `score()` and the embedder call it themselves, so a caller cannot forget. Years of experience are computed from the dates first. The stored profile is not redacted, because recruiters need the contact details.

**Why.**
- **Qualifications only** is a user story (US-06) and a privacy-checklist rule: the score should depend on what a person can do, not who they are.
- **It measurably matters.** In the fairness check, candidates with identical qualifications were scored for 20 jobs, and the top 10 of each job counted as the shortlist. With redaction every group got the same share (impact ratio 1.00). Without it, women over 40 got 74.5% of the shortlist places of the best group, below the four-fifths line of 80%, almost entirely through the embedding ([fairness check](ml/fairness-check.md), [model card](ml/model-card.md#fairness-results)).
- **Allow-list, not block-list.** The redacted record is rebuilt from the fields we choose to keep, so a field nobody thought of (`gender`, `nationality`) is dropped without being read.

**Cost.** Redaction **reduces proxy bias; it does not remove it.** Schools, employers, hobbies, languages and wording can still correlate with gender, age or origin. It is rule-based and English-first. The fairness check covers two synthetic groupings and shows nothing about real populations. Do not describe the scorer as "unbiased".

**Evidence.** [redaction.md](ml/redaction.md), [fairness-check.md](ml/fairness-check.md), [privacy checklist §2](privacy-ethics-checklist.md).

## Other decisions written down elsewhere

| Decision | Where |
|---|---|
| Keep the exact embedding model on a VM instead of shrinking it to fit a free platform | [demo-deploy.md](demo-deploy.md#why-a-vm-and-not-a-free-platform) |
| Deleting a candidate is permanent and complete, with receipts | [candidate_deletion_decision.md](candidate_deletion_decision.md) |
| The learned ranker is not shipped | [experiments.md](ml/experiments.md#l-29-ship-decision-for-the-learned-ranker) |
| Scores are versioned, and versions are never sorted together | [model-versioning.md](ml/model-versioning.md) |
| Every security finding is fixed or triaged with a reason | [security-scans.md](security-scans.md) |
