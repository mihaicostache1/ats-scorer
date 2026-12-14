"""FastAPI Application Main Entry Point."""

from asyncio import to_thread
from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager
from typing import Any

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.api.v1.router import api_router
from app.core.config import settings
from app.core.http_security import HttpSecurityMiddleware, response_headers
from app.core.logging import logger, set_access_routes
from app.db.session import require_application_role


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncGenerator[None, None]:
    """Lifespan event handler for startup and shutdown logging."""
    logger.info(
        f"Starting {settings.PROJECT_NAME} v{settings.VERSION} in {settings.ENVIRONMENT} mode"
    )
    await to_thread(require_application_role)
    yield
    logger.info(f"Stopping {settings.PROJECT_NAME}")


app = FastAPI(
    title=settings.PROJECT_NAME,
    version=settings.VERSION,
    openapi_url=None if settings.hosted else "/api/v1/openapi.json",
    docs_url=None if settings.hosted else "/docs",
    redoc_url=None if settings.hosted else "/redoc",
    lifespan=lifespan,
)

app.add_middleware(HttpSecurityMiddleware)
if settings.CORS_ORIGINS:
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.CORS_ORIGINS,
        allow_credentials=True,
        allow_methods=["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"],
        allow_headers=["Accept", "Content-Type"],
        expose_headers=["Retry-After", "Content-Disposition"],
    )


@app.get("/health", response_model=dict[str, Any], tags=["Health"])
async def root_health_check() -> dict[str, Any]:
    """Root-level health check endpoint."""
    return {
        "status": "healthy",
        "service": settings.PROJECT_NAME,
        "version": settings.VERSION,
        "environment": settings.ENVIRONMENT,
    }


# Include API v1 Router
app.include_router(api_router, prefix="/api/v1")
set_access_routes(
    [
        "/health",
        *app.openapi()["paths"],
        *(route.path for route in app.routes if hasattr(route, "path")),
    ]
)


@app.exception_handler(RequestValidationError)
async def invalid_request(_request: Request, exc: RequestValidationError) -> JSONResponse:
    errors = [{key: error[key] for key in ("loc", "msg", "type")} for error in exc.errors()]
    return JSONResponse({"detail": errors}, status_code=422)


@app.exception_handler(Exception)
async def server_error(request: Request, _exc: Exception) -> JSONResponse:
    return JSONResponse(
        {"detail": "Internal server error."},
        headers=response_headers(request.url.path),
        status_code=500,
    )
