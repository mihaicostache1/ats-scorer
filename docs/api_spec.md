# REST API Contract & Mock Payload Specifications

## Executive Overview & API Contract Policy
This document establishes the frozen REST API specification for the AI-assisted Applicant Tracking System (ATS). It defines the contract between the FastAPI backend and Next.js frontend (F-4), enabling parallel frontend development using realistic mock data.

### API Contract Freeze Policy
- **Draft Status**: Ready for review by frontend and lead.
- **Freeze Deadline**: End of Week 1.
- **Change Management**: Any breaking schema changes or additions requested after the Week 1 freeze MUST be submitted via a Pull Request explicitly tagging the `@frontend-lead` and `@lead-dev`.

---

## 1. Shared API Conventions

### 1.1 Identifier Format (IDs)
All resource identifiers across the API are **UUID v4** strings formatted according to RFC 4122.
- *Example*: `123e4567-e89b-12d3-a456-426614174000`

### 1.2 Authentication Header
All authenticated requests must supply a Bearer JWT in the HTTP Authorization header:
```http
Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...
```
The JWT payload includes:
- `sub`: User ID (`UUID`)
- `org_id`: Organization Tenant ID (`UUID`)
- `role`: Role string (`admin` | `recruiter` | `viewer`)

### 1.3 Standard Error Format (RFC 7807 Compliant Envelope)
All non-2xx API error responses return a uniform JSON error envelope:

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "The candidate email format is invalid.",
    "details": [
      {
        "field": "email",
        "issue": "Must be a valid email address."
      }
    ],
    "timestamp": "2026-10-01T09:17:21Z",
    "request_id": "req_8f92a1b4"
  }
}
```

#### Standard Error Codes
- `UNAUTHORIZED` (401): Missing or expired JWT token.
- `FORBIDDEN` (403): User role lacks required permission (e.g. `viewer` trying to delete candidate).
- `RESOURCE_NOT_FOUND` (404): Target entity does not exist in workspace.
- `VALIDATION_ERROR` (422): Input field failed format/type validation.
- `CONFLICT` (409): Duplicate user email or duplicate candidate application for job.
- `INTERNAL_SERVER_ERROR` (500): Unexpected system error.

### 1.4 Standard Pagination Envelope
All paginated list endpoints return an `items` list and a `pagination` metadata block:

```json
{
  "items": [],
  "pagination": {
    "page": 1,
    "per_page": 20,
    "total_items": 42,
    "total_pages": 3,
    "has_next": true,
    "has_prev": false
  }
}
```

---

## 2. API Endpoints & Realistic Mock Responses

### 2.1 Auth & User Management

Unsafe API methods require an exact trusted `Origin` header or a trusted `Referer` when `Origin` is absent. Browser clients send this automatically. Command-line clients should set `Origin` to the canonical API origin, with its scheme and any non-default port. An untrusted or missing origin returns `403`. The check also covers login, signup, invitation redemption, refresh, and logout.

Hosted deployments use Secure session cookies and explicit HTTPS CORS origins. See the [security review](security-review.md#deployment-notes) for deployment settings.

#### `POST /api/v1/auth/login`
Authenticates recruiter or admin credentials.

**Request Body**:
```json
{
  "email": "recruiter@acme.com",
  "password": "SecretPassword123!"
}
```

**Response (`200 OK`)**:
```json
{
  "access_token": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiI5YjFkZWI0ZC0zYjdkLTRiYWQtOWJkZC0yYjBkN2IzZGNiNmQiLCJvcmdfaWQiOiIxMjNlNDU2Ny1lODliLTEyZDMtYTQ1Ni00MjY2MTQxNzQwMDAiLCJyb2xlIjoicmVjcnVpdGVyIn0.signature",
  "token_type": "Bearer",
  "user": {
    "id": "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
    "org_id": "123e4567-e89b-12d3-a456-426614174000",
    "email": "recruiter@acme.com",
    "full_name": "Sarah Jenkins",
    "role": "recruiter"
  }
}
```

---

#### User administration (B-15)

All `/users` endpoints require an active **admin** and operate only within that admin's
organization. A user in another organization returns `404`. Roles are `admin`, `recruiter`
and `viewer`; unsupported roles and extra request fields return `422`.

| Endpoint | Request | Successful response |
| --- | --- | --- |
| `GET /api/v1/users` | Optional `role`, `is_active`, `search`, `page` (default 1), `per_page` (default 20, max 100) | `200`: `items` of public user profiles plus the standard `pagination` envelope |
| `POST /api/v1/users/invitations` | `{"email":"colleague@example.com","role":"recruiter"}`; role defaults to recruiter | `201`: `id`, `email`, `role`, `expires_at`, `invite_url` |
| `PATCH /api/v1/users/{id}/role` | `{"role":"viewer"}` | `200`: updated public user profile |
| `POST /api/v1/users/{id}/deactivate` | No body | `200`: public user profile with `is_active: false` |
| `POST /api/v1/auth/accept-invite` | `{"token":"<token>","full_name":"New Colleague","password":"SecretPass123!"}` | `201`: new public user profile; no existing session required |

The list includes inactive accounts unless filtered and never returns password hashes or
invitation secrets. User emails are globally unique across organizations, case-insensitively,
because login identifies an account by email alone. Inviting an existing user, including an
inactive user in another organization, returns `409`. Acceptance rechecks this rule and returns
`409` without consuming the invitation if the email was registered after the link was issued.
A unique index on `lower(email)` also enforces the rule during concurrent registration and
acceptance. The account is created only after the invitation is accepted. Registration and
invitation emails are stored lowercase; login accepts any email case, including for existing
mixed-case accounts.

Migration `009_global_user_email` refuses to upgrade if existing users share an email when
compared case-insensitively. Resolve those account identities explicitly before retrying;
the migration never merges or deletes users.

The response to invitation creation contains a shareable link such as
`http://localhost:3000/accept-invite#token=<secret>`. Set `INVITE_ACCEPT_URL` to the frontend
invitation form. The form must read the fragment and send the token in the acceptance **body**;
the secret is not part of a server query string or referrer. Both invitation creation and
acceptance return `Cache-Control: no-store`. No email is sent and the API does not render the
frontend form. After acceptance, use the existing login endpoint to sign in.

