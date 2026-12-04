#!/usr/bin/env bash
# Demo deploy (L-30). Run on the VM from the repository checkout.
#
#   deploy/deploy.sh init <domain> <acme-email>   once: writes deploy/.env with new secrets
#   deploy/deploy.sh                              build, start, wait until healthy, report
#
# The GitHub workflow .github/workflows/deploy-demo.yml runs the second form on every push to
# main. Secrets exist only in deploy/.env on the VM. Guide: docs/demo-deploy.md
set -euo pipefail
cd "$(dirname "$0")"

compose() { docker compose --env-file .env -f compose.yaml "$@"; }
secret() { openssl rand -hex 32; }

if [ "${1:-}" = "init" ]; then
  domain="${2:?usage: deploy.sh init <domain> <acme-email>}"
  email="${3:?usage: deploy.sh init <domain> <acme-email>}"
  if [ -e .env ]; then
    echo "deploy/.env exists already; edit it by hand or delete it first." >&2
    exit 1
  fi
  umask 077
  cat > .env <<EOF
# Demo deploy secrets (L-30). Made by deploy.sh init; never commit this file.
DOMAIN=$domain
ACME_EMAIL=$email
POSTGRES_PASSWORD=$(secret)
POSTGRES_APP_PASSWORD=$(secret)
SECRET_KEY=$(secret)
# Password of admin@demo.com and recruiter@demo.com, set by deploy/seed-demo.sh.
DEMO_PASSWORD=$(openssl rand -base64 18 | tr -d '/+=')
EOF
  echo "Wrote deploy/.env for $domain. Next: deploy/deploy.sh"
  exit 0
fi

[ -f .env ] || { echo "No deploy/.env: run deploy/deploy.sh init <domain> <email> first." >&2; exit 1; }

started=$(date +%s)
echo "== Building images ($(git rev-parse --short HEAD))"
compose build --pull
built=$(date +%s)

echo "== Starting the stack and waiting until every service is healthy"
compose up -d --remove-orphans --wait --wait-timeout 600
ready=$(date +%s)

echo "== Ready: build $((built - started)) s, start to healthy $((ready - built)) s"
compose ps --format 'table {{.Service}}\t{{.Status}}'
echo "== Memory"
docker stats --no-stream --format 'table {{.Name}}\t{{.MemUsage}}\t{{.CPUPerc}}' \
  $(compose ps -q)
echo "== Worker start-up"
compose logs --no-log-prefix worker 2>/dev/null \
  | grep -E 'Worker memory|Embedding model loaded|embeddings are off' | tail -n 3 || true

docker image prune -f > /dev/null
