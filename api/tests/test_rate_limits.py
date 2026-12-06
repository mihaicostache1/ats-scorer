"""Exercise the request limits against Redis through the API."""

import asyncio
import uuid
from collections.abc import Callable

import pytest
from httpx import ASGITransport, AsyncClient, Response
from redis.exceptions import ConnectionError
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.rate_limit import RateLimiter
from app.core.security import create_access_token, hash_password
from app.main import app
from app.models.user import User

LOGIN = "/api/v1/auth/login"
CANDIDATES = "/api/v1/candidates"
DECISION_EXPORT = "/api/v1/analytics/decision-events"
AUDIT_EXPORT = "/api/v1/audit/events/export"
PDF = b"%PDF-1.4\n%%EOF\n"


def _client_at(ip: str) -> AsyncClient:
    return AsyncClient(
        transport=ASGITransport(app=app, client=(ip, 12345)),
        base_url="http://testserver",
        headers={"Origin": "http://testserver"},
    )


def _login_as(client: AsyncClient, user: User) -> None:
    client.cookies.set(
        settings.ACCESS_COOKIE_NAME,
        create_access_token(user_id=str(user.id), org_id=str(user.org_id), role=user.role),
    )


def _retry_after(response: Response) -> int:
    assert response.status_code == 429, response.text
    seconds = int(response.headers["Retry-After"])
    assert seconds >= 1
    return seconds


async def _candidate(client: AsyncClient) -> str:
    response = await client.post(
        CANDIDATES,
        json={
            "full_name": "Test Candidate",
            "email": f"candidate-{uuid.uuid4().hex}@example.com",
        },
    )
    assert response.status_code == 201, response.text
    return str(response.json()["id"])


