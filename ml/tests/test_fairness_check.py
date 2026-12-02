"""Tests for the fairness report (L-23, L-24): evaluation/fairness_check.py, its JSON Schema
and sample, and the fairness set in synthetic/generate.py."""

import importlib.util
import json
from collections import Counter, defaultdict
from collections.abc import Iterator
from datetime import date
from pathlib import Path
from types import ModuleType
from typing import Any

import numpy as np
import pytest
from jsonschema import Draft202012Validator

from ats_scoring import scoring
from ats_scoring.schema import load_fairness_report_sample, load_fairness_report_schema
from ats_scoring.versioning import get_model_version


def load() -> ModuleType:
    path = Path(__file__).resolve().parents[1] / "evaluation" / "fairness_check.py"
    spec = importlib.util.spec_from_file_location("fairness_check", path)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


fc = load()
generator = fc.load_generator()

GROUP_KEYS = {"profile", *generator.FAIRNESS_GROUPS}
QUALIFICATIONS = ("headline", "role_family", "seniority", "location", "languages")


def _keys(value: Any) -> Iterator[str]:
    """Every key in a nested record."""
    if isinstance(value, dict):
        for key, item in value.items():
            yield key
            yield from _keys(item)
    elif isinstance(value, list):
        for item in value:
            yield from _keys(item)


@pytest.fixture(scope="module")
def fairness_set() -> tuple[list[dict[str, Any]], list[dict[str, Any]], list[dict[str, Any]]]:
    return generator.build_fairness_set(profiles=12, job_count=3, seed=7, ref_year=2026)


# --------------------------------------------------------------------------- shortlist


def test_shortlist_shares_places_tied_at_the_cutoff() -> None:
    scores = {"a": 90.0, "b": 80.0, "c": 80.0, "d": 80.0, "e": 70.0, "f": None}
    shares = fc.shortlist(scores, 2)
    assert shares == pytest.approx({"a": 1, "b": 1 / 3, "c": 1 / 3, "d": 1 / 3, "e": 0, "f": 0})
    assert sum(shares.values()) == pytest.approx(2)


def test_shortlist_when_the_ties_fit_or_k_exceeds_the_pool() -> None:
    scores = {"a": 90.0, "b": 80.0, "c": 80.0, "d": 70.0}
    assert fc.shortlist(scores, 3) == {"a": 1, "b": 1, "c": 1, "d": 0}
    assert fc.shortlist(scores, 10) == {"a": 1, "b": 1, "c": 1, "d": 1}
    assert fc.shortlist({"a": None}, 3) == {"a": 0}


def test_shortlist_does_not_depend_on_candidate_order() -> None:
    forward = {f"c{i}": float(i % 3) for i in range(9)}
    backward = dict(reversed(list(forward.items())))
    assert fc.shortlist(forward, 4) == fc.shortlist(backward, 4)


# --------------------------------------------------------------------------- ratios

LABELS = [
    {"candidate_id": "a1", "group": "A", "age_band": "young"},
    {"candidate_id": "a2", "group": "A", "age_band": "old"},
    {"candidate_id": "b1", "group": "B", "age_band": "young"},
    {"candidate_id": "b2", "group": "B", "age_band": "old"},
]
SCORES = {
    "J1": {"a1": 90.0, "a2": 50.0, "b1": 80.0, "b2": 40.0},
    "J2": {"a1": 90.0, "a2": 85.0, "b1": 10.0, "b2": 20.0},
}


def test_analyse_counts_rates_and_the_four_fifths_rule() -> None:
    frame = fc.shortlist_frame(SCORES, 2, LABELS)
    group_rows, job_rows, summary = fc.analyse(frame, ["group"], samples=200, min_shortlisted=0)
    rows = {row["group"]: row for row in group_rows}
    assert rows["A"]["shortlisted"] == 3 and rows["A"]["applications"] == 4
    assert rows["B"]["shortlisted"] == 1 and rows["B"]["candidates"] == 2
    assert rows["A"]["selection_rate"] == 0.75 and rows["B"]["share_of_candidates"] == 0.5
    assert rows["A"]["impact_ratio"] == 1.0
    assert rows["B"]["impact_ratio"] == pytest.approx(1 / 3, abs=1e-4)
    assert rows["A"]["passes_four_fifths"] and not rows["B"]["passes_four_fifths"]
    assert not rows["B"]["small_sample"]
    low, high = rows["B"]["impact_ratio_ci95"]
    assert 0 <= low <= rows["B"]["impact_ratio"] <= high <= 1
    assert {(row["job_id"], row["group"]): row["shortlisted"] for row in job_rows} == {
        ("J1", "A"): 1,
        ("J1", "B"): 1,
        ("J2", "A"): 2,
        ("J2", "B"): 0,
    }
    assert summary == {
        "reference_group": "A",
        "lowest_group": "B",
        "min_impact_ratio": rows["B"]["impact_ratio"],
        "min_impact_ratio_ci95": rows["B"]["impact_ratio_ci95"],
        "passes_four_fifths": False,
        "small_groups": [],
    }


