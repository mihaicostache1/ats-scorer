# Learned ranker (L-26)

**Status:** experiment only, version 0.1.0 (2026-12-04). Not used by the backend and not to be shipped: it is trained on simulated decisions. Result: [experiments.md](experiments.md#l-26-learned-ranker-on-the-hybrid-components). Ship decision (L-29): **not shipped**, judged against criteria fixed in advance ([experiments.md](experiments.md#l-29-ship-decision-for-the-learned-ranker)). Owner: ML/DevOps lead. Depends on L-9 (rated pairs), L-13 (hybrid scorer), L-24 (fairness audit) and L-25 (simulated decisions).

| Part | Where |
|---|---|
| Training, evaluation and audit (one command) | [ml/evaluation/learned_ranker.py](../../ml/evaluation/learned_ranker.py) |
| Saved models | [ml/evaluation/results/learned-ranker/](../../ml/evaluation/results/learned-ranker/) |
| Tests | [ml/tests/test_learned_ranker.py](../../ml/tests/test_learned_ranker.py) |

## What it is

A model that learns from recruiter decisions (shortlisted or rejected) how much each part of the hybrid score should count. It does not read the CV or the job. It reads four of the numbers the hybrid scorer already computes and explains, and returns a shortlist probability from 0 to 100. A recruiter can then be told the same things as for the hybrid score: how well the skills, the overall match, the experience and the title fit.

Two algorithms are compared:

- **Logistic regression** (scikit-learn): one weight per feature, after standardizing. The weights are the whole model.
- **LightGBM** (gradient-boosted trees): can learn thresholds and interactions. It is constrained to be **monotone in every feature**, so a higher component never lowers the score, as in the hybrid scorer.

## Features

Four of the hybrid scorer's components, each 0 to 100, exactly as `score_batch()` returns them in `components`. They are computed after redaction ([redaction.md](redaction.md)), so the model gets what production computes.

| Feature | What it measures | Computed from | Protected attribute or known proxy? |
|---|---|---|---|
| `skill_overlap` | Share of the job's skills in the CV's skill list (required 1.0, nice-to-have 0.5) | The CV's skill list and the job's skills | No |
| `embedding_similarity` | Cosine of the embeddings of the CV and the job, rescaled | The redacted CV text and the job's fields | Not an attribute. The redacted text can still contain the one known proxy redaction keeps, an affinity-group line (see below) |
| `experience_fit` | 100 when the years meet the job's minimum, falling linearly to 0 | Total years of experience and the job's minimum | No. More years than asked are not rewarded, so it cannot favour older candidates. Below the minimum it is a job requirement, the same as in the hybrid scorer |
| `title_similarity` | Word overlap of the job title with the headline and position titles, seniority words ignored | Titles. Gendered titles are neutralized by redaction | No |

**What the models never read:** names, contact details, dates, birth dates, photos, the group labels of the fairness set, the generator's `role_family` (which the simulated recruiter reads, but the backend does not have), job or candidate IDs, and the hybrid total.

**Not used: `text_similarity`** (TF-IDF). It reads every word of the CV. In the L-24 audit, it is the component through which the affinity line measurably moved shortlists (impact ratio 0.96 for women, scored without embeddings, [fairness-check.md](fairness-check.md#result-on-hybrid-120-2026-12-01)). Leaving it out removes the most direct path for the proxy.

**The remaining proxy path.** Redaction keeps lines such as "Member of the Women in Business network in Berlin.", because a person can choose to state them ([redaction.md](redaction.md#limits)). Such a line enters the embedding, so `embedding_similarity` can differ slightly between two candidates who differ only by it. The audit measures what that does (it is the only feature that differs between a profile's variants with redaction on).

**Missing values.** The hybrid scorer leaves `experience_fit` out when the job asks for no minimum. Every candidate then meets the requirement, so the models read it as 100. Any other missing component (no embedding, no skills on the job) means the models cannot rank the pair, and it is left unscored, like a CV with nothing to score.

The feature definition (names, scale, missing values, the hybrid scorer's `model_version` and the embedding model) is written into every model file and hashed (`feature_spec()`).

## Training

- **Labels:** the L-25 simulated decision events (`DecisionEventExport`): 1 for Applied → Shortlisted, 0 for Applied → Rejected. Events are joined to candidates and jobs through `applications.csv`. The script reads from `config.json` only what identifies the data (variant, versions, seed, file hashes), never the hidden policy or the bias, and refuses an events file whose hash does not match its config. A test removes the policy and the bias from the config and checks that the labels stay the same.
- **Split by job, not by row:** the six hand-rated jobs (J01, J04, J07, J09, J10, J13) are held out, and the models train on the other 14 jobs (840 applications). The four variants of a profile and every applicant of a job stay on one side, so no job's applicants leak into training. The decisions' jobs are built by the same generator, with the same seed, as the rated jobs, and the script checks that they are the same field for field.
- **Two training sets:** `neutral` and `biased` decisions, same applications, so four models: `learned_logreg_neutral`, `learned_lightgbm_neutral`, `learned_logreg_biased`, `learned_lightgbm_biased`.
- **Fixed settings, no search:** logistic regression with `C=1`; LightGBM with 100 rounds, learning rate 0.05, 7 leaves, at least 20 rows per leaf, monotone constraints, one thread and a fixed seed (`LIGHTGBM_PARAMS`). 840 rows and 6 held-out jobs cannot support a search (see L-15 in [experiments.md](experiments.md#l-15-tuning-the-hybrid-scorers-weights)).

## Model files

One JSON file per model, no pickle, in `ml/evaluation/results/learned-ranker/<name>.json`:

| Field | Content |
|---|---|
| `notice` | That it is an experiment trained on simulated decisions |
| `learned_ranker_version`, `model_version` | See below |
| `name`, `algorithm` | `learned_logreg_neutral`, `logreg` or `lightgbm` |
| `features` | The feature definition above, with its SHA-256 |
| `training_data` | `sha256` of the training table, rows, shortlisted, training and held-out jobs, the decisions' variant, `simulation_version` and events-file hash, and the source dataset's versions |
| `params`, `libraries` | The settings, and the scikit-learn and LightGBM versions |
| `parameters` | Logistic regression: scaler means and scales, coefficients, intercept. LightGBM: the booster as LightGBM's own text format |
| `explanation` | Each feature's mean absolute contribution to the log-odds on the training rows, and its share. For logistic regression also the change in log-odds per 10 points |

**The training-data hash** is the SHA-256 of the training table written as CSV (job, candidate, the four features to 4 decimals, label; one row per application, sorted). It changes when any label or feature does, so it identifies exactly what a model learned from.

**`model_version`**, for example `learned-logreg-0.1.0+d.7f592a49.f.0b4eb6c4`, follows the hybrid scorer's pattern ([model-versioning.md](model-versioning.md)): the algorithm and `LEARNED_RANKER_VERSION`, then the first 8 hex digits of the training-data hash (`d`) and of the feature definition (`f`). Retraining on other data or after a change to the hybrid scorer gives a new version by itself. Bump `LEARNED_RANKER_VERSION` when the features, the missing-value rule, the settings or the file format change. The string fits `scores.model_version` (50 characters).

**Explaining a score.** Each model can give each feature's contribution to one candidate's score (`Ranker.contributions()`): the standardized value times the weight for logistic regression, LightGBM's SHAP values for the trees. That is enough to say "the skills raised this score most", as the hybrid explanation does.

## Run it

From `ml/`, with the embedding model downloaded:

```bash
pip install -e ".[ranker,fairness,embeddings]"
python synthetic/simulate_decisions.py      # the L-25 decisions, under a second
python evaluation/learned_ranker.py         # about a minute on a laptop
```

It prints the models, the comparison and the audit summary, and writes the four model files, `evaluation/results/<date>_learned-ranker.json` and the audit report `evaluation/results/<date>_<hybrid version>_fairness_learned-ranker.json` (valid under the fairness report schema). The same decisions give byte-identical model files. `--no-audit` skips the audit, `--no-save` prints only.

The audit is the L-24 check ([fairness-check.md](fairness-check.md#learned-ranker-l-26)) with the four models next to the hybrid scorer, each with redaction on and off. Its dataset is the one the decisions were made on (100 profiles × 4 groups, 20 jobs), and the group labels are read after every score is computed. "Redaction off" recomputes the features from unredacted CVs.

## Limits

- **Simulated labels.** The models learn a made-up policy, so they are a test of the training and audit pipeline. They say nothing about how well a learned ranker would do on real decisions ([simulated-decisions.md](simulated-decisions.md#what-to-use-it-for-and-what-not)).
- **Logistic regression is not constrained.** Its weights can come out negative, and one did (see the result). A version for real use should constrain the weights to be non-negative, as LightGBM's are monotone.
- **Features inherit the hybrid scorer's limits:** the skill alias table, the English title lists, the embedding model's behaviour on real CVs ([hybrid-scorer.md](hybrid-scorer.md#limits)).
- **macOS:** LightGBM and PyTorch each bring their own OpenMP. LightGBM runs on one thread (training and prediction), which avoids the crash this causes when the embedder has run in the same process.
