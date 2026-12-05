"""Shortlist rates by synthetic group, with redaction on and off (L-23, L-24).

    python evaluation/fairness_check.py
    python evaluation/fairness_check.py --no-embeddings --top-k 5
    python evaluation/fairness_check.py --sample      # rewrite the published sample report

Generates the fairness set with the L-5 generator (synthetic/generate.py --fairness): each
qualification profile written once per synthetic group, with the group labels in a separate
file. Scores every candidate against every job with redaction on, then off, and takes the
top k of each job as its shortlist. Fairlearn's MetricFrame then gives each group's
shortlist rate, for each attribute and their intersection. Each rate is compared with the
highest group's (the impact ratio NYC bias audits report), with the four-fifths rule as a
yardstick, and groups too small to trust are flagged. Prints a table and saves
evaluation/results/<date>_<model version>_fairness.json, valid under
ats_scoring/schemas/fairness_report.schema.json.

The scorer gets the parsed-CV fields the backend stores and nothing else. The group labels
are read only after all scoring is done. What the result can and cannot show:
docs/ml/fairness-check.md.

Needs the [fairness] extra (Fairlearn and the generator's packages) and, without
--no-embeddings, the [embeddings] extra and the downloaded model.
"""

import argparse
import csv
import importlib.util
import json
import os
import sys
import tempfile
from collections.abc import Callable, Iterator, Mapping, Sequence
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import date
from pathlib import Path
from types import ModuleType
from typing import Any
from unittest.mock import patch

import fairlearn
import numpy as np
import pandas as pd
from fairlearn.metrics import MetricFrame, count

from ats_scoring import scoring
from ats_scoring.config import DEFAULT_CONFIG
from ats_scoring.embeddings import MODEL_DIR_ENV, candidate_embedding_text
from ats_scoring.evaluate import load_records, save
from ats_scoring.text import candidate_text
from ats_scoring.versioning import get_model_version

HERE = Path(__file__).resolve().parent
ML_DIR = HERE.parent
GENERATOR = ML_DIR / "synthetic" / "generate.py"
DEFAULT_DATA_DIR = ML_DIR / "synthetic" / "output" / "fairness"
DEFAULT_MODEL_DIR = ML_DIR / "models" / "multilingual-e5-small"
DEFAULT_RESULTS_DIR = HERE / "results"
SAMPLE_PATH = ML_DIR / "ats_scoring" / "schemas" / "examples" / "fairness_report" / "sample.json"

REPORT = "fairness_report"
SCHEMA_VERSION = "1.0"
FOUR_FIFTHS = 0.8
DEFAULT_TOP_K = 10
# A group is too small to trust when one shortlist place more or less moves its impact ratio
# by more than 0.05 (under 20 places), or when it is under 2% of the candidates, the share
# below which NYC's bias-audit rules let an auditor leave a category out of the ratios.
MIN_SHORTLISTED = 20.0
MIN_SHARE_OF_CANDIDATES = 0.02
BOOTSTRAP_SAMPLES = 1000
BOOTSTRAP_SEED = 0
# Small, scored without embeddings, so it is the same on every machine. Its intersections
# are flagged as too small, so the sample shows both states.
SAMPLE_SETTINGS = {"profiles": 20, "jobs": 10, "seed": 42, "year": 2026, "k": 5}

Record = dict[str, Any]
Scores = dict[str, dict[str, float | None]]  # job_id -> candidate_id -> total (None: unscored)


def _load_module(name: str, path: Path) -> ModuleType:
    spec = importlib.util.spec_from_file_location(name, path)
    if spec is None or spec.loader is None:
        raise SystemExit(f"Cannot load {path}")
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module  # dataclasses look their module up here
    spec.loader.exec_module(module)
    return module


# The parsed CV as the backend stores it, and the job fields it sends: the same conversion
# as the evaluation set, so this check scores what production scores.
_eval_set = _load_module("build_eval_set", HERE / "build_eval_set.py")
parsed_cv = _eval_set.parsed_cv
JOB_FIELDS: tuple[str, ...] = _eval_set.JOB_FIELDS


def load_generator() -> ModuleType:
    try:
        return _load_module("synthetic_generate", GENERATOR)
    except ModuleNotFoundError as exc:
        raise SystemExit(f"The generator needs {exc.name}: pip install -e '.[fairness]'") from exc


# --------------------------------------------------------------------------- scoring


def _unredacted(candidate: Mapping[str, Any], **_ignored: Any) -> Mapping[str, Any]:
    return candidate


