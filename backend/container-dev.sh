#!/usr/bin/env bash
set -euo pipefail
export BLD_DB_PASSWORD="${BLD_DB_PASSWORD-${JDY_DB_PASSWORD-}}"

[[ -n "${BLD_DB_PASSWORD:-}" && "$BLD_DB_PASSWORD" =~ [^[:space:]] ]] || { echo "Set BLD_DB_PASSWORD" >&2; exit 1; }

application_pid=""
watcher_pid=""
stamp_file=""

shutdown() {
  trap - EXIT TERM INT
  if [[ -n "$stamp_file" ]]; then
    rm -f "$stamp_file"
  fi
  if [[ -n "$watcher_pid" ]]; then
    kill "$watcher_pid" >/dev/null 2>&1 || true
    wait "$watcher_pid" >/dev/null 2>&1 || true
  fi
  if [[ -n "$application_pid" ]]; then
    kill "$application_pid" >/dev/null 2>&1 || true
    wait "$application_pid" >/dev/null 2>&1 || true
  fi
}
trap shutdown EXIT TERM INT

mkdir -p /root/.m2
cp -an /opt/bld-maven/. /root/.m2/

./mvnw -Pcontainer-dev spring-boot:run &
application_pid=$!

stamp_file="$(mktemp)"
(
  while sleep 2; do
    if [[ -n "$(find src/main -type f -newer "$stamp_file" -print -quit)" ]]; then
      touch "$stamp_file"
      printf '[container-dev] source change detected; recompiling\n'
      ./mvnw -q -Pcontainer-dev compile || printf '[container-dev] compile failed; previous application remains active\n' >&2
    fi
  done
) &
watcher_pid=$!

wait -n "$application_pid" "$watcher_pid"
