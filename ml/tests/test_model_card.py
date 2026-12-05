"""Tests for the model card (L-27): docs/ml/model-card.md, its JSON summary
(ats_scoring/model_card.json), the summary's schema and evaluation/model_card.py."""

import importlib.util
import re
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from jsonschema import Draft202012Validator

from ats_scoring import MODEL_VERSION
from ats_scoring.schema import load_model_card, load_model_card_schema

ML_DIR = Path(__file__).resolve().parents[1]
REPO = ML_DIR.parent
DOCUMENT = REPO / "docs" / "ml" / "model-card.md"
NOTICE = "Engineering documentation, not a compliance certificate"


def _load_generator() -> Any:
    path = ML_DIR / "evaluation" / "model_card.py"
    spec = importlib.util.spec_from_file_location("model_card", path)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


mc = _load_generator()
card = load_model_card()


def _objects(value: Any) -> Iterator[dict[str, Any]]:
    if isinstance(value, dict):
        yield value
        for item in value.values():
            yield from _objects(item)
    elif isinstance(value, list):
        for item in value:
            yield from _objects(item)


def _numbers_without_source(value: Any, path: str = "", cited: bool = False) -> Iterator[str]:
    """Paths of numbers that no enclosing object gives a `source` for."""
    if isinstance(value, bool):
        return
    if isinstance(value, int | float):
        if not cited:
            yield path
        return
    if isinstance(value, dict):
        here = cited or "source" in value
        for key, item in value.items():
            yield from _numbers_without_source(item, f"{path}.{key}", here)
    elif isinstance(value, list):
        for index, item in enumerate(value):
            yield from _numbers_without_source(item, f"{path}[{index}]", cited)


def _anchor(heading: str) -> str:
    """GitHub's anchor for a Markdown heading."""
    text = re.sub(r"[^\w\- ]", "", heading.strip().lower())
    return text.replace(" ", "-")


# --------------------------------------------------------------------------- the summary


def test_the_schema_is_valid_and_closed() -> None:
    schema = load_model_card_schema()
    Draft202012Validator.check_schema(schema)
    for node in _objects(schema):
        if node.get("type") == "object" and "properties" in node:
            assert node.get("additionalProperties") is False, node.get("required")


def test_the_summary_is_valid() -> None:
    Draft202012Validator(load_model_card_schema()).validate(card)


def test_the_summary_is_up_to_date() -> None:
    text = (ML_DIR / "ats_scoring" / "model_card.json").read_text(encoding="utf-8")
    assert text == mc.render(mc.build_card()), "run python evaluation/model_card.py"


def test_the_summary_describes_the_current_scorer() -> None:
    assert card["model"]["model_version"] == MODEL_VERSION
    current = [version for version in card["versions"] if version["status"] == "current"]
    assert [version["version"] for version in current] == [card["model"]["scorer_version"]]


def test_every_number_cites_its_source() -> None:
    assert list(_numbers_without_source(card)) == []


def test_every_cited_source_exists() -> None:
    cited = {node["source"] for node in _objects(card) if isinstance(node.get("source"), str)}
    assert cited <= set(card["sources"])
    assert set(card["sources"]) <= cited, "a source nothing cites"


@pytest.mark.parametrize("key", sorted(mc.SOURCES))
def test_source_files_and_write_ups_exist(key: str) -> None:
    source = card["sources"][key]
    assert (REPO / source["file"]).is_file()
    document, _, anchor = source["write_up"].partition("#")
    path = REPO / document
    assert path.is_file()
    if anchor:
        headings = re.findall(r"^#+ (.+)$", path.read_text(encoding="utf-8"), flags=re.M)
        assert anchor in {_anchor(heading) for heading in headings}


def test_the_notice_is_shown() -> None:
    assert card["notice"].startswith(NOTICE)


# --------------------------------------------------------------------------- the document


def test_the_document_says_what_it_is_and_which_version() -> None:
    text = DOCUMENT.read_text(encoding="utf-8")
    assert NOTICE in text
    assert MODEL_VERSION in text


def test_the_document_links_every_source_file() -> None:
    text = DOCUMENT.read_text(encoding="utf-8")
    for source in card["sources"].values():
        assert Path(source["file"]).name in text, source["file"]


@pytest.mark.parametrize("metric", card["metrics"], ids=lambda metric: metric["id"])
def test_the_document_shows_every_metric(metric: dict[str, Any]) -> None:
    text = DOCUMENT.read_text(encoding="utf-8")
    assert f"{metric['value']:.3f}" in text or f"{metric['value']:.2f}" in text
