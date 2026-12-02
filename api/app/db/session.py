"""Database Engine and Session Factory."""

from collections.abc import Generator

from sqlalchemy import create_engine, text
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import settings

# Create the synchronous engine for the API, worker, and operational scripts.
engine = create_engine(
    settings.DATABASE_URL,
    pool_pre_ping=True,
    pool_size=10,
    max_overflow=20,
    hide_parameters=True,
)

SessionLocal = sessionmaker(
    autocommit=False,
    autoflush=False,
    bind=engine,
)


def require_application_role() -> None:
    """Keep the runtime on the restricted login even if an owner URL is configured."""
    with engine.connect() as connection:
        if connection.scalar(text("SELECT session_user")) != "ats_app":
            raise RuntimeError("DATABASE_URL must authenticate as the ats_app database role")


def get_db() -> Generator[Session, None, None]:
    """FastAPI dependency yielding database session per request."""
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