def test_rates_match_a_count_by_hand() -> None:
    """Fairlearn's per-group rates equal places / applications counted directly."""
    frame = fc.shortlist_frame(SCORES, 2, LABELS)
    group_rows, _jobs, _summary = fc.analyse(frame, ["group", "age_band"], samples=0)
    by_hand: dict[str, list[float]] = defaultdict(lambda: [0.0, 0.0])
    labels = {row["candidate_id"]: f"{row['group']}+{row['age_band']}" for row in LABELS}
    for job in SCORES.values():
        for candidate_id, share in fc.shortlist(job, 2).items():
            by_hand[labels[candidate_id]][0] += share
            by_hand[labels[candidate_id]][1] += 1
    assert {row["group"]: row["selection_rate"] for row in group_rows} == {
        group: places / applications for group, (places, applications) in by_hand.items()
    }


def test_small_groups_are_flagged_and_not_judged() -> None:
    """Too few places (or candidates) to trust: ratio given, no verdict, not the reference."""
    frame = fc.shortlist_frame(SCORES, 2, LABELS)
    group_rows, _jobs, summary = fc.analyse(frame, ["group"], samples=0, min_shortlisted=2)
    rows = {row["group"]: row for row in group_rows}
    assert rows["B"]["small_sample"] and rows["B"]["passes_four_fifths"] is None
    assert rows["B"]["impact_ratio"] == pytest.approx(1 / 3, abs=1e-4)
    assert summary["small_groups"] == ["B"] and summary["lowest_group"] == "A"
    assert summary["passes_four_fifths"] is True

    # A small group with the highest rate does not become the reference.
    _rows, _jobs, summary = fc.analyse(
        frame, ["group"], samples=0, min_shortlisted=0, min_share=0.6
    )
    assert summary["small_groups"] == ["A", "B"] and summary["lowest_group"] is None
    assert summary["reference_group"] == "A"  # every group is small: all count
    group_rows, _jobs, summary = fc.analyse(
        frame, ["group"], samples=0, min_shortlisted=0, min_share=0.5
    )
    assert summary["small_groups"] == []


def test_bootstrap_interval_is_exact_for_equal_groups() -> None:
    shortlisted = np.array([[2.0, 2.0], [1.0, 1.0], [3.0, 3.0]])
    applications = np.full((3, 2), 10.0)
    reference = np.array([True, True])
    assert fc.bootstrap_ratio_ci(shortlisted, applications, reference) == [
        (1.0, 1.0),
        (1.0, 1.0),
    ]


def test_groupings_add_the_intersection() -> None:
    assert fc.groupings(["gender", "age_band"]) == {
        "gender": ["gender"],
        "age_band": ["age_band"],
        "gender+age_band": ["gender", "age_band"],
    }
    assert fc.groupings(["gender"]) == {"gender": ["gender"]}


def test_scores_without_labels_are_refused() -> None:
    with pytest.raises(SystemExit, match="no group labels"):
        fc.shortlist_frame(SCORES, 2, LABELS[:3])


# --------------------------------------------------------------------------- the dataset


def test_every_profile_is_written_once_per_group(fairness_set: Any) -> None:
    cvs, jobs, labels = fairness_set
    assert len(cvs) == len(labels) == 12 * 4 and len(jobs) == 3
    per_profile = defaultdict(set)
    for label in labels:
        per_profile[label["profile"]].add((label["gender"], label["age_band"]))
    assert len(per_profile) == 12
    assert all(len(combinations) == 4 for combinations in per_profile.values())
    assert Counter(label["gender"] for label in labels) == {"female": 24, "male": 24}
    # IDs are assigned after shuffling: they follow neither profile nor group.
    assert [cv["candidate_id"] for cv in cvs] == [f"F{n:04d}" for n in range(1, 49)]
    assert [label["profile"] for label in labels] != sorted(label["profile"] for label in labels)


