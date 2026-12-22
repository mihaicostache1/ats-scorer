# Database Entity-Relationship Diagram (ERD) & Schema Documentation

## Executive Overview
The ATS uses PostgreSQL 17 with `pgvector`. This ERD describes the schema at Alembic head
`022_cv_lookup_indexes`. The deployed schema comes from `api/alembic/versions/`.
[Migration runbook](migration-runbook.md)

### Core Architecture Design Principles
1. The API scopes queries to the authenticated workspace. Most tables carry `org_id`
   directly. `job_rescores` derives tenancy through `jobs`, and `application_scores` and
   `decision_events` enforce it through composite foreign keys to `applications`.
2. `application_scores` stores versioned ranking outcomes. `scorer_models` selects the
   active model per workspace. `scores` preserves legacy score records for exports.
3. Candidate erasure cascades to CV document rows, applications, scores, decisions, and
   retention extensions. A durable `candidate_deletions` receipt tracks physical CV cleanup.
   Consent rows keep their email hash and detach from the candidate. Audit events retain
   historical identifiers independently of the records they describe.

---

## Entity relationships

Core hiring records and staff references. Each edge represents a foreign key. Nullable
actor references allow the referenced user to be deleted while the related row survives.

```mermaid
erDiagram
    ORGANIZATIONS ||--o{ USERS : "has members"
    ORGANIZATIONS ||--o{ USER_INVITATIONS : "issues"
    ORGANIZATIONS ||--o{ JOBS : "owns"
    ORGANIZATIONS ||--o{ PIPELINE_STAGES : "configures"
    ORGANIZATIONS ||--o{ CANDIDATES : "manages"
    ORGANIZATIONS ||--o{ APPLICATIONS : "tracks"
    ORGANIZATIONS ||--o{ APPLICATION_STAGE_HISTORY : "tracks"
    ORGANIZATIONS ||--o{ CV_DOCUMENTS : "owns"
    ORGANIZATIONS ||--o{ CONSENT_RECORDS : "records"
    USERS o|--o{ USER_INVITATIONS : "creates"
    USERS o|--o{ USER_INVITATIONS : "accepts"
    USERS o|--o{ JOBS : "creates"
    USERS o|--o{ CANDIDATES : "reviews profile"
    USERS o|--o{ CV_DOCUMENTS : "uploads"
    USERS o|--o{ APPLICATIONS : "records human-only assessment"
    USERS o|--o{ APPLICATION_STAGE_HISTORY : "moves"
    JOBS o|--o{ PIPELINE_STAGES : "overrides workspace defaults"
    JOBS ||--o{ APPLICATIONS : "receives"
    CANDIDATES ||--o{ APPLICATIONS : "submits"
    CANDIDATES o|--o{ CONSENT_RECORDS : "provides consent"
    CANDIDATES ||--o{ CV_DOCUMENTS : "has CVs"
    PIPELINE_STAGES ||--o{ APPLICATIONS : "current stage"
    APPLICATIONS ||--o{ APPLICATION_STAGE_HISTORY : "moved through"
    PIPELINE_STAGES o|--o{ APPLICATION_STAGE_HISTORY : "previous stage"
    PIPELINE_STAGES ||--o{ APPLICATION_STAGE_HISTORY : "entered stage"
```

Scoring, retention, and audit records. A dotted relationship represents a historical
identifier without a foreign key.

