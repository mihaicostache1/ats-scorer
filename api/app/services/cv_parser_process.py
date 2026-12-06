"""Child entry point. Apply OS limits before importing either parser."""

import json
import resource
import sys
from dataclasses import asdict
from importlib.abc import MetaPathFinder
from importlib.machinery import ModuleSpec
from typing import Any

MAX_RESULT_BYTES = 2 * 1024 * 1024


class _CpuParserImports(MetaPathFinder):
    def find_spec(self, fullname: str, path: Any = None, target: Any = None) -> ModuleSpec | None:
        if fullname == "torch":
            raise ModuleNotFoundError("PyTorch is disabled in the CV parser", name=fullname)
        return None


def _extract_pdf(data: bytes) -> dict[str, Any]:
    from app.services.pdf_text import PdfExtractionError, extract_text

    try:
        return asdict(extract_text(data))
    except PdfExtractionError as exc:
        return {"error": exc.code, "message": exc.message}


def _parse_text(data: bytes) -> dict[str, Any]:
    # The small CPU spaCy model does not use PyTorch. The embedding worker's
    # optional PyTorch install must stay out of this process's memory budget.
    sys.meta_path.insert(0, _CpuParserImports())
    from app.services.cv_parser import ParserUnavailableError, parse_cv_text

    try:
        payload: dict[str, Any] = parse_cv_text(data.decode("utf-8")).model_dump(mode="json")
        return payload
    except ParserUnavailableError:
        return {"error": "parser_unavailable"}


def main() -> None:
    mode, memory, cpu, input_bytes = sys.argv[1:]
    if mode not in ("pdf", "text"):
        raise SystemExit(2)
    limits: tuple[tuple[int, int], ...] = (
        (resource.RLIMIT_CPU, int(cpu)),
        (resource.RLIMIT_FSIZE, MAX_RESULT_BYTES),
        (resource.RLIMIT_NOFILE, 64),
        (resource.RLIMIT_CORE, 0),
    )
    if sys.platform == "linux":
        limits = ((resource.RLIMIT_AS, int(memory)), *limits)
    for kind, limit in limits:
        existing_hard = resource.getrlimit(kind)[1]
        bounded = limit if existing_hard == resource.RLIM_INFINITY else min(limit, existing_hard)
        resource.setrlimit(kind, (bounded, bounded))

    data = sys.stdin.buffer.read(int(input_bytes) + 1)
    if len(data) > int(input_bytes):
        raise SystemExit(2)
    try:
        payload = _extract_pdf(data) if mode == "pdf" else _parse_text(data)
    except MemoryError:
        payload = {"error": "parser_limit", "message": "The CV exceeds the parser's memory limit."}
    sys.stdout.write(json.dumps(payload))


if __name__ == "__main__":
    main()
