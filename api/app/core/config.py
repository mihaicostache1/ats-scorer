"""Application Settings and Environment Configuration."""

import os
from typing import Literal
from urllib.parse import urlsplit

from limits import parse
from pydantic import AnyHttpUrl, Field, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

# Hosted settings explicitly reject this public development default.
_DEVELOPMENT_SECRET = "dev-secret-key-change-in-production-32bytes-min"  # nosec B105


def http_origin(value: str) -> str | None:
    """Canonical HTTP origin of an absolute URL."""
    try:
        url = urlsplit(value)
        if (
            url.scheme not in ("http", "https")
            or not url.hostname
            or url.username is not None
            or url.password is not None
            or any(character.isspace() for character in url.netloc)
        ):
            return None
        host = f"[{url.hostname}]" if ":" in url.hostname else url.hostname
        port = url.port
        default = 443 if url.scheme == "https" else 80
        return f"{url.scheme}://{host}" + (f":{port}" if port and port != default else "")
    except ValueError:
        return None


class Settings(BaseSettings):
    """Pydantic Settings for Environment Configuration."""

    model_config = SettingsConfigDict(
        env_file=[".env", "../.env"],  # api/.env (Docker) or repo root .env (local dev)
        env_file_encoding="utf-8",
        extra="ignore",
        hide_input_in_errors=True,
    )

    # General Project Info
    PROJECT_NAME: str = "AI-Assisted ATS Platform"
    VERSION: str = "0.1.0"
    ENVIRONMENT: str = Field(default="development", alias="ENVIRONMENT")
    DEBUG: bool = Field(default=False, alias="DEBUG")

    # CORS Settings
    CORS_ORIGINS: list[str] = Field(default=["http://localhost:3000", "http://127.0.0.1:3000"])
    PUBLIC_API_ORIGIN: str | None = None

    @field_validator("CORS_ORIGINS")
    @classmethod
    def _cors_origins(cls, origins: list[str]) -> list[str]:
        for origin in origins:
            if http_origin(origin) != origin:
                raise ValueError("CORS_ORIGINS must contain explicit canonical HTTP origins")
        return origins

    @field_validator("PUBLIC_API_ORIGIN")
    @classmethod
    def _public_origin(cls, origin: str | None) -> str | None:
        if origin is not None and http_origin(origin) != origin:
            raise ValueError("PUBLIC_API_ORIGIN must be an explicit canonical HTTP origin")
        return origin

    # Database Settings
    DATABASE_URL: str = Field(
        default="postgresql://ats_app:ats-app@localhost:5432/ats", alias="DATABASE_URL"
    )
    DATABASE_MIGRATION_URL: str | None = None

    # Redis Settings
    REDIS_URL: str = Field(default="redis://localhost:6379/0", alias="REDIS_URL")

    # Security Settings
    SECRET_KEY: str = Field(
        default=_DEVELOPMENT_SECRET,
        alias="SECRET_KEY",
    )
    ALGORITHM: Literal["HS256"] = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 15  # short-lived access token
    REFRESH_TOKEN_EXPIRE_DAYS: int = 7

    # Cookie Settings (httpOnly delivery agreed with frontend)
    COOKIE_DOMAIN: str = Field(default="", alias="COOKIE_DOMAIN")  # empty = current domain
    COOKIE_SECURE: bool = Field(default=False, alias="COOKIE_SECURE")  # True in production
    COOKIE_SAMESITE: Literal["lax", "strict", "none"] = "lax"
    ACCESS_COOKIE_NAME: str = "access_token"
    REFRESH_COOKIE_NAME: str = "refresh_token"

    @property
    def hosted(self) -> bool:
        return self.ENVIRONMENT not in ("development", "test")

    @model_validator(mode="after")
    def _hosted_security(self) -> "Settings":
        if self.COOKIE_SAMESITE == "none" and not self.COOKIE_SECURE:
            raise ValueError("SameSite=None requires secure cookies")
        if self.hosted:
            if not self.COOKIE_SECURE or self.DEBUG:
                raise ValueError("Hosted environments require secure cookies and DEBUG=false")
            if self.SECRET_KEY == _DEVELOPMENT_SECRET or len(self.SECRET_KEY.encode()) < 32:
                raise ValueError("Hosted environments require a distinct 32-byte secret")
            if self.PUBLIC_API_ORIGIN and not self.PUBLIC_API_ORIGIN.startswith("https://"):
                raise ValueError("Hosted environments require an HTTPS public origin")
            if any(not origin.startswith("https://") for origin in self.CORS_ORIGINS):
                raise ValueError("Hosted environments require HTTPS CORS origins")
        return self

    # Each operation has an independent IP and account budget.
    LOGIN_RATE_LIMIT: str = "10/minute"
    LOGIN_USER_RATE_LIMIT: str = "10/minute"
    UPLOAD_IP_RATE_LIMIT: str = "30/minute"
    UPLOAD_USER_RATE_LIMIT: str = "15/minute"
    EXPORT_IP_RATE_LIMIT: str = "30/minute"
    EXPORT_USER_RATE_LIMIT: str = "15/minute"
    DELETE_IP_RATE_LIMIT: str = "30/minute"
    DELETE_USER_RATE_LIMIT: str = "15/minute"
    LOGIN_FAILURE_THRESHOLD: int = Field(default=5, ge=1)
    LOGIN_BACKOFF_INITIAL_SECONDS: int = Field(default=30, ge=1)
    LOGIN_BACKOFF_MAX_SECONDS: int = Field(default=900, ge=1)
    LOGIN_FAILURE_WINDOW_SECONDS: int = Field(default=1800, ge=1)

    @field_validator(
        "LOGIN_RATE_LIMIT",
        "LOGIN_USER_RATE_LIMIT",
        "UPLOAD_IP_RATE_LIMIT",
        "UPLOAD_USER_RATE_LIMIT",
        "EXPORT_IP_RATE_LIMIT",
        "EXPORT_USER_RATE_LIMIT",
        "DELETE_IP_RATE_LIMIT",
        "DELETE_USER_RATE_LIMIT",
    )
    @classmethod
    def _valid_rate_limit(cls, value: str) -> str:
        rule = parse(value)
        if rule.amount < 1 or rule.get_expiry() < 1:
            raise ValueError("Rate limits must have a positive request count and duration")
        return value

    # B-15: the frontend form reads the token from the URL fragment and POSTs it to the API.
    USER_INVITE_EXPIRE_HOURS: int = Field(default=48, ge=1, le=720)
    INVITE_ACCEPT_URL: AnyHttpUrl = AnyHttpUrl("http://localhost:3000/accept-invite")

    @field_validator("INVITE_ACCEPT_URL")
    @classmethod
    def _invite_url_has_no_fragment(cls, value: AnyHttpUrl) -> AnyHttpUrl:
        if value.fragment is not None:
            raise ValueError("INVITE_ACCEPT_URL must not contain a fragment")
        return value

    # File storage (local disk in development). Must not be a publicly served directory.
    DELETION_LEDGER_DIR: str = "deletion-ledger"
    STORAGE_LOCAL_DIR: str = Field(default="storage", alias="STORAGE_LOCAL_DIR")
    MAX_CV_SIZE_BYTES: int = Field(default=10 * 1024 * 1024, gt=0)
    CV_UPLOAD_TIMEOUT_SECONDS: float = Field(default=30, gt=0)
    ORG_CV_STORAGE_QUOTA_BYTES: int = Field(default=1024**3, ge=0)

    # CV text extraction (Arq worker)
    CV_EXTRACTION_MAX_TRIES: int = 3
    CV_EXTRACTION_TIMEOUT_SECONDS: float = Field(default=120, gt=0)
    CV_EXTRACTION_RETRY_DELAY_SECONDS: int = 10
    CV_PARSING_TIMEOUT_SECONDS: float = Field(default=60, gt=0)
    CV_PARSER_MEMORY_BYTES: int = Field(default=768 * 1024**2, gt=0)
    CV_REVIEW_CONFIDENCE_THRESHOLD: float = Field(default=0.75, ge=0, le=1)
    # Full path to the tesseract binary; empty = find it on PATH.
    TESSERACT_CMD: str = Field(default="", alias="TESSERACT_CMD")
    OCR_LANGUAGE: str = "eng"
    OCR_PAGE_TIMEOUT_SECONDS: int = Field(default=30, gt=0)

    # Local, pinned L-6 model. The worker enables embedding when a folder is configured.
    ATS_EMBEDDING_MODEL_DIR: str = ""

    # Logging Settings
    LOG_LEVEL: str = Field(default="INFO", alias="LOG_LEVEL")


settings = (
    Settings(_env_file=None)  # type: ignore[call-arg]
    if os.environ.get("ATS_PARSER_SUBPROCESS") == "1"
    else Settings()
)
