"""Merge the candidate retention and job rescoring migration histories.

Revision ID: 017_merge_retention_rescores
Revises: 016_candidate_retention, 016_job_rescores
"""

revision: str = "017_merge_retention_rescores"
down_revision: tuple[str, str] = ("016_candidate_retention", "016_job_rescores")
branch_labels = None
depends_on = None


def upgrade() -> None:
    pass


def downgrade() -> None:
    pass
