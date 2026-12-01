"""Job Model (Job Postings)."""

import uuid
from datetime import datetime
from typing import TYPE_CHECKING, Any

from pgvector.sqlalchemy import Vector
from sqlalchemy import DateTime, ForeignKey, Index, Integer, String, Text, case, func, select, text
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, column_property, mapped_column, relationship

from app.db.base_class import Base
from app.models.application import Application
from app.models.application_score import ApplicationScore
from app.models.job_rescore import JobRescore

if TYPE_CHECKING:
    from app.models.organization import Organization
    from app.models.pipeline_stage import PipelineStage


class Job(Base):
    """Job posting model within an organization tenant."""

    __tablename__ = "jobs"

    __table_args__ = (
        Index(
            "ix_jobs_embeddings_pending",
            "id",
            postgresql_where=text("embedding_model_version IS NULL"),
        ),
        Index(
            "idx_jobs_embedding_hnsw",
            "embedding",
            postgresql_using="hnsw",
            postgresql_ops={"embedding": "vector_cosine_ops"},
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    org_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    department: Mapped[str | None] = mapped_column(String(100), nullable=True)
    location: Mapped[str | None] = mapped_column(String(100), nullable=True)
    employment_type: Mapped[str] = mapped_column(String(50), default="full_time", nullable=False)
    status: Mapped[str] = mapped_column(String(50), default="draft", nullable=False)
    description: Mapped[str] = mapped_column(Text, nullable=False)
    required_skills: Mapped[list[Any]] = mapped_column(JSONB, server_default="[]", nullable=False)
    preferred_skills: Mapped[list[Any]] = mapped_column(JSONB, server_default="[]", nullable=False)
    min_experience_years: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    embedding: Mapped[list[float] | None] = mapped_column(Vector(384), nullable=True)
    embedding_model_version: Mapped[str | None] = mapped_column(String(255), nullable=True)
    created_by: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )

    scores_computed_at: Mapped[datetime | None] = column_property(
        select(func.max(ApplicationScore.computed_at))
        .join(Application, Application.id == ApplicationScore.application_id)
        .where(
            Application.job_id == id,
            Application.org_id == org_id,
            ApplicationScore.org_id == org_id,
            ApplicationScore.is_current,
        )
        .correlate_except(Application, ApplicationScore)
        .scalar_subquery()
    )
    _rescore_status: Mapped[str | None] = column_property(
        select(case((JobRescore.run_after.is_(None), "failed"), else_="rescoring"))
        .where(JobRescore.job_id == id)
        .correlate_except(JobRescore)
        .scalar_subquery()
    )

    @property
    def scoring_status(self) -> str:
        if self._rescore_status is not None:
            return self._rescore_status
        return "ready" if self.scores_computed_at is not None else "idle"

    # Relationships
    organization: Mapped["Organization"] = relationship("Organization", back_populates="jobs")
    pipeline_stages: Mapped[list["PipelineStage"]] = relationship(
        "PipelineStage", back_populates="job", cascade="all, delete-orphan"
    )
    applications: Mapped[list["Application"]] = relationship(
        "Application", back_populates="job", cascade="all, delete-orphan"
    )