Tokens contain 256 random bits; only their SHA-256 digests are stored. They expire after
`USER_INVITE_EXPIRE_HOURS` (default **48**, allowed 1–720). Expired, unknown, superseded and
already-used tokens all return the same `400` error. Reissuing an invitation for the same
workspace/email invalidates every older unused link. Name/password validation failures do not
consume the token. The invited email, organization and role cannot be supplied or changed
during acceptance.

The last **active** admin cannot be demoted or deactivated (`409`); inactive admins and admins
in another organization do not count. Self-deactivation always returns `409`. An admin may
demote themself only when another active admin remains. Membership writes are serialized per
organization and permissions are rechecked after obtaining the lock. Existing access and
refresh tokens stop working after deactivation, and existing sessions use the new role
immediately after a role change.

Successful operations record `list_users`, `invite_user`, `accept_invitation`,
`change_user_role` or `deactivate_user` audit events with actor, target, timestamp and request
metadata. Mutations and their audit events commit together; tokens and passwords are never
included in audit details. Repeating an unchanged role or an already-applied deactivation is
harmless and adds no duplicate mutation event. Apply migration `008_user_invitations` first.

### 2.2 Jobs & Pipeline Stages

#### `POST /api/v1/jobs`
Creates a new job posting with ESCO required and preferred skills. The job starts as `draft`. Requires the `admin` or `recruiter` role; only `title` and `description` are required.

**Request Body**:
```json
{
  "title": "Senior Backend Engineer",
  "department": "Engineering",
  "location": "Remote (US/EU)",
  "employment_type": "full_time",
  "description": "We are looking for a Senior Backend Engineer proficient in Python, FastAPI, PostgreSQL, and microservices architecture.",
  "required_skills": ["Python", "FastAPI", "PostgreSQL", "Docker"],
  "preferred_skills": ["Redis", "PyTorch", "Fairlearn"],
  "min_experience_years": 4
}
```

**Response (`201 Created`)**:
```json
{
  "id": "a1b2c3d4-e5f6-7a8b-9c0d-1e2f3a4b5c6d",
  "org_id": "123e4567-e89b-12d3-a456-426614174000",
  "title": "Senior Backend Engineer",
  "department": "Engineering",
  "location": "Remote (US/EU)",
  "employment_type": "full_time",
  "status": "draft",
  "description": "We are looking for a Senior Backend Engineer...",
  "required_skills": ["Python", "FastAPI", "PostgreSQL", "Docker"],
  "preferred_skills": ["Redis", "PyTorch", "Fairlearn"],
  "min_experience_years": 4,
  "scoring_status": "idle",
  "scores_computed_at": null,
  "created_at": "2026-10-01T08:00:00Z",
  "updated_at": "2026-10-01T08:00:00Z"
}
```

#### `GET /api/v1/jobs`
Lists the organization's job postings in the standard pagination envelope. Any role can read.

| Query param | Values | Default |
| --- | --- | --- |
| `status` | `draft`, `open`, `paused`, `closed`, `archived` | all except `archived` |
| `search` | case-insensitive substring of title, department or location | none |
| `page` | integer, 1 or more | `1` |
| `per_page` | integer, 1 to 100 | `20` |
| `sort_by` | `created_at`, `updated_at`, `title`, `status` | `created_at` |
| `sort_order` | `asc`, `desc` | `desc` |

Archived jobs are only returned when `status=archived` is requested.

Job responses include `scoring_status` and `scores_computed_at`. Status is `idle` when no
application outcome or request exists, `rescoring` while a request is queued, running or
waiting to retry, `ready` when outcomes exist and no request remains, or `failed` when
retries are exhausted. The timestamp comes from the newest current application outcome and
is `null` before any outcome exists. Existing outcomes remain readable during rescoring.

#### `GET /api/v1/jobs/{id}`
Returns one job posting. Any role can read. A job in another organization returns `404`.

#### `PATCH /api/v1/jobs/{id}`
Partially updates a job posting; fields left out are unchanged. `department` and `location` can be cleared with `null`. Status is not editable here. Requires the `admin` or `recruiter` role.

Changes to title, description, required skills, preferred skills or minimum years of experience
schedule a background rescore. Saving a corrected parsed profile schedules the candidate's jobs.
Closely spaced edits to the same job share one request.

**Request Body**:
```json
{
  "title": "Staff Backend Engineer",
  "location": null
}
```

#### `PATCH /api/v1/jobs/{id}/status`
Moves a job posting to `draft`, `open` or `closed`. Requires the `admin` or `recruiter` role.

**Request Body**:
```json
{
  "status": "open"
}
```

#### `POST /api/v1/jobs/{id}/archive`
Sets the job's status to `archived`, which hides it from the default list. No request body; repeating the call is harmless. Requires the `admin` or `recruiter` role.

