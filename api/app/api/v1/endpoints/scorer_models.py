"""Organization model selection and the packaged evaluation summary."""

from typing import Any

from ats_scoring import MODEL_VERSION
from ats_scoring.schema import load_model_card
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.core.dependencies import get_current_admin, get_current_user, get_tenant_db
from app.models.job import Job
from app.models.job_rescore import JobRescore
from app.models.organization import Organization
from app.models.scorer_model import ScorerModel
from app.models.user import User
from app.schemas.job import JobStatus
from app.services.audit_service import log_audit_event
from app.services.rescoring import schedule_rescores
from app.services.scorer_models import (
    bundled_model,
    load_scorer_config,
    register_hybrid,
    selected_model,
)

router = APIRouter(prefix="/scorer-models", tags=["Scorer models"])


class ScorerModelResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    version: str
    type: str
    config_hash: str
    active: bool


class ActivateScorerModel(BaseModel):
    version: str = Field(min_length=1, max_length=50)


class ScorerModelActivation(BaseModel):
    model: ScorerModelResponse
    jobs_scheduled: int


@router.get("", operation_id="listScorerModels")
def list_scorer_models(
    admin: User = Depends(get_current_admin),
    db: Session = Depends(get_tenant_db),
) -> list[ScorerModelResponse]:
    models = list(db.scalars(select(ScorerModel).where(ScorerModel.org_id == admin.org_id)))
    active_version = next((model.version for model in models if model.active), MODEL_VERSION)
    if all(model.version != MODEL_VERSION for model in models):
        models.append(bundled_model(admin.org_id))
    return [
        ScorerModelResponse.model_validate(model).model_copy(
            update={"active": model.version == active_version}
        )
        for model in sorted(
            models, key=lambda model: (model.version != active_version, model.version)
        )
    ]


@router.get("/active", operation_id="getActiveScorerModel")
def get_active_scorer_model(
    user: User = Depends(get_current_user),
    db: Session = Depends(get_tenant_db),
) -> ScorerModelResponse:
    model = selected_model(db, user.org_id) or bundled_model(user.org_id)
    return ScorerModelResponse.model_validate(model).model_copy(update={"active": True})


@router.put("/active", operation_id="activateScorerModel")
def activate_scorer_model(
    payload: ActivateScorerModel,
    request: Request,
    admin: User = Depends(get_current_admin),
    db: Session = Depends(get_tenant_db),
) -> ScorerModelActivation:
    org_id = admin.org_id
    db.scalars(
        select(Organization.id).where(Organization.id == org_id).with_for_update(key_share=True)
    ).one()
    previous = selected_model(db, org_id)
    target = db.get(ScorerModel, (org_id, payload.version))
    if target is None:
        if payload.version != MODEL_VERSION:
            raise HTTPException(404, "Scorer model was not found.")
        target = register_hybrid(db, org_id)
    try:
        load_scorer_config(target)
    except ValueError as exc:
        raise HTTPException(409, "Scorer model is unavailable in this deployment.") from exc

    previous_version = previous.version if previous else MODEL_VERSION
    jobs_scheduled = 0
    if previous is not None and previous.version != target.version:
        previous.active = False
        db.flush()
    target.active = True
    db.flush()
    if previous_version != target.version:
        jobs_scheduled = schedule_rescores(
            db,
            select(Job.id).where(
                Job.org_id == org_id,
                or_(
                    Job.status == JobStatus.OPEN,
                    select(JobRescore.job_id).where(JobRescore.job_id == Job.id).exists(),
                ),
            ),
            wait_for_embeddings=False,
        )
        log_audit_event(
            db,
            org_id,
            "activate_scorer_model",
            "organization",
            target_id=org_id,
            user_id=admin.id,
            details={
                "from": previous_version,
                "to": target.version,
                "jobs_scheduled": jobs_scheduled,
            },
            request=request,
        )
    response = ScorerModelActivation(
        model=ScorerModelResponse.model_validate(target), jobs_scheduled=jobs_scheduled
    )
    db.commit()
    return response


@router.get("/evaluation", operation_id="getScorerEvaluation")
def get_scorer_evaluation(_user: User = Depends(get_current_user)) -> dict[str, Any]:
    card: dict[str, Any] = load_model_card()
    return card
