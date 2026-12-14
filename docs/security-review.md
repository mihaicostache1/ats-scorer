# B-32 security review

Reviewed on 2026-12-06 against the [L-31 scan handoff](security-scans.md). Automated authorization and parsing checks used disposable PostgreSQL and Redis instances and synthetic data.

## Application findings

| Severity | Finding | Status and disposition |
|---|---|---|
| High | Multipart parsing could spool a request before the CV size check ran. | **Fixed.** The API limits the declared and streamed body to the file limit plus 64 KiB of multipart overhead and allows 30 seconds to receive it by default. It checks the PDF's exact byte limit again before parsing stored files. |
| High | The worker timed out a thread without stopping native PDF, OCR, or structured parsing. | **Fixed.** The worker runs each parser phase in a separate process group and kills the group on deadline or cancellation. The limits below apply before parsing. |
| Medium | Cookie-authenticated writes relied on SameSite and CORS for CSRF protection. | **Fixed.** Unsafe API methods require an exact trusted Origin, or a trusted Referer when Origin is absent. Opaque, missing, duplicate, and untrusted origins are rejected. Login, signup, invite redemption, refresh, and logout use the same check. |
| Medium | Logout omitted the configured cookie domain, and hosted settings accepted insecure cookie and signing defaults. | **Fixed.** Cookie deletion matches the domain, path, Secure, HttpOnly, and SameSite settings used to issue the cookies. Hosted deployments require Secure cookies, a distinct signing secret of at least 32 bytes, and DEBUG disabled. SameSite=None requires Secure cookies. |
| Medium | API access logs exposed request targets and client IPs, failed logins logged email addresses, and exception traces could include input. | **Fixed.** Access logs use route templates, methods, and statuses. Error logs retain exception types. New account audit details use opaque IDs and roles, and validation responses omit submitted input. The admin audit trail retains the IP address and user agent defined in the existing audit policy. Older append-only events retain their original contents. |
| Medium | Browser security headers varied by deployment, and the hosted API published interactive documentation. | **Fixed.** The API sends a restrictive CSP, frame denial, nosniff, referrer and permissions restrictions, and no-store. Hosted API docs are disabled. The web app uses a fresh script nonce per production response, and the HTTPS edge supplies HSTS. |
| Low | Credentialed CORS allowed every method and request header from configured origins. | **Fixed.** CORS requires explicit origins and uses an allowlist of methods and headers. Hosted CORS origins use HTTPS. The demo supplies its public API origin through Caddy configuration. |
| Medium | A copied refresh token can be replayed until its expiry. | **Open.** Logout clears the browser's cookies. Account deactivation invalidates subsequent refresh requests. Server-side refresh-token revocation remains a separate change. |

The default parser budgets are 10 MiB per stored PDF, 50 pages, 3,000 points per page dimension, 20 million pixels per OCR raster, 256 KiB of extracted UTF-8 text, 120 seconds for PDF/OCR, 60 seconds for structured parsing, and 30 seconds per OCR page. Each child has CPU, output-file, core-dump, and file-descriptor limits. Linux also applies a 768 MiB address-space cap. The worker allows two concurrent jobs. Native macOS development runs use the wall, CPU, and file limits. The child receives a reduced environment and retains the worker's filesystem and network permissions.

The web policy permits inline style attributes used by interactive components and frames for local blob URLs used by PDF preview. Script elements require a per-response nonce. The API's development-only Swagger and ReDoc pages use their own documented CDN policy.

## Authorization matrix

The matrix covers 69 method and path combinations. It enumerates 61 live OpenAPI operations plus eight development documentation GET and HEAD operations. Its inventory assertion fails when a route is added or removed without a policy entry. It sends real HTTP requests for anonymous users and admins, recruiters, and viewers from two seeded organizations. It checks same-tenant success, role denial, cross-tenant concealment, mixed application, CV, and stage IDs, stale JWT role and organization claims, and tenant-specific collection canaries. Signup, login, and invitation redemption exercise their public credential flows. Run it from `api/` against disposable PostgreSQL and Redis.

```bash
pytest -q tests/test_authorization_matrix.py tests/test_http_security.py
```

## L-31 audit triage

| Source | Severity | Finding | Status |
|---|---|---|---|
| npm audit, B-32.1 | Critical and high | Next.js and Zod runtime advisories | **Fixed in branch.** Next.js 16.4.5 and Zod 4.6.6 resolve the advisories. The unused Next.js image optimizer is disabled. Hosted rollout remains pending. |
| npm audit, B-32.2 | Up to critical in tooling | shadcn CLI, Vitest, and transitives | **Fixed.** shadcn is a dev dependency, Vitest is 4.1.12, and the lockfile was refreshed with non-forced audit fixes. npm audit reports zero advisories with both exceptions removed. |
| pip-audit, B-32.3 | Low applicability in this app | python-jose and ecdsa advisories | **Fixed.** PyJWT keeps the existing HS256 session format, requires the token claims, and uses an explicit algorithm. The fresh API resolution has zero known advisories with both exceptions removed. |
| Bandit | Low | Subprocess calls, benchmark credentials, and the public development signing default | **Reviewed.** Parser subprocesses use fixed arguments and pipe input, the benchmark account has an invalid password hash, and hosted settings reject the development default. Bandit reports no outstanding findings. |
| gitleaks | Informational | Seven historical synthetic or generated strings | **Accepted false positives.** The L-31 path and fingerprint exceptions remain scoped to those findings. |
| ZAP `10024`, local preview | Medium exposure, informational scanner alert | The fallback credential forms submitted email or password fields into the URL. | **Fixed.** Sign-in, registration, and invitation forms explicitly submit via POST. The baseline fails if sensitive parameters appear in signed-out URLs. |
| ZAP `10055`, local preview | Medium | The CSP lacked an explicit worker source. | **Fixed.** Production disables workers. The mock build allows its same-origin service worker. |
| ZAP `90004`, local preview | Low | Cross-origin embedder, opener, and resource policies were missing. | **Fixed.** The production web build and its assets send the isolation headers. |
| ZAP `10202`, local preview | Medium, low confidence | The form analyzer expects a CSRF token field. | **Mitigated.** The API enforces a trusted request origin for every write, including the credential flows. Automated tests verify rejection of missing, opaque, and untrusted origins. |
| ZAP `10109`, `10111`, and `10049`, local preview | Informational | Client-rendered pages, public sign-in form, no-store responses, and cacheable fingerprinted assets. | **Expected.** The findings describe the sign-in, rendering, and caching configuration. |
| ZAP, hosted demo | Pending | L-31 records the hosted passive scan as pending | **Open.** Review the hosted report after the workflow has a deployed target. |

The final ZAP 2.17.1 passive baseline against the signed-out local production preview reported zero failures, zero untriaged warnings, and four reviewed informational rules. The backend suite ran 378 passing tests with two skips, and the production browser suite ran 54 passing tests. The Linux smoke test exercised both parser subprocesses and checked the hosted API's HSTS and documentation settings.

## Deployment notes

Browser clients can use an HTTPS origin in `CORS_ORIGINS` for split frontend/API hosting. Set `PUBLIC_API_ORIGIN` to the canonical API origin when the reverse proxy changes how the origin is presented to the application. For command-line clients performing API writes, send `Origin` with that canonical origin, including the scheme and any non-default port.
