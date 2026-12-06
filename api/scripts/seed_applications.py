"""Seed the demo org with candidates, CVs and scored applications (dev only).

`make seed` creates the demo org, its users and 20 jobs, but no candidates. This script fills the
ranked list (F-14) with realistic data from the synthetic generator (ml/synthetic/output):

1. Creates one candidate per synthetic CV and uploads the PDF, through the real API, so every CV
   goes through the same extraction and parsing as a recruiter's upload. Some CVs end up
   `needs_review`, which fills the "Needs manual review" group.
2. Applies each candidate to both jobs of its own role family, plus a few jobs of other families,
   so every job has strong, moderate and weak matches.
3. Waits for the worker to finish parsing, then queues `score_job` for every job. Nothing in the
   app queues scoring yet, so without this step every application stays "Not scored yet".

It is safe to run again: existing candidates (matched by email) and applications are reused, and
scoring only touches applications whose inputs changed. `--reupload` uploads every CV again, so
the parser runs with the current settings (the latest CV is the one that counts).

The parser gives 0.6 confidence to skills outside its taxonomy, so at the default
CV_REVIEW_CONFIDENCE_THRESHOLD (0.75) every synthetic CV needs review and nothing is ranked. For
demo data, set CV_REVIEW_CONFIDENCE_THRESHOLD=0.5 in the local .env (see .env.example).

Run it in the api container, which has the dependencies and reaches the API on localhost:

    make seed-applications

or by hand, from the repo root:

    docker cp ml/synthetic/output/. ats-api:/tmp/synthetic
    docker cp api/scripts/seed_applications.py ats-api:/app/api/scripts/seed_applications.py
    docker exec ats-api python -m scripts.seed_applications --data /tmp/synthetic

Natively (from api/, after `pip install -r requirements-dev.txt`), the defaults work as they are.
"""

import argparse
import asyncio
import json
import os
import pathlib
import random
import sys
import time
from collections import Counter
from datetime import UTC, datetime
from typing import Any

import httpx
from arq import create_pool

from app.services.job_queue import SCORE_JOB, redis_settings

# The demo password from scripts/seed.py: DEMO_PASSWORD, or the dev-only default.
PASSWORD = os.environ.get("DEMO_PASSWORD") or "DevOnly123!"
# Uploads are rate-limited per user (UPLOAD_USER_RATE_LIMIT, 15/minute by default).
UPLOAD_ATTEMPTS = 10
PROCESSING = {"queued", "extracting", "extracted"}
DEFAULT_DATA = pathlib.Path(__file__).resolve().parents[2] / "ml" / "synthetic" / "output"


def log(message: str) -> None:
    print(message, flush=True)


def check(response: httpx.Response, what: str) -> Any:
    if response.is_success:
        return response.json()
    sys.exit(f"{what} failed: {response.status_code} {response.text[:300]}")


def get_all(client: httpx.Client, path: str, **params: Any) -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []
    page = 1
    while True:
        body = check(client.get(path, params={**params, "page": page, "per_page": 100}), path)
        items.extend(body["items"])
        if not body["pagination"]["has_next"]:
            return items
        page += 1


def load_cvs(data: pathlib.Path, limit: int | None) -> list[dict[str, Any]]:
    manifest_path = data / "manifest.json"
    if not manifest_path.exists():
        sys.exit(f"No synthetic data at {data}. Run `make seed` first (it generates it).")
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    cvs = []
    for entry in manifest["cvs"][:limit]:
        profile = json.loads((data / entry["json"]).read_text(encoding="utf-8"))
        cvs.append({**entry, "profile": profile, "pdf_path": data / entry["pdf"]})
    return cvs


def job_families(data: pathlib.Path) -> dict[str, str]:
    """Job title → role family, from the synthetic job files `make seed` loaded."""
    families = {}
    for path in (data / "jobs").glob("*.json"):
        job = json.loads(path.read_text(encoding="utf-8"))
        families[job["title"]] = job["role_family"]
    return families


