"""Shared Redis request budgets and failed-login cooldowns."""

import hmac
from functools import lru_cache
from ipaddress import IPv6Address, ip_address
from typing import Any, cast

from fastapi import Depends, HTTPException, Request
from limits import RateLimitItem, parse
from redis import Redis
from redis.exceptions import RedisError

from app.core.config import settings
from app.core.dependencies import get_current_admin, get_current_recruiter_or_admin
from app.models.user import User

RATE_LIMIT_RESPONSES: dict[int | str, dict[str, Any]] = {
    429: {
        "description": "Request budget exhausted or login cooldown active.",
        "headers": {"Retry-After": {"schema": {"type": "integer", "minimum": 1}}},
    },
    503: {"description": "The rate-limit store is temporarily unavailable."},
}

# Check both budgets before incrementing either. A denied request consumes neither budget.
_TAKE = """
local retry = 0
for i = 1, 2 do
    if tonumber(redis.call('GET', KEYS[i]) or '0') >= tonumber(ARGV[i]) then
        retry = math.max(retry, redis.call('PTTL', KEYS[i]), 1)
    end
end
if KEYS[3] then
    local cooldown = redis.call('PTTL', KEYS[3])
    if cooldown >= 0 then retry = math.max(retry, cooldown, 1) end
end
if retry > 0 then return retry end
for i = 1, 2 do
    if redis.call('INCR', KEYS[i]) == 1 then
        redis.call('PEXPIRE', KEYS[i], ARGV[i + 2])
    end
end
return 0
"""

_RECORD_FAILURE = """
local failures = redis.call('INCR', KEYS[1])
local threshold, initial, cap, window = unpack(ARGV)
local delay = 0
if failures >= tonumber(threshold) then
    delay = math.min(cap, tonumber(initial) * 2 ^ math.min(failures - threshold, 30))
    redis.call('SET', KEYS[2], '1', 'EX', delay)
end
redis.call('EXPIRE', KEYS[1], math.max(window, delay))
return failures
"""


def _client_ip(request: Request) -> str:
    if request.client is None:
        return "unknown"
    host = request.client.host
    try:
        address = ip_address(host)
    except ValueError:
        return host
    if isinstance(address, IPv6Address) and address.ipv4_mapped is not None:
        return str(address.ipv4_mapped)
    return str(address)


@lru_cache(maxsize=32)
def _parse_rule(rule: str) -> RateLimitItem:
    return parse(rule)


class RateLimiter:
    def __init__(self, client: Redis, *, namespace: str = "ats:rate-limit:v1") -> None:
        self.client = client
        self.namespace = namespace

    def _key(self, purpose: str, subject: str) -> str:
        digest = hmac.digest(settings.SECRET_KEY.encode(), subject.encode(), "sha256").hex()
        return f"{self.namespace}:{purpose}:{digest}"

    def _take(self, keys: list[str], ip_rule: str, user_rule: str) -> None:
        ip, user = _parse_rule(ip_rule), _parse_rule(user_rule)
        try:
            retry_ms = cast(
                int,
                self.client.eval(
                    _TAKE,
                    len(keys),
                    *keys,
                    str(ip.amount),
                    str(user.amount),
                    str(ip.get_expiry() * 1000),
                    str(user.get_expiry() * 1000),
                ),
            )
        except RedisError:
            raise HTTPException(503, "Rate limiting is temporarily unavailable.") from None
        if retry_ms:
            raise HTTPException(
                429,
                "Too many requests. Try again later.",
                headers={"Retry-After": str((retry_ms + 999) // 1000), "Cache-Control": "no-store"},
            )

    def check_request(
        self, request: Request, action: str, user: User, ip_rule: str, user_rule: str
    ) -> None:
        self._take(
            [
                self._key(f"{action}:ip", _client_ip(request)),
                self._key(f"{action}:user", str(user.id)),
            ],
            ip_rule,
            user_rule,
        )

    def _login_failure_keys(self, email: str) -> tuple[str, str]:
        return self._key("login:failures", email), self._key("login:cooldown", email)

    def check_login(self, request: Request, email: str) -> None:
        _, cooldown = self._login_failure_keys(email)
        self._take(
            [self._key("login:ip", _client_ip(request)), self._key("login:user", email), cooldown],
            settings.LOGIN_RATE_LIMIT,
            settings.LOGIN_USER_RATE_LIMIT,
        )

    def record_login_failure(self, email: str) -> None:
        try:
            self.client.eval(
                _RECORD_FAILURE,
                2,
                *self._login_failure_keys(email),
                str(settings.LOGIN_FAILURE_THRESHOLD),
                str(settings.LOGIN_BACKOFF_INITIAL_SECONDS),
                str(settings.LOGIN_BACKOFF_MAX_SECONDS),
                str(settings.LOGIN_FAILURE_WINDOW_SECONDS),
            )
        except RedisError:
            raise HTTPException(503, "Rate limiting is temporarily unavailable.") from None

    def clear_login_failures(self, email: str) -> None:
        try:
            self.client.delete(*self._login_failure_keys(email))
        except RedisError:
            raise HTTPException(503, "Rate limiting is temporarily unavailable.") from None


@lru_cache(maxsize=1)
def _limiter(redis_url: str) -> RateLimiter:
    return RateLimiter(Redis.from_url(redis_url, socket_connect_timeout=1, socket_timeout=1))


def get_rate_limiter() -> RateLimiter:
    return _limiter(settings.REDIS_URL)


def limit_upload(
    request: Request,
    user: User = Depends(get_current_recruiter_or_admin),
    limiter: RateLimiter = Depends(get_rate_limiter),
) -> User:
    limiter.check_request(
        request, "upload", user, settings.UPLOAD_IP_RATE_LIMIT, settings.UPLOAD_USER_RATE_LIMIT
    )
    return user


def limit_export(
    request: Request,
    user: User = Depends(get_current_admin),
    limiter: RateLimiter = Depends(get_rate_limiter),
) -> User:
    limiter.check_request(
        request, "export", user, settings.EXPORT_IP_RATE_LIMIT, settings.EXPORT_USER_RATE_LIMIT
    )
    return user


def limit_delete(
    request: Request,
    user: User = Depends(get_current_admin),
    limiter: RateLimiter = Depends(get_rate_limiter),
) -> User:
    limiter.check_request(
        request, "delete", user, settings.DELETE_IP_RATE_LIMIT, settings.DELETE_USER_RATE_LIMIT
    )
    return user
