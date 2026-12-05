"""The model card's JSON summary (L-27), for the frontend (F-24).

    python evaluation/model_card.py            # rewrite ats_scoring/model_card.json
    python evaluation/model_card.py --check    # exit 1 if it is out of date

Builds a short summary of docs/ml/model-card.md: what the hybrid scorer is for and not for,
what it reads, its components and bands, the evaluation data, the metrics, the fairness
results, the learned-ranker experiment, how people stay in control, its versions and a change
log. Every number is read from a committed result file or from weights.yaml, never typed
here, and sits in an object whose `source` names the experiment, the file and the write-up.
The text is fixed below and must match docs/ml/model-card.md.

The summary is valid under ats_scoring/schemas/model_card.schema.json, and a test fails when
it is out of date: after a new result file, a weights.yaml change or a new model_version,
update the sources below and the card, then run this command.
"""

import argparse
import csv
import json
import sys
from collections.abc import Mapping
from pathlib import Path
from typing import Any

from ats_scoring.config import COMPONENTS, DEFAULT_CONFIG
from ats_scoring.versioning import get_model_version

HERE = Path(__file__).resolve().parent
ML_DIR = HERE.parent
REPO = ML_DIR.parent
RESULTS = HERE / "results"
CARD_PATH = ML_DIR / "ats_scoring" / "model_card.json"

CARD = "model_card"
SCHEMA_VERSION = "1.0"
DOCUMENT = "docs/ml/model-card.md"
NOTICE = (
    "Engineering documentation, not a compliance certificate. It describes how the scorer "
    "was built and what it was tested on, mostly synthetic data. It is not a bias audit, a "
    "conformity assessment or legal advice."
)
DIGITS = 3

Record = dict[str, Any]

# --------------------------------------------------------------------------- sources

# Where the numbers come from, keyed by the ID each number's `source` gives: the experiment,
# its date, the committed file the number is read from, and its write-up. Paths are relative
# to the repository root. An ID is the experiment's, or the experiment's plus a part.
SOURCES: dict[str, Record] = {
    "L-7": {
        "experiment": "L-7",
        "title": "TF-IDF and skills baseline",
        "date": "2026-10-15",
        "file": "ml/evaluation/results/2026-10-15_tfidf-skills-0.1.0.json",
        "write_up": "docs/ml/evaluation.md#results-so-far",
    },
    "L-13": {
        "experiment": "L-13",
        "title": "Hybrid scorer v1",
        "date": "2026-11-07",
        "file": "ml/evaluation/results/2026-11-07_hybrid-1.0.0.json",
        "write_up": "docs/ml/hybrid-scorer.md#evaluation-l-9-set-30-pairs-3-jobs-1-rater",
    },
    "L-13/weights": {
        "experiment": "L-13",
        "title": "Hybrid scorer weights, kept by L-15",
        "date": "2026-11-07",
        "file": "ml/ats_scoring/weights.yaml",
        "write_up": "docs/ml/hybrid-scorer.md#weights",
    },
    "L-15": {
        "experiment": "L-15",
        "title": "Tuning the hybrid scorer's weights",
        "date": "2026-11-17",
        "file": "ml/evaluation/results/2026-11-17_weight-tuning.json",
        "write_up": "docs/ml/experiments.md#l-15-tuning-the-hybrid-scorers-weights",
    },
    "L-18": {
        "experiment": "L-18",
        "title": "Band thresholds",
        "date": "2026-11-21",
        "file": "ml/evaluation/results/2026-11-21_band-thresholds.json",
        "write_up": "docs/ml/experiments.md#l-18-band-thresholds",
    },
    "L-24": {
        "experiment": "L-24",
        "title": "Fairness report: shortlist rates by group",
        "date": "2026-12-01",
        "file": "ml/evaluation/results/"
        "2026-12-01_hybrid-1.2.0+w.c754da5b.e.4369349b.t.fef65952_fairness.json",
        "write_up": "docs/ml/fairness-check.md#result-on-hybrid-120-2026-12-01",
    },
    "L-26": {
        "experiment": "L-26",
        "title": "Learned ranker on the hybrid components",
        "date": "2026-12-04",
        "file": "ml/evaluation/results/2026-12-04_learned-ranker.json",
        "write_up": "docs/ml/experiments.md#l-26-learned-ranker-on-the-hybrid-components",
    },
    "L-15/pairs": {
        "experiment": "L-15",
        "title": "Rated pairs (L-9, extended in L-15)",
        "date": "2026-11-17",
        "file": "ml/evaluation/pairs.csv",
        "write_up": "docs/ml/evaluation.md#the-evaluation-set",
    },
}

