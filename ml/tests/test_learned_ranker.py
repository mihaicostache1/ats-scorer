"""Tests for the learned-ranker experiment (L-26): evaluation/learned_ranker.py and the model
files it saves."""

import importlib.util
import json
import re
import sys
from pathlib import Path
from types import ModuleType
from typing import Any

import numpy as np
import pytest
from sklearn.metrics import ndcg_score

from ats_scoring.config import COMPONENTS
from ats_scoring.evaluate import load_records

ML_DIR = Path(__file__).resolve().parents[1]


def _load(name: str, path: Path) -> ModuleType:
    spec = importlib.util.spec_from_file_location(name, path)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module  # dataclasses look their module up here
    spec.loader.exec_module(module)
    return module


lr = _load("learned_ranker", ML_DIR / "evaluation" / "learned_ranker.py")
sd = _load("simulate_decisions", ML_DIR / "synthetic" / "simulate_decisions.py")

SAVED_MODELS = sorted(lr.DEFAULT_MODELS_DIR.glob("*.json"))


def _result(**components: float | None) -> dict[str, Any]:
    """A score() result with the given components; the rest at 50."""
    values: dict[str, float | None] = dict.fromkeys(COMPONENTS, 50.0)
    values.update(components)
    return {"total": 99.0, "components": values, "explanation": {"summary": "ignored"}}


def _table(rows: int = 400, seed: int = 0) -> Any:
    """A training table whose labels follow skill overlap and experience, with noise."""
    rng = np.random.default_rng(seed)
    features = rng.uniform(0, 100, size=(rows, len(lr.FEATURES)))
    logit = (features[:, 0] - 50) / 10 + (features[:, 2] - 50) / 25
    labels = (rng.uniform(size=rows) < 1 / (1 + np.exp(-logit))).astype(int)
    pairs = [(f"J{i % 20 + 1:02d}", f"F{i:04d}") for i in range(rows)]
    return lr.Table(pairs, features, labels)


def _train(algorithm: str, table: Any = None) -> Any:
    if algorithm == "lightgbm":
        pytest.importorskip("lightgbm")
    return lr.train(
        algorithm,
        "neutral",
        table if table is not None else _table(),
        decisions_meta={"variant": "neutral", "simulation_version": "test"},
        source={"profiles": 1},
        spec=lr.feature_spec(),
    )


# --------------------------------------------------------------------------- features


def test_features_are_four_hybrid_components_without_text_similarity() -> None:
    assert set(lr.FEATURES) < set(COMPONENTS)
    assert len(lr.FEATURES) == 4
    assert "text_similarity" not in lr.FEATURES


def test_features_read_only_the_components() -> None:
    result = _result(skill_overlap=80.0, title_similarity=10.0)
    assert lr.feature_vector(result) == [80.0, 50.0, 50.0, 10.0]
    result["total"], result["explanation"] = 0.0, None
    assert lr.feature_vector(result) == [80.0, 50.0, 50.0, 10.0]


def test_missing_values() -> None:
    # No minimum experience: every candidate meets it.
    assert lr.feature_vector(_result(experience_fit=None))[2] == 100.0
    # No embedding, no skills on the job, nothing to score: the models cannot rank the pair.
    assert lr.feature_vector(_result(embedding_similarity=None)) is None
    assert lr.feature_vector(_result(skill_overlap=None)) is None
    assert lr.feature_vector(None) is None


def test_feature_spec_names_the_hybrid_version_and_is_stable() -> None:
    spec = lr.feature_spec()
    assert spec["names"] == list(lr.FEATURES)
    assert spec["hybrid_model_version"].startswith("hybrid-")
    assert lr.feature_spec()["sha256"] == spec["sha256"]


# --------------------------------------------------------------------------- split and hash


def test_split_by_job_keeps_each_job_on_one_side() -> None:
    train, held_out = lr.split_by_job(_table())
    train_jobs = {job for job, _ in train.pairs}
    held_jobs = {job for job, _ in held_out.pairs}
    assert held_jobs == set(lr.HELD_OUT_JOBS)
    assert not train_jobs & held_jobs
    assert len(train.pairs) + len(held_out.pairs) == 400


