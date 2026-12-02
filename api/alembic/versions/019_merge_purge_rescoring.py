"""Merge the retention purge and job rescoring migration histories.

Revision ID: 019_merge_purge_rescoring
Revises: 018_human_only_assessment, 017_merge_retention_rescores
"""

revision: str = "019_merge_purge_rescoring"
down_revision: tuple[str, str] = ("018_human_only_assessment", "017_merge_retention_rescores")
branch_labels = None
depends_on = None


def upgrade() -> None:
    pass


def downgrade() -> None:
    pass
