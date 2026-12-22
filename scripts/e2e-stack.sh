#!/usr/bin/env bash
# The seeded back end for the end-to-end tests (F-28): Postgres, Redis, the API and the worker in
# their own Compose project, with the L-32 demo organization (Larkfield Software) built in it.
#
#   scripts/e2e-stack.sh up      build and start the stack, then run `make demo-data` against it
#   scripts/e2e-stack.sh load    add 10,000 candidates, one job and 10,000 audit events to the demo
#                                organization (F-30; api/scripts/load_fixture.py), for large-lists.spec.ts.
#                                Takes about 40 seconds. Extra arguments go to the script (--size, --audit).
#   scripts/e2e-stack.sh down    stop it and delete its data (the dev stack is not touched)
#   scripts/e2e-stack.sh logs    follow the API and worker logs
#
# Ports (the web server for the tests is on E2E_WEB_PORT, see web/playwright.seeded.config.ts):
#   E2E_API_PORT   the API, 8000 by default. Use another one next to a dev stack on 8000.
#   E2E_WEB_PORT   the origin the API accepts, 3100 by default.
# Sign in as maya@, daniel@ or priya@larkfield.example with DEMO_PASSWORD (DevOnly123! by default).
# docker-compose.e2e.yml explains what differs from the dev stack.
set -euo pipefail

repo="$(cd "$(dirname "$0")/.." && pwd)"
cd "$repo"

export COMPOSE_PROJECT_NAME="${COMPOSE_PROJECT_NAME:-ats-e2e}"
export COMPOSE_PATH_SEPARATOR=":"
export COMPOSE_FILE="docker-compose.yml:docker-compose.e2e.yml"
# Git Bash on Windows rewrites paths such as `-w /work` in the docker commands of demo-data.sh.
export MSYS_NO_PATHCONV=1
export E2E_API_PORT="${E2E_API_PORT:-8000}"
export E2E_WEB_PORT="${E2E_WEB_PORT:-3100}"

case "${1:-}" in
  up)
    echo "== Starting the stack ($COMPOSE_PROJECT_NAME, API on port $E2E_API_PORT)"
    docker compose up -d --build --wait postgres redis api worker
    # demo-data.sh reads the same COMPOSE_* variables, so it builds the data in this stack.
    bash scripts/demo-data.sh
    echo
    echo "== The back end is ready at http://localhost:$E2E_API_PORT/api/v1"
    ;;
  load)
    shift
    docker compose exec -T api python -m scripts.load_fixture "$@"
    ;;
  down)
    docker compose down --volumes --remove-orphans
    ;;
  logs)
    docker compose logs --follow --tail 50 api worker
    ;;
  *)
    echo "usage: scripts/e2e-stack.sh up|load|down|logs" >&2
    exit 2
    ;;
esac
