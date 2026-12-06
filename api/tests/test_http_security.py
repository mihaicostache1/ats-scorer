"""Browser request, cookie, upload and logging security regressions."""

import asyncio
import json
import logging
import re
from collections.abc import AsyncIterator, Callable
from typing import Any

import jwt
import pytest
from httpx import AsyncClient
from pydantic import ValidationError

from app.core.config import Settings, settings
from app.core.logging import AccessLogFilter, JSONFormatter
from app.core.security import create_access_token
from app.models.user import User

_API = "/api/v1"


async def test_origin_check_blocks_cookie_authenticated_write(
    async_client: AsyncClient, create_user: Callable[..., User], login_as: Callable[[User], None]
) -> None:
    login_as(create_user())
    payload = {"title": "Origin fixture", "description": "Test"}
    url = f"{_API}/jobs"
    for headers in (
        {"Origin": "https://different.example"},
        {"Origin": "null", "Referer": "http://testserver/jobs"},
        {"Origin": "http://testserver.invalid"},
        {"Origin": "http://testserver/supplied-path"},
    ):
        result = await async_client.post(url, json=payload, headers=headers)
        assert result.status_code == 403
        assert result.json()["detail"] == "Untrusted request origin."
    del async_client.headers["Origin"]
    assert (await async_client.post(url, json=payload)).status_code == 403
    assert (await async_client.get(url)).json()["items"] == []

    result = await async_client.post(
        url, json=payload, headers={"Referer": "http://testserver/jobs/new"}
    )
    assert result.status_code == 201


async def test_credentialed_cors_and_security_headers(async_client: AsyncClient) -> None:
    allowed = settings.CORS_ORIGINS[0]
    headers = {
        "Origin": allowed,
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "content-type",
    }
    preflight = await async_client.options(f"{_API}/auth/login", headers=headers)
    assert preflight.status_code == 200
    assert preflight.headers["Access-Control-Allow-Origin"] == allowed
    assert preflight.headers["Access-Control-Allow-Credentials"] == "true"
    assert "Origin" in preflight.headers["Vary"]
    for supplied in (
        {**headers, "Origin": "https://untrusted.example"},
        {**headers, "Access-Control-Request-Headers": "X-Unapproved-Header"},
        {**headers, "Access-Control-Request-Method": "TRACE"},
    ):
        assert (
            await async_client.options(f"{_API}/auth/login", headers=supplied)
        ).status_code == 400
    for url in (f"{_API}/health", f"{_API}/auth/me", f"{_API}/unknown"):
        response = await async_client.get(url, headers={"Origin": allowed})
        assert response.headers["Access-Control-Allow-Origin"] == allowed
        assert response.headers["Cache-Control"] == "no-store"
        assert response.headers["X-Content-Type-Options"] == "nosniff"
        assert response.headers["X-Frame-Options"] == "DENY"
        assert "frame-ancestors 'none'" in response.headers["Content-Security-Policy"]
        assert response.headers["Permissions-Policy"] == "camera=(), microphone=(), geolocation=()"