# --------------------------------------------------------------------------- fixed text

MODEL_NAME = "Hybrid scorer"
MODEL_OUTPUT = (
    "A 0-100 ranking score for one candidate against one job, with a band (strong, moderate, "
    "weak) and a template-based explanation. Not a probability."
)
INTENDED_USE = [
    "Order one job's applicants so a recruiter knows whose CV to read first (US-08).",
    "Explain each score by skills, experience, title and overall similarity, so a recruiter "
    "can check it against the CV (US-09).",
    "Run in this project's demo and staging, on synthetic or consented data.",
]
OUT_OF_SCOPE_USE = [
    "Rejecting, hiding or contacting a candidate without a person deciding.",
    "Reading a score or band as a chance of being hired or of passing screening.",
    "Comparing scores across jobs, or across model versions.",
    "Screening real candidates before the open privacy-checklist items are done: candidate "
    "notice, DPIA-style risk assessment, and a bias audit on real or consented data.",
    "Evaluating employees (performance, promotion, dismissal), or inferring personality, "
    "emotion or protected traits.",
    "CVs or jobs in languages other than English: redaction and the title rules are English-first.",
    "Showing it as evidence of legal compliance, for example as a NYC Local Law 144 bias "
    "audit, which needs an independent audit on real data.",
]
INPUTS_READ = [
    "Parsed CV: headline, summary, skill list, position titles and bullets, degrees, "
    "certifications, total years of experience.",
    "Job: title, description, required and nice-to-have skills, minimum years of experience.",
    "Precomputed embeddings of the redacted CV and of the job (multilingual-e5-small).",
]
INPUTS_REMOVED = [
    "Name, contact details, street address and links.",
    "Photo references, date of birth, age and personal labels (gender, nationality, "
    "marital status, religion).",
    "Graduation years and all other dates (years of experience are computed first).",
    "Gendered titles and pronouns, made neutral.",
]
INPUTS_KEPT_PROXIES = [
    "School and employer names, languages, volunteering and hobbies, which can correlate "
    "with protected traits.",
    "Affinity-group lines such as 'Women in Business network', kept on purpose and measured "
    "by the fairness check.",
    "Total years of experience, which tracks age. Only a minimum is checked; more years never "
    "lower a score.",
    "City or region and country.",
]
COMPONENT_LABELS = {
    "skill_overlap": "Skill overlap",
    "embedding_similarity": "Semantic similarity",
    "experience_fit": "Experience fit",
    "title_similarity": "Title similarity",
    "text_similarity": "Text similarity (TF-IDF)",
}
BAND_LABELS = {"strong": "Strong match", "moderate": "Moderate match", "weak": "Weak match"}
LIMITS = [
    "Evaluated on synthetic CVs and jobs only, which are cleaner and more uniform than real "
    "ones. Parsing errors are not part of the test.",
    "60 rated pairs on 6 jobs, rated by one person who also built the scorer. Differences of "
    "a few hundredths are within noise.",
    "The same score means different things in different jobs: a fixed band cut does not fit "
    "every job.",
    "Skills match as text after a small alias table: synonyms outside it do not match.",
    "Redaction is rule-based and English-first. It reduces proxy bias but does not remove it.",
    "The fairness check covers two synthetic groupings (gender, age band) with signals we "
    "wrote. It says nothing about other traits or real populations.",
    "The embedding range was measured on synthetic CVs. Check it on real CVs before reading "
    "the semantic score as an absolute number.",
]
HUMAN_OVERSIGHT = [
    {
        "design": "Every score carries its explanation and a fixed advisory note: it ranks "
        "candidates for this job, can be wrong and rejects no one.",
        "where": "L-17 explanation; score detail (F-15)",
    },
    {
        "design": "Nothing is hidden or rejected automatically. The ranked list shows every "
        "applicant by default; filters such as a minimum score are chosen by the user.",
        "where": "US-08; GET /jobs/{id}/ranked-candidates (B-19)",
    },
    {
        "design": "A CV that cannot be scored goes to a 'Needs manual review' group, never to "
        "the bottom of the ranking with a zero.",
        "where": "score_batch() returns None; needs_manual_review group",
    },
    {
        "design": "Only a person moves an application between stages. A rejection needs a "
        "reason from a fixed list, and the score and model version shown at that moment are "
        "stored with the decision.",
        "where": "US-10; POST /applications/{id}/stage; L-20 decision events",
    },
    {
        "design": "A candidate's request for human-only assessment can be recorded and "
        "filtered on. It does not stop scoring: the recruiter must honour it.",
        "where": "PATCH /applications/{id}/human-only-assessment",
    },
    {
        "design": "Scores from different model versions are never sorted together; an older "
        "score shows as 'rescoring' until the new one is stored.",
        "where": "L-21 versioning policy; B-18, B-22",
    },
    {
        "design": "Admins can see the fairness report for each scorer release, and every "
        "decision is in the audit log.",
        "where": "Fairness dashboard (F-23, B-25); audit log (B-26, F-22)",
    },
]
DECISION_LEARNED = (
    "Keep the hybrid scorer. No learned model beat it on the human ratings, and they were "
    "trained on simulated decisions. The models are not used by the backend, and L-29 "
    "decided not to ship them."
)
VERSIONS = [
    {
        "version": "tfidf-skills-0.1.0",
        "date": "2026-10-13",
        "tickets": ["L-7"],
        "status": "baseline",
        "change": "Baseline: 0.6 skill overlap plus 0.4 TF-IDF similarity. Kept for comparison.",
    },
    {
        "version": "hybrid-1.0.0",
        "date": "2026-11-10",
        "tickets": ["L-13"],
        "status": "superseded",
        "change": "Five components with fixed weights: skills, semantic similarity, "
        "experience, title, TF-IDF.",
    },
    {
        "version": "hybrid-1.1.0",
        "date": "2026-11-16",
        "tickets": ["L-14", "L-15"],
        "status": "superseded",
        "change": "Redaction before scoring and embedding. L-15 searched the weights and kept "
        "them.",
    },
    {
        "version": "hybrid-1.2.0",
        "date": "2026-11-26",
        "tickets": ["L-16", "L-17", "L-18", "L-21"],
        "status": "current",
        "change": "Batch scoring, the explanation payload and bands (strong from 70, moderate "
        "from 50). model_version gains hashes of the settings, embedding model and "
        "vocabularies. Same totals as 1.1.0.",
    },
    {
        "version": "learned-ranker-0.1.0",
        "date": "2026-12-04",
        "tickets": ["L-26", "L-29"],
        "status": "experiment",
        "change": "Logistic regression and LightGBM on four hybrid components, trained on "
        "simulated decisions. Not adopted: fails the L-29 quality criterion.",
    },
]
CHANGE_LOG = [
    {
        "date": "2026-12-04",
        "change": "L-29: the learned ranker's ship decision (not shipped) added to its version.",
    },
    {"date": "2026-12-04", "change": "First model card (L-27), for hybrid-1.2.0."},
]

