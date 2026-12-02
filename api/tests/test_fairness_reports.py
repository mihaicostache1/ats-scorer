"""Fairness report import and organization-scoped admin access."""

import json
import uuid
from collections.abc import Callable
from pathlib import Path
from typing import Any

import pytest
from ats_scoring.schema import load_fairness_report_sample
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.fairness_report import FairnessReport
from app.models.user import User
from scripts.import_fairness_reports import main

REPORTS_URL = "/api/v1/fairness-reports"
LATEST_URL = f"{REPORTS_URL}/latest"


def _write_report(path: Path, **fields: Any) -> Path:
    path.write_text(json.dumps({**load_fairness_report_sample(), **fields}), encoding="utf-8")
    return path


def test_import_rejects_invalid_l24_files_atomically(
    committed_db: Session,
    create_user: Callable[..., User],
    tmp_path: Path,
    capsys: pytest.CaptureFixture[str],
) -> None:
    org_id = str(create_user().org_id)
    valid = _write_report(tmp_path / "valid.json")
    invalid_reports = [
        _write_report(tmp_path / "invalid-date.json", date="2026-02-31"),
        _write_report(tmp_path / "invalid-schema.json", candidate_demographics=[{"age": 42}]),
    ]
    invalid_json = tmp_path / "invalid-json.json"
    invalid_json.write_text("{", encoding="utf-8")

    for invalid in [*invalid_reports, invalid_json]:
        with pytest.raises(SystemExit) as exc:
            main(["--org-id", org_id, str(valid), str(invalid)])
        assert exc.value.code == 2
        assert invalid.name in capsys.readouterr().err
        assert committed_db.scalar(select(FairnessReport.id)) is None

    with pytest.raises(SystemExit) as exc:
        main(["--org-id", str(uuid.uuid4()), str(valid)])
    assert exc.value.code == 2
    assert "does not exist" in capsys.readouterr().err
    assert committed_db.scalar(select(FairnessReport.id)) is None


async def test_reports_require_admin_and_are_isolated_by_org(
    async_client: AsyncClient,
    create_user: Callable[..., User],
    login_as: Callable[[User], None],
    tmp_path: Path,
) -> None:
    admin = create_user()
    other_admin = create_user()
    empty_admin = create_user()
    older = _write_report(tmp_path / "older.json", date="2026-11-20", model_version="hybrid-1.0")
    latest = _write_report(tmp_path / "latest.json", date="2026-12-01", model_version="hybrid-1.2")
    other = _write_report(tmp_path / "other.json", date="2026-12-02", model_version="hybrid-1.3")

    main(["--org-id", str(admin.org_id), str(latest)])
    main(["--org-id", str(admin.org_id), str(older), str(latest)])
    main(["--org-id", str(other_admin.org_id), str(other), str(latest)])

    for url in (REPORTS_URL, LATEST_URL):
        assert (await async_client.get(url)).status_code == 401
    for role in ("recruiter", "viewer"):
        login_as(create_user(role, org_id=admin.org_id))
        for url in (REPORTS_URL, LATEST_URL):
            assert (await async_client.get(url)).status_code == 403

    login_as(admin)
    response = await async_client.get(REPORTS_URL, params={"per_page": 1})
    assert response.status_code == 200
    listing = response.json()
    assert listing["pagination"]["total_items"] == 2
    (first,) = listing["items"]
    assert first["model_version"] == "hybrid-1.2"
    assert first["report_date"] == "2026-12-01"
    assert first["created_at"]
    assert first["report"] == json.loads(latest.read_text())
    response = await async_client.get(LATEST_URL)
    assert response.status_code == 200
    assert response.json() == first
    response = await async_client.get(REPORTS_URL, params={"page": 2, "per_page": 1})
    assert [report["model_version"] for report in response.json()["items"]] == ["hybrid-1.0"]

    login_as(other_admin)
    response = await async_client.get(REPORTS_URL)
    own_reports = response.json()["items"]
    assert [report["model_version"] for report in own_reports] == ["hybrid-1.3", "hybrid-1.2"]
    assert own_reports[1]["id"] != first["id"]
    assert (await async_client.get(LATEST_URL)).json() == own_reports[0]

    login_as(empty_admin)
    assert (await async_client.get(REPORTS_URL)).json()["items"] == []
    assert (await async_client.get(LATEST_URL)).status_code == 404
