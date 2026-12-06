# Security scans (L-31)

CI scans the dependencies, the Python code and the git history on every pull request, and the demo deployment after every deploy. A finding either becomes a B-32 ticket or is ignored with a written reason. The ignore lists sit next to each tool, so the reason sits next to the finding it covers. Owner: ML/DevOps lead. Depends on L-30.

The [B-32 security review](security-review.md) records the current dispositions and verification results.

| Tool | What it checks | Workflow | When | Triaged findings live in |
|---|---|---|---|---|
| pip-audit | Known advisories in the Python dependencies of the API, the worker, `ml/` and the synthetic generator | [security.yml](../.github/workflows/security.yml) | Every PR, push to `main`, weekly | [pip-audit-ignore.txt](../.github/security/pip-audit-ignore.txt) |
| npm audit | Known advisories in `web/package-lock.json` | security.yml | Same | [npm-audit-allowlist.json](../.github/security/npm-audit-allowlist.json) |
| Bandit | Risky patterns in `api/app`, `api/scripts`, `ml/ats_scoring` | security.yml | Same | [bandit.yaml](../.github/security/bandit.yaml) (skipped checks), `# nosec` on single lines |
| gitleaks | Secrets anywhere in the git history, deleted files included | security.yml | Same | [.gitleaks.toml](../.gitleaks.toml) (paths), [.gitleaksignore](../.gitleaksignore) (single findings) |
| OWASP ZAP baseline | The demo's public pages: headers, cookies, information leaks. Passive, no attacks, no sign-in | [zap-baseline.yml](../.github/workflows/zap-baseline.yml) | After each successful demo deploy, weekly, by hand | [zap-rules.tsv](../.github/security/zap-rules.tsv) |
| Dependabot | Weekly update PRs for npm, pip, the Docker base images and the Actions | [dependabot.yml](../.github/dependabot.yml) | Mondays | `ignore` entries in the file |

Every scan **fails on a finding that is not triaged yet**, so nothing new slips through unnoticed. Already-triaged findings don't fail it. The weekly runs matter because advisories are published without any change on our side.

## Triaging a finding