# --------------------------------------------------------------------------- reading


def _read(source: str) -> Any:
    path = REPO / SOURCES[source]["file"]
    if not path.is_file():
        raise SystemExit(f"Missing {path}: the model card cites it")
    return json.loads(path.read_text(encoding="utf-8"))


def _r(value: float | None) -> float | None:
    """Rounded, and -0.0 written as 0.0."""
    return None if value is None else round(float(value), DIGITS) + 0.0


def _interval(values: Any) -> list[float] | None:
    return None if values is None else [_r(values[0]), _r(values[1])]


def _source(key: str) -> str:
    if key not in SOURCES:
        raise KeyError(f"No source {key!r}")
    return key


def _metric(
    metric_id: str,
    label: str,
    value: float,
    *,
    dataset: str,
    model_version: str | None,
    source: str,
    interval: Any = None,
) -> Record:
    return {
        "id": metric_id,
        "label": label,
        "value": _r(value),
        "interval95": _interval(interval),
        "dataset": dataset,
        "model_version": model_version,
        "source": _source(source),
    }


# --------------------------------------------------------------------------- sections


def components() -> Record:
    return {
        "source": _source("L-13/weights"),
        "items": [
            {"name": name, "label": COMPONENT_LABELS[name], "weight": DEFAULT_CONFIG.weights[name]}
            for name in COMPONENTS
        ],
    }


def bands() -> Record:
    picked = _read("L-18")["picked"]
    return {
        "source": _source("L-18"),
        "items": [
            {"band": "strong", "label": BAND_LABELS["strong"], "from": picked["strong"]},
            {"band": "moderate", "label": BAND_LABELS["moderate"], "from": picked["moderate"]},
            {"band": "weak", "label": BAND_LABELS["weak"], "from": 0.0},
        ],
    }