The update, status and archive endpoints all return the full job (`200 OK`), and every successful write is recorded as an audit event (`create_job`, `update_job`, `change_job_status`, `archive_job`).

#### `GET /api/v1/jobs/{id}/stages`
Returns the job's pipeline stages in order. Any role can read. Every organization is seeded with six default stages (`job_id` is `null`); a job uses them unless it has stages of its own.

**Response (`200 OK`)** (first two of the six defaults shown; the rest are `Interview`/`interview`, `Offer`/`offer`, `Hired`/`hired`, `Rejected`/`rejected`):
```json
[
  {
    "id": "c1d2e3f4-a5b6-4c8d-9e0f-1a2b3c4d5e6f",
    "org_id": "123e4567-e89b-12d3-a456-426614174000",
    "job_id": null,
    "name": "Applied",
    "stage_order": 1,
    "stage_type": "applied"
  },
  {
    "id": "d2e3f4a5-b6c7-4d8e-9f0a-2b3c4d5e6f7a",
    "org_id": "123e4567-e89b-12d3-a456-426614174000",
    "job_id": null,
    "name": "Shortlisted",
    "stage_order": 2,
    "stage_type": "screening"
  }
]
```

---

#### `GET /api/v1/jobs/{id}/ranked-candidates`

Admins and recruiters can list a job's applicants using stored B-18 scores. The response contains
`ranked`, `needs_manual_review`, and `unranked` groups, each with `items` and `pagination`.
Each group can be paged independently. `page` supplies the default for groups without an explicit
page, and `per_page` supplies the size of every page. A row includes the candidate name, stage, latest CV
status, stored score and band, and years of experience from the score explanation.

| Query parameter | Behavior | Default |
| --- | --- | --- |
| `stage_id` | Match the current stage UUID in every group | All stages |
| `min_score` | Minimum current-model score, inclusive | Any score |
| `required_skill` | Match a required job skill in the current explanation, including scorer aliases | Any skill |
| `min_experience_years` | Minimum experience in the current explanation, inclusive | Any experience |
| `sort_by` | `score` or `applied_at` | `score` |
| `sort_order` | `asc` or `desc` | `desc` |
| `page` | Fallback page number starting at 1 | `1` |
| `ranked_page` | Page for `ranked` | `page` |
| `review_page` | Page for `needs_manual_review` | `page` |
| `unranked_page` | Page for `unranked` | `page` |
| `per_page` | Page size from 1 to 100 | `20` |

`ranked` contains scores from the current model and the current inputs. `unranked` contains
`pending` and `rescoring` applications. A replacement CV being processed, changed scoring inputs,
or an older model puts a previous numeric result in `rescoring` with its original score, version,
and timestamp. Manual review rows have null score and band. Score, skill, and experience filters
require a current score. Reads never recompute an outcome. See the [OpenAPI draft](openapi.yaml).

#### `GET /api/v1/jobs/{id}/shortlist`

Returns the same three groups as the ranking endpoint, limited to applications in Shortlisted
(`screening`), Interview, Offer or Hired. Viewers can open score details for these applications.
The `page` and `per_page` parameters apply to each group.

The same viewer policy applies to application lists, application details, history, scores, candidate
profiles and CV reads. A candidate is visible when at least one of their applications is shortlisted.
Each application must independently meet the stage requirement, even if the candidate is shortlisted
for another job. Out-of-scope records return `404`.

#### `GET /api/v1/jobs/{id}/compare`

Pass `application_ids` two or three times with distinct application UUIDs from this job.
The response preserves the order of the IDs and returns recognized skill labels from redacted CV data,
total experience in years, and the stored numeric score breakdown. It omits free text, identities and
raw skill phrases. Viewers can compare applications in their shortlist. Any unavailable application
causes the request to return `404`.

### 2.3 Candidates & CV Upload

#### `POST /api/v1/candidates`
Adds a candidate to the organization. Requires the `admin` or `recruiter` role; only `full_name` and `email` are required. `consent_given_at` is the time the candidate consented to data processing and stays `null` until consent is recorded; it must include a timezone. Emails are stored lowercase. Shared candidate emails are allowed and produce review-only `possible_duplicates` warnings.

**Request Body**:
```json
{
  "full_name": "Alex Mercer",
  "email": "alex.mercer@example.com",
  "phone": "+1-555-0199",
  "location": "San Francisco, CA",
  "consent_given_at": "2026-10-01T09:00:00Z"
}
```

**Response (`201 Created`)**:
```json
{
  "id": "f47ac10b-58cc-4372-a567-0e02b2c3d479",
  "org_id": "123e4567-e89b-12d3-a456-426614174000",
  "full_name": "Alex Mercer",
  "email": "alex.mercer@example.com",
  "phone": "+1-555-0199",
  "location": "San Francisco, CA",
  "cv_file_path": null,
  "parsed_data": {},
  "possible_duplicates": [],
  "consent_given_at": "2026-10-01T09:00:00Z",
  "created_at": "2026-10-01T09:15:00Z",
  "updated_at": "2026-10-01T09:15:00Z"
}
```

#### Possible-duplicate warnings (B-16)

