"""Learned ranker experiment (L-26): logistic regression and LightGBM on the hybrid scorer's
component scores, trained on simulated recruiter decisions.

    python synthetic/simulate_decisions.py        # once: the L-25 decisions (from ml/)
    python evaluation/learned_ranker.py           # train, evaluate, audit; about 2 minutes

Features are four of the hybrid scorer's components, never raw text: skill overlap,
embedding similarity, experience fit and title similarity (FEATURES). They are computed by
score_batch(), so after redaction, exactly as production computes them.

Split by job: the six hand-rated jobs (L-9 and L-15: J01, J04, J07, J09, J10, J13) are held
out, and the models train on the other 14 jobs' decisions. Each algorithm is trained twice,
once on the neutral decisions and once on the biased ones. On the held-out jobs, every model
and the hybrid scorer are compared with NDCG@10, against the simulated decisions and against
the human ratings. Then all of them go through the L-24 fairness audit (fairness_check.py),
with redaction on and off.

Writes one JSON file per model (evaluation/results/learned-ranker/), with its version, the
feature list and the hash of its training data; the results (evaluation/results/
<date>_learned-ranker.json); and the audit report (<date>_<hybrid version>_fairness_
learned-ranker.json). What was run and what came out: docs/ml/experiments.md. The model:
docs/ml/learned-ranker.md.

The decisions are SIMULATED (docs/ml/simulated-decisions.md). These models are an
experiment on the training and audit pipeline, not candidates for production.

Needs the [ranker] extra (LightGBM), the [fairness] extra and the [embeddings] extra with
the downloaded model.
"""

import argparse
import csv
import hashlib
import importlib.util
import json
import os
import statistics
import sys
import tempfile
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from datetime import date
from importlib import metadata
from pathlib import Path
from types import ModuleType
from typing import Any

import numpy as np

from ats_scoring.config import DEFAULT_CONFIG
from ats_scoring.embeddings import MODEL_DIR_ENV
from ats_scoring.evaluate import load_ratings, load_records, ndcg_at_k, random_ndcg_at_k, spearman
from ats_scoring.scoring import score_batch
from ats_scoring.versioning import get_model_version

HERE = Path(__file__).resolve().parent
ML_DIR = HERE.parent
DEFAULT_DECISIONS = ML_DIR / "synthetic" / "output" / "decisions"
DEFAULT_MODEL_DIR = ML_DIR / "models" / "multilingual-e5-small"
DEFAULT_RESULTS_DIR = HERE / "results"
DEFAULT_MODELS_DIR = DEFAULT_RESULTS_DIR / "learned-ranker"

# Bump when the features, the missing-value rule, the algorithms' settings or the model file
# format change. The model_version also changes by itself with the training data (d) and
# with the feature definition, which includes the hybrid scorer's version (f).
LEARNED_RANKER_VERSION = "0.1.0"
NOTICE = (
    "EXPERIMENT (L-26). Trained on SIMULATED recruiter decisions (docs/ml/"
    "simulated-decisions.md). Not for production: it ranks by what a made-up policy did."
)

# The hybrid scorer's components the models read, each 0-100. Not text_similarity: TF-IDF
# reads every word of the CV, and it is the component through which the one proxy redaction
# keeps (the affinity line) measurably moved shortlists in L-24. See docs/ml/learned-ranker.md.
FEATURES: tuple[str, ...] = (
    "skill_overlap",
    "embedding_similarity",
    "experience_fit",
    "title_similarity",
)
# What a missing component becomes. The hybrid scorer leaves experience_fit out when the job
# asks for no minimum; every candidate then meets the requirement, so it counts as met.
# Any other missing component means the pair cannot be scored by these models.
MISSING_VALUES: dict[str, float] = {"experience_fit": 100.0}

# The jobs people rated (L-9: J01, J07, J10; L-15: J04, J09, J13). They are never trained on,
# so the models can be compared with the ratings, and with the decisions, on unseen jobs.
HELD_OUT_JOBS: tuple[str, ...] = ("J01", "J04", "J07", "J09", "J10", "J13")
VARIANTS = ("neutral", "biased")
ALGORITHMS = ("logreg", "lightgbm")
K = 10
BOOTSTRAP_SAMPLES = 2000
BOOTSTRAP_SEED = 0

