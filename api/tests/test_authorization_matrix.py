"""Policy inventory and live HTTP checks for every API operation."""

import hashlib
import uuid
from collections.abc import Callable
from dataclasses import dataclass, field, replace
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import pytest
from ats_scoring import MODEL_VERSION
from ats_scoring.config import DEFAULT_CONFIG
from httpx import AsyncClient, Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.security import create_access_token, create_refresh_token, hash_password
from app.main import app
from app.models.application import Application
from app.models.audit_event import AuditEvent
from app.models.candidate import Candidate
from app.models.candidate_deletion import CandidateDeletion
from app.models.cv_document import CvDocument
from app.models.decision_event import DecisionEvent
from app.models.fairness_report import FairnessReport
from app.models.job import Job
from app.models.pipeline_stage import PipelineStage
from app.models.retention_purge_report import RetentionPurgeReport
from app.models.user import User
from app.models.user_invitation import UserInvitation
from app.services.scorer_models import register_hybrid
from app.services.storage import LocalDiskStorage

_ADMIN = ("admin",)
_WRITE = (*_ADMIN, "recruiter")
_READ = (*_WRITE, "viewer")
_PUBLIC = (*_READ, "anonymous")
_PASSWORD = "Local-matrix-fixture-734"
_PDF = (Path(__file__).parent / "fixtures" / "cvs" / "C001.pdf").read_bytes()
_API = "/api/v1"


@dataclass(frozen=True)
class Case:
    method: str
    path: str
    roles: tuple[str, ...]
    status: int = 200
    target: str = ""
    action: str = ""
    collection: str = ""

    @property
    def key(self) -> str:
        return f"{self.method} {self.path}"


def api(method: str, path: str, roles: tuple[str, ...], **options: Any) -> Case:
    return Case(method, f"{_API}{path}", roles, **options)


CASES = (
    Case("GET", "/health", _PUBLIC),
    *(
        Case(method, path, _PUBLIC)
        for method in ("GET", "HEAD")
        for path in ("/docs", "/docs/oauth2-redirect", "/redoc", f"{_API}/openapi.json")
    ),
    api("GET", "/health", _PUBLIC),
    api("POST", "/auth/accept-invite", _PUBLIC, status=201, action="accept"),
    api("POST", "/auth/register", _PUBLIC, status=201, action="register"),
    api("POST", "/auth/login", _PUBLIC, action="login"),
    api("POST", "/auth/refresh", _READ, action="refresh"),
    api("POST", "/auth/logout", _READ),
    api("GET", "/auth/me", _READ, action="identity"),
    api("GET", "/me", _READ, action="identity"),
    api("GET", "/audit/events", _ADMIN, collection="audit"),
    api("GET", "/audit/events/export", _ADMIN, collection="audit"),
    api("GET", "/users", _ADMIN, collection="users"),
    api("POST", "/users/invitations", _ADMIN, status=201, action="invite"),
    api("PATCH", "/users/{id}/role", _ADMIN, target="member", action="role"),
    api("POST", "/users/{id}/deactivate", _ADMIN, target="member"),
    api("GET", "/jobs", _READ, collection="jobs"),
    api("POST", "/jobs", _WRITE, status=201, action="job"),
    api("GET", "/jobs/{id}", _READ, target="job"),
    api("PATCH", "/jobs/{id}", _WRITE, target="job", action="job_edit"),
    api("GET", "/jobs/{id}/shortlist", _READ, target="job"),
    api("GET", "/jobs/{id}/compare", _READ, target="job", action="compare"),
    api("GET", "/jobs/{id}/stages", _READ, target="job"),
    api("GET", "/jobs/{id}/ranked-candidates", _WRITE, target="job"),
    api("PATCH", "/jobs/{id}/status", _WRITE, target="job", action="job_status"),
    api("POST", "/jobs/{id}/archive", _WRITE, target="job"),
    api("GET", "/orgs/current/retention", _ADMIN),
    api("PATCH", "/orgs/current/retention", _ADMIN, action="retention"),
    api("GET", "/orgs/current/retention/purge-reports/latest", _ADMIN, collection="report"),
    api("GET", "/candidates/retention/due", _ADMIN, collection="retention"),
    api("POST", "/candidates/retention/delete", _ADMIN, target="due", action="delete_due"),
    api("POST", "/candidates/retention/extend", _ADMIN, target="due", action="extend_due"),
    api("GET", "/candidates", _READ, collection="candidates"),
    api("POST", "/candidates", _WRITE, status=201, action="candidate"),
    api("GET", "/candidates/{id}", _READ, target="candidate"),
    api("PATCH", "/candidates/{id}", _WRITE, target="candidate", action="candidate_edit"),
    api("DELETE", "/candidates/{id}", _ADMIN, status=202, target="candidate"),
    api("GET", "/candidates/{id}/similar", _WRITE, target="candidate"),
    api("PATCH", "/candidates/{id}/parsed-profile", _WRITE, target="candidate", action="profile"),
    api("GET", "/candidates/{id}/export", _ADMIN, target="candidate"),
    api("GET", "/candidates/{id}/deletion", _ADMIN, target="deleted"),
    api("POST", "/candidates/{id}/cv", _WRITE, status=201, target="candidate", action="upload"),
    api("GET", "/candidates/{id}/cv", _READ, target="candidate"),
    api("GET", "/candidates/{id}/cv/{cv_id}", _READ, target="candidate"),
    api("POST", "/candidates/{id}/cv/{cv_id}/retry", _WRITE, target="candidate"),
    api("GET", "/candidates/{id}/cv/{cv_id}/download", _READ, target="candidate"),
    api("GET", "/applications", _READ, collection="applications"),
    api("POST", "/applications", _WRITE, status=201, target="candidate", action="apply"),
    api("GET", "/applications/rejection-reasons", _READ),
    api("GET", "/applications/{id}", _READ, target="application"),
    api(
        "PATCH",
        "/applications/{id}/human-only-assessment",
        _WRITE,
        target="application",
        action="human",
    ),
    api("GET", "/applications/{id}/history", _READ, target="application"),
    api("GET", "/applications/{id}/score", _READ, target="application"),
    api("PATCH", "/applications/{id}/stage", _WRITE, target="application", action="stage"),
    api("POST", "/applications/{id}/stage", _WRITE, target="application", action="stage"),
    api("GET", "/analytics/decision-events", _ADMIN, collection="decisions"),
    api("GET", "/fairness-reports", _ADMIN, collection="fairness"),
    api("GET", "/fairness-reports/latest", _ADMIN, collection="fairness"),
    api("GET", "/scorer-models", _ADMIN, collection="models"),
    api("GET", "/scorer-models/active", _READ),
    api("PUT", "/scorer-models/active", _ADMIN, target="model", action="model"),
    api("GET", "/scorer-models/evaluation", _READ),
)


