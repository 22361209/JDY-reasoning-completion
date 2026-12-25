import { createHash } from "node:crypto";
import {
  closeSync,
  constants as fsConstants,
  fstatSync,
  lstatSync,
  openSync,
  readSync,
  readFileSync
} from "node:fs";
import http from "node:http";
import { homedir } from "node:os";
import path from "node:path";
import { ownedAuthTargets } from "./regression-owned-auth-context.mjs";

export const regressionDockerLeaseVersion = 2;
export const regressionDockerSocketPath = path.join(homedir(), ".docker/run/docker.sock");
export const regressionDockerHostArgument = `unix://${regressionDockerSocketPath}`;
export const regressionDockerExecutable = "/Applications/Docker.app/Contents/Resources/bin/docker";
export const regressionDockerPostgresContainer = "jdy-erp-postgres";
export const regressionDockerRedisContainer = "jdy-erp-redis";
export const regressionDockerToolPaths = Object.freeze({
  psql: "/usr/bin/psql",
  pg_dump: "/usr/bin/pg_dump",
  createdb: "/usr/bin/createdb",
  dropdb: "/usr/bin/dropdb",
  "redis-cli": "/usr/local/bin/redis-cli"
});
const regressionDockerContainerSpecifications = Object.freeze({
  [regressionDockerPostgresContainer]: Object.freeze({ image: "postgres:16", service: "postgres" }),
  [regressionDockerRedisContainer]: Object.freeze({ image: "redis:7", service: "redis" })
});

