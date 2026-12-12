# Changelog

All notable changes to the project, newest first. The scorer has its own version history in the [model card](docs/ml/model-card.md#model-versions). Ticket IDs: `B-` backend, `F-` frontend, `L-` ML and DevOps.

## [1.0.0] - 2026-12-12

First release. **Synthetic data only: not for real candidates.** What blocks real use is in [known-limitations.md](docs/known-limitations.md) and the [privacy checklist](docs/privacy-ethics-checklist.md).

**Scorer frozen at `hybrid-1.2.0+w.c754da5b.e.4369349b.t.fef65952`.** Evaluation and fairness audit rerun on it with the same numbers (L-34, [experiments](docs/ml/experiments.md#l-34-final-re-run-on-the-frozen-model-v10)): per-job Spearman 0.868, NDCG@10 0.988 on 60 rated pairs, lowest impact ratio 1.00 with redaction. A test now fails if the model version changes.

### Added
- **Product.** Jobs, candidates and applications; CV upload with background text extraction (PyMuPDF, Tesseract OCR) and structured parsing (spaCy, skill normalizer); review and correction of parsed CVs; ranked lists with score explanations; stages with human decisions and rejection reasons; shortlist and side-by-side comparison for hiring managers; users, roles and invitations; audit log; fairness report.
- **Privacy.** Redaction before scoring and embedding, candidate export, permanent deletion with receipts, per-organization retention with a daily run, per-organization model registry and rescoring.
- **Scorer.** Hybrid scorer with five components, bands, explanations and versioned scores; embedding pipeline with `multilingual-e5-small`; evaluation harness with 60 rated pairs; fairness check with Fairlearn; learned-ranker experiment (not shipped).
- **Operations.** CI for API, web, end-to-end and ML; security scans (pip-audit, npm audit, Bandit, gitleaks, ZAP); demo deployment on one VM, auto-deployed from `main`; `make demo-data` and a 10-minute demo script.
- **Docs.** README with a clean-machine quick start, [decision log](docs/decisions.md), [known limitations](docs/known-limitations.md), [roadmap](docs/roadmap.md), [contributing guide](CONTRIBUTING.md), [model card](docs/ml/model-card.md), [risk assessment](docs/risk-assessment.md), [report outline](docs/report-outline.md).

### Changed
- Privacy checklist reviewed (L-34): every item is ticked, or carries a written reason, an owner and the risk it maps to.

### Known issues
- A copied refresh token can be replayed until it expires ([security review](docs/security-review.md)).
- Open before real use: human-only assessment is not honoured (T1), no notice version or lawful basis per candidate (T2), no audit on real data (B1), no backup runbook (O3), hosting security unverified (L5). See the [risk assessment](docs/risk-assessment.md#residual-risks-and-actions).

## Scorer versions

| Version | Date | Change |
|---|---|---|
| `hybrid-1.2.0` | 2026-11-26 | Batch scoring, explanation payload, bands, `model_version` with hashes. **Frozen as v1.0** |
| `hybrid-1.1.0` | 2026-11-16 | Redaction before scoring and embedding |
| `hybrid-1.0.0` | 2026-11-10 | Five components with fixed weights |
| `tfidf-skills-0.1.0` | 2026-10-13 | Baseline: skills and TF-IDF |