Candidate creation, detail, list and update responses include `possible_duplicates`.
CV upload/status/list/retry and parsed-profile correction responses include the current
candidate's suggestions too. Polling CV status after `parsed` or `needs_review` therefore
returns matches from the newly saved parsed contact details without changing canonical
identity fields. Both sides of a comparison use canonical and latest parsed name/email/phone.
The array is empty when there are no matches. Suggestions are recalculated on reads, so corrected
contacts and deleted candidates cannot leave stale warnings. The original parser snapshot is not
used after recruiter corrections. The candidate list flags matches, and the profile and CV review
show the matching candidates and reasons.

Matching is restricted to the candidate's organization and excludes the candidate itself:

- Email: exact equality after trimming whitespace and case folding; dots and plus tags stay intact.
- Phone: exact equality after removing spaces and punctuation, treating `00` and `+` as equivalent
  international prefixes. Only 7–15 digit numbers participate. No country code is inferred, so a
  local number and a country-prefixed number do not match unless their normalized digits agree.
- Name: RapidFuzz ratio of at least 85/100 after case folding, accent/punctuation normalization and
  token sorting. This tolerates typos and name-order differences.

Each match appears once, with `candidate_id`, `full_name`, `matched_on` (one or more of
`email`, `phone`, `name`), and `name_similarity` (0–100, or null without a name match).
Exact email matches sort before phone matches, followed by descending name similarity and
candidate ID for stable ties. Empty contact values do not match. Records are never merged.

Apply migration `010_candidate_duplicate_warnings` before deploying B-16. It replaces the
candidate email uniqueness constraint with a nonunique index. A downgrade refuses to proceed
while an organization has repeated emails; it never deletes or merges records to restore uniqueness.

#### `GET /api/v1/candidates`
Lists the organization's candidates in the standard pagination envelope. Viewers see candidates
with at least one shortlisted application.

| Query param | Values | Default |
| --- | --- | --- |
| `search` | case-insensitive substring of name or email | none |
| `page` | integer, 1 or more | `1` |
| `per_page` | integer, 1 to 100 | `20` |
| `sort_by` | `created_at`, `updated_at`, `full_name`, `email` | `created_at` |
| `sort_order` | `asc`, `desc` | `desc` |

#### `GET /api/v1/candidates/{id}`
Returns one accessible candidate. A candidate outside the caller's organization or viewer scope
returns `404`.

#### `GET /api/v1/candidates/{id}/similar`

Admins and recruiters can find the nearest candidates in their organization using pgvector cosine
similarity on current-model embeddings. The response includes `candidate_id`, `full_name`,
`similarity` from −1 to 1, and `shared_skills` with common canonical skill labels. The source
candidate is excluded. `limit` defaults to 10 and accepts 1–50. A source without a usable current
embedding returns an empty list.

#### `POST /api/v1/candidates/{id}/cv`
Uploads a PDF CV for an existing candidate and queues it for processing. Requires the `admin` or `recruiter` role. A candidate can have several CVs.

**Request Header**: `Content-Type: multipart/form-data`
**Request Payload**: `file` (binary PDF file).

The file is checked by its content, not its extension or declared type, and may be at most 10 MB.

| Status | When |
| --- | --- |
| `201` | Stored; the document's `status` is `queued` |
| `404` | The candidate is not in the organization |
| `413` | The file is larger than 10 MB |
| `415` | The content is not a PDF |

**Response (`201 Created`)**:
```json
{
  "id": "7c9e6679-7425-40de-944b-e07fc1f90ae7",
  "org_id": "123e4567-e89b-12d3-a456-426614174000",
  "candidate_id": "f47ac10b-58cc-4372-a567-0e02b2c3d479",
  "original_filename": "alex-mercer.pdf",
  "content_type": "application/pdf",
  "size_bytes": 48211,
  "sha256": "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08",
  "status": "queued",
  "page_count": null,
  "ocr_used": false,
  "error_code": null,
  "error_message": null,
  "attempts": 0,
  "possible_duplicates": [],
  "processed_at": null,
  "uploaded_by": "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
  "created_at": "2026-10-01T09:15:00Z",
  "updated_at": "2026-10-01T09:15:00Z"
}
```

`status` is one of `queued`, `extracting`, `extracted`, `parsed`, `needs_review`, `failed`. Where the file is stored is never returned, and neither is the extracted text.

**Processing.** A background worker extracts the text: `queued` → `extracting` →
`extracted`, then validates structured data against the L-10 schema and finishes as
`parsed` or `needs_review`. Scanned pages go through OCR (`ocr_used` is then `true`).
A timeout or unexpected error is retried up to 3 times; between attempts the document
is `queued` again, with `attempts` counting up and `error_code` showing the reason.
Parsing retries reuse saved text. Missing `en_core_web_sm` ends as `failed` with
`parser_unavailable`; a parsing timeout uses `parsing_timeout`.

Both `candidates.parsed_data` and the internal `parsed_data_original` snapshot receive
the validated parser output in the same transaction as the final status. The newest
uploaded document supplies candidate data; delayed older jobs cannot overwrite it.
Canonical candidate contact columns are accepted separately by the review step (B-14).
See [extraction and review rules](ml/cv-structured-extraction.md).

When `status` is `failed`, `error_code` and `error_message` say why:

| `error_code` | Meaning |
| --- | --- |
| `invalid_pdf` | The file is damaged and cannot be read |
| `encrypted_pdf` | The PDF is password-protected |
| `too_many_pages` | More than 50 pages |
| `no_text_found` | No text in the file, even after OCR |
| `ocr_unavailable` | The file looks scanned and OCR could not be run |
| `file_missing` | The stored file could not be found |
| `timeout` | Extraction took too long on every attempt |
| `internal_error` | An unexpected error on every attempt |
| `queue_unavailable` | The file was saved but could not be queued |

