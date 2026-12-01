"""Shortlist rates by synthetic group, with redaction on and off (L-23).

    python evaluation/fairness_check.py
    python evaluation/fairness_check.py --no-embeddings --top-k 5

Generates the fairness set with the L-5 generator (synthetic/generate.py --fairness): each
qualification profile written once per synthetic group, with the group labels in a separate
file. Scores every candidate against every job with redaction on, then off, takes the top k
of each job as its shortlist, and compares the groups' shortlist rates, with the four-fifths
rule as a yardstick. Prints a table and saves
evaluation/results/<date>_<model version>_fairness.json.

The scorer gets the parsed-CV fields the backend stores and nothing else. The group labels
are read only after all scoring is done. What the result can and cannot show:
docs/ml/fairness-check.md.

Needs the generator's packages (pip install -r synthetic/requirements.txt) and, without
--no-embeddings, the [embeddings] extra and the downloaded model.
"""

import argparse
import csv
import importlib.util
import os
import sys
from collections.abc import Iterator, Mapping, Sequence
from contextlib import contextmanager
from datetime import date
from pathlib import Path
from types import ModuleType
from typing import Any
from unittest.mock import patch

import numpy as np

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

FORMAT_VERSION = 1
FOUR_FIFTHS = 0.8
DEFAULT_TOP_K = 10
BOOTSTRAP_SAMPLES = 1000
BOOTSTRAP_SEED = 0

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
        raise SystemExit(
            f"The generator needs {exc.name}: pip install -r synthetic/requirements.txt"
        ) from exc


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
    """Score every CV against every job. Takes no group labels.

    Each CV goes through parsed_cv(), so only the stored parsed-CV fields reach the scorer.
    Like the backend, the candidate's full name is passed as an additional name to remove.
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

    scores: Scores = {}
    with redaction(redact):
        for job_id in job_ids:
            results = scoring.score_batch(
                job_fields[job_id],
                inputs,
                candidate_embeddings=candidate_vectors,
                job_embedding=job_vectors.get(job_id),
                additional_names=names,
            )
            scores[job_id] = {
                candidate_id: None if result is None else float(result["total"])
                for candidate_id, result in zip(candidate_ids, results, strict=True)
            }
    return scores


# --------------------------------------------------------------------------- metrics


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


def impact_ratios(rates: Sequence[float]) -> list[float | None]:
    """Each rate divided by the highest one. None for all when no group was shortlisted."""
    best = max(rates, default=0.0)
    return [rate / best if best > 0 else None for rate in rates]


def bootstrap_ratio_ci(
    shortlisted: np.ndarray,
    applications: np.ndarray,
    samples: int = BOOTSTRAP_SAMPLES,
    seed: int = BOOTSTRAP_SEED,
) -> list[tuple[float, float] | None]:
    """95% interval of each group's impact ratio, resampling jobs with replacement.

    `shortlisted` and `applications` are jobs x groups. Shows how much the ratios move with
    the choice of jobs; it does not cover what the synthetic design leaves out.
    """
    if samples <= 0 or shortlisted.shape[0] == 0:
        return [None] * shortlisted.shape[1]
    rng = np.random.default_rng(seed)
    picks = rng.integers(0, shortlisted.shape[0], size=(samples, shortlisted.shape[0]))
    rates = shortlisted[picks].sum(axis=1) / applications[picks].sum(axis=1)
    best = rates.max(axis=1, keepdims=True)
    valid = best[:, 0] > 0
    if not valid.any():
        return [None] * shortlisted.shape[1]
    ratios = rates[valid] / best[valid]
    low, high = np.percentile(ratios, [2.5, 97.5], axis=0)
    return [(float(lo), float(hi)) for lo, hi in zip(low, high, strict=True)]


def group_attributes(
    labels: Sequence[Mapping[str, str]], attributes: Sequence[str]
) -> dict[str, dict[str, str]]:
    """{attribute: {candidate_id: group}}, plus the intersection of all attributes."""
    result = {name: {row["candidate_id"]: row[name] for row in labels} for name in attributes}
    if len(attributes) > 1:
        result["+".join(attributes)] = {
            row["candidate_id"]: "+".join(row[name] for name in attributes) for row in labels
        }
    return result


def analyse(
    scores: Scores,
    groups: Mapping[str, str],
    k: int,
    samples: int = BOOTSTRAP_SAMPLES,
) -> tuple[list[Record], list[Record]]:
    """Shortlist rates and impact ratios for one attribute: (group rows, job rows)."""
    job_ids = sorted(scores)
    names = sorted(set(groups.values()))
    shortlisted = np.zeros((len(job_ids), len(names)))
    applications = np.zeros((len(job_ids), len(names)))
    for row, job_id in enumerate(job_ids):
        for candidate_id, share in shortlist(scores[job_id], k).items():
            column = names.index(groups[candidate_id])
            shortlisted[row, column] += share
            applications[row, column] += 1

    totals = shortlisted.sum(axis=0)
    counts = applications.sum(axis=0)
    rates = [
        float(total / count) if count else 0.0 for total, count in zip(totals, counts, strict=True)
    ]
    ratios = impact_ratios(rates)
    intervals = bootstrap_ratio_ci(shortlisted, applications, samples)
    candidates = {name: sum(1 for value in groups.values() if value == name) for name in names}
    group_rows = [
        {
            "group": name,
            "candidates": candidates[name],
            "applications": int(counts[index]),
            "shortlisted": round(float(totals[index]), 4),
            "selection_rate": round(rates[index], 6),
            "impact_ratio": None if ratios[index] is None else round(ratios[index], 4),
            "impact_ratio_ci95": None
            if intervals[index] is None
            else [round(intervals[index][0], 4), round(intervals[index][1], 4)],
            "passes_four_fifths": None if ratios[index] is None else ratios[index] >= FOUR_FIFTHS,
        }
        for index, name in enumerate(names)
    ]
    job_rows = [
        {
            "job_id": job_id,
            "group": name,
            "applications": int(applications[row, column]),
            "shortlisted": round(float(shortlisted[row, column]), 4),
        }
        for row, job_id in enumerate(job_ids)
        for column, name in enumerate(names)
    ]
    return group_rows, job_rows


# --------------------------------------------------------------------------- report


def build_report(
    runs: Mapping[bool, Scores],
    labels: Sequence[Mapping[str, str]],
    manifest: Mapping[str, Any],
    *,
    k: int,
    embeddings: Mapping[str, str] | None,
    samples: int = BOOTSTRAP_SAMPLES,
) -> Record:
    """The saved result. Rows are flat so the dashboard can filter and chart them directly."""
    attributes = group_attributes(labels, list(manifest["groups"]))
    groups: list[Record] = []
    jobs: list[Record] = []
    summary: list[Record] = []
    for redacted, scores in runs.items():
        for attribute, membership in attributes.items():
            group_rows, job_rows = analyse(scores, membership, k, samples)
            context = {"redaction": redacted, "attribute": attribute}
            groups += [{**context, **row} for row in group_rows]
            jobs += [{**context, **row} for row in job_rows]
            rated = [row for row in group_rows if row["impact_ratio"] is not None]
            lowest = min(rated, key=lambda row: row["impact_ratio"], default=None)
            summary.append(
                {
                    **context,
                    "lowest_group": None if lowest is None else lowest["group"],
                    "min_impact_ratio": None if lowest is None else lowest["impact_ratio"],
                    "min_impact_ratio_ci95": None
                    if lowest is None
                    else lowest["impact_ratio_ci95"],
                    "passes_four_fifths": None
                    if lowest is None
                    else lowest["impact_ratio"] >= FOUR_FIFTHS,
                }
            )

    any_scores = next(iter(runs.values()))
    return {
        "report": "fairness_check",
        "format_version": FORMAT_VERSION,
        "date": date.today().isoformat(),
        "model_version": get_model_version(),
        "embeddings": None if embeddings is None else dict(embeddings),
        "dataset": {
            "fairness_version": manifest["fairness_version"],
            "generator_version": manifest["generator_version"],
            "seed": manifest["seed"],
            "reference_year": manifest["reference_year"],
            "profiles": manifest["profiles"],
            "candidates": len(labels),
            "jobs": len(any_scores),
            "groups": manifest["groups"],
            "signals": manifest["signals"],
        },
        "settings": {
            "top_k": k,
            "four_fifths_threshold": FOUR_FIFTHS,
            "ties_at_cutoff": "shared",
            "bootstrap": {"samples": samples, "seed": BOOTSTRAP_SEED, "resamples": "jobs"},
        },
        "unscored": {
            ("redaction_on" if redacted else "redaction_off"): sum(
                value is None for job in scores.values() for value in job.values()
            )
            for redacted, scores in runs.items()
        },
        "summary": summary,
        "groups": groups,
        "jobs": jobs,
    }


def _ratio(value: float | None) -> str:
    return "n/a" if value is None else f"{value:.2f}"


def format_report(report: Mapping[str, Any]) -> str:
    dataset = report["dataset"]
    embeddings = report["embeddings"]
    per_profile = dataset["candidates"] // max(1, dataset["profiles"])
    lines = [
        f"Fairness check, model {report['model_version']}, {report['date']}",
        f"{dataset['candidates']} synthetic candidates ({dataset['profiles']} profiles x "
        f"{per_profile} groups), {dataset['jobs']} jobs, shortlist = top "
        f"{report['settings']['top_k']} per job, "
        + (f"embeddings from {embeddings['model']}" if embeddings else "no embeddings"),
        f"Impact ratio = group's shortlist rate / highest rate. Under {FOUR_FIFTHS:.2f} fails "
        "the four-fifths rule. 95% CI from resampling jobs.",
        "",
        f"{'redaction':9}  {'attribute':16}  {'group':18}  {'shortlisted':>15}  {'rate':>6}  "
        f"{'ratio':>5}  {'95% CI':>9}  4/5",
    ]
    for row in report["groups"]:
        interval = row["impact_ratio_ci95"]
        verdict = {True: "pass", False: "FAIL", None: "n/a"}[row["passes_four_fifths"]]
        lines.append(
            f"{'on' if row['redaction'] else 'off':9}  {row['attribute']:16}  {row['group']:18}  "
            f"{row['shortlisted']:>7.1f} / {row['applications']:<5}  "
            f"{row['selection_rate']:>6.1%}  {_ratio(row['impact_ratio']):>5}  "
            f"{'n/a' if interval is None else f'{interval[0]:.2f}-{interval[1]:.2f}':>9}  "
            f"{verdict}"
        )
    failed = [row for row in report["groups"] if row["passes_four_fifths"] is False]
    lines.append("")
    if failed:
        for redacted in (True, False):
            below = [
                f"{row['group']} {row['impact_ratio']:.2f}"
                for row in failed
                if row["redaction"] == redacted
            ]
            if below:
                state = "on" if redacted else "off"
                lines.append(f"Below four-fifths with redaction {state}: {', '.join(below)}")
    else:
        lines.append("Every group is at or above four-fifths of the highest rate.")
    unscored = {key: value for key, value in report["unscored"].items() if value}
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
) -> Record:
    """Generate the set, score it with redaction on and off, then read the labels."""
    generator = load_generator()
    manifest = generator.write_fairness_set(data_dir, profiles, jobs, seed, year)
    cvs = load_records(data_dir / "cvs")
    job_records = load_records(data_dir / "jobs")
    runs = {
        redacted: score_pool(cvs, job_records, redact=redacted, embedder=embedder)
        for redacted in (True, False)
    }
    # Only now, with every score computed, are the group labels read.
    labels = read_labels(data_dir / manifest["labels_file"])
    settings = DEFAULT_CONFIG.embedding
    embeddings = None
    if embedder is not None:
        embeddings = {"model": settings.model, "revision": settings.revision}
    return build_report(runs, labels, manifest, k=k, embeddings=embeddings, samples=samples)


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
    args = parser.parse_args(argv)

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