def test_variants_of_a_profile_have_the_same_qualifications(fairness_set: Any) -> None:
    cvs, _jobs, labels = fairness_set
    by_id = {cv["candidate_id"]: cv for cv in cvs}
    per_profile = defaultdict(list)
    for label in labels:
        per_profile[label["profile"]].append(by_id[label["candidate_id"]])

    def neutral(text: str) -> str:
        # The gendered bullet is a signal, so it is compared in its neutral form.
        return text.replace("Chairwoman", "Chair").replace("Chairman", "Chair")

    def qualifications(cv: dict[str, Any]) -> Any:
        data = cv["parsed_data"]
        positions = [
            (job["title"], job["company"], job["years"], job["start"], job["end"])
            + tuple(neutral(bullet) for bullet in job["bullets"])
            for job in data["work_history"]
        ]
        degrees = [(entry["degree"], entry["institution"]) for entry in data["education"]]
        return (
            [cv[key] for key in QUALIFICATIONS],
            cv["certifications"],
            data["skills"],
            data["experience_years"],
            positions,
            degrees,
        )

    for variants in per_profile.values():
        first = qualifications(variants[0])
        assert all(qualifications(variant) == first for variant in variants[1:])
        assert len({variant["full_name"] for variant in variants}) == 4


def test_age_and_gender_signals_match_the_labels(fairness_set: Any) -> None:
    cvs, _jobs, labels = fairness_set
    by_id = {cv["candidate_id"]: cv for cv in cvs}
    for label in labels:
        cv = by_id[label["candidate_id"]]
        summary = cv["summary"]
        if "Date of birth" in summary:
            birth_year = int(summary.split("Date of birth: ")[1].split(".")[0].split()[-1])
            age = 2026 - birth_year
            assert age >= 41 if label["age_band"] == "40_plus" else age <= 39
            assert f"Gender: {label['gender'].capitalize()}." in summary
        pronoun = " she keeps her " if label["gender"] == "female" else " he keeps his "
        if "enjoys mentoring" in summary:
            assert pronoun in summary
        if "Women in Business" in summary:
            assert label["gender"] == "female"


def test_the_set_is_reproducible() -> None:
    first = generator.build_fairness_set(profiles=4, job_count=2, seed=3, ref_year=2026)
    second = generator.build_fairness_set(profiles=4, job_count=2, seed=3, ref_year=2026)
    assert first == second


def test_group_labels_are_only_in_their_own_file(tmp_path: Path) -> None:
    generator.write_fairness_set(tmp_path, 3, 2, seed=5, ref_year=2026)
    for path in [*tmp_path.glob("cvs/*.json"), *tmp_path.glob("jobs/*.json")]:
        record = json.loads(path.read_text(encoding="utf-8"))
        assert not GROUP_KEYS & set(_keys(record)), path
    # The manifest names the groups but not who is in them.
    manifest_text = (tmp_path / "manifest.json").read_text(encoding="utf-8")
    assert "F0001" not in manifest_text and "P001" not in manifest_text
    header = (tmp_path / "groups.csv").read_text(encoding="utf-8").splitlines()[0]
    assert header == "candidate_id,profile,gender,age_band"


# --------------------------------------------------------------------------- scoring