```mermaid
erDiagram
    ORGANIZATIONS ||--o{ SCORER_MODELS : "registers"
    ORGANIZATIONS ||--o{ FAIRNESS_REPORTS : "imports"
    ORGANIZATIONS ||--o{ SCORES : "owns legacy scores"
    ORGANIZATIONS ||--o{ CANDIDATE_DELETIONS : "owns receipts"
    ORGANIZATIONS ||--o{ CANDIDATE_RETENTION_EXTENSIONS : "extends retention"
    ORGANIZATIONS ||--o{ RETENTION_PURGE_REPORTS : "records purge runs"
    JOBS ||--o| JOB_RESCORES : "queues work"
    JOBS ||--o{ SCORES : "scored against"
    CANDIDATES ||--o{ SCORES : "rated by"
    CANDIDATES ||--o{ CANDIDATE_RETENTION_EXTENSIONS : "receives extensions"
    USERS o|--o{ CANDIDATE_RETENTION_EXTENSIONS : "extends"
    APPLICATIONS ||--o{ SCORES : "has legacy scores"
    APPLICATIONS ||--o{ APPLICATION_SCORES : "has versioned outcomes"
    APPLICATIONS ||--o{ DECISION_EVENTS : "records decisions"
    USERS o|--o{ DECISION_EVENTS : "acts"
    CANDIDATES o|..o| CANDIDATE_DELETIONS : "former candidate ID"
    ORGANIZATIONS o|..o{ AUDIT_EVENTS : "historical workspace ID"
    USERS o|..o{ AUDIT_EVENTS : "historical actor ID"
```

---

## Detailed Data Dictionary

### 1. `organizations` (Tenants)
Represents customer organizations / workspace tenants.

| Column | Type | Constraints | Description |
|---|---|---|---|
| `id` | UUID | PRIMARY KEY, `gen_random_uuid()` | Unique tenant identifier |
| `name` | VARCHAR(255) | NOT NULL | Organization workspace name |
| `slug` | VARCHAR(100) | NOT NULL, UNIQUE | Unique URL slug for workspace routing |
| `retention_months` | INT | NOT NULL, DEFAULT `6` | Candidate retention in calendar months |
| `auto_purge_enabled` | BOOLEAN | NOT NULL, DEFAULT `FALSE` | Enables scheduled deletion. The default produces dry-run reports. |
| `cv_storage_quota_bytes` | BIGINT | NULLABLE | Per-workspace quota override. NULL uses the deployment default. |
| `created_at` | TIMESTAMPTZ | NOT NULL, DEFAULT `NOW()` | Timestamp of creation |
| `updated_at` | TIMESTAMPTZ | NOT NULL, DEFAULT `NOW()` | Timestamp of last update |

### 2. `users` (Users & Roles)
System users assigned to organizations with role-based permissions (`admin`, `recruiter`, `viewer`).

| Column | Type | Constraints | Description |
|---|---|---|---|
| `id` | UUID | PRIMARY KEY, `gen_random_uuid()` | Unique user identifier |
| `org_id` | UUID | NOT NULL, FK -> `organizations(id)` CASCADE | Tenant workspace owner |
| `email` | VARCHAR(255) | NOT NULL | User login email |
| `hashed_password` | VARCHAR(255) | NOT NULL | Argon2 password hash |
| `full_name` | VARCHAR(255) | NOT NULL | User's full display name |
| `role` | VARCHAR(50) | NOT NULL, CHECK IN (`admin`, `recruiter`, `viewer`) | Role-based permission level |
| `is_active` | BOOLEAN | NOT NULL, DEFAULT `TRUE` | User account status |
| `created_at` | TIMESTAMPTZ | NOT NULL, DEFAULT `NOW()` | Timestamp of registration |
| `updated_at` | TIMESTAMPTZ | NOT NULL, DEFAULT `NOW()` | Timestamp of last update |

`uq_users_email_lower` enforces global case-insensitive login identity. The original
`(org_id, email)` constraint also remains in the migrated schema.

### 3. `jobs`
Job postings created by recruiters within an organization workspace.

