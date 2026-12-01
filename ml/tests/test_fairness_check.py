"""Tests for the shortlist-rate check by synthetic group (L-23): evaluation/fairness_check.py
and the fairness set in synthetic/generate.py."""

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

from ats_scoring import scoring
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


def test_impact_ratios_compare_with_the_highest_rate() -> None:
    assert fc.impact_ratios([0.10, 0.05, 0.08]) == pytest.approx([1.0, 0.5, 0.8])
    assert fc.impact_ratios([0.0, 0.0]) == [None, None]


def test_analyse_counts_rates_and_the_four_fifths_rule() -> None:
    groups = {"a1": "A", "a2": "A", "b1": "B", "b2": "B"}
    scores = {
        "J1": {"a1": 90.0, "a2": 50.0, "b1": 80.0, "b2": 40.0},
        "J2": {"a1": 90.0, "a2": 85.0, "b1": 10.0, "b2": 20.0},
    }
    group_rows, job_rows = fc.analyse(scores, groups, k=2, samples=200)
    rows = {row["group"]: row for row in group_rows}
    assert rows["A"]["shortlisted"] == 3 and rows["A"]["applications"] == 4
    assert rows["B"]["shortlisted"] == 1 and rows["B"]["candidates"] == 2
    assert rows["A"]["impact_ratio"] == 1.0
    assert rows["B"]["impact_ratio"] == pytest.approx(1 / 3, abs=1e-4)
    assert rows["A"]["passes_four_fifths"] and not rows["B"]["passes_four_fifths"]
    low, high = rows["B"]["impact_ratio_ci95"]
    assert 0 <= low <= rows["B"]["impact_ratio"] <= high <= 1
    assert {(row["job_id"], row["group"]): row["shortlisted"] for row in job_rows} == {
        ("J1", "A"): 1,
        ("J1", "B"): 1,
        ("J2", "A"): 2,
        ("J2", "B"): 0,
    }


def test_bootstrap_interval_is_exact_for_equal_groups() -> None:
    shortlisted = np.array([[2.0, 2.0], [1.0, 1.0], [3.0, 3.0]])
    applications = np.full((3, 2), 10.0)
    assert fc.bootstrap_ratio_ci(shortlisted, applications) == [(1.0, 1.0), (1.0, 1.0)]


def test_group_attributes_add_the_intersection() -> None:
    labels = [{"candidate_id": "F1", "profile": "P1", "gender": "female", "age_band": "40_plus"}]
    assert fc.group_attributes(labels, ["gender", "age_band"]) == {
        "gender": {"F1": "female"},
        "age_band": {"F1": "40_plus"},
        "gender+age_band": {"F1": "female+40_plus"},
    }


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
    assert "Fairness check, model" in output and "female+40_plus" in output
    (saved,) = results.glob("*.json")
    assert saved.name.startswith(date.today().isoformat())
    assert saved.name.endswith("_fairness_no-embeddings.json")
    report = json.loads(saved.read_text(encoding="utf-8"))
    assert report["report"] == "fairness_check" and report["format_version"] == 1
    assert report["date"] == date.today().isoformat()
    assert report["model_version"] == get_model_version()
    assert report["embeddings"] is None
    assert report["dataset"]["candidates"] == 16 and report["settings"]["top_k"] == 3
    attributes = {"gender", "age_band", "gender+age_band"}
    assert {(row["redaction"], row["attribute"]) for row in report["summary"]} == {
        (redacted, attribute) for redacted in (True, False) for attribute in attributes
    }
    assert len(report["groups"]) == 2 * (2 + 2 + 4)
    assert len(report["jobs"]) == 2 * 2 * (2 + 2 + 4)
    assert set(report["groups"][0]) == {
        "redaction",
        "attribute",
        "group",
        "candidates",
        "applications",
        "shortlisted",
        "selection_rate",
        "impact_ratio",
        "impact_ratio_ci95",
        "passes_four_fifths",
    }
