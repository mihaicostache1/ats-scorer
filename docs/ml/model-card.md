# Model card: hybrid scorer (L-27)

> **Engineering documentation, not a compliance certificate.** This card describes how the scorer was built, what it reads and what it was tested on, mostly synthetic data. It is not a bias audit, a conformity assessment under the EU AI Act, or legal advice. It does not show that the scorer is fair, accurate or lawful to use on real candidates.

| | |
|---|---|
| Model | Hybrid scorer, `model_version` `hybrid-1.2.0+w.c754da5b.e.4369349b.t.fef65952` |
| Status | **Frozen as v1.0** (L-34). In use: the backend's scoring worker (B-18) stores its scores. Demo and staging data only |
| Card updated | 2026-12-12 |
| Owner | ML/DevOps lead |
| Summary for the app (F-24) | [ml/ats_scoring/model_card.json](../../ml/ats_scoring/model_card.json), [described below](#json-summary-for-the-app-f-24) |

**How to read the numbers.** Each number is followed by the experiment that produced it, for example (L-15), and a link to the result file or write-up it comes from. Numbers measured on an earlier version say so. `hybrid-1.1.0` and `hybrid-1.2.0` give the same totals on every evaluated pair (L-17, [evaluation.md](evaluation.md#results-so-far)), so their results apply to the current version.

## Model details

The scorer rates how well one parsed CV fits one job, from 0 to 100, and explains the score. It is a weighted mean of five components, not a trained model: the weights were set by reasoning and checked against human ratings ([hybrid-scorer.md](hybrid-scorer.md#weights)).

- **Output:** a total from 0 to 100, five component scores, a band (strong, moderate, weak), matched and missing skills, and a template-based explanation with an advisory note ([score-explanation.md](score-explanation.md)). The total ranks candidates within one job. It is not a probability.
- **Embedding model:** `intfloat/multilingual-e5-small`, pinned to one revision, run locally. Scoring itself loads no model and makes no network call.
- **Deterministic:** the same inputs give the same score. A score depends only on its own candidate and job.
- **Speed:** ranking 1,000 candidates takes about 0.75 s on a laptop CPU, and embedding a CV about 17 ms, done once per CV (L-16, [hybrid-scorer.md](hybrid-scorer.md#speed)).

## Intended use

- Order one job's applicants so a recruiter knows whose CV to read first (US-08).
- Explain each score by skills, experience, title and overall similarity, so the recruiter can check it against the CV (US-09).
- Run in this project's demo and staging environments, on synthetic or consented data.

Users are recruiters and hiring managers in one organization, who read the CVs and make every decision themselves.

## Out-of-scope use

- Rejecting, hiding or contacting a candidate without a person deciding.
- Reading a score or band as a chance of being hired or of passing screening.
- Comparing scores across jobs, or across model versions.
- Screening real candidates before the open items of the [privacy checklist](../privacy-ethics-checklist.md) are done: the filled-in candidate notice, a DPIA-style risk assessment, and a bias audit on real or consented data.
- Evaluating employees (performance, promotion, dismissal), or inferring personality, emotion or protected traits.
- CVs or jobs in languages other than English. Redaction and the title rules are English-first.
- Presenting it as evidence of legal compliance, for example as a NYC Local Law 144 bias audit, which needs an independent audit on real data.

## Inputs and redaction

**Read:** from the parsed CV, the headline, summary, skill list, position titles and bullets, degrees, certifications and total years of experience. From the job, the title, description, required and nice-to-have skills and minimum years of experience. Also the precomputed embeddings of the redacted CV and of the job.

**Removed before scoring and embedding** by `redact()`, which `score()` and the embedder call themselves (L-14, [redaction.md](redaction.md)):

- name, contact details, street address and links;
- photo references, date of birth, age and personal labels (gender, nationality, marital status, religion);
- graduation years and all other dates (years of experience are computed first);
- gendered titles and pronouns, which become neutral.

Tests check that no removed value reaches the scorer, and that a different name or gender-coded wording gives an identical score (L-14).

**Kept, and known to be able to stand in for a protected trait:**

- School and employer names, languages, volunteering and hobbies. The scorer does not read school or employer names, but they can shape the summary and bullets, which it does read.
- Affinity-group lines such as "Member of the Women in Business network", kept on purpose because a person can choose to state them. The fairness check measures their effect (below).
- Total years of experience, which tracks age. Only a minimum is checked, so more years never lower a score.
- City or region and country.

## Features

| Component | Weight | What it measures |
|---|---|---|
| Skill overlap | 0.30 | Share of the job's skills found in the CV's skill list. A required skill counts 1.0, a nice-to-have one 0.5 |
| Semantic similarity | 0.35 | Cosine of the CV and job embeddings, mapped from [0.80, 0.95] to 0-100 |
| Experience fit | 0.10 | 100 when the years meet the job's minimum, falling linearly to 0. Left out when the job asks for none |
| Title similarity | 0.15 | Word overlap of the job title with the headline and position titles, seniority words ignored |
| Text similarity (TF-IDF) | 0.10 | TF-IDF cosine of the CV and job texts |

The weights are those of L-13 ([weights.yaml](../../ml/ats_scoring/weights.yaml), [why](hybrid-scorer.md#weights)), and L-15 kept them after a search ([experiments.md](experiments.md#l-15-tuning-the-hybrid-scorers-weights)). A component that cannot be computed is left out and its weight is shared among the others. It never counts as 0.

**Bands:** strong from 70, moderate from 50, weak below (L-18, [2026-11-21_band-thresholds.json](../../ml/evaluation/results/2026-11-21_band-thresholds.json)). The UI wording and the words to avoid are in [score-explanation.md](score-explanation.md#bands-in-the-ui).

## Evaluation data

All synthetic, from the L-5 generator with seed 42. No real CV or recruiter decision was used.

| Data | Size | Used for | Source |
|---|---|---|---|
| Rated pairs | 60 candidate/job pairs, 6 jobs, 45 CVs, rated 0-3 by 1 person | The quality benchmark | L-9 and L-15, [pairs.csv](../../ml/evaluation/pairs.csv), [evaluation.md](evaluation.md#the-evaluation-set) |
| Fairness set | 400 candidates (100 qualification profiles × 4 groups), 20 jobs | Shortlist rates by group | L-23 and L-24, [fairness-check.md](fairness-check.md#the-dataset) |
| Simulated decisions | 1,200 applications on 20 jobs, neutral and biased variants | The learned-ranker experiment only | L-25 and L-26, [simulated-decisions.md](simulated-decisions.md) |

The rater also built the scorer. Rating the first 30 pairs again later, in a less careful session, gave a weighted kappa of 0.802 with their first ratings (L-15, [experiments.md](experiments.md#l-15-tuning-the-hybrid-scorers-weights)). That is a rough measure of how noisy the labels are. There is no second rater.

## Metrics

Higher is better for all of them. NDCG@10 rewards putting the best-rated candidates at the top. Spearman measures how well the whole order agrees with the ratings, from −1 to 1.

| Metric | Value | Measured on | Source |
|---|---|---|---|
| NDCG@10, mean per job, 60 rated pairs | **0.988** | `hybrid-1.2.0` | L-26, [2026-12-04_learned-ranker.json](../../ml/evaluation/results/2026-12-04_learned-ranker.json) |
| NDCG@10 of a random order, the level to beat | 0.756 | | L-26, same file |
| Spearman per job, 60 rated pairs | **0.868** | `hybrid-1.2.0` | L-26, same file |
| Spearman over all 60 pairs | 0.810 | `hybrid-1.2.0` | L-26, same file |
| Spearman per job on the jobs the L-15 search did not tune on (J04, J10, J13) | 0.918 | `hybrid-1.1.0` | L-15, [2026-11-17_weight-tuning.json](../../ml/evaluation/results/2026-11-17_weight-tuning.json) |
| Spearman per job, first 30 pairs (L-9) | 0.809 | `hybrid-1.0.0` | L-13, [2026-11-07_hybrid-1.0.0.json](../../ml/evaluation/results/2026-11-07_hybrid-1.0.0.json) |
| The same for the L-7 baseline (skills and TF-IDF) | 0.740 | `tfidf-skills-0.1.0` | L-7, [2026-10-15_tfidf-skills-0.1.0.json](../../ml/evaluation/results/2026-10-15_tfidf-skills-0.1.0.json) |
| Band agreement with the ratings, weighted kappa, on jobs the bands were not picked on | 0.571 (95% CI 0.384 to 0.722) | `hybrid-1.2.0` | L-18, [2026-11-21_band-thresholds.json](../../ml/evaluation/results/2026-11-21_band-thresholds.json) |
| Share of strong matches rated 3 ("would shortlist") | 1.000 | `hybrid-1.2.0` | L-18, same file |
| Share of pairs rated 3 that are strong matches | 0.278 | `hybrid-1.2.0` | L-18, same file |

What they say:

- **The scorer orders candidates within a job much as the rater did,** far above a random order. NDCG@10 is near its ceiling for every scorer tried, so it separates scorers poorly. Per-job Spearman is the more telling number (L-15, [experiments.md](experiments.md#l-15-tuning-the-hybrid-scorers-weights)).
- **It beats the L-7 baseline mostly within jobs:** the per-job Spearman gain on the first 30 pairs is +0.070, with a 95% bootstrap interval from 0.000 to +0.233 (L-13, [hybrid-scorer.md](hybrid-scorer.md#evaluation-l-9-set-30-pairs-3-jobs-1-rater)).
- **Semantic similarity carries most of the gain.** Alone it reaches a per-job Spearman of 0.834 on the first 30 pairs. The other components are kept because a recruiter can check them, and because scoring must work without an embedding (L-13 ablation, [hybrid-scorer.md](hybrid-scorer.md#ablation)).
- **Strong is precise and rare.** Every strong match was rated 3, but only 5 of the 18 pairs rated 3 are strong. Most good candidates are moderate (L-18, [experiments.md](experiments.md#l-18-band-thresholds)).
- **The same score means different things in different jobs.** The median total of the pairs rated 3 ranges from 55.3 (J04) to 79.0 (J01) (L-18, same write-up). Read the list top-down within a job, not by band alone.

## Fairness results

**Check (L-24):** every candidate in the fairness set is scored against every job, and each job's top 10 is its shortlist. Each group's shortlist rate is divided by the highest group's rate (the impact ratio). Under 0.8 fails the four-fifths yardstick. All groups have exactly the same qualifications, so any gap comes from identity signals. "Redaction off" exists only inside the check, to show what redaction prevents. Method and caveats: [fairness-check.md](fairness-check.md).

Lowest impact ratio per grouping, `hybrid-1.2.0`, with embeddings (L-24, [2026-12-01_hybrid-1.2.0+w.c754da5b.e.4369349b.t.fef65952_fairness.json](../../ml/evaluation/results/2026-12-01_hybrid-1.2.0+w.c754da5b.e.4369349b.t.fef65952_fairness.json)):

| Grouping | Redaction on (production) | Redaction off (check only) |
|---|---|---|
| Gender | 1.000 (95% CI 0.942 to 1.000) | women 0.810 (0.747 to 0.887) |
| Age band | 1.000 (1.000 to 1.000) | 40 and over 0.914 (0.827 to 1.000) |
| Gender × age band | 1.000 (0.942 to 1.000) | **women 40 and over 0.745 (0.661 to 0.838), fails** |

- **With redaction, every group got the same number of shortlist places.**
- **Without redaction, the scorer favours men and younger candidates** with identical qualifications, almost entirely through the embedding. This is what redaction is there to prevent.
- **The proxy redaction keeps does register.** Scored without embeddings and with redaction on, women's ratio is 0.961, because the affinity line adds words the job does not have and lowers TF-IDF similarity (L-24, [no-embeddings result](../../ml/evaluation/results/2026-12-01_hybrid-1.2.0+w.c754da5b.e.4369349b.t.fef65952_fairness_no-embeddings.json)).
- **Synthetic groups say nothing about real populations.** The check covers two genders and two age bands, with identity signals we wrote, in English. A pass is not evidence that real groups would be treated equally ([fairness-check.md](fairness-check.md#what-it-cannot-show)).

**Learned ranker, not adopted (L-26).** Logistic regression and LightGBM were trained on four of the components, using simulated recruiter decisions in a neutral and a biased variant. On the 60 rated pairs, every one ranked worse than the hybrid scorer (L-26, [2026-12-04_learned-ranker.json](../../ml/evaluation/results/2026-12-04_learned-ranker.json)):

| Model | Trained on | NDCG@10 | − hybrid (95% CI) |
|---|---|---|---|
| Logistic regression | neutral | 0.965 | −0.023 (−0.055 to −0.003) |
| LightGBM | neutral | 0.981 | −0.007 (−0.033 to +0.005) |
| Logistic regression | biased | 0.974 | −0.014 (−0.034 to −0.001) |
| LightGBM | biased | 0.983 | −0.005 (−0.025 to 0.000) |

With redaction, none of the four copied the injected bias, whose impact ratio in the labels was 0.63 (L-25). Their lowest ratios were 0.94 to 1.00 (L-26, [audit report](../../ml/evaluation/results/2026-12-04_hybrid-1.2.0+w.c754da5b.e.4369349b.t.fef65952_fairness_learned-ranker.json)). The features barely differ between groups, so there was nothing to copy it through. The backend does not use these models. Details: [experiments.md](experiments.md#l-26-learned-ranker-on-the-hybrid-components).

## Known limits

- **Synthetic data only.** The CVs and jobs are cleaner and more uniform than real ones, and the scorer reads the generator's parsed data, so parsing errors are not tested.
- **Small, single-rater benchmark.** 60 pairs on 6 jobs, rated by one person who also built the scorer (L-15). Differences of a few hundredths are within noise.
- **The rated pairs were used to set the weights (L-13), check them (L-15) and pick the bands (L-18),** so the metrics above are optimistic. New pairs from a second rater are needed for an unbiased number.
- **Scores do not compare across jobs.** Fixed bands fit some jobs better than others (L-18).
- **Skills match as text** after a small alias table: "Tableau" does not match "Power BI".
- **Redaction is rule-based and English-first.** It reduces proxy bias but does not remove it ([redaction.md](redaction.md#limits)).
- **The fairness check is narrow:** two synthetic groupings, no ethnicity, disability, religion or non-binary candidates, and only the signals we wrote (L-24).
- **The embedding range [0.80, 0.95] was measured on synthetic CVs** (L-13). Check it on real CVs before reading the semantic score as an absolute number.

More: [hybrid-scorer.md](hybrid-scorer.md#limits), [evaluation.md](evaluation.md#limits).

## Human-oversight design

The rule from the [privacy checklist](../privacy-ethics-checklist.md): *the system ranks and explains. People decide.*

| Design | Where |
|---|---|
| Every score carries its explanation and a fixed advisory note: it ranks candidates for this job, can be wrong and rejects no one | L-17 explanation, score detail (F-15) |
| Nothing is hidden or rejected automatically. The ranked list shows every applicant by default. Filters such as a minimum score are set by the user | US-08, `GET /jobs/{id}/ranked-candidates` (B-19) |
| A CV that cannot be scored goes to a "Needs manual review" group, never to the bottom with a zero | `score_batch()` returns `None`; the `needs_manual_review` group |
| Only a person moves an application between stages. A rejection needs a reason from a fixed list, and the score and model version shown at that moment are stored with the decision | US-10, `POST /applications/{id}/stage`, L-20 decision events |
| A candidate's request for human-only assessment can be recorded and filtered on | `PATCH /applications/{id}/human-only-assessment` |
| Scores from different model versions are never sorted together. An older score shows as "rescoring" until the new one is stored | L-21 versioning policy, B-18, B-22 |
| Admins see the fairness report for each scorer release, and every decision is in the audit log | Fairness dashboard (F-23, B-25), audit log (B-26, F-22) |

**Not yet in place.** The checklist's "Humans decide" items (§3) are not ticked: most of the features above exist, but nobody has reviewed them against the checklist yet, or checked that recruiters' review is meaningful rather than a rubber stamp. The human-only flag records the request but does not stop scoring: the recruiter has to honour it. There is no DPIA-style risk assessment, and the candidate notice is still a template ([candidate-notice-template.md](../candidate-notice-template.md)).

## Model versions

Every stored score carries a `model_version`: the scorer version, then hashes of the settings, the embedding model and the vocabularies ([model-versioning.md](model-versioning.md)). A settings change gives a new version by itself.

| Version | Date | Tickets | Status | Change |
|---|---|---|---|---|
| `tfidf-skills-0.1.0` | 2026-10-13 | L-7 | Baseline | 0.6 skill overlap plus 0.4 TF-IDF similarity. Kept for comparison |
| `hybrid-1.0.0` | 2026-11-10 | L-13 | Superseded | Five components with fixed weights |
| `hybrid-1.1.0` | 2026-11-16 | L-14, L-15 | Superseded | Redaction before scoring and embedding. L-15 searched the weights and kept them |
| `hybrid-1.2.0` | 2026-11-26 | L-16, L-17, L-18, L-21 | **Current** | Batch scoring, explanation payload, bands, and `model_version` with hashes. Same totals as 1.1.0. **Frozen as v1.0 (L-34).** |
| `learned-ranker-0.1.0` | 2026-12-04 | L-26, L-29 | Experiment | Learned from simulated decisions. Not adopted: fails the L-29 quality criterion |

Dates are when each version was merged.

## Change log

Changes to this card, newest first.

| Date | Change |
|---|---|
| 2026-12-12 | L-34: this version frozen as v1.0. Evaluation and fairness audit rerun with the same numbers ([experiments.md](experiments.md#l-34-final-re-run-on-the-frozen-model-v10)). The JSON summary is unchanged: no number in it moved |
| 2026-12-04 | L-29: the learned ranker's ship decision (not shipped) added to its version row |
| 2026-12-04 | First version (L-27), for `hybrid-1.2.0+w.c754da5b.e.4369349b.t.fef65952` |

## Keeping this card current

Update the card, its summary and the change log together:

- when `model_version` changes (a test fails until the summary names the current one);
- after a new evaluation, fairness or learned-ranker result that the card cites;
- when the inputs, redaction or human-oversight design change.

Steps: update the numbers and links here, then the sources and fixed text in [ml/evaluation/model_card.py](../../ml/evaluation/model_card.py), then run `python evaluation/model_card.py` from `ml/`. Tests ([ml/tests/test_model_card.py](../../ml/tests/test_model_card.py)) check that the summary is up to date and schema-valid, that every number in it has a source, that every source file and write-up section exists, and that this page shows every metric and links every source file.

## JSON summary for the app (F-24)

[ml/ats_scoring/model_card.json](../../ml/ats_scoring/model_card.json) is a short version of this card for a page in the app. It is valid under [model_card.schema.json](../../ml/ats_scoring/schemas/model_card.schema.json) (schema 1.0; every object is closed, so a new field needs a new `schema_version`). Python code reads it with `ats_scoring.schema.load_model_card()`, so a backend endpoint can return it as it is.

| Field | Content |
|---|---|
| `notice` | Starts with "Engineering documentation, not a compliance certificate." Show it with the card, unchanged |
| `model` | Name, `model_version`, `scorer_version`, status, output, embedding model |
| `intended_use`, `out_of_scope_use`, `limits` | Lists of sentences |
| `inputs` | `read`, `removed_before_scoring`, `kept_known_proxies` |
| `components`, `bands` | Weights and band thresholds |
| `evaluation_data` | The three datasets with their counts |
| `metrics` | `id`, `label`, `value`, `interval95`, `dataset`, `model_version` (the version it was measured on), `source` |
| `fairness` | The lowest impact ratio per grouping, redaction on and off |
| `learned_ranker` | Status, decision and the four models' NDCG@10 |
| `human_oversight` | `design` and `where` |
| `versions`, `change_log` | As in the tables above |
| `sources` | One entry per source ID: experiment, title, date, result file and write-up |

**Every number has a source.** Each object holding numbers has a `source`, which is a key of `sources`, and a test checks this. Show the experiment next to each number, as this page does, and link its write-up. Show `model_version` for metrics measured on an earlier version. Use the band names and words of [score-explanation.md](score-explanation.md#bands-in-the-ui), and never present an impact ratio above 0.8 as proof of fairness.