| Column | Type | Constraints | Description |
|---|---|---|---|
| `id` | UUID | PRIMARY KEY, `gen_random_uuid()` | Unique job identifier |
| `org_id` | UUID | NOT NULL, FK -> `organizations(id)` CASCADE | Tenant workspace owner |
| `title` | VARCHAR(255) | NOT NULL | Job position title |
| `department` | VARCHAR(100) | NULLABLE | Department name |
| `location` | VARCHAR(100) | NULLABLE | Workplace location / remote status |
| `employment_type` | VARCHAR(50) | DEFAULT `'full_time'` | Type (full_time, part_time, contract) |
| `status` | VARCHAR(50) | NOT NULL, DEFAULT `'draft'`, CHECK IN (`draft`, `open`, `paused`, `closed`, `archived`) | Posting status lifecycle |
| `description` | TEXT | NOT NULL | Complete job posting text & requirements |
| `required_skills` | JSONB | NOT NULL, DEFAULT `'[]'` | Array of required ESCO skills |
| `preferred_skills` | JSONB | NOT NULL, DEFAULT `'[]'` | Array of nice-to-have ESCO skills |
| `min_experience_years` | INT | NOT NULL, DEFAULT `0` | Minimum work experience required |
| `embedding` | `vector(384)` | NULLABLE | 384-dimensional sentence transformer embedding |
| `embedding_model_version` | VARCHAR(255) | NULLABLE | Model revision that produced the vector |
| `created_by` | UUID | FK -> `users(id)` SET NULL | Recruiter user who posted job |
| `created_at` | TIMESTAMPTZ | NOT NULL, DEFAULT `NOW()` | Creation timestamp |
| `updated_at` | TIMESTAMPTZ | NOT NULL, DEFAULT `NOW()` | Last update timestamp |

### 4. `pipeline_stages`
Customizable hiring pipeline stages (e.g. Applied -> Screening -> Interview -> Offer -> Hired/Rejected).

| Column | Type | Constraints | Description |
|---|---|---|---|
| `id` | UUID | PRIMARY KEY, `gen_random_uuid()` | Stage identifier |
| `org_id` | UUID | NOT NULL, FK -> `organizations(id)` CASCADE | Tenant workspace owner |
| `job_id` | UUID | NULLABLE, FK -> `jobs(id)` CASCADE | Job specific stage (NULL = org default) |
| `name` | VARCHAR(100) | NOT NULL | Human-readable stage name |
| `stage_order` | INT | NOT NULL | Sequence index for drag-and-drop pipeline |
| `stage_type` | VARCHAR(50) | NOT NULL, DEFAULT `'custom'`, CHECK IN (`applied`, `screening`, `interview`, `offer`, `hired`, `rejected`, `custom`) | Standard pipeline semantic type |
| `created_at` | TIMESTAMPTZ | NOT NULL, DEFAULT `NOW()` | Creation timestamp |
| `updated_at` | TIMESTAMPTZ | NOT NULL, DEFAULT `NOW()` | Last update timestamp |

*Unique Constraint*: `(org_id, job_id, stage_order)`, plus a partial unique index on `(org_id, stage_order) WHERE job_id IS NULL` for the org-default stages.

Every organization is seeded with six default stages (`job_id` NULL): Applied, Shortlisted, Interview, Offer, Hired, Rejected. A job uses them unless it has stages of its own.

### 5. `candidates`
Candidate records storing parsed CV text, structured extraction, vector embeddings, and demographic redaction flags.

| Column | Type | Constraints | Description |
|---|---|---|---|
| `id` | UUID | PRIMARY KEY, `gen_random_uuid()` | Candidate identifier |
| `org_id` | UUID | NOT NULL, FK -> `organizations(id)` CASCADE | Tenant workspace owner |
| `full_name` | VARCHAR(255) | NOT NULL | Candidate full name |
| `email` | VARCHAR(255) | NOT NULL | Primary contact email |
| `phone` | VARCHAR(50) | NULLABLE | Contact telephone |
| `location` | VARCHAR(255) | NULLABLE | Candidate address/city |
| `cv_file_path` | TEXT | NULLABLE | Path to original PDF file on storage |
| `raw_text` | TEXT | NULLABLE | Parsed resume text (via PyMuPDF / Tesseract) |
| `parsed_data` | JSONB | NOT NULL, DEFAULT `'{}'` | Extracted skills, work history, education, OCR flags |
| `parsed_data_original` | JSONB | NOT NULL, DEFAULT `'{}'` | Original parser output, kept separately from recruiter corrections |
| `parsed_profile_reviewed_by` | UUID | FK → users.id, NULLABLE, ON DELETE SET NULL | User who last saved the recruiter version |
| `parsed_profile_reviewed_at` | TIMESTAMPTZ | NULLABLE | Timestamp of the latest saved review; reset when a newer CV is parsed |
| `embedding` | `vector(384)` | NULLABLE | Resume semantic embedding vector |
| `embedding_model_version` | VARCHAR(255) | NULLABLE | Model revision that produced the current vector |
| `embedding_ready` | BOOLEAN | NOT NULL | Whether the parsed profile is ready for embedding |
| `embedding_name_aliases` | JSONB | NOT NULL | Prior names used for redaction before embedding |
| `protected_attributes` | JSONB | NOT NULL, DEFAULT `'{}'` | Redacted demographic attributes for fairness audit |
| `is_anonymized` | BOOLEAN | NOT NULL, DEFAULT `FALSE` | Flag indicating if PII has been redacted |
| `consent_given_at` | TIMESTAMPTZ | NULLABLE | When the candidate consented to data processing (NULL = not recorded) |
| `created_at` | TIMESTAMPTZ | NOT NULL, DEFAULT `NOW()` | Resume upload timestamp |
| `updated_at` | TIMESTAMPTZ | NOT NULL, DEFAULT `NOW()` | Last modification timestamp |

