"""Durable background scoring work, coalesced by job."""

import uuid
from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, Index, Integer, String, text
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base_class import Base


class JobRescore(Base):
    __tablename__ = "job_rescores"
    __table_args__ = (
        Index(
            "ix_job_rescores_due",
            "model_version",
            "run_after",
            postgresql_where=text("run_after IS NOT NULL"),
        ),
    )

    job_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("jobs.id", ondelete="CASCADE"), primary_key=True
    )
    request_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True))
    model_version: Mapped[str] = mapped_column(String(50))
    run_after: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    wait_for_embeddings_until: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    lease_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    attempts: Mapped[int] = mapped_column(Integer, server_default="0")