#### `GET /api/v1/candidates/{id}/cv`
Lists the candidate's CV documents, newest first, subject to the same visibility as the candidate.

#### `GET /api/v1/candidates/{id}/cv/{cv_id}`
Returns one accessible CV document. Poll it to follow the processing `status`.

#### `POST /api/v1/candidates/{id}/cv/{cv_id}/retry`
Queues a document for text extraction again. Requires the `admin` or `recruiter` role. No request body. A `failed` document is reset to `queued` with `attempts` 0 and its error cleared. A document that is still `queued` or `extracting` is queued again unchanged, which recovers one whose job was lost. Any other status returns `409`. Returns the document (`200 OK`).

#### `GET /api/v1/candidates/{id}/cv/{cv_id}/download`
Returns the PDF (`Content-Type: application/pdf`, sent as an attachment) for an accessible candidate. A candidate outside the caller's organization or viewer scope returns `404`. Uploads, downloads and retries of a failed document are recorded as audit events (`upload_cv`, `download_cv`, `retry_cv`).

#### `PATCH /api/v1/candidates/{id}`
Partially updates a candidate's `full_name`, `email`, `phone`, `location` or `consent_given_at`; fields left out are unchanged. `phone`, `location` and `consent_given_at` can be cleared with `null`. Requires the `admin` or `recruiter` role. Returns the full candidate (`200 OK`).

**Request Body**:
```json
{
  "full_name": "Alexander Mercer",
  "consent_given_at": "2026-10-02T10:00:00Z"
}
```

#### `PATCH /api/v1/candidates/{id}/parsed-profile`

Requires an authenticated **admin or recruiter** from the candidate's organization.
Viewers receive 403; other organizations and unknown candidate IDs receive 404.

The body contains partial L-10 fields directly, rather than a `parsed_data` wrapper:

```json
{
  "contact": { "name": "Jane Smith", "email": "jane@example.org" },
  "skills": [{ "raw": "Docker", "normalized": "Docker" }]
}
```

Nested objects merge with the saved profile; arrays replace the entire list. Omitted
fields remain unchanged. Explicit nulls are allowed only where the schema permits
them. The merged profile is validated against L-10 schema 1.1, which also accepts
existing 1.0 records. Optional `skills[].suggestion` preserves unconfirmed fuzzy or
embedding labels; it never automatically fills `normalized`. A missing or invalid
saved profile, or a latest CV that has not completed parsing successfully, returns
409. A valid saved profile without a document can also be corrected.

The server sets `source` to `recruiter`, records the authenticated user's ID and a
timezone-aware timestamp, and sets changed fields' confidence to 1. Replaced lists
have confidence rebuilt for their new indexes; cleared lists have no old index
pointers. Other confidence values remain unchanged. Supplied `source`/`confidence`
fields are schema-validated but cannot override server provenance or confidence.
An empty object records a review without claiming that low-confidence fields were
corrected. Every successful save writes a `correct_parsed_profile` audit event with
changed JSON pointers and the schema version; profile values stay out of the audit log.

Explicitly supplied contact name/email/phone/location fields also update canonical
candidate columns using their existing validation and limits. Name and email cannot
be cleared; phone and location can be null. Shared emails are allowed and reported in
`possible_duplicates`. The original parser snapshot and extracted text remain intact.
The latest document is `parsed` only when the B-13 review policy passes; otherwise
it stays `needs_review`.

The profile, metadata, contact columns, document status and audit event commit in
one transaction. New parser output resets review metadata. The metadata is also
available on candidate GET responses as `parsed_profile_reviewed_by` and
`parsed_profile_reviewed_at`.

Success returns 200:

```json
{
  "candidate_id": "f47ac10b-58cc-4372-a567-0e02b2c3d479",
  "parsed_data": { "schema_version": "1.0", "source": "recruiter", "skills": [] },
  "possible_duplicates": [],
  "reviewed_by": "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
  "reviewed_at": "2026-11-01T18:00:00Z"
}
```

Invalid fields return 422 in FastAPI's field-error shape, for example:

```json
{
  "detail": [
    { "loc": ["body", "skills", 0, "normalized"], "msg": "Field required", "type": "missing" }
  ]
}
```

Run migration `007_parsed_profile_review` before using this endpoint.

#### `GET /api/v1/candidates/{id}/export`

Admins can download an audited JSON bundle for a candidate in their organization. It contains
the candidate profile, the current and original parsed profiles, CV metadata and extracted text,
consent and retention extension records, and applications with stage notes, decision reasons,
stored score explanations and legacy score breakdowns. Score history includes superseded outcomes.
The response uses `Cache-Control: no-store` and an attachment filename based on the candidate UUID.

#### Candidate retention

Run `alembic upgrade head` before using these admin-only routes.

| Method and path | Behavior |
|---|---|
| `GET /api/v1/orgs/current/retention` | Read `retention_months` (default 6) and `auto_purge_enabled` (default `false`). |
| `PATCH /api/v1/orgs/current/retention` | Update the caller's retention period, scheduled deletion opt-in, or both. A period of 0 makes closed applications eligible for immediate review. |
| `GET /api/v1/orgs/current/retention/purge-reports/latest` | Read the organization's latest scheduled retention report, or get `404` before the first completed run. |
| `GET /api/v1/candidates/retention/due` | List overdue candidates and candidates due in the next `days` days. The default is 30. Supports `page` and `per_page`, ordered by earliest deadline. |
| `POST /api/v1/candidates/retention/delete` | Erase the selected `candidate_ids` and return B-21 cleanup receipts with status URLs. A repeat can retrieve existing receipts. |
| `POST /api/v1/candidates/retention/extend` | Apply an explicit future `retain_until` and a fresh, nonblank `basis` to the selected `candidate_ids`. The new deadline must be later for every selected candidate. |