Candidate emails can repeat within a workspace. The API surfaces possible duplicates for review.

### 5b. `cv_documents`
Uploaded CV files and their processing status. The file lives in private storage under
`storage_key`. The database erases the row with the candidate and the worker purges the
file using the deletion receipt.

| Column | Type | Constraints | Description |
|---|---|---|---|
| `id` | UUID | PRIMARY KEY, `gen_random_uuid()` | CV document identifier |
| `org_id` | UUID | NOT NULL, FK -> `organizations(id)` CASCADE | Tenant workspace owner |
| `candidate_id` | UUID | NOT NULL, FK -> `candidates(id)` CASCADE | Candidate the CV belongs to |
| `storage_key` | TEXT | NOT NULL, UNIQUE | Random key of the file in storage; never returned by the API |
| `original_filename` | VARCHAR(255) | NOT NULL | Sanitised name of the uploaded file, for display only |
| `content_type` | VARCHAR(100) | NOT NULL | Always `application/pdf` |
| `size_bytes` | INT | NOT NULL | File size (at most 10 MB) |
| `sha256` | VARCHAR(64) | NOT NULL | SHA-256 of the file content |
| `status` | VARCHAR(20) | NOT NULL, DEFAULT `'queued'`, CHECK IN (`queued`, `extracting`, `extracted`, `parsed`, `needs_review`, `failed`) | Processing status |
| `extracted_text` | TEXT | NULLABLE | Text extracted by the worker, in reading order; never returned by the status endpoints |
| `page_count` | INT | NULLABLE | Pages in the PDF, set on extraction |
| `ocr_used` | BOOLEAN | NOT NULL, DEFAULT `FALSE` | Whether any page was read with OCR |
| `error_code` | VARCHAR(50) | NULLABLE | Why the document failed, or why its last attempt was retried |
| `error_message` | TEXT | NULLABLE | The same reason in words |
| `attempts` | INT | NOT NULL, DEFAULT `0` | Extraction attempts made |
| `processed_at` | TIMESTAMPTZ | NULLABLE | When extraction finished |
| `uploaded_by` | UUID | NULLABLE, FK -> `users(id)` SET NULL | User who uploaded the file |
| `created_at` | TIMESTAMPTZ | NOT NULL, DEFAULT `NOW()` | Upload timestamp |
| `updated_at` | TIMESTAMPTZ | NOT NULL, DEFAULT `NOW()` | Last status change |

### 6. `applications`
Join entity linking candidates to jobs and tracking their current pipeline stage.