def ensure_candidate(
    client: httpx.Client, existing: dict[str, dict[str, Any]], cv: dict[str, Any]
) -> tuple[str, bool]:
    """Returns the candidate id and whether a CV still has to be uploaded."""
    profile = cv["profile"]
    email = profile["email"].lower()
    if email in existing:
        candidate_id = existing[email]["id"]
        cvs = check(client.get(f"/candidates/{candidate_id}/cv"), "List CVs")
        return candidate_id, not cvs
    created = check(
        client.post(
            "/candidates",
            json={
                "full_name": profile["full_name"],
                "email": email,
                "phone": profile.get("phone"),
                "location": profile.get("location"),
                "consent_given_at": datetime.now(UTC).isoformat(),
            },
        ),
        f"Create candidate {cv['candidate_id']}",
    )
    existing[email] = created
    return created["id"], True


def upload_cv(client: httpx.Client, candidate_id: str, cv: dict[str, Any]) -> None:
    """Upload one PDF, waiting out the upload rate limit when the API answers 429."""
    for _ in range(UPLOAD_ATTEMPTS):
        with cv["pdf_path"].open("rb") as file:
            response = client.post(
                f"/candidates/{candidate_id}/cv",
                files={"file": (cv["pdf_path"].name, file, "application/pdf")},
            )
        if response.status_code != 429:
            break
        wait = float(response.headers.get("Retry-After") or 10)
        log(f"  Upload rate limit reached, waiting {wait:.0f}s...")
        time.sleep(wait)
    check(response, f"Upload {cv['pdf_path'].name}")


def apply(client: httpx.Client, candidate_id: str, job_id: str) -> bool:
    response = client.post("/applications", json={"candidate_id": candidate_id, "job_id": job_id})
    if response.status_code == 409:  # Already applied, or the job no longer accepts applications.
        return False
    check(response, "Create application")
    return True


def latest_cv_statuses(client: httpx.Client, candidate_ids: list[str]) -> Counter[str]:
    statuses: Counter[str] = Counter()
    for candidate_id in candidate_ids:
        cvs = check(client.get(f"/candidates/{candidate_id}/cv"), "List CVs")
        if cvs:
            latest = max(cvs, key=lambda cv: cv["created_at"])
            statuses[latest["status"]] += 1
        else:
            statuses["no CV"] += 1
    return statuses


def wait_for_parsing(client: httpx.Client, candidate_ids: list[str], timeout: float) -> None:
    deadline = time.monotonic() + timeout
    while True:
        statuses = latest_cv_statuses(client, candidate_ids)
        busy = sum(statuses[s] for s in PROCESSING)
        log(f"  CVs: {dict(sorted(statuses.items()))}")
        if busy == 0:
            return
        if time.monotonic() > deadline:
            log(f"  Gave up waiting after {timeout:.0f}s; {busy} CVs are still processing.")
            log("  Check the worker (`docker logs ats-worker`), then run this script again.")
            return
        time.sleep(5)


async def queue_scoring(org_id: str, job_ids: list[str], model_version: str) -> None:
    pool = await create_pool(redis_settings())
    try:
        for job_id in job_ids:
            await pool.enqueue_job(SCORE_JOB, org_id, job_id, model_version)
    finally:
        await pool.aclose()


