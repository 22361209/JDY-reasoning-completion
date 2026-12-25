#!/usr/bin/env bash
set -euo pipefail
export BLD_DB_PASSWORD="${BLD_DB_PASSWORD-${JDY_DB_PASSWORD-}}"
export BLD_INIT_DB_PASSWORD="${BLD_INIT_DB_PASSWORD-${JDY_INIT_DB_PASSWORD-}}"
export BLD_MAINTENANCE_DB_PASSWORD="${BLD_MAINTENANCE_DB_PASSWORD-${JDY_MAINTENANCE_DB_PASSWORD-}}"
export BLD_TENANT_CREDENTIAL_KEY="${BLD_TENANT_CREDENTIAL_KEY-${JDY_TENANT_CREDENTIAL_KEY-}}"
export BLD_PRODUCTION_PREVIEW_KEY="${BLD_PRODUCTION_PREVIEW_KEY-${JDY_PRODUCTION_PREVIEW_KEY-}}"
export BLD_BOOTSTRAP_ADMIN="${BLD_BOOTSTRAP_ADMIN-${JDY_BOOTSTRAP_ADMIN-}}"
export BLD_BOOTSTRAP_PASSWORD="${BLD_BOOTSTRAP_PASSWORD-${JDY_BOOTSTRAP_PASSWORD-}}"
: "${BLD_PRODUCTION_PREVIEW_KEY:?BLD_PRODUCTION_PREVIEW_KEY must be set}"
: "${BLD_INIT_DB_PASSWORD:?}" "${BLD_MAINTENANCE_DB_PASSWORD:?}" "${BLD_TENANT_CREDENTIAL_KEY:?}"
export BLD_MAINTENANCE_DB_USERNAME=erp_maintenance

if [[ -z "${BLD_DB_PASSWORD:-}" || ! "$BLD_DB_PASSWORD" =~ [^[:space:]] ]]; then
  printf 'Set BLD_DB_PASSWORD in your private environment.\n' >&2
  exit 1
fi

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
COMPOSE_FILE="$ROOT_DIR/infra/docker-compose.yml"
ISOLATED_RUNTIME_STATE="$ROOT_DIR/verification/a207/isolated-runtime-state.json"
ISOLATED_APPLICATION_STATE="$ROOT_DIR/verification/a207/application-state.json"
BACKEND_SYSTEM_HEALTH_URL="http://127.0.0.1:8080/api/system/health"
FRONTEND_URL="http://127.0.0.1:5173/"

source "$ROOT_DIR/scripts/dev-process-identity.sh"

log() {
  printf '[dev-container-up] %s\n' "$*"
}

if [[ "$#" -ne 0 ]]; then
  printf 'Usage: %s\n' "$0" >&2
  exit 64
fi

if [[ -e "$ISOLATED_APPLICATION_STATE" || -L "$ISOLATED_APPLICATION_STATE" ]]; then
  log "isolated application ownership remains unresolved; refusing container startup"
  exit 1
fi
if [[ -e "$ISOLATED_RUNTIME_STATE" || -L "$ISOLATED_RUNTIME_STATE" ]]; then
  isolated_phase="$(python3 "$ROOT_DIR/scripts/erp-isolated-runtime.py" status | python3 -c 'import json,sys; print(json.load(sys.stdin)["phase"])')"
  if [[ "$isolated_phase" != "restored" ]]; then
    log "an isolated runtime is registered; restore it before ordinary Compose startup"
    exit 1
  fi
fi

if ! command -v docker >/dev/null 2>&1 || ! docker compose version >/dev/null 2>&1; then
  log "Docker CLI with Compose is required"
  exit 1
fi
if ! docker info >/dev/null 2>&1; then
  if command -v open >/dev/null 2>&1 && [[ -d /Applications/Docker.app ]]; then
    log "starting Docker Desktop"
    open -a Docker
  fi
  for ((i = 1; i <= 60; i += 1)); do
    if docker info >/dev/null 2>&1; then
      break
    fi
    sleep 1
  done
fi
if ! docker info >/dev/null 2>&1; then
  log "Docker daemon is not ready"
  exit 1
fi

export BLD_DEV_BUILD_FINGERPRINT="$(bld_backend_build_fingerprint "$ROOT_DIR" "$ROOT_DIR/backend")"
[[ "${#BLD_DEV_BUILD_FINGERPRINT}" -eq 64 && "$BLD_DEV_BUILD_FINGERPRINT" != *[!0-9a-f]* ]] || {
  log "could not calculate a valid backend build identity"
  exit 1
}

log "building and starting postgres, redis, backend and frontend"
docker compose -f "$COMPOSE_FILE" --profile apps up --build -d postgres redis backend frontend

backend_ready=false
for ((i = 1; i <= 120; i += 1)); do
  health="$(curl -fsS --max-time 3 "$BACKEND_SYSTEM_HEALTH_URL" 2>/dev/null || true)"
  if [[ "$health" == *"\"devBuildFingerprint\":\"$BLD_DEV_BUILD_FINGERPRINT\""* && "$health" == *'"testInventoryAdjustmentApi":true'* ]]; then
    backend_ready=true
    break
  fi
  sleep 1
done

frontend_ready=false
for ((i = 1; i <= 60; i += 1)); do
  if curl -fsS --max-time 3 "$FRONTEND_URL" >/dev/null 2>&1; then
    frontend_ready=true
    break
  fi
  sleep 1
done

if [[ "$backend_ready" != true || "$frontend_ready" != true ]]; then
  log "services did not become ready with the current build identity"
  docker compose -f "$COMPOSE_FILE" --profile apps ps
  exit 1
fi

log "ready with backend build ${BLD_DEV_BUILD_FINGERPRINT:0:12}"
printf 'Frontend: %s\n' "$FRONTEND_URL"
printf 'Backend:  http://127.0.0.1:8080/\n'
printf 'Status:   docker compose -f infra/docker-compose.yml ps\n'
printf 'Stop:     ./scripts/dev-container-down.sh\n'
