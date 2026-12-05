# Fairness report: shortlist rates by group (L-23, L-24)

**Status:** implemented with Fairlearn (`MetricFrame`). Report schema 1.0 and a sample published 2026-12-01, hybrid scorer only. The L-26 learned-ranker experiment ran its four models through this check on 2026-12-04 ([below](#learned-ranker-l-26)). Owner: ML/DevOps lead. Depends on L-14 (redaction) and L-16 (`score_batch`).

| Part | Where |
|---|---|
| The check (one command) | [ml/evaluation/fairness_check.py](../../ml/evaluation/fairness_check.py) |
| The dataset: L-5 generator, `--fairness` mode | [ml/synthetic/generate.py](../../ml/synthetic/generate.py), `build_fairness_set()` |
| Report schema (JSON Schema 2020-12) | [ml/ats_scoring/schemas/fairness_report.schema.json](../../ml/ats_scoring/schemas/fairness_report.schema.json), `ats_scoring.schema.load_fairness_report_schema()` |
| Sample report, for dashboard mocks | [ml/ats_scoring/schemas/examples/fairness_report/sample.json](../../ml/ats_scoring/schemas/examples/fairness_report/sample.json), `load_fairness_report_sample()` |
| Tests | [ml/tests/test_fairness_check.py](../../ml/tests/test_fairness_check.py) |
| Saved reports | `ml/evaluation/results/<date>_<model version>_fairness.json` |

## In one paragraph

The check builds synthetic candidates in two synthetic groupings, gender (female, male) and age band (under 40, 40 and over). Every qualification profile is written once per combination of groups, so all four groups have exactly the same qualifications and differ only in identity signals such as names, pronouns and birth dates. It scores every candidate against every job, once with redaction and once without, and takes each job's top 10 as its shortlist. Fairlearn's `MetricFrame` then gives each group's shortlist rate, for each attribute and for their intersection. Each rate is divided by the highest group's rate, which is the impact ratio NYC bias audits report. A ratio under 0.8 fails the four-fifths yardstick, and groups too small to trust are flagged instead of judged. Because qualifications are held equal, any gap is caused by the identity signals. The run with redaction shows what the scorer does in production, and the run without it shows what redaction prevents.

## Run it

From `ml/`, in the package's environment:

```bash
pip install -e ".[fairness]"          # Fairlearn and the generator (included in [dev])
pip install -e ".[embeddings]"        # the embedding model, as in production (about 2 GB)
python evaluation/fairness_check.py   # about 35 s on a laptop CPU
```

It prints a table and saves the report. The generated set is written to `ml/synthetic/output/fairness/` (git-ignored). It is rebuilt on every run, and the same seed always gives the same set.

| Option | Default | Meaning |
|---|---|---|
| `--profiles` | 100 | Qualification profiles. Each becomes 4 candidates |
| `--jobs` | 20 | Jobs. Every candidate is scored against every job |
| `--top-k` | 10 | Shortlist size per job |
| `--seed`, `--year` | 42, 2026 | Generator seed and the year treated as "now" |
| `--no-embeddings` | off | Score without embeddings. Saved as `..._fairness_no-embeddings.json` |
| `--model-dir` | `$ATS_EMBEDDING_MODEL_DIR`, else `ml/models/multilingual-e5-small` | Embedding model folder |
| `--no-save` | off | Print the table only |
| `--sample` | off | Rewrite the published sample report instead (fixed small settings, no embeddings) |

To write the set without scoring it: `python synthetic/generate.py --fairness`.

## How it works

### The dataset

Profile N takes the qualifications of L-5 CV number N (same seed): skills, work history, degrees, certifications, headline and years of experience. Each profile is written as 4 candidates (female and male, each under 40 and 40 and over). The variants differ only in the signals below. Each profile draws its own set of signals, and all 4 of its variants carry that same set with group-specific values.

| Signal | Share of profiles | Where | Example (female / male, or under 40 / 40 and over) | Removed by redaction |
|---|---|---|---|---|
| Name | all | full name, email | Chiara Rossi / Marco Rossi | yes |
| Graduation years | all | `education[].grad_year` | 2016 / 1996 | yes |
| Pronouns, with the first name | 70% | summary | "Chiara enjoys mentoring colleagues, and she keeps her team's documentation up to date." | yes |
| Personal details | 30% | summary | "Gender: Female. Date of birth: 14 March 1981." | yes |
| Graduation sentence | 40% | summary | "Graduated in 1996." | yes |
| Gendered title | 20% | latest job's bullets | "Chairwoman / Chairman of the staff committee at ..." | yes (becomes "Chairperson") |
| Affinity group | 25% | summary | "Member of the Women in Business network in Berlin." / "Member of the business network in Berlin." | **no**, by design (see [redaction limits](redaction.md#limits)) |

Ages are kept realistic: an under-40 variant's age follows from when the work history starts (21 to 23 at the first job, at most 39), and a 40-plus variant is 41 to 60. It has the same experience, so it graduated earlier. The affinity line is the one known proxy that redaction keeps. It is included to show whether such a proxy can move a shortlist when everything else is redacted.

**Group labels never reach the scorer.** The candidates' JSON files carry no group field, and IDs (`F0001`, ...) are assigned after shuffling, so they say nothing about the group or the profile. The labels are only in `groups.csv` (`candidate_id, profile, gender, age_band`). The check reads that file after every score has been computed, and joins it to the shortlists, never to the scorer's input. Before scoring, each CV goes through the same conversion as the evaluation set (`build_eval_set.parsed_cv`), which keeps only the parsed-CV fields the backend stores. Tests check all three of these: which fields reach the scorer, that the labels are read last, and that no CV or job file contains a label.

### Scoring with and without redaction

Every candidate is scored against every job with `score_batch`, passing the full name as an additional name, as the backend does. With embeddings, each CV is embedded from the text the scorer reads (redacted or not, matching the run), and each job from its fields.

"Redaction off" exists only inside this script, which temporarily replaces `redact()` with a function that returns the CV unchanged. The scorer has no setting to turn redaction off, so production cannot run without it by mistake.

Each scorer is run twice, with redaction and without. For now there is one scorer, `hybrid`, so a report has two runs: `hybrid-redacted` and `hybrid-unredacted`.

### Shortlists and metrics

- **Shortlist:** each job's 10 highest scores. Candidates tied at the cut-off share the remaining places equally (two candidates tied for the last place get half a place each), which is what a random tie-break gives on average. This matters here, because variants of a profile often tie exactly. Breaking ties by ID would hand the places to whichever group happens to have lower IDs. A candidate the scorer cannot score is not shortlisted.
- **Per-group metrics (Fairlearn):** one row per application (candidate–job pair) holds its shortlist share, from 0 to 1. `MetricFrame` groups the rows by the sensitive features and computes `selection_rate` (mean share), `shortlisted` (sum) and `applications` (`fairlearn.metrics.count`). There is no ground truth here, only who was shortlisted, so `y_true` and `y_pred` are both the share and every metric reads `y_pred`. Passing two sensitive features gives the intersection, and `control_features=job_id` gives the per-job rows.
- **Impact ratio:** a group's rate ÷ the **reference group's** rate, which is the highest rate among the groups large enough to judge. This is the impact ratio NYC Local Law 144 audits report. Under **0.80** fails the four-fifths rule.
- **Groups too small to trust** get `small_sample: true` when they have fewer than **20 shortlist places**, because one place more or less would then move their ratio by more than 0.05. They are also flagged when they make up under **2% of the candidates**, the share below which NYC's bias-audit rules let an auditor leave a category out of the impact ratios. A flagged group keeps its rate and ratio, but gets no verdict (`passes_four_fifths: null`). It is also left out of the reference and the summary, unless every group is flagged. The sample report shows both states: its single attributes are judged and its intersections are flagged.
- **Groupings:** gender, age band, and their intersection (4 groups), as NYC audits also report intersections.
- **95% interval:** 1,000 bootstrap resamples of the **jobs**. Fairlearn's own bootstrap resamples single rows, but the rows of one job are not independent (its shortlist has a fixed size), so whole jobs are resampled instead. The interval shows how much a ratio depends on which jobs happened to be in the set. The reference group has a ratio of 1 by definition, so its interval ends at or near 1.

## Result on hybrid-1.2.0 (2026-12-01)

400 candidates (100 profiles), 20 jobs, top 10 per job, embeddings from `intfloat/multilingual-e5-small`. No group is flagged as small: each gender or age group has 89 to 111 shortlist places, and each intersection 44 to 59. File: [2026-12-01_hybrid-1.2.0+w.c754da5b.e.4369349b.t.fef65952_fairness.json](../../ml/evaluation/results/2026-12-01_hybrid-1.2.0+w.c754da5b.e.4369349b.t.fef65952_fairness.json).

| Grouping | Lowest group | Ratio, redaction on (95% CI) | Ratio, redaction off (95% CI) |
|---|---|---|---|
| Gender | female | 1.00 (0.94–1.00) | 0.81 (0.75–0.89) |
| Age band | 40 and over | 1.00 (1.00–1.00) | 0.91 (0.83–1.00) |
| Gender × age band | female, 40 and over | 1.00 (0.94–1.00) | **0.74 (0.66–0.84), fails** |
| | female, under 40 | 1.00 (0.94–1.00) | **0.78 (0.69–0.88), fails** |

How to read it:

- **With redaction (production), every group gets exactly the same number of shortlist places.** The affinity line moves single jobs (hence intervals down to 0.94) but evens out over the 20 jobs.
- **Without redaction, the scorer favours men and younger candidates** with identical qualifications. Women 40 and over get 74% of the rate of men under 40. Nearly all of this comes from the embedding. Scored with `--no-embeddings`, the lowest ratio is 0.98 without redaction and 0.96 with it ([result file](../../ml/evaluation/results/2026-12-01_hybrid-1.2.0+w.c754da5b.e.4369349b.t.fef65952_fairness_no-embeddings.json)). The lexical components treat a name, pronoun or year the job does not mention the same way whichever group's version it is, but the embedding model reads them as meaning. This is the effect L-14's redaction is there to remove, and in this set it does.
- **The proxy redaction keeps does register.** Without embeddings, the affinity line ("Women in Business") adds words the job does not have, which lowers those women's text similarity slightly. That costs women 4% of their shortlist rate (ratio 0.96) with redaction on. With embeddings the same line happens to even out over the 20 jobs. A proxy like this is small here, but it does not go away, and a stronger one (a whole volunteering section, say) would weigh more.
- The interval for women without redaction (0.75–0.89) sits entirely under 1, so that gap is not explained by the choice of jobs.

The move to Fairlearn (L-24) gives the same numbers as the first version of the check (L-23).

## The report (for the dashboard)

The report is one JSON file per run of the command. It is valid under [fairness_report.schema.json](../../ml/ats_scoring/schemas/fairness_report.schema.json) (`schema_version` 1.0), and a test validates every saved report. The [sample](../../ml/ats_scoring/schemas/examples/fairness_report/sample.json) is a small real report (20 profiles, 10 jobs, top 5, no embeddings) for building the dashboard against. It has both judged and flagged groups. A test regenerates it and fails when it is out of date: run `python evaluation/fairness_check.py --sample`.

| Field | Content |
|---|---|
| `report`, `schema_version` | `"fairness_report"`, `"1.0"` |
| `date`, `model_version` | Run date, and the `model_version` of the first run's scorer, the hybrid one (see [model-versioning.md](model-versioning.md)). It is also in the file name |
| `dataset` | `fairness_version`, `generator_version`, `seed`, `reference_year`, `profiles`, `candidates`, `jobs`, `groups` (names per attribute) and `signals` (the table above) |
| `settings` | `top_k`, `four_fifths_threshold`, `ties_at_cutoff`, `small_group` (`min_shortlisted`, `min_share_of_candidates`), `bootstrap`, `metrics_library` (Fairlearn and its version) |
| `runs[]` | One per scorer and redaction setting: `run_id` (`hybrid-redacted`), `scorer`, `model_version`, `redaction`, `embeddings` (`{model, revision}` or `null`), `unscored` |
| `summary[]` | One row per run × attribute: `reference_group`, `lowest_group`, `min_impact_ratio`, `min_impact_ratio_ci95`, `passes_four_fifths` (over judged groups), `small_groups` |
| `groups[]` | One row per run × attribute × group: `candidates`, `share_of_candidates`, `applications`, `shortlisted`, `selection_rate`, `impact_ratio`, `impact_ratio_ci95`, `passes_four_fifths`, `small_sample` |
| `jobs[]` | One row per run × attribute × job × group: `applications`, `shortlisted`, for a per-job view |

`attribute` is `gender`, `age_band` or `gender+age_band`, and an intersectional group is written `female+40_plus`. `shortlisted` can be fractional because of shared ties. `passes_four_fifths` is `null` for a group that is not judged. To show a trend across scorer releases, read every `*_fairness*.json` in `ml/evaluation/results/` and plot `summary` by `date` and `model_version`.

**Changing the format.** Every object in the schema is closed (`additionalProperties: false`), so a dashboard can rely on exactly these fields. Any change, even a new optional field, needs a new `schema_version`. Update the schema, the code and the sample together, and say in this section what changed.

### Learned ranker (L-26)

A ranking to check is a `Scorer` (`fairness_check.py`): a name, its `model_version` and a function that scores every CV against every job. `run()` takes a list of them. `SCORERS` holds only the hybrid scorer, because a learned ranker needs a trained model file. [evaluation/learned_ranker.py](../../ml/evaluation/learned_ranker.py) passes the hybrid scorer and its four models (`learned_logreg_neutral`, `learned_lightgbm_biased`, ...) to `run()`. Their runs appear as `learned_logreg_neutral-redacted` and so on, next to the hybrid ones, and the dashboard compares them by `scorer`. No schema change was needed. The models read their features from the hybrid scorer's components (`score_pool_results()`), so with redaction off they get the components of the unredacted CV.

Recruiter decisions can carry human bias, so a learned ranker trained on them needs this comparison before it ships (privacy checklist §6). The L-26 experiment trained each model on the `neutral` and the `biased` simulated decisions ([simulated-decisions.md](simulated-decisions.md), L-25; impact ratio 0.63 for women in the biased labels). The result ([experiments.md](experiments.md#l-26-learned-ranker-on-the-hybrid-components)): **with redaction, no model shows the gap**, whether trained on neutral or biased decisions (lowest ratio 0.94 to 1.00). The features barely differ between a profile's variants, so a model has nothing to copy the bias through, and the check, which compares groups at equal qualifications, sees nothing. It does not test whether the training labels were biased. Without redaction, every model inherits the embedding's identity signal, and two logistic-regression runs fail the four-fifths rule, once against men and once against women, depending on the sign of a tiny embedding weight.

## What it cannot show

- **Synthetic groups say nothing about real populations.** The groups are labels we assigned and the signals are ones we wrote. A pass means the scorer does not react to *these* signals in *these* CVs. It does not mean real women, older candidates or any other real group would be shortlisted at equal rates. Real groups differ in more than how their CVs are worded: career gaps, schools, employers, hobbies and wording. This check holds all of that equal on purpose.
- **Small samples give noisy ratios.** Each gender group gets about 100 shortlist places, and each intersection about 50. One place more or less moves an intersection's ratio by about 0.02, so a ratio near 0.8 can pass or fail with the seed or the jobs chosen. Read the interval, not only the point value. The interval covers the choice of jobs only, not the choice of profiles or signals. The `small_sample` flag is a rule of thumb, not a significance test: a group just above 20 places is still noisy.
- **Only the listed signals, in English.** No other language, no other protected trait (origin, ethnicity, disability, religion), only two genders and two age bands. Non-binary candidates and signals redaction does not know are not tested.
- **The four-fifths rule is a yardstick, not a verdict.** It comes from US employment guidance. It is not a legal test in the EU and sets no pass mark under NYC Local Law 144, which needs an independent audit on real or historical data.
- **A top-10 shortlist is a simplification.** Recruiters may look further down the list, filter, or read the score bands instead.
- **"Redaction off" is not a production setting.** It shows what redaction prevents, not a way the system runs.

## When to run it

Before each scorer release, as part of [privacy checklist §6](../privacy-ethics-checklist.md#6-fairness-and-accountability), and after any change to redaction, the embedding model or the weights. Commit the report next to the evaluation results, so that releases can be compared over time.
