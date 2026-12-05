"""Candidate Model."""

import uuid
from datetime import datetime
from typing import TYPE_CHECKING, Any

from pgvector.sqlalchemy import Vector
from sqlalchemy import Boolean, DateTime, ForeignKey, Index, String, Text, func, text
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base_class import Base

if TYPE_CHECKING:
    from app.models.application import Application
    from app.models.consent_record import ConsentRecord
    from app.models.cv_document import CvDocument
    from app.models.organization import Organization


class Candidate(Base):
    """Candidate model holding parsed resume text, skills, and embeddings."""

    __tablename__ = "candidates"

    __table_args__ = (
        Index("ix_candidates_org_email", "org_id", "email"),
        Index(
            "ix_candidates_org_legacy_cv_key",
            "org_id",
            postgresql_where=text("cv_file_path IS NOT NULL"),
        ),
        Index(
            "ix_candidates_embeddings_pending",
            "id",
            postgresql_where=text("embedding_ready AND embedding_model_version IS NULL"),
        ),
        Index(
            "idx_candidates_embedding_hnsw",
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
    full_name: Mapped[str] = mapped_column(String(255), nullable=False)
    email: Mapped[str] = mapped_column(String(255), nullable=False)
    phone: Mapped[str | None] = mapped_column(String(50), nullable=True)
    location: Mapped[str | None] = mapped_column(String(255), nullable=True)
    cv_file_path: Mapped[str | None] = mapped_column(Text, nullable=True)
    raw_text: Mapped[str | None] = mapped_column(Text, nullable=True)
    parsed_data: Mapped[dict[str, Any]] = mapped_column(JSONB, server_default="{}", nullable=False)
    # Parser snapshot for review; recruiter edits only parsed_data (B-14).
    parsed_data_original: Mapped[dict[str, Any]] = mapped_column(
        JSONB, server_default="{}", nullable=False
    )
    parsed_profile_reviewed_by: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    parsed_profile_reviewed_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    embedding: Mapped[list[float] | None] = mapped_column(Vector(384), nullable=True)
    embedding_model_version: Mapped[str | None] = mapped_column(String(255), nullable=True)
    embedding_ready: Mapped[bool] = mapped_column(Boolean, server_default=text("false"))
    embedding_name_aliases: Mapped[list[str]] = mapped_column(JSONB, server_default="[]")
    protected_attributes: Mapped[dict[str, Any]] = mapped_column(
        JSONB, server_default="{}", nullable=False
    )
    is_anonymized: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    consent_given_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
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

    # Relationships
    organization: Mapped["Organization"] = relationship("Organization", back_populates="candidates")
    applications: Mapped[list["Application"]] = relationship(
        "Application", back_populates="candidate", cascade="all, delete-orphan"
    )
    consent_records: Mapped[list["ConsentRecord"]] = relationship(
        "ConsentRecord", back_populates="candidate"
    )
    cv_documents: Mapped[list["CvDocument"]] = relationship(
        "CvDocument", back_populates="candidate", cascade="all, delete-orphan"
    )