def ranked_summary(
    client: httpx.Client, jobs: list[dict[str, Any]]
) -> list[tuple[str, int, int, int]]:
    rows = []
    for job in jobs:
        body = check(
            client.get(f"/jobs/{job['id']}/ranked-candidates", params={"per_page": 1}),
            "Ranked candidates",
        )
        rows.append(
            (
                job["title"],
                body["ranked"]["pagination"]["total_items"],
                body["needs_manual_review"]["pagination"]["total_items"],
                body["unranked"]["pagination"]["total_items"],
            )
        )
    return rows


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--api", default="http://localhost:8000/api/v1", help="API base URL")
    parser.add_argument("--email", default="recruiter@demo.com", help="Demo user to act as")
    parser.add_argument("--data", type=pathlib.Path, default=DEFAULT_DATA, help="Synthetic output")
    parser.add_argument("--limit", type=int, default=None, help="Only use the first N CVs")
    parser.add_argument(
        "--other-jobs", type=int, default=3, help="Jobs of other families each candidate joins"
    )
    parser.add_argument("--timeout", type=float, default=900, help="Seconds to wait per phase")
    parser.add_argument(
        "--reupload",
        action="store_true",
        help="Upload every CV again, e.g. after changing CV_REVIEW_CONFIDENCE_THRESHOLD",
    )
    args = parser.parse_args()

    # Same spread on every run. Bandit B311: demo data, not anything secret.
    rng = random.Random(42)  # nosec B311
    cvs = load_cvs(args.data, args.limit)
    families = job_families(args.data)

    origin = httpx.URL(args.api).copy_with(path="/", query=None, fragment=None)
    with httpx.Client(
        base_url=args.api, timeout=60, headers={"Origin": str(origin).removesuffix("/")}
    ) as client:
        me = check(
            client.post("/auth/login", json={"email": args.email, "password": PASSWORD}),
            "Log in (run `make seed` first)",
        )
        org_id = me["org_id"]

        jobs = [job for job in get_all(client, "/jobs") if job["status"] in ("open", "draft")]
        if not jobs:
            sys.exit("No open jobs. Run `make seed` first.")
        by_family: dict[str, list[dict[str, Any]]] = {}
        for job in jobs:
            by_family.setdefault(families.get(job["title"], "other"), []).append(job)

        log(f"Seeding {len(cvs)} candidates across {len(jobs)} jobs as {args.email}...")
        existing = {c["email"].lower(): c for c in get_all(client, "/candidates")}
        candidate_ids = []
        uploads = applications = 0
        for index, cv in enumerate(cvs, 1):
            candidate_id, needs_cv = ensure_candidate(client, existing, cv)
            candidate_ids.append(candidate_id)
            if needs_cv or args.reupload:
                upload_cv(client, candidate_id, cv)
                uploads += 1
            own = by_family.get(cv["role_family"], [])
            others = [job for job in jobs if job not in own]
            targets = own + rng.sample(others, min(args.other_jobs, len(others)))
            applications += sum(apply(client, candidate_id, job["id"]) for job in targets)
            if index % 20 == 0 or index == len(cvs):
                log(f"  {index}/{len(cvs)} candidates")
        log(f"Uploaded {uploads} CVs, created {applications} applications.")

        log("Waiting for the worker to extract and parse the CVs...")
        wait_for_parsing(client, candidate_ids, args.timeout)

        model = check(client.get("/scorer-models/active"), "Read the active scorer")
        log(f"Queueing scoring for {len(jobs)} jobs (model {model['version']})...")
        asyncio.run(queue_scoring(org_id, [job["id"] for job in jobs], model["version"]))

        deadline = time.monotonic() + args.timeout
        while True:
            rows = ranked_summary(client, jobs)
            pending = sum(row[3] for row in rows)
            if pending == 0 or time.monotonic() > deadline:
                break
            log(f"  {pending} applications not scored yet...")
            time.sleep(5)

    log("")
    log(f"{'Job':<40} {'Ranked':>7} {'Review':>7} {'Unscored':>9}")
    for title, ranked, review, unranked in sorted(rows):
        log(f"{title[:40]:<40} {ranked:>7} {review:>7} {unranked:>9}")
    if pending:
        log(f"\n{pending} applications are still not scored. Check `docker logs ats-worker`.")
    else:
        log("\nDone. Open a job and click 'Ranked candidates'.")


if __name__ == "__main__":
    main()
