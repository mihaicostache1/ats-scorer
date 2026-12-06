"""HTTP origin checks, response headers, and CV request-body limits."""

import asyncio
import re

from fastapi import HTTPException, Request
from starlette.datastructures import MutableHeaders
from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.core.config import http_origin, settings

_SAFE_METHODS = {"GET", "HEAD", "OPTIONS"}
_UPLOAD_PATH = re.compile(r"/api/v1/candidates/[^/]+/cv/?")
_MULTIPART_OVERHEAD = 64 * 1024
_CSP = "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
_DOCS_CSP = (
    "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; "
    "script-src 'self' https://cdn.jsdelivr.net 'unsafe-inline'; "
    "style-src 'self' https://cdn.jsdelivr.net 'unsafe-inline'; "
    "img-src 'self' data: https://fastapi.tiangolo.com; font-src 'self' data:"
)


def response_headers(path: str) -> dict[str, str]:
    docs = not settings.hosted and path in ("/docs", "/docs/oauth2-redirect", "/redoc")
    headers = {
        "Content-Security-Policy": _DOCS_CSP if docs else _CSP,
        "X-Content-Type-Options": "nosniff",
        "X-Frame-Options": "DENY",
        "Referrer-Policy": "no-referrer",
        "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
        "Cache-Control": "no-store",
    }
    if settings.COOKIE_SECURE:
        headers["Strict-Transport-Security"] = "max-age=31536000"
    return headers


def _trusted_request(request: Request) -> bool:
    source: str | None
    origins = request.headers.getlist("origin")
    if origins:
        if len(origins) != 1 or http_origin(origins[0]) != origins[0]:
            return False
        source = origins[0]
    else:
        referers = request.headers.getlist("referer")
        source = http_origin(referers[0]) if len(referers) == 1 else None
    scheme = "https" if settings.COOKIE_SECURE else request.url.scheme
    same_origin = settings.PUBLIC_API_ORIGIN or http_origin(f"{scheme}://{request.url.netloc}")
    return source is not None and (source == same_origin or source in settings.CORS_ORIGINS)


class HttpSecurityMiddleware:
    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        request = Request(scope)
        path = request.url.path

        async def secured_send(message: Message) -> None:
            if message["type"] == "http.response.start":
                headers = MutableHeaders(scope=message)
                for name, value in response_headers(path).items():
                    if name == "Cache-Control" and headers.get(name) == "private, no-store":
                        continue
                    headers[name] = value
            await send(message)

        if (
            path.startswith("/api/v1/")
            and request.method not in _SAFE_METHODS
            and not _trusted_request(request)
        ):
            response = JSONResponse({"detail": "Untrusted request origin."}, status_code=403)
            await response(scope, receive, secured_send)
            return

        if request.method != "POST" or not _UPLOAD_PATH.fullmatch(path):
            await self.app(scope, receive, secured_send)
            return

        limit = settings.MAX_CV_SIZE_BYTES + _MULTIPART_OVERHEAD
        declared_size = request.headers.get("content-length")
        if declared_size is not None:
            if not declared_size.isascii() or not declared_size.isdecimal():
                response = JSONResponse({"detail": "Invalid content length."}, status_code=400)
                await response(scope, receive, secured_send)
                return
            if len(declared_size) > len(str(limit)) or int(declared_size) > limit:
                response = JSONResponse({"detail": "CV upload is too large."}, status_code=413)
                await response(scope, receive, secured_send)
                return

        seen = 0
        deadline = asyncio.get_running_loop().time() + settings.CV_UPLOAD_TIMEOUT_SECONDS

        async def bounded_receive() -> Message:
            nonlocal seen
            try:
                async with asyncio.timeout_at(deadline):
                    message = await receive()
            except TimeoutError:
                raise HTTPException(408, "CV upload took too long.") from None
            if message["type"] == "http.request":
                seen += len(message.get("body", b""))
                if seen > limit:
                    raise HTTPException(413, "CV upload is too large.")
            return message

        await self.app(scope, bounded_receive, secured_send)
