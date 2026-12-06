"""Arq worker entry point.

Run it with:  arq app.worker.WorkerSettings
"""

from asyncio import to_thread
from datetime import UTC
from time import monotonic
from typing import Any

from arq import cron, func
from arq.constants import default_queue_name, health_check_key_suffix

from app.core.config import settings
from app.core.logging import logger
from app.core.memory import memory_snapshot
from app.db.session import require_application_role
from app.services.candidate_deletion import purge_candidate_files
from app.services.cv_extraction import extract_cv_text
from app.services.embedding_pipeline import embed_pending, load_embedder
from app.services.job_queue import EXTRACT_CV_TEXT_JOB, SCORE_JOB, redis_settings
from app.services.rescoring import rescore_pending
from app.services.retention_purge import run_retention_purge
from app.services.scoring_pipeline import score_job


def log_memory(stage: str) -> None:
    """Log this worker's memory use, with a warning near the container's limit (L-30)."""
    snapshot = memory_snapshot()
    if snapshot.high:
        logger.warning("Worker memory %s: %s, close to the limit", stage, snapshot.describe())
    else:
        logger.info("Worker memory %s: %s", stage, snapshot.describe())


async def load_embedding_model() -> None:
    """Load the model once at start-up, so its cost shows here and not in the first job."""
    if not settings.ATS_EMBEDDING_MODEL_DIR:
        logger.info("No ATS_EMBEDDING_MODEL_DIR: embeddings are off in this worker")
        return
    started = monotonic()
    try:
        await to_thread(load_embedder)
    except Exception:
        # embed_pending raises the same error on each run, so it is not lost.
        logger.exception("Embedding model failed to load")
        return
    logger.info("Embedding model loaded in %.1f s", monotonic() - started)
    log_memory("after loading the embedding model")


async def on_startup(ctx: dict[str, Any]) -> None:
    await to_thread(require_application_role)
    log_memory("at start-up")
    await load_embedding_model()
    logger.info("Worker started in %s mode", settings.ENVIRONMENT)


# The key `arq --check` reads. It outlives a stopped worker by up to a minute, so a quick
# restart would look healthy before the new worker is ready: remove it on a clean stop.
HEALTH_CHECK_KEY = default_queue_name + health_check_key_suffix


async def on_shutdown(ctx: dict[str, Any]) -> None:
    redis = ctx.get("redis")
    if redis is not None:
        await redis.delete(HEALTH_CHECK_KEY)
    logger.info("Worker stopped")


class WorkerSettings:
    """Configuration read by the ``arq`` command."""

    max_jobs = 2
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
    # How often the worker refreshes its health key, which `arq --check` reads (the Docker
    # health check of the demo deploy, L-30).
    health_check_interval = 60
    on_startup = on_startup
    on_shutdown = on_shutdown
