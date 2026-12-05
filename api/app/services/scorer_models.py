"""Register hybrid configurations and resolve the selected version for scoring."""

import uuid
from dataclasses import asdict

from ats_scoring import MODEL_VERSION, get_model_version
from ats_scoring.config import DEFAULT_CONFIG, ScorerConfig, parse_config
from sqlalchemy import SQLColumnExpression, func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app.models.scorer_model import ScorerModel
from app.services.scoring_inputs import scoring_digest


class ModelUnavailable(ValueError):
    """This process cannot run the selected model."""


def _hybrid_record(org_id: uuid.UUID, config: ScorerConfig) -> ScorerModel:
    payload = {
        "scorer_version": config.scorer_version,
        "weights": dict(config.weights),
        "skills": {
            "required_weight": config.required_skill_weight,
            "preferred_weight": config.preferred_skill_weight,
        },
        "embedding": asdict(config.embedding),
        "title": {"older_title_factor": config.older_title_factor},
        "bands": asdict(config.bands),
    }
    return ScorerModel(
        org_id=org_id,
        version=get_model_version(config),
        type="hybrid",
        config_hash=scoring_digest(payload),
        config=payload,
        active=False,
    )


def bundled_model(org_id: uuid.UUID) -> ScorerModel:
    return _hybrid_record(org_id, DEFAULT_CONFIG)


def _check_supported(config: ScorerConfig) -> None:
    embedding = config.embedding
    installed = DEFAULT_CONFIG.embedding
    if config.scorer_version != DEFAULT_CONFIG.scorer_version or (
        embedding.model,
        embedding.revision,
        embedding.dimensions,
    ) != (installed.model, installed.revision, installed.dimensions):
        raise ModelUnavailable("Model requires a different scorer or embedding deployment.")


def register_hybrid(
    db: Session, org_id: uuid.UUID, config: ScorerConfig = DEFAULT_CONFIG
) -> ScorerModel:
    """Register a configuration idempotently and preserve any existing selection."""
    _check_supported(config)
    model = _hybrid_record(org_id, config)
    db.execute(
        insert(ScorerModel)
        .values(
            org_id=org_id,
            version=model.version,
            type=model.type,
            config_hash=model.config_hash,
            config=model.config,
        )
        .on_conflict_do_nothing(index_elements=[ScorerModel.org_id, ScorerModel.version])
    )
    registered = db.get(ScorerModel, (org_id, model.version))
    if registered is None or (
        registered.type != model.type or registered.config_hash != model.config_hash
    ):
        raise ValueError(f"Conflicting registry entry for {model.version}.")
    return registered


def selected_model(db: Session, org_id: uuid.UUID) -> ScorerModel | None:
    return db.scalar(
        select(ScorerModel)
        .where(ScorerModel.org_id == org_id, ScorerModel.active)
        .execution_options(populate_existing=True)
    )


def selected_model_version(
    org_id: uuid.UUID | SQLColumnExpression[uuid.UUID],
) -> SQLColumnExpression[str]:
    # Also covers tenants created directly in the database with no registry rows.
    return func.coalesce(
        select(ScorerModel.version)
        .where(ScorerModel.org_id == org_id, ScorerModel.active)
        .correlate_except(ScorerModel)
        .scalar_subquery(),
        MODEL_VERSION,
    )


def load_scorer_config(model: ScorerModel | None) -> ScorerConfig:
    if model is None:
        return DEFAULT_CONFIG
    if model.type != "hybrid":
        raise ModelUnavailable(f"Unsupported scorer type: {model.type}.")
    config = parse_config(model.config)
    _check_supported(config)
    if (
        get_model_version(config) != model.version
        or scoring_digest(model.config) != model.config_hash
    ):
        raise ModelUnavailable(f"Configuration does not match registered model {model.version}.")
    return config