def test_held_out_jobs_are_the_rated_jobs() -> None:
    rated = load_records(ML_DIR / "evaluation" / "data" / "jobs")
    assert set(lr.HELD_OUT_JOBS) == set(rated)
    # The decisions' jobs are built by the same generator, so J01 there is J01 here.
    generator = sd.load_generator()
    jobs = {f"J{i + 1:02d}": generator.build_job(i, 42) for i in range(20)}
    lr.check_held_out_jobs(jobs, ML_DIR / "evaluation")


def test_training_data_hash_changes_with_one_label() -> None:
    table = _table()
    assert lr.table_hash(table) == lr.table_hash(_table())
    flipped = table.labels.copy()
    flipped[0] = 1 - flipped[0]
    assert lr.table_hash(lr.Table(table.pairs, table.features, flipped)) != lr.table_hash(table)


# --------------------------------------------------------------------------- models


@pytest.mark.parametrize("algorithm", lr.ALGORITHMS)
def test_model_file_round_trip(algorithm: str, tmp_path: Path) -> None:
    ranker = _train(algorithm)
    path = lr.save_model(ranker, tmp_path)
    loaded = lr.load_model(path)
    features = _table(seed=1).features
    np.testing.assert_allclose(loaded.predict(features), ranker.predict(features))
    assert path.read_text("utf-8").startswith("{")  # JSON, not a pickle


@pytest.mark.parametrize("algorithm", lr.ALGORITHMS)
def test_model_file_records_version_features_and_data_hash(algorithm: str) -> None:
    table = _table()
    document = _train(algorithm, table).document
    assert document["features"]["names"] == list(lr.FEATURES)
    assert document["training_data"]["sha256"] == lr.table_hash(table)
    version = document["model_version"]
    assert version == (
        f"learned-{algorithm}-{lr.LEARNED_RANKER_VERSION}"
        f"+d.{lr.table_hash(table)[:8]}.f.{lr.feature_spec()['sha256'][:8]}"
    )
    assert len(version) <= 50  # fits scores.model_version
    assert set(document["explanation"]["share"]) == set(lr.FEATURES)


@pytest.mark.parametrize("algorithm", lr.ALGORITHMS)
def test_training_is_deterministic(algorithm: str) -> None:
    assert _train(algorithm).document == _train(algorithm).document


@pytest.mark.parametrize("algorithm", lr.ALGORITHMS)
def test_models_learn_the_signal(algorithm: str) -> None:
    ranker = _train(algorithm)
    low, high = np.full((1, 4), 50.0), np.full((1, 4), 50.0)
    low[0, 0], high[0, 0] = 10.0, 90.0
    assert ranker.predict(high)[0] > ranker.predict(low)[0]


def test_lightgbm_never_lowers_a_score_for_a_higher_component() -> None:
    ranker = _train("lightgbm")
    base = _table(rows=50, seed=2).features
    for column in range(len(lr.FEATURES)):
        raised = base.copy()
        raised[:, column] = np.minimum(100.0, raised[:, column] + 20.0)
        assert np.all(ranker.predict(raised) >= ranker.predict(base) - 1e-12)


def test_a_model_with_other_features_is_refused() -> None:
    document = json.loads(json.dumps(_train("logreg").document))
    document["features"]["names"] = ["skill_overlap", "text_similarity"]
    with pytest.raises(ValueError, match="features"):
        lr.Ranker(document)


def test_score_pool_leaves_pairs_without_features_unscored() -> None:
    ranker = _train("logreg")
    pool = {"J01": {"F1": _result(), "F2": _result(embedding_similarity=None), "F3": None}}
    scores = ranker.score_pool(pool)["J01"]
    assert scores["F1"] is not None and 0 <= scores["F1"] <= 100
    assert scores["F2"] is None and scores["F3"] is None


# --------------------------------------------------------------------------- metrics


def test_fast_ndcg_matches_sklearn_with_ties() -> None:
    rng = np.random.default_rng(3)
    for _ in range(200):
        size = int(rng.integers(2, 40))
        gains = rng.integers(0, 4, size=size).astype(float)
        scores = rng.integers(0, 6, size=size).astype(float)  # many ties
        expected = None if gains.max() == 0 else float(ndcg_score([gains], [scores], k=10))
        assert lr.fast_ndcg(gains, scores) == pytest.approx(expected)


