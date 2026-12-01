import type { ScoreResponse } from "@/components/scoring/score-breakdown";

/**
 * Synthetic demonstration data for the public website. Every person, CV and job here is invented;
 * no real candidate data is ever shown publicly. The page labels these previews "Example data".
 */

export const DEMO_JOB = {
  title: "Senior Backend Engineer",
  department: "Platform",
  location: "Remote · EU",
  required: ["Python", "PostgreSQL", "FastAPI", "Docker", "Redis", "AWS"],
};

export interface DemoCandidate {
  id: string;
  name: string;
  initials: string;
  headline: string;
  stage: string;
  parse: "Parsed" | "Processing" | "Needs review";
  score: number | null;
}

export const DEMO_CANDIDATES: DemoCandidate[] = [
  {
    id: "c1",
    name: "Mara Lindqvist",
    initials: "ML",
    headline: "Backend Engineer · 6 yrs",
    stage: "Screening",
    parse: "Parsed",
    score: 84,
  },
  {
    id: "c2",
    name: "Tomás Okafor",
    initials: "TO",
    headline: "Software Engineer · 5 yrs",
    stage: "Applied",
    parse: "Parsed",
    score: 79,
  },
  {
    id: "c3",
    name: "Ines Varga",
    initials: "IV",
    headline: "Data Engineer · 7 yrs",
    stage: "Applied",
    parse: "Needs review",
    score: 71,
  },
  {
    id: "c4",
    name: "Kenji Arnaud",
    initials: "KA",
    headline: "Full-stack Developer · 4 yrs",
    stage: "Applied",
    parse: "Parsed",
    score: 66,
  },
  {
    id: "c5",
    name: "Lena Moreau",
    initials: "LM",
    headline: "CV uploaded 2 min ago",
    stage: "Applied",
    parse: "Processing",
    score: null,
  },
];

export const DEMO_SCORE: ScoreResponse = {
  id: "00000000-0000-4000-8000-00000000d001",
  application_id: "00000000-0000-4000-8000-00000000a001",
  status: "scored",
  score: 84.35,
  band: "strong",
  model_version: "hybrid-1.2.0",
  computed_at: "2026-10-02T09:30:00Z",
  explanation: {
    explanation_version: "1.0",
    model_version: "hybrid-1.2.0",
    total: 84.35,
    band: "strong",
    summary:
      "Strong match. Has 5 of 6 required skills. Has 6 years of experience; the job asks for at least 4 years.",
    components: [
      {
        name: "skill_overlap",
        label: "Skills",
        score: 86,
        weight: 0.45,
        contribution: 38.7,
        statement: "Has 5 of 6 required skills. AWS was not found in the CV.",
      },
      {
        name: "embedding_similarity",
        label: "Similarity of meaning",
        score: 81,
        weight: 0.45,
        contribution: 36.45,
        statement: "The CV and the job description are close in meaning: 81/100.",
      },
      {
        name: "experience_fit",
        label: "Experience",
        score: 92,
        weight: 0.1,
        contribution: 9.2,
        statement: "Has 6 years of experience; the job asks for at least 4 years.",
      },
      {
        name: "title_similarity",
        label: "Job title",
        score: null,
        weight: 0,
        contribution: 0,
        statement:
          "No recent title is close enough to compare, so job title is not scored and its weight is shared across the other parts.",
      },
    ],
    matched_skills: [
      { skill: "Python", requirement: "required", cv_phrase: "Python" },
      { skill: "PostgreSQL", requirement: "required", cv_phrase: "PostgreSQL schemas" },
      { skill: "FastAPI", requirement: "required", cv_phrase: "FastAPI services" },
      { skill: "Docker", requirement: "required", cv_phrase: "Docker Compose" },
      { skill: "Redis", requirement: "required", cv_phrase: "Redis-backed queue" },
    ],
    missing_skills: { required: ["AWS"], preferred: [] },
    experience: {
      status: "meets",
      candidate_years: 6,
      required_years: 4,
      statement: "Has 6 years of experience; the job asks for at least 4 years.",
    },
    advisory_note:
      "This score is advisory: it ranks candidates for this job and is not a chance of passing screening. It can be wrong and does not reject anyone. Read the CV before you decide.",
  },
};

/** A short, invented CV, rendered as a paper page in the candidate review preview. */
export const DEMO_CV = {
  name: "Mara Lindqvist",
  headline: "Backend Engineer",
  contact: "mara.lindqvist@example.com · Gothenburg, Sweden",
  summary:
    "Backend engineer focused on reliable data services. Designs APIs, owns PostgreSQL schemas and keeps queues and caches predictable under load.",
  experience: [
    {
      role: "Backend Engineer",
      org: "Northwind Logistics",
      period: "2022 — Present",
      points: [
        "Built FastAPI services for shipment tracking used by 40 internal teams.",
        "Moved a reporting job from cron to a Redis-backed queue.",
      ],
    },
    {
      role: "Software Engineer",
      org: "Kestrel Analytics",
      period: "2019 — 2022",
      points: [
        "Maintained PostgreSQL schemas and migrations for the core product.",
        "Containerised local development with Docker Compose.",
      ],
    },
  ],
  education: "MSc Computer Science · Westfjord University",
  skills: ["Python", "FastAPI", "PostgreSQL", "Redis", "Docker", "Kafka", "Terraform"],
};