LOGREG_PARAMS: dict[str, Any] = {"C": 1.0, "max_iter": 1000}
# Small, fixed, not searched: 840 training rows cannot support a search (L-15). Monotone
# constraints keep the model explainable: a higher component never lowers the score. One
# thread, in training and in predict(): deterministic, and on macOS a multithreaded LightGBM
# next to PyTorch (the embedder) crashes, as both bring their own OpenMP.
LIGHTGBM_PARAMS: dict[str, Any] = {
    "objective": "binary",
    "learning_rate": 0.05,
    "num_leaves": 7,
    "min_data_in_leaf": 20,
    "monotone_constraints": [1] * len(FEATURES),
    "deterministic": True,
    "force_row_wise": True,
    "num_threads": 1,
    "seed": 0,
    "verbose": -1,
}
LIGHTGBM_ROUNDS = 100

Record = dict[str, Any]
Pair = tuple[str, str]  # (job_id, candidate_id)
Results = Mapping[str, Mapping[str, Any]]  # job_id -> candidate_id -> score result or None
Scores = dict[str, dict[str, float | None]]


def _load_module(name: str, path: Path) -> ModuleType:
    spec = importlib.util.spec_from_file_location(name, path)
    if spec is None or spec.loader is None:
        raise SystemExit(f"Cannot load {path}")
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


fc = _load_module("fairness_check", HERE / "fairness_check.py")


