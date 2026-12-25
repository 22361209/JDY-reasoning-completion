#!/usr/bin/env bash
set -euo pipefail
export BLD_DB_PASSWORD="${BLD_DB_PASSWORD-${JDY_DB_PASSWORD-}}"
export BLD_INIT_DB_PASSWORD="${BLD_INIT_DB_PASSWORD-${JDY_INIT_DB_PASSWORD-}}"
export BLD_MAINTENANCE_DB_PASSWORD="${BLD_MAINTENANCE_DB_PASSWORD-${JDY_MAINTENANCE_DB_PASSWORD-}}"
export BLD_TENANT_CREDENTIAL_KEY="${BLD_TENANT_CREDENTIAL_KEY-${JDY_TENANT_CREDENTIAL_KEY-}}"
export BLD_PRODUCTION_PREVIEW_KEY="${BLD_PRODUCTION_PREVIEW_KEY-${JDY_PRODUCTION_PREVIEW_KEY-}}"
export BLD_BOOTSTRAP_ADMIN="${BLD_BOOTSTRAP_ADMIN-${JDY_BOOTSTRAP_ADMIN-}}"
export BLD_BOOTSTRAP_PASSWORD="${BLD_BOOTSTRAP_PASSWORD-${JDY_BOOTSTRAP_PASSWORD-}}"
: "${BLD_INIT_DB_PASSWORD:?}" "${BLD_MAINTENANCE_DB_PASSWORD:?}" "${BLD_TENANT_CREDENTIAL_KEY:?}" "${BLD_PRODUCTION_PREVIEW_KEY:?}"
export BLD_MAINTENANCE_DB_USERNAME=erp_maintenance

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BACKEND_DIR="$ROOT_DIR/backend"
FRONTEND_DIR="$ROOT_DIR/frontend"
LOG_DIR="$ROOT_DIR/verification/logs"
BACKEND_LOG="$LOG_DIR/backend-dev-live.log"
FRONTEND_LOG="$LOG_DIR/frontend-dev-live.log"
BACKEND_PID_FILE="$LOG_DIR/backend-dev.pid"
FRONTEND_PID_FILE="$LOG_DIR/frontend-dev.pid"
BACKEND_SESSION="bld-erp-backend"
FRONTEND_SESSION="bld-erp-frontend"
FRONTEND_URL="http://127.0.0.1:5173/"
BACKEND_HEALTH_URL="http://127.0.0.1:8080/actuator/health"
BACKEND_SYSTEM_HEALTH_URL="http://127.0.0.1:8080/api/system/health"
BACKEND_PROFILE="local"
TEST_ADJUSTMENT_ACCOUNT_SETS="BLD-TEST"
ISOLATED_RUNTIME=false
ISOLATED_RUNTIME_STATE="$ROOT_DIR/verification/a207/isolated-runtime-state.json"
ISOLATED_APPLICATION_STATE="$ROOT_DIR/verification/a207/application-state.json"

if [[ "$#" -gt 1 ]] || { [[ "$#" -eq 1 ]] && [[ "$1" != "--isolated" ]]; }; then
  printf 'Usage: %s [--isolated]\n' "$0" >&2
  exit 64
fi
BLD_DB_PASSWORD="${BLD_DB_PASSWORD:-}"
if [[ -z "${BLD_DB_PASSWORD//[[:space:]]/}" ]]; then
  printf 'Set BLD_DB_PASSWORD in your private environment (see README.md).\n' >&2
  exit 64
fi
if [[ "${1:-}" == "--isolated" ]]; then
  ISOLATED_RUNTIME=true
  # The isolated containers use the canonical regression ports with fresh volumes.
  # Do not inherit a developer shell's connection to another database.
  export BLD_DB_URL="jdbc:postgresql://127.0.0.1:5432/erp_platform"
  export BLD_DB_USERNAME="erp_platform_runtime"
  export BLD_REDIS_HOST="127.0.0.1" BLD_REDIS_PORT="6379"
  export BLD_SERVER_PORT="8080" BLD_WEB_PORT="5173"
  export BLD_API_BASE="http://127.0.0.1:8080"
fi

source "$ROOT_DIR/scripts/java-env.sh"
source "$ROOT_DIR/scripts/dev-process-identity.sh"

