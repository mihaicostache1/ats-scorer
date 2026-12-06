"""Structured Logging Configuration."""

import json
import logging
import re
import sys
from typing import Any

from starlette.routing import compile_path

from app.core.config import settings


class AccessLogFilter(logging.Filter):
    """Keep method, route template and status without logging user-supplied URLs or IPs."""

    def __init__(self) -> None:
        super().__init__()
        self.routes: list[tuple[re.Pattern[str], str]] = []

    def filter(self, record: logging.LogRecord) -> bool:
        # Uvicorn's h11 and httptools access records use five positional arguments,
        # with the path and query in the third. Other servers need their own filter.
        args = record.args
        if isinstance(args, tuple) and len(args) == 5 and isinstance(args[2], str):
            path = args[2].partition("?")[0]
            route = next((name for pattern, name in self.routes if pattern.fullmatch(path)), "-")
            method = (
                args[1]
                if args[1] in {"GET", "HEAD", "OPTIONS", "POST", "PUT", "PATCH", "DELETE"}
                else "OTHER"
            )
            record.args = ("-", method, route, args[3], args[4])
            return True
        return False


_access_filter = AccessLogFilter()


def set_access_routes(paths: list[str]) -> None:
    _access_filter.routes = [
        (compile_path(path)[0], path)
        for path in sorted(set(paths), key=lambda path: path.count("{"))
    ]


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

        if record.exc_info and record.exc_info[0] is not None:
            log_data["exception_type"] = record.exc_info[0].__name__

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
    logger.propagate = False

    for name in ("uvicorn.error", "arq.worker"):
        external = logging.getLogger(name)
        external.handlers.clear()
        external.addHandler(handler)
        external.propagate = False
    logging.getLogger("uvicorn.access").addFilter(_access_filter)

    return logger


logger = setup_logging()