def _sha256_text(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def _sha256_file(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


# --------------------------------------------------------------------------- features


def feature_vector(result: Mapping[str, Any] | None) -> list[float] | None:
    """The model's input for one scored pair: FEATURES from the hybrid result's components.

    Reads `components` and nothing else. None when the pair has no result, or a component
    other than those in MISSING_VALUES is missing (for example no embedding).
    """
    if result is None:
        return None
    components = result["components"]
    row = []
    for name in FEATURES:
        value = components.get(name)
        if value is None:
            if name not in MISSING_VALUES:
                return None
            value = MISSING_VALUES[name]
        row.append(float(value))
    return row


def feature_spec() -> Record:
    """What a feature vector means. Its hash is the `f` part of the model version, so a
    model is never applied to features computed another way."""
    settings = DEFAULT_CONFIG.embedding
    spec = {
        "names": list(FEATURES),
        "scale": "0-100, as score() returns each component",
        "source": "ats_scoring.score_batch() components, after redaction",
        "missing_values": MISSING_VALUES,
        "hybrid_model_version": get_model_version(),
        "embedding_model": {"model": settings.model, "revision": settings.revision},
    }
    spec["sha256"] = _sha256_text(json.dumps(spec, sort_keys=True))
    return spec


# --------------------------------------------------------------------------- decisions


@dataclass(frozen=True)
class Decisions:
    """The L-25 decisions as labels: (job, candidate) -> 1 shortlisted, 0 rejected."""

    labels: dict[str, dict[Pair, int]]  # variant -> pair -> label
    meta: dict[str, Record]  # variant -> what made it
    source: Record  # the dataset: profiles, jobs, seed, year, versions


def read_decisions(directory: Path) -> Decisions:
    """Read the events of both variants and join them to (job, candidate) through
    applications.csv.

    From each config.json this reads only what identifies the data (variant, versions, seed,
    the dataset and the file hashes), never the hidden policy or the bias. Each events file
    must match the hash its config records.
    """
    if not (directory / "applications.csv").is_file():
        raise SystemExit(
            f"No decisions in {directory}. Run python synthetic/simulate_decisions.py first."
        )
    stages = json.loads((directory / "stages.json").read_text(encoding="utf-8"))
    shortlisted = next(stage["id"] for stage in stages if stage["name"] == "Shortlisted")
    with (directory / "applications.csv").open(encoding="utf-8", newline="") as handle:
        applications = {
            row["application_id"]: (row["job"], row["candidate_id"])
            for row in csv.DictReader(handle)
        }

    labels: dict[str, dict[Pair, int]] = {}
    meta: dict[str, Record] = {}
    source: Record = {}
    for variant in VARIANTS:
        config = json.loads((directory / variant / "config.json").read_text(encoding="utf-8"))
        if config.get("variant") != variant or config.get("simulated") is not True:
            raise SystemExit(f"{directory / variant} is not the simulated {variant} variant")
        events_path = directory / variant / "decision_events.json"
        digest = _sha256_file(events_path)
        if digest != config["files"]["decision_events"]["sha256"]:
            raise SystemExit(f"{events_path} does not match the hash in its config.json")
        events = json.loads(events_path.read_text(encoding="utf-8"))
        labels[variant] = {
            applications[event["application_id"]]: int(event["to_stage_id"] == shortlisted)
            for event in events
        }
        meta[variant] = {
            "variant": variant,
            "simulation_version": config["simulation_version"],
            "seed": config["seed"],
            "decision_events_sha256": digest,
            "applications": len(events),
            "shortlisted": sum(labels[variant].values()),
        }
        source = {
            "seed": config["seed"],
            "reference_year": config["reference_year"],
            **config["source"],
        }
    if labels["neutral"].keys() != labels["biased"].keys():
        raise SystemExit("The two variants do not cover the same applications")
    return Decisions(labels, meta, source)


def read_profiles(dataset_dir: Path) -> dict[str, str]:
    """candidate_id -> profile, for the bootstrap only: the four variants of a profile are
    resampled together, since they are near-copies. The group columns are not kept."""
    with (dataset_dir / "groups.csv").open(encoding="utf-8", newline="") as handle:
        return {row["candidate_id"]: row["profile"] for row in csv.DictReader(handle)}


# --------------------------------------------------------------------------- training data


@dataclass(frozen=True)
class Table:
    pairs: list[Pair]
    features: np.ndarray  # rows x FEATURES
    labels: np.ndarray

    def where(self, keep: Callable[[Pair], bool]) -> "Table":
        index = [i for i, pair in enumerate(self.pairs) if keep(pair)]
        return Table([self.pairs[i] for i in index], self.features[index], self.labels[index])


def build_table(results: Results, labels: Mapping[Pair, int]) -> Table:
    """One row per application, sorted by job and candidate."""
    pairs, rows, targets = [], [], []
    for pair in sorted(labels):
        job_id, candidate_id = pair
        row = feature_vector(results[job_id][candidate_id])
        if row is None:
            raise SystemExit(f"{candidate_id}/{job_id} has no features (missing embedding?)")
        pairs.append(pair)
        rows.append(row)
        targets.append(labels[pair])
    return Table(pairs, np.asarray(rows, dtype=float), np.asarray(targets, dtype=int))


def table_hash(table: Table) -> str:
    """SHA-256 of the training table as CSV text: what a model learned from, exactly."""
    lines = [",".join(["job_id", "candidate_id", *FEATURES, "label"])]
    for (job_id, candidate_id), row, label in zip(
        table.pairs, table.features, table.labels, strict=True
    ):
        lines.append(",".join([job_id, candidate_id, *(f"{v:.4f}" for v in row), str(label)]))
    return _sha256_text("\n".join(lines) + "\n")


def split_by_job(table: Table, held_out: Sequence[str] = HELD_OUT_JOBS) -> tuple[Table, Table]:
    """(train, held out): every application of a job is on one side only."""
    held = set(held_out)
    return table.where(lambda pair: pair[0] not in held), table.where(lambda p: p[0] in held)


# --------------------------------------------------------------------------- models


def _lightgbm() -> Any:
    try:
        import lightgbm
    except ImportError as exc:
        raise SystemExit("LightGBM is missing: pip install -e '.[ranker]'") from exc
    return lightgbm


def fit(algorithm: str, features: np.ndarray, labels: np.ndarray) -> Record:
    """Train one model and return its parameters as plain JSON (no pickle)."""
    if algorithm == "logreg":
        from sklearn.linear_model import LogisticRegression
        from sklearn.preprocessing import StandardScaler

        scaler = StandardScaler().fit(features)
        model = LogisticRegression(**LOGREG_PARAMS).fit(scaler.transform(features), labels)
        return {
            "scaler_mean": [float(v) for v in scaler.mean_],
            "scaler_scale": [float(v) for v in scaler.scale_],
            "coefficients": [float(v) for v in model.coef_[0]],
            "intercept": float(model.intercept_[0]),
        }
    if algorithm == "lightgbm":
        lgb = _lightgbm()
        data = lgb.Dataset(features, labels, feature_name=list(FEATURES), free_raw_data=False)
        booster = lgb.train(LIGHTGBM_PARAMS, data, num_boost_round=LIGHTGBM_ROUNDS)
        return {"booster": booster.model_to_string()}
    raise ValueError(f"Unknown algorithm {algorithm!r}")


class Ranker:
    """A trained model, as saved: predicts 0-100 (the shortlist probability x 100)."""

    def __init__(self, document: Mapping[str, Any]) -> None:
        if document.get("learned_ranker_version") != LEARNED_RANKER_VERSION:
            raise ValueError("Model file from another learned_ranker_version")
        if document["features"]["names"] != list(FEATURES):
            raise ValueError("Model file has other features")
        self.document = dict(document)
        self.name: str = document["name"]
        self.model_version: str = document["model_version"]
        self.algorithm: str = document["algorithm"]
        parameters = document["parameters"]
        if self.algorithm == "logreg":
            self._mean = np.asarray(parameters["scaler_mean"])
            self._scale = np.asarray(parameters["scaler_scale"])
            self._coef = np.asarray(parameters["coefficients"])
            self._intercept = float(parameters["intercept"])
        elif self.algorithm == "lightgbm":
            self._booster = _lightgbm().Booster(model_str=parameters["booster"])
        else:
            raise ValueError(f"Unknown algorithm {self.algorithm!r}")

    def predict(self, features: np.ndarray) -> np.ndarray:
        features = np.asarray(features, dtype=float).reshape(-1, len(FEATURES))
        if self.algorithm == "logreg":
            logit = ((features - self._mean) / self._scale) @ self._coef + self._intercept
            probability = 1.0 / (1.0 + np.exp(-logit))
        else:
            probability = self._booster.predict(features, num_threads=1)
        return 100.0 * np.asarray(probability, dtype=float)

    def contributions(self, features: np.ndarray) -> np.ndarray:
        """Each feature's contribution to the log-odds, per row (rows x FEATURES): the
        standardized value times the coefficient, or LightGBM's SHAP values."""
        features = np.asarray(features, dtype=float).reshape(-1, len(FEATURES))
        if self.algorithm == "logreg":
            return ((features - self._mean) / self._scale) * self._coef
        contributions = self._booster.predict(features, pred_contrib=True, num_threads=1)
        return np.asarray(contributions)[:, : len(FEATURES)]

    def score_pool(self, results: Results) -> Scores:
        """Scores for a whole pool of hybrid results: job_id -> candidate_id -> 0-100, or
        None when the pair has no features."""
        scores: Scores = {}
        for job_id, by_candidate in results.items():
            vectors = {cid: feature_vector(result) for cid, result in by_candidate.items()}
            ready = [cid for cid, vector in vectors.items() if vector is not None]
            values = self.predict(np.asarray([vectors[cid] for cid in ready])) if ready else []
            scores[job_id] = dict.fromkeys(by_candidate)
            scores[job_id].update(zip(ready, (float(v) for v in values), strict=True))
        return scores


def explain(ranker: Ranker, features: np.ndarray) -> Record:
    """How much each feature moves the model, on the training rows: mean absolute
    contribution to the log-odds, and its share of the total."""
    strength = np.abs(ranker.contributions(features)).mean(axis=0)
    total = float(strength.sum()) or 1.0
    result: Record = {
        "mean_abs_log_odds": {
            name: round(float(v), 4) for name, v in zip(FEATURES, strength, strict=True)
        },
        "share": {
            name: round(float(v) / total, 4) for name, v in zip(FEATURES, strength, strict=True)
        },
    }
    if ranker.algorithm == "logreg":
        parameters = ranker.document["parameters"]
        result["coefficients_per_10_points"] = {
            name: round(10 * coef / scale, 4)
            for name, coef, scale in zip(
                FEATURES, parameters["coefficients"], parameters["scaler_scale"], strict=True
            )
        }
    return result


def train(
    algorithm: str,
    variant: str,
    table: Table,
    *,
    decisions_meta: Mapping[str, Any],
    source: Mapping[str, Any],
    spec: Mapping[str, Any],
) -> Ranker:
    """Train one model on `table` and wrap it with everything needed to trace it."""
    data_hash = table_hash(table)
    version = (
        f"learned-{algorithm}-{LEARNED_RANKER_VERSION}+d.{data_hash[:8]}.f.{spec['sha256'][:8]}"
    )
    libraries = {"scikit-learn": metadata.version("scikit-learn")}
    if algorithm == "lightgbm":
        libraries["lightgbm"] = metadata.version("lightgbm")
    document: Record = {
        "model": "learned_ranker",
        "notice": NOTICE,
        "learned_ranker_version": LEARNED_RANKER_VERSION,
        "model_version": version,
        "name": f"learned_{algorithm}_{variant}",
        "algorithm": algorithm,
        "features": dict(spec),
        "training_data": {
            "sha256": data_hash,
            "hash_of": "the training table as CSV: job_id, candidate_id, features (4 decimals), "
            "label; one row per application, sorted",
            "rows": len(table.pairs),
            "shortlisted": int(table.labels.sum()),
            "jobs": sorted({job_id for job_id, _ in table.pairs}),
            "held_out_jobs": list(HELD_OUT_JOBS),
            "decisions": dict(decisions_meta),
            "dataset": dict(source),
        },
        "params": LOGREG_PARAMS
        if algorithm == "logreg"
        else {**LIGHTGBM_PARAMS, "num_boost_round": LIGHTGBM_ROUNDS},
        "libraries": libraries,
        "parameters": fit(algorithm, table.features, table.labels),
    }
    ranker = Ranker(document)
    ranker.document["explanation"] = explain(ranker, table.features)
    return ranker


def save_model(ranker: Ranker, directory: Path) -> Path:
    directory.mkdir(parents=True, exist_ok=True)
    path = directory / f"{ranker.name}.json"
    text = json.dumps(ranker.document, indent=2) + "\n"
    path.write_text(text, encoding="utf-8", newline="\n")
    return path


def load_model(path: Path) -> Ranker:
    return Ranker(json.loads(path.read_text(encoding="utf-8")))


# --------------------------------------------------------------------------- metrics


def fast_ndcg(gains: np.ndarray, scores: np.ndarray, k: int = K) -> float | None:
    """NDCG@k as sklearn's ndcg_score computes it (tied scores share their gains), for the
    bootstrap. None when no gain is above 0."""
    ideal_gains = np.sort(gains)[::-1][:k]
    ideal = float(ideal_gains @ (1.0 / np.log2(np.arange(len(ideal_gains)) + 2)))
    if ideal <= 0:
        return None
    order = np.argsort(-scores, kind="stable")
    ranked_scores, ranked_gains = scores[order], gains[order]
    discounts = 1.0 / np.log2(np.arange(len(scores)) + 2)
    discounts[k:] = 0.0
    _, starts = np.unique(-ranked_scores, return_index=True)
    ends = np.append(starts[1:], len(scores))
    dcg = sum(
        float(ranked_gains[a:b].mean() * discounts[a:b].sum())
        for a, b in zip(starts, ends, strict=True)
    )
    return dcg / ideal


@dataclass(frozen=True)
class JobRanking:
    """One held-out job: the gains, the clusters resampled together, and each scorer's
    scores, all in the same candidate order."""

    job_id: str
    candidates: list[str]
    gains: np.ndarray
    clusters: list[np.ndarray]
    scores: dict[str, np.ndarray]


def bootstrap_difference(
    jobs: Sequence[JobRanking],
    first: str,
    second: str,
    *,
    samples: int = BOOTSTRAP_SAMPLES,
    seed: int = BOOTSTRAP_SEED,
) -> list[float] | None:
    """95% interval of mean per-job NDCG@10, `first` minus `second`, resampling clusters
    (profiles, or single candidates) within each job."""
    if samples <= 0:
        return None
    rng = np.random.default_rng(seed)
    differences = []
    for _ in range(samples):
        values = []
        for job in jobs:
            picks = rng.integers(0, len(job.clusters), size=len(job.clusters))
            index = np.concatenate([job.clusters[i] for i in picks])
            a = fast_ndcg(job.gains[index], job.scores[first][index])
            b = fast_ndcg(job.gains[index], job.scores[second][index])
            if a is not None and b is not None:
                values.append(a - b)
        if values:
            differences.append(statistics.fmean(values))
    if not differences:
        return None
    low, high = np.percentile(differences, [2.5, 97.5])
    return [round(float(low), 4), round(float(high), 4)]


def _mean(values: Sequence[float | None]) -> float | None:
    present = [value for value in values if value is not None]
    return statistics.fmean(present) if present else None


def _round(value: float | None) -> float | None:
    return None if value is None else round(value, 4)


def compare(
    jobs: Sequence[JobRanking], scorers: Sequence[str], *, samples: int, rated: bool
) -> Record:
    """Per-job and mean NDCG@10 of every scorer (and Spearman against ratings), each with
    its difference from the hybrid scorer and that difference's 95% interval."""
    table: Record = {}
    for name in scorers:
        per_job = {}
        for job in jobs:
            gains, scores = job.gains.tolist(), job.scores[name].tolist()
            row = {"ndcg_at_10": _round(ndcg_at_k(gains, scores, K))}
            if rated:
                row["spearman"] = _round(spearman(gains, scores))
            per_job[job.job_id] = row
        entry: Record = {
            "ndcg_at_10_mean_per_job": _round(_mean([r["ndcg_at_10"] for r in per_job.values()]))
        }
        if rated:
            entry["spearman_mean_per_job"] = _round(
                _mean([r["spearman"] for r in per_job.values()])
            )
            entry["spearman_all_pairs"] = _round(
                spearman(
                    [g for job in jobs for g in job.gains.tolist()],
                    [s for job in jobs for s in job.scores[name].tolist()],
                )
            )
        if name != "hybrid":
            hybrid = table["hybrid"]["ndcg_at_10_mean_per_job"]
            mine = entry["ndcg_at_10_mean_per_job"]
            entry["ndcg_at_10_minus_hybrid"] = (
                None if hybrid is None or mine is None else round(mine - hybrid, 4)
            )
            entry["ndcg_at_10_minus_hybrid_ci95"] = bootstrap_difference(
                jobs, name, "hybrid", samples=samples
            )
        entry["per_job"] = per_job
        table[name] = entry
    table["random_order"] = {
        "ndcg_at_10_mean_per_job": _round(
            _mean([random_ndcg_at_k(job.gains.tolist(), K) for job in jobs])
        )
    }
    return table


# --------------------------------------------------------------------------- evaluation sets


def decision_rankings(
    results: Results,
    rankers: Sequence[Ranker],
    decisions: Decisions,
    variant: str,
    profiles: Mapping[str, str],
) -> list[JobRanking]:
    """The held-out jobs' applicants, with the decisions of `variant` as gains."""
    labels = decisions.labels[variant]
    jobs = []
    for job_id in HELD_OUT_JOBS:
        candidates = sorted(cid for (jid, cid) in labels if jid == job_id)
        scores = {"hybrid": np.array([results[job_id][c]["total"] for c in candidates])}
        for ranker in rankers:
            pool = ranker.score_pool({job_id: {c: results[job_id][c] for c in candidates}})
            scores[ranker.name] = np.array([pool[job_id][c] for c in candidates], dtype=float)
        by_profile: dict[str, list[int]] = {}
        for index, candidate_id in enumerate(candidates):
            by_profile.setdefault(profiles[candidate_id], []).append(index)
        jobs.append(
            JobRanking(
                job_id,
                candidates,
                np.array([labels[(job_id, c)] for c in candidates], dtype=float),
                [np.array(index) for _, index in sorted(by_profile.items())],
                scores,
            )
        )
    return jobs


def rated_rankings(eval_dir: Path, rankers: Sequence[Ranker]) -> list[JobRanking]:
    """The hand-rated pairs (L-9, L-15), scored with the stored embeddings; the mean rating
    is the gain. Each candidate is resampled on its own."""
    jobs = load_records(eval_dir / "data" / "jobs")
    candidates = load_records(eval_dir / "data" / "candidates")
    embeddings = json.loads((eval_dir / "data" / "embeddings.json").read_text(encoding="utf-8"))
    raters = load_ratings(eval_dir / "ratings")
    collected: dict[tuple[str, str], list[int]] = {}
    for ratings in raters.values():
        for (candidate_id, job_id), value in ratings.items():
            collected.setdefault((job_id, candidate_id), []).append(value)

    rankings = []
    for job_id in HELD_OUT_JOBS:
        ids = sorted(cid for (jid, cid) in collected if jid == job_id)
        results = score_batch(
            jobs[job_id],
            [candidates[cid] for cid in ids],
            candidate_embeddings=[embeddings["candidates"][cid] for cid in ids],
            job_embedding=embeddings["jobs"][job_id],
        )
        pool = {job_id: dict(zip(ids, results, strict=True))}
        scores = {"hybrid": np.array([pool[job_id][cid]["total"] for cid in ids])}
        for ranker in rankers:
            scored = ranker.score_pool(pool)[job_id]
            scores[ranker.name] = np.array([scored[cid] for cid in ids], dtype=float)
        rankings.append(
            JobRanking(
                job_id,
                ids,
                np.array([statistics.fmean(collected[(job_id, c)]) for c in ids], dtype=float),
                [np.array([i]) for i in range(len(ids))],
                scores,
            )
        )
    return rankings


def check_held_out_jobs(dataset_jobs: Mapping[str, Record], eval_dir: Path) -> None:
    """The held-out jobs of the decisions must be the rated jobs, field for field."""
    rated = load_records(eval_dir / "data" / "jobs")
    for job_id in HELD_OUT_JOBS:
        fields = {key: dataset_jobs[job_id][key] for key in rated[job_id]}
        if fields != rated[job_id]:
            raise SystemExit(f"{job_id} in the decisions is not the rated {job_id}")


# --------------------------------------------------------------------------- fairness audit


class PoolCache:
    """Hybrid results per (pool, redaction), so the hybrid scorer and every model in one
    audit share one embedding pass. Keeps a reference to each pool, so its id stays its own."""

    def __init__(self) -> None:
        self._cache: dict[tuple[int, int, bool, int], tuple[Any, Any, Results]] = {}

    def results(self, cvs: Any, jobs: Any, *, redact: bool, embedder: Any) -> Results:
        key = (id(cvs), id(jobs), redact, id(embedder))
        if key not in self._cache:
            pool = fc.score_pool_results(cvs, jobs, redact=redact, embedder=embedder)
            self._cache[key] = (cvs, jobs, pool)
        return self._cache[key][2]


def audit_scorers(rankers: Sequence[Ranker], cache: PoolCache) -> list[Any]:
    """The hybrid scorer and each model, as fairness_check Scorers sharing one cache."""

    def hybrid(cvs: Any, jobs: Any, *, redact: bool, embedder: Any) -> Scores:
        pool = cache.results(cvs, jobs, redact=redact, embedder=embedder)
        return {
            job_id: {cid: None if r is None else float(r["total"]) for cid, r in by.items()}
            for job_id, by in pool.items()
        }

    def learned(ranker: Ranker) -> Callable[..., Scores]:
        def score(cvs: Any, jobs: Any, *, redact: bool, embedder: Any) -> Scores:
            return ranker.score_pool(cache.results(cvs, jobs, redact=redact, embedder=embedder))

        return score

    scorers = [fc.Scorer("hybrid", get_model_version, hybrid)]
    for ranker in rankers:
        scorers.append(fc.Scorer(ranker.name, lambda r=ranker: r.model_version, learned(ranker)))
    return scorers


def audit_summary(report: Mapping[str, Any]) -> list[Record]:
    """The rows of the audit that the experiment write-up needs."""
    return [
        {
            "run_id": row["run_id"],
            "attribute": row["attribute"],
            "lowest_group": row["lowest_group"],
            "min_impact_ratio": row["min_impact_ratio"],
            "min_impact_ratio_ci95": row["min_impact_ratio_ci95"],
            "passes_four_fifths": row["passes_four_fifths"],
        }
        for row in report["summary"]
    ]


# --------------------------------------------------------------------------- command


def _fmt(value: float | None, digits: int = 3) -> str:
    return "n/a" if value is None else f"{value:.{digits}f}"


def format_results(results: Mapping[str, Any]) -> str:
    lines = [NOTICE, ""]
    for model in results["models"]:
        shares = ", ".join(f"{k} {v:.0%}" for k, v in model["explanation"]["share"].items())
        lines.append(f"{model['name']:24} {model['model_version']}  [{shares}]")
    sections = [
        ("Held-out jobs, simulated neutral decisions", results["held_out_decisions"]["neutral"]),
        ("Held-out jobs, simulated biased decisions", results["held_out_decisions"]["biased"]),
        ("Held-out jobs, human ratings (L-9, L-15)", results["rated_pairs"]),
    ]
    for title, table in sections:
        lines += ["", title, f"  {'scorer':24} {'NDCG@10':>8} {'vs hybrid':>10} {'95% CI':>17}"]
        for name, entry in table.items():
            interval = entry.get("ndcg_at_10_minus_hybrid_ci95")
            extra = (
                f"  Spearman/job {_fmt(entry['spearman_mean_per_job'])}"
                if "spearman_mean_per_job" in entry
                else ""
            )
            lines.append(
                f"  {name:24} {_fmt(entry['ndcg_at_10_mean_per_job']):>8} "
                f"{_fmt(entry.get('ndcg_at_10_minus_hybrid'), 3):>10} "
                f"{'' if interval is None else f'{interval[0]:+.3f} to {interval[1]:+.3f}':>17}"
                f"{extra}"
            )
    if results.get("fairness"):
        lines += ["", "Fairness audit (L-24): lowest impact ratio per grouping"]
        for row in results["fairness"]["summary"]:
            verdict = {True: "pass", False: "FAIL", None: "n/a"}[row["passes_four_fifths"]]
            interval = row["min_impact_ratio_ci95"]
            lines.append(
                f"  {row['run_id']:34} {row['attribute']:16} {row['lowest_group'] or '':16} "
                f"{_fmt(row['min_impact_ratio'], 2)} "
                f"({'n/a' if interval is None else f'{interval[0]:.2f}-{interval[1]:.2f}'}) "
                f"{verdict}"
            )
    return "\n".join(lines)


def run(
    decisions_dir: Path,
    *,
    eval_dir: Path,
    embedder: Any,
    k: int = K,
    samples: int = BOOTSTRAP_SAMPLES,
    audit: bool = True,
) -> tuple[Record, list[Ranker], Record | None]:
    """Train the four models, evaluate them and audit them. Returns (results, models,
    fairness report)."""
    decisions = read_decisions(decisions_dir)
    dataset_dir = decisions_dir / "dataset"
    cvs = load_records(dataset_dir / "cvs")
    jobs = load_records(dataset_dir / "jobs")
    check_held_out_jobs(jobs, eval_dir)
    spec = feature_spec()

    cache = PoolCache()
    pool = cache.results(cvs, jobs, redact=True, embedder=embedder)
    rankers = []
    split: Record = {}
    for variant in VARIANTS:
        table = build_table(pool, decisions.labels[variant])
        train_table, held_out = split_by_job(table)
        split = {
            "train_jobs": sorted({job_id for job_id, _ in train_table.pairs}),
            "held_out_jobs": list(HELD_OUT_JOBS),
            "train_rows": len(train_table.pairs),
            "held_out_rows": len(held_out.pairs),
        }
        for algorithm in ALGORITHMS:
            rankers.append(
                train(
                    algorithm,
                    variant,
                    train_table,
                    decisions_meta=decisions.meta[variant],
                    source=decisions.source,
                    spec=spec,
                )
            )

    names = ["hybrid", *(ranker.name for ranker in rankers)]
    profiles = read_profiles(dataset_dir)
    settings = DEFAULT_CONFIG.embedding
    results: Record = {
        "experiment": "L-26 learned ranker",
        "notice": NOTICE,
        "date": date.today().isoformat(),
        "learned_ranker_version": LEARNED_RANKER_VERSION,
        "hybrid_model_version": get_model_version(),
        "embeddings": {"model": settings.model, "revision": settings.revision},
        "features": spec,
        "decisions": {"source": decisions.source, **decisions.meta},
        "split": split,
        "models": [
            {
                "name": ranker.name,
                "model_version": ranker.model_version,
                "algorithm": ranker.algorithm,
                "training_data_sha256": ranker.document["training_data"]["sha256"],
                "explanation": ranker.document["explanation"],
            }
            for ranker in rankers
        ],
        "held_out_decisions": {
            variant: compare(
                decision_rankings(pool, rankers, decisions, variant, profiles),
                names,
                samples=samples,
                rated=False,
            )
            for variant in VARIANTS
        },
        "rated_pairs": compare(
            rated_rankings(eval_dir, rankers), names, samples=samples, rated=True
        ),
        "fairness": None,
    }

    report = None
    if audit:
        with tempfile.TemporaryDirectory() as folder:
            source = decisions.source
            report = fc.run(
                Path(folder),
                profiles=source["profiles"],
                jobs=source["jobs"],
                seed=source["seed"],
                year=source["reference_year"],
                k=k,
                embedder=embedder,
                scorers=audit_scorers(rankers, PoolCache()),
            )
        results["fairness"] = {"top_k": k, "summary": audit_summary(report)}
    return results, rankers, report


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="python evaluation/learned_ranker.py", description=__doc__.split("\n\n")[0]
    )
    parser.add_argument("--decisions", type=Path, default=DEFAULT_DECISIONS)
    parser.add_argument("--eval-dir", type=Path, default=HERE)
    parser.add_argument(
        "--model-dir",
        type=Path,
        help=f"embedding model folder (default: ${MODEL_DIR_ENV}, else {DEFAULT_MODEL_DIR.name})",
    )
    parser.add_argument("--results-dir", type=Path, default=DEFAULT_RESULTS_DIR)
    parser.add_argument("--models-dir", type=Path, default=DEFAULT_MODELS_DIR)
    parser.add_argument("--top-k", type=int, default=K, help="audit shortlist size (default 10)")
    parser.add_argument("--bootstrap", type=int, default=BOOTSTRAP_SAMPLES)
    parser.add_argument("--no-audit", action="store_true", help="skip the fairness audit")
    parser.add_argument("--no-save", action="store_true", help="print only")
    args = parser.parse_args(argv)

    folder = args.model_dir or os.environ.get(MODEL_DIR_ENV) or DEFAULT_MODEL_DIR
    embedder = fc.load_embedder(Path(folder))
    results, rankers, report = run(
        args.decisions,
        eval_dir=args.eval_dir,
        embedder=embedder,
        k=args.top_k,
        samples=args.bootstrap,
        audit=not args.no_audit,
    )
    print(format_results(results))
    if args.no_save:
        return 0
    for ranker in rankers:
        print(f"Saved {save_model(ranker, args.models_dir)}")
    if report is not None:
        path = fc.save(report, args.results_dir, "fairness_learned-ranker")
        results["fairness"]["report"] = path.name
        print(f"Saved {path}")
    args.results_dir.mkdir(parents=True, exist_ok=True)
    path = args.results_dir / f"{results['date']}_learned-ranker.json"
    path.write_text(json.dumps(results, indent=2) + "\n", encoding="utf-8", newline="\n")
    print(f"Saved {path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