@contextmanager
def redaction(enabled: bool) -> Iterator[None]:
    """Score with or without redact(). Off exists only here, to measure what redaction does;
    the scorer itself has no switch for it."""
    if enabled:
        yield
        return
    with patch.object(scoring, "redact", _unredacted):
        yield


def score_pool(
    cvs: Mapping[str, Record],
    jobs: Mapping[str, Record],
    *,
    redact: bool,
    embedder: Any | None = None,
) -> Scores:
    """Score every CV against every job with the hybrid scorer: the totals of
    score_pool_results()."""
    results = score_pool_results(cvs, jobs, redact=redact, embedder=embedder)
    return {
        job_id: {
            candidate_id: None if result is None else float(result["total"])
            for candidate_id, result in by_candidate.items()
        }
        for job_id, by_candidate in results.items()
    }


def score_pool_results(
    cvs: Mapping[str, Record],
    jobs: Mapping[str, Record],
    *,
    redact: bool,
    embedder: Any | None = None,
) -> dict[str, dict[str, Any]]:
    """Every CV against every job with the hybrid scorer: job_id -> candidate_id -> the full
    score_batch() result, or None when there is nothing to score. Takes no group labels.

    Each CV goes through parsed_cv(), so only the stored parsed-CV fields reach the scorer.
    Like the backend, the candidate's full name is passed as an additional name to remove.
    The learned ranker (L-26) reads its features from these results.
    """
    candidate_ids = sorted(cvs)
    inputs = [parsed_cv(cvs[candidate_id]) for candidate_id in candidate_ids]
    names = [[cvs[candidate_id]["full_name"]] for candidate_id in candidate_ids]
    job_ids = sorted(jobs)
    job_fields = {
        job_id: {field: jobs[job_id][field] for field in JOB_FIELDS if field in jobs[job_id]}
        for job_id in job_ids
    }

    candidate_vectors: list[Any] | None = None
    job_vectors: dict[str, Any] = {}
    if embedder is not None:
        texts = [
            candidate_embedding_text(cv, additional_names=extra) if redact else candidate_text(cv)
            for cv, extra in zip(inputs, names, strict=True)
        ]
        candidate_vectors = embedder.embed_candidate_texts(texts)
        vectors = embedder.embed_jobs([job_fields[job_id] for job_id in job_ids])
        job_vectors = dict(zip(job_ids, vectors, strict=True))

    pool: dict[str, dict[str, Any]] = {}
    with redaction(redact):
        for job_id in job_ids:
            results = scoring.score_batch(
                job_fields[job_id],
                inputs,
                candidate_embeddings=candidate_vectors,
                job_embedding=job_vectors.get(job_id),
                additional_names=names,
            )
            pool[job_id] = dict(zip(candidate_ids, results, strict=True))
    return pool


@dataclass(frozen=True)
class Scorer:
    """A ranking the report checks. Each one is run with redaction on and off."""

    name: str
    model_version: Callable[[], str]
    score_pool: Callable[..., Scores]  # (cvs, jobs, *, redact, embedder) -> Scores


# The scorers this command checks: the hybrid one. The L-26 learned rankers depend on a
# trained model file, so evaluation/learned_ranker.py passes them to run() next to this one.
SCORERS: dict[str, Scorer] = {"hybrid": Scorer("hybrid", get_model_version, score_pool)}


# --------------------------------------------------------------------------- shortlists


def shortlist(scores: Mapping[str, float | None], k: int) -> dict[str, float]:
    """Each candidate's share of a place on the top-k shortlist.

    1 above the cut-off, 0 below. Candidates tied at the cut-off share the places left, as a
    random tie-break would on average, so the order of IDs cannot favour a group. A candidate
    without a score is not shortlisted.
    """
    shares = dict.fromkeys(scores, 0.0)
    ranked = sorted((value for value in scores.values() if value is not None), reverse=True)
    if k <= 0 or not ranked:
        return shares
    cutoff = ranked[min(k, len(ranked)) - 1]
    above = sum(1 for value in ranked if value > cutoff)
    tied = sum(1 for value in ranked if value == cutoff)
    tied_share = min(1.0, (k - above) / tied)
    for candidate_id, value in scores.items():
        if value is None:
            continue
        if value > cutoff:
            shares[candidate_id] = 1.0
        elif value == cutoff:
            shares[candidate_id] = tied_share
    return shares


