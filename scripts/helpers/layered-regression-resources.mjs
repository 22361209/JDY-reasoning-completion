import { execFileSync, spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  appendFileSync, closeSync, constants, existsSync, fsyncSync, lstatSync, mkdirSync,
  openSync, readFileSync, readdirSync, realpathSync, renameSync, writeFileSync
} from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import {
  classifyRegressionProcessGroupLedger, mergeRegressionProcessGroupLedger,
  signalRegressionProcessGroupLedger, selectRegressionProcessOwnershipMembers
} from "./regression-process-tree.mjs";

export const repoRoot = path.resolve(import.meta.dirname, "../..");
export const taskRoot = path.join(repoRoot, "verification/runs/A226");
const runBindings = new WeakMap();
const runOwnership = new WeakMap();
const acquiredLeases = new WeakMap();
const uuidV4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}(?![\s\S])/;
const unlinkHelper = path.join(import.meta.dirname, "regression-safe-unlink.py");
export const digest = (value) => createHash("sha256").update(value).digest("hex");
export function requireThat(condition, code) {
  if (!condition) throw Object.assign(new Error(code), { code });
}
export function taskRootFor(scope = "A226") {
  requireThat(scope === "A226" || scope === "A227-03", "INVALID_RESOURCE_SCOPE");
  return scope === "A226" ? taskRoot : path.join(repoRoot, "verification/runs/A227-03");
}
function validateRunId(runId, scope) {
  taskRootFor(scope);
  requireThat(typeof runId === "string" && (scope === "A226" ? /^[a-z0-9-]{8,90}$/ : uuidV4).test(runId), "INVALID_RUN_ID");
}
const scopeFields = (scope) => scope === "A226" ? {} : { scope };
const hasScope = (record, scope) => record && (scope === "A226"
  ? record.scope === undefined || record.scope === "A226" : record.scope === scope);
function runBinding(run) {
  const binding = runBindings.get(run);
  requireThat(binding, "OWNER_MISMATCH");
  return binding;
}
const identityKey = ({ device, inode, uid, kind }) => ({ device, inode, uid, kind });
const leaseOwnership = (lease) => ({ scope: lease?.scope, runId: lease?.runId, token: lease?.token,
  owner: lease?.owner, identity: lease?.identity, rootIdentity: lease?.rootIdentity, journalIdentity: lease?.journalIdentity });
function approveRunOwnership(run, rootIdentity, lease) {
  const { scope, runId } = runBinding(run);
  if (scope === "A226") return;
  requireThat(!runOwnership.has(run) && hasScope(lease, scope) && lease.runId === runId
    && typeof lease.token === "string" && uuidV4.test(lease.token)
    && Number.isInteger(lease.owner?.pid) && lease.owner.pid > 1
    && typeof lease.owner.lstart === "string" && lease.owner.lstart.length > 0
    && /^[0-9a-f]{64}$/.test(lease.owner.commandFingerprint || "")
    && lease.identity?.kind === "file" && lease.rootIdentity?.kind === "directory"
    && lease.journalIdentity?.kind === "file", "LEASE_REGISTRATION_CHANGED");
  requireThat(sameIdentity(metadata(path.join(taskRootFor(scope), "run-intents.ndjson")), lease.journalIdentity), "LEASE_JOURNAL_CHANGED");
  const approved = Object.freeze({ rootIdentity: JSON.stringify(rootIdentity), parent: JSON.stringify(lease.owner),
    lease: JSON.stringify(leaseOwnership(lease)), journalIdentity: Object.freeze({ ...lease.journalIdentity }) });
  requireThat(JSON.stringify(run.state.rootIdentity) === approved.rootIdentity
    && JSON.stringify(run.state.parent) === approved.parent
    && JSON.stringify(leaseOwnership(run.state.lease)) === approved.lease, "LEASE_REGISTRATION_CHANGED");
  runOwnership.set(run, approved);
}