mkdir -p "$LOG_DIR"

BACKEND_BUILD_FINGERPRINT=""

log() {
  printf '[dev-up] %s\n' "$*"
}

port_listening() {
  lsof -nP -iTCP:"$1" -sTCP:LISTEN >/dev/null 2>&1
}

listening_pid() {
  lsof -tiTCP:"$1" -sTCP:LISTEN 2>/dev/null | head -n 1
}

wait_for_url() {
  local url="$1"
  local label="$2"
  local attempts="${3:-40}"
  local delay="${4:-1}"

  for ((i = 1; i <= attempts; i += 1)); do
    if curl -fsS --max-time 3 "$url" >/dev/null 2>&1; then
      log "$label is ready"
      return 0
    fi
    sleep "$delay"
  done

  log "$label did not become ready: $url"
  return 1
}

test_adjustment_capability_ready() {
  curl -fsS --max-time 3 "$BACKEND_SYSTEM_HEALTH_URL" 2>/dev/null \
    | grep -Eq '"testInventoryAdjustmentApi"[[:space:]]*:[[:space:]]*true'
}

backend_build_identity_ready() {
  [[ -n "$BACKEND_BUILD_FINGERPRINT" ]] || return 1
  curl -fsS --max-time 3 "$BACKEND_SYSTEM_HEALTH_URL" 2>/dev/null \
    | grep -Eq '"devBuildFingerprint"[[:space:]]*:[[:space:]]*"'"$BACKEND_BUILD_FINGERPRINT"'"'
}

wait_for_backend_build_identity() {
  local attempts="${1:-40}"
  local delay="${2:-1}"

  for ((i = 1; i <= attempts; i += 1)); do
    if backend_build_identity_ready; then
      log "backend build identity is current (${BACKEND_BUILD_FINGERPRINT:0:12})"
      return 0
    fi
    sleep "$delay"
  done

  log "backend is reachable but its build identity does not match this workspace (${BACKEND_BUILD_FINGERPRINT:0:12})"
  return 1
}

wait_for_test_adjustment_capability() {
  local attempts="${1:-40}"
  local delay="${2:-1}"

  for ((i = 1; i <= attempts; i += 1)); do
    if test_adjustment_capability_ready; then
      log "controlled BLD-TEST inventory fixture capability is ready"
      return 0
    fi
    sleep "$delay"
  done

  log "backend is reachable but controlled BLD-TEST inventory fixture capability is unavailable"
  return 1
}

pid_alive() {
  local pid_file="$1"
  [[ -f "$pid_file" ]] || return 1
  local pid
  pid="$(cat "$pid_file" 2>/dev/null || true)"
  [[ -n "$pid" ]] && kill -0 "$pid" >/dev/null 2>&1
}

screen_available() {
  command -v screen >/dev/null 2>&1
}

screen_running() {
  local session="$1"
  screen_available && screen -ls 2>/dev/null | grep -q "[.]${session}[[:space:]]"
}

start_screen_session() {
  local session="$1"
  local command="$2"
  screen -S "$session" -X quit >/dev/null 2>&1 || true
  screen -dmS "$session" bash -lc "$command"
}

ensure_docker_deps() {
  if ! command -v docker >/dev/null 2>&1; then
    log "docker command not found. Please open Docker Desktop first."
    exit 1
  fi

  if [[ "$ISOLATED_RUNTIME" == "true" ]]; then
    if [[ -e "$ISOLATED_APPLICATION_STATE" || -L "$ISOLATED_APPLICATION_STATE" ]]; then
      log "recorded isolated applications must be stopped before restarting"
      return 1
    fi
    if port_listening 8080 || port_listening 5173; then
      log "isolated startup requires free application ports; stop the recorded applications before restarting"
      return 1
    fi
    log "preparing verified isolated postgres/redis; original data volumes stay detached"
    python3 "$ROOT_DIR/scripts/erp-isolated-runtime.py" prepare
    python3 "$ROOT_DIR/scripts/erp-isolated-runtime.py" verify
    ensure_project_java
    return
  fi

  if [[ -e "$ISOLATED_APPLICATION_STATE" || -L "$ISOLATED_APPLICATION_STATE" ]]; then
    log "isolated application ownership remains unresolved; refusing ordinary startup"
    return 1
  fi
  if [[ -e "$ISOLATED_RUNTIME_STATE" || -L "$ISOLATED_RUNTIME_STATE" ]]; then
    local isolated_phase
    isolated_phase="$(python3 "$ROOT_DIR/scripts/erp-isolated-runtime.py" status | python3 -c 'import json,sys; print(json.load(sys.stdin)["phase"])')"
    if [[ "$isolated_phase" != "restored" ]]; then
      log "an isolated runtime is registered; use --isolated or restore it before ordinary Compose startup"
      return 1
    fi
  fi

  local app_ids
  app_ids="$(docker compose -f "$ROOT_DIR/infra/docker-compose.yml" --profile apps ps -q backend frontend)" || return 1
  if [[ -n "$app_ids" ]]; then
    log "stop container applications with ./scripts/dev-container-down.sh before local startup"
    return 1
  fi
  log "starting postgres/redis if needed"
  docker compose -f "$ROOT_DIR/infra/docker-compose.yml" up -d postgres redis
}