| Column | Type | Constraints | Description |
|---|---|---|---|
| `id` | UUID | PRIMARY KEY, `gen_random_uuid()` | Application identifier |
| `org_id` | UUID | NOT NULL, FK -> `organizations(id)` CASCADE | Tenant workspace owner |
| `job_id` | UUID | NOT NULL, FK -> `jobs(id)` CASCADE | Associated job posting |
| `candidate_id` | UUID | NOT NULL, FK -> `candidates(id)` CASCADE | Candidate applicant |
| `stage_id` | UUID | NOT NULL, FK -> `pipeline_stages(id)` RESTRICT | Current hiring pipeline stage |
| `status` | VARCHAR(50) | NOT NULL, DEFAULT `'active'`, CHECK IN (`active`, `hired`, `rejected`, `withdrawn`) | Overall application state |
| `rejection_reason` | TEXT | NULLABLE | Catalog reason code for new rejections |
| `closed_at` | TIMESTAMPTZ | NULLABLE | Closure timestamp used for retention |
| `human_only_assessment` | BOOLEAN | NOT NULL, DEFAULT `FALSE` | Staff-recorded assessment request |
| `human_only_recorded_by` | UUID | NULLABLE, FK -> `users(id)` SET NULL | Staff user who recorded the request |
| `human_only_recorded_at` | TIMESTAMPTZ | NULLABLE | Time the assessment request was recorded |
| `applied_at` | TIMESTAMPTZ | NOT NULL, DEFAULT `NOW()` | Application submission timestamp |
| `updated_at` | TIMESTAMPTZ | NOT NULL, DEFAULT `NOW()` | Last stage update timestamp |

Unique on `(org_id, job_id, candidate_id)`. The unique pair `(org_id, id)` is the
foreign key target for scoring outcomes and decision events.

### 6b. `application_stage_history`
One row per stage an application entered, including its initial placement. Removed with the application (and so with the candidate on hard delete).

| Column | Type | Constraints | Description |
|---|---|---|---|
| `id` | UUID | PRIMARY KEY, `gen_random_uuid()` | History entry identifier |
| `org_id` | UUID | NOT NULL, FK -> `organizations(id)` CASCADE | Tenant workspace owner |
| `application_id` | UUID | NOT NULL, FK -> `applications(id)` CASCADE | Application that moved |
| `from_stage_id` | UUID | NULLABLE, FK -> `pipeline_stages(id)` RESTRICT | Previous stage (NULL = initial placement) |
| `to_stage_id` | UUID | NOT NULL, FK -> `pipeline_stages(id)` RESTRICT | Stage entered |
| `reason` | TEXT | NULLABLE | Optional reason given for the move |
| `note` | TEXT | NULLABLE | Staff note kept in candidate-linked history |
| `overall_score` | NUMERIC(5,2) | NULLABLE | The application's latest score when the move was made |
| `model_version` | VARCHAR(50) | NULLABLE | Model that produced `overall_score` |
| `moved_by` | UUID | NULLABLE, FK -> `users(id)` SET NULL | User who made the move |
| `moved_at` | TIMESTAMPTZ | NOT NULL, DEFAULT `NOW()` | Time of the move |

### 7. `scores`
Legacy score records included in candidate exports. Current rankings read `application_scores`.

| Column | Type | Constraints | Description |
|---|---|---|---|
| `id` | UUID | PRIMARY KEY, `gen_random_uuid()` | Score record identifier |
| `org_id` | UUID | NOT NULL, FK -> `organizations(id)` CASCADE | Tenant workspace owner |
| `application_id` | UUID | NOT NULL, FK -> `applications(id)` CASCADE | Target application |
| `job_id` | UUID | NOT NULL, FK -> `jobs(id)` CASCADE | Reference job posting |
| `candidate_id` | UUID | NOT NULL, FK -> `candidates(id)` CASCADE | Scored candidate |
| `overall_score` | NUMERIC(5,2) | NOT NULL, CHECK (0 to 100) | Final weighted composite fit score |
| `skill_overlap_score` | NUMERIC(5,2) | NULLABLE, CHECK (0 to 100) | ESCO skill taxonomy match score (NULL = not computed by this model) |
| `semantic_score` | NUMERIC(5,2) | NOT NULL, CHECK (0 to 100) | Vector cosine similarity score |
| `experience_score` | NUMERIC(5,2) | NULLABLE, CHECK (0 to 100) | Experience depth & title match score (NULL = not computed by this model) |
| `title_fit_score` | NUMERIC(5,2) | NULLABLE, CHECK (0 to 100) | Job title hierarchy match score (NULL = not computed by this model) |
| `model_version` | VARCHAR(50) | NOT NULL | Algorithm identifier e.g., `v1.0.0-baseline-cpu` |
| `component_breakdown` | JSONB | NOT NULL, DEFAULT `'{}'` | JSON store for matched/missing skills, weightings, & explanations |
| `calculated_at` | TIMESTAMPTZ | NOT NULL, DEFAULT `NOW()` | Scoring calculation timestamp |