function metadata(file) {
  const s = lstatSync(file);
  requireThat(!s.isSymbolicLink() && (s.isFile() || s.isDirectory()), "UNSAFE_ENTRY");
  requireThat(s.uid === process.getuid() && (s.isDirectory() || s.nlink === 1), "OWNER_OR_LINK_CHANGED");
  return { device: s.dev, inode: s.ino, uid: s.uid, kind: s.isDirectory() ? "directory" : "file",
    nlink: s.nlink, size: s.size, mtimeMs: s.mtimeMs, ctimeMs: s.ctimeMs,
    ...(s.isFile() ? { sha256: digest(readFileSync(file)) } : {}) };
}
function assertJournalFileIdentity(file, expected) {
  // A path/save guard needs stable file identity, not a hash of every historical
  // journal byte. Journal contents are verified at acquisition/load/release.
  const s = lstatSync(file);
  requireThat(s.isFile() && !s.isSymbolicLink() && s.uid === process.getuid() && s.nlink === 1
    && sameIdentity({ device: s.dev, inode: s.ino, uid: s.uid, kind: "file" }, expected), "LEASE_JOURNAL_CHANGED");
}
const sameIdentity = (a, b) => ["device", "inode", "uid", "kind"].every((k) => a[k] === b[k]);
function pathIsAbsent(file) {
  try { lstatSync(file); return false; }
  catch (error) { if (error.code === "ENOENT") return true; throw error; }
}
function safeAncestors(file) {
  const relative = path.relative(repoRoot, file);
  requireThat(relative && !relative.startsWith("..") && !path.isAbsolute(relative), "ROOT_ESCAPE");
  let current = repoRoot;
  requireThat(realpathSync(current) === current, "SYMLINK_ROOT");
  for (const part of relative.split(path.sep)) {
    current = path.join(current, part);
    if (existsSync(current) || (() => { try { lstatSync(current); return true; } catch { return false; } })()) {
      const s = lstatSync(current);
      requireThat(s.isDirectory() && !s.isSymbolicLink() && s.uid === process.getuid(), "UNSAFE_ANCESTOR");
    } else break;
  }
}
function durableAppend(file, value) {
  if (existsSync(file)) {
    const s = lstatSync(file);
    requireThat(s.isFile() && !s.isSymbolicLink() && s.nlink === 1 && s.uid === process.getuid(), "UNSAFE_LEDGER");
  }
  const fd = openSync(file, constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT | constants.O_NOFOLLOW, 0o600);
  try { appendFileSync(fd, JSON.stringify(value) + "\n"); fsyncSync(fd); } finally { closeSync(fd); }
}
export function processSnapshot() {
  const output = execFileSync("ps", ["-ww", "-axo", "pid=,ppid=,pgid=,state=,lstart=,comm="], { encoding: "utf8" });
  return output.split("\n").flatMap((line) => {
    const m = line.match(/^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(\S+\s+\S+\s+\d+\s+\S+\s+\d+)\s+(.+)$/);
    return m && !m[4].startsWith("Z") ? [{ pid: +m[1], parentPid: +m[2], pgid: +m[3],
      lstart: m[5].replace(/\s+/g, " "), commandFingerprint: digest(m[6]) }] : [];
  });
}
function identityState(expected, rows = processSnapshot()) {
  const found = rows.find((p) => p.pid === expected?.pid);
  return !found ? "ABSENT" : found.lstart === expected.lstart && found.commandFingerprint === expected.commandFingerprint ? "MATCH" : "DRIFT";
}
export function selectLayerProcessMembers(resource, rows = processSnapshot()) {
  return selectRegressionProcessOwnershipMembers({ members: rows, groupId: resource.groupId,
    persistedPids: resource.ledger.map((r) => r.pid),
    persistedProcessGroups: resource.ledger.map((r) => r.pgidAtProof) });
}
export function canAwaitSignaledProcessExit(result, ledger) {
  // A command-name transition observed AFTER a verified signal can be resolved
  // by exact absence. Never forgive PID/start-time drift or an unsignaled member.
  return Array.isArray(result.preSignalDrift) && result.preSignalDrift.length === 0
    && result.unproven.length === 0 && result.drifted.length > 0
    && result.drifted.every((p) => result.signaled.includes(p.pid)
      && ledger.some((e) => e.pid === p.pid && e.lstart === p.lstart));
}
export function signalLayerProcessLedger(resource, { snapshotMembers = () => selectLayerProcessMembers(resource),
  signalProcess = (pid, signal) => process.kill(pid, signal) } = {}) {
  const sent = new Set(), preSignalDrift = new Set();
  const result = signalRegressionProcessGroupLedger({ ledger: resource.ledger, groupId: resource.groupId, signal: "SIGTERM",
    snapshotMembers: () => {
      const members = snapshotMembers();
      const observed = classifyRegressionProcessGroupLedger({ ledger: resource.ledger, members, groupId: resource.groupId });
      for (const p of observed.drifted) if (!sent.has(p.pid)) preSignalDrift.add(p.pid);
      return members;
    },
    signalProcess: (pid, signal) => { signalProcess(pid, signal); sent.add(pid); } });
  return { ...result, preSignalDrift: [...preSignalDrift] };
}
export function installRunSignals(run) {
  const interrupt = (signal) => { run.state.interruptionSignal ??= signal; run.save(); };
  const int = () => interrupt("SIGINT"), term = () => interrupt("SIGTERM");
  process.on("SIGINT", int); process.on("SIGTERM", term);
  return { check() { requireThat(!run.state.interruptionSignal, "INTERRUPTED"); },
    close() { process.removeListener("SIGINT", int); process.removeListener("SIGTERM", term); } };
}

