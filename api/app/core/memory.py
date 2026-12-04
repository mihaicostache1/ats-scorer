"""Memory use of this process and its container, for the worker's start-up log (L-30).

Linux only: it reads /proc/self/status and the cgroup v2 files. Elsewhere (macOS dev) every
value is None, and nothing fails.
"""

from dataclasses import dataclass
from pathlib import Path

PROC_STATUS = Path("/proc/self/status")
CGROUP_DIR = Path("/sys/fs/cgroup")
# Warn when the container uses more than this share of its memory limit.
HIGH_USE_SHARE = 0.85


@dataclass(frozen=True)
class MemorySnapshot:
    rss_mb: int | None  # resident memory of this process now
    peak_rss_mb: int | None  # highest resident memory of this process so far
    container_mb: int | None  # cgroup memory.current: every process, page cache included
    limit_mb: int | None  # cgroup memory.max; None when unlimited or unknown

    @property
    def high(self) -> bool:
        if self.container_mb is None or self.limit_mb is None:
            return False
        return self.container_mb > HIGH_USE_SHARE * self.limit_mb

    def describe(self) -> str:
        def mb(value: int | None) -> str:
            return "n/a" if value is None else f"{value} MB"

        limit = "no limit" if self.limit_mb is None else f"limit {self.limit_mb} MB"
        return (
            f"rss {mb(self.rss_mb)}, peak {mb(self.peak_rss_mb)}, "
            f"container {mb(self.container_mb)} ({limit})"
        )


def _read(path: Path) -> str | None:
    try:
        return path.read_text(encoding="ascii")
    except (OSError, UnicodeDecodeError):
        return None


def _status_mb(text: str | None, field: str) -> int | None:
    for line in (text or "").splitlines():
        name, _, value = line.partition(":")
        if name == field:
            parts = value.split()
            if parts and parts[0].isdigit():
                return round(int(parts[0]) / 1024)  # the kernel reports kB
    return None


def _bytes_mb(text: str | None) -> int | None:
    value = (text or "").strip()
    return round(int(value) / 2**20) if value.isdigit() else None


def memory_snapshot(
    proc_status: Path = PROC_STATUS, cgroup_dir: Path = CGROUP_DIR
) -> MemorySnapshot:
    status = _read(proc_status)
    return MemorySnapshot(
        rss_mb=_status_mb(status, "VmRSS"),
        peak_rss_mb=_status_mb(status, "VmHWM"),
        container_mb=_bytes_mb(_read(cgroup_dir / "memory.current")),
        limit_mb=_bytes_mb(_read(cgroup_dir / "memory.max")),  # "max" when unlimited
    )