def shortlist_frame(scores: Scores, k: int, labels: Sequence[Mapping[str, str]]) -> pd.DataFrame:
    """One row per application (candidate-job pair): its shortlist share and the candidate's
    groups. This is where scores and group labels meet, after scoring."""
    rows = [
        {"job_id": job_id, "candidate_id": candidate_id, "shortlisted": share}
        for job_id in sorted(scores)
        for candidate_id, share in shortlist(scores[job_id], k).items()
    ]
    frame = pd.DataFrame(rows).merge(
        pd.DataFrame(labels), on="candidate_id", how="left", validate="many_to_one"
    )
    if frame.isna().any().any():
        raise SystemExit("Some scored candidates have no group labels")
    return frame


# --------------------------------------------------------------------------- metrics


def _selection_rate(y_true: Any, y_pred: Any) -> float:
    """Share of the group's applications that made the shortlist (fractional ties count)."""
    return float(np.mean(y_pred))


def _shortlisted(y_true: Any, y_pred: Any) -> float:
    return float(np.sum(y_pred))


# There is no ground truth here, only who was shortlisted: y_true and y_pred are both the
# shortlist share, and every metric reads y_pred.
METRICS = {"selection_rate": _selection_rate, "shortlisted": _shortlisted, "applications": count}


def _group_name(key: Any) -> str:
    return "+".join(str(part) for part in key) if isinstance(key, tuple) else str(key)


def metric_frame(frame: pd.DataFrame, features: Sequence[str], **kwargs: Any) -> MetricFrame:
    shares = frame["shortlisted"]
    return MetricFrame(
        metrics=METRICS,
        y_true=shares,
        y_pred=shares,
        sensitive_features=frame[list(features)],
        **kwargs,
    )


def bootstrap_ratio_ci(
    shortlisted: np.ndarray,
    applications: np.ndarray,
    reference: np.ndarray,
    samples: int = BOOTSTRAP_SAMPLES,
    seed: int = BOOTSTRAP_SEED,
) -> list[tuple[float, float] | None]:
    """95% interval of each group's impact ratio, resampling jobs with replacement.

    `shortlisted` and `applications` are jobs x groups; `reference` marks the groups whose
    highest rate is the denominator. Jobs are resampled as a whole, not single applications
    (Fairlearn's own bootstrap resamples rows), because a job's shortlist has a fixed size:
    its rows are not independent. Shows how much the ratios move with the choice of jobs,
    not what the synthetic design leaves out.
    """
    groups = shortlisted.shape[1]
    if samples <= 0 or shortlisted.shape[0] == 0:
        return [None] * groups
    rng = np.random.default_rng(seed)
    picks = rng.integers(0, shortlisted.shape[0], size=(samples, shortlisted.shape[0]))
    with np.errstate(divide="ignore", invalid="ignore"):
        rates = shortlisted[picks].sum(axis=1) / applications[picks].sum(axis=1)
    best = np.nan_to_num(rates[:, reference]).max(axis=1, keepdims=True)
    valid = best[:, 0] > 0
    if not valid.any():
        return [None] * groups
    ratios = rates[valid] / best[valid]
    low, high = np.percentile(ratios, [2.5, 97.5], axis=0)
    return [
        None if np.isnan(lo) else (float(lo), float(hi)) for lo, hi in zip(low, high, strict=True)
    ]