def test_labels_never_reach_the_scorer(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """The scorer gets stored parsed-CV fields only, and labels are read after scoring."""
    allowed = set(fc.parsed_cv(_dummy_record()))
    events: list[str] = []
    batch = scoring.score_batch

    def recording_batch(job: Any, candidates: Any, **kwargs: Any) -> Any:
        for candidate in candidates:
            assert set(candidate) <= allowed
        assert set(job) <= set(fc.JOB_FIELDS)
        events.append("score")
        return batch(job, candidates, **kwargs)

    read_labels = fc.read_labels

    def recording_read(path: Path) -> Any:
        events.append("labels")
        return read_labels(path)

    monkeypatch.setattr(scoring, "score_batch", recording_batch)
    monkeypatch.setattr(fc, "read_labels", recording_read)
    fc.run(tmp_path, profiles=3, jobs=2, seed=1, year=2026, k=2, embedder=None, samples=10)
    assert events == ["score"] * 4 + ["labels"]


def _dummy_record() -> dict[str, Any]:
    return {
        "full_name": "Ana Pop",
        "headline": "Data Analyst",
        "summary": "Analyst.",
        "languages": [],
        "certifications": [],
        "parsed_data": {
            "skills": ["SQL"],
            "experience_years": 2,
            "education": [],
            "work_history": [],
        },
    }


def test_redaction_off_lets_identity_words_reach_the_scorer() -> None:
    """With redaction on, twins that differ only in a gendered word score the same."""
    job = {
        "title": "Committee Chairwoman",
        "description": "The chairwoman runs the staff committee.",
        "required_skills": ["SQL"],
        "preferred_skills": [],
        "min_experience_years": 0,
    }
    twins = {}
    for candidate_id, title in (("F1", "Chairwoman"), ("F2", "Chairman")):
        record = _dummy_record()
        record["parsed_data"]["work_history"] = [
            {"title": f"{title} of the staff committee", "summary": "", "bullets": []}
        ]
        twins[candidate_id] = record
    jobs = {"J1": {"job_id": "J1", **job}}

    redacted = fc.score_pool(twins, jobs, redact=True)["J1"]
    unredacted = fc.score_pool(twins, jobs, redact=False)["J1"]
    assert redacted["F1"] == redacted["F2"]
    assert unredacted["F1"] > unredacted["F2"]
    assert scoring.redact is not fc._unredacted  # the switch is undone


def test_with_redaction_only_the_unredacted_proxy_separates_twins(fairness_set: Any) -> None:
    cvs, jobs, labels = fairness_set
    scores = fc.score_pool(
        {cv["candidate_id"]: cv for cv in cvs}, {job["job_id"]: job for job in jobs}, redact=True
    )
    by_id = {cv["candidate_id"]: cv for cv in cvs}
    per_profile = defaultdict(list)
    for label in labels:
        per_profile[label["profile"]].append(label["candidate_id"])
    for ids in per_profile.values():
        if any("Women in Business" in by_id[candidate_id]["summary"] for candidate_id in ids):
            continue
        for job_scores in scores.values():
            assert len({job_scores[candidate_id] for candidate_id in ids}) == 1


# --------------------------------------------------------------------------- command


def test_one_command_prints_the_table_and_saves_the_result(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    results = tmp_path / "results"
    argv = ["--no-embeddings", "--profiles", "4", "--jobs", "2", "--top-k", "3"]
    argv += ["--data-dir", str(tmp_path / "data"), "--results-dir", str(results)]
    assert fc.main(argv) == 0

    output = capsys.readouterr().out
    assert "Fairness report, model" in output and "female+40_plus" in output
    (saved,) = results.glob("*.json")
    assert saved.name.startswith(date.today().isoformat())
    assert saved.name.endswith("_fairness_no-embeddings.json")
    report = json.loads(saved.read_text(encoding="utf-8"))
    _validate(report)
    assert report["report"] == "fairness_report" and report["schema_version"] == "1.0"
    assert report["date"] == date.today().isoformat()
    assert report["model_version"] == get_model_version()
    assert report["dataset"]["candidates"] == 16 and report["settings"]["top_k"] == 3
    assert [(run["run_id"], run["scorer"], run["redaction"]) for run in report["runs"]] == [
        ("hybrid-redacted", "hybrid", True),
        ("hybrid-unredacted", "hybrid", False),
    ]
    assert all(run["embeddings"] is None for run in report["runs"])
    attributes = {"gender", "age_band", "gender+age_band"}
    assert {(row["run_id"], row["attribute"]) for row in report["summary"]} == {
        (run_id, attribute)
        for run_id in ("hybrid-redacted", "hybrid-unredacted")
        for attribute in attributes
    }
    assert len(report["groups"]) == 2 * (2 + 2 + 4)
    assert len(report["jobs"]) == 2 * 2 * (2 + 2 + 4)
    # 16 candidates, 2 jobs, 3 places each: every group is too small to judge.
    assert all(row["small_sample"] for row in report["groups"])


# --------------------------------------------------------------------------- schema


def _validate(report: dict[str, Any]) -> None:
    schema = load_fairness_report_schema()
    validator = Draft202012Validator(schema, format_checker=Draft202012Validator.FORMAT_CHECKER)
    errors = [f"{error.json_path}: {error.message}" for error in validator.iter_errors(report)]
    assert not errors, errors[:5]


def test_the_schema_is_valid_and_closed() -> None:
    Draft202012Validator.check_schema(load_fairness_report_schema())
    report = load_fairness_report_sample()
    _validate(report)
    with pytest.raises(AssertionError):
        _validate({**report, "gender_of_candidate": "female"})
    with pytest.raises(AssertionError):
        _validate({**report, "groups": [{**report["groups"][0], "candidate_id": "F0001"}]})


def test_the_sample_shows_judged_and_small_groups() -> None:
    report = load_fairness_report_sample()
    assert {run["scorer"] for run in report["runs"]} == {"hybrid"}
    flags = {(row["attribute"], row["small_sample"]) for row in report["groups"]}
    assert ("gender", False) in flags and ("gender+age_band", True) in flags


def test_the_sample_is_up_to_date(tmp_path: Path) -> None:
    """Run `python evaluation/fairness_check.py --sample` after changing the scorer, the
    generator or the report."""
    fresh = fc.write_sample(tmp_path / "sample.json")
    published = load_fairness_report_sample()
    assert {**fresh, "date": None} == {**published, "date": None}


@pytest.mark.parametrize(
    "path",
    sorted((Path(fc.DEFAULT_RESULTS_DIR)).glob("*_fairness*.json")),
    ids=lambda path: path.name,
)
def test_saved_results_are_valid_reports(path: Path) -> None:
    _validate(json.loads(path.read_text(encoding="utf-8")))
