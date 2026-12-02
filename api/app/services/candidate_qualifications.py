"""Project redacted CV data onto qualifications safe to display in comparisons."""

import math

from ats_scoring.redaction import redact
from ats_scoring.skill_normalizer import ALIASES, default_normalizer
from ats_scoring.skills import clean_skill
from ats_scoring.text import skill_texts

from app.models.candidate import Candidate
from app.services.embedding_inputs import candidate_names, profile_name

_CANONICAL_SKILLS = {clean_skill(label): label for label in ALIASES.values()} | ALIASES


def redacted_qualifications(candidate: Candidate) -> tuple[list[str], float | None]:
    profile = redact(
        candidate.parsed_data,
        additional_names=candidate_names(
            candidate.full_name,
            profile_name(candidate.parsed_data_original),
            candidate.embedding_name_aliases,
        ),
    )
    # Both raw skills and recruiter-supplied normalized fields may contain free text.
    # Use only recognized terms from the built-in catalog or the configured ESCO index.
    esco = default_normalizer().esco
    skills = set()
    for raw in skill_texts(profile.get("skills")):
        canonical = _CANONICAL_SKILLS.get(clean_skill(raw))
        if canonical is not None:
            skills.add(canonical)
        elif (label := esco.lookup(raw)) is not None:
            skills.add(label.concept.name)
    years = profile.get("experience_years")
    experience = (
        float(years)
        if isinstance(years, int | float)
        and not isinstance(years, bool)
        and math.isfinite(years)
        and years >= 0
        else None
    )
    return sorted(skills, key=str.casefold), experience
