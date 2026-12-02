"""Application Model (Candidate Job Applications)."""

import uuid
from datetime import datetime
from typing import TYPE_CHECKING

from sqlalchemy import DateTime, ForeignKey, String, Text, UniqueConstraint, false, func
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base_class import Base

if TYPE_CHECKING:
    from app.models.application_score import ApplicationScore
    from app.models.application_stage_history import ApplicationStageHistory
    from app.models.candidate import Candidate
    from app.models.job import Job
    from app.models.pipeline_stage import PipelineStage
    from app.models.score import Score


class Application(Base):
    """Application model linking candidates to job postings and hiring stages."""

    __tablename__ = "applications"

    __table_args__ = (
        UniqueConstraint("org_id", "job_id", "candidate_id", name="uq_applications_job_candidate"),
        UniqueConstraint("org_id", "id", name="uq_applications_org_id"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    org_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    job_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("jobs.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    candidate_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("candidates.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    stage_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("pipeline_stages.id", ondelete="RESTRICT"),
        nullable=False,
        index=True,
    )
    status: Mapped[str] = mapped_column(String(50), default="active", nullable=False)
    rejection_reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    human_only_assessment: Mapped[bool] = mapped_column(default=False, server_default=false())
    human_only_recorded_by: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL")
    )
    human_only_recorded_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    applied_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    closed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )

    # Relationships
    job: Mapped["Job"] = relationship("Job", back_populates="applications")
    candidate: Mapped["Candidate"] = relationship("Candidate", back_populates="applications")
    stage: Mapped["PipelineStage"] = relationship("PipelineStage", back_populates="applications")
    scores: Mapped[list["Score"]] = relationship(
        "Score", back_populates="application", cascade="all, delete-orphan"
    )
    score_history: Mapped[list["ApplicationScore"]] = relationship(
        back_populates="application", passive_deletes="all"
    )
    stage_history: Mapped[list["ApplicationStageHistory"]] = relationship(
        "ApplicationStageHistory", back_populates="application", cascade="all, delete-orphan"
    )
