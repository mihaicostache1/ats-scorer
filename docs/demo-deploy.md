# Demo deploy (L-30)

The demo runs the whole stack on one Oracle Cloud Always Free VM: web, API, worker, Postgres with pgvector, Redis, and Caddy for HTTPS. Every push to `main` redeploys it through a GitHub Action. Owner: ML/DevOps lead. Depends on L-3.

| Part | Where |
|---|---|
| Stack | [deploy/compose.yaml](../deploy/compose.yaml) |
| HTTPS and routing | [deploy/Caddyfile](../deploy/Caddyfile) |
| Build, start, wait until healthy, report memory | [deploy/deploy.sh](../deploy/deploy.sh) |
| Demo organization | [deploy/seed-demo.sh](../deploy/seed-demo.sh) |
| Larkfield Software, the organization of the 10-minute demo (L-32) | `scripts/demo-data.sh --vm`, script in [demo-script.md](demo-script.md) |
| Auto-deploy | [.github/workflows/deploy-demo.yml](../.github/workflows/deploy-demo.yml) |
| Security scan after each deploy (OWASP ZAP baseline, L-31) | [.github/workflows/zap-baseline.yml](../.github/workflows/zap-baseline.yml), triage in [security-scans.md](security-scans.md) |

The Render and Supabase staging setup ([staging-deploy.md](staging-deploy.md), L-8) stays as it is. It has no worker.

Use the migration runbook to verify PostgreSQL revisions and recover a failed migration.
[Migration runbook](migration-runbook.md)

## Why a VM and not a free platform

The ticket expected a platform's free tier with its own auto-deploy, with an ONNX runtime as the fallback if PyTorch did not fit in about 512 MB. Measured in Docker with a 512 MB limit (`docker run -m 512m`), on 2026-12-04:

| What runs | Memory | Under 512 MB |
|---|---|---|
| API (`import app.main`) | 222 MB resident | Fits |
| Worker without embeddings (spaCy loaded) | 302 MB resident | Fits |
| Worker with PyTorch, before the model | 491 MB resident | **Killed while loading the model** |
| Full-precision ONNX model, alone | 1.0 to 1.3 GB in the container | No |
| int8 ONNX model with the SentencePiece tokenizer, alone | 355 MB, 532 MB peak | Barely, and not next to the rest of the worker (565 MB, 743 MB peak) |

- **The `tokenizers` library alone takes about 280 MB** to load this model's `tokenizer.json`, because of its 250,000-word vocabulary. The same tokenizer as a SentencePiece file takes about 60 MB, and gave identical token IDs on all 124 test texts.
- **Only int8 fits, and it changes the embeddings:** cosine with the current ones 0.990 at the lowest and 0.996 on average, over 124 CV and job texts. That would be a new embedding version: re-embed everything, then rerun the L-15 quality and L-24 fairness checks. Full-precision ONNX matches PyTorch exactly (cosine 1.000), but needs about 1 GB. **Decision: keep the exact model**, so stored embeddings, `model_version` and every evaluation stay valid.
- **No free platform fits that.** Render's free tier has no background workers and gives 512 MB. Koyeb gives one 512 MB instance. Fly.io and Railway no longer have a lasting free tier. Hugging Face now needs a PRO plan to create Docker Spaces. The worker also has to read the CV files the API saves, so a separate worker instance would need shared object storage. Sources, checked 2026-12-04: [Render free tier](https://render.com/docs/free), [Hugging Face Spaces overview](https://huggingface.co/docs/hub/en/spaces-overview).
- **Oracle's Always Free ARM VM** has the memory, a persistent disk, and never sleeps. Since June 2026 it is reportedly 2 OCPU and 12 GB for free-tier accounts, down from 4 OCPU and 24 GB ([InfoQ](https://infoq.com/news/2026/07/oracle-cloud-free-tier-limits/); check [Oracle's page](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier.htm)). The stack needs under 2 GB, so either size works. The cost is that we run the VM ourselves, and auto-deploy is our GitHub Action rather than a platform feature.

## How it fits together

```mermaid
flowchart LR
    B([Browser]) -->|HTTPS 443| C[Caddy]
    C -->|/api/*, /health| A[API]
    C -->|everything else| W[Web]
    A --> P[(Postgres + pgvector)]
    A --> R[(Redis)]
    R --> K[Worker + model]
    K --> P
    A --- V[(CV files volume)]
    K --- V
```

- **One origin.** Caddy serves the web app and the API on the same domain, so the session cookies are first-party (`SameSite=Lax; Secure; HttpOnly`) and no CORS is needed. The web app is built with `NEXT_PUBLIC_MOCK_API=false` and `NEXT_PUBLIC_API_URL=https://<domain>/api/v1`.
- **HTTPS.** Caddy gets and renews a Let's Encrypt certificate for the domain, redirects HTTP to HTTPS (308), and sends `Strict-Transport-Security`.
- **Client IPs.** Only Caddy can reach the API. The API trusts Caddy's `X-Forwarded-For` (`FORWARDED_ALLOW_IPS`), so rate limits count real clients. Caddy replaces any `X-Forwarded-For` a client sends.
- **The model is in the worker image** (`embedding-worker-model` in [api/Dockerfile](../api/Dockerfile)): the pinned `intfloat/multilingual-e5-small` revision from `weights.yaml`, CPU-only PyTorch. The worker loads it at start-up and logs its memory before and after (`app/core/memory.py`). The first job therefore doesn't pay for it, and the log shows what the model costs.
- **Only Caddy is exposed** (ports 80 and 443). Postgres, Redis, the API and the web server are reachable only on the Compose network.