start_backend() {
  if port_listening 8080; then
    if [[ "$ISOLATED_RUNTIME" == "true" ]]; then
      log "refusing to reuse an existing backend during isolated startup"
      return 1
    fi
    if ! backend_build_identity_ready; then
      log "backend on 8080 was not built from the current workspace sources (${BACKEND_BUILD_FINGERPRINT:0:12}); refusing to reuse it"
      return 1
    fi
    if ! test_adjustment_capability_ready; then
      log "backend on 8080 is not verified for controlled BLD-TEST fixtures; run ./scripts/dev-down.sh before retrying"
      return 1
    fi
    listening_pid 8080 > "$BACKEND_PID_FILE" || true
    log "backend already listening on 8080 with current build identity and controlled BLD-TEST fixtures enabled"
    return
  fi

  ensure_project_java

  log "starting backend; log: $BACKEND_LOG"
  if [[ "$ISOLATED_RUNTIME" == "true" ]]; then
    BLD_DEV_BUILD_FINGERPRINT="$BACKEND_BUILD_FINGERPRINT" python3 "$ROOT_DIR/scripts/isolated-app-process.py" start backend
  elif screen_available; then
    start_screen_session "$BACKEND_SESSION" "cd '$BACKEND_DIR' && exec env JAVA_HOME='$JAVA_HOME' PATH='$PATH' SPRING_PROFILES_ACTIVE='$BACKEND_PROFILE' BLD_DEV_BUILD_FINGERPRINT='$BACKEND_BUILD_FINGERPRINT' BLD_TEST_INVENTORY_ADJUSTMENT_API_ENABLED='true' BLD_TEST_INVENTORY_ADJUSTMENT_ALLOWED_ACCOUNT_SETS='$TEST_ADJUSTMENT_ACCOUNT_SETS' ./mvnw spring-boot:run > '$BACKEND_LOG' 2>&1"
    printf 'screen:%s\n' "$BACKEND_SESSION" > "$BACKEND_PID_FILE"
  else
    (
      cd "$BACKEND_DIR"
      nohup env JAVA_HOME="$JAVA_HOME" PATH="$PATH" SPRING_PROFILES_ACTIVE="$BACKEND_PROFILE" BLD_DEV_BUILD_FINGERPRINT="$BACKEND_BUILD_FINGERPRINT" BLD_TEST_INVENTORY_ADJUSTMENT_API_ENABLED=true BLD_TEST_INVENTORY_ADJUSTMENT_ALLOWED_ACCOUNT_SETS="$TEST_ADJUSTMENT_ACCOUNT_SETS" ./mvnw spring-boot:run > "$BACKEND_LOG" 2>&1 &
      printf '%s\n' "$!" > "$BACKEND_PID_FILE"
    )
  fi

  wait_for_url "$BACKEND_HEALTH_URL" "backend" 60 1
  wait_for_backend_build_identity 60 1
  wait_for_test_adjustment_capability 60 1
  sleep 2
  if [[ "$ISOLATED_RUNTIME" == "true" ]]; then
    python3 "$ROOT_DIR/scripts/isolated-app-process.py" verify backend
  fi
  listening_pid 8080 > "$BACKEND_PID_FILE" || true
  if ! port_listening 8080 && ! pid_alive "$BACKEND_PID_FILE" && ! screen_running "$BACKEND_SESSION"; then
    log "backend exited after startup; tailing log:"
    tail -n 80 "$BACKEND_LOG" || true
    return 1
  fi
}

