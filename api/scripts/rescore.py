"""Schedule open jobs for their organizations' selected models."""

import argparse

from sqlalchemy import select

from app.db.session import SessionLocal
from app.models.job import Job
from app.schemas.job import JobStatus
from app.services.rescoring import schedule_rescores


def main(argv: list[str] | None = None) -> int:
    argparse.ArgumentParser(description=__doc__).parse_args(argv)
    with SessionLocal.begin() as db:
        count = schedule_rescores(db, select(Job.id).where(Job.status == JobStatus.OPEN))
    print(f"Scheduled {count} open job(s) for their selected models.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
