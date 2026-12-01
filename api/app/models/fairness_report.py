"""Imported L-24 fairness report for one organization."""

import uuid
from datetime import date, datetime
from typing import Any

from sqlalchemy import DateTime, ForeignKey, Index, String, Text, UniqueConstraint, func
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base_class import Base


class FairnessReport(Base):
    __tablename__ = "fairness_reports"
    __table_args__ = (
        UniqueConstraint("org_id", "source_sha256", name="uq_fairness_reports_org_source"),
        Index("ix_fairness_reports_org_latest", "org_id", "report_date", "created_at", "id"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    org_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organizations.id", ondelete="CASCADE"))
    report: Mapped[dict[str, Any]] = mapped_column(JSONB)
    model_version: Mapped[str] = mapped_column(Text)
    report_date: Mapped[date]
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    source_sha256: Mapped[str] = mapped_column(String(64))