def test_bootstrap_difference_of_a_scorer_with_itself_is_zero() -> None:
    gains = np.array([1, 0, 0, 1, 0, 0, 0, 1], dtype=float)
    scores = np.arange(8, dtype=float)
    clusters = [np.array([i]) for i in range(8)]
    job = lr.JobRanking(
        "J01", [str(i) for i in range(8)], gains, clusters, {"a": scores, "b": scores}
    )
    assert lr.bootstrap_difference([job], "a", "b", samples=50) == [0.0, 0.0]


# --------------------------------------------------------------------------- decisions


@pytest.fixture(scope="module")
def decisions_dir(tmp_path_factory: pytest.TempPathFactory) -> Path:
    out = tmp_path_factory.mktemp("decisions")
    bias = {"attribute": "gender", "group": "female", "factor": 0.7}
    sd.run(out, profiles=12, job_count=4, per_job=4, seed=7, ref_year=2026, bias=bias)
    return out


def test_decisions_become_labels(decisions_dir: Path) -> None:
    decisions = lr.read_decisions(decisions_dir)
    for variant in lr.VARIANTS:
        config = json.loads((decisions_dir / variant / "config.json").read_text("utf-8"))
        labels = decisions.labels[variant]
        assert len(labels) == config["counts"]["applications"]
        assert sum(labels.values()) == config["counts"]["shortlisted"]
        assert all(re.fullmatch(r"J\d\d", job) for job, _ in labels)
    # The biased variant only takes shortlists away.
    assert all(
        decisions.labels["neutral"][pair] >= label
        for pair, label in decisions.labels["biased"].items()
    )


def test_decisions_are_read_without_the_hidden_policy_or_bias(
    decisions_dir: Path, tmp_path: Path
) -> None:
    copy = tmp_path / "decisions"
    for path in decisions_dir.rglob("*"):
        if path.is_file():
            target = copy / path.relative_to(decisions_dir)
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(path.read_bytes())
    for variant in lr.VARIANTS:
        config_path = copy / variant / "config.json"
        config = json.loads(config_path.read_text("utf-8"))
        del config["policy"], config["bias"]
        config_path.write_text(json.dumps(config), encoding="utf-8")
    assert lr.read_decisions(copy).labels == lr.read_decisions(decisions_dir).labels


def test_changed_events_are_refused(decisions_dir: Path, tmp_path: Path) -> None:
    copy = tmp_path / "decisions"
    for path in decisions_dir.rglob("*"):
        if path.is_file():
            target = copy / path.relative_to(decisions_dir)
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(path.read_bytes())
    events_path = copy / "biased" / "decision_events.json"
    events = json.loads(events_path.read_text("utf-8"))
    events[0]["to_stage_id"] = events[1]["to_stage_id"] = events[0]["from_stage_id"]
    events_path.write_text(json.dumps(events), encoding="utf-8")
    with pytest.raises(SystemExit, match="hash"):
        lr.read_decisions(copy)


def test_profiles_keep_no_group_column(decisions_dir: Path) -> None:
    profiles = lr.read_profiles(decisions_dir / "dataset")
    assert all(re.fullmatch(r"P\d{3}", value) for value in profiles.values())


# --------------------------------------------------------------------------- saved models


@pytest.mark.parametrize("path", SAVED_MODELS, ids=lambda path: path.name)
def test_saved_models_are_traceable(path: Path) -> None:
    if json.loads(path.read_text("utf-8"))["algorithm"] == "lightgbm":
        pytest.importorskip("lightgbm")
    ranker = lr.load_model(path)
    document = ranker.document
    assert path.stem == ranker.name
    assert "SIMULATED" in document["notice"]
    data = document["training_data"]
    assert re.fullmatch(r"[0-9a-f]{64}", data["sha256"])
    assert f"+d.{data['sha256'][:8]}." in ranker.model_version
    assert not set(data["jobs"]) & set(data["held_out_jobs"])
    assert data["decisions"]["variant"] in ranker.name
    assert ranker.predict(np.full((1, 4), 50.0)).shape == (1,)
