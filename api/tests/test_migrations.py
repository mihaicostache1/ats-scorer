"""Tests for Alembic Database Migration Upgrade & Downgrade Lifecycle."""

import os

import pytest
from alembic.config import Config
from sqlalchemy import Engine, create_engine, text
from sqlalchemy.exc import ProgrammingError

from alembic import command
from app.core.config import settings
from app.models import Base
from app.services.scoring_inputs import scoring_digest


def _check_audit_permissions(engine: Engine) -> None:
    with engine.begin() as conn:
        conn.execute(text("SET LOCAL ROLE ats_app"))
        # Tables created on other branches than 017_append_only_audit are granted by the merges.
        for table in ("job_rescores", "retention_purge_reports"):
            can_manage = conn.scalar(
                text("""
                    SELECT bool_and(has_table_privilege(:table, privilege))
                    FROM unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE']) AS privilege
                """),
                {"table": table},
            )
            assert can_manage is True, table
        org_id = conn.scalar(
            text("INSERT INTO organizations (name, slug) VALUES ('Audit', 'audit') RETURNING id")
        )
        user_id = conn.scalar(
            text("""
                INSERT INTO users (org_id, email, hashed_password, full_name, role)
                VALUES (:org_id, 'audit@example.org', 'hash', 'Audit admin', 'admin')
                RETURNING id
            """),
            {"org_id": org_id},
        )
        event_id = conn.scalar(
            text("""
                INSERT INTO audit_events (org_id, user_id, action, target_entity)
                VALUES (:org_id, :user_id, 'insert_test', 'organization') RETURNING id
            """),
            {"org_id": org_id, "user_id": user_id},
        )
        assert event_id is not None
        for sql in (
            "UPDATE audit_events SET action = 'tampered' WHERE id = :id",
            "DELETE FROM audit_events WHERE id = :id",
            "TRUNCATE audit_events",
        ):
            with pytest.raises(ProgrammingError) as denied, conn.begin_nested():
                conn.execute(text(sql), {"id": event_id})
            error = denied.value.orig
            assert (getattr(error, "sqlstate", None) or getattr(error, "pgcode", None)) == "42501"

        # A permitted deletion of a referenced record cannot change the audit snapshot either.
        conn.execute(text("DELETE FROM organizations WHERE id = :id"), {"id": org_id})
        assert conn.execute(
            text("SELECT org_id, user_id, action FROM audit_events WHERE id = :id"),
            {"id": event_id},
        ).one() == (org_id, user_id, "insert_test")


def _check_embedding_schema(engine_url: str, *, version_column: bool) -> None:
    engine = create_engine(engine_url)
    with engine.connect() as conn:
        for table in ("candidates", "jobs"):
            assert (
                conn.scalar(
                    text(
                        "SELECT format_type(atttypid, atttypmod) FROM pg_attribute "
                        "WHERE attrelid = to_regclass(:table) AND attname = 'embedding'"
                    ),
                    {"table": table},
                )
                == "vector(384)"
            )
            definition = conn.scalar(
                text("SELECT indexdef FROM pg_indexes WHERE indexname = :index"),
                {"index": f"idx_{table}_embedding_hnsw"},
            )
            assert (
                definition is not None and "USING hnsw (embedding vector_cosine_ops)" in definition
            )
            has_version = conn.scalar(
                text(
                    "SELECT EXISTS (SELECT 1 FROM information_schema.columns "
                    "WHERE table_schema = current_schema() AND table_name = :table "
                    "AND column_name = 'embedding_model_version')"
                ),
                {"table": table},
            )
            assert has_version is version_column
            pending = conn.scalar(
                text("SELECT indexdef FROM pg_indexes WHERE indexname = :index"),
                {"index": f"ix_{table}_embeddings_pending"},
            )
            if version_column:
                assert pending is not None and "embedding_model_version IS NULL" in pending
                if table == "candidates":
                    assert "embedding_ready" in pending
            else:
                assert pending is None
    engine.dispose()


