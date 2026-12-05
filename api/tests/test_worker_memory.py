"""The worker's memory check, model loading at start-up and health key (L-30)."""

import logging
from pathlib import Path

import pytest

from app import worker
from app.core.memory import MemorySnapshot, memory_snapshot


@pytest.fixture(autouse=True)
def app_logger_enabled(monkeypatch: pytest.MonkeyPatch) -> None:
    """Alembic's logging config (run by the migration tests) disables existing loggers."""
    monkeypatch.setattr(logging.getLogger("ats"), "disabled", False)


STATUS = """Name:\tpython
VmHWM:\t  524288 kB
VmRSS:\t  409600 kB
Threads:\t4
"""


def write_cgroup(folder: Path, current: str, limit: str) -> Path:
    folder.mkdir()
    (folder / "memory.current").write_text(current)
    (folder / "memory.max").write_text(limit)
    return folder


def test_snapshot_reads_process_and_container_memory(tmp_path: Path) -> None:
    status = tmp_path / "status"
    status.write_text(STATUS)
    cgroup = write_cgroup(tmp_path / "cgroup", f"{600 * 2**20}\n", f"{1024 * 2**20}\n")

    snapshot = memory_snapshot(status, cgroup)

    assert snapshot == MemorySnapshot(rss_mb=400, peak_rss_mb=512, container_mb=600, limit_mb=1024)
    assert not snapshot.high
    assert snapshot.describe() == "rss 400 MB, peak 512 MB, container 600 MB (limit 1024 MB)"


def test_unlimited_container_has_no_limit(tmp_path: Path) -> None:
    status = tmp_path / "status"
    status.write_text(STATUS)
    cgroup = write_cgroup(tmp_path / "cgroup", f"{600 * 2**20}\n", "max\n")

    snapshot = memory_snapshot(status, cgroup)

    assert snapshot.limit_mb is None
    assert not snapshot.high
    assert snapshot.describe().endswith("(no limit)")


def test_missing_files_give_no_values(tmp_path: Path) -> None:
    """macOS and other systems without /proc or cgroup v2: nothing fails."""
    snapshot = memory_snapshot(tmp_path / "none", tmp_path / "none")

    assert snapshot == MemorySnapshot(None, None, None, None)
    assert not snapshot.high
    assert snapshot.describe() == "rss n/a, peak n/a, container n/a (no limit)"


def test_high_use_near_the_limit() -> None:
    assert MemorySnapshot(400, 450, 470, 512).high
    assert not MemorySnapshot(300, 350, 400, 512).high


def test_high_use_is_logged_as_a_warning(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    monkeypatch.setattr(worker, "memory_snapshot", lambda: MemorySnapshot(400, 450, 500, 512))
    with caplog.at_level(logging.INFO):
        worker.log_memory("at start-up")
    record = next(r for r in caplog.records if "Worker memory" in r.getMessage())
    assert record.levelno == logging.WARNING
    assert "close to the limit" in record.getMessage()


async def test_model_is_loaded_at_start_up(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    calls: list[str] = []
    monkeypatch.setattr(worker.settings, "ATS_EMBEDDING_MODEL_DIR", "/models/e5")
    monkeypatch.setattr(worker, "load_embedder", lambda: calls.append("loaded"))
    with caplog.at_level(logging.INFO):
        await worker.load_embedding_model()
    assert calls == ["loaded"]
    messages = [r.getMessage() for r in caplog.records]
    assert any(m.startswith("Embedding model loaded in") for m in messages)
    assert any(m.startswith("Worker memory after loading the embedding model") for m in messages)


async def test_no_model_folder_means_no_loading(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    monkeypatch.setattr(worker.settings, "ATS_EMBEDDING_MODEL_DIR", "")
    monkeypatch.setattr(worker, "load_embedder", lambda: pytest.fail("must not load"))
    with caplog.at_level(logging.INFO):
        await worker.load_embedding_model()
    assert any("embeddings are off" in r.getMessage() for r in caplog.records)


async def test_a_model_that_fails_to_load_does_not_stop_the_worker(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    def broken() -> None:
        raise FileNotFoundError("no model folder")

    monkeypatch.setattr(worker.settings, "ATS_EMBEDDING_MODEL_DIR", "/missing")
    monkeypatch.setattr(worker, "load_embedder", broken)
    await worker.load_embedding_model()
    assert any(r.getMessage() == "Embedding model failed to load" for r in caplog.records)


def test_health_key_is_refreshed_every_minute() -> None:
    assert worker.WorkerSettings.health_check_interval == 60


class FakeRedis:
    def __init__(self) -> None:
        self.deleted: list[str] = []

    async def delete(self, key: str) -> None:
        self.deleted.append(key)


async def test_clean_stop_removes_the_health_key() -> None:
    """Otherwise a restarted worker looks healthy before it has started."""
    redis = FakeRedis()
    await worker.on_shutdown({"redis": redis})
    assert redis.deleted == ["arq:queue:health-check"]


async def test_stop_without_redis_does_not_fail() -> None:
    await worker.on_shutdown({})
