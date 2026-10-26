import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, readSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { setTimeout as sleep } from "node:timers/promises";
import { types } from "node:util";
import { RunResources, digest, processSnapshot, repoRoot, requireThat,
  selectLayerProcessMembers, signalLayerProcessLedger, canAwaitSignaledProcessExit } from "./layered-regression-resources.mjs";
import { classifyRegressionProcessGroupLedger, mergeRegressionProcessGroupLedger } from "./regression-process-tree.mjs";
import { assertOwnedServiceCaller, verifyOwnedRuntimeServices } from "./layered-regression-postgres.mjs";
import { parseOwnedRuntimeDescriptor } from "./regression-owned-runtime-context.mjs";

export const ownedApplicationSourcePaths = Object.freeze([
  "scripts/helpers/regression-owned-app-processes.mjs", "scripts/isolated-app-process.py",
  "scripts/helpers/regression-owned-vite.mjs", "scripts/helpers/regression-owned-runtime-context.mjs",
  "scripts/helpers/layered-regression-resources.mjs", "scripts/helpers/regression-process-tree.mjs",
  "scripts/helpers/layered-regression-postgres.mjs", "frontend/vite.config.ts", "frontend/package-lock.json",
  "frontend/node_modules/vite/package.json", "frontend/node_modules/vite/dist/node/index.js",
]);
const roles = ["backend", "frontend"], directories = ["tmp", "private", "build", "vite-cache"];
const supervisor = path.join(repoRoot, "scripts/isolated-app-process.py");
const python = "/usr/bin/python3";
const approved = new WeakMap(), activeRuns = new WeakMap(), processProofs = new WeakMap();
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const failure = code => Object.assign(new Error(code), { code });
const safeCode = (error, fallback) => typeof error?.code === "string" && /^[A-Z][A-Z0-9_]{0,99}$/.test(error.code) ? error.code : fallback;
const save = run => RunResources.prototype.save.call(run);
const diagnosticTailLimit = 16 * 1024;
// These are fixed supervisor/Vite diagnostic values, never free-form log tokens.
const diagnosticCodes = new Set(`
  OWNED_INPUT_INVALID OWNED_IDENTITY_INVALID OWNED_DESCRIPTOR_INVALID OWNED_TOOLCHAIN_INVALID
  OWNED_FINGERPRINT_INVALID OWNED_CREDENTIAL_INVALID OWNED_PATH_UNSAFE OWNED_DIRECTORY_CHANGED
  OWNED_FILE_UNSAFE OWNED_FILE_CHANGED OWNED_PROCESS_UNPROVEN OWNED_RUN_UNPROVEN OWNED_PARENT_CHANGED
  OWNED_LEASE_UNPROVEN OWNED_LEASE_CHANGED OWNED_INPUT_UNREGISTERED OWNED_SOURCE_UNPROVEN
  OWNED_SOURCE_CHANGED OWNED_RESOURCE_UNPROVEN OWNED_DIRECTORY_UNREGISTERED OWNED_PROCESS_UNREGISTERED
  OWNED_LOG_UNPROVEN OWNED_LOG_CHANGED OWNED_SERVICES_UNPROVEN OWNED_GROUP_UNPROVEN
  OWNED_INPUT_CHANNEL_UNPROVEN OWNED_LAUNCH_REFUSED OWNED_GROUP_INSPECTION_FAILED
  OWNED_FRONTEND_INPUT_FAILED OWNED_APPLICATION_CHILD_FAILED
  OWNED_VITE_INPUT_INVALID OWNED_VITE_FILE_UNPROVEN OWNED_VITE_FILE_CHANGED OWNED_VITE_STATE_INVALID
  OWNED_VITE_PARENT_UNPROVEN OWNED_VITE_ENVIRONMENT_UNPROVEN OWNED_VITE_WORKSPACE_UNPROVEN
  OWNED_VITE_LAUNCH_UNPROVEN OWNED_VITE_LEASE_UNPROVEN OWNED_VITE_DIRECTORY_UNPROVEN
  OWNED_VITE_SOURCE_UNPROVEN OWNED_VITE_TOOLCHAIN_UNPROVEN OWNED_VITE_PRIVATE_INPUT_REQUIRED
  OWNED_VITE_CONFIG_CHANGED OWNED_VITE_START_FAILED
`.trim().split(/\s+/));

