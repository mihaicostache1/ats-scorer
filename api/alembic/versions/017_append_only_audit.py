"""Merge B-23 and B-25 and make the audit log append-only for the runtime role.

Revision ID: 017_append_only_audit
Revises: 016_candidate_retention, 016_fairness_reports
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "017_append_only_audit"
down_revision: tuple[str, str] = ("016_candidate_retention", "016_fairness_reports")
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_APPLICATION_TABLES = """
    organizations, users, jobs, pipeline_stages, candidates, applications,
    application_stage_history, scores, consent_records, cv_documents, user_invitations,
    application_scores, decision_events, candidate_deletions, candidate_retention_extensions,
    fairness_reports
"""


def upgrade() -> None:
    op.execute("""
        UPDATE audit_events AS event
        SET details = event.details || jsonb_build_object('candidate_id', application.candidate_id)
        FROM applications AS application
        WHERE event.action = 'move_application_stage' AND event.target_entity = 'application'
          AND event.target_id = application.id AND event.org_id = application.org_id
          AND NOT (event.details ? 'candidate_id')
    """)
    # Keep only operational fields on legacy candidate-related events before locking the table.
    op.execute("""
        WITH allowed(action, fields) AS (VALUES
            ('create_candidate', ARRAY['consent_given']),
            ('update_candidate', ARRAY['changed_fields']),
            ('correct_parsed_profile', ARRAY['changed_fields', 'schema_version']),
            ('create_application', ARRAY['job_id', 'candidate_id', 'stage_id']),
            ('move_application_stage',
                ARRAY['job_id', 'candidate_id', 'from_stage_id', 'to_stage_id', 'has_reason']),
            ('upload_cv', ARRAY['candidate_id', 'size_bytes']),
            ('retry_cv', ARRAY['candidate_id', 'error_code']),
            ('download_cv', ARRAY['candidate_id']),
            ('delete_candidate', ARRAY['applications_deleted', 'cv_files_scheduled']),
            ('export_candidate', ARRAY[]::text[]),
            ('extend_candidate_retention', ARRAY['previous_due_at', 'retain_until'])
        )
        UPDATE audit_events AS event
        SET details = (
            SELECT COALESCE(jsonb_object_agg(field, event.details -> field), '{}'::jsonb)
            FROM unnest(allowed.fields) AS field WHERE event.details ? field
        )
        FROM allowed
        WHERE event.action = allowed.action AND event.details - allowed.fields <> '{}'::jsonb
    """)

    # A parent deletion must never rewrite or remove historical audit rows.
    op.drop_constraint("fk_audit_events_user_id_users", "audit_events", type_="foreignkey")
    op.drop_constraint("fk_audit_events_org_id_organizations", "audit_events", type_="foreignkey")
    op.drop_index("idx_audit_events_org_created", table_name="audit_events")
    op.create_index(
        "idx_audit_events_org_created",
        "audit_events",
        ["org_id", sa.text("created_at DESC"), sa.text("id DESC")],
    )

    op.execute("""
        DO $$ BEGIN
            IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'ats_app') THEN
                CREATE ROLE ats_app NOLOGIN;
            END IF;
            EXECUTE format('GRANT USAGE ON SCHEMA %I TO ats_app', current_schema());
        END $$
    """)
    op.execute(f"GRANT SELECT, INSERT, UPDATE, DELETE ON {_APPLICATION_TABLES} TO ats_app")
    op.execute("REVOKE ALL PRIVILEGES ON audit_events FROM PUBLIC, ats_app")
    op.execute("GRANT SELECT, INSERT ON audit_events TO ats_app")
    op.execute("""
        DO $$ BEGIN
            IF has_table_privilege('ats_app', 'audit_events', 'DELETE, TRUNCATE, TRIGGER')
               OR has_any_column_privilege('ats_app', 'audit_events', 'UPDATE')
               OR EXISTS (
                    SELECT FROM pg_roles
                    WHERE rolname = 'ats_app' AND (
                        rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls
                        OR oid IN (SELECT member FROM pg_auth_members)
                        OR oid = (
                            SELECT relowner FROM pg_class WHERE oid = 'audit_events'::regclass
                        )
                        OR oid = (
                            SELECT nspowner FROM pg_namespace WHERE nspname = current_schema()
                        )
                        OR oid = (SELECT datdba FROM pg_database WHERE datname = current_database())
                    )
               )
            THEN
                RAISE EXCEPTION 'ats_app must be a non-owner runtime role without audit writes';
            END IF;
        END $$
    """)


def downgrade() -> None:
    op.execute("GRANT UPDATE, DELETE ON audit_events TO ats_app")
    op.drop_index("idx_audit_events_org_created", table_name="audit_events")
    op.create_index(
        "idx_audit_events_org_created", "audit_events", ["org_id", sa.text("created_at DESC")]
    )
    # Keep snapshots whose parent was deleted while this revision was active.
    op.create_foreign_key(
        "fk_audit_events_org_id_organizations",
        "audit_events",
        "organizations",
        ["org_id"],
        ["id"],
        ondelete="CASCADE",
        postgresql_not_valid=True,
    )
    op.create_foreign_key(
        "fk_audit_events_user_id_users",
        "audit_events",
        "users",
        ["user_id"],
        ["id"],
        ondelete="SET NULL",
        postgresql_not_valid=True,
    )