start_frontend() {
  if port_listening 5173; then
    if [[ "$ISOLATED_RUNTIME" == "true" ]]; then
      log "refusing to reuse an existing frontend during isolated startup"
      return 1
    fi
    local pid
    local actual_cwd
    pid="$(listening_pid 5173)"
    if [[ -z "$pid" ]] || ! bld_process_cwd_belongs_to "$pid" "$FRONTEND_DIR"; then
      actual_cwd="$(bld_pid_working_directory "$pid" 2>/dev/null || printf '<unavailable>')"
      log "frontend on 5173 belongs to pid ${pid:-<unknown>} with cwd $actual_cwd; expected $FRONTEND_DIR; refusing to reuse it"
      return 1
    fi
    printf '%s\n' "$pid" > "$FRONTEND_PID_FILE"
    log "frontend already listening on 5173 from the current frontend workspace"
    return
  fi

  log "starting frontend; log: $FRONTEND_LOG"
  if [[ "$ISOLATED_RUNTIME" == "true" ]]; then
    BLD_DEV_BUILD_FINGERPRINT="$BACKEND_BUILD_FINGERPRINT" python3 "$ROOT_DIR/scripts/isolated-app-process.py" start frontend
  elif screen_available; then
    start_screen_session "$FRONTEND_SESSION" "cd '$FRONTEND_DIR' && exec npm run dev -- --host 127.0.0.1 --port 5173 > '$FRONTEND_LOG' 2>&1"
    printf 'screen:%s\n' "$FRONTEND_SESSION" > "$FRONTEND_PID_FILE"
  else
    (
      cd "$FRONTEND_DIR"
      nohup npm run dev -- --host 127.0.0.1 --port 5173 > "$FRONTEND_LOG" 2>&1 &
      printf '%s\n' "$!" > "$FRONTEND_PID_FILE"
    )
  fi

  wait_for_url "$FRONTEND_URL" "frontend" 40 1
  if [[ "$ISOLATED_RUNTIME" == "true" ]]; then
    python3 "$ROOT_DIR/scripts/isolated-app-process.py" verify frontend
  fi
  listening_pid 5173 > "$FRONTEND_PID_FILE" || true
}

print_summary() {
  printf '\n'
  log "ready"
  printf 'Frontend: %s\n' "$FRONTEND_URL"
  printf 'Backend:  http://127.0.0.1:8080/\n'
  printf 'Logs:     %s\n' "$LOG_DIR"
  printf 'Status:   ./scripts/dev-status.sh\n'
  if [[ "$ISOLATED_RUNTIME" == "true" ]]; then
    printf 'Stop app: ./scripts/dev-down.sh --isolated (keeps verified test containers)\n'
  else
    printf 'Stop:     ./scripts/dev-down.sh\n'
  fi
}

BACKEND_BUILD_FINGERPRINT="$(bld_backend_build_fingerprint "$ROOT_DIR" "$BACKEND_DIR")"
[[ "${#BACKEND_BUILD_FINGERPRINT}" -eq 64 && "$BACKEND_BUILD_FINGERPRINT" != *[!0-9a-f]* ]] || {
  log "could not calculate a valid backend build identity"
  exit 1
}

ensure_docker_deps
start_backend
unset BLD_INIT_DB_PASSWORD BLD_MAINTENANCE_DB_PASSWORD BLD_TENANT_CREDENTIAL_KEY BLD_PRODUCTION_PREVIEW_KEY BLD_BOOTSTRAP_PASSWORD BLD_DB_PASSWORD BLD_REGRESSION_ADMIN_PASSWORD
unset JDY_INIT_DB_PASSWORD JDY_MAINTENANCE_DB_PASSWORD JDY_TENANT_CREDENTIAL_KEY JDY_PRODUCTION_PREVIEW_KEY JDY_BOOTSTRAP_PASSWORD JDY_DB_PASSWORD JDY_REGRESSION_ADMIN_PASSWORD
start_frontend
print_summary
