"""Structured Logging Configuration."""

import json
import logging
import sys
from typing import Any

from app.core.config import settings


def is_candidate_data_path(path: str) -> bool:
    if any(
        path == prefix or path.startswith(f"{prefix}/")
        for prefix in (
            "/api/v1/candidates",
            "/api/v1/applications",
            "/api/v1/orgs/current/retention/purge-reports",
        )
    ):
        return True
    prefix, _, route = path.rstrip("/").rpartition("/")
    return prefix.rpartition("/")[0] == "/api/v1/jobs" and route in {
        "ranked-candidates",
        "shortlist",
        "compare",
    }


class CandidateAccessFilter(logging.Filter):
    """Omit candidate search terms and other query parameters from API access logs."""

    def filter(self, record: logging.LogRecord) -> bool:
        # Uvicorn's h11 and httptools access records use five positional arguments,
        # with the path and query in the third. Other servers need their own filter.
        args = record.args
        if isinstance(args, tuple) and len(args) == 5 and isinstance(args[2], str):
            path = args[2].partition("?")[0]
            if is_candidate_data_path(path):
                record.args = (args[0], args[1], path, args[3], args[4])
        return True


class JSONFormatter(logging.Formatter):
    """Custom JSON Log Formatter for structured logs."""

    def format(self, record: logging.LogRecord) -> str:
        log_data: dict[str, Any] = {
            "timestamp": self.formatTime(record, self.datefmt),
            "level": record.levelname,
            "message": record.getMessage(),
            "logger": record.name,
            "environment": settings.ENVIRONMENT,
        }

        if record.exc_info:
            log_data["exception"] = self.formatException(record.exc_info)

        if hasattr(record, "request_id"):
            log_data["request_id"] = record.request_id

        return json.dumps(log_data)


def setup_logging() -> logging.Logger:
    """Configure structured JSON logging for the application."""
    logger = logging.getLogger("ats")
    logger.setLevel(getattr(logging, settings.LOG_LEVEL.upper(), logging.INFO))

    # Remove existing handlers to avoid duplicates
    logger.handlers.clear()

    handler = logging.StreamHandler(sys.stdout)
    handler.setFormatter(JSONFormatter())
    logger.addHandler(handler)

    # Configure uvicorn loggers
    uvicorn_error = logging.getLogger("uvicorn.error")
    uvicorn_error.handlers.clear()
    uvicorn_error.addHandler(handler)
    logging.getLogger("uvicorn.access").addFilter(CandidateAccessFilter())

    return logger


logger = setup_logging()
