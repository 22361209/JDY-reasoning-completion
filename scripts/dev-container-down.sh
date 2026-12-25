#!/usr/bin/env bash
set -euo pipefail
export BLD_DB_PASSWORD="${BLD_DB_PASSWORD-${JDY_DB_PASSWORD-}}"

if [[ -z "${BLD_DB_PASSWORD:-}" || ! "$BLD_DB_PASSWORD" =~ [^[:space:]] ]]; then
  printf 'Set BLD_DB_PASSWORD in your private environment.\n' >&2
  exit 1
fi

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
COMPOSE_FILE="$ROOT_DIR/infra/docker-compose.yml"
ISOLATED_RUNTIME_STATE="$ROOT_DIR/verification/a207/isolated-runtime-state.json"
ISOLATED_APPLICATION_STATE="$ROOT_DIR/verification/a207/application-state.json"

if [[ "$#" -ne 0 ]]; then
  printf 'Usage: %s\n' "$0" >&2
  exit 64
fi
if [[ -e "$ISOLATED_APPLICATION_STATE" || -L "$ISOLATED_APPLICATION_STATE" ]]; then
  printf '[dev-container-down] unresolved isolated applications; use ./scripts/dev-down.sh --isolated\n' >&2
  exit 1
fi
if [[ -e "$ISOLATED_RUNTIME_STATE" || -L "$ISOLATED_RUNTIME_STATE" ]]; then
  isolated_phase="$(python3 "$ROOT_DIR/scripts/erp-isolated-runtime.py" status | python3 -c 'import json,sys; print(json.load(sys.stdin)["phase"])')"
  if [[ "$isolated_phase" != "restored" ]]; then
    printf '[dev-container-down] isolated runtime active; never use ordinary Compose coordination\n' >&2
    exit 1
  fi
fi
if ! command -v docker >/dev/null 2>&1 || ! docker info >/dev/null 2>&1; then
  printf '[dev-container-down] Docker is unavailable; no Compose state changed\n' >&2
  exit 1
fi

docker compose -f "$COMPOSE_FILE" --profile apps down
printf '[dev-container-down] containers and project network removed; PostgreSQL data volume preserved\n'