export function acquireLayerLease(runId = randomUUID(), scope = "A226") {
  validateRunId(runId, scope);
  const scopedRoot = taskRootFor(scope);
  if (scope !== "A226" && !pathIsAbsent(scopedRoot)) {
    safeAncestors(scopedRoot);
    const prior = pathIsAbsent(path.join(scopedRoot, "run-intents.ndjson")) ? [] : readIntentJournal(scopedRoot);
    requireThat(!prior.some(entry => entry.runId === runId) && pathIsAbsent(path.join(scopedRoot, runId)), "RUN_ID_CONSUMED");
  }
  const owner = processSnapshot().find((p) => p.pid === process.pid);
  requireThat(owner, "PARENT_IDENTITY_UNPROVEN");
  safeAncestors(scopedRoot); mkdirSync(scopedRoot, { recursive: true, mode: 0o700 }); safeAncestors(scopedRoot);
  const file = path.join(scopedRoot, "active-run.json"), token = randomUUID();
  const journal = path.join(scopedRoot, "run-intents.ndjson");
  durableAppend(journal, { event: "lease-intent", token, runId, owner, responsibility: `${scope} runner`, ...scopeFields(scope) });
  const journalFields = scope === "A226" ? {} : { journalIdentity: identityKey(metadata(journal)) };
  const fd = openSync(file, "wx", 0o600); // simultaneous normal runs cannot both pass admission
  try { writeFileSync(fd, JSON.stringify({ token, runId, owner, ...scopeFields(scope), ...journalFields }) + "\n"); fsyncSync(fd); } finally { closeSync(fd); }
  const expected = metadata(file), root = metadata(scopedRoot);
  if (scope !== "A226") requireThat(sameIdentity(metadata(journal), journalFields.journalIdentity), "LEASE_JOURNAL_CHANGED");
  durableAppend(journal, { event: "lease-created", token, runId, owner, identity: expected, rootIdentity: root, ...scopeFields(scope), ...journalFields });
  const proof = Object.freeze({ token, runId, scope, owner: Object.freeze({ ...owner }),
    identity: Object.freeze({ ...expected }), rootIdentity: Object.freeze({ ...root }),
    ...(scope === "A226" ? {} : { journalIdentity: Object.freeze({ ...journalFields.journalIdentity }) }) });
  const acquired = { proof, released: false };
  const lease = { token, runId, identity: expected, rootIdentity: root, ...scopeFields(scope), ...journalFields, release() {
    if (acquired.released) return;
    releaseExactLease(proof);
    acquired.released = true;
  } };
  acquiredLeases.set(lease, acquired);
  return lease;
}
export function hasExactLayerLeaseReleaseIntent(entries, { token, runId, owner, identity: expected, rootIdentity: root, journalIdentity, scope = "A226" }) {
  taskRootFor(scope);
  const created = entries.filter((e) => e.event === "lease-created" && e.token === token);
  requireThat(created.length === 1 && hasScope(created[0], scope) && created[0].runId === runId
    && JSON.stringify(created[0].owner) === JSON.stringify(owner)
    && JSON.stringify(created[0].identity) === JSON.stringify(expected)
    && (scope === "A226" || JSON.stringify(created[0].journalIdentity) === JSON.stringify(journalIdentity))
    && sameIdentity(created[0].rootIdentity, root), "LEASE_REGISTRATION_CHANGED");
  return entries.some((e) => e.event === "lease-release-intent" && e.token === token && hasScope(e, scope)
    && e.runId === runId && JSON.stringify(e.owner) === JSON.stringify(owner)
    && (scope === "A226" || JSON.stringify(e.journalIdentity) === JSON.stringify(journalIdentity))
    && JSON.stringify(e.identity) === JSON.stringify(expected) && sameIdentity(e.rootIdentity, root));
}
function readIntentJournal(scopedRoot, expectedIdentity = null) {
  const file = path.join(scopedRoot, "run-intents.ndjson"), before = metadata(file);
  if (expectedIdentity) requireThat(sameIdentity(before, expectedIdentity), "LEASE_JOURNAL_CHANGED");
  const entries = readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map(JSON.parse);
  requireThat(JSON.stringify(metadata(file)) === JSON.stringify(before), "LEASE_REGISTRATION_CHANGED");
  return entries;
}
function verifyLease(proof, { scope, runId, parent = null, recovering = false, releasing = false }) {
  validateRunId(runId, scope);
  requireThat(hasScope(proof, scope) && proof.runId === runId, "LEASE_SCOPE_OR_RUN_MISMATCH");
  const { token, owner, identity: expected, rootIdentity: root } = proof;
  requireThat(typeof token === "string" && token.length > 0 && expected && root
    && Number.isInteger(owner?.pid) && owner.pid > 1 && typeof owner.lstart === "string" && owner.lstart.length > 0
    && /^[0-9a-f]{64}$/.test(owner.commandFingerprint || ""), "LEASE_UNPROVEN");
  const scopedRoot = taskRootFor(scope), file = path.join(scopedRoot, "active-run.json");
  safeAncestors(scopedRoot);
  requireThat(sameIdentity(metadata(scopedRoot), root), "LEASE_ROOT_CHANGED");
  requireThat(scope === "A226" || proof.journalIdentity?.kind === "file", "LEASE_REGISTRATION_CHANGED");
  const entries = readIntentJournal(scopedRoot, scope === "A226" ? null : proof.journalIdentity);
  if (scope !== "A226") requireThat(entries.filter((entry) => entry.event === "lease-created" && entry.runId === runId).length === 1,
    "LEASE_REGISTRATION_CHANGED");
  const exactIntent = hasExactLayerLeaseReleaseIntent(entries, { ...proof, scope });
  if (!recovering && !releasing) requireThat(!exactIntent
    && !entries.some((entry) => entry.event === "lease-released" && entry.token === token), "LEASE_ALREADY_RELEASED");
  if (pathIsAbsent(file)) {
    requireThat((recovering || releasing) && exactIntent, "LEASE_MISSING_WITHOUT_RELEASE_INTENT");
  } else {
    requireThat(JSON.stringify(metadata(file)) === JSON.stringify(expected), "LEASE_IDENTITY_CHANGED");
    const live = JSON.parse(readFileSync(file, "utf8"));
    requireThat(hasScope(live, scope) && live.token === token && live.runId === runId
      && JSON.stringify(live.owner) === JSON.stringify(owner)
      && (scope === "A226" || JSON.stringify(live.journalIdentity) === JSON.stringify(proof.journalIdentity))
      && JSON.stringify(metadata(file)) === JSON.stringify(expected), "LEASE_IDENTITY_CHANGED");
  }
  if (recovering) requireThat(identityState(owner) === "ABSENT", "INITIALIZATION_OUTCOME_UNKNOWN");
  else if (!releasing) requireThat(JSON.stringify(owner) === JSON.stringify(parent), "LEASE_OWNER_CHANGED");
  return exactIntent;
}
function releaseExactLease({ token, runId, owner, identity: expected, rootIdentity: root, journalIdentity, scope = "A226" }) {
  const scopedRoot = taskRootFor(scope), file = path.join(scopedRoot, "active-run.json");
  const proof = { token, runId, owner, identity: expected, rootIdentity: root, ...scopeFields(scope),
    ...(scope === "A226" ? {} : { journalIdentity }) };
  const exactIntent = verifyLease(proof, { scope, runId, releasing: true });
  const journal = path.join(scopedRoot, "run-intents.ndjson");
  // Missing is accepted only after this exact identity had a durable release
  // intent. A replacement lock (including a dangling symlink) is never absence.
  if (pathIsAbsent(file)) {
    requireThat(exactIntent, "LEASE_MISSING_WITHOUT_RELEASE_INTENT");
    durableAppend(journal, { event: "lease-released", ...proof, disposition: "ABSENT_AFTER_RELEASE_INTENT" });
    return;
  }
  requireThat(JSON.stringify(metadata(file)) === JSON.stringify(expected)
    && JSON.parse(readFileSync(file, "utf8")).token === token, "LEASE_IDENTITY_CHANGED");
  if (!exactIntent) durableAppend(journal, { event: "lease-release-intent", ...proof });
  requireThat(JSON.stringify(metadata(file)) === JSON.stringify(expected), "LEASE_IDENTITY_CHANGED");
  const rootFd = openSync(scopedRoot, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
  const capability = { root: { device: root.device, inode: root.inode, uid: root.uid }, ancestors: [],
    leaf: { name: path.basename(file), device: expected.device, inode: expected.inode, uid: expected.uid, kind: "file", nlink: 1 } };
  try {
    execFileSync("/usr/bin/python3", ["-I", "-S", unlinkHelper, JSON.stringify(capability)], { stdio: ["ignore", "ignore", "pipe", rootFd] });
    fsyncSync(rootFd);
  }
  finally { closeSync(rootFd); }
  durableAppend(journal, { event: "lease-released", ...proof });
}
export function releaseRecoveredLayerLease(run) {
  const { scope, runId } = runBinding(run);
  run.assertRoot();
  if (!run.state.lease || run.state.lease.status === "RELEASED") return;
  run.assertOrphan(); requireThat(run.processesClosed(), "PROCESS_STILL_ACTIVE");
  requireThat(hasScope(run.state.lease, scope)
    && (scope === "A226" || run.state.lease.runId === runId), "LEASE_SCOPE_OR_RUN_MISMATCH");
  releaseExactLease({ ...run.state.lease, runId, owner: run.state.parent, scope });
  run.state.lease.status = "RELEASED"; run.save();
}

export class RunResources {
  static create(tier, runId = randomUUID(), lease = null, scope = "A226") {
    validateRunId(runId, scope);
    // Fail before allocating a root when the host denies process identity inspection.
    const parent = processSnapshot().find((p) => p.pid === process.pid);
    requireThat(parent, "PARENT_IDENTITY_UNPROVEN");
    requireThat(scope === "A226" || lease, "LEASE_REQUIRED");
    let proof = null;
    if (lease) {
      const acquired = acquiredLeases.get(lease);
      requireThat(acquired, "LEASE_UNPROVEN");
      proof = acquired.proof;
      requireThat(proof.scope === scope && proof.runId === runId && hasScope(lease, scope), "LEASE_SCOPE_OR_RUN_MISMATCH");
      requireThat(!acquired.released, "LEASE_ALREADY_RELEASED");
      requireThat(lease.token === proof.token && lease.runId === runId
        && JSON.stringify(lease.identity) === JSON.stringify(proof.identity)
        && JSON.stringify(lease.rootIdentity) === JSON.stringify(proof.rootIdentity)
        && (scope === "A226" || JSON.stringify(lease.journalIdentity) === JSON.stringify(proof.journalIdentity)), "LEASE_UNPROVEN");
      verifyLease(proof, { scope, runId, parent });
    }
    return RunResources.#initialize(tier, runId, proof, scope, parent);
  }
  // Only load's explicit orphan path may initialize from a persisted dead-owner lease.
  static #initialize(tier, runId, lease, scope, parent) {
    const scopedRoot = taskRootFor(scope);
    safeAncestors(scopedRoot);
    mkdirSync(scopedRoot, { recursive: true, mode: 0o700 });
    safeAncestors(scopedRoot);
    const root = path.join(scopedRoot, runId);
    const intentions = path.join(scopedRoot, "run-intents.ndjson");
    durableAppend(intentions, { event: "intent", runId, tier, root, owner: scope, responsibility: `${scope} runner`, ...scopeFields(scope) });
    mkdirSync(root, { mode: 0o700 }); // exclusive: a consumed run is never reused
    const rootIdentity = metadata(root);
    durableAppend(intentions, { event: "created", runId, rootIdentity, ...scopeFields(scope) });
    const run = new RunResources(root, scope);
    run.state = { version: 1, runId, tier, owner: scope, root, rootIdentity, ...scopeFields(scope),
      parent, resources: [],
      ...(lease ? { lease: { token: lease.token, identity: { ...lease.identity }, rootIdentity: { ...lease.rootIdentity }, status: "CREATED",
        ...(scope === "A226" ? {} : { scope, runId, owner: { ...parent }, journalIdentity: { ...lease.journalIdentity } }) } } : {}),
      firstError: null, recoveryErrors: [], cleanupErrors: [], business: "NOT_RUN", cleanup: "CLEANUP_PENDING",
      startedAt: new Date().toISOString(), reviewAt: new Date(Date.now() + 86400_000).toISOString() };
    requireThat(run.state.parent, "PARENT_IDENTITY_UNPROVEN");
    approveRunOwnership(run, rootIdentity, lease);
    run.save();
    return run;
  }
  static load(runId, scope = "A226") {
    validateRunId(runId, scope);
    const scopedRoot = taskRootFor(scope), root = path.join(scopedRoot, runId);
    safeAncestors(root);
    const run = new RunResources(root, scope);
    const intents = readIntentJournal(scopedRoot);
    const created = intents.filter((x) => x.event === "created" && x.runId === runId);
    const leases = intents.filter((x) => x.event === "lease-created" && x.runId === runId);
    requireThat([...created, ...leases].every((entry) => hasScope(entry, scope)), "OWNER_MISMATCH");
    if (!existsSync(root) && created.length === 0) {
      requireThat(leases.length === 1 && identityState(leases[0].owner) === "ABSENT", "INITIALIZATION_OUTCOME_UNKNOWN");
      verifyLease(leases[0], { scope, runId, recovering: true });
      // No initial state existed, so no fixture/process/container could have been allocated.
      const restored = RunResources.#initialize("initialization", runId, leases[0], scope, leases[0].owner);
      restored.firstError("INITIALIZATION_ABORTED");
      restored.cleanupFiles(); restored.report({ initializationOnly: true }); return restored;
    }
    // No fixture/process may be allocated before the first state is durable.
    // An exact, empty, registered root is therefore an interrupted initialization only.
    if (!existsSync(run.file)) {
      requireThat(created.length === 1 && sameIdentity(metadata(root), created[0].rootIdentity) && readdirSync(root).length === 0, "INITIALIZATION_OUTCOME_UNKNOWN");
      requireThat(leases.length <= 1 && (scope === "A226" || leases.length === 1), "INITIALIZATION_OUTCOME_UNKNOWN");
      if (leases.length === 1) verifyLease(leases[0], { scope, runId, recovering: true });
      run.state = { version: 1, runId, tier: "initialization", owner: scope, root, rootIdentity: created[0].rootIdentity, ...scopeFields(scope),
        parent: null, resources: [], firstError: { code: "INITIALIZATION_ABORTED" }, recoveryErrors: [], cleanupErrors: [], business: "FAIL", cleanup: "PASS" };
      if (leases.length === 1) { run.state.parent = leases[0].owner; run.state.lease = { ...leases[0], status: "CREATED" }; }
      approveRunOwnership(run, created[0].rootIdentity, leases[0]);
      run.save(); run.report({ initializationOnly: true });
    } else {
      metadata(run.file);
      run.state = JSON.parse(readFileSync(run.file, "utf8"));
    }
    requireThat(run.state.version === 1 && run.state.runId === runId && run.state.owner === scope
      && hasScope(run.state, scope) && run.state.root === root, "OWNER_MISMATCH");
    requireThat(created.length === 1 && sameIdentity(created[0].rootIdentity, run.state.rootIdentity), "ROOT_REGISTRATION_MISMATCH");
    if (scope !== "A226") {
      requireThat(leases.length === 1
        && intents.filter((entry) => entry.event === "lease-created" && entry.token === leases[0].token).length === 1,
      "LEASE_REGISTRATION_CHANGED");
      // A completed run may be read while a newer run owns active-run.json.
      // Its persisted owner is proved by the exact registration, not that live lease.
      if (!runOwnership.has(run)) approveRunOwnership(run, created[0].rootIdentity, leases[0]);
    }
    run.assertRoot();
    return run;
  }
  constructor(root, scope = "A226") {
    const scopedRoot = taskRootFor(scope);
    requireThat(typeof root === "string" && path.dirname(root) === scopedRoot, "ROOT_ESCAPE");
    const runId = path.basename(root);
    validateRunId(runId, scope);
    requireThat(root === path.join(scopedRoot, runId), "ROOT_ESCAPE");
    const binding = Object.freeze({ scope, runId, root, file: path.join(root, "resources.json") });
    runBindings.set(this, binding);
    Object.defineProperties(this, {
      root: { enumerable: true, get: () => binding.root },
      file: { enumerable: true, get: () => binding.file },
      scope: { enumerable: true, get: () => binding.scope }
    });
  }
  assertRoot() {
    const { scope, runId, root } = runBinding(this);
    const approved = runOwnership.get(this);
    requireThat(scope === "A226" || approved, "RUN_OWNERSHIP_UNPROVEN");
    safeAncestors(this.root);
    requireThat(this.state.owner === scope && hasScope(this.state, scope)
      && this.state.runId === runId && this.state.root === root
      && sameIdentity(metadata(this.root), this.state.rootIdentity), "ROOT_IDENTITY_CHANGED");
    if (scope !== "A226") {
      requireThat(JSON.stringify(this.state.rootIdentity) === approved.rootIdentity, "ROOT_IDENTITY_CHANGED");
      requireThat(JSON.stringify(this.state.parent) === approved.parent
        && JSON.stringify(leaseOwnership(this.state.lease)) === approved.lease, "LEASE_REGISTRATION_CHANGED");
      assertJournalFileIdentity(path.join(taskRootFor(scope), "run-intents.ndjson"), approved.journalIdentity);
    }
  }
  save() {
    this.assertRoot();
    if (existsSync(this.file)) metadata(this.file);
    const next = this.file + ".next";
    const fd = openSync(next, "wx", 0o600);
    try { writeFileSync(fd, JSON.stringify(this.state, null, 2) + "\n"); fsyncSync(fd); } finally { closeSync(fd); }
    renameSync(next, this.file);
  }
  intent(kind, relative, purpose) {
    this.assertRoot();
    requireThat(typeof relative === "string" && /^[a-zA-Z0-9._/-]+$/.test(relative)
      && relative !== "." && !relative.split("/").some((p) => !p || p === "." || p === "..")
      && !path.isAbsolute(relative), "ROOT_ESCAPE");
    requireThat(!this.state.resources.some((r) => r.relative === relative), "DUPLICATE_RESOURCE");
    const { scope } = runBinding(this);
    const resource = { kind, relative, purpose, owner: this.state.runId, responsibility: `${scope} runner`, status: "INTENT", ...scopeFields(scope) };
    this.state.resources.push(resource); this.save(); return resource;
  }
  path(resource) {
    this.assertRoot();
    requireThat(this.state.resources.includes(resource) && hasScope(resource, runBinding(this).scope)
      && resource.owner === this.state.runId, "OWNER_MISMATCH");
    const file = path.resolve(this.root, resource.relative);
    requireThat(file.startsWith(this.root + path.sep), "ROOT_ESCAPE");
    safeAncestors(path.dirname(file)); return file;
  }
  directory(relative, purpose = "bounded producer output") {
    const r = this.intent("tree", relative, purpose);
    mkdirSync(this.path(r), { mode: 0o700 }); r.identity = metadata(this.path(r)); r.status = "CREATED"; this.save(); return r;
  }
  fileResource(relative, content, purpose = "temporary fixture") {
    const r = this.intent("file", relative, purpose);
    writeFileSync(this.path(r), content, { flag: "wx", mode: 0o600 });
    r.identity = metadata(this.path(r)); r.status = "SEALED"; this.save(); return r;
  }
  retainA86Screenshot(relative, bytes) {
    this.assertRoot();
    requireThat(runBinding(this).scope === "A227-03" && this.state.tier === "owned-a86"
      && this.state.business === "PASS" && this.processesClosed(), "A86_EVIDENCE_NOT_CLOSED");
    requireThat(["a86-audited-form.png", "a86-audited-list.png"].includes(relative), "A86_EVIDENCE_NAME_INVALID");
    requireThat(Buffer.isBuffer(bytes) && bytes.length >= 8 && bytes.length <= 8 * 1024 * 1024, "A86_EVIDENCE_SIZE_INVALID");
    const content = Buffer.from(bytes);
    requireThat(content.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])), "A86_EVIDENCE_NOT_PNG");
    const resource = this.intent("retained-file", relative, "A86 accepted closed-fixture UI evidence");
    writeFileSync(this.path(resource), content, { flag: "wx", mode: 0o600 });
    resource.identity = metadata(this.path(resource)); resource.status = "RETAINED";
    this.save(); return resource;
  }
  assertRetainedA86Evidence() {
    this.assertRoot();
    const retained = this.state.resources.filter(resource => resource.kind === "retained-file");
    for (const resource of retained) {
      requireThat(runBinding(this).scope === "A227-03" && this.state.tier === "owned-a86"
        && this.state.business === "PASS" && resource.status === "RETAINED"
        && resource.purpose === "A86 accepted closed-fixture UI evidence"
        && ["a86-audited-form.png", "a86-audited-list.png"].includes(resource.relative), "A86_EVIDENCE_NOT_CLOSED");
      const file = this.path(resource), before = metadata(file);
      requireThat(before.kind === "file" && before.size >= 8 && before.size <= 8 * 1024 * 1024
        && JSON.stringify(before) === JSON.stringify(resource.identity), "A86_EVIDENCE_CHANGED");
      const bytes = readFileSync(file);
      requireThat(bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
        && JSON.stringify(metadata(file)) === JSON.stringify(before), "A86_EVIDENCE_CHANGED");
    }
    requireThat(retained.length <= 2 && new Set(retained.map(resource => resource.relative)).size === retained.length,
      "A86_EVIDENCE_NAME_INVALID");
    return retained;
  }
  treeSnapshot(resource) {
    const base = this.path(resource);
    requireThat(sameIdentity(metadata(base), resource.identity), "RESOURCE_IDENTITY_CHANGED");
    const entries = [];
    const visit = (file) => {
      const m = metadata(file);
      entries.push({ relative: path.relative(base, file), ...m });
      requireThat(entries.length <= 20000, "TREE_TOO_LARGE");
      if (m.kind === "directory") for (const name of readdirSync(file).sort()) visit(path.join(file, name));
    };
    visit(base); return entries;
  }
  seal(resource) {
    requireThat(resource.status === "CREATED", "RESOURCE_NOT_OPEN");
    requireThat(this.processesClosed(), "PROCESS_STILL_ACTIVE");
    resource.entries = this.treeSnapshot(resource); resource.status = "SEALED"; this.save();
  }
  processesClosed() {
    const rows = processSnapshot();
    for (const r of this.state.resources.filter((r) => r.kind === "process")) {
      if (r.status === "RELEASED" && r.spawnFailed === true && !r.groupId) continue;
      if (r.status === "INTENT") return false;
      const found = selectLayerProcessMembers(r, rows);
      const c = classifyRegressionProcessGroupLedger({ ledger: r.ledger, members: found, groupId: r.groupId });
      if (c.matching.length || c.drifted.length || c.unproven.length) return false;
    }
    return true;
  }
  firstError(code, detail = {}) {
    this.state.firstError ??= { code, ...detail }; this.state.business = "FAIL"; this.save();
  }
  assertOrphan() {
    if (runBinding(this).scope !== "A226") this.assertRoot();
    if (this.state.tier === "initialization" && this.state.resources.length === 0 && !this.state.parent) return;
    requireThat(identityState(this.state.parent) === "ABSENT", "OWNER_STILL_ACTIVE_OR_CHANGED");
  }
  cleanupFiles() {
    if (this.state.cleanupErrors.length) {
      this.state.cleanupHistory ??= [];
      this.state.cleanupHistory.push({ at: new Date().toISOString(), errors: this.state.cleanupErrors });
    }
    this.state.cleanupErrors = [];
    try {
      this.assertRoot();
      requireThat(this.processesClosed(), "PROCESS_STILL_ACTIVE");
      for (const resource of this.state.resources.filter((r) => r.kind === "process" && r.status === "CREATED")) {
        // An orphan's persisted group is released only after every exact identity is absent.
        resource.status = "RELEASED";
      }
      this.save();
      for (const r of this.state.resources.filter((r) => ["file", "tree"].includes(r.kind) && r.status === "DELETED")) {
        requireThat(pathIsAbsent(this.path(r)), "DELETED_RESOURCE_REAPPEARED");
      }
      const files = this.state.resources.filter((r) => ["file", "tree"].includes(r.kind) && r.status !== "DELETED");
      const retained = this.assertRetainedA86Evidence();
      // Check the whole finite set before deleting any member; unknown top-level files block cleanup.
      const allowed = new Set(["resources.json", "result.json", ...(this.state.deletionJournal ? ["deletion.ndjson"] : []), ...retained.map(resource => resource.relative), ...this.state.resources.filter((r) => ["file", "tree"].includes(r.kind)).map((r) => r.relative.split("/")[0])]);
      requireThat(readdirSync(this.root).every((x) => allowed.has(x)), "UNKNOWN_RESOURCE");
      const snapshots = new Map();
      for (const r of files) {
        requireThat(r.status === "SEALED", "UNSEALED_RESOURCE");
        const plannedMissing = (relative, expected) => this.state.deletionPlan?.some((p) => p.relative === relative
          && sameIdentity(p.expected, expected) && (expected.kind !== "file" || p.expected.sha256 === expected.sha256));
        if (pathIsAbsent(this.path(r))) {
          requireThat(plannedMissing(r.relative, r.identity), "RESOURCE_MISSING_WITHOUT_DELETE_INTENT");
          r.status = "DELETED"; r.disposition = "ABSENT_AFTER_DELETE_INTENT"; continue;
        }
        if (r.kind === "file") requireThat(JSON.stringify(metadata(this.path(r))) === JSON.stringify(r.identity), "RESOURCE_CHANGED");
        else {
          const current = this.treeSnapshot(r);
          if (!this.state.deletionPlan) requireThat(JSON.stringify(current) === JSON.stringify(r.entries), "CONCURRENT_CHANGE");
          else {
            const missing = r.entries.filter((e) => !current.some((c) => c.relative === e.relative));
            for (const e of missing) requireThat(plannedMissing(path.join(r.relative, e.relative), e), "RESOURCE_MISSING_WITHOUT_DELETE_INTENT");
            this.state.absentAfterDeleteIntent = [...new Set([...(this.state.absentAfterDeleteIntent || []), ...missing.map((e) => path.join(r.relative, e.relative))])];
            for (const c of current) {
              const expected = r.entries.find((e) => e.relative === c.relative);
              requireThat(expected && sameIdentity(c, expected), "CONCURRENT_CHANGE");
              if (c.kind === "file" || !missing.some((e) => path.dirname(e.relative) === (c.relative || "."))) {
                requireThat(JSON.stringify(c) === JSON.stringify(expected), "CONCURRENT_CHANGE");
              }
            }
          }
          snapshots.set(r, current);
        }
      }
      // One bounded open-file query for this run, never a per-file or whole-machine scan.
      const held = this.openFiles();
      if (held.length) throw Object.assign(new Error("RESOURCE_IN_USE"), { code: "RESOURCE_IN_USE", heldProcesses: held });
      const batch = files.filter((r) => r.status !== "DELETED").flatMap((r) => r.kind === "file" ? [this.deletion(r, r.identity, this.path(r))]
        : [...snapshots.get(r)].sort((a, b) => b.relative.split(path.sep).length - a.relative.split(path.sep).length || b.relative.localeCompare(a.relative))
          .map((entry) => this.deletion(r, entry, path.join(this.path(r), entry.relative))));
      this.state.deletionPlan ??= batch;
      this.state.deletionIntentCount = batch.length; this.save();
      const journalPath = path.join(this.root, "deletion.ndjson");
      if (!this.state.deletionJournal) {
        this.state.deletionJournal = { purpose: "durable exact deletion receipts", status: "INTENT" }; this.save();
        writeFileSync(journalPath, "", { flag: "wx", mode: 0o600 });
        this.state.deletionJournal = { ...this.state.deletionJournal, identity: metadata(journalPath), status: "CREATED" }; this.save();
      }
      requireThat(sameIdentity(metadata(journalPath), this.state.deletionJournal.identity), "DELETION_JOURNAL_CHANGED");
      const fd = openSync(this.root, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
      const journal = openSync(journalPath, constants.O_WRONLY | constants.O_APPEND | constants.O_NOFOLLOW);
      try {
        execFileSync("/usr/bin/python3", ["-I", "-S", path.join(import.meta.dirname, "layered-regression-unlink.py")],
          { input: JSON.stringify(batch), stdio: ["pipe", "pipe", "pipe", fd, journal], timeout: 30000, maxBuffer: 1024 * 1024 });
      } finally { closeSync(journal); closeSync(fd); }
      for (const r of this.state.resources.filter((r) => ["file", "tree"].includes(r.kind))) {
        requireThat(pathIsAbsent(this.path(r)), "DELETED_RESOURCE_REAPPEARED");
      }
      this.assertRetainedA86Evidence();
      requireThat(readdirSync(this.root).every((name) => ["resources.json", "result.json", "deletion.ndjson", ...retained.map(resource => resource.relative)].includes(name)), "UNKNOWN_RESOURCE");
      for (const r of files) r.status = "DELETED";
      this.state.cleanup = this.state.recoveryErrors.length === 0 && this.state.resources.every((r) => ["DELETED", "RELEASED"].includes(r.status)
        || (r.kind === "retained-file" && r.status === "RETAINED")) ? "PASS" : "CLEANUP_PENDING";
    } catch (error) {
      this.state.cleanup = "CLEANUP_PENDING";
      const helperCode = String(error.stderr || "").match(/RuntimeError: ([A-Z_]+)\s*$/)?.[1];
      this.state.cleanupErrors.push({ code: error.code || helperCode || "CLEANUP_FAILED",
        ...(error.heldProcesses ? { heldProcesses: error.heldProcesses } : {}),
        ...(error.stderr ? { diagnostic: String(error.stderr).trim().split("\n").at(-1).slice(0, 250) } : {}) });
    }
    this.save(); return this.state.cleanup;
  }
  openFiles() {
    let output;
    try {
      output = execFileSync("/usr/sbin/lsof", ["-nP", "+D", this.root, "-Fpn"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 10000 });
    } catch (error) {
      requireThat(error.status === 1 && !String(error.stderr || "").trim(), "OCCUPANCY_UNKNOWN");
      // macOS lsof may return 1 with valid matching records for a +D selection.
      output = String(error.stdout || "");
    }
    let pid = null; const held = [];
    for (const line of output.split("\n").filter(Boolean)) {
      // lsof always emits file-descriptor delimiters, even with only p/n requested.
      requireThat(/^[pfn]/.test(line), "OCCUPANCY_UNKNOWN");
      if (line.startsWith("p")) { pid = Number(line.slice(1)); requireThat(pid > 0, "OCCUPANCY_UNKNOWN"); }
      if (line.startsWith("f")) { requireThat(pid, "OCCUPANCY_UNKNOWN"); held.push({ pid, descriptor: line.slice(1) }); }
      if (line.startsWith("n")) requireThat(pid && held.length, "OCCUPANCY_UNKNOWN");
    }
    return held;
  }
  deletion(resource, expected, file) {
    this.assertRoot();
    const observed = metadata(file);
    requireThat(sameIdentity(observed, expected), "RESOURCE_CHANGED");
    // entry snapshots carry an extra relative field; compare content metadata explicitly.
    if (observed.kind === "file") for (const key of Object.keys(observed)) requireThat(observed[key] === expected[key], "RESOURCE_CHANGED");
    const parts = path.relative(this.root, path.dirname(file)).split(path.sep).filter(Boolean);
    let parent = this.root;
    const ancestors = parts.map((name) => {
      parent = path.join(parent, name); const m = metadata(parent);
      const relative = path.relative(this.path(resource), parent);
      const sealed = resource.kind === "tree" ? resource.entries.find((e) => e.relative === relative) : null;
      requireThat(sealed && sameIdentity(m, sealed), "ANCESTOR_CHANGED");
      return { name, device: m.device, inode: m.inode, uid: m.uid };
    });
    const root = this.state.rootIdentity;
    const capability = { root: { device: root.device, inode: root.inode, uid: root.uid }, ancestors,
      leaf: { name: path.basename(file), device: observed.device, inode: observed.inode, uid: observed.uid, kind: observed.kind, nlink: observed.nlink } };
    return { capability, expected, relative: path.relative(this.root, file) };
  }
  report(extra = {}) {
    this.assertRoot();
    const result = { ...this.state, ...extra, ok: this.state.business === "PASS" && this.state.cleanup === "PASS", endedAt: new Date().toISOString() };
    const file = path.join(this.root, "result.json");
    if (existsSync(file)) metadata(file);
    writeFileSync(file, JSON.stringify(result, null, 2) + "\n", { mode: 0o600, flag: "w" });
    return result;
  }
}