The clock starts when the last application reaches Hired, Rejected, or Withdrawn. Candidates
without applications or with an active application remain outside the retention review.
Deadlines use calendar months in UTC and honor any later recorded extension. Both bulk actions
accept the same `days` lookahead as the list and recheck all selected candidates before committing.
An ineligible candidate makes the batch fail with `409`. Each action is audited.

The Arq worker runs scheduled retention daily at **02:00 UTC**. It uses the same deadline
rules and includes candidates due at the run's cutoff. Every organization starts in dry-run
mode. An admin can send `{"auto_purge_enabled": true}` to the retention settings endpoint to
allow the worker to delete for that organization. Sending `false` returns it to dry-run mode.
Changes to this setting record a `change_retention_auto_purge` audit event.

The report contains candidate UUIDs, due dates, and outcomes (`due`, `deleted`, or `skipped`).
For `deleted` entries, the receipt ID identifies the B-21 cleanup task. Physical CV cleanup
can still be pending. `skipped` means the candidate was gone or no longer eligible when the
worker locked and checked it. Every completed organization run writes a `run_retention_purge`
audit entry. B-21 records each deletion with a system actor.

The worker commits each organization's report, audit events, and deletions together. It retries
failures after a minute, with up to five attempts. A retry keeps the original cutoff and skips
organizations whose report for that UTC day is already committed.

#### `DELETE /api/v1/candidates/{id}`
Admins can permanently remove a candidate and their applications, stage history, parsed data, embeddings, scores, decision events, and CV records. The database deletion and any pending file cleanup are committed together. The worker deletes the CV files from shared storage.

- `202 Accepted` returns the cleanup status and a `Location` header for the status endpoint.
- `204 No Content` means the database and file deletion are complete.
- `404 Not Found` means the candidate has already been fully deleted or is outside the caller's organization.

Candidate-related audit events retain opaque IDs and operational details such as changed field names. They log those details at the time of the operation, so a deletion adds a new event while preserving existing rows. The deletion entry records the admin, their IP address and user agent, and counts of deleted applications and files scheduled for cleanup. Consent history is detached from the candidate with its existing email hash retained and its notes, IP address and user agent cleared.

#### `GET /api/v1/candidates/{id}/deletion`

Admins can retrieve their organization's deletion receipt. It contains `id`, `status`, `attempts` and `next_attempt_at`. Status is `pending` before the worker runs, `retrying` while file cleanup is scheduled to retry, or `completed` when cleanup is done. The worker retries remaining files after 1, 2, 4, 8, 16 and 32 minutes, then hourly until cleanup is complete. Legacy `failed` receipts are rescheduled on upgrade.

Candidate, application and ranked-candidate responses send `Cache-Control: no-store`. API access logs omit query strings from these routes. OCR sends page images to Tesseract through pipes, so OCR creates no temporary CV image or text files.

---

### 2.4 Applications & Pipeline Stages

#### `POST /api/v1/applications`
Links a candidate to a job. The application starts in the job's first stage (`Applied`). Requires the `admin` or `recruiter` role. Returns `404` if the job or candidate is not in the organization and `409` if the candidate already applied to this job or the job is `closed` or `archived`.

**Request Body**:
```json
{
  "job_id": "a1b2c3d4-e5f6-7a8b-9c0d-1e2f3a4b5c6d",
  "candidate_id": "f47ac10b-58cc-4372-a567-0e02b2c3d479"
}
```

**Response (`201 Created`)**:
```json
{
  "id": "b892a1c3-4d5e-6f7a-8b9c-0d1e2f3a4b5c",
  "org_id": "123e4567-e89b-12d3-a456-426614174000",
  "job_id": "a1b2c3d4-e5f6-7a8b-9c0d-1e2f3a4b5c6d",
  "candidate_id": "f47ac10b-58cc-4372-a567-0e02b2c3d479",
  "stage_id": "c1d2e3f4-a5b6-4c8d-9e0f-1a2b3c4d5e6f",
  "status": "active",
  "rejection_reason": null,
  "applied_at": "2026-10-01T09:16:00Z",
  "updated_at": "2026-10-01T09:16:00Z"
}
```

#### `GET /api/v1/applications`
Lists accessible applications, newest first, in the standard pagination envelope. Viewers see
shortlisted applications. Filters include `job_id`, `candidate_id`, `stage_id`, and `status`
(`active`, `hired`, `rejected`, `withdrawn`), plus `page` and `per_page`.

#### `GET /api/v1/applications/{id}`
Returns one application within the caller's organization and viewer scope.

#### `GET /api/v1/applications/rejection-reasons`

Returns the fixed catalog of rejection reasons as an array of objects with `code` and `label`. Any authenticated user can read the catalog.

#### `POST /api/v1/applications/{id}/stage`

Admins and recruiters can move an active application to any stage in its job's pipeline. Viewers receive `403`. An application or stage outside the caller's scope returns `404`. Hired, Rejected, and withdrawn applications cannot change stages and return `409` for moves. A request for the current stage returns the application without recording a move.