@dataclass
class Workspace:
    users: dict[str, User]
    resources: dict[str, str]
    marker: str
    invitation_tokens: list[str] = field(default_factory=list)

    @property
    def org_id(self) -> uuid.UUID:
        return self.users["admin"].org_id


def workspace(
    db: Session,
    create_user: Callable[..., User],
    storage: LocalDiskStorage,
    sibling: bool,
    document_status: str,
) -> Workspace:
    admin = create_user("admin")
    org_id = admin.org_id
    users = {
        "admin": admin,
        **{role: create_user(role, org_id) for role in ("recruiter", "viewer")},
    }
    member = create_user("viewer", org_id)
    marker = f"matrix-{uuid.uuid4().hex}"
    now = datetime.now(UTC)
    stages = {
        stage.stage_type: stage.id
        for stage in db.scalars(select(PipelineStage).where(PipelineStage.org_id == org_id))
    }
    job = Job(org_id=org_id, title=marker, description="Security fixture", status="open")
    profile = {"schema_version": "1.1", "source": "parser", "skills": []}

    def candidate(label: str) -> Candidate:
        return Candidate(
            org_id=org_id,
            full_name=f"{marker} {label}",
            email=f"{label}-{marker}@example.com",
            parsed_data=profile,
            parsed_data_original=profile,
        )

    main, peer, private, due, applicant = [
        candidate(label) for label in ("main", "peer", "private", "due", "applicant")
    ]
    db.add_all((job, main, peer, private, due, applicant))
    db.flush()
    shortlisted, compared, unshortlisted, closed = [
        Application(org_id=org_id, job_id=job.id, candidate_id=c.id, stage_id=stages[stage])
        for c, stage in (
            (main, "screening"),
            (peer, "screening"),
            (private, "applied"),
            (due, "rejected"),
        )
    ]
    closed.status = "rejected"
    closed.closed_at = now - timedelta(days=900)
    key = f"matrix/{main.id}.pdf"
    storage.save(key, _PDF)
    document = CvDocument(
        org_id=org_id,
        candidate_id=main.id,
        storage_key=key,
        original_filename=f"{marker}.pdf",
        content_type="application/pdf",
        size_bytes=len(_PDF),
        sha256="0" * 64,
        status=document_status,
    )
    receipt = CandidateDeletion(org_id=org_id, candidate_id=uuid.uuid4(), status="completed")
    fairness = FairnessReport(
        org_id=org_id,
        report={"fixture": marker},
        model_version=MODEL_VERSION,
        report_date=now.date(),
        source_sha256="0" * 64,
    )
    report = RetentionPurgeReport(
        org_id=org_id, run_date=now.date(), cutoff_at=now, dry_run=True, items=[]
    )
    audit = AuditEvent(org_id=org_id, action=marker, target_entity="organization", user_id=admin.id)
    db.add_all(
        (shortlisted, compared, unshortlisted, closed, document, receipt, fairness, report, audit)
    )
    db.flush()
    db.add(
        DecisionEvent(
            org_id=org_id,
            application_id=shortlisted.id,
            job_id=job.id,
            from_stage_id=stages["applied"],
            to_stage_id=stages["screening"],
            occurred_at=now,
        )
    )
    config = replace(DEFAULT_CONFIG, older_title_factor=0.71 if sibling else 0.72)
    model = register_hybrid(db, org_id, config).version
    db.commit()
    resources = {
        "member": str(member.id),
        "job": str(job.id),
        "application": str(shortlisted.id),
        "compared": str(compared.id),
        "unshortlisted": str(unshortlisted.id),
        "candidate": str(main.id),
        "private": str(private.id),
        "due": str(due.id),
        "applicant": str(applicant.id),
        "deleted": str(receipt.candidate_id),
        "cv_id": str(document.id),
        "stage": str(stages["interview"]),
        "report": str(report.id),
        "model": model,
    }
    return Workspace(users, resources, marker)


