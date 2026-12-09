# API integration guide

Use `/api/v1` for the application API. In local development the base URL is
`http://localhost:8000/api/v1`. The OpenAPI contract drives the web client's generated types.
`GET /api/v1/health` is public and reports API process metadata. Development also serves
`/docs`, `/redoc`, and `/api/v1/openapi.json`. The contract marks `GET /orgs/current` as
mock-only. Use `/auth/me` for the signed-in user's workspace ID. [OpenAPI contract](openapi.yaml)

## Authentication and authorization

| Endpoint | Session behavior |
| --- | --- |
| `POST /auth/register` | Creates a workspace and its first admin, then sets both session cookies. |
| `POST /auth/login` | Accepts email and password, then sets both cookies. The JSON body contains `user_id`, `org_id`, `role`, `token_type`, and `message`. |
| `POST /auth/refresh` | Uses the refresh cookie to issue a fresh access and refresh cookie pair. A missing, invalid, expired, or inactive session returns `401`. |
| `POST /auth/logout` | Requires a valid access cookie and clears both cookies. |
| `GET /auth/me` or `GET /me` | Returns the active account's ID, workspace ID, email, name, role, and active status. |
| `POST /auth/accept-invite` | Accepts the `token` from the invite URL fragment, a name, and a password. Sign in after acceptance. |

Both cookies are HttpOnly. Hosted deployments set `Secure`, and `SameSite` is `Lax` by default.
The access cookie defaults to 15 minutes and is scoped to `/`. The refresh cookie defaults to
seven days and is scoped to `/api/v1/auth/refresh`. Send browser requests with
`credentials: "include"` when the API is on another configured origin. If a signed-in request
returns `401` because the access cookie expired, try one refresh and retry the request after a
successful refresh. On refresh `401`, return the user to sign-in. [HTTP security](security-review.md)

`POST`, `PATCH`, `PUT`, and `DELETE` require a trusted `Origin` or, when `Origin` is absent,
a trusted `Referer`. This also applies to login, registration, and refresh. Browser requests
send the origin automatically. For a CLI request set `Origin` to the canonical API origin,
including the port when required. An untrusted or missing source returns `403`.

```bash
api=http://localhost:8000/api/v1
session_jar=$(mktemp)
curl -sS -c "$session_jar" -H 'Origin: http://localhost:8000' \
  -H 'Content-Type: application/json' -d @local-login.json "$api/auth/login"
curl -sS -b "$session_jar" "$api/auth/me"
rm -f "$session_jar"
```

Use a private `local-login.json` containing `email` and `password` for that example.
Admins manage membership, retention, exports, deletion, and model activation. Recruiters and
admins manage jobs, candidates, CVs, and applications. Viewers have read-only access. Their
candidate and application reads are limited to shortlisted records, and the ranked-candidates
endpoint requires a recruiter or admin. IDs outside the caller's visible scope return `404`.
The server checks the user's current workspace, active status, and role on each request.
[Route authorization](security-review.md)

## Pagination

| Collection | Query parameters | Response |
| --- | --- | --- |
| Users, jobs, candidates, applications, due candidates, fairness reports | `page=1`, `per_page=20` by default. Maximum `per_page=100`. | `items` and `pagination` |
| Decision event export | `page=1`, `per_page=100` by default. Maximum `per_page=100`. | `items` and `pagination` |
| Ranked candidates | `page=1`, `per_page=20` by default. Maximum `per_page=100`. `ranked_page`, `review_page`, and `unranked_page` can override `page` for their respective groups. | `ranked`, `needs_manual_review`, and `unranked` each contain `items` and `pagination`. |
| Job shortlist | `page=1`, `per_page=20` by default. Maximum `per_page=100`. Applies the same page to each of the three ranking groups. | Each group contains `items` and `pagination`. |
| Audit event list | `page=1`, `size=50` by default. Maximum `size=100`. | `items`, `total`, `page`, and `size` |