Moving to Rejected requires a catalog code in `reason`. Missing or unknown codes return `422`. The code is saved as the application's `rejection_reason`. An optional `note` is saved in stage history. For other moves, clients may still send legacy free text in `reason`. Application status follows the destination stage and becomes `hired`, `rejected`, or `active`.

**Request Body**:
```json
{
  "stage_id": "e3f4a5b6-c7d8-4e9f-8a1b-3c4d5e6f7a8b",
  "reason": "assessment",
  "note": "The assessment did not meet the rubric for this role."
}
```

**Response (`200 OK`)**: the full application, as above, with the new `stage_id`.

`PATCH /api/v1/applications/{id}/stage` remains available as a deprecated alias with the same rules.

#### `PATCH /api/v1/applications/{id}/human-only-assessment`

Admins and recruiters can record that a candidate requested human-only assessment by
sending `{"human_only_assessment": true}`. Sending `false` records a withdrawal. The
response is the application with `human_only_assessment`, `human_only_recorded_by`, and
`human_only_recorded_at`. The recorder and timestamp reflect the most recent flag change
and are supplied by the server. Repeating the current value preserves them.

New and existing applications default to `false` with null recorder and timestamp.
Application reads, lists, candidate exports, and ranked-list entries expose these fields.
Each change writes an `update_human_only_assessment` audit event in the same transaction.
The endpoint returns `404` for another organization's application.

Use `human_only_assessment=true` or `false` on
`GET /api/v1/jobs/{id}/ranked-candidates` to filter all three groups before pagination.
Omitting the filter includes both values. This flag records the candidate's assessment
preference for recruiter review. Scoring and score availability follow the existing workflow.

#### `GET /api/v1/applications/{id}/history`
Returns every stage an accessible application entered, oldest first. The first entry is the initial
placement and has `from_stage_id: null`.

**Response (`200 OK`)**:
```json
[
  {
    "id": "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d",
    "application_id": "b892a1c3-4d5e-6f7a-8b9c-0d1e2f3a4b5c",
    "from_stage_id": null,
    "to_stage_id": "c1d2e3f4-a5b6-4c8d-9e0f-1a2b3c4d5e6f",
    "reason": null,
    "note": null,
    "overall_score": null,
    "model_version": null,
    "moved_by": "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
    "moved_at": "2026-10-01T09:16:00Z"
  },
  {
    "id": "1b2c3d4e-5f6a-4b7c-9d8e-0f1a2b3c4d5e",
    "application_id": "b892a1c3-4d5e-6f7a-8b9c-0d1e2f3a4b5c",
    "from_stage_id": "c1d2e3f4-a5b6-4c8d-9e0f-1a2b3c4d5e6f",
    "to_stage_id": "e3f4a5b6-c7d8-4e9f-8a1b-3c4d5e6f7a8b",
    "reason": null,
    "note": "Strong take-home exercise",
    "overall_score": 88.5,
    "model_version": "tfidf-skills-0.1.0",
    "moved_by": "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
    "moved_at": "2026-10-01T09:17:21Z"
  }
]
```

Each move keeps the score and model version captured at decision time. Both fields are `null` when no score is available. Legacy score snapshots remain available for applications without a B-18 outcome.

Creating an application records a `create_application` audit event. A stage move writes history, a `move_application_stage` audit event and an L-20 decision event in one transaction. The decision event records the structured reason code and the score, model version and position in the default unfiltered job ranking at that moment. Rank is `null` for applications outside the ranked group. Free text stays in stage history.

#### `GET /api/v1/analytics/decision-events`

Admins can export their organization's decision events as paginated JSON. Results are newest first and accept `page` and `per_page` (default 100, maximum 100). The export includes pseudonyms for event, job, application and stage IDs, plus the timestamp, catalog reason code and score snapshot. The same stage has the same pseudonym in both stage fields. Pseudonyms remain stable within an organization until `SECRET_KEY` rotates. The export excludes candidate and recruiter identities, names, notes and legacy free-text reasons.

Every successful request, including an empty page, records an `export_decision_events` audit event with the requesting admin, organization, page, page size and number of events returned. Responses carry `Cache-Control: no-store`.

#### `GET /api/v1/fairness-reports` and `GET /api/v1/fairness-reports/latest`

Admins can read reports imported for their organization. The list returns `items` and `pagination` and accepts `page` and `per_page` (default 20, maximum 100). The latest endpoint returns one report or `404` when the organization has none. Both order by the date in the source report, then by import timestamp and ID. Each item includes `id`, `model_version`, `report_date`, `created_at` (when it was imported) and the original JSON in `report`.

Apply the database migrations, then run this command from `api/` with an existing organization UUID and one or more files generated by the ML lead's synthetic fairness check.

```bash
python -m scripts.import_fairness_reports --org-id <org-uuid> ../ml/evaluation/results/*_fairness*.json
```

The command validates every file against the [L-24 schema](../ml/ats_scoring/schemas/fairness_report.schema.json) before importing the batch. Re-importing identical JSON for the same organization skips the duplicate. V1 stores aggregate metrics from synthetic cohorts. It has no demographic fields on candidate records or decision exports.

#### `GET /api/v1/applications/{id}/score`

Returns the application's current outcome with `status`, `score`, `band`, `model_version`,
`computed_at`, and the [L-17 explanation](ml/score-explanation.md). An application awaiting a score
returns `200` with `status: pending`. Applications requiring manual review return
`status: needs_manual_review`. Both states carry null score, band, and explanation. An older-model
result or a score with superseded inputs remains visible with `status: rescoring` and its original
explanation. Applications with only a legacy `scores` row are pending in both ranking endpoints
until B-18 publishes an `application_scores` outcome. Legacy stage-history snapshots remain readable.

