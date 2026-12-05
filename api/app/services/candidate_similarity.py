"""Nearest candidates using the current B-17 embeddings and pgvector cosine distance."""

from ats_scoring import EMBEDDING_MODEL_VERSION
from sqlalchemy import func, select
from sqlalchemy.orm import Session, load_only

from app.models.candidate import Candidate
from app.schemas.candidate import SimilarCandidate
from app.services.candidate_qualifications import redacted_qualifications
from app.services.scoring_inputs import scoring_embedding


def find_similar_candidates(db: Session, source: Candidate, limit: int) -> list[SimilarCandidate]:
    embedding = scoring_embedding(source)
    if embedding is None or not any(embedding):
        return []

    # The default breadth of 40 can underfill requests for 50 even in a single
    # tenant. Iterative scans can continue when the tenant/version filters discard hits.
    db.execute(
        select(
            func.set_config("hnsw.ef_search", "120", True),
            func.set_config("hnsw.iterative_scan", "strict_order", True),
        )
    )
    distance = Candidate.embedding.cosine_distance(list(embedding)).label("distance")
    rows = db.execute(
        select(Candidate, distance)
        .where(
            Candidate.org_id == source.org_id,
            Candidate.id != source.id,
            Candidate.embedding_model_version == EMBEDDING_MODEL_VERSION,
            Candidate.embedding.is_not(None),
            func.vector_norm(Candidate.embedding) > 0,
        )
        .options(
            load_only(
                Candidate.full_name,
                Candidate.parsed_data,
                Candidate.parsed_data_original,
                Candidate.embedding_name_aliases,
            )
        )
        .order_by(distance, Candidate.id)
        .limit(limit)
    ).all()
    source_skills, _ = redacted_qualifications(source)
    source_set = set(source_skills)
    results = []
    for candidate, cosine_distance in rows:
        skills, _ = redacted_qualifications(candidate)
        results.append(
            SimilarCandidate(
                candidate_id=candidate.id,
                full_name=candidate.full_name,
                similarity=max(-1.0, min(1.0, 1.0 - cosine_distance)),
                shared_skills=[skill for skill in skills if skill in source_set],
            )
        )
    return results