def analyse(
    frame: pd.DataFrame,
    features: Sequence[str],
    *,
    samples: int = BOOTSTRAP_SAMPLES,
    min_shortlisted: float = MIN_SHORTLISTED,
    min_share: float = MIN_SHARE_OF_CANDIDATES,
) -> tuple[list[Record], list[Record], Record]:
    """Rates and impact ratios for one grouping: (group rows, job rows, summary).

    `features` is one attribute, or several for their intersection. A group too small to
    trust keeps its rate and ratio but gets no verdict, and is left out of the reference
    (the highest rate) and of the summary, unless every group is small.
    """
    by_group = metric_frame(frame, features).by_group
    names = [_group_name(key) for key in by_group.index]
    per_job = metric_frame(frame, features, control_features=frame[["job_id"]]).by_group
    per_job = per_job.reset_index()
    per_job["group"] = [_group_name(tuple(row)) for row in per_job[list(features)].to_numpy()]

    def matrix(column: str) -> np.ndarray:
        table = per_job.pivot(index="job_id", columns="group", values=column)
        return table.reindex(columns=names).fillna(0).to_numpy(dtype=float)

    candidates = frame.groupby(list(features))["candidate_id"].nunique()
    candidates.index = [_group_name(key) for key in candidates.index]
    total_candidates = frame["candidate_id"].nunique()

    rates = by_group["selection_rate"].to_numpy(dtype=float)
    places = by_group["shortlisted"].to_numpy(dtype=float)
    shares = np.array([candidates[name] / total_candidates for name in names])
    small = (places < min_shortlisted) | (shares < min_share)
    reference = ~small if (~small).any() else np.ones(len(names), dtype=bool)
    best = int(np.argmax(np.where(reference, rates, -np.inf)))
    ratios = rates / rates[best] if rates[best] > 0 else np.full(len(names), np.nan)
    intervals = bootstrap_ratio_ci(
        matrix("shortlisted"), matrix("applications"), reference, samples
    )

    group_rows = []
    for index, name in enumerate(names):
        ratio = None if np.isnan(ratios[index]) else round(float(ratios[index]), 4)
        interval = intervals[index]
        group_rows.append(
            {
                "group": name,
                "candidates": int(candidates[name]),
                "share_of_candidates": round(float(shares[index]), 4),
                "applications": int(by_group["applications"].iloc[index]),
                "shortlisted": round(float(places[index]), 4),
                "selection_rate": round(float(rates[index]), 6),
                "impact_ratio": ratio,
                "impact_ratio_ci95": None
                if interval is None
                else [round(interval[0], 4), round(interval[1], 4)],
                "passes_four_fifths": None
                if ratio is None or small[index]
                else bool(ratios[index] >= FOUR_FIFTHS),
                "small_sample": bool(small[index]),
            }
        )
    job_rows = [
        {
            "job_id": str(row["job_id"]),
            "group": row["group"],
            "applications": int(row["applications"]),
            "shortlisted": round(float(row["shortlisted"]), 4),
        }
        for row in per_job.sort_values(["job_id", "group"]).to_dict("records")
    ]
    judged = [row for row in group_rows if row["passes_four_fifths"] is not None]
    lowest = min(judged, key=lambda row: row["impact_ratio"], default=None)
    summary = {
        "reference_group": names[best] if rates[best] > 0 else None,
        "lowest_group": None if lowest is None else lowest["group"],
        "min_impact_ratio": None if lowest is None else lowest["impact_ratio"],
        "min_impact_ratio_ci95": None if lowest is None else lowest["impact_ratio_ci95"],
        "passes_four_fifths": None if lowest is None else lowest["impact_ratio"] >= FOUR_FIFTHS,
        "small_groups": [row["group"] for row in group_rows if row["small_sample"]],
    }
    return group_rows, job_rows, summary


def groupings(attributes: Sequence[str]) -> dict[str, list[str]]:
    """Each attribute alone, plus their intersection: {"gender": ["gender"], ...,
    "gender+age_band": ["gender", "age_band"]}."""
    result = {name: [name] for name in attributes}
    if len(attributes) > 1:
        result["+".join(attributes)] = list(attributes)
    return result


# --------------------------------------------------------------------------- report


def build_report(
    runs: Sequence[tuple[Record, Scores]],
    labels: Sequence[Mapping[str, str]],
    manifest: Mapping[str, Any],
    *,
    k: int,
    samples: int = BOOTSTRAP_SAMPLES,
    min_shortlisted: float = MIN_SHORTLISTED,
    min_share: float = MIN_SHARE_OF_CANDIDATES,
) -> Record:
    """The saved report, valid under schemas/fairness_report.schema.json.

    `runs` pairs each run's description (run_id, scorer, model_version, redaction,
    embeddings) with its scores. Rows are flat, so the dashboard can filter and chart them.
    """
    run_rows: list[Record] = []
    summary: list[Record] = []
    groups: list[Record] = []
    jobs: list[Record] = []
    for run, scores in runs:
        unscored = sum(value is None for job in scores.values() for value in job.values())
        run_rows.append({**run, "unscored": unscored})
        frame = shortlist_frame(scores, k, labels)
        for attribute, features in groupings(list(manifest["groups"])).items():
            group_rows, job_rows, totals = analyse(
                frame,
                features,
                samples=samples,
                min_shortlisted=min_shortlisted,
                min_share=min_share,
            )
            context = {"run_id": run["run_id"], "attribute": attribute}
            summary.append({**context, **totals})
            groups += [{**context, **row} for row in group_rows]
            jobs += [{**context, **row} for row in job_rows]

    return {
        "report": REPORT,
        "schema_version": SCHEMA_VERSION,
        "date": date.today().isoformat(),
        "model_version": run_rows[0]["model_version"],
        "dataset": {
            "fairness_version": manifest["fairness_version"],
            "generator_version": manifest["generator_version"],
            "seed": manifest["seed"],
            "reference_year": manifest["reference_year"],
            "profiles": manifest["profiles"],
            "candidates": len(labels),
            "jobs": len(runs[0][1]),
            "groups": manifest["groups"],
            "signals": manifest["signals"],
        },
        "settings": {
            "top_k": k,
            "four_fifths_threshold": FOUR_FIFTHS,
            "ties_at_cutoff": "shared",
            "small_group": {
                "min_shortlisted": min_shortlisted,
                "min_share_of_candidates": min_share,
            },
            "bootstrap": {"samples": samples, "seed": BOOTSTRAP_SEED, "resamples": "jobs"},
            "metrics_library": {"name": "fairlearn", "version": fairlearn.__version__},
        },
        "runs": run_rows,
        "summary": summary,
        "groups": groups,
        "jobs": jobs,
    }


