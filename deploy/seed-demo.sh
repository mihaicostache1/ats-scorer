#!/usr/bin/env bash
# Seed the demo organization on the VM (L-30). Run once, after deploy/deploy.sh; safe to rerun.
#
# 1. Generates the synthetic data (L-5), with the generator's pinned packages.
# 2. Creates the demo org, admin@demo.com, recruiter@demo.com and 20 jobs (api/scripts/seed.py).
# 3. Uploads 100 synthetic CVs through the API, so the worker extracts, parses, embeds and
#    scores them as it would a recruiter's upload (api/scripts/seed_applications.py).
#
# Step 3 talks to a private copy of the API inside a one-off container, over plain HTTP, so
# the session cookie is not marked Secure there. The public API keeps COOKIE_SECURE=true.
set -euo pipefail
cd "$(dirname "$0")"
repo="$(cd .. && pwd)"
compose() { docker compose --env-file .env -f compose.yaml "$@"; }

[ -f .env ] || { echo "No deploy/.env: run deploy/deploy.sh init first." >&2; exit 1; }
demo_password="$(sed -n 's/^DEMO_PASSWORD=//p' .env)"
[ -n "$demo_password" ] || { echo "DEMO_PASSWORD is missing from deploy/.env." >&2; exit 1; }

echo "== Generating synthetic data"
if [ ! -f "$repo/ml/synthetic/output/manifest.json" ]; then
  docker run --rm -v "$repo/ml/synthetic:/work" -w /work python:3.11-slim sh -c \
    "pip install --quiet --root-user-action=ignore -r requirements.txt \
     && python generate.py --seed 42 --cvs 100 --jobs 20 --out output"
fi

data=(-v "$repo/ml/synthetic/output:/app/ml/synthetic/output:ro")

echo "== Demo organization, users and jobs"
compose run --rm --no-deps -e DEMO_PASSWORD="$demo_password" "${data[@]}" api \
  python -m scripts.seed

echo "== Candidates, CVs and scored applications (a few minutes)"
compose run --rm --no-deps -e DEMO_PASSWORD="$demo_password" -e COOKIE_SECURE=false \
  "${data[@]}" api sh -c '
    uvicorn app.main:app --host 127.0.0.1 --port 8001 --log-level warning &
    for _ in $(seq 30); do curl -fs http://127.0.0.1:8001/health > /dev/null && break; sleep 1; done
    python -m scripts.seed_applications --api http://127.0.0.1:8001/api/v1 \
      --data /app/ml/synthetic/output'

echo "== Done. Sign in at https://$(sed -n 's/^DOMAIN=//p' .env) as recruiter@demo.com"
echo "   with the DEMO_PASSWORD in deploy/.env."