async def test_login_ip_limit_cannot_be_bypassed_by_changing_email_or_forwarding_header(
    async_client: AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(settings, "LOGIN_RATE_LIMIT", "2/minute")
    for i in range(2):
        response = await async_client.post(
            LOGIN,
            json={"email": f"user{i}@example.com", "password": "wrong"},
            headers={"X-Forwarded-For": f"192.0.2.{i}"},
        )
        assert response.status_code == 401
    payload = {"email": "third@example.com", "password": "wrong"}
    response = await async_client.post(
        LOGIN, json=payload, headers={"X-Forwarded-For": "192.0.2.9"}
    )
    assert _retry_after(response) <= 60
    async with _client_at("203.0.113.10") as other_ip:
        assert (await other_ip.post(LOGIN, json=payload)).status_code == 401


async def test_login_user_limit_uses_normalized_email_across_ips(
    async_client: AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(settings, "LOGIN_USER_RATE_LIMIT", "1/minute")
    assert (
        await async_client.post(LOGIN, json={"email": "Mixed@Example.com", "password": "wrong"})
    ).status_code == 401
    async with _client_at("203.0.113.10") as other_ip:
        blocked = await other_ip.post(
            LOGIN, json={"email": "MIXED@example.com", "password": "wrong"}
        )
        assert _retry_after(blocked) <= 60
        allowed = await other_ip.post(
            LOGIN, json={"email": "other@example.com", "password": "wrong"}
        )
        assert allowed.status_code == 401


async def test_login_admission_is_atomic_and_resumes_after_the_window(
    async_client: AsyncClient, rate_limiter: RateLimiter, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(settings, "LOGIN_USER_RATE_LIMIT", "1/minute")
    payload = {"email": "concurrent@example.com", "password": "wrong"}
    async with _client_at("203.0.113.10") as other_ip:
        attempts = await asyncio.gather(
            async_client.post(LOGIN, json=payload), other_ip.post(LOGIN, json=payload)
        )
    assert sorted(response.status_code for response in attempts) == [401, 429]
    (key,) = list(rate_limiter.client.scan_iter(match=f"{rate_limiter.namespace}:login:user:*"))
    assert 0 < rate_limiter.client.pttl(key) <= 60_000
    rate_limiter.client.pexpireat(key, 1)
    assert (await async_client.post(LOGIN, json=payload)).status_code == 401


async def test_login_backoff_grows_across_ips_caps_and_resets_after_success(
    async_client: AsyncClient,
    rate_limiter: RateLimiter,
    monkeypatch: pytest.MonkeyPatch,
    create_user: Callable[..., User],
    committed_db: Session,
) -> None:
    monkeypatch.setattr(settings, "LOGIN_FAILURE_THRESHOLD", 2)
    monkeypatch.setattr(settings, "LOGIN_BACKOFF_INITIAL_SECONDS", 60)
    monkeypatch.setattr(settings, "LOGIN_BACKOFF_MAX_SECONDS", 90)
    user = create_user()
    password = "ValidPassword123!"
    user.hashed_password = hash_password(password)
    committed_db.commit()
    wrong = {"email": user.email, "password": "wrong"}
    correct = {"email": user.email, "password": password}

    def expire_cooldown() -> None:
        (key,) = list(
            rate_limiter.client.scan_iter(match=f"{rate_limiter.namespace}:login:cooldown:*")
        )
        rate_limiter.client.pexpireat(key, 1)

    assert (await async_client.post(LOGIN, json=wrong)).status_code == 401
    async with _client_at("203.0.113.10") as other_ip:
        assert (await other_ip.post(LOGIN, json=wrong)).status_code == 401
        assert 58 <= _retry_after(await async_client.post(LOGIN, json=correct)) <= 60
        for _ in range(2):
            expire_cooldown()
            assert (await async_client.post(LOGIN, json=wrong)).status_code == 401
            assert 88 <= _retry_after(await other_ip.post(LOGIN, json=correct)) <= 90
        expire_cooldown()
        assert (await other_ip.post(LOGIN, json=correct)).status_code == 200
        assert (await other_ip.post(LOGIN, json=wrong)).status_code == 401
        assert (await other_ip.post(LOGIN, json=correct)).status_code == 200


@pytest.mark.parametrize("action", ["upload", "export", "delete"])
@pytest.mark.parametrize("dimension", ["ip", "user"])
async def test_authenticated_limits_apply_to_both_ip_and_user(
    action: str,
    dimension: str,
    async_client: AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
    create_user: Callable[..., User],
) -> None:
    monkeypatch.setattr(settings, f"{action.upper()}_{dimension.upper()}_RATE_LIMIT", "1/minute")
    first = create_user()
    second = create_user(org_id=first.org_id)
    _login_as(async_client, first)
    candidate_a, candidate_b = await _candidate(async_client), await _candidate(async_client)

    async def perform(client: AsyncClient, candidate_id: str) -> Response:
        path = f"{CANDIDATES}/{candidate_id}"
        if action == "upload":
            return await client.post(
                f"{path}/cv", files={"file": ("cv.pdf", PDF, "application/pdf")}
            )
        if action == "export":
            return await client.get(f"{path}/export")
        return await client.delete(path)

    expected = {"upload": 201, "export": 200, "delete": 204}[action]
    assert (await perform(async_client, candidate_a)).status_code == expected
    async with _client_at("203.0.113.11") as other_ip:
        if dimension == "ip":
            _login_as(async_client, second)
            blocked = await perform(async_client, candidate_b)
        else:
            _login_as(other_ip, first)
            blocked = await perform(other_ip, candidate_b)
        assert _retry_after(blocked) <= 60
        _login_as(other_ip, second)
        assert (await perform(other_ip, candidate_b)).status_code == expected


@pytest.mark.parametrize(
    "first_export,other_export",
    [
        (DECISION_EXPORT, AUDIT_EXPORT),
        (AUDIT_EXPORT, DECISION_EXPORT),
    ],
)
async def test_exports_share_a_budget_across_endpoints(
    async_client: AsyncClient,
    create_user: Callable[..., User],
    monkeypatch: pytest.MonkeyPatch,
    first_export: str,
    other_export: str,
) -> None:
    monkeypatch.setattr(settings, "EXPORT_USER_RATE_LIMIT", "1/minute")
    _login_as(async_client, create_user())
    candidate = await _candidate(async_client)
    assert (await async_client.get(first_export)).status_code == 200
    _retry_after(await async_client.get(other_export))
    _retry_after(await async_client.get(f"{CANDIDATES}/{candidate}/export"))


async def test_bulk_delete_shares_single_delete_budget_without_mutating_when_limited(
    async_client: AsyncClient,
    create_user: Callable[..., User],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(settings, "DELETE_USER_RATE_LIMIT", "1/minute")
    _login_as(async_client, create_user())
    deleted, remaining = await _candidate(async_client), await _candidate(async_client)
    assert (await async_client.delete(f"{CANDIDATES}/{deleted}")).status_code == 204
    _retry_after(
        await async_client.post(
            f"{CANDIDATES}/retention/delete", json={"candidate_ids": [remaining]}
        )
    )
    assert (await async_client.get(f"{CANDIDATES}/{remaining}")).status_code == 200


async def test_redis_failure_rejects_protected_operation(
    async_client: AsyncClient,
    create_user: Callable[..., User],
    rate_limiter: RateLimiter,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def unavailable(*args: object) -> int:
        raise ConnectionError("Redis is offline")

    _login_as(async_client, create_user())
    candidate = await _candidate(async_client)
    monkeypatch.setattr(rate_limiter.client, "eval", unavailable)
    assert (await async_client.delete(f"{CANDIDATES}/{candidate}")).status_code == 503
    assert (await async_client.get(f"{CANDIDATES}/{candidate}")).status_code == 200