## Health checks

| Service | Check | Healthy when |
|---|---|---|
| Postgres | `pg_isready` | Accepting connections |
| Redis | `redis-cli ping` | Answers |
| API | `curl /health` | Migrations applied and serving (`start-staging.sh` migrates first) |
| Worker | `arq --check` | Its health key in Redis is fresh: refreshed every 60 s, removed on a clean stop, so a restart is not reported healthy early |
| Web | `wget /` | The Next.js server answers |
| Caddy | Starts only after the API and the web app are healthy | |

`deploy.sh` waits for all of them (`docker compose up --wait`) and fails the deploy if one isn't healthy within 10 minutes. The GitHub Action then checks from outside, over HTTPS: `/health` returns `"status":"healthy"` and `"environment":"demo"`, `/` and `/login` return 200, and plain HTTP returns a 308 redirect.

## Secrets

None are in the repository. `git grep` finds no passwords, keys or connection strings with credentials in it.

| Secret | Where it lives |
|---|---|
| Postgres owner and app-role passwords, `SECRET_KEY`, the demo users' password | `deploy/.env` on the VM only, created by `deploy.sh init` with `openssl rand`, mode 600. `.env` is git-ignored |
| SSH key for deploying, VM host key, user and host | GitHub repository secrets `DEMO_SSH_KEY`, `DEMO_SSH_KNOWN_HOSTS`, `DEMO_SSH_USER`, `DEMO_SSH_HOST` |
| Domain (not secret) | GitHub repository variable `DEMO_DOMAIN`. The deploy job is skipped while it is unset |

The demo users' password is not `DevOnly123!`. `seed.py` and `seed_applications.py` read `DEMO_PASSWORD` and fall back to the dev password only when it is unset.

## One-time setup

1. **VM.** In Oracle Cloud, create an Always Free instance: shape *VM.Standard.A1.Flex* (ARM), 2 OCPU and 12 GB (or what the free tier allows), Ubuntu 24.04, with your SSH public key. Free ARM capacity is sometimes unavailable in a region; retrying later or picking another availability domain usually works.
2. **Network.** In the VCN's security list, add ingress rules for TCP 80 and 443 (and UDP 443 for HTTP/3) from `0.0.0.0/0`. Oracle's Ubuntu images also block these ports in iptables. On the VM:
   ```bash
   sudo iptables -I INPUT 6 -p tcp -m multiport --dports 80,443 -m state --state NEW -j ACCEPT
   sudo iptables -I INPUT 6 -p udp --dport 443 -j ACCEPT
   sudo netfilter-persistent save
   ```
3. **Domain.** Point a domain or a free subdomain (for example from DuckDNS) at the VM's public IP with an A record. Caddy needs it to get the certificate.
4. **Docker.** Install Docker Engine and the Compose plugin from Docker's apt repository ([guide](https://docs.docker.com/engine/install/ubuntu/)), then `sudo usermod -aG docker $USER` and log in again.
5. **Code and secrets.**
   ```bash
   git clone https://github.com/<owner>/ats-scorer.git ~/ats-scorer   # a private repo needs a read-only deploy key
   cd ~/ats-scorer
   deploy/deploy.sh init demo.example.org you@example.org          # writes deploy/.env
   deploy/deploy.sh                                                  # first build: several minutes
   deploy/seed-demo.sh                                               # about 6 minutes, see below
   ```
6. **Auto-deploy.** Make a key pair just for deploying: `ssh-keygen -t ed25519 -f demo-deploy -N ''`. Append `demo-deploy.pub` to `~/.ssh/authorized_keys` on the VM. In GitHub, *Settings > Secrets and variables > Actions*, add these secrets:
   - `DEMO_SSH_KEY`: the private key
   - `DEMO_SSH_HOST`: the VM's IP or domain
   - `DEMO_SSH_USER`: `ubuntu`
   - `DEMO_SSH_KNOWN_HOSTS`: the output of `ssh-keyscan <host>`, after checking the fingerprint against the VM's console

   Then add the variable `DEMO_DOMAIN`. From then on, every push to `main` runs [deploy-demo.yml](../.github/workflows/deploy-demo.yml). It checks out the pushed commit on the VM, runs `deploy/deploy.sh`, and checks the site over HTTPS.

**Rollback:** run the workflow by hand (*Run workflow*) on an older commit, or on the VM run `git checkout --detach <sha> && deploy/deploy.sh`. Data is in Docker volumes, and a deploy never removes them.

## The demo organization

`deploy/seed-demo.sh` follows the usual steps:

1. It generates the synthetic data with the generator's pinned packages. The files are byte-identical to a local `make seed`.
2. It creates the demo org, `admin@demo.com`, `recruiter@demo.com` and 20 jobs.
3. It uploads 100 CVs through the API, so the worker extracts, parses, embeds and scores them like a real upload.

Result on 2026-12-04: 100 candidates, 500 applications, all 500 current scores with the embedding component and one `model_version` (`hybrid-1.2.0+w.c754da5b.e.4369349b.t.fef65952`). Nothing is left unscored or in manual review.

- **Demo data banner (F-29).** The web image is built with `NEXT_PUBLIC_DEMO_DATA=true` (`deploy/compose.yaml`), so every page carries a slim "Demo data" strip saying the data is synthetic. It is a build argument, like the API URL: a different organization needs a rebuild without it. The mock API always shows the strip.
- **Upload limit.** It takes about 6 minutes, mostly waiting out the per-user upload limit (15 per minute). The seed script now waits when the API answers 429.
- **Confidence threshold.** The demo sets `CV_REVIEW_CONFIDENCE_THRESHOLD=0.5`, because at the default 0.75 every synthetic CV needs review ([.env.example](../.env.example)). This is for synthetic demo CVs only.

## Measurements

Measured on 2026-12-04 with this exact stack and `DOMAIN=localhost`, on an Apple silicon Mac in Docker Desktop (arm64, 10 CPUs, 8 GB for Docker). The VM is arm64 too, so the images are the same, but its 2 OCPUs are slower: expect longer builds and model loading there. The VM's own numbers are printed by `deploy.sh` on every deploy, and belong in the last table.

**Memory**, from `docker stats` and the worker's start-up log. The peak column is the container's `memory.peak` since start, which includes reclaimable file cache.

| Service | After start | After seeding 100 CVs | Peak | Limit |
|---|---|---|---|---|
| Worker | 811 to 836 MiB | 1.21 GiB | 1,730 MB | 3 GB |
| API | 178 to 215 MiB | 185 MiB | 589 MB | 1 GB |
| Postgres | 37 to 44 MiB | 61 MiB | 122 MB | 1 GB |
| Web (Next.js) | 33 to 34 MiB | 40 MiB | 47 MB | 512 MB |
| Redis | 5 to 20 MiB | 6 MiB | 20 MB | 256 MB |
| Caddy | 16 to 19 MiB | 20 MiB | 27 MB | 256 MB |

The worker's own log on each start: resident 441 to 443 MB before the model, 913 to 936 MB after it (peak about 1,004 MB), with the model loaded in 1.9 to 2.0 s. The whole stack needs about 1.1 GB idle and under 2 GB while processing CVs.

**Cold start.** On a VM nothing sleeps, so "cold start" means a restart of the stack (after a reboot or a deploy), not a first request after idling. On Render's free plan, by contrast, a service sleeps after 15 minutes without traffic.

| What | Time |
|---|---|
| Stop everything, start again, until every service is healthy (two runs) | 23.1 s |
| Redeploy after a worker code change: build (cached layers), then start until healthy | 92 s + 15 s |
| Worker: model loading at start-up | 1.9 to 2.0 s |
| First requests after the restart: `/health`, `/`, `/login` | 12 to 29 ms each |
| First sign-in (Argon2 hash check) | 102 to 108 ms |
| First ranked list of a job (23 candidates) | 17 to 21 ms, then 12 ms |
| Seeding the demo org (100 CVs, rate-limited) | 6 min 22 s |

**On the VM.** Copy these from the first deploy's log: the `== Ready` line, `== Memory` and `== Worker start-up`.

| What | Time or size |
|---|---|
| First build (no cache) | *to fill in* |
| Start to healthy | *to fill in* |
| Worker model loading, worker memory | *to fill in* |

## Limits and follow-ups

- **One VM, no backups.** The data is synthetic, and `seed-demo.sh` can rebuild it. Oracle may reclaim Always Free instances that stay idle for a long time, so check its current rules.
- **Anyone can register an organization** (`/register` is public), and so could upload a real CV to the demo. The privacy checklist allows only synthetic or consented data (§7). Share the URL with reviewers rather than publicly, or add a switch that turns registration off for the demo (not built).
- **The 20-second cron jobs run about once a minute.** Arq keeps a cron job's in-progress key for 60 s after it finishes (`keep_cronjob_progress`), so `embed_pending`, `rescore_pending` and `purge_candidate_files` start up to a minute late. This also happens in development. A new CV is therefore embedded and rescored within about a minute, not 20 s.
- **Fonts are fetched at build time.** The web build downloads Geist from Google Fonts, so the build fails without network access. It worked on CI and should on the VM. In Docker Desktop on macOS the build container could not resolve `fonts.googleapis.com`, so the local test above pinned those hosts for the build. Self-hosting the font with `next/font/local` would remove this dependency.
- **No int8 model.** If the demo ever has to run in 512 MB, the measurements above show the way: SentencePiece instead of `tokenizers`, int8 ONNX in its own process, a new embedding version, and the L-15 and L-24 checks rerun.