def evaluation_data() -> list[Record]:
    with (REPO / SOURCES["L-15/pairs"]["file"]).open(encoding="utf-8", newline="") as handle:
        pairs = list(csv.DictReader(handle))
    raters = len(_read("L-15")["raters"])
    fairness = _read("L-24")["dataset"]
    decisions = _read("L-26")["decisions"]
    return [
        {
            "id": "rated_pairs",
            "description": "Candidate/job pairs rated 0-3 by a person, from the synthetic "
            "dataset: the quality benchmark.",
            "synthetic": True,
            "counts": {
                "pairs": len(pairs),
                "jobs": len({row["job_id"] for row in pairs}),
                "cvs": len({row["candidate_id"] for row in pairs}),
                "raters": raters,
            },
            "source": _source("L-15/pairs"),
        },
        {
            "id": "fairness_set",
            "description": "Synthetic candidates, each qualification profile written once per "
            "group (gender x age band), differing only in identity signals.",
            "synthetic": True,
            "counts": {
                "candidates": fairness["candidates"],
                "profiles": fairness["profiles"],
                "jobs": fairness["jobs"],
            },
            "source": _source("L-24"),
        },
        {
            "id": "simulated_decisions",
            "description": "Shortlist or reject decisions made by a script from a made-up "
            "policy, in a neutral and a biased variant. Used only for the learned ranker.",
            "synthetic": True,
            "counts": {
                "applications": decisions["neutral"]["applications"],
                "jobs": decisions["source"]["jobs"],
            },
            "source": _source("L-26"),
        },
    ]


def metrics() -> list[Record]:
    current = _read("L-26")
    hybrid = current["rated_pairs"]["hybrid"]
    current_version = current["hybrid_model_version"]
    tuning = _read("L-15")
    held_out = tuning["results"]["hybrid (weights.yaml)"]["held_out"]
    held_jobs = ", ".join(tuning["held_out_jobs"])
    l13, l7, l18 = _read("L-13"), _read("L-7"), _read("L-18")
    strong = l18["results"]["all"]["bands"]["strong"]
    return [
        _metric(
            "ndcg_at_10",
            "NDCG@10, mean per job",
            hybrid["ndcg_at_10_mean_per_job"],
            dataset="rated_pairs",
            model_version=current_version,
            source="L-26",
        ),
        _metric(
            "ndcg_at_10_random_order",
            "NDCG@10 of a random order (the level to beat)",
            current["rated_pairs"]["random_order"]["ndcg_at_10_mean_per_job"],
            dataset="rated_pairs",
            model_version=None,
            source="L-26",
        ),
        _metric(
            "spearman_per_job",
            "Spearman correlation with the ratings, mean per job",
            hybrid["spearman_mean_per_job"],
            dataset="rated_pairs",
            model_version=current_version,
            source="L-26",
        ),
        _metric(
            "spearman_all_pairs",
            "Spearman correlation with the ratings, all pairs",
            hybrid["spearman_all_pairs"],
            dataset="rated_pairs",
            model_version=current_version,
            source="L-26",
        ),
        _metric(
            "spearman_per_job_held_out",
            f"Spearman per job on the jobs L-15 did not tune on ({held_jobs})",
            held_out["spearman_mean_per_job"],
            dataset="rated_pairs",
            model_version=tuning["model_version"],
            source="L-15",
        ),
        _metric(
            "spearman_per_job_l9",
            "Spearman per job on the first 30 pairs (L-9)",
            l13["metrics"]["spearman_mean_per_job"],
            dataset="rated_pairs",
            model_version=l13["model_version"],
            source="L-13",
        ),
        _metric(
            "baseline_spearman_per_job_l9",
            "The same for the L-7 baseline",
            l7["metrics"]["spearman_mean_per_job"],
            dataset="rated_pairs",
            model_version=l7["model_version"],
            source="L-7",
        ),
        _metric(
            "band_kappa_check",
            "Band agreement with the ratings, weighted kappa, on jobs the bands were not picked on",
            l18["results"]["check"]["kappa"],
            dataset="rated_pairs",
            model_version=l18["model_version"],
            source="L-18",
            interval=l18["check_kappa_bootstrap_95"][1:],
        ),
        _metric(
            "strong_band_precision",
            "Share of strong matches rated 3 (would shortlist)",
            strong["precision"],
            dataset="rated_pairs",
            model_version=l18["model_version"],
            source="L-18",
        ),
        _metric(
            "strong_band_recall",
            "Share of pairs rated 3 that are strong matches",
            strong["recall"],
            dataset="rated_pairs",
            model_version=l18["model_version"],
            source="L-18",
        ),
    ]