*Unique Constraint*: `(application_id, model_version)`

#### `component_breakdown` JSON Structure Example
```json
{
  "matched_skills": ["Python", "FastAPI", "PostgreSQL", "PyTorch"],
  "missing_skills": ["Redis", "Docker"],
  "skill_match_percentage": 66.7,
  "experience_years_found": 4.5,
  "experience_years_required": 3.0,
  "weights": {
    "skill_overlap": 0.40,
    "semantic": 0.30,
    "experience": 0.20,
    "title_fit": 0.10
  },
  "score_explanations": [
    "Candidate possesses 4 out of 6 required ESCO skills.",
    "Resume embedding vector similarity with job description: 0.82.",
    "Candidate has 4.5 years relevant experience (exceeds requirement of 3 years)."
  ]
}
```

### 8. `audit_events`
Append-only log of recruiter and admin actions. The `ats_app` database role can read and insert rows. Historical actor and tenant UUIDs survive deletion of the related records.

| Column | Type | Constraints | Description |
|---|---|---|---|
| `id` | UUID | PRIMARY KEY, `gen_random_uuid()` | Audit event identifier |
| `org_id` | UUID | NOT NULL | Historical tenant UUID |
| `user_id` | UUID | NULLABLE | Historical actor UUID, or null for a system action |
| `action` | VARCHAR(100) | NOT NULL | Event name such as `delete_candidate` or `download_cv` |
| `target_entity` | VARCHAR(50) | NOT NULL | Entity type such as `candidate`, `application`, or `cv_document` |
| `target_id` | UUID | NULLABLE | ID of impacted record |
| `details` | JSONB | NOT NULL, DEFAULT `'{}'` | Operational event metadata |
| `ip_address` | VARCHAR(45) | NULLABLE | Client IPv4/IPv6 address |
| `user_agent` | TEXT | NULLABLE | Browser/Client user agent string |
| `created_at` | TIMESTAMPTZ | NOT NULL, DEFAULT `NOW()` | Event timestamp |

### 9. `consent_records`
GDPR / Privacy compliance consent tracking for candidate data processing and AI scoring.

| Column | Type | Constraints | Description |
|---|---|---|---|
| `id` | UUID | PRIMARY KEY, `gen_random_uuid()` | Consent record identifier |
| `org_id` | UUID | NOT NULL, FK -> `organizations(id)` CASCADE | Tenant workspace owner |
| `candidate_id` | UUID | NULLABLE, FK -> `candidates(id)` SET NULL | Candidate record (SET NULL on hard delete) |
| `candidate_email_hash` | VARCHAR(64) | NOT NULL | Cryptographic SHA-256 hash of email |
| `consent_type` | VARCHAR(50) | NOT NULL, DEFAULT `'data_processing'` | Scope (`data_processing`, `ai_scoring`) |
| `status` | VARCHAR(20) | NOT NULL, CHECK IN (`granted`, `revoked`, `expired`) | State of consent |
| `granted_at` | TIMESTAMPTZ | NOT NULL, DEFAULT `NOW()` | Consent timestamp |
| `revoked_at` | TIMESTAMPTZ | NULLABLE | Revocation timestamp |
| `ip_address` | VARCHAR(45) | NULLABLE | Client IP at opt-in |
| `user_agent` | TEXT | NULLABLE | Client user agent at opt-in |
| `notes` | TEXT | NULLABLE | Additional privacy notes |
| `created_at` | TIMESTAMPTZ | NOT NULL, DEFAULT `NOW()` | Creation timestamp |