const dockerLeaseAckVersion = 2;
const dockerLeaseRoot = "/tmp/jdy-regression-owned-exec";
const maximumEngineResponseBytes = 4 * 1024 * 1024;
const cleanupWorkerCount = 8;
const cleanupIntentWorstCaseMs = 75_000;
const cleanupAcknowledgementMarginMs = 15_000;
const maximumRecoverableDockerIntents = 4_096;
const cleanupScript = String.raw`
umask 077
run_id="$1"
guard_token="$2"
lease_id="$3"
expected_tool="$4"
expected_application="$5"
lease_dir="${dockerLeaseRoot}/$run_id/$guard_token/$lease_id"
state_file="$lease_dir/state"
cancel_file="$lease_dir/cancel"
start_file="$lease_dir/start"
/usr/bin/mkdir -p "$lease_dir"
/usr/bin/chmod 700 "$lease_dir"
: > "$cancel_file"
same_identity() {
  candidate_pid="$1"
  candidate_start="$2"
  [ -r "/proc/$candidate_pid/stat" ] || return 1
  current_start=$(/usr/bin/awk '{print $22}' "/proc/$candidate_pid/stat" 2>/dev/null) || return 1
  [ "$current_start" = "$candidate_start" ] || return 1
  /usr/bin/tr '\000' '\n' < "/proc/$candidate_pid/environ" 2>/dev/null \
    | /usr/bin/grep -Fx "BLD_REGRESSION_DOCKER_LEASE=$lease_id" >/dev/null 2>&1
}
lease_process_exists() {
  for candidate_environment in /proc/[0-9]*/environ; do
    [ -r "$candidate_environment" ] || continue
    /usr/bin/tr '\000' '\n' < "$candidate_environment" 2>/dev/null \
      | /usr/bin/grep -Fx "BLD_REGRESSION_DOCKER_LEASE=$lease_id" >/dev/null 2>&1 \
      && return 0
  done
  return 1
}
mark_closed_lease() {
  wrapper_attempt=0
  while [ "$wrapper_attempt" -lt 80 ] && lease_process_exists; do
    wrapper_attempt=$((wrapper_attempt + 1))
    /usr/bin/sleep 0.05
  done
  lease_process_exists && return 1
  close_database_backend || return 1
  printf 'CLOSED||||%s\n' "$lease_id" > "$state_file.tmp" || return 1
  /usr/bin/mv "$state_file.tmp" "$state_file" || return 1
  /usr/bin/rm -f "$start_file"
}
publish_cancelled_absent_state() {
  # The cancel file is created before this helper runs. Publish with a hard-link
  # claim rather than replacing state: a wrapper that wins the race observes
  # cancel before it can release its gated tool, while a wrapper that starts
  # after this claim exits on the already-present terminal receipt.
  cancelled_tmp="$state_file.cancel.$$"
  printf 'CANCELLED||||%s\n' "$lease_id" > "$cancelled_tmp" || return 1
  if /usr/bin/ln "$cancelled_tmp" "$state_file" 2>/dev/null; then
    /usr/bin/rm -f "$cancelled_tmp" "$start_file"
    return 0
  fi
  /usr/bin/rm -f "$cancelled_tmp"
  return 1
}
close_database_backend() {
  [ -n "$expected_application" ] || return 0
  printf '%s\n' "$expected_application" \
    | /usr/bin/grep -Eq '^(a172_lock_[0-9]{10}|jdy_regression_[0-9a-f]{32})$' || return 1
  close_attempt=0
  while [ "$close_attempt" -lt 80 ]; do
    close_attempt=$((close_attempt + 1))
    PGAPPNAME=jdy_regression_cleanup /usr/bin/psql -X -v ON_ERROR_STOP=1 \
      -U jdy -d jdy_erp \
      -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE application_name = '$expected_application' AND pid <> pg_backend_pid()" \
      >/dev/null 2>&1 || return 1
    remaining=$(PGAPPNAME=jdy_regression_cleanup /usr/bin/psql -X -v ON_ERROR_STOP=1 \
      -U jdy -d jdy_erp -At \
      -c "SELECT count(*) FROM pg_stat_activity WHERE application_name = '$expected_application' AND pid <> pg_backend_pid()") || return 1
    [ "$remaining" = "0" ] && return 0
    /usr/bin/sleep 0.05
  done
  return 1
}
capture_redis_client_address() {
  redis_capture_attempt=0
  while [ "$redis_capture_attempt" -lt 40 ]; do
    redis_capture_attempt=$((redis_capture_attempt + 1))
    for descriptor in "/proc/$pid/fd/"*; do
      target=$(/usr/bin/readlink "$descriptor" 2>/dev/null) || continue
      case "$target" in
        socket:\[*\])
          socket_inode=$(printf '%s\n' "$target" | /usr/bin/awk -F'[][]' '{ print $2 }')
          ;;
        *) continue ;;
      esac
      endpoint=$(/usr/bin/awk -v socket_inode="$socket_inode" \
        '$10 == socket_inode && $3 == "0100007F:18EB" && $4 == "01" { print $2; exit }' \
        "/proc/$pid/net/tcp" 2>/dev/null) || continue
      printf '%s\n' "$endpoint" | /usr/bin/grep -Eq '^0100007F:[0-9A-F]{4}$' || continue
      port_hex=$(printf '%s\n' "$endpoint" | /usr/bin/awk -F: '{ print $2 }')
      port_decimal=$((0x$port_hex))
      [ "$port_decimal" -ge 1024 ] && [ "$port_decimal" -le 65535 ] || continue
      redis_client_address="127.0.0.1:$port_decimal"
      return 0
    done
    same_identity "$pid" "$started" || return 2
    /usr/bin/sleep 0.05
  done
  return 1
}
close_redis_client() {
  close_output=$(/usr/local/bin/redis-cli -n 0 --raw CLIENT KILL ADDR "$redis_client_address") || return 1
  [ "$close_output" = "1" ] && return 0
  same_identity "$pid" "$started" || return 0
  return 1
}
wait_for_terminal_receipt() {
  receipt_attempt=0
  while [ "$receipt_attempt" -lt 80 ]; do
    receipt_attempt=$((receipt_attempt + 1))
    IFS='|' read -r receipt_state _ _ _ receipt_lease < "$state_file" || return 1
    if { [ "$receipt_state" = "DONE" ] \
      || [ "$receipt_state" = "CANCELLED" ] \
      || [ "$receipt_state" = "CLOSED" ]; } \
      && [ "$receipt_lease" = "$lease_id" ]; then
      return 0
    fi
    /usr/bin/sleep 0.05
  done
  return 1
}
cleanup_status=0
attempt=0
while [ "$attempt" -lt 80 ]; do
  attempt=$((attempt + 1))
  if [ ! -e "$state_file" ]; then
    if [ "$attempt" -lt 80 ]; then
      /usr/bin/sleep 0.05
      continue
    fi
    # A cancel tombstone was published before this bounded wait. Atomically
    # claim the absent state as CANCELLED: a delayed wrapper either sees this
    # receipt and exits, or wins the claim race but still sees cancel before its
    # gated tool can start. This turns a proven non-executing launch into a
    # scavengable terminal receipt without deleting an ambiguous lease.
    if publish_cancelled_absent_state; then
      mark_closed_lease || cleanup_status=83
      break
    fi
    # The wrapper raced our atomic claim; re-read its receipt through the
    # normal exact-state path rather than inferring closure from absence.
    attempt=0
    continue
  fi
  IFS='|' read -r state pid started tool recorded_lease < "$state_file" || exit 71
  [ "$recorded_lease" = "$lease_id" ] || { cleanup_status=75; break; }
  case "$state" in
    ARMING)
      # Cancellation may race the wrapper between its initial check, process
      # creation and ACTIVE publication. Never infer closure from a momentary
      # absence: wait for its durable CANCELLED/DONE/ACTIVE transition.
      /usr/bin/sleep 0.05
      continue
      ;;
    DONE|CANCELLED)
      mark_closed_lease || cleanup_status=83
      break
      ;;
    CLOSED)
      mark_closed_lease || cleanup_status=83
      break
      ;;
    ACTIVE)
      ;;
    *)
      cleanup_status=72
      break
      ;;
  esac
  case "$pid:$started" in
    *[!0-9:]*|:*) cleanup_status=73; break ;;
  esac
  [ "$cleanup_status" = "0" ] || break
  if [ "$tool" != "$expected_tool" ]; then cleanup_status=74; break; fi
  if [ ! -r "/proc/$pid/stat" ]; then
    if wait_for_terminal_receipt; then
      mark_closed_lease || cleanup_status=83
    else
      cleanup_status=84
    fi
    break
  fi
  observed_start=$(/usr/bin/awk '{print $22}' "/proc/$pid/stat" 2>/dev/null) || { cleanup_status=76; break; }
  if [ "$observed_start" != "$started" ]; then cleanup_status=76; break; fi
  /usr/bin/tr '\000' '\n' < "/proc/$pid/environ" 2>/dev/null \
    | /usr/bin/grep -Fx "BLD_REGRESSION_DOCKER_LEASE=$lease_id" >/dev/null 2>&1 || { cleanup_status=76; break; }
  if [ "$expected_tool" = "/usr/local/bin/redis-cli" ]; then
    redis_client_address=""
    if capture_redis_client_address; then
      redis_capture_status=0
    else
      redis_capture_status=$?
    fi
    if [ "$redis_capture_status" = "2" ]; then
      if wait_for_terminal_receipt; then
        mark_closed_lease || cleanup_status=83
      else
        cleanup_status=84
      fi
      break
    fi
    if [ "$redis_capture_status" != "0" ] || ! close_redis_client; then
      cleanup_status=79
      break
    fi
  fi
  /bin/kill -TERM -- "$pid" 2>/dev/null || true
  wait_attempt=0
  while [ "$wait_attempt" -lt 30 ] && same_identity "$pid" "$started"; do
    wait_attempt=$((wait_attempt + 1))
    /usr/bin/sleep 0.05
  done
  if same_identity "$pid" "$started"; then
    /bin/kill -KILL -- "$pid" 2>/dev/null || true
  fi
  wait_attempt=0
  while [ "$wait_attempt" -lt 30 ] && same_identity "$pid" "$started"; do
    wait_attempt=$((wait_attempt + 1))
    /usr/bin/sleep 0.05
  done
  if same_identity "$pid" "$started"; then
    cleanup_status=77
  else
    if ! wait_for_terminal_receipt; then
      cleanup_status=84
    else
      mark_closed_lease || cleanup_status=83
    fi
  fi
  break
done
if [ "$cleanup_status" = "0" ] && [ -e "$state_file" ]; then
  IFS='|' read -r final_state _ _ _ final_lease < "$state_file" || cleanup_status=80
  if [ "$cleanup_status" = "0" ] \
    && { [ "$final_state" != "CLOSED" ] || [ "$final_lease" != "$lease_id" ] || lease_process_exists; }; then
    cleanup_status=80
  fi
fi
# A cancel tombstone is deliberately retained when the daemon accepted ExecStart
# but the fixed wrapper has not materialized yet. A delayed wrapper can only
# leave a durable CANCELLED receipt; it can never execute the requested tool.
exit "$cleanup_status"
`;
const closedReceiptScavengerScript = String.raw`
set -eu
root="${dockerLeaseRoot}"
[ -e "$root" ] || exit 0
[ -d "$root" ] && [ ! -L "$root" ] || exit 91
current_uid=$(/usr/bin/id -u)
assert_private_directory() {
  candidate="$1"
  [ -d "$candidate" ] && [ ! -L "$candidate" ] || return 1
  [ "$(/usr/bin/stat -c %u "$candidate")" = "$current_uid" ] || return 1
  [ "$(/usr/bin/stat -c %a "$candidate")" = "700" ] || return 1
}
assert_private_file() {
  candidate="$1"
  [ -f "$candidate" ] && [ ! -L "$candidate" ] || return 1
  [ "$(/usr/bin/stat -c %u "$candidate")" = "$current_uid" ] || return 1
  [ "$(/usr/bin/stat -c %a "$candidate")" = "600" ] || return 1
  [ "$(/usr/bin/stat -c %h "$candidate")" = "1" ] || return 1
}
lease_process_exists() {
  expected_lease="$1"
  for candidate_environment in /proc/[0-9]*/environ; do
    [ -r "$candidate_environment" ] || continue
    /usr/bin/tr '\000' '\n' < "$candidate_environment" 2>/dev/null \
      | /usr/bin/grep -Fx "BLD_REGRESSION_DOCKER_LEASE=$expected_lease" >/dev/null 2>&1 \
      && return 0
  done
  return 1
}
assert_private_directory "$root" || exit 92
for run_dir in "$root"/*; do
  [ -e "$run_dir" ] || continue
  run_name=$(/usr/bin/basename "$run_dir")
  printf '%s\n' "$run_name" | /usr/bin/grep -Eq '^[0-9a-f]{32}$' || exit 93
  assert_private_directory "$run_dir" || exit 94
  for token_dir in "$run_dir"/*; do
    [ -e "$token_dir" ] || continue
    token_name=$(/usr/bin/basename "$token_dir")
    printf '%s\n' "$token_name" | /usr/bin/grep -Eq '^[0-9a-f]{32}$' || exit 95
    assert_private_directory "$token_dir" || exit 96
    for lease_dir in "$token_dir"/*; do
      [ -e "$lease_dir" ] || continue
      lease_name=$(/usr/bin/basename "$lease_dir")
      printf '%s\n' "$lease_name" | /usr/bin/grep -Eq '^[0-9a-f]{32}$' || exit 97
      assert_private_directory "$lease_dir" || exit 98
      state_file="$lease_dir/state"
      cancel_file="$lease_dir/cancel"
      assert_private_file "$state_file" || exit 99
      for receipt_entry in "$lease_dir"/*; do
        [ -e "$receipt_entry" ] || continue
        receipt_name=$(/usr/bin/basename "$receipt_entry")
        case "$receipt_name" in
          state|cancel) ;;
          *) exit 101 ;;
        esac
      done
      IFS='|' read -r receipt_state _ _ _ receipt_lease < "$state_file" || exit 102
      [ "$receipt_lease" = "$lease_name" ] || exit 103
      lease_process_exists "$lease_name" && exit 104
      case "$receipt_state" in
        CLOSED)
          assert_private_file "$cancel_file" || exit 100
          /usr/bin/rm -f "$state_file" "$cancel_file"
          ;;
        DONE)
          # A successfully completed wrapper has no cancel tombstone. It is
          # safe to scavenge only after the exact lease process is gone; any
          # cancellation or nonterminal receipt remains fail-closed.
          [ ! -e "$cancel_file" ] || exit 100
          /usr/bin/rm -f "$state_file"
          ;;
        *) exit 103 ;;
      esac
      /usr/bin/rmdir "$lease_dir"
    done
    /usr/bin/rmdir "$token_dir" 2>/dev/null || [ -n "$(/usr/bin/ls -A "$token_dir")" ] || exit 105
  done
  /usr/bin/rmdir "$run_dir" 2>/dev/null || [ -n "$(/usr/bin/ls -A "$run_dir")" ] || exit 106
done
/usr/bin/rmdir "$root" 2>/dev/null || [ -n "$(/usr/bin/ls -A "$root")" ] || exit 107
`;

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const ownedUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const ownedRoles = ["postgres", "redis"];
const ownedRoot = path.resolve(import.meta.dirname, "../../verification/runs/A227-03");
const ownedSpecs = Object.freeze({
  postgres: { reference: "docker.io/library/postgres:16", port: 5432,
    tmpfs: { "/var/lib/postgresql/data": "rw,nosuid,size=768m" }, command: ["postgres"], health: "pg_isready -U jdy -d jdy_erp" },
  redis: { reference: "docker.io/library/redis:7", port: 6379,
    tmpfs: { "/data": "rw,nosuid,size=64m" }, command: ["redis-server", "--save", "", "--appendonly", "no"], health: "redis-cli -n 0 ping" }
});
function canonicalOwned(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalOwned).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value).sort()
    .map(key => `${JSON.stringify(key)}:${canonicalOwned(value[key])}`).join(",")}}`;
  assert(value === null || ["string", "number", "boolean"].includes(typeof value), "regression owned Docker proof contains an invalid value");
  return JSON.stringify(value);
}
function sameOwned(left, right) { return canonicalOwned(left) === canonicalOwned(right); }
function ownedShapeDigest(shape) { return createHash("sha256").update(canonicalOwned(shape)).digest("hex"); }
function assertOwnedTargetRun(target, runId) {
  if (target.targetKind === "a227-03") assert(target.runtimeRunId.replaceAll("-", "") === runId,
    "regression owned Docker lease belongs to a different suite");
}
function readOwnedDockerState(targets) {
  assert(ownedUuid.test(targets.runId) && targets.paths.runRoot === path.join(ownedRoot, targets.runId),
    "regression owned Docker runtime root is invalid");
  const rootInfo = lstatSync(targets.paths.runRoot);
  assert(rootInfo.isDirectory() && !rootInfo.isSymbolicLink() && rootInfo.uid === process.getuid()
    && (rootInfo.mode & 0o777) === 0o700, "regression owned Docker runtime root is unsafe");
  const file = path.join(targets.paths.runRoot, "resources.json"), beforePath = lstatSync(file);
  const metadata = info => ({ dev: info.dev, ino: info.ino, uid: info.uid, mode: info.mode,
    nlink: info.nlink, size: info.size, mtimeMs: info.mtimeMs, ctimeMs: info.ctimeMs });
  const safe = info => info.isFile() && !info.isSymbolicLink() && info.nlink === 1
    && info.uid === process.getuid() && (info.mode & 0o777) === 0o600 && info.size > 0 && info.size <= 8 * 1024 * 1024;
  assert(safe(beforePath), "regression owned Docker resources are unsafe");
  const fd = openSync(file, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW);
  let state;
  try {
    const before = fstatSync(fd);
    assert(safe(before) && sameOwned(metadata(before), metadata(beforePath)), "regression owned Docker resources changed");
    const bytes = Buffer.alloc(before.size); let offset = 0;
    while (offset < bytes.length) { const count = readSync(fd, bytes, offset, bytes.length - offset, offset);
      assert(count > 0, "regression owned Docker resources are truncated"); offset += count; }
    assert(sameOwned(metadata(before), metadata(fstatSync(fd))) && sameOwned(metadata(before), metadata(lstatSync(file))),
      "regression owned Docker resources changed");
    state = JSON.parse(bytes.toString("utf8"));
  } finally { closeSync(fd); }
  const rootIdentity = state.rootIdentity;
  assert(rootIdentity && typeof rootIdentity === "object" && !Array.isArray(rootIdentity)
    && Object.keys(rootIdentity).sort().join(",") === "ctimeMs,device,inode,kind,mtimeMs,nlink,size,uid"
    && ["device", "inode", "uid", "nlink", "size"].every(key => Number.isSafeInteger(rootIdentity[key]) && rootIdentity[key] >= 0)
    && rootIdentity.nlink > 0 && ["mtimeMs", "ctimeMs"].every(key => Number.isFinite(rootIdentity[key])),
  "regression owned Docker root metadata is invalid");
  // RunResources records full creation metadata; only these four fields are
  // stable directory identity while registered producers add owned children.
  assert(state.version === 1 && state.scope === "A227-03" && state.owner === "A227-03"
    && state.runId === targets.runId && state.root === targets.paths.runRoot
    && sameOwned({ device: rootIdentity.device, inode: rootIdentity.inode, uid: rootIdentity.uid, kind: rootIdentity.kind },
      { device: rootInfo.dev, inode: rootInfo.ino, uid: rootInfo.uid, kind: "directory" }),
  "regression owned Docker resource owner is invalid");
  const service = state.ownedRuntimeServices;
  assert(service?.version === 1 && service.scope === "A227-03" && service.runId === targets.runId
    && service.phase === "READY" && Array.isArray(state.resources), "regression owned Docker services are not ready");
  const containers = ownedRoles.map(role => {
    const rows = state.resources.filter(row => row.kind === "container" && row.role === role);
    assert(rows.length === 1, "regression owned Docker service identity is ambiguous");
    const row = rows[0];
    assert(row.scope === "A227-03" && row.owner === targets.runId && row.status === "CREATED" && row.pending === null
      && row.relative === `runtime-${role}` && row.name === `jdy-a22703-${targets.runId}-${role}`
      && row.id === targets[role].container && row.port === targets[role].port
      && row.imageReference === ownedSpecs[role].reference && /^sha256:[0-9a-f]{64}$/.test(row.image)
      && /^[0-9a-f]{64}$/.test(row.environmentSha256), "regression owned Docker service proof is invalid");
    return { role, id: row.id, relative: row.relative, name: row.name, imageReference: row.imageReference,
      image: row.image, startedAt: row.startedAt, port: row.port, environmentSha256: row.environmentSha256,
      createdSnapshot: row.createdSnapshot };
  });
  assert(state.resources.filter(row => row.kind === "container").length === 2,
    "regression owned Docker service set is ambiguous");
  return { docker: service.docker, containers };
}

// This projection matches the already persisted A227-03 service identity. It
// intentionally hashes environment values and never retains them in an intent.
function observedOwnedServiceShape(item, target) {
  const spec = ownedSpecs[target.role], config = item?.Config, sourceHost = item?.HostConfig;
  assert(spec && config && sourceHost && Array.isArray(config.Env)
    && config.Env.every(value => typeof value === "string"), "regression owned Docker service inspection is invalid");
  const environmentSha256 = createHash("sha256").update(JSON.stringify([...config.Env].sort())).digest("hex");
  const host = Object.fromEntries(["Binds", "Tmpfs", "PortBindings", "NetworkMode", "Privileged", "PidMode", "AutoRemove",
    "RestartPolicy", "ReadonlyRootfs", "CapAdd", "SecurityOpt"].map(key => [key,
    key === "PidMode" ? String(sourceHost[key] || "") : sourceHost[key] ?? null]));
  const state = item.State;
  const ports = item.NetworkSettings?.Ports, portKey = `${spec.port}/tcp`;
  assert(item.Id === target.containerId && item.Name === `/jdy-a22703-${target.runtimeRunId}-${target.role}`
    && item.Image === target.imageId && typeof item.Created === "string" && item.Created.length > 0
    && state?.StartedAt === target.containerStartedAt && state.Status === "running" && state.Running === true
    && state.Paused === false && state.Restarting === false && state.Dead === false && item.RestartCount === 0
    && config.Image === target.imageId && String(config.User || "") === ""
    && sameOwned(config.Labels, { "jdy.regression.scope": "A227-03", "jdy.regression.run": target.runtimeRunId,
      "jdy.regression.role": target.role }) && sameOwned(config.Cmd, spec.command)
    && sameOwned(config.Entrypoint, ["docker-entrypoint.sh"])
    && sameOwned(config.Healthcheck?.Test, ["CMD-SHELL", spec.health])
    && config.Healthcheck.Interval === 1_000_000_000 && config.Healthcheck.Timeout === 3_000_000_000
    && config.Healthcheck.Retries === 30 && Array.isArray(item.Mounts) && item.Mounts.length === 0
    && (host.Binds === null || sameOwned(host.Binds, [])) && sameOwned(host.Tmpfs, spec.tmpfs)
    && sameOwned(host.PortBindings, { [portKey]: [{ HostIp: "127.0.0.1", HostPort: "" }] })
    && host.NetworkMode === "bridge" && !host.Privileged && host.PidMode === "" && !host.AutoRemove
    && !host.ReadonlyRootfs && (host.CapAdd === null || sameOwned(host.CapAdd, []))
    && (host.SecurityOpt === null || sameOwned(host.SecurityOpt, []))
    && sameOwned(host.RestartPolicy, { Name: "no", MaximumRetryCount: 0 })
    && sameOwned(Object.keys(item.NetworkSettings?.Networks || {}), ["bridge"])
    && ports && sameOwned(Object.keys(ports), [portKey]) && ports[portKey]?.length === 1
    && ports[portKey][0].HostIp === "127.0.0.1" && ports[portKey][0].HostPort === String(target.port),
  "regression owned Docker container identity changed after lease capture");
  return { id: item.Id, name: item.Name, created: item.Created, image: item.Image,
    config: { image: config.Image, labels: config.Labels, command: config.Cmd, entrypoint: config.Entrypoint,
      user: String(config.User || ""), environmentSha256, healthcheck: config.Healthcheck }, host, mounts: item.Mounts };
}

export function assertCanonicalRegressionDockerEndpointSync(expected = null) {
  const executable = lstatSync(regressionDockerExecutable);
  if (!executable.isFile()
    || executable.isSymbolicLink()
    || executable.nlink !== 1
    || (typeof process.getuid === "function" && executable.uid !== process.getuid())) {
    throw new Error("regression Docker executable is not the canonical owned Docker Desktop CLI");
  }
  const socket = lstatSync(regressionDockerSocketPath);
  if (!socket.isSocket()
    || socket.isSymbolicLink()
    || socket.nlink !== 1
    || (typeof process.getuid === "function" && socket.uid !== process.getuid())) {
    throw new Error("regression Docker endpoint is not the canonical owned local Unix socket");
  }
  const observed = {
    executable: {
      device: String(executable.dev),
      inode: String(executable.ino),
      size: executable.size,
      sha256: createHash("sha256").update(readFileSync(regressionDockerExecutable)).digest("hex")
    },
    socket: {
      device: String(socket.dev),
      inode: String(socket.ino)
    }
  };
  if (expected != null && JSON.stringify(observed) !== JSON.stringify(expected)) {
    throw new Error("regression Docker executable or local endpoint changed after ownership capture");
  }
  return observed;
}

export function regressionDockerEndpointFingerprint(endpoint) {
  const normalized = endpoint || assertCanonicalRegressionDockerEndpointSync();
  return createHash("sha256").update(JSON.stringify(normalized)).digest("hex");
}

export function captureRegressionDockerOwnershipSync({ execFileSync }) {
  assert(typeof execFileSync === "function", "regression Docker ownership requires a trusted synchronous executor");
  const owned = ownedAuthTargets();
  const ownedProof = owned ? readOwnedDockerState(owned) : null;
  const endpoint = assertCanonicalRegressionDockerEndpointSync();
  const options = {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    env: { HOME: homedir(), PATH: "/usr/bin:/bin:/usr/sbin:/sbin" },
    maxBuffer: maximumEngineResponseBytes
  };
  let info;
  let inspected;
  try {
    info = JSON.parse(execFileSync(regressionDockerExecutable, [
      "--host", regressionDockerHostArgument, "info", "--format", "{{json .}}"
    ], options));
    inspected = JSON.parse(execFileSync(regressionDockerExecutable, [
      "--host", regressionDockerHostArgument, "inspect",
      ...(owned ? ownedRoles.map(role => owned[role].container)
        : [regressionDockerPostgresContainer, regressionDockerRedisContainer])
    ], options));
  } catch (error) {
    throw new Error(`regression Docker ownership could not be captured: ${error instanceof Error ? error.message : String(error)}`);
  }
  const daemonId = String(info?.ID || "");
  assert(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(daemonId),
    "regression Docker daemon identity is invalid");
  assert(Array.isArray(inspected) && inspected.length === 2,
    "regression Docker container ownership set is incomplete");
  const containers = {};
  if (owned) {
    assert(sameOwned(ownedProof.docker, { endpoint, daemonId }), "regression owned Docker engine proof changed");
    for (const row of ownedProof.containers) {
      const matches = inspected.filter(item => item?.Id === row.id);
      assert(matches.length === 1, "regression owned Docker inspection set is ambiguous");
      const target = { targetKind: "a227-03", runtimeRunId: owned.runId, role: row.role, port: row.port,
        containerId: row.id, imageId: row.image, containerStartedAt: row.startedAt };
      assert(/^[0-9a-f]{64}$/.test(row.id)
        && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/.test(row.startedAt),
      "regression owned Docker captured identity is invalid");
      const shape = observedOwnedServiceShape(matches[0], target);
      assert(matches[0].State.Health?.Status === "healthy" && sameOwned(shape, row.createdSnapshot)
        && shape.config.environmentSha256 === row.environmentSha256, "regression owned Docker service proof changed");
      containers[row.id] = Object.freeze({ id: row.id, imageId: row.image, startedAt: row.startedAt,
        role: row.role, port: row.port, serviceShapeSha256: ownedShapeDigest(shape) });
    }
    assert(sameOwned(readOwnedDockerState(owned), ownedProof) && sameOwned(ownedAuthTargets(), owned),
      "regression owned Docker context changed during capture");
    assertCanonicalRegressionDockerEndpointSync(endpoint);
    return Object.freeze({ version: 2, targetKind: "a227-03", runtimeRunId: owned.runId,
      endpoint: Object.freeze(endpoint), endpointFingerprint: regressionDockerEndpointFingerprint(endpoint),
      daemonId, containers: Object.freeze(containers) });
  }
  for (const container of inspected) {
    const name = String(container?.Name || "").replace(/^\//, "");
    const specification = regressionDockerContainerSpecifications[name];
    const id = String(container?.Id || "");
    const imageId = String(container?.Image || "");
    const startedAt = String(container?.State?.StartedAt || "");
    const labels = container?.Config?.Labels || {};
    if (!specification
      || !/^[0-9a-f]{64}$/.test(id)
      || !/^sha256:[0-9a-f]{64}$/.test(imageId)
      || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/.test(startedAt)
      || container?.State?.Running !== true
      || container?.State?.Paused !== false
      || container?.State?.Restarting !== false
      || container?.State?.Dead !== false
      || container?.Config?.Image !== specification.image
      || labels["com.docker.compose.project"] !== "infra"
      || labels["com.docker.compose.service"] !== specification.service
      || labels["com.docker.compose.oneoff"] !== "False"
      || container?.HostConfig?.Privileged !== false
      || String(container?.HostConfig?.PidMode || "") !== "") {
      throw new Error(`regression Docker container ${name || "<unknown>"} does not match the reviewed runtime identity`);
    }
    if (containers[name]) throw new Error("regression Docker container ownership contains a duplicate name");
    containers[name] = Object.freeze({ id, imageId, startedAt });
  }
  for (const name of Object.keys(regressionDockerContainerSpecifications)) {
    if (!containers[name]) throw new Error(`regression Docker container ${name} is unavailable`);
  }
  assertCanonicalRegressionDockerEndpointSync(endpoint);
  return Object.freeze({
    version: 1,
    endpoint: Object.freeze(endpoint),
    endpointFingerprint: regressionDockerEndpointFingerprint(endpoint),
    daemonId,
    containers: Object.freeze(containers)
  });
}

export function normalizeRegressionDockerLeaseIntent(intent) {
  const id = String(intent?.id || "");
  const container = String(intent?.container || "");
  const containerId = String(intent?.containerId || "");
  const containerStartedAt = String(intent?.containerStartedAt || "");
  const daemonId = String(intent?.daemonId || "");
  const endpointFingerprint = String(intent?.endpointFingerprint || "");
  const imageId = String(intent?.imageId || "");
  const tool = String(intent?.tool || "");
  const applicationName = String(intent?.applicationName || "");
  const owned = intent?.targetKind === "a227-03";
  const postgres = owned ? intent.role === "postgres" : container === regressionDockerPostgresContainer;
  const redis = owned ? intent.role === "redis" : container === regressionDockerRedisContainer;
  if (["targetKind", "runtimeRunId", "role", "port", "serviceShapeSha256"].some(key => Object.hasOwn(intent || {}, key))) {
    assert(owned && Object.keys(intent).sort().join(",") === "applicationName,container,containerId,containerStartedAt,daemonId,endpointFingerprint,id,imageId,port,role,runtimeRunId,serviceShapeSha256,targetKind,tool"
      && ["id", "container", "containerId", "containerStartedAt", "daemonId", "endpointFingerprint", "imageId", "tool", "applicationName"]
        .every(key => typeof intent[key] === "string" && !/[\x00-\x1f\x7f]/.test(intent[key]))
      && typeof intent.runtimeRunId === "string" && ownedUuid.test(intent.runtimeRunId)
      && container === containerId && ownedRoles.includes(intent.role)
      && Number.isInteger(intent.port) && intent.port >= 1024 && intent.port <= 65535
      && ![5432, 6379, 8080, 5173].includes(intent.port)
      && typeof intent.serviceShapeSha256 === "string" && /^[0-9a-f]{64}$/.test(intent.serviceShapeSha256),
    "regression owned Docker lease proof is invalid");
  }
  assert(/^[0-9a-f]{32}$/.test(id), "regression Docker lease id is invalid");
  assert(/^[0-9a-f]{64}$/.test(containerId)
    && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/.test(containerStartedAt)
    && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(daemonId)
    && /^[0-9a-f]{64}$/.test(endpointFingerprint)
    && /^sha256:[0-9a-f]{64}$/.test(imageId)
    && ((postgres
      && ["psql", "pg_dump", "createdb", "dropdb"].includes(tool)
      && /^(?:a172_lock_[0-9]{10}|jdy_regression_[0-9a-f]{32})$/.test(applicationName))
    || (redis && tool === "redis-cli" && applicationName === "")),
  "regression Docker lease container/tool pair is invalid");
  return {
    id,
    container,
    containerId,
    containerStartedAt,
    daemonId,
    endpointFingerprint,
    imageId,
    tool,
    applicationName,
    ...(owned ? { targetKind: "a227-03", runtimeRunId: intent.runtimeRunId, role: intent.role,
      port: intent.port, serviceShapeSha256: intent.serviceShapeSha256 } : {})
  };
}

function dockerEngineRequest({ method, requestPath, body = null, timeoutMs = 10_000, endpointFingerprint = "" }) {
  const assertEndpoint = () => {
    const observed = assertCanonicalRegressionDockerEndpointSync();
    if (endpointFingerprint && regressionDockerEndpointFingerprint(observed) !== endpointFingerprint) {
      throw new Error("regression Docker endpoint identity changed after lease capture");
    }
  };
  assertEndpoint();
  const payload = body == null ? null : Buffer.from(JSON.stringify(body));
  return new Promise((resolve, reject) => {
    const request = http.request({
      socketPath: regressionDockerSocketPath,
      path: requestPath,
      method,
      headers: payload ? {
        "Content-Type": "application/json",
        "Content-Length": String(payload.length)
      } : undefined
    });
    const chunks = [];
    let total = 0;
    request.setTimeout(timeoutMs, () => request.destroy(new Error("Docker Engine request timed out")));
    request.on("response", (response) => {
      response.on("data", (chunk) => {
        total += chunk.length;
        if (total > maximumEngineResponseBytes) {
          request.destroy(new Error("Docker Engine response exceeded the safety bound"));
          return;
        }
        chunks.push(chunk);
      });
      response.on("end", () => {
        const responseBody = Buffer.concat(chunks);
        if (response.statusCode < 200 || response.statusCode >= 300) {
          reject(new Error(`Docker Engine ${method} ${requestPath} failed ${response.statusCode}: ${responseBody.toString("utf8").slice(0, 1000)}`));
          return;
        }
        assertEndpoint();
        resolve({ status: response.statusCode, body: responseBody });
      });
    });
    request.on("error", reject);
    if (payload) request.write(payload);
    request.end();
  });
}

function decodeJsonResponse(response, label) {
  try {
    return JSON.parse(response.body.toString("utf8"));
  } catch {
    throw new Error(`${label} returned invalid JSON`);
  }
}

async function assertRegressionDockerLeaseTarget(intent) {
  const info = decodeJsonResponse(await dockerEngineRequest({
    method: "GET",
    requestPath: "/info",
    endpointFingerprint: intent.endpointFingerprint
  }), "Docker daemon ownership inspection");
  if (String(info?.ID || "") !== intent.daemonId) {
    throw new Error("regression Docker daemon identity changed after lease capture");
  }
  const inspected = decodeJsonResponse(await dockerEngineRequest({
    method: "GET",
    requestPath: `/containers/${intent.containerId}/json`,
    endpointFingerprint: intent.endpointFingerprint
  }), "Docker container ownership inspection");
  if (intent.targetKind === "a227-03") {
    const shape = observedOwnedServiceShape(inspected, intent);
    assert(ownedShapeDigest(shape) === intent.serviceShapeSha256,
      "regression owned Docker service shape changed after lease capture");
    return;
  }
  const specification = regressionDockerContainerSpecifications[intent.container];
  const labels = inspected?.Config?.Labels || {};
  if (String(inspected?.Id || "") !== intent.containerId
    || String(inspected?.Image || "") !== intent.imageId
    || String(inspected?.State?.StartedAt || "") !== intent.containerStartedAt
    || inspected?.State?.Running !== true
    || inspected?.State?.Paused !== false
    || inspected?.State?.Restarting !== false
    || inspected?.State?.Dead !== false
    || inspected?.Config?.Image !== specification?.image
    || labels["com.docker.compose.project"] !== "infra"
    || labels["com.docker.compose.service"] !== specification?.service
    || labels["com.docker.compose.oneoff"] !== "False"
    || inspected?.HostConfig?.Privileged !== false
    || String(inspected?.HostConfig?.PidMode || "") !== "") {
    throw new Error("regression Docker container identity changed after lease capture");
  }
}

function regressionDockerOwnershipTarget(ownership, container) {
  const owned = ownership?.version === 2 && ownership?.targetKind === "a227-03";
  assert(ownership?.version === 1 || owned,
    "regression Docker ownership capture version is invalid");
  assert(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(String(ownership?.daemonId || ""))
    && /^[0-9a-f]{64}$/.test(String(ownership?.endpointFingerprint || "")),
  "regression Docker ownership capture is incomplete");
  assertCanonicalRegressionDockerEndpointSync(ownership.endpoint);
  const captured = ownership?.containers?.[container];
  assert(captured
    && /^[0-9a-f]{64}$/.test(String(captured.id || ""))
    && /^sha256:[0-9a-f]{64}$/.test(String(captured.imageId || ""))
    && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/.test(String(captured.startedAt || "")),
  `regression Docker ownership capture for ${container} is incomplete`);
  return {
    container,
    containerId: captured.id,
    containerStartedAt: captured.startedAt,
    daemonId: ownership.daemonId,
    endpointFingerprint: ownership.endpointFingerprint,
    imageId: captured.imageId,
    ...(owned ? { targetKind: "a227-03", runtimeRunId: ownership.runtimeRunId, role: captured.role,
      port: captured.port, serviceShapeSha256: captured.serviceShapeSha256 } : {})
  };
}

async function scavengeDockerClosedReceiptsForTarget(target) {
  await assertRegressionDockerLeaseTarget(target);
  const created = decodeJsonResponse(await dockerEngineRequest({
    method: "POST",
    requestPath: `/containers/${target.containerId}/exec`,
    endpointFingerprint: target.endpointFingerprint,
    body: {
      AttachStdin: false,
      AttachStdout: true,
      AttachStderr: true,
      Tty: false,
      Cmd: [
        "/usr/bin/sh", "-ceu", closedReceiptScavengerScript,
        "jdy-regression-docker-closed-receipt-scavenger"
      ]
    }
  }), "Docker closed-receipt scavenger creation");
  const execId = String(created?.Id || "");
  assert(/^[0-9a-f]{64}$/.test(execId),
    "Docker closed-receipt scavenger exec id is invalid");
  await dockerEngineRequest({
    method: "POST",
    requestPath: `/exec/${execId}/start`,
    body: { Detach: false, Tty: false },
    timeoutMs: 15_000,
    endpointFingerprint: target.endpointFingerprint
  });
  const inspected = decodeJsonResponse(await dockerEngineRequest({
    method: "GET",
    requestPath: `/exec/${execId}/json`,
    endpointFingerprint: target.endpointFingerprint
  }), "Docker closed-receipt scavenger inspection");
  if (inspected?.Running !== false || inspected?.ExitCode !== 0) {
    throw new Error(`Docker closed-receipt scavenger did not close safely: ${JSON.stringify({
      container: target.container,
      running: inspected?.Running,
      exitCode: inspected?.ExitCode
    })}`);
  }
  await assertRegressionDockerLeaseTarget(target);
  return target.container;
}

export async function scavengeRegressionDockerClosedReceipts({ ownership }) {
  const owned = ownership?.targetKind === "a227-03";
  if (owned) {
    const current = ownedAuthTargets();
    assert(current && current.runId === ownership.runtimeRunId
      && sameOwned(Object.keys(ownership.containers).sort(), ownedRoles.map(role => current[role].container).sort()),
    "regression owned Docker scavenger targets are not authorized");
    for (const role of ownedRoles) {
      const captured = ownership.containers[current[role].container];
      assert(captured?.role === role && captured.port === current[role].port,
        "regression owned Docker scavenger role is not authorized");
    }
  }
  const targets = (owned ? Object.keys(ownership.containers) : [regressionDockerPostgresContainer, regressionDockerRedisContainer])
    .map((container) => regressionDockerOwnershipTarget(ownership, container));
  const scavenged = [];
  for (const target of targets) {
    scavenged.push(await scavengeDockerClosedReceiptsForTarget(target));
  }
  return { ok: true, scavenged };
}

async function cleanupDockerLeaseIntent(intent, { runId, guardToken }) {
  const normalized = normalizeRegressionDockerLeaseIntent(intent);
  await assertRegressionDockerLeaseTarget(normalized);
  const toolPath = regressionDockerToolPaths[normalized.tool];
  const created = decodeJsonResponse(await dockerEngineRequest({
    method: "POST",
    requestPath: `/containers/${normalized.containerId}/exec`,
    endpointFingerprint: normalized.endpointFingerprint,
    body: {
      AttachStdin: false,
      AttachStdout: true,
      AttachStderr: true,
      Tty: false,
      Cmd: [
        "/usr/bin/sh", "-ceu", cleanupScript, "jdy-regression-docker-cleanup",
        runId, guardToken, normalized.id, toolPath, normalized.applicationName
      ]
    }
  }), "Docker cleanup exec creation");
  const execId = String(created?.Id || "");
  assert(/^[0-9a-f]{64}$/.test(execId), "Docker cleanup exec id is invalid");
  await dockerEngineRequest({
    method: "POST",
    requestPath: `/exec/${execId}/start`,
    body: { Detach: false, Tty: false },
    timeoutMs: regressionDockerCleanupDeadlineMs(1),
    endpointFingerprint: normalized.endpointFingerprint
  });
  const inspected = decodeJsonResponse(await dockerEngineRequest({
    method: "GET",
    requestPath: `/exec/${execId}/json`,
    endpointFingerprint: normalized.endpointFingerprint
  }), "Docker cleanup exec inspection");
  if (inspected?.Running !== false || inspected?.ExitCode !== 0) {
    throw new Error(`Docker cleanup exec did not close safely: ${JSON.stringify({ running: inspected?.Running, exitCode: inspected?.ExitCode })}`);
  }
  await assertRegressionDockerLeaseTarget(normalized);
  return normalized;
}

export async function cleanupRegressionDockerLeaseIntents({ intents, runId, guardToken }) {
  assert(/^[0-9a-f]{32}$/.test(String(runId || "")), "regression Docker cleanup run id is invalid");
  assert(/^[0-9a-f]{32}$/.test(String(guardToken || "")), "regression Docker cleanup guard token is invalid");
  assert(Array.isArray(intents) && intents.length <= maximumRecoverableDockerIntents,
    "regression Docker cleanup intent list is invalid");
  const normalized = intents.map(normalizeRegressionDockerLeaseIntent);
  for (const intent of normalized) assertOwnedTargetRun(intent, runId);
  if (normalized.some(intent => intent.targetKind === "a227-03")) {
    assert(normalized.every(intent => intent.targetKind === "a227-03"),
      "regression owned Docker cleanup refuses mixed target modes");
    const targets = new Map();
    for (const intent of normalized) {
      const proof = { containerId: intent.containerId, containerStartedAt: intent.containerStartedAt,
        daemonId: intent.daemonId, endpointFingerprint: intent.endpointFingerprint, imageId: intent.imageId,
        runtimeRunId: intent.runtimeRunId, role: intent.role, port: intent.port, serviceShapeSha256: intent.serviceShapeSha256 };
      const previous = targets.get(intent.role);
      const other = targets.get(intent.role === "postgres" ? "redis" : "postgres");
      assert((!previous || sameOwned(previous, proof))
        && (!other || (other.containerId !== proof.containerId && other.port !== proof.port)),
      "regression owned Docker cleanup target set changed");
      targets.set(intent.role, proof);
    }
  }
  if (new Set(normalized.map(({ id }) => id)).size !== normalized.length) {
    throw new Error("regression Docker cleanup intent list contains duplicate lease ids");
  }
  const cleanedByIndex = new Array(normalized.length);
  const errorsByIndex = new Array(normalized.length);
  let nextIndex = 0;
  const workerCount = Math.min(cleanupWorkerCount, normalized.length);
  await Promise.all(Array.from({ length: workerCount }, async () => {
    while (true) {
      const index = nextIndex;
      nextIndex += 1;
      if (index >= normalized.length) return;
      const intent = normalized[index];
      try {
        cleanedByIndex[index] = await cleanupDockerLeaseIntent(intent, { runId, guardToken });
      } catch (error) {
        errorsByIndex[index] = {
          ...intent,
          error: error instanceof Error ? error.message : String(error)
        };
      }
    }
  }));
  const cleaned = cleanedByIndex.filter(Boolean);
  const errors = errorsByIndex.filter(Boolean);
  return { ok: errors.length === 0, cleaned, errors };
}

export function regressionDockerCleanupDeadlineMs(intentCount) {
  assert(Number.isInteger(intentCount) && intentCount >= 0 && intentCount <= maximumRecoverableDockerIntents,
    "regression Docker cleanup deadline intent count is invalid");
  return cleanupAcknowledgementMarginMs
    + Math.ceil(intentCount / cleanupWorkerCount) * cleanupIntentWorstCaseMs;
}

export function encodeRegressionDockerWatchdogAck(result) {
  const payload = `${JSON.stringify(result)}\n`;
  if (Buffer.byteLength(payload) < 2 || Buffer.byteLength(payload) > 1024 * 1024) {
    throw new Error("regression Docker watchdog acknowledgement size is invalid");
  }
  return payload;
}

export function readRegressionDockerWatchdogAck({
  payload,
  ledgerFile,
  runId,
  guardToken,
  expectedIntentIds,
  expectedCompletedIds,
  requireSealed = true,
  expectedTrigger = "OWNER_EOF"
}) {
  payload = String(payload || "");
  if (Buffer.byteLength(payload) < 2
    || Buffer.byteLength(payload) > 1024 * 1024
    || !payload.endsWith("\n")
    || payload.slice(0, -1).includes("\n")
    || payload.includes("\r")) {
    throw new Error("regression Docker watchdog acknowledgement frame is invalid");
  }
  let result;
  try {
    result = JSON.parse(payload.slice(0, -1));
  } catch {
    throw new Error("regression Docker watchdog acknowledgement is invalid JSON");
  }
  const expectedKeys = "cleanedIds,completedAt,completedIds,errors,guardToken,intentIds,ledgerFile,ok,partialLedgerRecord,runId,sealed,trigger,version";
  if (!result
    || typeof result !== "object"
    || Array.isArray(result)
    || Object.keys(result).sort().join(",") !== expectedKeys
    || encodeRegressionDockerWatchdogAck(result) !== payload) {
    throw new Error("regression Docker watchdog acknowledgement is not canonical");
  }
  const expected = [...expectedIntentIds].map(String).sort();
  const observed = Array.isArray(result?.intentIds) ? result.intentIds.map(String).sort() : [];
  const expectedCompleted = [...expectedCompletedIds].map(String).sort();
  const observedCompleted = Array.isArray(result?.completedIds) ? result.completedIds.map(String).sort() : [];
  const expectedCleaned = expected;
  const observedCleaned = Array.isArray(result?.cleanedIds) ? result.cleanedIds.map(String).sort() : [];
  if (result?.version !== dockerLeaseAckVersion
    || result?.runId !== runId
    || result?.guardToken !== guardToken
    || result?.ledgerFile !== ledgerFile
    || result?.trigger !== expectedTrigger
    || (requireSealed && result?.sealed !== true)
    || result?.partialLedgerRecord !== false
    || result?.ok !== true
    || JSON.stringify(observed) !== JSON.stringify(expected)
    || JSON.stringify(observedCompleted) !== JSON.stringify(expectedCompleted)
    || JSON.stringify(observedCleaned) !== JSON.stringify(expectedCleaned)
    || new Set(observed).size !== observed.length
    || new Set(observedCompleted).size !== observedCompleted.length
    || new Set(observedCleaned).size !== observedCleaned.length
    || !Array.isArray(result?.errors)
    || result.errors.length !== 0
    || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(String(result?.completedAt || ""))) {
    throw new Error(`regression Docker watchdog did not prove exact lease closure: ${JSON.stringify({
      versionMatches: result?.version === dockerLeaseAckVersion,
      runMatches: result?.runId === runId,
      guardMatches: result?.guardToken === guardToken,
      ledgerMatches: result?.ledgerFile === ledgerFile,
      triggerMatches: result?.trigger === expectedTrigger,
      sealed: result?.sealed === true,
      partial: result?.partialLedgerRecord !== false,
      ok: result?.ok === true,
      expectedIntentCount: expected.length,
      observedIntentCount: observed.length,
      expectedCompletedCount: expectedCompleted.length,
      observedCompletedCount: observedCompleted.length,
      expectedCleanedCount: expectedCleaned.length,
      observedCleanedCount: observedCleaned.length,
      errorsEmpty: Array.isArray(result?.errors) && result.errors.length === 0,
      completionTimestampValid: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(String(result?.completedAt || ""))
    })}`);
  }
  return result;
}
