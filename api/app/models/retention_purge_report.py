"""One completed scheduled retention report per organization and UTC day."""

import uuid
from datetime import date, datetime
from typing import Any

from sqlalchemy import DateTime, ForeignKey, UniqueConstraint, func
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base_class import Base


class RetentionPurgeReport(Base):
    __tablename__ = "retention_purge_reports"
    __table_args__ = (
        UniqueConstraint("org_id", "run_date", name="uq_retention_purge_reports_org_run_date"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    org_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organizations.id", ondelete="CASCADE"))
    run_date: Mapped[date]
    cutoff_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    dry_run: Mapped[bool]
    items: Mapped[list[dict[str, Any]]] = mapped_column(JSONB)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.clock_timestamp()
    )
