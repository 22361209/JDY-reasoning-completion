#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
unset PYTHONPATH PYTHONINSPECT PYTHONUSERBASE
python3 -B "$ROOT_DIR/scripts/test_filter.py" "$@"
source "$ROOT_DIR/scripts/java-env.sh"
ensure_project_java
exec python3 -B "$ROOT_DIR/scripts/test_catalog.py" "$@"
