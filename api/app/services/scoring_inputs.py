"""Canonical inputs and fingerprints shared by score publication and reads."""

import hashlib
import json
from dataclasses import dataclass
from typing import Any

from ats_scoring import EMBEDDING_MODEL_VERSION
from ats_scoring.parsed_cv import ParsedCV
from ats_scoring.schema import LEGACY_SCHEMA_VERSION
from pgvector import Vector
from pydantic import ValidationError

from app.core.config import settings
from app.models.candidate import Candidate
from app.models.job import Job
from app.schemas.cv_document import CvStatus
from app.services.cv_parser import needs_review
from app.services.embedding_inputs import JOB_EMBEDDING_FIELDS, candidate_names, profile_name

JOB_SCORING_FIELDS = (*JOB_EMBEDDING_FIELDS, "min_experience_years")
COMPACT_INPUTS_PREFIX = "v2."

PROCESSING_CV_STATUSES = (
    CvStatus.QUEUED.value,
    CvStatus.EXTRACTING.value,
    CvStatus.EXTRACTED.value,
)


@dataclass(frozen=True)
class CandidateInputs:
    profile: dict[str, Any]
    names: list[str]
    embedding: tuple[float, ...] | None
    ready: bool
    inputs_hash: str
    legacy_hash: str | None


def scoring_digest(*values: Any) -> str:
    data = json.dumps(values, sort_keys=True, ensure_ascii=False, separators=(",", ":"))
    return hashlib.sha256(data.encode("utf-8")).hexdigest()


def scoring_embedding(record: Candidate | Job) -> tuple[float, ...] | None:
    if record.embedding_model_version == EMBEDDING_MODEL_VERSION:
        return embedding_values(record.embedding)
    return None


def embedding_values(vector: list[float] | None) -> tuple[float, ...] | None:
    return tuple(map(float, vector)) if vector is not None else None


def embedding_fingerprint(embedding: tuple[float, ...] | None) -> str | None:
    # Match the SQL fingerprint of vector_send() without formatting individual floats as JSON.
    return hashlib.sha256(Vector(list(embedding)).to_binary()).hexdigest() if embedding else None


def profile_ready(profile: dict[str, Any], cv_status: str | None) -> bool:
    if not isinstance(profile, dict) or not profile:
        return False
    if cv_status not in (None, CvStatus.PARSED.value):
        return False
    if profile.get("schema_version") in (None, LEGACY_SCHEMA_VERSION):
        # The scorer also supports draft profiles with plain-string skills.
        confidence = profile.get("confidence", {})
        return isinstance(confidence, dict) and all(
            not isinstance(value, bool)
            and isinstance(value, int | float)
            and settings.CV_REVIEW_CONFIDENCE_THRESHOLD <= value <= 1
            for value in confidence.values()
        )
    try:
        parsed = ParsedCV.model_validate(profile)
    except ValidationError:
        return False
    return not needs_review(parsed, settings.CV_REVIEW_CONFIDENCE_THRESHOLD)


def job_fields(job: Job) -> dict[str, Any]:
    return {name: getattr(job, name) for name in JOB_SCORING_FIELDS}


def job_inputs(job: Job) -> tuple[dict[str, Any], tuple[float, ...] | None]:
    return job_fields(job), scoring_embedding(job)


def _candidate_source(
    candidate: Candidate, status: str | None
) -> tuple[dict[str, Any], list[str], bool]:
    names = candidate_names(
        candidate.full_name,
        profile_name(candidate.parsed_data_original),
        candidate.embedding_name_aliases,
    )
    profile = candidate.parsed_data
    return profile, names, profile_ready(profile, status)


def _candidate_digest(
    candidate: Candidate,
    job_hash: str,
    profile: dict[str, Any],
    names: list[str],
    embedding: str | tuple[float, ...] | None,
    ready: bool,
    *,
    compact: bool,
) -> str:
    digest = scoring_digest(job_hash, candidate.id.hex, profile, names, embedding, ready)
    # The prefix fits in the existing 64-character column and identifies the encoding.
    return COMPACT_INPUTS_PREFIX + digest[len(COMPACT_INPUTS_PREFIX) :] if compact else digest


def ranking_inputs_hash(
    candidate: Candidate,
    status: str | None,
    job_hash: str,
    embedding: str | tuple[float, ...] | None,
    *,
    compact: bool,
) -> str:
    profile, names, ready = _candidate_source(candidate, status)
    return _candidate_digest(candidate, job_hash, profile, names, embedding, ready, compact=compact)


def candidate_inputs(
    candidate: Candidate, status: str | None, job_hash: str, *, legacy_job_hash: str | None = None
) -> CandidateInputs:
    profile, names, ready = _candidate_source(candidate, status)
    embedding = scoring_embedding(candidate)
    vector_hash = embedding_fingerprint(embedding)
    return CandidateInputs(
        profile,
        names,
        embedding,
        ready,
        _candidate_digest(candidate, job_hash, profile, names, vector_hash, ready, compact=True),
        _candidate_digest(
            candidate, legacy_job_hash, profile, names, embedding, ready, compact=False
        )
        if legacy_job_hash is not None
        else None,
    )
