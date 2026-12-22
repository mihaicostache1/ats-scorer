"""Add a large synthetic workload to the demo org, for the F-30 front-end performance checks.

Adds `--size` candidates (10,000 by default) with parsed profiles and vectors, one open job with an
application for each of them, and `--audit` audit events, then scores the job through the real
scoring pipeline. It writes the parsed JSON and vectors directly, as the B-31 benchmark does
(docs/performance.md), so it takes seconds, not the hours that parsing 10,000 PDFs would. The
candidates are marked by their `@load.example.test` addresses and the job by its title.

It touches only the org you name and adds rows; it never changes or deletes what is there. Safe to
rerun: a second run finds the fixture and only scores what is not scored. Meant for a disposable
stack (`scripts/e2e-stack.sh`, docs/frontend-performance.md), not for a real workspace.

    python -m scripts.load_fixture [--org-slug larkfield] [--size 10000] [--audit 10000]
"""

import argparse
import sys
from time import perf_counter

from ats_scoring import EMBEDDING_MODEL_VERSION
from sqlalchemy import select, text

from app.db.session import SessionLocal
from app.models.job import Job
from app.models.organization import Organization
from app.models.pipeline_stage import PipelineStage
from app.services.scoring_pipeline import score_job_applications

JOB_TITLE = "Load test: Software Engineer"
EMAIL_DOMAIN = "load.example.test"
VECTOR = [1.0] + [0.0] * 383

# One profile per candidate: a skill from a small set, 0-11 years, and a vector leaning to one of
# eight axes, so scores spread across the bands instead of all landing on one value.
_CANDIDATES = """
WITH profiles AS (
    SELECT n, md5(:slug || n) AS seed,
           (ARRAY['Python', 'SQL', 'Docker', 'Rust', 'Go'])[1 + n % 5] AS skill
    FROM generate_series(1, :size) AS n
), inputs AS (
    SELECT n, left(seed, 8) || ' ' || right(seed, 8) AS name,
           left(seed, 16) || '@' || :domain AS email, skill,
           ARRAY(SELECT random() + CASE WHEN axis = 1 + n % 8 THEN 2 ELSE 0 END
                 FROM generate_series(1, 384) AS axis)::vector AS embedding
    FROM profiles
)
INSERT INTO candidates (
    id, org_id, full_name, email, parsed_data, parsed_data_original,
    embedding, embedding_model_version, embedding_ready
)
SELECT md5(:slug || n || 'candidate')::uuid, :org_id, name, email,
       profile, profile, embedding, :embedding_version, true
FROM inputs CROSS JOIN LATERAL (
    SELECT jsonb_build_object(
        'schema_version', '1.1', 'source', 'parser',
        'contact', jsonb_build_object('name', name, 'email', email),
        'headline', 'Software Engineer',
        'summary', 'Built and maintained ' || skill || ' services.',
        'experience_years', n % 12,
        'skills', jsonb_build_array(jsonb_build_object('raw', skill, 'normalized', skill)),
        'confidence', jsonb_build_object('/skills/0/raw', 1.0)
    ) AS profile
) AS parsed
ON CONFLICT (id) DO NOTHING
"""

_APPLICATIONS = """
INSERT INTO applications (id, org_id, job_id, candidate_id, stage_id, applied_at)
SELECT gen_random_uuid(), :org_id, :job_id, md5(:slug || n || 'candidate')::uuid, :stage_id,
       now() - n * interval '1 minute'
FROM generate_series(1, :size) AS n
ON CONFLICT (org_id, job_id, candidate_id) DO NOTHING
"""

_CVS = """
INSERT INTO cv_documents (
    id, org_id, candidate_id, storage_key, original_filename, content_type,
    size_bytes, sha256, status, created_at
)
SELECT gen_random_uuid(), :org_id, md5(:slug || n || 'candidate')::uuid,
       'synthetic/' || n || '/' || revision, 'synthetic.pdf', 'application/pdf', 2000,
       repeat('0', 64), 'parsed', now() - revision * interval '1 day'
FROM generate_series(1, :size) AS n CROSS JOIN generate_series(1, 2) AS revision
WHERE NOT EXISTS (
    SELECT 1 FROM cv_documents WHERE org_id = :org_id
      AND candidate_id = md5(:slug || n || 'candidate')::uuid
)
"""

_AUDIT = """
INSERT INTO audit_events (id, org_id, user_id, action, target_entity, target_id, details,
                          created_at)
SELECT gen_random_uuid(), :org_id,
       (SELECT id FROM users WHERE org_id = :org_id ORDER BY email LIMIT 1 OFFSET n % 3),
       (ARRAY['login', 'create_candidate', 'create_application', 'move_application_stage',
              'download_cv', 'correct_parsed_profile'])[1 + n % 6],
       (ARRAY['user', 'candidate', 'application', 'application', 'cv_document', 'candidate'])
           [1 + n % 6],
       md5(:slug || (1 + n % :size) || 'candidate')::uuid,
       jsonb_build_object('source', 'load_fixture'),
       now() - n * interval '7 minutes'
FROM generate_series(1, :audit) AS n
"""


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--org-slug", default="larkfield")
    parser.add_argument("--size", type=int, default=10_000, help="Candidates, all on one job.")
    parser.add_argument("--audit", type=int, default=10_000, help="Audit events to add.")
    args = parser.parse_args()
    slug = f"load-f30-{args.size}"

    started = perf_counter()
    with SessionLocal.begin() as db:
        org = db.scalar(select(Organization).where(Organization.slug == args.org_slug))
        if org is None:
            sys.exit(f"No organization '{args.org_slug}'. Run `make demo-data` first.")
        job = db.scalar(select(Job).where(Job.org_id == org.id, Job.title == JOB_TITLE))
        fresh = job is None
        if job is None:
            job = Job(
                org_id=org.id,
                title=JOB_TITLE,
                description="Build Python and SQL backend services",
                status="open",
                required_skills=["Python"],
                preferred_skills=["SQL"],
                min_experience_years=2,
                embedding=VECTOR,
                embedding_model_version=EMBEDDING_MODEL_VERSION,
            )
            db.add(job)
            db.flush()
        stage = db.scalars(
            select(PipelineStage).where(
                PipelineStage.org_id == org.id,
                PipelineStage.job_id.is_(None),
                PipelineStage.stage_type == "applied",
            )
        ).first()
        if stage is None:
            sys.exit("The organization has no default 'applied' stage.")
        base = {"org_id": org.id, "slug": slug, "size": args.size}
        db.execute(text("SELECT setseed(0.30)"))
        db.execute(
            text(_CANDIDATES),
            {**base, "domain": EMAIL_DOMAIN, "embedding_version": EMBEDDING_MODEL_VERSION},
        )
        db.execute(text(_APPLICATIONS), {**base, "job_id": job.id, "stage_id": stage.id})
        db.execute(text(_CVS), base)
        if fresh and args.audit:
            db.execute(text(_AUDIT), {**base, "audit": args.audit})
        org_id, job_id = org.id, job.id
        db.execute(text("ANALYZE candidates, applications, cv_documents, audit_events"))
    print(f"Seeded in {perf_counter() - started:.1f}s; scoring the job…")

    started = perf_counter()
    written = score_job_applications(SessionLocal, org_id, job_id)
    print(f"Scored {written} applications in {perf_counter() - started:.1f}s.")
    print(f"Job: {JOB_TITLE!r} ({job_id}) in '{args.org_slug}'.")


if __name__ == "__main__":
    main()
