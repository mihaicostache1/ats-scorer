"""Build the L-32 demo organization: Larkfield Software, its three personas, five jobs.

`make demo-data` runs this inside a one-off API container, next to a private copy of the API
(scripts/demo-data.sh). The demo script that uses the data is docs/demo-script.md.

1. Organization, pipeline stages, active scorer and the personas of docs/scope.md, written to the
   database: Priya (admin), Maya (recruiter) and Daniel (hiring manager, viewer).
2. The fairness report the ML lead published for the active scorer (L-24), imported for Priya.
3. As Maya, through the API: five open jobs, 300 synthetic candidates with their PDF CVs, and
   their applications. The worker extracts, parses, embeds and scores them like any upload.
4. The jobs, candidates and applications are dated over the last weeks, not all today, so tables
   and cards read like a hiring process that has been running (spread_dates).
5. As Maya: a few decisions on two jobs (shortlist, interview, two rejections with a reason),
   so Daniel has a shortlist and the audit log has decisions in it.

Safe to run again: the organization, users, jobs, candidates and applications are matched by
slug, email or title and reused, and decisions are only made on a job nobody has decided on yet.
"""

import argparse
import asyncio
import datetime as dt
import json
import pathlib
import random
import sys
import time
import uuid
from typing import Any

import httpx
from sqlalchemy import select, update

from app.core.security import hash_password
from app.db.session import SessionLocal
from app.models.application import Application
from app.models.candidate import Candidate
from app.models.cv_document import CvDocument
from app.models.job import Job
from app.models.organization import Organization
from app.models.user import User
from app.services.pipeline_service import seed_default_stages
from app.services.scorer_models import register_hybrid, selected_model
from scripts.import_fairness_reports import main as import_fairness_reports
from scripts.seed_applications import (
    PASSWORD,
    apply,
    check,
    ensure_candidate,
    get_all,
    load_cvs,
    log,
    queue_scoring,
    ranked_summary,
    upload_cv,
    wait_for_parsing,
)

ORG_SLUG = "larkfield"
ORG_NAME = "Larkfield Software"
# The personas of docs/scope.md §3. `.example` is a reserved domain, so no mail can go anywhere.
USERS = (
    ("priya@larkfield.example", "Priya Nair", "admin"),
    ("maya@larkfield.example", "Maya Collins", "recruiter"),
    ("daniel@larkfield.example", "Daniel Novak", "viewer"),
)
RECRUITER = USERS[1][0]
# Five of the generator's 20 jobs (seed 42), the open roles of a 60-person software company.
JOB_IDS = ("J01", "J02", "J14", "J07", "J08")
JOB_FIELDS = (
    "title",
    "department",
    "location",
    "employment_type",
    "description",
    "required_skills",
    "preferred_skills",
    "min_experience_years",
)
# Each candidate applies to the job of their own role family, if it is one of the five, and to
# one other job, so every job has strong, moderate and weak matches.
OTHER_JOBS = 1
# Maya's decisions: Daniel's two developer roles (docs/scope.md) get a shortlist.
DECISIONS = {
    "J01": {"shortlist": 4, "interview": 1, "reject": 2},
    "J02": {"shortlist": 3, "interview": 0, "reject": 0},
}
REJECTION_REASON = "required_qualifications"
REJECTION_NOTE = "Most of the required skills are missing from the CV."

# How far back the demo is dated. Jobs were opened 5 to 7 weeks ago, candidates arrived over the
# 4 weeks since, and a job's list was last touched in the last 2 weeks.
JOB_AGE_DAYS = (35, 49)
CANDIDATE_AGE_DAYS = 27
JOB_TOUCHED_DAYS = 14

REPO = pathlib.Path(__file__).resolve().parents[2]
DEFAULT_DATA = REPO / "ml" / "synthetic" / "output" / "demo"
FAIRNESS_RESULTS = REPO / "ml" / "evaluation" / "results"


def setup_organization() -> tuple[uuid.UUID, str]:
    """Organization, stages, active scorer and users. Returns the org ID and scorer version."""
    with SessionLocal.begin() as db:
        org = db.scalar(select(Organization).where(Organization.slug == ORG_SLUG))
        if org is None:
            org = Organization(name=ORG_NAME, slug=ORG_SLUG)
            db.add(org)
            db.flush()
            seed_default_stages(db, org.id)
            register_hybrid(db, org.id).active = True
            log(f"Created the organization {ORG_NAME}.")
        else:
            log(f"{ORG_NAME} exists already: reusing it.")
        for email, full_name, role in USERS:
            user = db.scalar(select(User).where(User.email == email))
            if user is None:
                db.add(
                    User(
                        org_id=org.id,
                        email=email,
                        full_name=full_name,
                        role=role,
                        hashed_password=hash_password(PASSWORD),
                    )
                )
            elif user.org_id != org.id:
                sys.exit(f"{email} belongs to another organization. Remove it, then run again.")
        db.flush()
        model = selected_model(db, org.id)
        if model is None:
            sys.exit(f"{ORG_NAME} has no active scorer model.")
        return org.id, model.version