`pagination` contains `page`, `per_page`, `total_items`, `total_pages`, `has_next`, and
`has_prev`. Totals reflect the caller's visibility and the active filters. An empty result has
`total_pages: 0`. Keep filters and sorting consistent while paging. An invalid page size or a
page below one returns `422`. Audit CSV export downloads the full filtered result in one request.

```json
{
  "items": [],
  "pagination": {
    "page": 1,
    "per_page": 20,
    "total_items": 0,
    "total_pages": 0,
    "has_next": false,
    "has_prev": false
  }
}
```

## Rate limits and errors

| Operation | Default per IP | Default per user |
| --- | ---: | ---: |
| Login | 10/minute | 10/minute per normalized email |
| CV upload | 30/minute | 15/minute |
| Candidate, decision event, and audit exports | 30/minute | 15/minute |
| Candidate deletion and bulk retention deletion | 30/minute | 15/minute |

Endpoints in the same row share a budget. A decision export page or bulk deletion request
costs one slot in each applicable budget. An exhausted budget returns `429` with a `Retry-After`
header in whole seconds. A Redis rate-limit outage returns `503` on protected operations. Login
also applies a 30-second cooldown after five failed attempts for the same normalized email.
Subsequent failures after the cooldown double the delay up to 15 minutes. A successful login or
30 minutes between failures clears the failure history. [Rate-limit configuration](api_spec.md#request-limits-and-cv-storage-quota-b-28)

Errors use a JSON `detail` field. Client code should branch on the HTTP status. Ordinary errors
use a string such as `{"detail":"Not authenticated"}`. Request-validation failures use an array
of objects with `loc`, `msg`, and `type`. Some business-rule `422` responses use a string, such as
a rejection without a catalog reason or an inverted audit date range.

| Status | Typical cause |
| --- | --- |
| `400`, `408` | Invalid invite or malformed upload request, or an upload that took too long. |
| `401`, `403` | Invalid session or credentials, insufficient role, or untrusted origin. |
| `404` | Missing resource or one outside the caller's visible scope. |
| `409` | Conflict with current state, such as a duplicate application, closed application, or last active admin. |
| `413`, `415` | CV size or organization storage quota exceeded, or uploaded content is not a PDF. |
| `422` | Invalid input or a business-rule validation failure. |
| `429`, `503` | Rate limit or cooldown, or unavailable rate-limit storage. |
| `500` | Unexpected server failure. |

## Events and background work

- **CV processing.** Upload returns a CV document. Poll `GET /candidates/{id}/cv/{cv_id}`
  for `queued`, `extracting`, `extracted`, `parsed`, `needs_review`, or `failed`. Read
  `error_code` and `error_message` for a failed document. `needs_review` means the worker
  produced a profile that needs recruiter review. The API can save an upload even when the
  queue is unavailable, in which case the document reports `failed` with
  `error_code: queue_unavailable`.
- **Application decisions.** `POST /applications/{id}/stage` and its `PATCH` alias record actual
  stage moves. `GET /applications/{id}/history` includes the initial placement and the later
  moves in order. The decision export at `GET /analytics/decision-events` is admin-only and
  uses organization-scoped pseudonyms for event, application, job, and stage IDs. It includes
  the catalog reason and the score, rank, and model version available at the time of the move.
  It omits free-text notes and candidate and recruiter identities.
- **Audit log.** `GET /audit/events` is an admin-only JSON feed, newest first. Filter by
  `actor_id`, `action`, `entity`, and inclusive `from_date` or `to_date`. A bare date is a UTC
  calendar day. `GET /audit/events/export` streams the same filtered records as CSV and logs
  the export. An audit event can contain an actor ID, target ID, timestamp, operational details,
  IP address, and user agent. The application database role can read and append audit rows.
- **Deletion.** `DELETE /candidates/{id}` erases candidate records and returns `202` with a
  `Location` header when file cleanup is pending. Poll that URL for the receipt. `204` has no
  body and means cleanup is already complete.

These are request-and-poll interfaces. The API exposes event lists and exports over HTTP.
For field-level examples and endpoint-specific errors, see the [OpenAPI contract](openapi.yaml).
