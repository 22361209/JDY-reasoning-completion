import { execFileSync } from "node:child_process";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";

const a105 = "scripts/a105-bill-lifecycle-regression.mjs";
function requireOwned(ok, code) { if (!ok) throw new Error(code); }

// This is an execution capability obtained from the existing A207 resource
// owner, not an acknowledgement of the old offline/manual preparation plan.
// Runtime.verify validates daemon, exact container IDs, new volumes, labels,
// original-object preservation and health. Applications.verify binds listeners
// to this checkout and the same runtime runId.
export function verifyOwnedSmokeRuntime(rootDir, expectedRunId = null) {
  requireOwned(realpathSync(rootDir) === rootDir, "OWNED_SMOKE_ROOT_CHANGED");
  const statePath = path.join(rootDir, "verification/a207/isolated-runtime-state.json");
  const metadata = lstatSync(statePath);
  requireOwned(metadata.isFile() && !metadata.isSymbolicLink() && metadata.nlink === 1
    && metadata.uid === process.getuid() && (metadata.mode & 0o777) === 0o600, "OWNED_SMOKE_STATE_UNSAFE");
  const before = readFileSync(statePath);
  const state = JSON.parse(before);
  requireOwned(state.workspace === rootDir && state.phase === "ready" && state.pending === null
    && /^[a-f0-9]{32}$/.test(state.runId)
    && (!expectedRunId || expectedRunId === state.runId), "OWNED_SMOKE_RUNTIME_CHANGED");
  // The preserved originals must exist and be disjoint from this run's new DBs.
  for (const service of ["postgres", "redis"]) requireOwned(state.originals[service]
    && state.originals[service].snapshot.id !== state.containers[service].id
    && state.volumes[service].snapshot, "OWNED_SMOKE_EXCLUSIVE_RESOURCES_REQUIRED");
  const environment = { HOME: process.env.HOME, PATH: process.env.PATH, LANG: "C", LC_ALL: "C" };
  const invoke = (script, args) => JSON.parse(execFileSync("/usr/bin/python3",
    ["-B", path.join(rootDir, "scripts", script), ...args],
    { cwd: rootDir, env: environment, encoding: "utf8", timeout: 30000, stdio: ["ignore", "pipe", "pipe"] }));
  const runtime = invoke("erp-isolated-runtime.py", ["verify"]);
  requireOwned(runtime.verified === true && runtime.phase === "ready" && runtime.runId === state.runId
    && runtime.statePath === statePath, "OWNED_SMOKE_RUNTIME_UNPROVEN");
  for (const role of ["backend", "frontend"]) {
    const application = invoke("isolated-app-process.py", ["verify", role]);
    requireOwned(application.phase === "ready" && application.runId === state.runId
      && application.role === role, "OWNED_SMOKE_APPLICATION_UNPROVEN");
  }
  requireOwned(before.equals(readFileSync(statePath)), "OWNED_SMOKE_STATE_CHANGED");
  return Object.freeze({ kind: "A226_OWNED_SMOKE", runId: state.runId,
    postgresId: state.containers.postgres.id, redisId: state.containers.redis.id,
    manualAdaptation: "A105_CODEX_UI_401_200_409" });
}

export function admitOwnedSmoke(parsed, entries, rootDir, sourceBindings = {}) {
  requireOwned(parsed.ownedSmoke === true && parsed.tier === "smoke"
    && !parsed.targetProposalFile && !parsed.prepareOnly && !parsed.readOnlyListing,
  "OWNED_SMOKE_ONLY");
  requireOwned(entries.length > 0 && entries.every(entry => !entry.manualStopRequired || entry.script === a105),
    "OWNED_SMOKE_MANUAL_SCOPE_REFUSED");
  if (entries.some(entry => entry.script === a105)) requireOwned(
    sourceBindings[a105]?.compatibility?.id === "A226_A105_OWNED_UI_20261024"
      && sourceBindings[a105]?.sourceSha256 === "078cf47145a78fad48d56910f38a9874300e5cc230383a8254e801158c899b34",
    "OWNED_SMOKE_A105_ADAPTER_SOURCE_REQUIRED");
  return verifyOwnedSmokeRuntime(rootDir);
}