def import_fairness_report(org_id: uuid.UUID, model_version: str) -> None:
    """The newest published report for the active scorer, with embeddings (L-24)."""
    published = []
    for path in FAIRNESS_RESULTS.glob("*_fairness.json"):
        report = json.loads(path.read_text(encoding="utf-8"))
        if report.get("model_version") == model_version:
            published.append((report["date"], path))
    if not published:
        log(f"No published fairness report for {model_version} in {FAIRNESS_RESULTS}: skipped.")
        return
    _, path = max(published)
    import_fairness_reports(["--org-id", str(org_id), str(path)])


def ensure_jobs(client: httpx.Client, data: pathlib.Path) -> list[dict[str, Any]]:
    """The five jobs, created and opened by Maya, so the audit log shows who did it."""
    existing = {job["title"]: job for job in get_all(client, "/jobs")}
    jobs = []
    for job_id in JOB_IDS:
        spec = json.loads((data / "jobs" / f"{job_id}.json").read_text(encoding="utf-8"))
        job = existing.get(spec["title"])
        if job is None:
            job = check(
                client.post("/jobs", json={field: spec[field] for field in JOB_FIELDS}),
                f"Create the job {spec['title']}",
            )
        if job["status"] == "draft":
            job = check(
                client.patch(f"/jobs/{job['id']}/status", json={"status": "open"}),
                f"Open the job {spec['title']}",
            )
        jobs.append({**job, "key": job_id, "role_family": spec["role_family"]})
    return jobs


def add_candidates(
    client: httpx.Client, jobs: list[dict[str, Any]], cvs: list[dict[str, Any]]
) -> list[str]:
    # The same spread on every run. Bandit B311: demo data, not anything secret.
    rng = random.Random(32)  # nosec B311
    existing = {c["email"].lower(): c for c in get_all(client, "/candidates")}
    candidate_ids = []
    uploads = applications = 0
    for index, cv in enumerate(cvs, 1):
        candidate_id, needs_cv = ensure_candidate(client, existing, cv)
        candidate_ids.append(candidate_id)
        if needs_cv:
            upload_cv(client, candidate_id, cv)
            uploads += 1
        own = [job for job in jobs if job["role_family"] == cv["role_family"]]
        others = [job for job in jobs if job not in own]
        targets = own + rng.sample(others, OTHER_JOBS)
        applications += sum(apply(client, candidate_id, job["id"]) for job in targets)
        if index % 25 == 0 or index == len(cvs):
            log(f"  {index}/{len(cvs)} candidates")
    log(f"Uploaded {uploads} CVs and created {applications} applications.")
    return candidate_ids


def spread_dates(org_id: uuid.UUID, now: dt.datetime | None = None) -> None:
    """Date the demo over the past weeks, the same way on every run.

    Everything is created in one sitting, so every "Added", "Applied" and "Updated" column would
    read today. Jobs get a creation date 5 to 7 weeks back, a candidate arrives some time in the
    last 4 weeks (the time of day varies too), their CV and applications carry that date, and an
    application is dated at or after the job it is for. Only dates change: scores, ranks, the
    audit log and decisions are not touched, and scores keep the time they were computed.
    """
    now = now or dt.datetime.now(dt.UTC)
    with SessionLocal.begin() as db:
        job_dates: dict[uuid.UUID, dt.datetime] = {}
        for job in db.scalars(select(Job).where(Job.org_id == org_id).order_by(Job.title)):
            # Bandit B311: demo dates, not anything secret.
            rng = random.Random(f"32:job:{job.title}")  # nosec B311
            created = now - dt.timedelta(
                days=rng.randint(*JOB_AGE_DAYS), minutes=rng.randint(0, 600)
            )
            touched = now - dt.timedelta(
                days=rng.randint(0, JOB_TOUCHED_DAYS), minutes=rng.randint(0, 600)
            )
            job_dates[job.id] = created
            db.execute(
                update(Job).where(Job.id == job.id).values(created_at=created, updated_at=touched)
            )
        for candidate in db.scalars(
            select(Candidate).where(Candidate.org_id == org_id).order_by(Candidate.email)
        ):
            rng = random.Random(f"32:candidate:{candidate.email}")  # nosec B311
            arrived = now - dt.timedelta(
                days=rng.randint(1, CANDIDATE_AGE_DAYS), minutes=rng.randint(0, 600)
            )
            # `updated_at=<itself>` keeps the column: an UPDATE would otherwise set it to now.
            db.execute(
                update(Candidate)
                .where(Candidate.id == candidate.id)
                .values(created_at=arrived, updated_at=Candidate.updated_at)
            )
            db.execute(
                update(CvDocument)
                .where(CvDocument.candidate_id == candidate.id)
                .values(created_at=arrived, updated_at=CvDocument.updated_at)
            )
            for application in db.scalars(
                select(Application).where(Application.candidate_id == candidate.id)
            ):
                applied = max(arrived, job_dates.get(application.job_id, arrived))
                applied += dt.timedelta(minutes=rng.randint(5, 600))
                db.execute(
                    update(Application)
                    .where(Application.id == application.id)
                    .values(applied_at=min(applied, now), updated_at=Application.updated_at)
                )
    log("Dated the jobs, candidates and applications over the past weeks.")