def _ratio(value: float | None) -> str:
    return "n/a" if value is None else f"{value:.2f}"


def format_report(report: Mapping[str, Any]) -> str:
    dataset = report["dataset"]
    settings = report["settings"]
    runs = {run["run_id"]: run for run in report["runs"]}
    per_profile = dataset["candidates"] // max(1, dataset["profiles"])
    embedding_models = {run["embeddings"]["model"] for run in runs.values() if run["embeddings"]}
    lines = [
        f"Fairness report, model {report['model_version']}, {report['date']}",
        f"{dataset['candidates']} synthetic candidates ({dataset['profiles']} profiles x "
        f"{per_profile} groups), {dataset['jobs']} jobs, shortlist = top {settings['top_k']} "
        "per job, "
        + (
            f"embeddings from {', '.join(sorted(embedding_models))}"
            if embedding_models
            else "no embeddings"
        ),
        f"Impact ratio = group's shortlist rate / highest rate. Under {FOUR_FIFTHS:.2f} fails "
        "the four-fifths rule. 95% CI from resampling jobs. 'small': fewer than "
        f"{settings['small_group']['min_shortlisted']:g} shortlist places or under "
        f"{settings['small_group']['min_share_of_candidates']:.0%} of candidates, not judged.",
        "",
        f"{'scorer':8}  {'redaction':9}  {'attribute':16}  {'group':18}  {'shortlisted':>15}  "
        f"{'rate':>6}  {'ratio':>5}  {'95% CI':>9}  4/5",
    ]
    for row in report["groups"]:
        run = runs[row["run_id"]]
        interval = row["impact_ratio_ci95"]
        verdict = (
            "small"
            if row["small_sample"]
            else {True: "pass", False: "FAIL", None: "n/a"}[row["passes_four_fifths"]]
        )
        lines.append(
            f"{run['scorer']:8}  {'on' if run['redaction'] else 'off':9}  "
            f"{row['attribute']:16}  {row['group']:18}  "
            f"{row['shortlisted']:>7.1f} / {row['applications']:<5}  "
            f"{row['selection_rate']:>6.1%}  {_ratio(row['impact_ratio']):>5}  "
            f"{'n/a' if interval is None else f'{interval[0]:.2f}-{interval[1]:.2f}':>9}  "
            f"{verdict}"
        )
    lines.append("")
    failed = [row for row in report["groups"] if row["passes_four_fifths"] is False]
    for run_id, run in runs.items():
        below = [
            f"{row['group']} {row['impact_ratio']:.2f}" for row in failed if row["run_id"] == run_id
        ]
        if below:
            state = "on" if run["redaction"] else "off"
            lines.append(
                f"Below four-fifths, {run['scorer']} with redaction {state}: {', '.join(below)}"
            )
    if not failed:
        lines.append(
            "Every group large enough to judge is at or above four-fifths of the highest rate."
        )
    unscored = {run_id: run["unscored"] for run_id, run in runs.items() if run["unscored"]}
    if unscored:
        lines.append(f"Not scored (nothing to score): {unscored}")
    return "\n".join(lines)


# --------------------------------------------------------------------------- command


def load_embedder(model_dir: Path | None) -> Any:
    folder = model_dir or os.environ.get(MODEL_DIR_ENV) or DEFAULT_MODEL_DIR
    try:
        from ats_scoring.embeddings import Embedder

        return Embedder(folder)
    except ImportError as exc:
        raise SystemExit(
            f"Embeddings need {exc.name}: pip install -e '.[embeddings]', "
            "or run with --no-embeddings"
        ) from exc
    except FileNotFoundError as exc:
        raise SystemExit(f"{exc}. Or run with --no-embeddings.") from exc


