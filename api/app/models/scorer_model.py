"""Versioned scoring configurations and the active selection for each tenant."""

import uuid
from typing import Any

from sqlalchemy import ForeignKey, Index, String, false
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base_class import Base


class ScorerModel(Base):
    __tablename__ = "scorer_models"

    org_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("organizations.id", ondelete="CASCADE"), primary_key=True
    )
    version: Mapped[str] = mapped_column(String(50), primary_key=True)
    type: Mapped[str] = mapped_column(String(32))
    config_hash: Mapped[str] = mapped_column(String(64))
    config: Mapped[dict[str, Any]] = mapped_column(JSONB)
    active: Mapped[bool] = mapped_column(server_default=false())

    __table_args__ = (
        Index("uq_scorer_models_active", org_id, unique=True, postgresql_where=active),
    )