---

## Additional tables

| Table | Keys and constraints | Lifecycle and contents |
| --- | --- | --- |
| `user_invitations` | `id` PK, `org_id` FK, unique `token_hash` | Hashed single-use invitation token, email, role, expiration, use, revocation, and optional creating and accepting users. |
| `application_scores` | `id` PK, `(org_id, application_id)` FK, one `is_current` outcome per application | `scored` or `needs_review` outcome, input hash, model version, timestamp, and optional numeric score, band, and explanation. Cascades on application deletion. |
| `decision_events` | `id` PK, `(org_id, application_id)` FK, nullable `actor_id` FK | Stage IDs, job ID, reason code, and score, rank, and model snapshot at a move. IDs for job and stages are stored as historical values. Cascades on application deletion. |
| `job_rescores` | `job_id` PK and FK | One durable coalesced request per job with a request ID, model version, due time, embedding wait deadline, lease and attempt count. Cascades on job deletion. |
| `scorer_models` | `(org_id, version)` PK, one active model per organization | Model type, config hash, config JSONB, and active selection. Score rows retain the version string for lineage. |
| `candidate_deletions` | `id` PK, `org_id` FK, unique `(org_id, candidate_id)` | A receipt outlives the candidate. Stores remaining storage keys, status, attempts, and next retry time. File keys are cleared as cleanup succeeds. |
| `candidate_retention_extensions` | `id` PK, `org_id` and `candidate_id` FKs, nullable `created_by` FK | Retention deadline, basis, author, and timestamp. Cascades on candidate deletion. |
| `retention_purge_reports` | `id` PK, `org_id` FK, unique `(org_id, run_date)` | Scheduled cutoff, dry-run flag, and result entries in JSONB. |
| `fairness_reports` | `id` PK, `org_id` FK, unique `(org_id, source_sha256)` | Imported aggregate report in JSONB with model version, report date, import time, and source digest. |

## Indexing Strategy

### Multi-Tenant & Query Indexes
- `idx_users_org_role`: `users(org_id, role)` - Fast lookup of org recruiters/admins.
- `idx_jobs_org_status`: `jobs(org_id, status)` - Filtering active job listings per workspace.
- `idx_pipeline_stages_org_job`: `pipeline_stages(org_id, job_id, stage_order)` - Ordering pipeline board stages.
- `ix_candidates_org_email`: nonunique index on `candidates(org_id, email)`. Shared emails are allowed and produce a possible-duplicate warning.
- `idx_applications_org_job_stage`: `applications(org_id, job_id, stage_id)` - KanBan board stage column rendering.
- `uq_application_scores_current` enforces one current scoring outcome per application. `ix_application_scores_history` supports history reads.
- `ix_decision_events_org_occurred_at` supports date-ordered decision exports. `idx_audit_events_org_created` supports the newest-first audit feed.
- `ix_job_rescores_due` and `ix_candidate_deletions_due` support worker claims for due work.
- `ix_cv_documents_latest_by_candidate` supports the latest document lookup. `ix_candidates_org_legacy_cv_key` supports CV storage accounting for legacy keys.

### AI Search & Vector Indexing
- `idx_candidates_embedding_hnsw`: `candidates USING hnsw (embedding vector_cosine_ops)` - Hierarchical Navigable Small World index for fast approximate nearest-neighbor vector similarity ("find similar candidates").
- `idx_jobs_embedding_hnsw`: `jobs USING hnsw (embedding vector_cosine_ops)` - Vector search across job description embeddings.

### JSONB GIN Indexes
- `idx_jobs_required_skills_gin`: `jobs USING gin (required_skills)` - Fast query filtering by required skills.
- `idx_candidates_parsed_data_gin`: `candidates USING gin (parsed_data)` - Deep query matching inside candidate JSON parsed data.
- `idx_scores_component_breakdown_gin`: `scores USING gin (component_breakdown)` - Analytics and fairness audit query filtering.
