# Project report and presentation outline

An outline for the final written report (about 20 to 25 pages) and a 15-minute presentation. Each section names the source to draw from, so the report is assembled from what already exists. Fill in the team names, dates and the course's required headings where marked.

**The one-sentence story:** we built an applicant tracking system that ranks a job's applicants and explains every score, that never lets a score decide, and that we tested for bias before shipping it.

## Report

### 1. Summary (half a page)
Problem, what we built, the three results that matter (see [Key numbers](#key-numbers-to-quote)), and the main caveat: synthetic data only.

### 2. Problem and goals (1 to 2 pages)
- The recruiter's problem: 100+ applications per job, opaque tools, fear of discriminating by accident.
- Personas Maya, Daniel and Priya, and the goals and non-goals. Sources: [scope.md](scope.md), [privacy checklist](privacy-ethics-checklist.md).
- The core principle: the system ranks and explains, people decide.

### 3. Design decisions (2 pages)
One paragraph each, with the cost we accepted: recruiter-side ATS, no LLM, hybrid scoring, redaction. Source: [decisions.md](decisions.md).

### 4. System architecture (2 to 3 pages)
- Diagram from the [README](../README.md#how-it-works): web, API, worker queue, Postgres with pgvector, private CV storage, shared `ats_scoring` package.
- Pipeline: upload, extract (PyMuPDF, OCR), parse (spaCy, skill normalizer), redact, embed, score.
- Multi-tenancy, roles and permissions, audit log. Sources: [erd.md](erd.md), [api_spec.md](api_spec.md), [scope.md §4](scope.md#4-roles-and-permissions).
- Deployment: Compose on one VM with Caddy, auto-deploy from `main`, and why not a free platform. Source: [demo-deploy.md](demo-deploy.md).

### 5. The scoring model (3 to 4 pages)
- The five components, weights and the rule for missing ones. Source: [hybrid-scorer.md](ml/hybrid-scorer.md).
- How the explanation and bands are produced. Source: [score-explanation.md](ml/score-explanation.md).
- Synthetic data generator and why we needed it. Source: [ml/synthetic/README.md](../ml/synthetic/README.md).
- Embedding model choice. Source: [embedding spike](ml/embedding-model-and-skill-matching.md).

### 6. Evaluation (3 pages)
- Method: 60 hand-rated pairs, Spearman and NDCG@10, baseline against hybrid, ablation, weight search. Source: [evaluation.md](ml/evaluation.md), [experiments.md](ml/experiments.md).
- The learned-ranker experiment and why it was not shipped.
- **Be honest about the limits:** one rater who also built the scorer, 60 pairs, the same pairs used to tune, so the numbers are optimistic. Source: [model card](ml/model-card.md#known-limits).

### 7. Fairness, privacy and ethics (3 pages)
- Redaction: what is removed and what stays. Source: [redaction.md](ml/redaction.md).
- Fairness check: design, result with and without redaction, what it cannot show. Source: [fairness-check.md](ml/fairness-check.md).
- Human oversight by design, retention, export and deletion. Sources: [model card](ml/model-card.md#human-oversight-design), [risk assessment](risk-assessment.md), [deletion decision](candidate_deletion_decision.md).
- Regulatory context, stated carefully: engineering guidance, not legal advice.

### 8. Engineering quality (1 to 2 pages)
CI (API, web, e2e, ML, security scans), tests, typed API contract with mocks, performance at 10,000 candidates, security review. Sources: [security-review.md](security-review.md), [security-scans.md](security-scans.md), [performance.md](performance.md).

### 9. Demonstration (1 page)
The three-persona walkthrough, with 4 or 5 screenshots: ranked list, "Why this score", CV review, shortlist compare, audit log. Source: [demo-script.md](demo-script.md).

### 10. Limitations and future work (1 to 2 pages)
Sources: [known-limitations.md](known-limitations.md), [roadmap.md](roadmap.md).

### 11. Team process and reflection (1 to 2 pages) — *to fill in*
Team and roles, tickets and sprints, what went well, what we would change. Starting material: [ml-devops-contributions.md](ml-devops-contributions.md), and your own and your teammates' notes. Add backend and frontend summaries in the same style.

### Appendices
A. Setup guide ([README](../README.md#quick-start)). B. Model card. C. API reference. D. Risk assessment table. E. User stories and acceptance criteria.

## Presentation (15 minutes, 11 slides)

| # | Slide | Time | Say / show |
|---|---|---|---|
| 1 | Title | 0:20 | Name, team, one-sentence story |
| 2 | The problem | 1:00 | 100 CVs per job; opaque ranking; discrimination risk |
| 3 | Our principle | 0:45 | "Ranks and explains. People decide." What it never does |
| 4 | Four decisions | 1:30 | ATS side, no LLM, hybrid, redaction: one line each, with the cost |
| 5 | Architecture | 1:30 | The diagram, following one CV through it |
| 6 | The score | 1:30 | Five components with weights, one real explanation |
| 7 | Does it work? | 1:30 | Hybrid beats baseline; learned ranker did not; the honest caveat |
| 8 | Fairness | 1:30 | Bar chart: impact ratio with and without redaction (1.00 against 0.745) |
| 9 | **Live demo** | 3:00 | Maya, Daniel, Priya, shortened from [demo-script.md](demo-script.md). Fallback recording ready |
| 10 | Limits and next steps | 1:00 | Synthetic data only; the blockers before real use; the roadmap |
| 11 | Questions | | Backup slides below |

**Backup slides:** weight search and ablation table, multi-tenancy design, deletion flow, VM memory measurements, security scans, risk table.

**Likely questions, and where the answers are**
- *Why no LLM?* [D2](decisions.md#d2-no-llm).
- *Is it unbiased?* No. Redaction reduces proxy bias; the check is synthetic and narrow ([D4](decisions.md#d4-redact-before-scoring-store-the-full-cv)).
- *How do you know the scores are good?* [Evaluation](ml/evaluation.md) and its limits above.
- *Could you use it on real candidates tomorrow?* No: [five blockers](known-limitations.md#not-ready-for-real-candidates).
- *Why not a job-seeker tool?* [D1](decisions.md#d1-a-recruiter-side-ats-not-a-tool-for-job-seekers).

## Key numbers to quote

Each is from a checked-in result. Re-read the source before quoting, because they change with the model version (`hybrid-1.2.0`).

| Number | Meaning | Source |
|---|---|---|
| 0.809 against 0.740 | Per-job Spearman, hybrid against baseline, first 30 pairs (interval 0.000 to +0.233) | [hybrid-scorer.md](ml/hybrid-scorer.md) |
| 0.868 / 0.988 | Per-job Spearman and NDCG@10 on all 60 pairs (optimistic: used for tuning) | [model card](ml/model-card.md#metrics) |
| 1.000 against 0.745 | Lowest impact ratio with and without redaction (women 40 and over); the yardstick is 0.8 | [model card](ml/model-card.md#fairness-results) |
| about 0.8 s | Ranking 1,000 candidates, on a laptop CPU | [hybrid-scorer.md](ml/hybrid-scorer.md) |
| about 2 minutes | Parsing and scoring 300 CVs in the demo | [demo-script.md](demo-script.md#on-your-laptop) |
| 300 candidates, 5 jobs, 3 personas | The demo organization | [demo-script.md](demo-script.md) |