def fairness() -> Record:
    report = _read("L-24")
    runs = {run["run_id"]: run for run in report["runs"]}
    return {
        "description": "Shortlist rate of each synthetic group (top 10 per job) divided by "
        "the highest group's rate. Under the four-fifths yardstick, a ratio under 0.8 fails. "
        "Redaction off exists only in the check, to show what redaction prevents.",
        "model_version": report["model_version"],
        "top_k": report["settings"]["top_k"],
        "four_fifths_threshold": report["settings"]["four_fifths_threshold"],
        "source": _source("L-24"),
        "results": [
            {
                "grouping": row["attribute"],
                "redaction": runs[row["run_id"]]["redaction"],
                "lowest_group": row["lowest_group"],
                "reference_group": row["reference_group"],
                "impact_ratio": _r(row["min_impact_ratio"]),
                "interval95": _interval(row["min_impact_ratio_ci95"]),
                "passes_four_fifths": row["passes_four_fifths"],
            }
            for row in report["summary"]
        ],
    }


def learned_ranker() -> Record:
    results = _read("L-26")
    rated = results["rated_pairs"]
    return {
        "status": "experiment_not_used",
        "decision": DECISION_LEARNED,
        "source": _source("L-26"),
        "models": [
            {
                "name": model["name"],
                "algorithm": model["algorithm"],
                "trained_on": "biased" if model["name"].endswith("_biased") else "neutral",
                "model_version": model["model_version"],
                "ndcg_at_10": _r(rated[model["name"]]["ndcg_at_10_mean_per_job"]),
                "ndcg_at_10_minus_hybrid": _r(rated[model["name"]]["ndcg_at_10_minus_hybrid"]),
                "interval95": _interval(rated[model["name"]]["ndcg_at_10_minus_hybrid_ci95"]),
            }
            for model in results["models"]
        ],
    }


def build_card() -> Record:
    """The summary, from the committed result files and weights.yaml. Deterministic: its
    date is that of the newest source, not today's."""
    settings = DEFAULT_CONFIG.embedding
    return {
        "card": CARD,
        "schema_version": SCHEMA_VERSION,
        "notice": NOTICE,
        "updated": max(source["date"] for source in SOURCES.values()),
        "document": DOCUMENT,
        "model": {
            "name": MODEL_NAME,
            "model_version": get_model_version(),
            "scorer_version": DEFAULT_CONFIG.scorer_version,
            "status": "in_use",
            "output": MODEL_OUTPUT,
            "embedding_model": {"model": settings.model, "revision": settings.revision},
        },
        "intended_use": INTENDED_USE,
        "out_of_scope_use": OUT_OF_SCOPE_USE,
        "inputs": {
            "read": INPUTS_READ,
            "removed_before_scoring": INPUTS_REMOVED,
            "kept_known_proxies": INPUTS_KEPT_PROXIES,
        },
        "components": components(),
        "bands": bands(),
        "evaluation_data": evaluation_data(),
        "metrics": metrics(),
        "fairness": fairness(),
        "learned_ranker": learned_ranker(),
        "limits": LIMITS,
        "human_oversight": HUMAN_OVERSIGHT,
        "versions": VERSIONS,
        "change_log": CHANGE_LOG,
        "sources": SOURCES,
    }


def render(card: Mapping[str, Any]) -> str:
    return json.dumps(card, indent=2, ensure_ascii=False) + "\n"


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="python evaluation/model_card.py", description=__doc__.split("\n\n")[0]
    )
    parser.add_argument("--check", action="store_true", help="exit 1 if the file is stale")
    args = parser.parse_args(argv)
    text = render(build_card())
    if args.check:
        current = CARD_PATH.read_text(encoding="utf-8") if CARD_PATH.is_file() else ""
        if current != text:
            print(f"{CARD_PATH} is out of date: run python evaluation/model_card.py")
            return 1
        print(f"{CARD_PATH} is up to date")
        return 0
    CARD_PATH.write_text(text, encoding="utf-8", newline="\n")
    print(f"Wrote {CARD_PATH}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
