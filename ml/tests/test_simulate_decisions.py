"""Tests for the simulated recruiter decisions (L-25): synthetic/simulate_decisions.py."""

import ast
import csv
import importlib.util
import json
import sys
import uuid
from collections import defaultdict
from datetime import datetime
from pathlib import Path
from types import ModuleType
from typing import Any

import pytest
import yaml
from jsonschema import Draft202012Validator

ML_DIR = Path(__file__).resolve().parents[1]
REPO = ML_DIR.parent
SETTINGS = {"profiles": 12, "job_count": 4, "per_job": 4, "seed": 7, "ref_year": 2026}
BIAS = {"attribute": "gender", "group": "female", "factor": 0.7}


def load() -> ModuleType:
    path = ML_DIR / "synthetic" / "simulate_decisions.py"
    spec = importlib.util.spec_from_file_location("simulate_decisions", path)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    sys.modules["simulate_decisions"] = module  # dataclasses look their module up here
    spec.loader.exec_module(module)
    return module


sd = load()


def _run(out: Path, **overrides: Any) -> tuple[list[dict[str, Any]], dict[str, dict[str, Any]]]:
    settings = {**SETTINGS, "bias": BIAS, **overrides}
    return sd.run(out, **settings)


@pytest.fixture(scope="module")
def output(tmp_path_factory: pytest.TempPathFactory) -> Path:
    out = tmp_path_factory.mktemp("decisions")
    _run(out)
    return out


@pytest.fixture(scope="module")
def applications(output: Path) -> list[dict[str, Any]]:
    cvs, jobs, labels = sd._read_dataset(output / "dataset")
    apps, _events = sd.simulate(
        cvs,
        jobs,
        labels,
        seed=SETTINGS["seed"],
        ref_year=SETTINGS["ref_year"],
        per_job=SETTINGS["per_job"],
        bias=BIAS,
    )
    return apps


def _events(output: Path, variant: str) -> list[dict[str, Any]]:
    return json.loads((output / variant / "decision_events.json").read_text("utf-8"))


def _api_constant(name: str) -> Any:
    """A literal constant from the API's pipeline service, read without importing the API."""
    source = (REPO / "api" / "app" / "services" / "pipeline_service.py").read_text("utf-8")
    for node in ast.parse(source).body:
        target = node.target if isinstance(node, ast.AnnAssign) else None
        if isinstance(node, ast.Assign) and len(node.targets) == 1:
            target = node.targets[0]
        if isinstance(target, ast.Name) and target.id == name and node.value is not None:
            return ast.literal_eval(node.value)
    raise AssertionError(f"{name} not found in pipeline_service.py")


# --------------------------------------------------------------------------- the L-20 format


def test_events_match_the_decision_event_export_schema(output: Path) -> None:
    spec = yaml.safe_load((REPO / "docs" / "openapi.yaml").read_text("utf-8"))
    schema = spec["components"]["schemas"]["DecisionEventExport"]
    validator = Draft202012Validator(schema)
    for variant in sd.VARIANTS:
        events = _events(output, variant)
        assert events
        for event in events:
            validator.validate(event)
            assert tuple(event) == sd.EVENT_FIELDS == tuple(schema["properties"])
            for field in ("id", "application_id", "job_id", "from_stage_id", "to_stage_id"):
                assert uuid.UUID(event[field]).version == 4
            assert datetime.fromisoformat(event["occurred_at"]).utcoffset() is not None


def test_stages_and_reasons_are_the_apis(output: Path) -> None:
    default_stages = _api_constant("DEFAULT_STAGES")
    for stage in (sd.APPLIED, sd.SHORTLISTED, sd.REJECTED):
        assert stage in default_stages
    assert set(sd.REJECTION_REASONS) <= set(_api_constant("REJECTION_REASONS"))

    stages = {row["id"]: row for row in json.loads((output / "stages.json").read_text("utf-8"))}
    for variant in sd.VARIANTS:
        for event in _events(output, variant):
            assert stages[event["from_stage_id"]]["stage_type"] == "applied"
            target = stages[event["to_stage_id"]]["stage_type"]
            if target == "rejected":
                assert event["reason_code"] in sd.REJECTION_REASONS
            else:
                assert target == "screening" and event["reason_code"] is None


def test_no_scorer_snapshot(output: Path) -> None:
    for variant in sd.VARIANTS:
        for event in _events(output, variant):
            assert event["score"] is None and event["rank"] is None
            assert event["model_version"] is None


def test_events_link_to_the_dataset_through_applications_csv(output: Path) -> None:
    with open(output / "applications.csv", encoding="utf-8", newline="") as handle:
        rows = list(csv.DictReader(handle))
    assert list(rows[0]) == ["application_id", "job_id", "job", "candidate_id"]
    by_id = {row["application_id"]: row for row in rows}
    candidates = {path.stem for path in (output / "dataset" / "cvs").glob("F*.json")}
    jobs = {path.stem for path in (output / "dataset" / "jobs").glob("J*.json")}
    for variant in sd.VARIANTS:
        events = _events(output, variant)
        assert len(events) == len(rows)
        assert {event["application_id"] for event in events} == set(by_id)
        for event in events:
            row = by_id[event["application_id"]]
            assert row["job_id"] == event["job_id"]
            assert row["candidate_id"] in candidates and row["job"] in jobs
    assert [e["occurred_at"] for e in events] == sorted(e["occurred_at"] for e in events)


# --------------------------------------------------------------------------- variants and config