async def request_case(
    client: AsyncClient,
    case: Case,
    caller: User | None,
    target: Workspace,
    *,
    overrides: dict[str, str] | None = None,
) -> Response:
    values = {**target.resources, **(overrides or {})}
    url = case.path.format(id=values.get(case.target), cv_id=values["cv_id"])
    prefix = uuid.uuid4().hex
    email = f"matrix-{prefix}@example.com"
    json = {
        "register": {
            "org_name": "Matrix workspace",
            "org_slug": f"matrix-{prefix}",
            "admin_email": email,
            "admin_full_name": "Matrix Admin",
            "admin_password": _PASSWORD,
        },
        "login": {"email": target.users["admin"].email, "password": _PASSWORD},
        "invite": {"email": email, "role": "viewer"},
        "role": {"role": "recruiter"},
        "job": {"title": "Matrix job", "description": "Fixture"},
        "job_edit": {"location": "Remote"},
        "job_status": {"status": "closed"},
        "retention": {"retention_months": 12},
        "delete_due": {"candidate_ids": [values["due"]]},
        "extend_due": {
            "candidate_ids": [values["due"]],
            "retain_until": (datetime.now(UTC) + timedelta(days=100)).isoformat(),
            "basis": "Synthetic workflow test",
        },
        "candidate": {"full_name": "Matrix Applicant", "email": email},
        "candidate_edit": {"location": "Remote"},
        "profile": {"summary": "Reviewed in the matrix"},
        "apply": {"job_id": values["job"], "candidate_id": values["applicant"]},
        "human": {"human_only_assessment": True},
        "stage": {"stage_id": values["stage"]},
        "model": {"version": values["model"]},
    }.get(case.action)
    query = None
    if case.action == "accept":
        json = {
            "token": target.invitation_tokens.pop(),
            "full_name": "Matrix Invitee",
            "password": _PASSWORD,
        }
    if case.action == "compare":
        query = [("application_ids", values[key]) for key in ("application", "compared")]
    client.cookies.clear()
    if caller:
        # The database membership must win over the role/org claims in a previously issued token.
        client.cookies.set(
            settings.ACCESS_COOKIE_NAME,
            create_access_token(str(caller.id), str(uuid.uuid4()), "admin"),
        )
        if case.action == "refresh":
            client.cookies.set(settings.REFRESH_COOKIE_NAME, create_refresh_token(str(caller.id)))
    if case.action == "upload":
        return await client.post(url, files={"file": ("matrix.pdf", _PDF, "application/pdf")})
    return await client.request(case.method, url, json=json, params=query)


