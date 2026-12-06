#!/usr/bin/env bash
# pip-audit for one of the Python dependency sets (L-31). Triage: docs/security-scans.md
#
#   .github/security/pip-audit.sh api|worker|ml|synthetic
#
# Needs pip and pip-audit on PATH. The requirements are ranges (>=), so this first resolves them
# the way a fresh install (and the next image build) would today, with `pip install --dry-run`
# (nothing is installed), then audits exactly those versions. Advisories listed in
# pip-audit-ignore.txt are skipped; any other one fails.
set -euo pipefail

target=${1:?usage: pip-audit.sh api|worker|ml|synthetic}
here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/../.." && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

resolve() {
  pip install --dry-run --ignore-installed --quiet --report "$work/report.json" "$@"
}

case "$target" in
  # The API image and the api CI job (requirements-dev.txt includes requirements.txt and ml/).
  api) (cd "$root/api" && resolve -r requirements-dev.txt) ;;
  # The worker image: the API's runtime dependencies plus PyTorch and sentence-transformers.
  worker) (cd "$root/api" && resolve -r requirements.txt -e "../ml[embeddings]") ;;
  # The ml CI job, the evaluation, fairness and ranker experiments.
  ml) (cd "$root/ml" && resolve -e ".[dev]") ;;
  # The synthetic data generator, which seed-demo.sh runs on the demo VM.
  synthetic) (cd "$root/ml/synthetic" && resolve -r requirements.txt) ;;
  *)
    echo "unknown target: $target" >&2
    exit 2
    ;;
esac

# Pin what was resolved. Only packages from PyPI: the local ml package and the spaCy model wheel
# (downloaded from GitHub) are not in the advisory database.
python - "$work/report.json" >"$work/pins.txt" <<'EOF'
import json
import sys

for item in json.load(open(sys.argv[1]))["install"]:
    if "files.pythonhosted.org" in item.get("download_info", {}).get("url", ""):
        meta = item["metadata"]
        print(f"{meta['name']}=={meta['version']}")
EOF
echo "$target: $(wc -l <"$work/pins.txt" | tr -d ' ') packages resolved"

audit_args=(-r "$work/pins.txt" --no-deps --disable-pip --progress-spinner off --desc on)
while read -r id _; do
  audit_args+=(--ignore-vuln "$id")
done < <(grep -Ev '^\s*(#|$)' "$here/pip-audit-ignore.txt")

pip-audit "${audit_args[@]}"
