"""Authentication API endpoints.

Tokens are delivered exclusively via httpOnly cookies (agreed with the
frontend team). The response body carries non-sensitive identity info only.
"""

from fastapi import APIRouter, Cookie, Depends, HTTPException, Request, Response
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.dependencies import get_current_user
from app.core.rate_limit import RATE_LIMIT_RESPONSES, RateLimiter, get_rate_limiter
from app.db.session import get_db
from app.models.user import User
from app.schemas.auth import LoginRequest, OrgRegisterRequest, TokenResponse, UserPublic
from app.schemas.user import AcceptInvitationRequest
from app.services.auth_service import (
    login as svc_login,
)
from app.services.auth_service import (
    logout as svc_logout,
)
from app.services.auth_service import (
    refresh as svc_refresh,
)
from app.services.auth_service import (
    register_org_and_admin,
)
from app.services.user_service import accept_invitation

router = APIRouter(prefix="/auth", tags=["Auth"])


@router.post(
    "/accept-invite",
    response_model=UserPublic,
    status_code=201,
    summary="Accept a single-use workspace invitation",
)
def accept_invite(
    payload: AcceptInvitationRequest,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
) -> User:
    """Create the invited account without an existing session; sign in normally afterwards."""
    response.headers["Cache-Control"] = "no-store"
    return accept_invitation(db, payload, request)


# ---------------------------------------------------------------------------
# POST /auth/register
# ---------------------------------------------------------------------------
@router.post(
    "/register",
    response_model=TokenResponse,
    status_code=201,
    summary="Register organisation and first admin",
)
def register(
    request: Request,
    payload: OrgRegisterRequest,
    response: Response,
    db: Session = Depends(get_db),
) -> TokenResponse:
    """Create a new Organisation and its first admin user, then issue tokens."""
    return register_org_and_admin(payload, db, response, request)


# ---------------------------------------------------------------------------
# POST /auth/login  (rate-limited)
# ---------------------------------------------------------------------------
@router.post(
    "/login",
    response_model=TokenResponse,
    responses=RATE_LIMIT_RESPONSES,
    summary="Log in with an email and password",
)
def login(
    request: Request,
    payload: LoginRequest,
    response: Response,
    db: Session = Depends(get_db),
    limiter: RateLimiter = Depends(get_rate_limiter),
) -> TokenResponse:
    """Authenticate credentials and issue access + refresh tokens via cookies."""
    limiter.check_login(request, payload.email)
    try:
        tokens = svc_login(payload, db, response, request)
    except HTTPException as exc:
        if exc.status_code == 401:
            limiter.record_login_failure(payload.email)
        raise
    limiter.clear_login_failures(payload.email)
    return tokens


# ---------------------------------------------------------------------------
# POST /auth/refresh
# ---------------------------------------------------------------------------
@router.post(
    "/refresh",
    response_model=TokenResponse,
    summary="Refresh access token using the httpOnly refresh cookie",
)
def refresh(
    response: Response,
    db: Session = Depends(get_db),
    refresh_token: str | None = Cookie(default=None, alias=settings.REFRESH_COOKIE_NAME),
) -> TokenResponse:
    """Issue a new access token from a valid refresh token cookie."""
    return svc_refresh(refresh_token, db, response)


# ---------------------------------------------------------------------------
# POST /auth/logout
# ---------------------------------------------------------------------------
@router.post(
    "/logout",
    summary="Logout – clears auth cookies",
)
def logout(
    response: Response,
    _current_user: User = Depends(get_current_user),
) -> dict[str, str]:
    """Invalidate the session by expiring the httpOnly cookies."""
    return svc_logout(response)


# ---------------------------------------------------------------------------
# GET /auth/me
# ---------------------------------------------------------------------------
@router.get(
    "/me",
    response_model=UserPublic,
    summary="Return current authenticated user profile",
)
def me(current_user: User = Depends(get_current_user)) -> User:
    """Return the currently authenticated user."""
    return current_user
