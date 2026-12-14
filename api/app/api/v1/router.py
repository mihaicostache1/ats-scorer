"""Main API v1 Router Aggregator."""

from fastapi import APIRouter

from app.api.v1.endpoints import (
    analytics,
    applications,
    audit,
    auth,
    candidates,
    cv_documents,
    fairness_reports,
    health,
    jobs,
    retention,
    scorer_models,
    users,
)

api_router = APIRouter()

api_router.include_router(health.router, tags=["Health"])
api_router.include_router(auth.router)
api_router.include_router(audit.router)
api_router.include_router(users.router)
api_router.include_router(jobs.router)
api_router.include_router(retention.router)
api_router.include_router(candidates.router)
api_router.include_router(cv_documents.router)
api_router.include_router(applications.router)
api_router.include_router(analytics.router)
api_router.include_router(fairness_reports.router)
api_router.include_router(scorer_models.router)