// Only fixed, reviewed commands are passed by the tier runner. No shell or arbitrary command CLI.
export async function runOwnedProcess(run, command, args, { env = {}, timeoutMs = 300000, log, onRegistered } = {}) {
  const resource = run.intent("process", `process-${run.state.resources.filter((r) => r.kind === "process").length}`, "bounded regression child");
  const child = spawn(command, args, { cwd: repoRoot, detached: true, env, stdio: ["ignore", log ?? "ignore", log ?? "ignore"] });
  let outcome;
  const closed = new Promise((resolve) => {
    child.once("error", () => { outcome = { code: null, signal: null, spawnError: true }; resolve(outcome); });
    child.once("close", (code, signal) => { outcome ??= { code, signal }; resolve(outcome); });
  });
  if (!child.pid) { await closed; resource.spawnFailed = true; resource.status = "RELEASED"; run.save(); return outcome; }
  resource.groupId = child.pid;
  resource.ledger = [];
  const refresh = () => {
    const members = selectLayerProcessMembers(resource);
    if (members.length) resource.ledger = mergeRegressionProcessGroupLedger({ ledger: resource.ledger, members, groupId: resource.groupId });
    requireThat(resource.ledger.length > 0, "PROCESS_IDENTITY_UNPROVEN");
    resource.status = "CREATED"; run.save();
  };
  let monitorError = null, interrupted = null, timedOut = false;
  const stop = (signal) => {
    if (interrupted) return;
    interrupted = signal;
    try {
      refresh();
      const result = signalLayerProcessLedger(resource);
      if (result.ambiguous) {
        resource.closeAmbiguity = { signaled: result.signaled, preSignalDrift: result.preSignalDrift, drifted: result.drifted, unproven: result.unproven,
          disposition: canAwaitSignaledProcessExit(result, resource.ledger) ? "AWAITING_SIGNALED_EXIT" : "UNRESOLVED" }; run.save();
      }
      requireThat(!result.ambiguous || resource.closeAmbiguity.disposition === "AWAITING_SIGNALED_EXIT", "PROCESS_IDENTITY_CHANGED");
    } catch (error) { monitorError = error.code || "PROCESS_CLOSE_FAILED"; }
  };
  const onInt = () => stop("SIGINT"), onTerm = () => stop("SIGTERM");
  process.on("SIGINT", onInt); process.on("SIGTERM", onTerm);
  try { refresh(); onRegistered?.(child, resource); } catch (error) { monitorError = error.code || "PROCESS_IDENTITY_UNPROVEN"; }
  const timer = setInterval(() => { try { refresh(); } catch (e) { monitorError = e.code || "PROCESS_MONITOR_FAILED"; } }, 300);
  const deadline = setTimeout(() => { timedOut = true; stop("TIMEOUT"); }, timeoutMs);
  let closeDeadline;
  const boundedStop = new Promise((resolve) => {
    closeDeadline = setInterval(() => { if (interrupted) { clearInterval(closeDeadline); setTimeout(() => resolve({ code: null, signal: interrupted, closePending: true }), 8000).unref(); } }, 100);
  });
  try {
    const result = await Promise.race([closed, boundedStop]);
    if (result.closePending) child.unref();
    clearInterval(timer); clearTimeout(deadline); clearInterval(closeDeadline);
    if (!run.processesClosed() && !interrupted) {
      stop("DESCENDANT_REMAINED"); await sleep(500);
    }
    if (run.processesClosed() && !monitorError) {
      resource.status = "RELEASED";
      if (resource.closeAmbiguity?.disposition === "AWAITING_SIGNALED_EXIT") resource.closeAmbiguity.disposition = "SIGNALED_IDENTITIES_ABSENT";
    }
    else run.state.recoveryErrors.push({ code: monitorError || "PROCESS_STILL_ACTIVE" });
    run.save();
    return { ...result, interrupted, timedOut, monitorError };
  } finally {
    clearInterval(timer); clearTimeout(deadline); clearInterval(closeDeadline);
    process.removeListener("SIGINT", onInt); process.removeListener("SIGTERM", onTerm);
  }
}