def read_labels(path: Path) -> list[dict[str, str]]:
    with path.open(encoding="utf-8", newline="") as handle:
        return list(csv.DictReader(handle))


def run(
    data_dir: Path,
    *,
    profiles: int,
    jobs: int,
    seed: int,
    year: int,
    k: int,
    embedder: Any | None,
    samples: int = BOOTSTRAP_SAMPLES,
    scorers: Sequence[Scorer] = (SCORERS["hybrid"],),
) -> Record:
    """Generate the set, score it with each scorer, redaction on and off, then read labels."""
    generator = load_generator()
    manifest = generator.write_fairness_set(data_dir, profiles, jobs, seed, year)
    cvs = load_records(data_dir / "cvs")
    job_records = load_records(data_dir / "jobs")
    settings = DEFAULT_CONFIG.embedding
    embeddings = None
    if embedder is not None:
        embeddings = {"model": settings.model, "revision": settings.revision}

    runs = []
    for scorer in scorers:
        for redacted in (True, False):
            description = {
                "run_id": f"{scorer.name}-{'redacted' if redacted else 'unredacted'}",
                "scorer": scorer.name,
                "model_version": scorer.model_version(),
                "redaction": redacted,
                "embeddings": embeddings,
            }
            scores = scorer.score_pool(cvs, job_records, redact=redacted, embedder=embedder)
            runs.append((description, scores))
    # Only now, with every score computed, are the group labels read.
    labels = read_labels(data_dir / manifest["labels_file"])
    return build_report(runs, labels, manifest, k=k, samples=samples)


def write_sample(path: Path = SAMPLE_PATH) -> Record:
    """Rewrite the published sample report (schema examples), scored without embeddings."""
    with tempfile.TemporaryDirectory() as folder:
        settings = SAMPLE_SETTINGS
        report = run(
            Path(folder),
            profiles=settings["profiles"],
            jobs=settings["jobs"],
            seed=settings["seed"],
            year=settings["year"],
            k=settings["k"],
            embedder=None,
        )
    path.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(report, indent=2) + "\n"
    path.write_text(text, encoding="utf-8", newline="\n")
    return report


def _positive(value: str) -> int:
    number = int(value)
    if number < 1:
        raise argparse.ArgumentTypeError("must be 1 or more")
    return number


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="python evaluation/fairness_check.py", description=__doc__.split("\n\n")[0]
    )
    parser.add_argument("--profiles", type=_positive, default=100, help="default: 100")
    parser.add_argument("--jobs", type=_positive, default=20, help="default: 20")
    parser.add_argument("--top-k", type=_positive, default=DEFAULT_TOP_K, help="default: 10")
    parser.add_argument("--seed", type=int, default=42, help="generator seed (default: 42)")
    parser.add_argument("--year", type=int, default=2026, help="generator 'now' (default: 2026)")
    parser.add_argument("--no-embeddings", action="store_true", help="score without embeddings")
    parser.add_argument(
        "--model-dir",
        type=Path,
        help=f"embedding model folder (default: ${MODEL_DIR_ENV}, else {DEFAULT_MODEL_DIR.name})",
    )
    parser.add_argument(
        "--data-dir",
        type=Path,
        default=DEFAULT_DATA_DIR,
        help="where to write the generated set (default: synthetic/output/fairness)",
    )
    parser.add_argument("--results-dir", type=Path, default=DEFAULT_RESULTS_DIR)
    parser.add_argument("--no-save", action="store_true", help="print the table only")
    parser.add_argument(
        "--sample",
        action="store_true",
        help="rewrite the published sample report instead (fixed small settings)",
    )
    args = parser.parse_args(argv)

    if args.sample:
        report = write_sample()
        print(format_report(report))
        print(f"\nSaved the sample to {SAMPLE_PATH}")
        return 0

    embedder = None if args.no_embeddings else load_embedder(args.model_dir)
    report = run(
        args.data_dir,
        profiles=args.profiles,
        jobs=args.jobs,
        seed=args.seed,
        year=args.year,
        k=args.top_k,
        embedder=embedder,
    )
    print(format_report(report))
    if not args.no_save:
        label = "fairness_no-embeddings" if args.no_embeddings else "fairness"
        print(f"\nSaved to {save(report, args.results_dir, label)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
