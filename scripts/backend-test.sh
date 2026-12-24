#!/usr/bin/env bash
set -euo pipefail

if [[ $# -ne 0 ]]; then
  echo "DBPT accepts no arguments" >&2
  exit 2
fi
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
source "$ROOT_DIR/scripts/java-env.sh"
ensure_project_java
unset PYTHONPATH PYTHONINSPECT PYTHONUSERBASE
exec python3 -B "$ROOT_DIR/scripts/test_catalog.py"
