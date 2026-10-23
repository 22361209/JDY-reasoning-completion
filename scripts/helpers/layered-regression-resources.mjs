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
const unlinkHelper = path.join(import.meta.dirname, "regression-safe-unlink.py");
export const digest = (value) => createHash("sha256").update(value).digest("hex");
export function requireThat(condition, code) {
  if (!condition) throw Object.assign(new Error(code), { code });
}

function metadata(file) {
  const s = lstatSync(file);
  requireThat(!s.isSymbolicLink() && (s.isFile() || s.isDirectory()), "UNSAFE_ENTRY");
  requireThat(s.uid === process.getuid() && (s.isDirectory() || s.nlink === 1), "OWNER_OR_LINK_CHANGED");
  return { device: s.dev, inode: s.ino, uid: s.uid, kind: s.isDirectory() ? "directory" : "file",
    nlink: s.nlink, size: s.size, mtimeMs: s.mtimeMs, ctimeMs: s.ctimeMs,
    ...(s.isFile() ? { sha256: digest(readFileSync(file)) } : {}) };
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

export function acquireLayerLease(runId = randomUUID()) {
  const owner = processSnapshot().find((p) => p.pid === process.pid);
  requireThat(owner, "PARENT_IDENTITY_UNPROVEN");
  safeAncestors(taskRoot); mkdirSync(taskRoot, { recursive: true, mode: 0o700 }); safeAncestors(taskRoot);
  const file = path.join(taskRoot, "active-run.json"), token = randomUUID();
  durableAppend(path.join(taskRoot, "run-intents.ndjson"), { event: "lease-intent", token, runId, owner, responsibility: "A226 runner" });
  const fd = openSync(file, "wx", 0o600); // simultaneous normal runs cannot both pass admission
  try { writeFileSync(fd, JSON.stringify({ token, runId, owner }) + "\n"); fsyncSync(fd); } finally { closeSync(fd); }
  const expected = metadata(file), root = metadata(taskRoot);
  durableAppend(path.join(taskRoot, "run-intents.ndjson"), { event: "lease-created", token, runId, owner, identity: expected, rootIdentity: root });
  let released = false;
  return { token, runId, identity: expected, rootIdentity: root, release() {
    if (released) return;
    releaseExactLease({ token, runId, owner, identity: expected, rootIdentity: root });
    released = true;
  } };
}
export function hasExactLayerLeaseReleaseIntent(entries, { token, runId, owner, identity: expected, rootIdentity: root }) {
  const created = entries.filter((e) => e.event === "lease-created" && e.token === token);
  requireThat(created.length === 1 && created[0].runId === runId
    && JSON.stringify(created[0].owner) === JSON.stringify(owner)
    && JSON.stringify(created[0].identity) === JSON.stringify(expected)
    && sameIdentity(created[0].rootIdentity, root), "LEASE_REGISTRATION_CHANGED");
  return entries.some((e) => e.event === "lease-release-intent" && e.token === token
    && e.runId === runId && JSON.stringify(e.owner) === JSON.stringify(owner)
    && JSON.stringify(e.identity) === JSON.stringify(expected) && sameIdentity(e.rootIdentity, root));
}
function releaseExactLease({ token, runId, owner, identity: expected, rootIdentity: root }) {
  const file = path.join(taskRoot, "active-run.json");
  safeAncestors(taskRoot);
  requireThat(sameIdentity(metadata(taskRoot), root), "LEASE_ROOT_CHANGED");
  const journal = path.join(taskRoot, "run-intents.ndjson");
  // Missing is accepted only after this exact identity had a durable release
  // intent. A replacement lock (including a dangling symlink) is never absence.
  const entries = readFileSync(journal, "utf8").trim().split("\n").map(JSON.parse);
  const exactIntent = hasExactLayerLeaseReleaseIntent(entries, { token, runId, owner, identity: expected, rootIdentity: root });
  if (pathIsAbsent(file)) {
    requireThat(exactIntent, "LEASE_MISSING_WITHOUT_RELEASE_INTENT");
    durableAppend(journal, { event: "lease-released", token, runId, owner, identity: expected, rootIdentity: root, disposition: "ABSENT_AFTER_RELEASE_INTENT" });
    return;
  }
  requireThat(JSON.stringify(metadata(file)) === JSON.stringify(expected)
    && JSON.parse(readFileSync(file, "utf8")).token === token, "LEASE_IDENTITY_CHANGED");
  if (!exactIntent) durableAppend(journal, { event: "lease-release-intent", token, runId, owner, identity: expected, rootIdentity: root });
  requireThat(JSON.stringify(metadata(file)) === JSON.stringify(expected), "LEASE_IDENTITY_CHANGED");
  const rootFd = openSync(taskRoot, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
  const capability = { root: { device: root.device, inode: root.inode, uid: root.uid }, ancestors: [],
    leaf: { name: path.basename(file), device: expected.device, inode: expected.inode, uid: expected.uid, kind: "file", nlink: 1 } };
  try {
    execFileSync("/usr/bin/python3", ["-I", "-S", unlinkHelper, JSON.stringify(capability)], { stdio: ["ignore", "ignore", "pipe", rootFd] });
    fsyncSync(rootFd);
  }
  finally { closeSync(rootFd); }
  durableAppend(journal, { event: "lease-released", token, runId, owner, identity: expected, rootIdentity: root });
}
export function releaseRecoveredLayerLease(run) {
  if (!run.state.lease || run.state.lease.status === "RELEASED") return;
  run.assertOrphan(); requireThat(run.processesClosed(), "PROCESS_STILL_ACTIVE");
  releaseExactLease({ ...run.state.lease, runId: run.state.runId, owner: run.state.parent });
  run.state.lease.status = "RELEASED"; run.save();
}

export class RunResources {
  static create(tier, runId = randomUUID(), lease = null) {
    requireThat(/^[a-z0-9-]{8,90}$/.test(runId), "INVALID_RUN_ID");
    // Fail before allocating a root when the host denies process identity inspection.
    const parent = processSnapshot().find((p) => p.pid === process.pid);
    requireThat(parent, "PARENT_IDENTITY_UNPROVEN");
    safeAncestors(taskRoot);
    mkdirSync(taskRoot, { recursive: true, mode: 0o700 });
    safeAncestors(taskRoot);
    const root = path.join(taskRoot, runId);
    const intentions = path.join(taskRoot, "run-intents.ndjson");
    durableAppend(intentions, { event: "intent", runId, tier, root, owner: "A226", responsibility: "A226 runner" });
    mkdirSync(root, { mode: 0o700 }); // exclusive: a consumed run is never reused
    const rootIdentity = metadata(root);
    durableAppend(intentions, { event: "created", runId, rootIdentity });
    const run = new RunResources(root);
    run.state = { version: 1, runId, tier, owner: "A226", root, rootIdentity,
      parent, resources: [],
      ...(lease ? { lease: { token: lease.token, identity: lease.identity, rootIdentity: lease.rootIdentity, status: "CREATED" } } : {}),
      firstError: null, recoveryErrors: [], cleanupErrors: [], business: "NOT_RUN", cleanup: "CLEANUP_PENDING",
      startedAt: new Date().toISOString(), reviewAt: new Date(Date.now() + 86400_000).toISOString() };
    requireThat(run.state.parent, "PARENT_IDENTITY_UNPROVEN");
    run.save();
    return run;
  }
  static load(runId) {
    requireThat(/^[a-z0-9-]{8,90}$/.test(runId), "INVALID_RUN_ID");
    const root = path.join(taskRoot, runId);
    safeAncestors(root);
    const run = new RunResources(root);
    const intents = readFileSync(path.join(taskRoot, "run-intents.ndjson"), "utf8").trim().split("\n").map(JSON.parse);
    const created = intents.filter((x) => x.event === "created" && x.runId === runId);
    const leases = intents.filter((x) => x.event === "lease-created" && x.runId === runId);
    if (!existsSync(root) && created.length === 0) {
      requireThat(leases.length === 1 && identityState(leases[0].owner) === "ABSENT", "INITIALIZATION_OUTCOME_UNKNOWN");
      // No initial state existed, so no fixture/process/container could have been allocated.
      const restored = RunResources.create("initialization", runId, leases[0]);
      restored.state.parent = leases[0].owner; restored.firstError("INITIALIZATION_ABORTED");
      restored.cleanupFiles(); restored.report({ initializationOnly: true }); return restored;
    }
    // No fixture/process may be allocated before the first state is durable.
    // An exact, empty, registered root is therefore an interrupted initialization only.
    if (!existsSync(run.file)) {
      requireThat(created.length === 1 && sameIdentity(metadata(root), created[0].rootIdentity) && readdirSync(root).length === 0, "INITIALIZATION_OUTCOME_UNKNOWN");
      run.state = { version: 1, runId, tier: "initialization", owner: "A226", root, rootIdentity: created[0].rootIdentity,
        parent: null, resources: [], firstError: { code: "INITIALIZATION_ABORTED" }, recoveryErrors: [], cleanupErrors: [], business: "FAIL", cleanup: "PASS" };
      if (leases.length === 1) { run.state.parent = leases[0].owner; run.state.lease = { ...leases[0], status: "CREATED" }; }
      run.save(); run.report({ initializationOnly: true });
    } else {
      metadata(run.file);
      run.state = JSON.parse(readFileSync(run.file, "utf8"));
    }
    requireThat(run.state.version === 1 && run.state.runId === runId && run.state.owner === "A226" && run.state.root === root, "OWNER_MISMATCH");
    requireThat(created.length === 1 && sameIdentity(created[0].rootIdentity, run.state.rootIdentity), "ROOT_REGISTRATION_MISMATCH");
    run.assertRoot();
    return run;
  }
  constructor(root) { this.root = root; this.file = path.join(root, "resources.json"); }
  assertRoot() {
    safeAncestors(this.root);
    requireThat(this.state.owner === "A226" && this.state.root === this.root
      && sameIdentity(metadata(this.root), this.state.rootIdentity), "ROOT_IDENTITY_CHANGED");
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
    const resource = { kind, relative, purpose, owner: this.state.runId, responsibility: "A226 runner", status: "INTENT" };
    this.state.resources.push(resource); this.save(); return resource;
  }
  path(resource) {
    requireThat(resource.owner === this.state.runId, "OWNER_MISMATCH");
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
      // Check the whole finite set before deleting any member; unknown top-level files block cleanup.
      const allowed = new Set(["resources.json", "result.json", ...(this.state.deletionJournal ? ["deletion.ndjson"] : []), ...this.state.resources.filter((r) => ["file", "tree"].includes(r.kind)).map((r) => r.relative.split("/")[0])]);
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
      requireThat(readdirSync(this.root).every((name) => ["resources.json", "result.json", "deletion.ndjson"].includes(name)), "UNKNOWN_RESOURCE");
      for (const r of files) r.status = "DELETED";
      this.state.cleanup = this.state.recoveryErrors.length === 0 && this.state.resources.every((r) => ["DELETED", "RELEASED"].includes(r.status)) ? "PASS" : "CLEANUP_PENDING";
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