1. **Does it reach us?** Check whether the vulnerable code is in what ships (the API and worker images, the web image's standalone server) or only in build and test tooling. Then check whether we use the affected feature.
2. **Then one of two things:**
   - **Ticket for B-32**: add it to the ticket list below, and allowlist it with the ticket ID and a `review_by` date (npm) or a review date in the comment (pip-audit). The scan then passes until that date.
   - **Ignore**: write why it does not apply, in the tool's ignore file, next to the entry.
3. **When fixed**, remove the entry. npm audit warns when an allowlisted advisory is no longer reported. An npm entry past its `review_by` date fails the scan, so an accepted risk can't sit there forgotten.

Running a scan locally, from the repo root, needs the same tools as CI:

```bash
pip install pip-audit==2.10.1 bandit==1.9.4
bash .github/security/pip-audit.sh api            # or worker, ml, synthetic
node .github/security/npm-audit-check.mjs
bandit -c .github/security/bandit.yaml -r api/app api/scripts ml/ats_scoring
gitleaks git . --config .gitleaks.toml --gitleaks-ignore-path .gitleaksignore --redact   # gitleaks 8.30
```

## First run, 2026-12-05

The scans ran on `main` at `518a4a2`, with the tool versions CI pins.

### pip-audit: 2 advisories, both ignored, one ticket

The Python requirements are ranges (`>=`), so the script first resolves them the way a fresh install would today: 106 packages for the API, 114 for the worker, 34 for `ml/`, 4 for the generator. It then audits exactly those versions.

| Package | Advisory | Decision |
|---|---|---|
| python-jose 3.5.0, no fixed version | [GHSA-3qf3-8w2g-rqmx](https://github.com/advisories/GHSA-3qf3-8w2g-rqmx): HMAC accepts a DER-encoded public key, so a token signed with the public key passes when the algorithms are not restricted | **Ignored, does not apply.** We sign HS256 with a random `SECRET_KEY` and have no key pair, and `decode_*_token` always passes `algorithms=[ALGORITHM]` ([security.py](../api/app/core/security.py)). It is a repeat of CVE-2024-33663, though, so **B-32.3** replaces python-jose |
| ecdsa 0.19.2, no fix planned | [GHSA-wj6h-64fc-37mp](https://github.com/advisories/GHSA-wj6h-64fc-37mp): Minerva timing attack on P-256 signing | **Ignored, does not apply.** Only python-jose pulls it in, and we never sign or generate keys with ECDSA. It leaves with B-32.3 |

### npm audit: 41 advisories in 14 packages, two tickets

Only `next` is in what ships. The web image's standalone server has just `next`, `react`, `react-dom`, `sharp` and the MSW packages in its `node_modules`. Everything else comes from build and test tooling.

| Packages | Advisories | Ships? | Decision |
|---|---|---|---|
| `next` 16.3.8 | 9, including 2 critical unauthenticated RCEs: the image optimizer with SVG files, and `use cache` with typed arrays | **Yes** | **B-32.1, urgent.** We use neither `next/image` nor `use cache`, but `/_next/image` is served anyway and `public/` holds SVG files. Treat it as exploitable on the demo |
| `zod` 4.6.5 | 1 high: memory exhaustion on oversized constrained collections | Bundled into the client and `env.ts` | B-32.1, with `next` |
| `shadcn` CLI and what it pulls in: `hono`, `@hono/node-server`, `body-parser`, `qs`, `ip-address`, `undici`, `systeminformation`, `cross-spawn`, `minimatch` | 24 | No | **B-32.2.** `shadcn` adds components at development time, but it is listed under `dependencies`. Its MCP server, Express and dotenvx are never started by the app or CI |
| `eslint` and `typescript-eslint` (`cross-spawn`, `minimatch`), `vitest` (`@vitest/mocker`), `jsdom` (`ws`), `@hookform/resolvers` (ajv's `fast-uri`) | 7 more (cross-spawn's and minimatch's are counted above) | No | **B-32.2.** cross-spawn's advisories are Windows-only. Vitest runs in jsdom without its browser or UI server. ajv is never imported: we use the zod resolver |

The npm allowlist gives B-32.1 a review date of **2026-12-19**. After that date, every PR's security check fails until `next` is upgraded. This is on purpose.

### Bandit: 6 low-severity findings, all ignored

| Check | Where | Decision |
|---|---|---|
| B101 `assert` | `endpoints/retention.py`, `skill_normalizer.py` | **Skipped everywhere.** Our asserts state invariants for mypy's type narrowing, not input checks. Nothing runs with `python -O` |
| B404 `import subprocess` | `services/pdf_text.py` | **Skipped everywhere.** The import is not the risk; every call is still checked |
| B603 `subprocess` call | `services/pdf_text.py`, Tesseract | **`# nosec`.** A fixed argument list without a shell. The program comes from our settings, and the untrusted CV page goes in on stdin |
| B311 `random` | `evaluate.py`, `scripts/seed_applications.py` | **`# nosec`.** Seeded generators for a repeatable baseline and demo data, nothing secret |
| B106 hardcoded password (low severity, medium confidence) | `scripts/benchmark_performance.py`, the benchmark admin (B-31, merged after the first run) | **`# nosec`.** `"unused"` is a placeholder in `hashed_password`, not a password. It is not an Argon2 hash, so `verify_password` rejects every password and nobody can sign in as that user |

### gitleaks: 7 findings in 141 commits, all false positives

| Finding | Decision |
|---|---|
| 6 × `generic-api-key` in `graphify-out/cache/stat-index.json` | **Ignored by path.** graphify's cache maps file names to SHA-256 hashes of their content |
| 1 × `generic-api-key` in an old `web/src/mocks/fixtures/auth.ts` (commit `c181a4c`) | **Ignored by fingerprint.** It is the fake JWT of the first mocks, whose signature is the text `mock_signature_not_real`. It was removed when auth moved to httpOnly cookies (B-5) |

A scan of the working tree (not done in CI) also flags `deploy/.env` and `web/.next/`. Both are git-ignored and never committed. `deploy/.env` holds real secrets on the VM, which is why it is ignored.

### OWASP ZAP baseline: pending

The workflow is skipped until `DEMO_DOMAIN` is set, which also gates the deploy. Its first run fails on purpose, because no alert has been triaged yet. Each alert then gets a line in [zap-rules.tsv](../.github/security/zap-rules.tsv): `INFO` with its B-32 ticket, or `IGNORE` with the reason. The results go here and the tickets below, from B-32.4 on.

To scan before this is merged, from any folder with Docker running:

```bash
mkdir -p zap && cp <repo>/.github/security/zap-rules.tsv zap/ && chmod 777 zap
docker run --rm -v "$PWD/zap:/zap/wrk:rw" ghcr.io/zaproxy/zaproxy:2.17.1 \
  zap-baseline.py -t https://<demo domain> -c zap-rules.tsv -j -m 3 -T 20 \
  -z "-config spider.postform=false" -r report.html -w report.md -J report.json
```

## Tickets for B-32

| Ticket | Priority | Work | Done when |
|---|---|---|---|
| **B-32.1** Upgrade Next.js and zod | Urgent: by 2026-12-19 | `next` to 16.4.5 or later (npm proposes 16.5.0) and `zod` to 4.6.6 or later. Both are semver-compatible, so `package.json` and the lockfile change | The 10 advisories are gone from npm audit and their allowlist entry is removed. Web lint, typecheck, unit and e2e tests pass. The demo is redeployed |
| **B-32.2** Update build and test tooling | Normal: by 2027-01-15 | Move `shadcn` to `devDependencies` and update it past 4.23.0. `vitest` to 4.1.12 or later (stays on 4 for Node 20). Then `npm audit fix` without `--force` for the rest | The 31 advisories are gone and the allowlist entry is removed. `globals.css` still finds `shadcn/tailwind.css` in the Docker build (the deps stage installs dev dependencies too) |
| **B-32.3** Replace python-jose with PyJWT | Low: by 2027-03-01 | `jwt.encode` / `jwt.decode` from PyJWT, which `redis` already installs. Keep HS256, the claims and the explicit `algorithms`. `JWTError` becomes `jwt.PyJWTError` | Sessions issued before the switch still decode. Auth tests pass. The two lines in `pip-audit-ignore.txt` are removed |
| B-32.4 and on | | From the first ZAP run | |

## Limits

- **The Python versions are not locked.** pip-audit audits what a fresh install resolves on the CI runner (Linux x86-64). The images resolve again at build time, on arm64 for the VM. The versions usually match, but nothing guarantees it. For the same reason, Dependabot can do little with `>=` ranges in `requirements.txt` and `pyproject.toml`. A lock file (pip-tools or uv) would fix both. It is a follow-up for the ML/DevOps lead, not a B-32 ticket.
- **Dependabot and `-e ../ml`.** `api/requirements.txt` installs the local `ml/` package and the spaCy model from a URL. If Dependabot can't parse that file, its run log says so (*Insights > Dependency graph > Dependabot*). The pip-audit job still covers those dependencies.
- **Dependabot alerts and security updates** are repository settings (*Settings > Code security*), not part of `dependabot.yml`. Turn both on.
- **The ZAP baseline is passive and signed out.** It sees the public pages, the login form and the headers Caddy and Next.js send. It doesn't test the API behind sign-in. An authenticated or active scan would be a separate decision, and an active one should not target the shared demo.
- **Base images and Compose images** (`pgvector/pgvector:pg17`, `redis:7-alpine`, `caddy:2-alpine`) are floating tags, and nothing scans them. An image scanner such as Trivy would cover them.
- **Bandit is shallow.** It finds patterns, not logic flaws such as a missing tenant filter. Those are covered by tests (`test_multitenancy.py`) and review.
