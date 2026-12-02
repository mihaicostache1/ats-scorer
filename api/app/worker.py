"""Arq worker entry point.

Run it with:  arq app.worker.WorkerSettings
"""

from asyncio import to_thread
from datetime import UTC
from typing import Any

from arq import cron, func

from app.core.config import settings
from app.core.logging import logger
from app.db.session import require_application_role
from app.services.candidate_deletion import purge_candidate_files
from app.services.cv_extraction import extract_cv_text
from app.services.embedding_pipeline import embed_pending
from app.services.job_queue import EXTRACT_CV_TEXT_JOB, SCORE_JOB, redis_settings
from app.services.rescoring import rescore_pending
from app.services.retention_purge import run_retention_purge
from app.services.scoring_pipeline import score_job


async def on_startup(ctx: dict[str, Any]) -> None:
    await to_thread(require_application_role)
    logger.info("Worker started in %s mode", settings.ENVIRONMENT)


async def on_shutdown(ctx: dict[str, Any]) -> None:
    logger.info("Worker stopped")


class WorkerSettings:
    """Configuration read by the ``arq`` command."""

    functions = [
        func(
            extract_cv_text,
            name=EXTRACT_CV_TEXT_JOB,
            max_tries=settings.CV_EXTRACTION_MAX_TRIES,
            # The job enforces its own limit and records the outcome; Arq's limit is
            # only a backstop, so it is set a little later.
            timeout=int(
                settings.CV_EXTRACTION_TIMEOUT_SECONDS + settings.CV_PARSING_TIMEOUT_SECONDS
            )
            + 30,
            # Results live in cv_documents. Keeping none also frees the job ID, so a
            # failed document can be queued again.
            keep_result=0,
        ),
        func(score_job, name=SCORE_JOB, max_tries=5, keep_result=0),
    ]
    cron_jobs = [
        cron(
            rescore_pending,
            second={5, 15, 25, 35, 45, 55},
            run_at_startup=True,
            job_id="rescore_pending",
            keep_result=0,
        ),
        cron(
            purge_candidate_files,
            second={10, 30, 50},
            run_at_startup=True,
            job_id="purge_candidate_files",
            keep_result=0,
        ),
        cron(
            embed_pending,
            second={0, 20, 40},
            run_at_startup=True,
            job_id="embed_pending",
            keep_result=0,
        ),
        cron(run_retention_purge, hour=2, minute=0, microsecond=0, max_tries=5, timeout=900),
    ]
    timezone = UTC
    redis_settings = redis_settings()
    max_jobs = 4
    on_startup = on_startup
    on_shutdown = on_shutdown
