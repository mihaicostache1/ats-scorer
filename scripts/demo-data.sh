#!/usr/bin/env bash
# Build the L-32 demo organization, Larkfield Software (docs/demo-script.md). Safe to rerun.
#
#   make demo-data                 the local Docker Compose stack (docker-compose.yml)
#   scripts/demo-data.sh --vm      the demo VM (L-30), from its repo checkout
#
# 1. Generates 300 synthetic CVs and the jobs (L-5, seed 42) into ml/synthetic/output/demo.
# 2. Runs api/scripts/demo_data.py in a one-off API container, next to a private copy of the
#    API on loopback. That copy lifts the upload rate limit, so 300 uploads don't wait 20
#    minutes. The worker of the running stack parses, embeds and scores the CVs.
set -euo pipefail

repo="$(cd "$(dirname "$0")/.." && pwd)"
cd "$repo"
die() { echo "$*" >&2; exit 1; }

if [ "${1:-}" = "--vm" ]; then
  [ -f deploy/.env ] || die "No deploy/.env: run deploy/deploy.sh init first."
  compose=(docker compose --env-file deploy/.env -f deploy/compose.yaml)
  password="$(sed -n 's/^DEMO_PASSWORD=//p' deploy/.env)"
  [ -n "$password" ] || die "DEMO_PASSWORD is missing from deploy/.env."
  url="https://$(sed -n 's/^DOMAIN=//p' deploy/.env)"
  # The hosted API checks that writes come from its public origin.
  origin="$url"
  # The private copy speaks plain HTTP on loopback, which a hosted ENVIRONMENT refuses (it
  # requires secure cookies). The public API is not touched and keeps its settings.
  private_env=(-e ENVIRONMENT=development -e COOKIE_SECURE=false)
  password_hint="the DEMO_PASSWORD in deploy/.env"
else
  compose=(docker compose)
  password="${DEMO_PASSWORD:-DevOnly123!}"
  url="http://localhost:3000"
  origin="http://127.0.0.1:8001"
  private_env=(-e COOKIE_SECURE=false)
  password_hint="$password"
fi

echo "== Checking the stack"
running="$("${compose[@]}" ps --services --status running)"
for service in postgres redis worker; do
  if ! grep -qx "$service" <<<"$running"; then
    [ "${1:-}" = "--vm" ] &&
      die "The demo stack (deploy/compose.yaml) is not running here. Run --vm on the demo VM, over SSH."
    die "The $service service is not running. Start the stack first (docs/demo-script.md, Setup)."
  fi
done
if "${compose[@]}" ps --services --status restarting | grep -qx worker; then
  die "The worker keeps restarting. Its log says why: ${compose[*]} logs --tail 20 worker
(docs/demo-script.md, Troubleshooting the setup)."
fi
# At the default 0.75 every synthetic CV needs review and nothing is ranked (.env.example).
threshold="$("${compose[@]}" exec -T worker printenv CV_REVIEW_CONFIDENCE_THRESHOLD)" ||
  die "Couldn't read the worker's settings. Check it with: ${compose[*]} ps"
awk -v t="${threshold:-0.75}" 'BEGIN { exit !(t <= 0.5) }' ||
  die "The worker's CV_REVIEW_CONFIDENCE_THRESHOLD is ${threshold:-0.75}. Set it to 0.5 in .env,
then restart the worker (docker compose up -d worker) and run this again."

echo "== Synthetic data: 300 CVs, 20 jobs (seed 42)"
data="ml/synthetic/output/demo"
# Regenerate data made by an older generator too: before 1.0.1 several CVs shared a phone number,
# which made a third of the candidates show "Possible duplicate".
if ! grep -q '"cvs": 300' "$data/manifest.json" 2>/dev/null ||
  ! grep -q '"generator_version": "1.0.1"' "$data/manifest.json"; then
  docker run --rm -v "$repo/ml/synthetic:/work" -w /work python:3.11-slim sh -c \
    "pip install --quiet --root-user-action=ignore -r requirements.txt \
     && python generate.py --seed 42 --cvs 300 --jobs 20 --out output/demo"
else
  echo "Already generated: $data"
fi

echo "== Larkfield Software (a few minutes: the worker parses and scores 300 CVs)"
"${compose[@]}" run --rm --no-deps -T \
  -e DEMO_PASSWORD="$password" \
  -e DEMO_ORIGIN="$origin" \
  -e UPLOAD_USER_RATE_LIMIT=10000/minute \
  -e UPLOAD_IP_RATE_LIMIT=10000/minute \
  "${private_env[@]}" \
  -v "$repo/api/scripts:/app/api/scripts:ro" \
  -v "$repo/$data:/app/ml/synthetic/output/demo:ro" \
  -v "$repo/ml/evaluation/results:/app/ml/evaluation/results:ro" \
  api sh -c '
    set -e
    alembic upgrade head
    uvicorn app.main:app --host 127.0.0.1 --port 8001 --log-level warning &
    for _ in $(seq 60); do curl -fs http://127.0.0.1:8001/health > /dev/null && break; sleep 1; done
    python -m scripts.demo_data --api http://127.0.0.1:8001/api/v1 --origin "$DEMO_ORIGIN" \
      --data /app/ml/synthetic/output/demo'

echo
echo "== Ready. Open $url and sign in with the password $password_hint."