def test_each_variant_config_records_what_made_it(output: Path) -> None:
    for variant in sd.VARIANTS:
        config = json.loads((output / variant / "config.json").read_text("utf-8"))
        assert config["variant"] == variant
        assert config["simulated"] is True and "SIMULATED DATA" in config["notice"]
        assert config["seed"] == SETTINGS["seed"]
        assert config["simulation_version"] == sd.SIMULATION_VERSION
        assert config["policy"] == sd.POLICY.as_dict()
        digest = sd._sha256(output / variant / config["files"]["decision_events"]["path"])
        assert config["files"]["decision_events"]["sha256"] == digest
        events = _events(output, variant)
        counts = config["counts"]
        assert counts["applications"] == len(events)
        assert counts["shortlisted"] + sum(counts["rejected"].values()) == len(events)
    neutral = json.loads((output / "neutral" / "config.json").read_text("utf-8"))
    biased = json.loads((output / "biased" / "config.json").read_text("utf-8"))
    assert neutral["bias"] is None
    assert biased["bias"] == {
        "attribute": "gender",
        "group": "female",
        "shortlist_probability_factor": 0.7,
        "expected_impact_ratio": 0.7,
    }


def test_same_seed_same_files(output: Path, tmp_path: Path) -> None:
    _run(tmp_path)
    written = sorted(p.relative_to(output) for p in output.rglob("*") if p.is_file())
    assert written == sorted(p.relative_to(tmp_path) for p in tmp_path.rglob("*") if p.is_file())
    for path in written:
        assert (output / path).read_bytes() == (tmp_path / path).read_bytes(), path


def test_another_seed_other_decisions(output: Path, tmp_path: Path) -> None:
    _run(tmp_path, seed=8)
    assert _events(output, "neutral") != _events(tmp_path, "neutral")


def test_no_group_labels_outside_groups_csv(output: Path) -> None:
    labels = sd._read_dataset(output / "dataset")[2]
    values = {row[key] for row in labels for key in ("profile", "gender", "age_band")}
    header = (output / "applications.csv").read_text("utf-8").splitlines()[0]
    assert not {"profile", "gender", "age_band", "group"} & set(header.split(","))
    for variant in sd.VARIANTS:
        text = (output / variant / "decision_events.json").read_text("utf-8")
        assert not any(f'"{value}"' in text for value in values)


def test_bad_bias_group_is_refused(tmp_path: Path) -> None:
    with pytest.raises(SystemExit, match="must be one of"):
        _run(tmp_path, bias={**BIAS, "group": "nonbinary"})
    with pytest.raises(SystemExit, match="must be one of"):
        _run(tmp_path, bias={**BIAS, "attribute": "origin"})


# --------------------------------------------------------------------------- the policy and bias


def test_policy_reads_qualifications_only(output: Path) -> None:
    cvs, jobs, _labels = sd._read_dataset(output / "dataset")
    cv, job = cvs[0], jobs[0]
    changed = json.loads(json.dumps(cv))
    changed.update(full_name="Someone Else", summary="Gender: Female.", email="x@example.com")
    for entry in changed["parsed_data"]["education"]:
        entry["grad_year"] -= 20
    assert sd.components(changed, job) == sd.components(cv, job)


def test_matched_variants_get_the_same_probability(applications: list[dict[str, Any]]) -> None:
    by_profile_job: dict[tuple[str, str], list[dict[str, Any]]] = defaultdict(list)
    for app in applications:
        by_profile_job[app["group"]["profile"], app["job"]].append(app)
    for group in by_profile_job.values():
        assert len(group) == 4  # every variant of a chosen profile applies
        assert len({app["probability"] for app in group}) == 1


def test_bias_only_removes_the_biased_groups_shortlists(
    applications: list[dict[str, Any]],
) -> None:
    for app in applications:
        neutral, biased = app["shortlisted"]["neutral"], app["shortlisted"]["biased"]
        if app["group"]["gender"] == "female":
            assert biased <= neutral
        else:
            assert biased == neutral


def test_expected_impact_ratio_is_the_factor(applications: list[dict[str, Any]]) -> None:
    neutral = sd.group_rates(applications, "neutral", "gender", BIAS)
    biased = sd.group_rates(applications, "biased", "gender", BIAS)
    assert neutral["female"].expected == pytest.approx(neutral["male"].expected)
    assert biased["female"].expected / biased["male"].expected == pytest.approx(0.7)
    assert biased["male"] == neutral["male"]
    other = sd.group_rates(applications, "biased", "age_band", BIAS)
    assert other["under_40"].expected == pytest.approx(other["40_plus"].expected)


@pytest.mark.parametrize(("factor", "same"), [(1.0, True), (0.0, False)])
def test_bias_factor_limits(tmp_path: Path, factor: float, same: bool) -> None:
    apps, _configs = _run(tmp_path, bias={**BIAS, "factor": factor})
    if same:
        assert all(a["shortlisted"]["biased"] == a["shortlisted"]["neutral"] for a in apps)
    else:
        assert not any(a["shortlisted"]["biased"] for a in apps if a["group"]["gender"] == "female")


@pytest.mark.parametrize(
    ("skills", "experience", "reason"),
    [
        (0.5, 1.0, "required_qualifications"),
        (1.0, 0.4, "relevant_experience"),
        (0.6, 0.6, "required_qualifications"),
        (1.0, 1.0, "other"),
    ],
)
def test_reason_code(skills: float, experience: float, reason: str) -> None:
    parts = {"required_skills": skills, "experience": experience}
    assert sd.reason_code(parts) == reason


def test_probability_rises_with_qualification() -> None:
    values = [sd.shortlist_probability(q) for q in (0.0, 0.5, sd.POLICY.midpoint, 0.9, 1.0)]
    assert values == sorted(values)
    assert values[2] == pytest.approx(0.5)
