"""File storage: an interface plus a local-disk implementation for development.

Stored files are private. Nothing here is mounted as a static path; the only
way to read a file is through an endpoint that checks the caller's organization.
"""

import secrets
import stat
import uuid
from pathlib import Path
from tempfile import NamedTemporaryFile
from typing import Protocol

from app.core.config import settings


class StorageError(Exception):
    """A storage key is invalid or the file it names is missing."""


class StorageLimitError(StorageError):
    """The stored file exceeds the caller's read limit."""


class Storage(Protocol):
    """Minimal blob store. Keys are opaque strings chosen by the application."""

    def save(self, key: str, data: bytes) -> None:
        """Store ``data`` under ``key``."""

    def read(self, key: str, *, max_bytes: int | None = None) -> bytes:
        """Return the bytes stored under ``key``; raise ``StorageError`` if missing."""

    def delete(self, key: str) -> None:
        """Remove ``key``. Deleting a missing key is not an error."""

    def exists(self, key: str) -> bool:
        """Return whether ``key`` is stored."""

    def size(self, key: str) -> int:
        """Return the number of bytes for a file in this store, or 0 if it is absent."""


class LocalDiskStorage:
    """Stores files under one root directory on the local disk."""

    def __init__(self, root: str | Path) -> None:
        self._root = Path(root).resolve()

    def _path(self, key: str) -> Path:
        """Map a key to a path, refusing anything that would leave the root."""
        path = (self._root / key).resolve()
        if not key or self._root not in path.parents:
            raise StorageError(f"Invalid storage key: {key!r}")
        return path

    def save(self, key: str, data: bytes) -> None:
        path = self._path(key)
        path.parent.mkdir(parents=True, exist_ok=True)
        file = NamedTemporaryFile(dir=path.parent, delete=False)
        staging = Path(file.name)
        try:
            with file:
                file.write(data)
            staging.replace(path)
        finally:
            staging.unlink(missing_ok=True)

    def read(self, key: str, *, max_bytes: int | None = None) -> bytes:
        path = self._path(key)
        if not path.is_file():
            raise StorageError(f"No file stored under key: {key!r}")
        try:
            with path.open("rb") as file:
                data = file.read(max_bytes + 1 if max_bytes is not None else -1)
        except OSError as exc:
            raise StorageError("The stored file could not be read.") from exc
        if max_bytes is not None and len(data) > max_bytes:
            raise StorageLimitError("The stored file exceeds the read limit.")
        return data

    def delete(self, key: str) -> None:
        self._path(key).unlink(missing_ok=True)

    def exists(self, key: str) -> bool:
        return self._path(key).is_file()

    def size(self, key: str) -> int:
        try:
            info = self._path(key).stat()
        except (FileNotFoundError, StorageError):
            # A legacy path outside this storage root contributes no managed bytes.
            return 0
        return info.st_size if stat.S_ISREG(info.st_mode) else 0


def new_cv_storage_key(org_id: uuid.UUID) -> str:
    """Return an unguessable key for a CV. It carries nothing from the uploaded filename."""
    return f"cvs/{org_id}/{secrets.token_hex(32)}.pdf"


def get_storage() -> Storage:
    """FastAPI dependency returning the configured storage backend."""
    return LocalDiskStorage(settings.STORAGE_LOCAL_DIR)
