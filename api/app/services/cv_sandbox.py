"""Run native PDF/OCR and structured text parsing in bounded child processes."""

import asyncio
import json
import math
import os
import signal
import sys
from pathlib import Path
from tempfile import TemporaryDirectory, TemporaryFile
from typing import Any, Literal

from ats_scoring.parsed_cv import ParsedCV

from app.core.config import settings
from app.services.cv_parser import ParserUnavailableError
from app.services.cv_parser_process import MAX_RESULT_BYTES
from app.services.pdf_text import MAX_TEXT_BYTES, ExtractionResult, PdfExtractionError

_API_DIR = Path(__file__).resolve().parents[2]
_Mode = Literal["pdf", "text"]


async def _run(mode: _Mode, data: bytes, time_limit: float, input_limit: int) -> dict[str, Any]:
    if len(data) > input_limit:
        raise PdfExtractionError("input_too_large", "The CV exceeds the processing size limit.")

    # Keep connection strings, signing secrets and other application settings out of the child.
    env = {
        "PATH": os.environ.get("PATH", os.defpath),
        "PYTHONPATH": str(_API_DIR),
        "PYTHONDONTWRITEBYTECODE": "1",
        "ATS_PARSER_SUBPROCESS": "1",
        "OPENBLAS_NUM_THREADS": "1",
        "OMP_NUM_THREADS": "1",
        "MKL_NUM_THREADS": "1",
        "TESSERACT_CMD": settings.TESSERACT_CMD,
        "OCR_LANGUAGE": settings.OCR_LANGUAGE,
        "OCR_PAGE_TIMEOUT_SECONDS": str(settings.OCR_PAGE_TIMEOUT_SECONDS),
    }
    with TemporaryDirectory(prefix="ats-cv-") as directory, TemporaryFile(dir=directory) as output:
        # Fixed argv; the document is sent on stdin and stderr is discarded.
        process = await asyncio.create_subprocess_exec(
            sys.executable,
            "-m",
            "app.services.cv_parser_process",
            mode,
            str(settings.CV_PARSER_MEMORY_BYTES),
            str(math.ceil(time_limit)),
            str(input_limit),
            cwd=directory,
            env=env,
            stdin=asyncio.subprocess.PIPE,
            stdout=output,
            stderr=asyncio.subprocess.DEVNULL,
            start_new_session=True,
        )
        try:
            await asyncio.wait_for(process.communicate(data), time_limit)
        finally:
            if process.returncode != 0:
                # The session includes Tesseract and any other subprocess of the parser.
                try:
                    os.killpg(process.pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass
                await process.wait()
        if process.returncode is not None and process.returncode < 0:
            raise PdfExtractionError(
                "parser_limit", "The CV parser could not safely read the input."
            )
        if process.returncode:
            raise RuntimeError("The CV parser process failed.")
        output.seek(0)
        payload: dict[str, Any] = json.loads(output.read(MAX_RESULT_BYTES))
    if payload.get("error") == "parser_unavailable":
        raise ParserUnavailableError("The CV parser model is not installed.")
    if "error" in payload:
        raise PdfExtractionError(payload["error"], payload["message"])
    return payload


async def extract_pdf(data: bytes) -> ExtractionResult:
    result = await _run(
        "pdf", data, settings.CV_EXTRACTION_TIMEOUT_SECONDS, settings.MAX_CV_SIZE_BYTES
    )
    return ExtractionResult(
        text=result["text"], page_count=result["page_count"], ocr_pages=result["ocr_pages"]
    )


async def parse_text(text: str) -> ParsedCV:
    result = await _run(
        "text", text.encode("utf-8"), settings.CV_PARSING_TIMEOUT_SECONDS, MAX_TEXT_BYTES
    )
    return ParsedCV.model_validate(result)