Admins and recruiters can read any application in their organization. A viewer can read score
details for applications in screening, interview, offer, or hired stages. Out-of-scope applications
return `404`. See the [OpenAPI draft](openapi.yaml) for the complete response schema.

## Scorer model registry (B-27)

- `GET /api/v1/scorer-models` lists the organization's registered models and the bundled hybrid available in the deployment. Administrators receive each model's `version`, `type`, `config_hash`, and `active` flag.
- `GET /api/v1/scorer-models/active` returns the active model's metadata to authenticated organization members.
- `PUT /api/v1/scorer-models/active` accepts `{"version": "<model-version>"}` from an administrator. It switches the organization to that version, records an audit event, and schedules B-22 work for open jobs and jobs with existing rescore requests. The response includes `model` and `jobs_scheduled`. Selecting the active version again returns zero jobs scheduled. An unknown version returns `404`. A registered version the deployment cannot load returns `409`.
- `GET /api/v1/scorer-models/evaluation` returns the packaged [model card summary](../ml/ats_scoring/model_card.json) to authenticated users. The card's `model.model_version` identifies the evaluated configuration.

## Audit log (B-26)

`GET /api/v1/audit/events` lists audit events for the current organization. The endpoint
requires an admin session and returns `items`, `total`, `page`, and `size`. The default
page is 1 and the default size is 50, with a maximum size of 100. `total` counts only
matching rows. Results are ordered newest first, with descending event ID for ties.

| Filter | Matches |
|---|---|
| `actor_id` | The acting user's UUID (`user_id` in the response) |
| `action` | An exact action such as `move_application_stage` or `download_cv` |
| `entity` | An exact target type such as `application`, `candidate`, or `cv_document` |
| `from_date` | Inclusive start as a UTC calendar day or a timestamp with timezone |
| `to_date` | Inclusive end as a UTC calendar day or a timestamp with timezone |

Combine filters to narrow the results. A calendar date in `to_date` includes the entire
day. A reversed range returns `422`.

`GET /api/v1/audit/events/export` accepts the same filters and downloads all matching
rows as `audit-events.csv`. The UTF-8 CSV contains a header, and the `details` column
contains JSON. Each successful export adds an `export_audit_events` row with its event
count, including an empty export. The CSV represents the records available before that
export's audit entry. Both endpoints return `Cache-Control: no-store`.

Audit events cover stage changes, candidate deletions, candidate and decision exports,
retention policy changes and extensions, role changes, and CV downloads. The runtime
database role can read and append audit rows. Migration `017_append_only_audit` revokes
mutation privileges and removes cascading foreign keys so timestamps and actor and
organization identifiers survive deletion of related records.

## Request limits and CV storage quota (B-28)

The API uses `REDIS_URL` to share request budgets and login cooldowns across instances.
Each operation has an IP budget and a user budget. Login uses the normalized email
address for its user budget, including for unknown accounts. Authenticated operations
use the signed-in user's UUID.

| Operation | Endpoints under `/api/v1` | Default per IP | Default per user | Environment overrides (IP / user) |
|---|---|---:|---:|---|
| Login | `POST /auth/login` | 10/minute | 10/minute | `LOGIN_RATE_LIMIT` / `LOGIN_USER_RATE_LIMIT` |
| Upload | `POST /candidates/{id}/cv` | 30/minute | 15/minute | `UPLOAD_IP_RATE_LIMIT` / `UPLOAD_USER_RATE_LIMIT` |
| Export | `GET /candidates/{id}/export`, `/analytics/decision-events`, `/audit/events/export` | 30/minute | 15/minute | `EXPORT_IP_RATE_LIMIT` / `EXPORT_USER_RATE_LIMIT` |
| Delete | `DELETE /candidates/{id}`, `POST /candidates/retention/delete` | 30/minute | 15/minute | `DELETE_IP_RATE_LIMIT` / `DELETE_USER_RATE_LIMIT` |

Each budget window starts on its first admitted request. A request costs one slot per
budget, including a page of decision events or a bulk deletion request. A blocked request
returns `429 Too Many Requests` with `Retry-After` in whole seconds. If Redis is temporarily
unavailable, the protected routes return `503`.

After five failed attempts for the same login email, the next request is subject to a
30-second cooldown across IP addresses. Each additional failure after a cooldown doubles
the delay up to 15 minutes. A successful login or a gap of 30 minutes between failures
clears the failure history. Configure this behavior with `LOGIN_FAILURE_THRESHOLD`,
`LOGIN_BACKOFF_INITIAL_SECONDS`, `LOGIN_BACKOFF_MAX_SECONDS`, and `LOGIN_FAILURE_WINDOW_SECONDS`.

The IP comes from the connection address supplied by the ASGI server. Deployments behind
a reverse proxy should configure Uvicorn's `FORWARDED_ALLOW_IPS` with the addresses of
trusted proxies so the API sees the client IP.

The default CV quota is 1 GiB per organization (`ORG_CV_STORAGE_QUOTA_BYTES`). A database
operator can set `organizations.cv_storage_quota_bytes` to override the default for one
organization. `NULL` uses the deployment default and `0` disables CV uploads for that
organization. Registered PDFs and managed legacy files count toward the quota. Files
scheduled for deletion count while they remain in storage. An upload that would exceed
the quota returns `413` before saving the file. The per-file size limit also returns `413`.