def test_alembic_migration_lifecycle() -> None:
    """Test alembic upgrade head and alembic downgrade base cycle."""
    # Ensure database is clean before migrations
    engine = create_engine(settings.DATABASE_URL)
    Base.metadata.drop_all(engine)
    with engine.connect() as conn:
        conn.execute(text("DROP TABLE IF EXISTS alembic_version"))
        conn.commit()
    engine.dispose()
    # Locate alembic.ini from api root
    base_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    alembic_cfg = Config(os.path.join(base_dir, "alembic.ini"))

    # Test downgrade to base
    command.downgrade(alembic_cfg, "base")

    # Test upgrade to head from empty schema
    command.upgrade(alembic_cfg, "head")
    _check_embedding_schema(settings.DATABASE_URL, version_column=True)

    # B-17 round trip leaves the original vector columns and indexes in place.
    command.downgrade(alembic_cfg, "010_candidate_duplicate_warnings")
    _check_embedding_schema(settings.DATABASE_URL, version_column=False)
    with engine.begin() as conn:
        conn.execute(
            text("""
            WITH tenant AS (
                INSERT INTO organizations (name, slug) VALUES ('Migration test', 'migration-test')
                RETURNING id
            )
            INSERT INTO candidates (org_id, full_name, email, parsed_data)
            SELECT id, 'Example Candidate', 'candidate@example.org', '{"schema_version":"1.0"}'
            FROM tenant
        """)
        )
        conn.execute(
            text("""
            INSERT INTO cv_documents (
                org_id, candidate_id, storage_key, original_filename, content_type,
                size_bytes, sha256, status, created_at
            )
            SELECT c.org_id, c.id, d.status, 'cv.pdf', 'application/pdf',
                100, repeat('a', 64), d.status, now() + d.delay
            FROM candidates AS c CROSS JOIN (
                VALUES ('parsed', interval '0 seconds'), ('failed', interval '1 second')
            ) AS d(status, delay)
            WHERE c.email = 'candidate@example.org'
        """)
        )
    command.upgrade(alembic_cfg, "head")
    _check_embedding_schema(settings.DATABASE_URL, version_column=True)
    with engine.connect() as conn:
        assert conn.scalar(text("SELECT embedding_ready FROM candidates")) is True
        version, scorer_type, config_hash, config, active = conn.execute(
            text("SELECT version, type, config_hash, config, active FROM scorer_models")
        ).one()
        assert version == "hybrid-1.2.0+w.c754da5b.e.4369349b.t.fef65952"
        assert (scorer_type, active) == ("hybrid", True)
        assert config_hash == scoring_digest(config)

    command.downgrade(alembic_cfg, "014_candidate_deletions")
    with engine.begin() as conn:
        conn.execute(
            text("""
                INSERT INTO candidate_deletions
                    (id, org_id, candidate_id, status, storage_keys, attempts)
                SELECT gen_random_uuid(), id, gen_random_uuid(), 'failed', '["legacy/cv.pdf"]', 3
                FROM organizations WHERE slug = 'migration-test'
            """)
        )
        conn.execute(
            text("""
                WITH new_jobs AS (
                    INSERT INTO jobs (org_id, title, description)
                    SELECT candidate.org_id, statuses.status, 'Migration test'
                    FROM candidates AS candidate
                    CROSS JOIN (VALUES ('active'), ('rejected'), ('withdrawn')) AS statuses(status)
                    RETURNING id, org_id, title
                ), stage AS (
                    INSERT INTO pipeline_stages (org_id, name, stage_order, stage_type)
                    SELECT org_id, 'Rejected', 1, 'rejected' FROM candidates
                    RETURNING id, org_id
                ), seeded_applications AS (
                    INSERT INTO applications
                        (org_id, job_id, candidate_id, stage_id, status, updated_at)
                    SELECT job.org_id, job.id, candidate.id, stage.id, job.title,
                           timestamptz '2024-01-03T00:00:00Z'
                    FROM new_jobs AS job
                    JOIN candidates AS candidate ON candidate.org_id = job.org_id
                    JOIN stage ON stage.org_id = job.org_id
                    RETURNING id, org_id, stage_id, status
                )
                INSERT INTO application_stage_history
                    (org_id, application_id, to_stage_id, moved_at)
                SELECT org_id, id, stage_id, timestamptz '2024-01-02T00:00:00Z'
                FROM seeded_applications WHERE status = 'rejected'
            """)
        )
        conn.execute(
            text("""
                INSERT INTO audit_events (org_id, action, target_entity, target_id, details)
                SELECT org_id, 'move_application_stage', 'application', id,
                       jsonb_build_object('from', 'Private label', 'to', 'Private label',
                                          'has_reason', true)
                FROM applications WHERE status = 'rejected'
                UNION ALL
                SELECT org_id, 'upload_cv', 'cv_document', id,
                       jsonb_build_object('original_filename', 'private.pdf', 'size_bytes', 100)
                FROM cv_documents WHERE status = 'parsed'
            """)
        )
    # Existing organizations keep the configured default quota after upgrading from main.
    command.upgrade(alembic_cfg, "018_merge_audit_rescoring")
    command.upgrade(alembic_cfg, "head")
    with engine.connect() as conn:
        receipt = conn.execute(
            text("""
                SELECT status, storage_keys, attempts, next_attempt_at <= now()
                FROM candidate_deletions
            """)
        ).one()
        assert receipt == ("retrying", ["legacy/cv.pdf"], 3, True)
        assert conn.execute(
            text(
                "SELECT retention_months, auto_purge_enabled, cv_storage_quota_bytes "
                "FROM organizations"
            )
        ).one() == (6, False, None)
        assert (
            conn.scalar(
                text("""
            SELECT bool_and(human_only_assessment = false
                AND human_only_recorded_by IS NULL AND human_only_recorded_at IS NULL)
            FROM applications
        """)
            )
            is True
        )
        candidate_id = conn.scalar(text("SELECT id FROM candidates"))
        assert dict(conn.execute(text("SELECT action, details FROM audit_events")).all()) == {
            "move_application_stage": {"candidate_id": str(candidate_id), "has_reason": True},
            "upload_cv": {"size_bytes": 100},
        }
        assert conn.execute(
            text("""
                SELECT status, (closed_at AT TIME ZONE 'UTC')::date::text
                FROM applications ORDER BY status
            """)
        ).all() == [
            ("active", None),
            ("rejected", "2024-01-02"),
            ("withdrawn", "2024-01-03"),
        ]

    # Verify downgrade again to test clean rollback
    command.downgrade(alembic_cfg, "base")

    # Re-apply upgrade to head for remaining tests
    command.upgrade(alembic_cfg, "head")
    _check_audit_permissions(engine)
    engine.dispose()
