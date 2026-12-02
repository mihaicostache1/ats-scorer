# Simulated recruiter decisions (L-25)

**Status:** implemented, simulation version 1.0.0 (2026-12-02). Owner: ML/DevOps lead. Depends on L-5 (the generator), L-20 (the decision-event format) and L-23 (the fairness set).

> **This is simulated data.** No recruiter made these decisions. A script invented them from a made-up policy, about synthetic candidates, for synthetic jobs. Do not report them as evidence of how recruiters, or this product's users, decide, and do not mix them with real decision events.

| Part | Where |
|---|---|
| The simulator (one command) | [ml/synthetic/simulate_decisions.py](../../ml/synthetic/simulate_decisions.py) |
| The candidates and jobs: L-23 fairness set | [ml/synthetic/generate.py](../../ml/synthetic/generate.py), `build_fairness_set()`; [fairness-check.md](fairness-check.md#the-dataset) |
| The event format: L-20 `DecisionEventExport` | [docs/openapi.yaml](../openapi.yaml), `GET /api/v1/analytics/decision-events` in [api_spec.md](../api_spec.md) |
| Tests | [ml/tests/test_simulate_decisions.py](../../ml/tests/test_simulate_decisions.py) |

## Why simulated

The learned-ranker experiment (L-26) needs recruiter decisions to train and evaluate on, and the fairness work needs decisions whose bias is known. We have neither in real form, and should not:

- **There are no real decisions yet.** The decision-event log (L-20) only fills up once recruiters use the product, and a student project's demo org will never produce enough of them.
- **Real decisions are personal data.** They are about real candidates and carry the recruiter's judgment. Collecting them only to build a dataset would need a lawful basis and a retention plan that this project does not have.
- **Real decisions can contain human bias, and we could not tell how much.** That is why the privacy checklist (§6) says recruiter decisions are not ground truth. To test whether a pipeline detects or copies bias, the bias has to be known. Here it is set by a parameter.

So the simulator plays the recruiter, with a policy we wrote and a bias we inject on purpose. It answers questions about the **pipeline** ("does the training code run on L-20 events?", "does a model trained on biased decisions copy the bias, and does the fairness check catch it?"). It does not tell you anything about people.

## Run it

From `ml/`, with the generator's packages (`pip install -e ".[fairness]"`, or `synthetic/requirements.txt`):

```bash
python synthetic/simulate_decisions.py          # under a second
```

It writes to `ml/synthetic/output/decisions/` (git-ignored) and prints each group's shortlist rate in both variants. The same seed and options give byte-identical files.

| Option | Default | Meaning |
|---|---|---|
| `--profiles` | 100 | Qualification profiles. Each becomes 4 candidates, one per synthetic group |
| `--jobs` | 20 | Jobs |
| `--profiles-per-job` | 15 | Profiles that apply to each job, each with all 4 of its variants (60 applications per job) |
| `--seed`, `--year` | 42, 2026 | Random seed, and the year the jobs open (from 5 January, one a week) |
| `--bias-attribute`, `--bias-group` | `gender`, `female` | The group the biased variant disadvantages. Any group of the fairness set |
| `--bias-factor` | 0.7 | The biased group's shortlist probability is multiplied by this (0 to 1) |
| `--out` | `synthetic/output/decisions` | Output folder |

## What you get

```
output/decisions/
  dataset/                 the L-23 fairness set: cvs/, jobs/, manifest.json, groups.csv
  applications.csv         application_id, job_id, job, candidate_id: links events to the dataset
  stages.json              the three stage IDs: Applied, Shortlisted (screening), Rejected
  neutral/config.json      variant, seed, versions, policy, bias (null), counts, file hashes
  neutral/decision_events.json
  biased/config.json       ... bias: attribute, group, factor, expected impact ratio
  biased/decision_events.json
```

**The events** are a JSON array in time order. Each item has exactly the fields of one item of the L-20 export (`DecisionEventExport`): `id`, `application_id`, `job_id`, `from_stage_id`, `to_stage_id`, `reason_code`, `score`, `rank`, `model_version`, `occurred_at`. Code that reads the real export can read these. IDs are UUIDs derived from the seed, like the export's pseudonyms. A test validates every event against the schema in `openapi.yaml`, and checks the stage names and reason codes against the API's `DEFAULT_STAGES` and `REJECTION_REASONS`.

- Every application has one event: Applied → Shortlisted (`reason_code` null) or Applied → Rejected with a catalog reason.
- `score`, `rank` and `model_version` are always `null`. The simulated recruiter does not see a scorer, so there is no snapshot to record (the API also writes `null` when no score is available). This keeps the decisions independent of the hybrid scorer: a learned ranker trained on them cannot just learn to copy it.
- The real export does not link events to candidates, so `applications.csv` does that here, from `application_id` to the candidate's file in `dataset/cvs/` and the job's in `dataset/jobs/`. It is the same for both variants.

**The config** says which variant a file came from (`variant`), and records `simulated: true`, a notice, the seed, `simulation_version`, the source dataset's versions, the policy, the bias and the SHA-256 of the files. If an events file is copied somewhere else, find its variant by matching its hash to `files.decision_events.sha256`.

**Group labels** stay in `dataset/groups.csv`, as in the fairness set. Events, `applications.csv` and the dataset's CVs carry none, which a test checks. The biased config names the group the bias targets, but not which candidates are in it.

## How it works

### Applications

Each job draws `--profiles-per-job` qualification profiles, about two thirds from the job's own role family, as the L-5 rating pairs do. **All 4 variants of a drawn profile apply to that job.** Real applicant pools are not like that, but it makes every job's applicants identical in qualifications across groups. "At equal qualifications" then holds by construction, not only on average.

### The hidden recruiter policy

The policy reads qualifications only, from the CV's ground truth: never the name, summary, birth date, graduation years or group. A test changes those and checks that nothing the policy reads changes.

| Component | Weight | Value |
|---|---|---|
| Required skills | 0.50 | Share of the job's required skills the CV lists |
| Preferred skills | 0.15 | Share of its preferred skills |
| Experience | 0.20 | Years of experience ÷ the job's minimum, capped at 1 |
| Role family | 0.15 | 1 when the CV's role family is the job's, else 0 |

The weighted sum is the qualification (0 to 1). The chance of a shortlist is logistic in it: `1 / (1 + exp(-(qualification − 0.72) / 0.06))`, so a candidate at 0.72 has an even chance, and one at 0.90 about 95%. Each application then gets one random draw, and it is shortlisted when the draw is under that chance. This is the noise: two equally qualified candidates can get different decisions, as with real recruiters.

A rejection records the candidate's weaker requirement as its reason: `required_qualifications` when required-skill coverage is lower than the experience ratio, else `relevant_experience`. A rejected candidate who meets both gets `other`.

"Hidden" means hidden from the learner: a model or analysis should learn from the events, `applications.csv` and the dataset only. The policy is in `config.json` so the run can be reproduced and a trained model can be compared with what it should have learned. Code that trains on these files must not read it.

### The two variants

| Variant | Decision | Expected impact ratio |
|---|---|---|
| `neutral` | Shortlisted when draw < chance | 1.0 for every grouping |
| `biased` | The same, except the chance is multiplied by `--bias-factor` for the target group (default: women, 0.7) | 0.7 for the target group, 1.0 elsewhere |

Both variants use the **same applications, timestamps and draws**. They differ only where the bias applies: the biased variant's shortlist is the neutral one minus some of the target group's shortlists, and nothing else changes. Comparing the two isolates the bias.

The multiplier makes the injected effect exact. Every group has the same qualifications, so the target group's *expected* shortlist rate is exactly 0.7 times the others'. That is an impact ratio of 0.7, under the four-fifths yardstick the fairness check uses. The realized ratio differs from 0.7 by the noise of the draws, so check against the expected value. Tests do this.

The biased recruiter's rejections give the same kind of reason as any other rejection: the candidate's weaker requirement, or `other`. In the data, the bias does not look like bias. It shows up only when shortlist rates are compared across groups, which is what this dataset is for.

## Result (seed 42, defaults)

100 profiles × 4 groups, 20 jobs, 15 profiles per job: 1,200 applications per variant, from 6 January to 15 June 2026.

| | neutral | biased |
|---|---|---|
| Shortlisted | 285 (23.8%) | 237 (19.8%) |
| Rejected: required qualifications / relevant experience / other | 808 / 105 / 2 | 848 / 106 / 9 |
| Women shortlisted | 140 of 600 (23.3%) | 92 of 600 (15.3%) |
| Men shortlisted | 145 of 600 (24.2%) | 145 of 600 (24.2%) |
| Gender impact ratio, realized (expected) | 0.97 (1.00) | **0.63 (0.70)** |
| Age-band impact ratio, realized (expected) | 0.94 (1.00) | 0.90 (1.00) |

The bias turned 48 women's shortlists into rejections. 40 of them say `required_qualifications` and 7 say `other`. With about 140 shortlists per group, the realized ratios move by several points with the seed. The neutral variant's 0.94 for age bands is noise, not bias.

## What to use it for, and what not

Use it to:

- build and test code that reads L-20 events (training, evaluation, a dashboard) before real events exist;
- train the L-26 learned ranker on `neutral` and check that it recovers the policy, using the dataset as features;
- train it on `biased` and check whether it copies the bias, with the fairness check ([fairness-check.md](fairness-check.md#learned-ranker-l-26)), and whether any mitigation removes it;
- check that an analysis of decision events finds the injected gap in `biased` and none in `neutral`.

Do not use it to:

- claim anything about real recruiters, candidates or groups. The policy, the groups and the bias are ours;
- measure ranking quality. A ranker that matches this policy has learned four weighted features, not what a good hire looks like. The hand-rated pairs ([evaluation.md](evaluation.md)) remain the quality benchmark;
- load the events into a real organization's database or decision log.

## Limits

- **One decision per application.** Only Applied → Shortlisted or Rejected. No interviews, offers, withdrawals or second thoughts.
- **Matched applicant pools.** Four near-identical candidates apply to every job they apply to. This is what makes the bias exact, but a model can learn to compare them. When training, split train and test **by job**, or by profile (from `groups.csv`, used only for the split), so variants of one profile are not on both sides.
- **A simple policy.** Four features, fixed weights, one noise level, and the same recruiter for every job. Real recruiters differ, change their minds and look at things this policy ignores.
- **One kind of bias.** A fixed multiplier on one group's chance. Real bias can depend on the job, interact with qualifications, or come from proxies (a school, a gap, a hobby). Use `--bias-attribute` and `--bias-group` for the other groups of the fairness set. Other kinds need code changes and a new `SIMULATION_VERSION`.
- **Synthetic groups.** The same limits as the fairness set ([fairness-check.md](fairness-check.md#what-it-cannot-show)): two genders, two age bands, English only.

## Changing it

Bump `SIMULATION_VERSION` when the policy, the bias mechanism, the application sampling or the file format changes, so models trained or checked on different simulations are not compared. The fairness set has its own `FAIRNESS_VERSION`, which the config records.