function record(input, names) {
  requireThat(input !== null && typeof input === "object" && !types.isProxy(input)
    && Object.getPrototypeOf(input) === Object.prototype, "OWNED_APPLICATION_INPUT_INVALID");
  const keys = Reflect.ownKeys(input);
  requireThat(keys.length === names.length && keys.every(key => typeof key === "string" && names.includes(key)), "OWNED_APPLICATION_INPUT_INVALID");
  const result = {};
  for (const name of names) {
    const field = Object.getOwnPropertyDescriptor(input, name);
    requireThat(field?.enumerable && Object.hasOwn(field, "value"), "OWNED_APPLICATION_INPUT_INVALID");
    result[name] = field.value;
  }
  return result;
}
function absolute(value) {
  requireThat(typeof value === "string" && !/[\x00-\x1f\x7f]/.test(value)
    && path.isAbsolute(value) && path.resolve(value) === value, "OWNED_APPLICATION_TOOLCHAIN_INVALID");
  return value;
}
function toolchainFor(input) {
  const toolchain = record(input, ["home", "javaHome", "cachedMaven", "nodeExecutable"]);
  for (const value of Object.values(toolchain)) absolute(value);
  try {
    requireThat(toolchain.home === homedir() && path.basename(toolchain.cachedMaven) === "mvn"
      && toolchain.cachedMaven.startsWith(path.join(toolchain.home, ".m2/wrapper/dists") + path.sep)
      && path.basename(path.dirname(toolchain.cachedMaven)) === "bin"
      && realpathSync(toolchain.nodeExecutable) === realpathSync(process.execPath), "OWNED_APPLICATION_TOOLCHAIN_INVALID");
    for (const file of [path.join(toolchain.javaHome, "bin/java"), toolchain.cachedMaven, toolchain.nodeExecutable]) {
      const info = lstatSync(file);
      requireThat(info.isFile() && !info.isSymbolicLink() && info.nlink === 1 && (info.mode & 0o111) !== 0,
        "OWNED_APPLICATION_TOOLCHAIN_INVALID");
    }
  } catch { throw failure("OWNED_APPLICATION_TOOLCHAIN_INVALID"); }
  return toolchain;
}
function stableIdentity(info) {
  return { device: info.dev, inode: info.ino, uid: info.uid, kind: info.isDirectory() ? "directory" : "file", nlink: info.nlink };
}
function sourceBinding() {
  return ownedApplicationSourcePaths.map(relative => {
    const file = path.join(repoRoot, relative), before = lstatSync(file);
    requireThat(before.isFile() && !before.isSymbolicLink() && before.nlink === 1 && before.size <= 8 * 1024 * 1024,
      "OWNED_APPLICATION_SOURCE_INVALID");
    const bytes = readFileSync(file), after = lstatSync(file);
    requireThat(same(stableIdentity(before), stableIdentity(after)) && before.size === after.size
      && before.mtimeMs === after.mtimeMs && before.ctimeMs === after.ctimeMs, "OWNED_APPLICATION_SOURCE_CHANGED");
    return { path: relative, sha256: digest(bytes) };
  });
}
function manifest(run) {
  RunResources.prototype.assertRoot.call(run);
  requireThat(run.scope === "A227-03", "OWNED_APPLICATION_SCOPE_REQUIRED");
  const state = run.state.ownedApplications;
  requireThat(state?.version === 1 && state.scope === "A227-03" && state.runId === run.state.runId,
    "OWNED_APPLICATION_UNREGISTERED");
  const descriptor = parseOwnedRuntimeDescriptor(state.descriptor, { expectedTaskId: "A227-03", expectedRunId: run.state.runId });
  requireThat(same(sourceBinding(), state.sourceBinding), "OWNED_APPLICATION_SOURCE_CHANGED");
  requireThat(typeof state.backendFingerprint === "string" && /^[0-9a-f]{64}$/.test(state.backendFingerprint), "OWNED_APPLICATION_INPUT_INVALID");
  const serialized = JSON.stringify(state);
  if (approved.has(run)) requireThat(approved.get(run) === serialized, "OWNED_APPLICATION_REGISTRATION_CHANGED");
  else approved.set(run, serialized); // A loaded owner is still required to prove orphanhood before any signal.
  return { state, descriptor };
}
function producerDirectories(run) {
  for (const relative of directories) {
    const matches = run.state.resources.filter(resource => resource.kind === "tree" && resource.relative === relative);
    requireThat(matches.length === 1 && matches[0].status === "CREATED", "OWNED_APPLICATION_DIRECTORY_UNREGISTERED");
    const resource = matches[0], file = RunResources.prototype.path.call(run, resource), info = lstatSync(file);
    requireThat(info.isDirectory() && !info.isSymbolicLink() && info.uid === process.getuid() && (info.mode & 0o777) === 0o700
      && info.dev === resource.identity?.device && info.ino === resource.identity?.inode
      && info.uid === resource.identity?.uid && resource.identity?.kind === "directory", "OWNED_APPLICATION_DIRECTORY_CHANGED");
  }
}
function servicesMatch(run, descriptor) {
  const services = verifyOwnedRuntimeServices(run);
  for (const role of ["postgres", "redis"]) requireThat(services[role]?.resource.id === descriptor.containers[role]
    && services[role]?.port === descriptor.ports[role], "OWNED_APPLICATION_SERVICE_MISMATCH");
}
function resourceFor(run, role) {
  requireThat(roles.includes(role), "OWNED_APPLICATION_ROLE_INVALID");
  const matches = run.state.resources.filter(resource => resource.kind === "process" && resource.relative === `application-${role}`);
  requireThat(matches.length === 1, "OWNED_APPLICATION_PROCESS_UNREGISTERED");
  const resource = matches[0];
  requireThat(resource.role === role && resource.scope === "A227-03" && resource.owner === run.state.runId
    && typeof resource.nonce === "string" && /^[0-9a-f]{32}$/.test(resource.nonce), "OWNED_APPLICATION_PROCESS_UNREGISTERED");
  return resource;
}
function rows() {
  const snapshot = processSnapshot();
  requireThat(snapshot.some(row => row.pid === process.pid), "OWNED_APPLICATION_PROCESS_INSPECTION_UNKNOWN");
  return snapshot;
}
function classification(resource) {
  requireThat(Number.isInteger(resource.groupId) && resource.groupId > 1 && Array.isArray(resource.ledger) && resource.ledger.length > 0,
    "OWNED_APPLICATION_PROCESS_UNPROVEN");
  return classifyRegressionProcessGroupLedger({ ledger: resource.ledger,
    members: selectLayerProcessMembers(resource, rows()), groupId: resource.groupId });
}
function unambiguous(value) {
  requireProcessObservation(value.drifted.length === 0 && value.unproven.length === 0, value, "identity-check");
}
function requireProcessObservation(condition, value, phase) {
  if (condition) return;
  throw Object.assign(failure("OWNED_APPLICATION_PROCESS_CHANGED"), { processObservation: processObservation(value, phase) });
}
function processObservation(value, phase) {
  const rows = key => (value[key] || []).map(row => ({ pid: row.pid, lstart: row.lstart,
    commandFingerprint: row.commandFingerprint, parentPidAtProof: row.parentPidAtProof, pgidAtProof: row.pgidAtProof }));
  return {
    phase, matching: rows("matching"), drifted: rows("drifted"), unproven: rows("unproven"),
    signaled: value.signaled || [], preSignalDrift: value.preSignalDrift || [],
  };
}
function probe(command, args, allowAbsent = false) {
  try {
    return execFileSync(command, args, { encoding: "utf8", timeout: 10000, maxBuffer: 1024 * 1024,
      env: { PATH: "/usr/bin:/bin:/usr/sbin:/sbin", LC_ALL: "en_US.UTF-8" }, stdio: ["ignore", "pipe", "pipe"] }).trim();
  } catch (error) {
    if (allowAbsent && error.status === 1 && !String(error.stderr || "").trim() && !String(error.stdout || "").trim()) return "";
    throw failure("OWNED_APPLICATION_PROCESS_INSPECTION_UNKNOWN");
  }
}
function supervisorIdentity(resource) {
  const command = probe("/bin/ps", ["-ww", "-p", String(resource.groupId), "-o", "command="]);
  const suffix = ` ${supervisor} _owned-supervise ${resource.role} ${resource.owner} ${resource.nonce}`;
  requireThat(command.endsWith(suffix) && command.slice(0, -suffix.length).endsWith(" -B"), "OWNED_APPLICATION_SUPERVISOR_CHANGED");
  const output = probe("/usr/sbin/lsof", ["-a", "-p", String(resource.groupId), "-d", "cwd", "-Fn"]);
  const names = output.split("\n").filter(line => line.startsWith("n")).map(line => line.slice(1));
  requireThat(names.length === 1 && names[0] === path.join(repoRoot, resource.role), "OWNED_APPLICATION_CWD_CHANGED");
  return { cwd: names[0], commandFingerprint: digest(command) };
}
function assertLog(run, resource) {
  requireThat(resource.log?.relative === `private/${resource.role}.log`, "OWNED_APPLICATION_LOG_CHANGED");
  const file = path.join(run.root, resource.log.relative), info = lstatSync(file);
  requireThat(info.isFile() && !info.isSymbolicLink() && info.nlink === 1 && info.uid === process.getuid()
    && (info.mode & 0o777) === 0o600 && info.dev === resource.log.device && info.ino === resource.log.inode
    && info.uid === resource.log.uid, "OWNED_APPLICATION_LOG_CHANGED");
}
function logDiagnostics(run, resource) {
  let fd;
  try {
    producerDirectories(run); assertLog(run, resource);
    fd = openSync(path.join(run.root, resource.log.relative), constants.O_RDONLY | constants.O_NOFOLLOW);
    const before = fstatSync(fd);
    const exact = info => info.isFile() && !info.isSymbolicLink() && info.nlink === 1 && info.uid === process.getuid()
      && (info.mode & 0o777) === 0o600 && info.dev === resource.log.device && info.ino === resource.log.inode
      && info.uid === resource.log.uid && Number.isSafeInteger(info.size) && info.size >= 0;
    requireThat(exact(before), "OWNED_APPLICATION_LOG_CHANGED");
    const offset = Math.max(0, before.size - diagnosticTailLimit), bytes = Buffer.alloc(before.size - offset);
    let received = 0;
    while (received < bytes.length) {
      const count = readSync(fd, bytes, received, bytes.length - received, offset + received);
      requireThat(count > 0, "OWNED_APPLICATION_LOG_CHANGED"); received += count;
    }
    const after = fstatSync(fd);
    requireThat(exact(after) && same(stableIdentity(before), stableIdentity(after)) && before.size === after.size
      && before.mtimeMs === after.mtimeMs && before.ctimeMs === after.ctimeMs, "OWNED_APPLICATION_LOG_CHANGED");
    producerDirectories(run); assertLog(run, resource);
    const lines = bytes.toString("utf8").split("\n");
    if (offset > 0) lines.shift(); // The first retained line may be incomplete.
    lines.pop(); // Only newline-terminated JSON records are eligible.
    const codes = new Set(); let childOutcome = null;
    for (const line of lines) {
      let value;
      try { value = JSON.parse(line); } catch { continue; }
      if (!value || typeof value !== "object" || Array.isArray(value)) continue;
      for (const key of ["code", "error"]) if (typeof value[key] === "string" && diagnosticCodes.has(value[key])) codes.add(value[key]);
      const outcome = value.ownedChildOutcome;
      if (Object.keys(value).length === 1 && outcome && typeof outcome === "object" && !Array.isArray(outcome)
        && Object.keys(outcome).length === 2 && Object.hasOwn(outcome, "code") && Object.hasOwn(outcome, "stopping")
        && (outcome.code === null || Number.isSafeInteger(outcome.code)) && typeof outcome.stopping === "boolean") {
        childOutcome = { code: outcome.code, stopping: outcome.stopping };
      }
    }
    return { codes: [...codes].sort(), buildFailure: lines.some(line => /\bBUILD FAILURE\b/.test(line)),
      tailTruncated: offset > 0, ...(childOutcome ? { childOutcome } : {}) };
  } catch (error) {
    throw failure(error?.code === "OWNED_APPLICATION_LOG_CHANGED" ? error.code : "OWNED_APPLICATION_LOG_DIAGNOSTICS_FAILED");
  } finally { if (fd !== undefined) closeSync(fd); }
}
function active(run, role) { return activeRuns.get(run)?.get(role); }
function recordApplicationFailure(run, handle, error, code) {
  const { resource } = handle, first = handle.monitorError === null;
  if (first) {
    // The original object stays private. Persisted and notified values contain
    // only the bounded error code, never an exception message or private input.
    handle.monitorFailure = error;
    handle.monitorError = code;
    resource.monitorError = code;
  }
  resource.monitorLastError = code;
  handle.monitorFailureCount = Math.min(handle.monitorFailureCount + 1, Number.MAX_SAFE_INTEGER);
  resource.monitorFailureCount = handle.monitorFailureCount;
  if (handle.monitor) { clearInterval(handle.monitor); handle.monitor = null; }
  if (first && handle.onFailure) {
    try {
      const result = handle.onFailure(Object.freeze({ role: resource.role, runId: resource.owner, code }));
      if (types.isPromise(result)) {
        // A synchronous callback must return void. Consume an accidental ordinary
        // native Promise rejection without waiting or invoking a caller's `then`.
        resource.monitorNotifyError = "OWNED_APPLICATION_FAILURE_NOTIFY_ASYNC";
        Promise.prototype.then.call(result, undefined, () => {});
      } else if (result !== undefined) {
        resource.monitorNotifyError = "OWNED_APPLICATION_FAILURE_NOTIFY_RESULT_INVALID";
      }
    } catch {
      // Callback exceptions are untrusted: even reading their `code` can throw.
      resource.monitorNotifyError ??= "OWNED_APPLICATION_FAILURE_NOTIFY_FAILED";
    }
  }
  // Notification must not depend on persistence. A receipt failure is secondary
  // and must not escape this event handler or prevent the owner's exact cleanup.
  try { save(run); } catch { resource.monitorReceiptError = "OWNED_APPLICATION_RECEIPT_FAILED"; }
}
function processProof(run, resource, initialize = false) {
  const identity = JSON.stringify({ owner: resource.owner, scope: resource.scope, relative: resource.relative,
    role: resource.role, nonce: resource.nonce, groupId: resource.groupId, supervisorIdentity: resource.supervisorIdentity,
    launchIntent: resource.launchIntent, launchPayloadSha256: resource.launchPayloadSha256, log: resource.log });
  if (!processProofs.has(run)) processProofs.set(run, new Map());
  const proofs = processProofs.get(run), existing = proofs.get(resource.role);
  if (existing) {
    requireThat(existing.identity === identity && same(existing.ledger, resource.ledger), "OWNED_APPLICATION_PROCESS_REGISTRATION_CHANGED");
    return existing;
  }
  requireThat(initialize, "OWNED_APPLICATION_PROCESS_UNPROVEN");
  const proof = { identity, ledger: JSON.parse(JSON.stringify(resource.ledger)) };
  proofs.set(resource.role, proof); return proof;
}
function refreshResource(run, resource, members = selectLayerProcessMembers(resource, rows())) {
  const proof = processProof(run, resource);
  if (members.length) {
    const ledger = mergeRegressionProcessGroupLedger({ ledger: proof.ledger, members, groupId: resource.groupId });
    if (!same(ledger, resource.ledger)) {
      resource.ledger = ledger; save(run); proof.ledger = JSON.parse(JSON.stringify(ledger));
    }
  }
  return classifyRegressionProcessGroupLedger({ ledger: resource.ledger, members, groupId: resource.groupId });
}
function refreshBeforeClose(run, resource) {
  assertOwnedServiceCaller(run); processProof(run, resource);
  const members = selectLayerProcessMembers(resource, rows());
  const before = classifyRegressionProcessGroupLedger({ ledger: resource.ledger, members, groupId: resource.groupId });
  // A final online observation may register newly born descendants, but must not
  // reinterpret an already registered command/start-time drift as a legal exec.
  requireProcessObservation(before.drifted.length === 0, before, "close-refresh");
  if (!before.matching.some(row => row.pid === resource.groupId)) { unambiguous(before); return; }
  requireThat(same(supervisorIdentity(resource), resource.supervisorIdentity), "OWNED_APPLICATION_SUPERVISOR_CHANGED");
  const priorPids = new Set(resource.ledger.map(row => row.pid));
  unambiguous(refreshResource(run, resource, members));
  resource.closeRefresh = { addedPids: resource.ledger.map(row => row.pid).filter(pid => !priorPids.has(pid)) };
  save(run);
}

