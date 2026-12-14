"""Register the production hybrid scorer and its per-organization selection."""

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "021_scorer_models"
down_revision: str = "020_merge_purge_quota"
branch_labels = None
depends_on = None

# Snapshot the scoring configuration used when this migration was created.
_VERSION = "hybrid-1.2.0+w.c754da5b.e.4369349b.t.fef65952"
_CONFIG_HASH = "642ff521fbb2ea92dfa0a390144f5dfa5115d53870ed79a9659b2f033cec659a"
_CONFIG = """{
    "scorer_version": "hybrid-1.2.0",
    "weights": {
        "skill_overlap": 0.3, "embedding_similarity": 0.35, "experience_fit": 0.1,
        "title_similarity": 0.15, "text_similarity": 0.1
    },
    "skills": {"required_weight": 1.0, "preferred_weight": 0.5},
    "embedding": {
        "model": "intfloat/multilingual-e5-small",
        "revision": "614241f622f53c4eeff9890bdc4f31cfecc418b3",
        "dimensions": 384, "cosine_floor": 0.8, "cosine_ceiling": 0.95
    },
    "title": {"older_title_factor": 0.8},
    "bands": {"strong": 70.0, "moderate": 50.0}
}"""


def upgrade() -> None:
    op.create_table(
        "scorer_models",
        sa.Column(
            "org_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("organizations.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("version", sa.String(50), primary_key=True),
        sa.Column("type", sa.String(32), nullable=False),
        sa.Column("config_hash", sa.String(64), nullable=False),
        sa.Column("config", postgresql.JSONB(), nullable=False),
        sa.Column("active", sa.Boolean(), server_default=sa.false(), nullable=False),
    )
    op.create_index(
        "uq_scorer_models_active",
        "scorer_models",
        ["org_id"],
        unique=True,
        postgresql_where=sa.text("active"),
    )
    op.execute(f"""
        INSERT INTO scorer_models (org_id, version, type, config_hash, config, active)
        SELECT id, '{_VERSION}', 'hybrid', '{_CONFIG_HASH}', '{_CONFIG}'::jsonb, true
        FROM organizations
    """)
    op.execute("GRANT SELECT, INSERT ON scorer_models TO ats_app")
    op.execute("GRANT UPDATE (active) ON scorer_models TO ats_app")


def downgrade() -> None:
    op.drop_table("scorer_models")