def wait_for_scores(client: httpx.Client, jobs: list[dict[str, Any]], timeout: float) -> int:
    deadline = time.monotonic() + timeout
    while True:
        pending = sum(row[3] for row in ranked_summary(client, jobs))
        if pending == 0 or time.monotonic() > deadline:
            return pending
        log(f"  {pending} applications not scored yet...")
        time.sleep(5)


def move(client: httpx.Client, application_id: str, stage_id: str, **reason: str) -> None:
    check(
        client.post(f"/applications/{application_id}/stage", json={"stage_id": stage_id, **reason}),
        "Move an application",
    )


def make_decisions(client: httpx.Client, job: dict[str, Any]) -> dict[str, list[str]]:
    """Shortlist the top of the ranked list, invite the first to interview, reject two."""
    plan = DECISIONS[job["key"]]
    stages = {
        stage["stage_type"]: stage["id"]
        for stage in check(client.get(f"/jobs/{job['id']}/stages"), "List the stages")
    }
    applications = get_all(client, "/applications", job_id=job["id"])
    if any(a["stage_id"] != stages["applied"] or a["status"] != "active" for a in applications):
        log(f"  {job['title']}: decisions were made already, left as they are.")
        return {}
    body = check(
        client.get(f"/jobs/{job['id']}/ranked-candidates", params={"per_page": 100}),
        "Ranked candidates",
    )
    ranked = body["ranked"]["items"]
    if len(ranked) < plan["shortlist"] + plan["reject"]:
        log(f"  {job['title']}: only {len(ranked)} ranked candidates, no decisions made.")
        return {}

    shortlisted = ranked[: plan["shortlist"]]
    rejected = ranked[len(ranked) - plan["reject"] :] if plan["reject"] else []
    for row in shortlisted:
        move(client, row["application_id"], stages["screening"])
    for row in shortlisted[: plan["interview"]]:
        move(client, row["application_id"], stages["interview"])
    for row in rejected:
        move(
            client,
            row["application_id"],
            stages["rejected"],
            reason=REJECTION_REASON,
            note=REJECTION_NOTE,
        )
    return {
        "Interview": [row["full_name"] for row in shortlisted[: plan["interview"]]],
        "Shortlisted": [row["full_name"] for row in shortlisted[plan["interview"] :]],
        "Rejected": [row["full_name"] for row in rejected],
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--api", default="http://localhost:8000/api/v1", help="API base URL")
    parser.add_argument(
        "--origin",
        help="Origin header for API writes (default: the API's own origin). On a hosted API, "
        "its PUBLIC_API_ORIGIN",
    )
    parser.add_argument("--data", type=pathlib.Path, default=DEFAULT_DATA, help="Synthetic set")
    parser.add_argument("--timeout", type=float, default=1800, help="Seconds to wait per phase")
    args = parser.parse_args()

    cvs = load_cvs(args.data, None)
    origin = args.origin or str(
        httpx.URL(args.api).copy_with(path="/", query=None, fragment=None)
    ).removesuffix("/")

    log("== Organization, users and scorer")
    org_id, model_version = setup_organization()
    log(f"Active scorer: {model_version}")

    log("== Fairness report")
    import_fairness_report(org_id, model_version)

    with httpx.Client(base_url=args.api, timeout=60, headers={"Origin": origin}) as client:
        check(
            client.post("/auth/login", json={"email": RECRUITER, "password": PASSWORD}),
            f"Sign in as {RECRUITER}",
        )

        log("== Jobs")
        jobs = ensure_jobs(client, args.data)
        for job in jobs:
            log(f"  {job['key']} {job['title']}")

        log(f"== {len(cvs)} candidates, their CVs and applications")
        candidate_ids = add_candidates(client, jobs, cvs)

        log("== Waiting for the worker to extract and parse the CVs")
        wait_for_parsing(client, candidate_ids, args.timeout)

        log(f"== Scoring with {model_version}")
        asyncio.run(queue_scoring(str(org_id), [job["id"] for job in jobs], model_version))
        pending = wait_for_scores(client, jobs, args.timeout)

        log("== Dates")
        spread_dates(org_id)

        log("== Maya's decisions")
        decisions = {
            job["title"]: make_decisions(client, job) for job in jobs if job["key"] in DECISIONS
        }
        rows = ranked_summary(client, jobs)

    log("")
    log(f"{'Job':<34} {'Ranked':>7} {'Review':>7} {'Unscored':>9}")
    for title, ranked, review, unranked in rows:
        log(f"{title[:34]:<34} {ranked:>7} {review:>7} {unranked:>9}")
    for title, made in decisions.items():
        for stage, names in made.items():
            if names:
                log(f"{title}, {stage}: {', '.join(names)}")
    log("")
    log("Sign in with the demo password as:")
    for email, full_name, role in USERS:
        log(f"  {email:<28} {full_name}, {role}")
    if pending:
        log(f"\n{pending} applications are still not scored. Check the worker's log.")
        sys.exit(1)


if __name__ == "__main__":
    main()