export function refreshOwnedApplicationProcess(run, role) {
  assertOwnedServiceCaller(run); manifest(run);
  const resource = resourceFor(run, role), handle = active(run, role);
  requireThat(!handle?.monitorError, handle?.monitorError || "OWNED_APPLICATION_MONITOR_FAILED");
  requireThat(resource.status === "CREATED" && resource.launchIntent === true, "OWNED_APPLICATION_NOT_LAUNCHED");
  const observed = refreshResource(run, resource);
  unambiguous(observed);
  requireThat(observed.matching.some(row => row.pid === resource.groupId), "OWNED_APPLICATION_EXITED");
  requireThat(same(supervisorIdentity(resource), resource.supervisorIdentity), "OWNED_APPLICATION_SUPERVISOR_CHANGED");
  assertLog(run, resource);
  return { resource, observed };
}

export async function startOwnedApplication(run, role, input, { checkCancellation = () => {}, onFailure } = {}) {
  assertOwnedServiceCaller(run);
  requireThat(run.scope === "A227-03" && roles.includes(role) && typeof checkCancellation === "function", "OWNED_APPLICATION_INPUT_INVALID");
  requireThat(onFailure === undefined || typeof onFailure === "function" && !types.isProxy(onFailure)
    && !types.isAsyncFunction(onFailure) && !types.isGeneratorFunction(onFailure), "OWNED_APPLICATION_FAILURE_NOTIFY_INVALID");
  const values = record(input, ["descriptor", "toolchain", "backendFingerprint", ...(role === "backend" ? ["password"] : [])]);
  const descriptor = parseOwnedRuntimeDescriptor(values.descriptor, { expectedTaskId: "A227-03", expectedRunId: run.state.runId });
  const toolchain = toolchainFor(values.toolchain);
  requireThat(typeof values.backendFingerprint === "string" && /^[0-9a-f]{64}$/.test(values.backendFingerprint)
    && (role !== "backend" || typeof values.password === "string" && /^[0-9a-f]{48}$/.test(values.password)), "OWNED_APPLICATION_INPUT_INVALID");
  checkCancellation(); servicesMatch(run, descriptor); producerDirectories(run);
  const registration = { version: 1, scope: "A227-03", runId: run.state.runId, descriptor, toolchain,
    backendFingerprint: values.backendFingerprint, sourceBinding: sourceBinding() };
  if (run.state.ownedApplications) requireThat(same(manifest(run).state, registration), "OWNED_APPLICATION_REGISTRATION_CHANGED");
  else { run.state.ownedApplications = registration; approved.set(run, JSON.stringify(registration)); save(run); }
  requireThat(!run.state.resources.some(resource => resource.relative === `application-${role}`), "OWNED_APPLICATION_ALREADY_REGISTERED");
  let resource, child, descriptorFd = null, handle, spawnAttempted = false;
  try {
    resource = RunResources.prototype.intent.call(run, "process", `application-${role}`, "owned application supervisor and complete process ledger");
    Object.assign(resource, { role, nonce: randomBytes(16).toString("hex"), ledger: [], launchIntent: false }); save(run);
    producerDirectories(run);
    const logPath = path.join(run.root, "private", `${role}.log`);
    descriptorFd = openSync(logPath, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
    const logInfo = fstatSync(descriptorFd);
    resource.log = { relative: `private/${role}.log`, ...stableIdentity(logInfo) };
    producerDirectories(run); assertLog(run, resource); save(run);
    checkCancellation(); assertOwnedServiceCaller(run); manifest(run);
    spawnAttempted = true;
    child = spawn(python, ["-B", supervisor, "_owned-supervise", role, run.state.runId, resource.nonce], {
      cwd: path.join(repoRoot, role), detached: true,
      env: { HOME: toolchain.home, PATH: "/usr/bin:/bin:/usr/sbin:/sbin", LANG: "C", LC_ALL: "en_US.UTF-8" },
      stdio: ["pipe", descriptorFd, descriptorFd],
    });
    handle = { child, resource, closed: false, launchAttempted: false, monitor: null, monitorError: null,
      monitorFailure: null, monitorFailureCount: 0, onFailure, outcome: null };
    if (!activeRuns.has(run)) activeRuns.set(run, new Map());
    activeRuns.get(run).set(role, handle);
    child.once("error", () => { handle.outcome = { spawnError: true }; });
    child.once("close", (code, signal) => { handle.closed = true; handle.outcome ??= { code, signal }; });
    child.stdin?.on("error", error => recordApplicationFailure(run, handle, error, "OWNED_APPLICATION_INPUT_WRITE_FAILED"));
    closeSync(descriptorFd); descriptorFd = null;
    if (!child.pid) {
      resource.spawnFailed = true; resource.status = "RELEASED"; save(run);
      throw failure("OWNED_APPLICATION_SPAWN_FAILED");
    }
    resource.groupId = child.pid; save(run);
    const observed = rows(), root = observed.find(row => row.pid === child.pid);
    requireThat(root?.pgid === child.pid && root.parentPid === process.pid, "OWNED_APPLICATION_SUPERVISOR_UNPROVEN");
    resource.ledger = mergeRegressionProcessGroupLedger({ ledger: [], members: selectLayerProcessMembers(resource, observed), groupId: child.pid });
    requireThat(resource.ledger.length === 1 && resource.ledger[0].pid === child.pid, "OWNED_APPLICATION_EARLY_CHILD");
    resource.supervisorIdentity = supervisorIdentity(resource);
    const payload = { version: 1, taskId: "A227-03", runId: run.state.runId, role, nonce: resource.nonce,
      descriptor, toolchain, backendFingerprint: values.backendFingerprint, ...(role === "backend" ? { password: values.password } : {}) };
    const raw = JSON.stringify(payload);
    resource.launchPayloadSha256 = digest(raw); resource.launchIntent = true; resource.status = "CREATED";
    processProof(run, resource, true);
    save(run);
    checkCancellation(); assertOwnedServiceCaller(run); manifest(run); assertLog(run, resource);
    unambiguous(classification(resource));
    requireThat(same(supervisorIdentity(resource), resource.supervisorIdentity), "OWNED_APPLICATION_SUPERVISOR_CHANGED");
    handle.launchAttempted = true;
    await new Promise((resolve, reject) => {
      const failed = () => reject(failure("OWNED_APPLICATION_INPUT_WRITE_FAILED"));
      child.stdin.once("error", failed);
      child.stdin.end(raw + "\nlaunch\n", error => {
        child.stdin.removeListener("error", failed);
        if (error) {
          recordApplicationFailure(run, handle, error, "OWNED_APPLICATION_INPUT_WRITE_FAILED");
          failed();
        } else resolve();
      });
    });
    requireThat(!handle.monitorError, handle.monitorError || "OWNED_APPLICATION_INPUT_WRITE_FAILED");
    handle.monitor = setInterval(() => {
      try { refreshOwnedApplicationProcess(run, role); }
      catch (error) {
        recordApplicationFailure(run, handle, error, safeCode(error, "OWNED_APPLICATION_MONITOR_FAILED"));
      }
    }, 300);
    handle.monitor.unref?.();
    return Object.freeze({ role, runId: run.state.runId });
  } catch (error) {
    if (descriptorFd !== null) { try { closeSync(descriptorFd); } catch { /* The original failure remains primary. */ } }
    try { child?.stdin?.destroy(); } catch { /* No launch retry after an uncertain pipe write. */ }
    if (!spawnAttempted && resource) {
      resource.spawnFailed = true; resource.status = "RELEASED";
      try { save(run); } catch { /* Retain the original setup error; the owner still performs cleanup. */ }
    }
    throw failure(safeCode(error, "OWNED_APPLICATION_START_FAILED"));
  }
}

export function verifyOwnedApplicationProcess(run, role) {
  const { resource, observed } = refreshOwnedApplicationProcess(run, role);
  const { descriptor } = manifest(run); servicesMatch(run, descriptor);
  const port = descriptor.ports[role === "backend" ? "api" : "frontend"];
  const output = probe("/usr/sbin/lsof", ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-Fpn"], true);
  if (!output) return { ready: false, role, port, pids: [] };
  let pid = null; const listeners = new Set();
  for (const line of output.split("\n").filter(Boolean)) {
    if (/^p[0-9]+$/.test(line)) { pid = Number(line.slice(1)); continue; }
    if (line.startsWith("f")) continue;
    requireThat(line.startsWith("n") && pid && line.slice(1) === `127.0.0.1:${port}`, "OWNED_APPLICATION_LISTENER_CHANGED");
    requireThat(observed.matching.some(row => row.pid === pid), "OWNED_APPLICATION_LISTENER_UNOWNED");
    const cwd = probe("/usr/sbin/lsof", ["-a", "-p", String(pid), "-d", "cwd", "-Fn"])
      .split("\n").filter(value => value.startsWith("n")).map(value => value.slice(1));
    requireThat(cwd.length === 1 && cwd[0] === path.join(repoRoot, role), "OWNED_APPLICATION_CWD_CHANGED");
    listeners.add(pid);
  }
  requireThat(listeners.size > 0, "OWNED_APPLICATION_PROCESS_INSPECTION_UNKNOWN");
  const final = classification(resource); unambiguous(final);
  requireThat([...listeners].every(value => final.matching.some(row => row.pid === value)), "OWNED_APPLICATION_LISTENER_CHANGED");
  return { ready: true, role, port, pids: [...listeners].sort((a, b) => a - b) };
}

export async function closeOwnedApplicationProcesses(run) {
  assertOwnedServiceCaller(run, true);
  const resources = run.state.resources.filter(resource => resource.kind === "process"
    && roles.some(role => resource.relative === `application-${role}`));
  if (!run.state.ownedApplications) {
    requireThat(resources.length === 0, "OWNED_APPLICATION_UNREGISTERED");
    return { closed: RunResources.prototype.processesClosed.call(run) };
  }
  manifest(run);
  const recordFailure = (error, resource) => {
    if (resource && error?.processObservation) resource.closeObservation = error.processObservation;
    run.state.cleanup = "CLEANUP_PENDING";
    run.state.recoveryErrors.push({ code: safeCode(error, "OWNED_APPLICATION_CLOSE_FAILED"), ...(resource ? { role: resource.role } : {}) });
    try { save(run); }
    catch { run.state.recoveryErrors.push({ code: "OWNED_APPLICATION_RECEIPT_FAILED", ...(resource ? { role: resource.role } : {}) }); }
  };
  for (const resource of resources) {
    const handle = active(run, resource.role);
    try {
      assertOwnedServiceCaller(run, true); manifest(run);
      requireThat(resourceFor(run, resource.role) === resource, "OWNED_APPLICATION_PROCESS_UNREGISTERED");
      try {
        if (handle?.launchAttempted && resource.status === "CREATED") refreshBeforeClose(run, resource);
      } finally { if (handle?.monitor) { clearInterval(handle.monitor); handle.monitor = null; } }
      try { handle?.child.stdin?.destroy(); } catch { throw failure("OWNED_APPLICATION_INPUT_CLOSE_FAILED"); }
      if (resource.spawnFailed === true && resource.status === "RELEASED" && !resource.groupId) continue;
      if (handle && !handle.launchAttempted) {
        const deadline = performance.now() + 15000;
        while (!handle.closed && performance.now() < deadline) await sleep(100);
        requireThat(handle.closed && resource.groupId === handle.child.pid
          && selectLayerProcessMembers(resource, rows()).length === 0, "OWNED_APPLICATION_PRELAUNCH_CLOSE_UNKNOWN");
        resource.status = "RELEASED"; resource.disposition = "PRELAUNCH_SUPERVISOR_CLOSED"; save(run); continue;
      }
      let observed = classification(resource); unambiguous(observed);
      if (observed.matching.some(row => row.pid === resource.groupId)) {
        requireThat(same(supervisorIdentity(resource), resource.supervisorIdentity), "OWNED_APPLICATION_SUPERVISOR_CHANGED");
      } else if (!handle) {
        requireThat(observed.matching.length === 0, "OWNED_APPLICATION_RECOVERY_ROOT_UNPROVEN");
      }
      // Recovery may bind only the already persisted, currently matching ledger.
      // It never refreshes/adopts a new PID while granting signal authority.
      processProof(run, resource, !handle);
      if (resource.status === "RELEASED") { requireThat(observed.matching.length === 0, "OWNED_APPLICATION_REAPPEARED"); continue; }
      const sent = new Set(), stopSignaling = Symbol("owned-role-wait-only");
      let waitOnly = false;
      const observeClose = phase => {
        assertOwnedServiceCaller(run, true); manifest(run); processProof(run, resource);
        const members = selectLayerProcessMembers(resource, rows());
        const current = classifyRegressionProcessGroupLedger({ ledger: resource.ledger, members, groupId: resource.groupId });
        if (phase === "before-signal" && current.matching.some(row => row.pid === resource.groupId)) {
          requireThat(same(supervisorIdentity(resource), resource.supervisorIdentity), "OWNED_APPLICATION_SUPERVISOR_CHANGED");
        }
        const observation = { ...current, signaled: [...sent] };
        requireProcessObservation(current.unproven.length === 0 && current.drifted.every(row =>
          resource.ledger.some(prior => prior.pid === row.pid && prior.lstart === row.lstart)), observation, phase);
        if (current.drifted.length) {
          // This capability comes only from an actual successful signal in this
          // role and this invocation. It grants waiting, never another signal.
          requireProcessObservation(sent.size > 0, observation, phase);
          if (!waitOnly) {
            waitOnly = true;
            resource.closeObservation = processObservation(observation, phase);
            resource.closeWaitOnly = { reason: "COMM_CHANGE_AFTER_OWNED_TERM", observation: resource.closeObservation };
            save(run);
          }
        }
        return { members, current };
      };
      if (observed.matching.length) {
        resource.closeIntent = { signal: "SIGTERM" }; save(run);
        let result;
        try {
          result = signalLayerProcessLedger(resource, {
            snapshotMembers: () => {
              const { members } = observeClose("signal-snapshot");
              if (waitOnly) throw stopSignaling;
              return members;
            },
            signalProcess: (pid, signal) => {
              const { current } = observeClose("before-signal");
              if (waitOnly) throw stopSignaling;
              requireThat(current.matching.some(row => row.pid === pid) && signal === "SIGTERM", "OWNED_APPLICATION_PROCESS_CHANGED");
              process.kill(pid, signal); sent.add(pid);
            },
          });
        } catch (error) {
          if (error !== stopSignaling) throw error;
        } finally { resource.closeSignals = [...sent]; }
        save(run);
        if (result) requireProcessObservation(!result.ambiguous || canAwaitSignaledProcessExit(result, resource.ledger), result, "after-signals");
      }
      const deadline = performance.now() + 15000;
      while (true) {
        observed = observeClose("awaiting-exit").current;
        if (observed.matching.length === 0 && observed.drifted.length === 0 && (!handle || handle.closed)) break;
        requireThat(performance.now() < deadline, "OWNED_APPLICATION_CLOSE_TIMEOUT");
        await sleep(100);
      }
      resource.status = "RELEASED"; resource.disposition = "EXACT_PROCESS_IDENTITIES_ABSENT";
      if (handle) resource.outcome = { code: Number.isInteger(handle.outcome?.code) ? handle.outcome.code : null,
        signal: typeof handle.outcome?.signal === "string" && /^SIG[A-Z0-9]{1,12}$/.test(handle.outcome.signal) ? handle.outcome.signal : null,
        ...(handle.outcome?.spawnError ? { spawnError: true } : {}) };
      else if (!resource.outcome) resource.exitObservation = "ORPHAN_IDENTITIES_ABSENT_OUTCOME_UNAVAILABLE";
      save(run);
      if (resource.outcome) requireThat(resource.outcome.code === 0 && resource.outcome.signal === null && !resource.outcome.spawnError,
        "OWNED_APPLICATION_EXIT_FAILED");
    } catch (error) { recordFailure(error, resource); }
    finally { if (handle?.monitor) { clearInterval(handle.monitor); handle.monitor = null; } }
  }
  let closed = false;
  try { closed = RunResources.prototype.processesClosed.call(run); requireThat(closed, "PROCESS_STILL_ACTIVE"); }
  catch (error) { recordFailure(error); }
  if (closed) for (const resource of resources) {
    if (!["CREATED", "RELEASED"].includes(resource.status) || !resource.log || resource.diagnostics) continue;
    try {
      assertOwnedServiceCaller(run, true); manifest(run);
      requireThat(resourceFor(run, resource.role) === resource, "OWNED_APPLICATION_PROCESS_UNREGISTERED");
      if (resource.status === "CREATED") processProof(run, resource, !active(run, resource.role));
      resource.diagnostics = logDiagnostics(run, resource); save(run);
    } catch (error) { recordFailure(error, resource); }
  }
  try { save(run); } catch (error) { recordFailure(error); }
  return { closed: closed && run.state.recoveryErrors.length === 0 };
}