def test_matrix_covers_api_inventory() -> None:
    methods = {
        (method.upper(), path)
        for path, operations in app.openapi()["paths"].items()
        for method in operations
    }
    methods.update(
        (method, route.path)
        for route in app.routes
        if getattr(route, "path", "")
        in ("/docs", "/redoc", "/docs/oauth2-redirect", f"{_API}/openapi.json")
        for method in route.methods
    )
    assert {(case.method, case.path) for case in CASES} == methods


@pytest.mark.parametrize("case", CASES, ids=lambda case: case.key)
async def test_role_workspace_matrix(
    case: Case,
    async_client: AsyncClient,
    committed_db: Session,
    create_user: Callable[..., User],
    cv_storage: LocalDiskStorage,
) -> None:
    document_status = "parsed" if case.action == "profile" else "failed"
    own = workspace(committed_db, create_user, cv_storage, False, document_status)
    other = workspace(committed_db, create_user, cv_storage, True, document_status)
    if case.action == "login":
        password_hash = hash_password(_PASSWORD)
        for tenant in (own, other):
            tenant.users["admin"].hashed_password = password_hash
        committed_db.commit()
    if case.action == "accept":
        for tenant in (own, other):
            for _ in range(4):
                token = uuid.uuid4().hex
                tenant.invitation_tokens.append(token)
                committed_db.add(
                    UserInvitation(
                        org_id=tenant.org_id,
                        email=f"invited-{token}@example.com",
                        role="recruiter",
                        token_hash=hashlib.sha256(token.encode()).hexdigest(),
                        expires_at=datetime.now(UTC) + timedelta(days=1),
                        created_by=tenant.users["admin"].id,
                    )
                )
        committed_db.commit()

    anonymous = await request_case(async_client, case, None, own)
    assert anonymous.status_code == (case.status if "anonymous" in case.roles else 401), (
        anonymous.text
    )
    if case.action == "accept":
        assert anonymous.json()["org_id"] == str(own.org_id)
    for tenant, foreign in ((own, other), (other, own)):
        for role in reversed(_READ):
            caller = tenant.users[role]
            expected = case.status if role in case.roles else 403
            if case.target:
                denied = await request_case(async_client, case, caller, foreign)
                assert denied.status_code == (404 if role in case.roles else 403), denied.text
                assert foreign.marker not in denied.text

            overrides = None
            if case.action == "apply" and role == "admin":
                alternative = Candidate(
                    org_id=tenant.org_id,
                    full_name="Second application fixture",
                    email=f"matrix-{uuid.uuid4().hex}@example.com",
                )
                committed_db.add(alternative)
                committed_db.commit()
                overrides = {"applicant": str(alternative.id)}
            linked_id = {"stage": "stage", "compare": "compared", "apply": "applicant"}.get(
                case.action, "cv_id" if "{cv_id}" in case.path else None
            )
            if linked_id and role in case.roles:
                mixed = await request_case(
                    async_client,
                    case,
                    caller,
                    tenant,
                    overrides={linked_id: foreign.resources[linked_id]},
                )
                assert mixed.status_code == 404, mixed.text

            result = await request_case(async_client, case, caller, tenant, overrides=overrides)
            assert result.status_code == expected, result.text
            if expected == case.status:
                assert foreign.marker not in result.text
                if case.action in {"identity", "refresh"}:
                    assert result.json()["org_id"] == str(tenant.org_id)
                    assert result.json()["role"] == role
                if case.action == "accept":
                    assert result.json()["org_id"] == str(tenant.org_id)
                    assert result.json()["role"] == "recruiter"
                if case.collection == "decisions":
                    assert result.json()["pagination"]["total_items"] == 1
                elif case.collection in {"jobs", "candidates", "audit", "fairness"}:
                    assert tenant.marker in result.text
                elif case.collection == "applications":
                    assert tenant.resources["application"] in result.text
                elif case.collection == "retention":
                    assert tenant.resources["due"] in result.text
                elif case.collection == "report":
                    assert result.json()["id"] == tenant.resources["report"]
                elif case.collection == "users":
                    assert all(
                        user["org_id"] == str(tenant.org_id) for user in result.json()["items"]
                    )
                elif case.collection == "models":
                    assert foreign.resources["model"] not in result.text
                if role == "viewer":
                    assert tenant.resources["private"] not in result.text
                    assert tenant.resources["unshortlisted"] not in result.text
