import type { ScoreResponse } from "./score-breakdown";

/**
 * The L-17 example `ml/ats_scoring/schemas/examples/score_explanation/no_embedding_cv_phrases.json`
 * as a B-19 score record: CV phrases that differ from the job's spelling (Postgres, k8s), a missing
 * required and a missing nice-to-have skill, and a component that could not be computed.
 */
export const EXAMPLE_SCORE: ScoreResponse = {
  id: "00000000-0000-4000-8000-0000000000s1",
  application_id: "app-1",
  status: "scored",
  score: 73.02,
  band: "strong",
  model_version: "hybrid-1.2.0+w.c754da5b.e.4369349b.t.fef65952",
  computed_at: "2026-11-30T10:00:00Z",
  explanation: {
    explanation_version: "1.0",
    model_version: "hybrid-1.2.0+w.c754da5b.e.4369349b.t.fef65952",
    total: 73.02,
    band: "strong",
    summary:
      "Strong match. Has 3 of 4 required skills. Has 5.5 years of experience; the job asks for at least 3 years.",
    components: [
      {
        name: "skill_overlap",
        label: "Skills",
        score: 70.0,
        weight: 0.4615,
        contribution: 32.3,
        statement: "Has 3 of 4 required skills. Has 1 of 2 nice-to-have skills.",
      },
      {
        name: "embedding_similarity",
        label: "Similarity of meaning",
        score: null,
        weight: 0.0,
        contribution: 0.0,
        statement: "No embedding is available, so similarity of meaning is not scored.",
      },
      {
        name: "experience_fit",
        label: "Experience",
        score: 100.0,
        weight: 0.1538,
        contribution: 15.38,
        statement: "Has 5.5 years of experience; the job asks for at least 3 years.",
      },
      {
        name: "title_similarity",
        label: "Job title",
        score: 100.0,
        weight: 0.2308,
        contribution: 23.08,
        statement: "Job title fit: 100/100, from the closest title in the CV, seniority aside.",
      },
      {
        name: "text_similarity",
        label: "Shared words",
        score: 14.61,
        weight: 0.1538,
        contribution: 2.25,
        statement: "Shared words with the job: 15/100. It counts shared words, not meaning.",
      },
    ],
    matched_skills: [
      { skill: "Python", requirement: "required", cv_phrase: "Python" },
      { skill: "PostgreSQL", requirement: "required", cv_phrase: "Postgres" },
      { skill: "Kubernetes", requirement: "required", cv_phrase: "k8s" },
      { skill: "FastAPI", requirement: "preferred", cv_phrase: "FastAPI" },
    ],
    missing_skills: { required: ["Docker"], preferred: ["Redis"] },
    experience: {
      status: "meets",
      candidate_years: 5.5,
      required_years: 3.0,
      statement: "Has 5.5 years of experience; the job asks for at least 3 years.",
    },
    advisory_note:
      "This score is advisory: it ranks candidates for this job and is not a chance of passing screening. It can be wrong and does not reject anyone. Read the CV before you decide.",
  },
};