async def test_secure_cookie_deletion_matches_set_cookie_scope(
    async_client: AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(settings, "COOKIE_SECURE", True)
    monkeypatch.setattr(settings, "COOKIE_DOMAIN", "testserver.example.com")
    async_client.base_url = "https://testserver.example.com"
    async_client.headers["Origin"] = "https://testserver.example.com"
    signed_in = await async_client.post(
        f"{_API}/auth/register",
        json={
            "org_name": "Cookie fixture",
            "org_slug": "cookie-fixture",
            "admin_email": "cookie-fixture@example.com",
            "admin_full_name": "Cookie Test",
            "admin_password": "test-passphrase-fixture",
        },
    )
    assert signed_in.status_code == 201
    assert signed_in.headers["Strict-Transport-Security"] == "max-age=31536000"
    signed_out = await async_client.post(f"{_API}/auth/logout")
    assert signed_out.status_code == 200
    for response in (signed_in, signed_out):
        cookies = response.headers.get_list("set-cookie")
        assert len(cookies) == 2
        for name, path in (
            (settings.ACCESS_COOKIE_NAME, "/"),
            (settings.REFRESH_COOKIE_NAME, "/api/v1/auth/refresh"),
        ):
            cookie = next(value for value in cookies if value.startswith(f"{name}="))
            assert f"Path={path};" in cookie
            assert "Domain=testserver.example.com" in cookie
            assert all(flag in cookie for flag in ("Secure", "HttpOnly", "SameSite=lax"))
            if response is signed_out:
                assert "Max-Age=0" in cookie
    assert (await async_client.get(f"{_API}/auth/me")).status_code == 401


async def test_bad_signed_subject_and_validation_errors_are_safe(async_client: AsyncClient) -> None:
    token = create_access_token("invalid-uuid", "test-org", "admin")
    async_client.cookies.set(settings.ACCESS_COOKIE_NAME, token)
    response = await async_client.get(f"{_API}/me")
    assert response.status_code == 401

    secret = "sentinel-invalid-value"
    response = await async_client.post(
        f"{_API}/auth/login", json={"email": "valid@example.com", "password": {"secret": secret}}
    )
    assert response.status_code == 422
    assert secret not in response.text and "input" not in response.json()["detail"][0]

    unsigned = jwt.encode({"sub": "invalid-uuid", "type": "access"}, key="", algorithm="none")
    async_client.cookies.set(settings.ACCESS_COOKIE_NAME, unsigned)
    assert (await async_client.get(f"{_API}/me")).status_code == 401


async def test_upload_body_limit_applies_to_declared_and_streamed_data(
    async_client: AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    url = f"{_API}/candidates/3ef62b84-fb6d-42a4-9a9f-d14ed0a4ff22/cv"
    monkeypatch.setattr(settings, "MAX_CV_SIZE_BYTES", 32)
    declared = await async_client.post(
        url, files={"file": ("sample.pdf", b" " * (70 * 1024), "application/pdf")}
    )
    assert declared.status_code == 413

    async def multipart() -> AsyncIterator[bytes]:
        yield b'--cv\r\nContent-Disposition: form-data; name="file"; filename="sample.pdf"\r\n\r\n'
        yield b"a" * (65 * 1024)
        yield b"\r\n--cv--\r\n"

    streamed = await async_client.post(
        url, content=multipart(), headers={"Content-Type": "multipart/form-data; boundary=cv"}
    )
    assert streamed.status_code == 413

    monkeypatch.setattr(settings, "CV_UPLOAD_TIMEOUT_SECONDS", 0.01)

    async def delayed() -> AsyncIterator[bytes]:
        await asyncio.sleep(0.05)
        yield b"--cv--\r\n"

    timed = await async_client.post(
        url, content=delayed(), headers={"Content-Type": "multipart/form-data; boundary=cv"}
    )
    assert timed.status_code == 408


def test_hosted_settings_require_https_explicit_origins_and_secure_cookies(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.delenv("DEBUG", raising=False)
    hosted: dict[str, Any] = {
        "ENVIRONMENT": "staging",
        "DEBUG": False,
        "COOKIE_SECURE": True,
        "SECRET_KEY": "test-fixture-value-is-long-enough-1234",
        "CORS_ORIGINS": [],
        "PUBLIC_API_ORIGIN": "https://api.example.com",
    }
    assert Settings(**hosted).hosted
    for overrides in (
        {"COOKIE_SECURE": False},
        {"DEBUG": True},
        {"SECRET_KEY": "short"},
        {"CORS_ORIGINS": ["*"]},
        {"CORS_ORIGINS": ["https://frontend.example/path"]},
        {"CORS_ORIGINS": ["http://frontend.example"]},
        {"PUBLIC_API_ORIGIN": "http://api.example.com"},
    ):
        with pytest.raises(ValidationError):
            Settings(**{**hosted, **overrides})


def test_operational_logs_omit_query_path_parameters_client_and_exception_messages() -> None:
    access = AccessLogFilter()
    access.routes = [(re.compile(r"/api/v1/candidates/[^/]+"), "/api/v1/candidates/{id}")]
    log = logging.LogRecord(
        "uvicorn.access",
        logging.INFO,
        __file__,
        1,
        "%s %s %s HTTP/%s %s",
        ("203.0.113.8", "GET", "/api/v1/candidates/private@example.com?q=only-private", "1.1", 200),
        None,
    )
    assert access.filter(log)
    assert log.getMessage() == "- GET /api/v1/candidates/{id} HTTP/1.1 200"

    error = ValueError("private@example.com")
    record = logging.LogRecord(
        "ats", logging.ERROR, __file__, 1, "The parser failed", (), (ValueError, error, None)
    )
    assert json.loads(JSONFormatter().format(record))["exception_type"] == "ValueError"
    assert "private@example.com" not in JSONFormatter().format(record)
