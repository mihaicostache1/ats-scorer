"""Organization Model (Tenant Workspace)."""

import uuid
from datetime import datetime
from typing import TYPE_CHECKING

from sqlalchemy import BigInteger, CheckConstraint, DateTime, Integer, String, false, func
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base_class import Base

if TYPE_CHECKING:
    from app.models.candidate import Candidate
    from app.models.job import Job
    from app.models.user import User

DEFAULT_RETENTION_MONTHS = 6
MAX_RETENTION_MONTHS = 1200


class Organization(Base):
    """Organization model representing workspace tenants."""

    __tablename__ = "organizations"
    __table_args__ = (
        CheckConstraint(
            f"retention_months BETWEEN 0 AND {MAX_RETENTION_MONTHS}",
            name="ck_organizations_retention_months",
        ),
        CheckConstraint("cv_storage_quota_bytes >= 0", name="cv_storage_quota_nonnegative"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    slug: Mapped[str] = mapped_column(String(100), nullable=False, unique=True)
    retention_months: Mapped[int] = mapped_column(
        Integer, server_default=str(DEFAULT_RETENTION_MONTHS)
    )
    auto_purge_enabled: Mapped[bool] = mapped_column(server_default=false())
    cv_storage_quota_bytes: Mapped[int | None] = mapped_column(BigInteger)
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
    users: Mapped[list["User"]] = relationship(
        "User", back_populates="organization", cascade="all, delete-orphan"
    )
    jobs: Mapped[list["Job"]] = relationship(
        "Job", back_populates="organization", cascade="all, delete-orphan"
    )
    candidates: Mapped[list["Candidate"]] = relationship(
        "Candidate", back_populates="organization", cascade="all, delete-orphan"
    )
