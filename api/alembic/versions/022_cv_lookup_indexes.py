"""Support latest CV lookups and legacy CV keys in the upload quota check."""

import sqlalchemy as sa

from alembic import op

revision: str = "022_cv_lookup_indexes"
down_revision: str = "021_scorer_models"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_index(
        "ix_cv_documents_latest_by_candidate",
        "cv_documents",
        ["org_id", "candidate_id", sa.text("created_at DESC"), sa.text("id DESC")],
        postgresql_include=["status"],
    )
    op.drop_index("idx_cv_documents_org_candidate", table_name="cv_documents")
    op.create_index(
        "ix_candidates_org_legacy_cv_key",
        "candidates",
        ["org_id"],
        postgresql_where=sa.text("cv_file_path IS NOT NULL"),
    )


def downgrade() -> None:
    op.drop_index("ix_candidates_org_legacy_cv_key", table_name="candidates")
    op.create_index("idx_cv_documents_org_candidate", "cv_documents", ["org_id", "candidate_id"])
    op.drop_index("ix_cv_documents_latest_by_candidate", table_name="cv_documents")
