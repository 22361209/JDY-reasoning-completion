import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { createHash } from "node:crypto";
import { constants, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { types } from "node:util";
import { createContext, runInContext, SourceTextModule, SyntheticModule } from "node:vm";

// Only module source is read from disk. All app processes, files, timers,
// signals, listeners, credentials and service probes below are in memory.
const source = readFileSync(new URL("../helpers/regression-owned-app-processes.mjs", import.meta.url), "utf8");
const treeSource = readFileSync(new URL("../helpers/regression-process-tree.mjs", import.meta.url), "utf8");
const descriptorSource = readFileSync(new URL("../helpers/regression-owned-runtime-context.mjs", import.meta.url), "utf8");
const repo = "/memory/JDY 推理补完", home = "/memory/home", nodeExecutable = "/memory/bin/node";
const runId = "01234567-89ab-4cde-8fab-0123456789ab", scope = "A227-03";
const root = `${repo}/verification/runs/${scope}/${runId}`;
const hash = value => createHash("sha256").update(value).digest("hex");
const copy = value => JSON.parse(JSON.stringify(value));
const failure = code => Object.assign(new Error(code), { code });
const requireThat = (value, code) => { if (!value) throw failure(code); };

function synthetic(context, name, values) {
  return new SyntheticModule(Object.keys(values), function () {
    for (const [key, value] of Object.entries(values)) this.setExport(key, value);
  }, { context, identifier: name });
}

async function fixture() {
  const control = { pid: 401, clock: 0, nextPid: 501, leaseValid: true, calls: [], signals: [], writes: [],
    saved: [], timers: new Set(), files: new Map(), fds: new Map(), children: new Map(), listeners: new Map(), servicesCalls: 0, logReads: [] };
  const parent = { pid: 401, parentPid: 1, pgid: 401, lstart: "Mon Oct 26 10:00:00 2026", commandFingerprint: hash("node") };
  control.rows = [copy(parent)];
  let nextInode = 100, nextFd = 10;
  function put(file, data = "", directory = false, mode = directory ? 0o700 : 0o600) {
    const row = { dev: 7, ino: nextInode++, uid: 501, nlink: 1, data, directory, mode, mtimeMs: 1, ctimeMs: 1 };
    control.files.set(file, row); return row;
  }
  const sourcePaths = ["scripts/helpers/regression-owned-app-processes.mjs", "scripts/isolated-app-process.py",
    "scripts/helpers/regression-owned-vite.mjs", "scripts/helpers/regression-owned-runtime-context.mjs",
    "scripts/helpers/layered-regression-resources.mjs", "scripts/helpers/regression-process-tree.mjs",
    "scripts/helpers/layered-regression-postgres.mjs", "frontend/vite.config.ts", "frontend/package-lock.json",
    "frontend/node_modules/vite/package.json", "frontend/node_modules/vite/dist/node/index.js"];
  sourcePaths.forEach(file => put(path.join(repo, file), `frozen ${file}`, false, 0o644));
  const toolchain = { home, javaHome: "/memory/jdk/Contents/Home",
    cachedMaven: `${home}/.m2/wrapper/dists/apache-maven-3.9.16/cache/bin/mvn`, nodeExecutable };
  [path.join(toolchain.javaHome, "bin/java"), toolchain.cachedMaven, nodeExecutable].forEach(file => put(file, "binary", false, 0o755));
  const stat = file => {
    const row = control.files.get(file); if (!row) throw failure("ENOENT");
    return { ...row, size: Buffer.byteLength(row.data), isFile: () => !row.directory && !row.link,
      isDirectory: () => row.directory, isSymbolicLink: () => Boolean(row.link) };
  };
  const approved = new WeakSet();
  class RunResources {
    constructor() {
      this.scope = scope; this.root = root;
      this.state = { owner: scope, scope, runId, root, parent: copy(parent), lease: { status: "CREATED" },
        resources: [], recoveryErrors: [], cleanupErrors: [], business: "NOT_RUN", cleanup: "CLEANUP_PENDING", firstError: null };
      approved.add(this);
      for (const relative of ["tmp", "private", "build", "vite-cache"]) {
        const row = control.files.get(`${root}/${relative}`) || put(`${root}/${relative}`, "", true);
        this.state.resources.push({ kind: "tree", relative, scope, owner: runId, status: "CREATED",
          identity: { device: row.dev, inode: row.ino, uid: row.uid, kind: "directory" } });
      }
    }
    assertRoot() {
      requireThat(approved.has(this) && this.scope === scope && this.state.owner === scope
        && this.state.runId === runId && this.state.root === root, "OWNER_MISMATCH");
    }
    assertOrphan() {
      this.assertRoot(); requireThat(!control.rows.some(row => row.pid === this.state.parent.pid), "OWNER_STILL_ACTIVE_OR_CHANGED");
    }
    save() {
      this.assertRoot(); control.onSave?.(this.state);
      if (control.failRecoverySave && this.state.recoveryErrors.length) {
        control.failRecoverySave = false; throw failure("RECEIPT_FAILED");
      }
      control.saved.push(copy(this.state));
    }
    intent(kind, relative, purpose) {
      this.assertRoot(); requireThat(!this.state.resources.some(row => row.relative === relative), "DUPLICATE_RESOURCE");
      const resource = { kind, relative, purpose, owner: runId, scope, status: "INTENT" };
      this.state.resources.push(resource); this.save(); return resource;
    }
    path(resource) { this.assertRoot(); requireThat(this.state.resources.includes(resource), "OWNER_MISMATCH"); return `${root}/${resource.relative}`; }
    processesClosed() {
      control.globalChecks = (control.globalChecks || 0) + 1;
      control.onGlobalCheck?.();
      return !control.rows.some(row => row.pid !== control.pid && row.pid !== 401);
    }
  }
  function assertCaller(run, recovery = false) {
    RunResources.prototype.assertRoot.call(run);
    const current = control.rows.find(row => row.pid === control.pid);
    if (!current || JSON.stringify(current) !== JSON.stringify(run.state.parent)) {
      requireThat(recovery, "OWNED_SERVICE_CALLER_MISMATCH"); run.assertOrphan(); return;
    }
    requireThat(control.leaseValid && run.state.lease.status === "CREATED", "OWNED_SERVICE_LEASE_INACTIVE");
  }
  function removeGroup(groupId) {
    control.rows = control.rows.filter(row => row.pgid !== groupId);
    for (const [port, row] of control.listeners) if (row.groupId === groupId) control.listeners.delete(port);
    const child = control.children.get(groupId);
    if (child && !child.done) {
      child.done = true;
      if (control.deferCloseRole === child.role) child.pendingClose = true;
      else child.emit("close", control.exitCodes?.[child.role] ?? 0, null);
    }
  }
  function spawn(command, args, options) {
    assert.equal(command, "/usr/bin/python3"); assert.equal(args[0], "-B"); assert.equal(args[2], "_owned-supervise");
    const role = args[3], resource = run.state.resources.find(row => row.relative === `application-${role}`);
    assert(resource && resource.status === "INTENT"); assert.equal(options.detached, true);
    assert.equal(options.cwd, `${repo}/${role}`); assert.equal(options.stdio[0], "pipe");
    assert.equal(options.stdio[1], options.stdio[2]); assert(control.fds.has(options.stdio[1]));
    assert.deepEqual(Object.keys(options.env).sort(), ["HOME", "LANG", "LC_ALL", "PATH"]);
    const child = new EventEmitter(); child.stdin = new EventEmitter(); child.unref = () => {};
    child.pid = control.nextPid; control.nextPid += 10;
    child.command = [command, ...args].join(" "); child.role = role; child.cwd = options.cwd;
    control.children.set(child.pid, child); control.calls.push({ operation: "spawn", role, pid: child.pid });
    control.rows.push({ pid: child.pid, parentPid: control.pid, pgid: child.pid,
      lstart: `Mon Oct 26 10:00:${String(child.pid % 60).padStart(2, "0")} 2026`, commandFingerprint: hash("python3") });
    child.stdin.destroy = () => { if (!child.launched) removeGroup(child.pid); };
    child.stdin.end = (bytes, done) => {
      control.writes.push(bytes);
      assert(bytes.endsWith("\nlaunch\n")); const raw = bytes.slice(0, -8), payload = JSON.parse(raw);
      const persisted = control.saved.at(-1).resources.find(row => row.relative === `application-${role}`);
      assert.equal(persisted.status, "CREATED"); assert.equal(persisted.launchIntent, true);
      assert.equal(persisted.launchPayloadSha256, hash(raw)); assert.equal(persisted.groupId, child.pid);
      assert.equal(persisted.ledger[0].pid, child.pid); assert(persisted.supervisorIdentity.commandFingerprint);
      assert(!JSON.stringify(control.saved).includes("a".repeat(48)), "password must not enter any saved state");
      assert.equal(control.fds.size, 0, "parent log fd closes before launch");
      child.launched = true; child.applicationPid = child.pid + 1;
      control.rows.push({ pid: child.applicationPid, parentPid: child.pid, pgid: child.pid,
        lstart: `Mon Oct 26 10:01:${String(child.pid % 60).padStart(2, "0")} 2026`, commandFingerprint: hash(role === "backend" ? "java" : "node") });
      child.port = payload.descriptor.ports[role === "backend" ? "api" : "frontend"];
      if (control.pipeFailure === "callback-only") done(failure("SECRET_SHOULD_NOT_ESCAPE"));
      else if (control.pipeFailure) { child.stdin.emit("error", failure("SECRET_SHOULD_NOT_ESCAPE")); done(failure("PIPE_FAILED")); }
      else done();
    };
    return child;
  }
  function execute(command, args) {
    control.onProbe?.(command, args);
    if (command === "/bin/ps") {
      const child = control.children.get(Number(args[args.indexOf("-p") + 1]));
      requireThat(child && !child.done, "PS_UNKNOWN"); return child.command;
    }
    assert.equal(command, "/usr/sbin/lsof");
    if (args.includes("cwd")) {
      const pid = Number(args[args.indexOf("-p") + 1]);
      const child = [...control.children.values()].find(item => item.pid === pid || item.applicationPid === pid);
      requireThat(child && !child.done, "CWD_UNKNOWN"); return `p${pid}\nfcwd\nn${child.cwd}\n`;
    }
    const port = Number(args.find(arg => arg.startsWith("-iTCP:")).slice(6)), listener = control.listeners.get(port);
    if (!listener) throw Object.assign(failure("ABSENT"), { status: 1, stderr: "", stdout: "" });
    return `p${listener.pid}\nf20\nn${listener.address || "127.0.0.1"}:${port}\n`;
  }
  const processDouble = { get pid() { return control.pid; }, execPath: nodeExecutable, getuid: () => 501,
    kill(pid, signal) {
      assert.equal(signal, "SIGTERM"); control.onSignal?.(pid, signal); control.signals.push({ pid, signal });
      if (control.afterSignal?.(pid, signal) === true) return;
      const child = [...control.children.values()].find(item => item.pid === pid || item.applicationPid === pid);
      requireThat(child, "FOREIGN_SIGNAL");
      if (pid === child.pid) child.terminating = true;
      else { control.rows = control.rows.filter(row => row.pid !== pid); removeGroup(child.pid); }
    } };
  const context = createContext({ Buffer, process: processDouble,
    setInterval(fn) { const timer = { fn, unref() {} }; control.timers.add(timer); return timer; },
    clearInterval(timer) { control.timers.delete(timer); } });
  const fs = {
    constants, lstatSync: stat, fstatSync: fd => stat(control.fds.get(fd)),
    readFileSync(file) { const row = control.files.get(String(file)); if (!row) throw failure("ENOENT"); return Buffer.from(row.data); },
    readSync(fd, buffer, offset, length, position) {
      const file = control.fds.get(fd); requireThat(file, "FD_UNKNOWN");
      assert(!control.rows.some(row => row.pid !== control.pid && row.pid !== 401), "diagnostics wait for all owned roles to disappear");
      control.onLogRead?.(file);
      const bytes = Buffer.from(control.files.get(file).data), count = Math.min(length, bytes.length - position);
      control.logReads.push({ file, length, position }); bytes.copy(buffer, offset, position, position + count); return count;
    },
    realpathSync: file => file,
    openSync(file, flags, mode) {
      assert(flags & constants.O_NOFOLLOW);
      if (flags & constants.O_CREAT) {
        assert(flags & constants.O_EXCL); assert.equal(mode, 0o600);
        if (control.files.has(file)) throw failure("EEXIST"); put(file, "", false, mode);
      } else { assert.equal(flags, constants.O_RDONLY | constants.O_NOFOLLOW); requireThat(control.files.has(file), "ENOENT"); }
      const fd = nextFd++; control.fds.set(fd, file); return fd;
    },
    closeSync(fd) { requireThat(control.fds.delete(fd), "FD_UNKNOWN"); },
  };
  const modules = new Map();
  const add = (name, exports) => modules.set(name, synthetic(context, name, exports));
  add("node:child_process", { execFileSync: execute, spawn });
  add("node:crypto", { createHash, randomBytes: n => Buffer.alloc(n, 0x12) });
  add("node:fs", fs); add("node:os", { homedir: () => home }); add("node:path", { default: path });
  add("node:util", { types }); add("node:perf_hooks", { performance: { now: () => control.clock } });
  add("node:timers/promises", { setTimeout: async n => { control.clock += n; control.onSleep?.(); } });
  const tree = new SourceTextModule(treeSource, { context, identifier: "tree" });
  await tree.link(name => modules.get(name)); await tree.evaluate();
  const descriptor = new SourceTextModule(descriptorSource, { context, identifier: "descriptor" });
  await descriptor.link(name => modules.get(name)); await descriptor.evaluate();
  const treeApi = tree.namespace;
  const select = (resource, selected = control.rows) => treeApi.selectRegressionProcessOwnershipMembers({ members: selected,
    groupId: resource.groupId, persistedPids: resource.ledger.map(row => row.pid), persistedProcessGroups: resource.ledger.map(row => row.pgidAtProof) });
  add("resources", { RunResources, repoRoot: repo, digest: hash, requireThat,
    processSnapshot: () => { const snapshot = copy(control.rows); control.afterSnapshot?.(); return snapshot; }, selectLayerProcessMembers: select,
    signalLayerProcessLedger(resource, adapters) {
      const sent = new Set(), before = new Set();
      const result = treeApi.signalRegressionProcessGroupLedger({ ledger: resource.ledger, groupId: resource.groupId,
        snapshotMembers() {
          const members = adapters.snapshotMembers();
          const c = treeApi.classifyRegressionProcessGroupLedger({ ledger: resource.ledger, members, groupId: resource.groupId });
          for (const row of c.drifted) if (!sent.has(row.pid)) before.add(row.pid);
          return members;
        }, signalProcess(pid, signal) { adapters.signalProcess(pid, signal); sent.add(pid); } });
      return { ...result, preSignalDrift: [...before] };
    },
    canAwaitSignaledProcessExit: (result, ledger) => result.preSignalDrift.length === 0 && result.unproven.length === 0
      && result.drifted.every(row => result.signaled.includes(row.pid) && ledger.some(prior => prior.pid === row.pid && prior.lstart === row.lstart)),
  });
  add("services", { assertOwnedServiceCaller: assertCaller, verifyOwnedRuntimeServices() {
    control.servicesCalls++; requireThat(!control.servicesBad, "SERVICES_CHANGED");
    return { postgres: { resource: { id: "1".repeat(64) }, port: 25432 }, redis: { resource: { id: "2".repeat(64) }, port: 26379 } };
  } });
  const module = new SourceTextModule(source, { context, identifier: "owned-app-processes" });
  await module.link(name => name === "./layered-regression-resources.mjs" ? modules.get("resources")
    : name === "./regression-process-tree.mjs" ? tree : name === "./layered-regression-postgres.mjs" ? modules.get("services")
      : name === "./regression-owned-runtime-context.mjs" ? descriptor : modules.get(name));
  await module.evaluate();
  const into = value => runInContext(`JSON.parse(${JSON.stringify(JSON.stringify(value))})`, context);
  const run = new RunResources();
  function input(role) { return into({ descriptor: { version: 1, kind: "jdy-regression-owned-http-ui", taskId: scope, runId,
    ports: { api: 28080, frontend: 25173, postgres: 25432, redis: 26379 }, containers: { postgres: "1".repeat(64), redis: "2".repeat(64) } },
  toolchain, backendFingerprint: "b".repeat(64), ...(role === "backend" ? { password: "a".repeat(48) } : {}) }); }
  function listen(role) {
    const child = [...control.children.values()].find(item => item.role === role);
    control.listeners.set(child.port, { pid: child.applicationPid, groupId: child.pid });
  }
  return { api: module.namespace, control, run, input, into, context, RunResources, removeGroup, listen,
    resource: role => run.state.resources.find(row => row.relative === `application-${role}`) };
}

test("launch waits for a durable complete ledger and digest, and secrets stay in the private pipe", async () => {
  const h = await fixture(); const handle = await h.api.startOwnedApplication(h.run, "backend", h.input("backend"));
  assert.equal(Object.isFrozen(handle), true); assert.equal(h.control.writes.length, 1); assert.equal(h.control.fds.size, 0);
  assert.equal(h.api.verifyOwnedApplicationProcess(h.run, "backend").ready, false);
  h.listen("backend"); const result = h.api.verifyOwnedApplicationProcess(h.run, "backend");
  assert.equal(result.ready, true); assert.equal(result.port, 28080);
  const servicesCalls = h.control.servicesCalls; h.control.servicesBad = true;
  assert.equal((await h.api.closeOwnedApplicationProcesses(h.run)).closed, true);
  assert.equal(h.control.servicesCalls, servicesCalls, "close does not need a healthy Docker/service path");
  assert.equal(h.resource("backend").status, "RELEASED");
});

test("two roles coexist and an already exited role is released while the other remains alive", async () => {
  const h = await fixture();
  for (const role of ["backend", "frontend"]) { await h.api.startOwnedApplication(h.run, role, h.input(role)); h.api.refreshOwnedApplicationProcess(h.run, role); }
  h.removeGroup(h.resource("backend").groupId);
  let independentlyReleased = false;
  h.control.onSave = state => {
    if (state.resources.find(row => row.role === "backend")?.status === "RELEASED"
      && h.control.rows.some(row => row.pgid === h.resource("frontend").groupId)) independentlyReleased = true;
  };
  assert.equal((await h.api.closeOwnedApplicationProcesses(h.run)).closed, true); assert(independentlyReleased);
  assert(h.control.signals.every(row => row.pid >= h.resource("frontend").groupId));
});

test("fake owner, wrong scope, inactive lease and descriptor mismatch allocate no process or log", async () => {
  for (const mode of ["fake", "scope", "lease", "descriptor", "service"]) {
    const h = await fixture(), input = h.input("backend"); let run = h.run;
    if (mode === "fake") run = Object.create(h.RunResources.prototype);
    if (mode === "scope") run.scope = "A226";
    if (mode === "lease") h.control.leaseValid = false;
    if (mode === "descriptor") input.descriptor.ports.api = 8080;
    if (mode === "service") input.descriptor.containers.postgres = "3".repeat(64);
    await assert.rejects(() => h.api.startOwnedApplication(run, "backend", input));
    assert.equal(h.control.calls.length, 0); assert.equal(h.control.fds.size, 0);
    assert(!h.control.files.has(`${root}/private/backend.log`));
  }
});

test("accessors, proxies, extra keys and non-backend password inputs are rejected without evaluating them", async () => {
  const h = await fixture(); let invoked = 0;
  const getter = h.input("backend"); Object.defineProperty(getter, "password", { enumerable: true, get() { invoked++; return "a".repeat(48); } });
  await assert.rejects(() => h.api.startOwnedApplication(h.run, "backend", getter)); assert.equal(invoked, 0);
  await assert.rejects(() => h.api.startOwnedApplication(h.run, "backend", new Proxy(h.input("backend"), {})));
  const extra = h.input("frontend"); extra.password = "a".repeat(48);
  await assert.rejects(() => h.api.startOwnedApplication(h.run, "frontend", extra)); assert.equal(h.control.calls.length, 0);
});

test("control source changes refuse verification and do not authorize signals", async () => {
  const h = await fixture(); await h.api.startOwnedApplication(h.run, "backend", h.input("backend"));
  h.api.refreshOwnedApplicationProcess(h.run, "backend");
  h.control.files.get(`${repo}/scripts/isolated-app-process.py`).data += " changed";
  assert.throws(() => h.api.verifyOwnedApplicationProcess(h.run, "backend"), error => error.code === "OWNED_APPLICATION_SOURCE_CHANGED");
  await assert.rejects(() => h.api.closeOwnedApplicationProcesses(h.run)); assert.equal(h.control.signals.length, 0);
});

test("unknown or drifted members and mutable ledger edits receive no signal", async () => {
  for (const mode of ["unknown", "lstart", "command", "ledger"]) {
    const h = await fixture(); await h.api.startOwnedApplication(h.run, "backend", h.input("backend"));
    h.api.refreshOwnedApplicationProcess(h.run, "backend"); const resource = h.resource("backend");
    const member = h.control.rows.find(row => row.pid === resource.groupId + 1);
    if (mode === "unknown") h.control.onProbe = command => {
      if (command === "/bin/ps") { h.control.onProbe = null; h.control.rows.push({ ...member, pid: member.pid + 2 }); }
    };
    if (mode === "lstart") member.lstart = "reused pid";
    if (mode === "command") member.commandFingerprint = hash("other executable");
    if (mode === "ledger") resource.ledger[1].commandFingerprint = hash("edited ledger");
    assert.equal((await h.api.closeOwnedApplicationProcesses(h.run)).closed, false);
    assert.equal(h.control.signals.length, 0); assert.notEqual(resource.status, "RELEASED");
  }
});

test("each signal rechecks the whole role and records already sent PIDs when a later identity drifts", async () => {
  const h = await fixture(); await h.api.startOwnedApplication(h.run, "backend", h.input("backend"));
  h.api.refreshOwnedApplicationProcess(h.run, "backend"); const r = h.resource("backend");
  h.control.onSignal = pid => { if (pid === r.groupId) h.control.rows.find(row => row.pid === r.groupId + 1).lstart = "reused after first signal"; };
  await h.api.closeOwnedApplicationProcesses(h.run);
  assert.deepEqual(h.control.signals.map(row => row.pid), [r.groupId]); assert.deepEqual(copy(r.closeSignals), [r.groupId]);
  assert.notEqual(r.status, "RELEASED");
});

test("failed launch publication closes stdin without releasing the application", async () => {
  const h = await fixture();
  h.control.onSave = state => { if (state.resources.some(row => row.launchIntent)) { h.control.onSave = null; throw failure("LAUNCH_SAVE_FAILED"); } };
  await assert.rejects(() => h.api.startOwnedApplication(h.run, "backend", h.input("backend")), error => error.code === "LAUNCH_SAVE_FAILED");
  assert.equal(h.control.writes.length, 0); assert.equal(h.control.fds.size, 0);
  assert.equal((await h.api.closeOwnedApplicationProcesses(h.run)).closed, true); assert.equal(h.control.signals.length, 0);
});

test("cancellation after registration sends EOF and never sends launch", async () => {
  const h = await fixture(); let checks = 0;
  await assert.rejects(() => h.api.startOwnedApplication(h.run, "backend", h.input("backend"), {
    checkCancellation() { if (++checks === 3) throw failure("INTERRUPTED"); },
  }));
  assert.equal(h.control.writes.length, 0); assert.equal((await h.api.closeOwnedApplicationProcesses(h.run)).closed, true);
});

test("a foreign or wildcard listener and premature application exit are never readiness", async () => {
  for (const mode of ["foreign", "wildcard", "exit"]) {
    const h = await fixture(); await h.api.startOwnedApplication(h.run, "backend", h.input("backend")); h.listen("backend");
    if (mode === "foreign") h.control.listeners.get(28080).pid = 999;
    if (mode === "wildcard") h.control.listeners.get(28080).address = "*";
    if (mode === "exit") h.removeGroup(h.resource("backend").groupId);
    assert.throws(() => h.api.verifyOwnedApplicationProcess(h.run, "backend"));
  }
});

test("another live owner cannot close, while a positively absent owner can recover the exact durable ledger", async () => {
  const h = await fixture(); await h.api.startOwnedApplication(h.run, "backend", h.input("backend"));
  h.api.refreshOwnedApplicationProcess(h.run, "backend");
  const recovered = new h.RunResources(); recovered.state = h.into(h.run.state);
  h.control.pid = 402; h.control.rows.push({ ...h.control.rows[0], pid: 402 });
  await assert.rejects(() => h.api.closeOwnedApplicationProcesses(recovered)); assert.equal(h.control.signals.length, 0);
  h.control.rows = h.control.rows.filter(row => row.pid !== 401);
  assert.equal((await h.api.closeOwnedApplicationProcesses(recovered)).closed, true);
  assert.equal(recovered.state.resources.find(row => row.role === "backend").status, "RELEASED");
});

test("a first-role failure and receipt failure still allow the second role to close and preserve the business error", async () => {
  const h = await fixture();
  for (const role of ["backend", "frontend"]) { await h.api.startOwnedApplication(h.run, role, h.input(role)); h.api.refreshOwnedApplicationProcess(h.run, role); }
  h.run.state.firstError = { code: "FIRST_BUSINESS_ERROR" }; h.run.state.business = "FAIL";
  h.control.rows.find(row => row.pid === h.resource("backend").groupId + 1).lstart = "drift";
  h.control.failRecoverySave = true;
  assert.equal((await h.api.closeOwnedApplicationProcesses(h.run)).closed, false);
  assert.equal(h.resource("frontend").status, "RELEASED"); assert.notEqual(h.resource("backend").status, "RELEASED");
  assert.equal(h.run.state.firstError.code, "FIRST_BUSINESS_ERROR");
  assert(h.run.state.recoveryErrors.some(row => row.code === "OWNED_APPLICATION_RECEIPT_FAILED"));
  assert(h.control.signals.every(row => row.pid >= h.resource("frontend").groupId));
});

test("a delayed nonzero supervisor outcome is awaited after process absence and does not skip the other role", async () => {
  const h = await fixture();
  for (const role of ["backend", "frontend"]) { await h.api.startOwnedApplication(h.run, role, h.input(role)); h.api.refreshOwnedApplicationProcess(h.run, role); }
  h.control.deferCloseRole = "backend";
  h.control.onSleep = () => {
    const child = [...h.control.children.values()].find(row => row.pendingClose);
    if (child) { child.pendingClose = false; child.emit("close", 1, null); }
  };
  const result = await h.api.closeOwnedApplicationProcesses(h.run);
  assert.equal(result.closed, false); assert(h.control.clock >= 100, "close awaited the actual ChildProcess outcome");
  assert.equal(h.resource("backend").status, "RELEASED"); assert.equal(h.resource("backend").outcome.code, 1);
  assert.equal(h.resource("frontend").status, "RELEASED"); assert.equal(h.resource("frontend").outcome.code, 0);
  assert(h.run.state.recoveryErrors.some(row => row.role === "backend" && row.code === "OWNED_APPLICATION_EXIT_FAILED"));
});

test("orphan closure records unavailable exit status without manufacturing a successful outcome", async () => {
  const h = await fixture(); await h.api.startOwnedApplication(h.run, "backend", h.input("backend"));
  h.api.refreshOwnedApplicationProcess(h.run, "backend");
  const recovered = new h.RunResources(); recovered.state = h.into(h.run.state);
  h.control.pid = 402; h.control.rows = h.control.rows.filter(row => row.pid !== 401);
  h.control.rows.push({ pid: 402, parentPid: 1, pgid: 402, lstart: "Mon Oct 26 11:00:00 2026", commandFingerprint: hash("node") });
  assert.equal((await h.api.closeOwnedApplicationProcesses(recovered)).closed, true);
  const resource = recovered.state.resources.find(row => row.role === "backend");
  assert.equal(resource.outcome, undefined); assert.equal(resource.exitObservation, "ORPHAN_IDENTITIES_ABSENT_OUTCOME_UNAVAILABLE");
});

test("an orphan with an absent supervisor and live descendants retains the scene without signaling", async () => {
  const h = await fixture(); await h.api.startOwnedApplication(h.run, "backend", h.input("backend"));
  h.api.refreshOwnedApplicationProcess(h.run, "backend");
  const recovered = new h.RunResources(); recovered.state = h.into(h.run.state);
  h.control.pid = 402;
  h.control.rows = h.control.rows.filter(row => row.pid !== 401 && row.pid !== h.resource("backend").groupId);
  h.control.rows.push({ pid: 402, parentPid: 1, pgid: 402, lstart: "Mon Oct 26 11:00:00 2026", commandFingerprint: hash("node") });
  assert.equal((await h.api.closeOwnedApplicationProcesses(recovered)).closed, false);
  assert.equal(h.control.signals.length, 0);
  assert(recovered.state.recoveryErrors.some(row => row.code === "OWNED_APPLICATION_RECOVERY_ROOT_UNPROVEN"));
});

test("full argv or cwd drift with unchanged PID, start time and comm fingerprint sends no signal", async () => {
  for (const mode of ["argv", "cwd"]) {
    const h = await fixture(); await h.api.startOwnedApplication(h.run, "backend", h.input("backend"));
    h.api.refreshOwnedApplicationProcess(h.run, "backend");
    const before = copy(h.control.rows), child = h.control.children.get(h.resource("backend").groupId);
    if (mode === "argv") child.command = child.command.replace(" -B ", " -E -B ");
    else child.cwd = `${repo}/frontend`;
    assert.deepEqual(h.control.rows, before);
    assert.equal((await h.api.closeOwnedApplicationProcesses(h.run)).closed, false);
    assert.equal(h.control.signals.length, 0); assert.notEqual(h.resource("backend").status, "RELEASED");
  }
});

test("full supervisor command is revalidated again before the next PID receives a signal", async () => {
  const h = await fixture(); await h.api.startOwnedApplication(h.run, "backend", h.input("backend"));
  h.api.refreshOwnedApplicationProcess(h.run, "backend"); const resource = h.resource("backend");
  h.control.onSignal = pid => {
    if (pid === resource.groupId) h.control.children.get(pid).command = h.control.children.get(pid).command.replace(" -B ", " -E -B ");
  };
  assert.equal((await h.api.closeOwnedApplicationProcesses(h.run)).closed, false);
  assert.deepEqual(h.control.signals.map(row => row.pid), [resource.groupId]);
});

test("close refreshes current handles before stopping their monitors and durably records newly born children", async () => {
  const h = await fixture();
  for (const role of ["backend", "frontend"]) await h.api.startOwnedApplication(h.run, role, h.input(role));
  const pending = new Set(["backend", "frontend"]);
  h.control.onSave = state => {
    for (const role of [...pending]) if (state.resources.find(row => row.role === role)?.closeRefresh) {
      assert(h.control.timers.size >= pending.size, "the final observation happens before clearing this role's monitor"); pending.delete(role);
    }
  };
  h.control.onSignal = pid => {
    assert(h.control.saved.at(-1).resources.some(row => row.ledger?.some(member => member.pid === pid)), "new child identity is saved before signaling");
  };
  assert.equal((await h.api.closeOwnedApplicationProcesses(h.run)).closed, true);
  for (const role of ["backend", "frontend"]) {
    const resource = h.resource(role);
    assert.deepEqual(copy(resource.closeRefresh.addedPids), [resource.groupId + 1]);
    assert.equal(resource.status, "RELEASED");
  }
  assert.equal(h.control.timers.size, 0); assert.equal(pending.size, 0);
});

test("orphan close never adopts a child missing from its persisted ledger", async () => {
  const h = await fixture(); await h.api.startOwnedApplication(h.run, "backend", h.input("backend"));
  const recovered = new h.RunResources(); recovered.state = h.into(h.run.state);
  h.control.pid = 402; h.control.rows = h.control.rows.filter(row => row.pid !== 401);
  h.control.rows.push({ pid: 402, parentPid: 1, pgid: 402, lstart: "Mon Oct 26 11:00:00 2026", commandFingerprint: hash("node") });
  assert.equal((await h.api.closeOwnedApplicationProcesses(recovered)).closed, false);
  const resource = recovered.state.resources.find(row => row.role === "backend");
  assert.equal(resource.ledger.length, 1); assert.equal(resource.closeRefresh, undefined);
  assert.equal(h.control.signals.length, 0); assert.equal(h.control.logReads.length, 0);
});

test("a child born after the first signal stays unproven and prevents diagnostics and later signals", async () => {
  const h = await fixture(); await h.api.startOwnedApplication(h.run, "backend", h.input("backend"));
  const resource = h.resource("backend");
  h.control.onSignal = pid => {
    if (pid === resource.groupId) h.control.rows.push({ ...h.control.rows.find(row => row.pid === pid + 1), pid: pid + 2 });
  };
  assert.equal((await h.api.closeOwnedApplicationProcesses(h.run)).closed, false);
  assert.deepEqual(h.control.signals.map(row => row.pid), [resource.groupId]);
  assert(!resource.ledger.some(row => row.pid === resource.groupId + 2));
  assert.equal(resource.closeObservation.phase, "signal-snapshot");
  assert.equal(resource.closeObservation.unproven[0].pid, resource.groupId + 2);
  assert.equal(resource.closeObservation.unproven[0].pgidAtProof, resource.groupId);
  assert.deepEqual(Object.keys(resource.closeObservation.unproven[0]).sort(),
    ["pid", "lstart", "commandFingerprint", "parentPidAtProof", "pgidAtProof"].sort());
  assert.equal(resource.diagnostics, undefined); assert.equal(h.control.logReads.length, 0);
});

test("closed logs retain only bounded fixed JSON diagnostics and an exact typed child outcome", async () => {
  const h = await fixture();
  for (const role of ["backend", "frontend"]) await h.api.startOwnedApplication(h.run, role, h.input(role));
  const secret = "NEVER_ARCHIVE_PASSWORD_OR_LOG_TEXT";
  h.control.files.get(`${root}/private/backend.log`).data = `${secret}${"x".repeat(20000)}\n`
    + 'ordinary OWNED_INPUT_INVALID text\n{"code":"OWNED_UNKNOWN_SECRET"}\n'
    + '{"error":"OWNED_INPUT_INVALID extra text"}\n{"message":"OWNED_INPUT_INVALID"}\n'
    + '[INFO] BUILD FAILURE\n{"ownedChildOutcome":{"code":143,"stopping":true}}\n'
    + '{"ownedChildOutcome":{"code":true,"stopping":false}}\n'
    + '{"ownedChildOutcome":{"code":7,"stopping":false,"raw":"secret"}}\n'
    + '{"code":"OWNED_INPUT_INVALID"}'; // A partial final record is not evidence.
  h.control.files.get(`${root}/private/frontend.log`).data = JSON.stringify({ error: "OWNED_VITE_CONFIG_CHANGED", raw: secret }) + "\n"
    + '{"code":"OWNED_APPLICATION_CHILD_FAILED"}\n{"ownedChildOutcome":{"code":1,"stopping":false}}\n';
  h.control.exitCodes = { frontend: 1 };
  h.run.state.firstError = { code: "OWNED_APPLICATION_EXITED" }; h.run.state.business = "FAIL";
  assert.equal((await h.api.closeOwnedApplicationProcesses(h.run)).closed, false);
  assert.deepEqual(copy(h.resource("backend").diagnostics), {
    codes: [], buildFailure: true, tailTruncated: true, childOutcome: { code: 143, stopping: true },
  });
  assert.deepEqual(copy(h.resource("frontend").diagnostics), {
    codes: ["OWNED_APPLICATION_CHILD_FAILED", "OWNED_VITE_CONFIG_CHANGED"], buildFailure: false,
    tailTruncated: false, childOutcome: { code: 1, stopping: false },
  });
  assert(h.control.logReads.every(row => row.length <= 16 * 1024));
  assert.equal(h.control.logReads.filter(row => row.file.endsWith("backend.log")).reduce((sum, row) => sum + row.length, 0), 16 * 1024);
  assert.equal(h.control.fds.size, 0); assert(!JSON.stringify(h.control.saved).includes(secret));
  assert.equal(h.run.state.firstError.code, "OWNED_APPLICATION_EXITED");
});

test("log identity, read and diagnostic receipt failures preserve the first error and other role evidence", async () => {
  for (const mode of ["inode", "link", "read", "receipt"]) {
    const h = await fixture();
    for (const role of ["backend", "frontend"]) {
      await h.api.startOwnedApplication(h.run, role, h.input(role));
      h.control.files.get(`${root}/private/${role}.log`).data = '{"code":"OWNED_APPLICATION_CHILD_FAILED"}\n';
    }
    const backendLog = h.control.files.get(`${root}/private/backend.log`);
    if (mode === "inode") backendLog.ino++;
    if (mode === "link") h.control.onLogRead = file => { if (file.endsWith("backend.log")) backendLog.nlink = 2; };
    if (mode === "read") h.control.onLogRead = file => { if (file.endsWith("backend.log")) throw failure("READ_FAILED"); };
    if (mode === "receipt") h.control.onSave = state => {
      if (state.resources.find(row => row.role === "backend")?.diagnostics) { h.control.onSave = null; throw failure("RECEIPT_FAILED"); }
    };
    h.run.state.firstError = { code: "FIRST_BUSINESS_ERROR" };
    assert.equal((await h.api.closeOwnedApplicationProcesses(h.run)).closed, false);
    assert.equal(h.resource("backend").status, "RELEASED"); assert.equal(h.resource("frontend").status, "RELEASED");
    assert.deepEqual(copy(h.resource("frontend").diagnostics.codes), ["OWNED_APPLICATION_CHILD_FAILED"]);
    assert(h.run.state.recoveryErrors.some(row => row.role === "backend"));
    assert.equal(h.run.state.firstError.code, "FIRST_BUSINESS_ERROR"); assert.equal(h.control.fds.size, 0);
  }
});

test("a close error still retains diagnostics once all exact processes disappear without rewriting its status", async () => {
  const h = await fixture(); await h.api.startOwnedApplication(h.run, "backend", h.input("backend"));
  h.api.refreshOwnedApplicationProcess(h.run, "backend"); const resource = h.resource("backend");
  h.control.files.get(`${root}/private/backend.log`).data = '{"error":"OWNED_APPLICATION_CHILD_FAILED"}\n';
  h.control.rows.find(row => row.pid === resource.groupId + 1).commandFingerprint = hash("drift");
  h.control.onGlobalCheck = () => h.removeGroup(resource.groupId);
  assert.equal((await h.api.closeOwnedApplicationProcesses(h.run)).closed, false);
  assert.equal(resource.status, "CREATED"); assert.equal(h.control.signals.length, 0);
  assert.deepEqual(copy(resource.diagnostics.codes), ["OWNED_APPLICATION_CHILD_FAILED"]);
  assert(h.run.state.recoveryErrors.some(row => row.code === "OWNED_APPLICATION_PROCESS_CHANGED"));
});

test("wait-only refuses comm drift in a signal snapshot before any successful signal", async () => {
  const h = await fixture(); await h.api.startOwnedApplication(h.run, "frontend", h.input("frontend"));
  const resource = h.resource("frontend"), member = h.control.rows.find(row => row.pid === resource.groupId + 1);
  h.control.onSave = state => {
    if (state.resources.find(row => row.role === "frontend")?.closeIntent) {
      h.control.onSave = null; member.commandFingerprint = hash("(node)");
    }
  };
  assert.equal((await h.api.closeOwnedApplicationProcesses(h.run)).closed, false);
  assert.equal(h.control.signals.length, 0); assert.equal(resource.closeWaitOnly, undefined);
  assert.equal(resource.closeObservation.phase, "signal-snapshot"); assert.equal(resource.status, "CREATED");
});

test("wait-only lets an unsignaled child's comm transition end naturally without changing the ledger", async () => {
  for (const restoresCommand of [false, true]) {
    const h = await fixture(); await h.api.startOwnedApplication(h.run, "frontend", h.input("frontend"));
    h.api.refreshOwnedApplicationProcess(h.run, "frontend"); const resource = h.resource("frontend"), ledger = copy(resource.ledger);
    const member = h.control.rows.find(row => row.pid === resource.groupId + 1), original = member.commandFingerprint;
    h.control.onSignal = pid => { if (pid === resource.groupId) member.commandFingerprint = hash("(node)"); };
    h.control.onSleep = () => {
      if (restoresCommand && h.control.clock === 100) member.commandFingerprint = original;
      else h.removeGroup(resource.groupId);
    };
    assert.equal((await h.api.closeOwnedApplicationProcesses(h.run)).closed, true);
    assert.deepEqual(h.control.signals.map(row => row.pid), [resource.groupId]);
    assert.deepEqual(copy(resource.closeSignals), [resource.groupId]); assert.deepEqual(copy(resource.ledger), ledger);
    assert.equal(resource.closeWaitOnly.reason, "COMM_CHANGE_AFTER_OWNED_TERM");
    assert.deepEqual(copy(resource.closeWaitOnly.observation.signaled), [resource.groupId]);
    assert.equal(resource.closeWaitOnly.observation.drifted[0].pid, member.pid);
    assert.equal(resource.status, "RELEASED"); assert.equal(resource.outcome.code, 0);
    if (restoresCommand) assert.equal(h.control.clock, 200, "restored comm did not resume the signal batch");
  }
});

test("wait-only stops the batch when node TERM changes its unsignaled esbuild child", async () => {
  const h = await fixture(); await h.api.startOwnedApplication(h.run, "frontend", h.input("frontend"));
  const resource = h.resource("frontend"), nodePid = resource.groupId + 1;
  const esbuild = { ...h.control.rows.find(row => row.pid === nodePid), pid: nodePid + 1,
    parentPid: nodePid, commandFingerprint: hash("esbuild") };
  h.control.rows.push(esbuild); h.api.refreshOwnedApplicationProcess(h.run, "frontend"); const ledger = copy(resource.ledger);
  h.control.afterSignal = pid => {
    if (pid === nodePid) { esbuild.commandFingerprint = hash("(esbuild)"); return true; }
    return false;
  };
  h.control.onSleep = () => h.removeGroup(resource.groupId);
  assert.equal((await h.api.closeOwnedApplicationProcesses(h.run)).closed, true);
  assert.deepEqual(h.control.signals.map(row => row.pid), [resource.groupId, nodePid]);
  assert.equal(resource.closeWaitOnly.observation.drifted[0].pid, esbuild.pid);
  assert.deepEqual(copy(resource.ledger), ledger);
});

test("wait-only rejects a transient unknown PID or changed start time in the first affected snapshot", async () => {
  for (const mode of ["unknown", "lstart"]) {
    const h = await fixture(); await h.api.startOwnedApplication(h.run, "backend", h.input("backend"));
    const resource = h.resource("backend"), member = h.control.rows.find(row => row.pid === resource.groupId + 1);
    const original = member.lstart;
    h.control.onSignal = pid => {
      if (pid !== resource.groupId) return;
      if (mode === "unknown") h.control.rows.push({ ...member, pid: member.pid + 1 });
      else member.lstart = "different start";
      // Restore the OS double after the first affected snapshot is captured.
      // Classification must reject that snapshot rather than retrying it away.
      h.control.afterSnapshot = () => {
        h.control.afterSnapshot = null;
        h.control.rows = h.control.rows.filter(row => row.pid !== member.pid + 1); member.lstart = original;
      };
    };
    assert.equal((await h.api.closeOwnedApplicationProcesses(h.run)).closed, false);
    assert.deepEqual(h.control.signals.map(row => row.pid), [resource.groupId]);
    assert.equal(resource.closeWaitOnly, undefined); assert.equal(resource.status, "CREATED");
    assert.equal(resource.closeObservation.phase, "signal-snapshot");
    assert.equal(resource.closeObservation[mode === "unknown" ? "unproven" : "drifted"].length, 1);
    assert.equal(member.lstart, original); assert(!h.control.rows.some(row => row.pid === member.pid + 1));
  }
});

test("wait-only remains pending for new unknown identities, start-time changes or a live process at the deadline", async () => {
  for (const mode of ["unknown", "lstart", "timeout"]) {
    const h = await fixture(); await h.api.startOwnedApplication(h.run, "backend", h.input("backend"));
    const resource = h.resource("backend"), member = h.control.rows.find(row => row.pid === resource.groupId + 1);
    h.control.onSignal = pid => { if (pid === resource.groupId) member.commandFingerprint = hash("(java)"); };
    h.control.onSleep = () => {
      if (h.control.clock !== 100) return;
      if (mode === "unknown") h.control.rows.push({ ...member, pid: member.pid + 1 });
      if (mode === "lstart") member.lstart = "reused while waiting";
    };
    assert.equal((await h.api.closeOwnedApplicationProcesses(h.run)).closed, false);
    assert.deepEqual(h.control.signals.map(row => row.pid), [resource.groupId]);
    assert.equal(resource.closeWaitOnly.reason, "COMM_CHANGE_AFTER_OWNED_TERM"); assert.equal(resource.status, "CREATED");
    assert(h.run.state.recoveryErrors.some(row => row.code === (mode === "timeout"
      ? "OWNED_APPLICATION_CLOSE_TIMEOUT" : "OWNED_APPLICATION_PROCESS_CHANGED")));
    if (mode === "timeout") assert.equal(h.control.clock, 15000);
  }
});

test("wait-only authority excludes ESRCH, historical signals and signals belonging to another role", async () => {
  for (const mode of ["esrch", "historical", "other-role"]) {
    const h = await fixture();
    if (mode === "other-role") await h.api.startOwnedApplication(h.run, "backend", h.input("backend"));
    await h.api.startOwnedApplication(h.run, "frontend", h.input("frontend"));
    const resource = h.resource("frontend"), member = h.control.rows.find(row => row.pid === resource.groupId + 1);
    if (mode === "historical") {
      resource.closeSignals = [resource.groupId]; resource.closeWaitOnly = { reason: "HISTORICAL_ONLY" };
    }
    h.control.onSignal = pid => {
      if (pid === resource.groupId) { member.commandFingerprint = hash("(node)"); throw failure("ESRCH"); }
    };
    assert.equal((await h.api.closeOwnedApplicationProcesses(h.run)).closed, false);
    assert(h.control.signals.every(row => row.pid < resource.groupId)); assert.deepEqual(copy(resource.closeSignals), []);
    assert.equal(resource.closeWaitOnly?.reason, mode === "historical" ? "HISTORICAL_ONLY" : undefined);
    assert.equal(resource.status, "CREATED"); assert.equal(h.control.clock, 0);
    assert(h.run.state.recoveryErrors.some(row => row.role === "frontend" && row.code === "OWNED_APPLICATION_PROCESS_CHANGED"));
    if (mode === "other-role") assert.equal(h.resource("backend").status, "RELEASED");
  }
});

test("wait-only still awaits the actual handle close and rejects a nonzero supervisor outcome", async () => {
  for (const exitCode of [0, 1]) {
    const h = await fixture(); await h.api.startOwnedApplication(h.run, "frontend", h.input("frontend"));
    const resource = h.resource("frontend"), child = h.control.children.get(resource.groupId);
    h.control.deferCloseRole = "frontend";
    h.control.onSignal = pid => {
      if (pid === resource.groupId) h.control.rows.find(row => row.pid === pid + 1).commandFingerprint = hash("(node)");
    };
    h.control.onSleep = () => {
      if (h.control.clock === 100) h.removeGroup(resource.groupId);
      else if (h.control.clock === 200) { child.pendingClose = false; child.emit("close", exitCode, null); }
    };
    assert.equal((await h.api.closeOwnedApplicationProcesses(h.run)).closed, exitCode === 0);
    assert.equal(h.control.clock, 200); assert.equal(resource.status, "RELEASED"); assert.equal(resource.outcome.code, exitCode);
    assert.deepEqual(h.control.signals.map(row => row.pid), [resource.groupId]);
    if (exitCode) assert(h.run.state.recoveryErrors.some(row => row.code === "OWNED_APPLICATION_EXIT_FAILED"));
  }
});

test("wait-only never converts source, lease, save or an ordinary process error into permission to wait", async () => {
  for (const mode of ["source", "lease", "save", "ordinary-process-error", "waiting-source", "waiting-lease"]) {
    const h = await fixture(); await h.api.startOwnedApplication(h.run, "backend", h.input("backend"));
    const resource = h.resource("backend"), member = h.control.rows.find(row => row.pid === resource.groupId + 1);
    const changeGuard = () => {
      if (mode.endsWith("source")) h.control.files.get(`${repo}/scripts/isolated-app-process.py`).data += " changed";
      if (mode.endsWith("lease")) h.control.leaseValid = false;
    };
    h.control.onSignal = pid => {
      if (pid !== resource.groupId) return;
      member.commandFingerprint = hash("(java)");
      if (!mode.startsWith("waiting-")) changeGuard();
    };
    if (mode.startsWith("waiting-")) h.control.onSleep = changeGuard;
    if (["save", "ordinary-process-error"].includes(mode)) h.control.onSave = state => {
      if (state.resources.find(row => row.role === "backend")?.closeWaitOnly) {
        h.control.onSave = null;
        throw failure(mode === "save" ? "RECEIPT_FAILED" : "OWNED_APPLICATION_PROCESS_CHANGED");
      }
    };
    assert.equal((await h.api.closeOwnedApplicationProcesses(h.run)).closed, false);
    assert.deepEqual(h.control.signals.map(row => row.pid), [resource.groupId]); assert.equal(resource.status, "CREATED");
    assert.equal(h.control.clock, mode.startsWith("waiting-") ? 100 : 0);
    const code = mode.endsWith("source") ? "OWNED_APPLICATION_SOURCE_CHANGED" : mode.endsWith("lease")
      ? "OWNED_SERVICE_LEASE_INACTIVE" : mode === "save" ? "RECEIPT_FAILED" : "OWNED_APPLICATION_PROCESS_CHANGED";
    assert(h.run.state.recoveryErrors.some(row => row.code === code), `${mode} remains a hard failure`);
  }
});

test("failure notification rejects unsupported callbacks before application state or resources are created", async () => {
  for (const onFailure of [null, false, "callback", {}, async () => {}, function* () {}, new Proxy(() => {}, {})]) {
    const h = await fixture();
    await assert.rejects(() => h.api.startOwnedApplication(h.run, "backend", h.input("backend"), { onFailure }),
      error => error.code === "OWNED_APPLICATION_FAILURE_NOTIFY_INVALID");
    assert.equal(h.run.state.ownedApplications, undefined); assert.equal(h.control.saved.length, 0);
    assert.equal(h.control.servicesCalls, 0); assert.equal(h.control.calls.length, 0); assert.equal(h.control.fds.size, 0);
    assert.equal(h.run.state.resources.filter(row => row.kind === "process").length, 0);
    assert(!h.control.files.has(`${root}/private/backend.log`));
  }
});

test("monitor failure notifies synchronously after latching and before its first receipt attempt", async () => {
  for (const receiptFails of [false, true]) {
    const h = await fixture(), events = [], notices = [], observations = [];
    await h.api.startOwnedApplication(h.run, "backend", h.input("backend"), { onFailure(notice) {
      events.push("notify"); notices.push(notice);
      observations.push({ code: h.resource("backend").monitorError, saved: h.control.saved.length,
        frozen: Object.isFrozen(notice), signals: h.control.signals.length });
    } });
    h.api.refreshOwnedApplicationProcess(h.run, "backend");
    const resource = h.resource("backend"), timer = [...h.control.timers][0], savedBefore = h.control.saved.length;
    const child = h.control.children.get(resource.groupId), originalCommand = child.command;
    child.command = originalCommand.replace(" -B ", " -E -B ");
    h.control.onSave = state => {
      if (state.resources.find(row => row.role === "backend")?.monitorError) {
        events.push("save"); h.control.onSave = null;
        if (receiptFails) throw failure("RECEIPT_FAILED");
      }
    };
    assert.doesNotThrow(() => timer.fn());
    assert.deepEqual(events, ["notify", "save"]);
    assert.deepEqual(copy(notices), [{ role: "backend", runId, code: "OWNED_APPLICATION_SUPERVISOR_CHANGED" }]);
    assert.deepEqual(observations, [{ code: "OWNED_APPLICATION_SUPERVISOR_CHANGED", saved: savedBefore, frozen: true, signals: 0 }]);
    assert.equal(resource.monitorReceiptError, receiptFails ? "OWNED_APPLICATION_RECEIPT_FAILED" : undefined);
    assert.equal(h.control.timers.size, 0); assert.equal(h.control.signals.length, 0);
    child.command = originalCommand;
    assert.throws(() => h.api.refreshOwnedApplicationProcess(h.run, "backend"), error => error.code === "OWNED_APPLICATION_SUPERVISOR_CHANGED");
    assert.equal((await h.api.closeOwnedApplicationProcesses(h.run)).closed, true);
    assert.equal(resource.status, "RELEASED"); assert.equal(notices.length, 1);
  }
});

test("post-launch stdin failure notifies before a failed save and preserves the input error for cleanup", async () => {
  const h = await fixture(), events = [], notices = [];
  await h.api.startOwnedApplication(h.run, "backend", h.input("backend"), { onFailure(notice) {
    events.push("notify"); notices.push({ value: notice, latched: h.resource("backend").monitorError });
  } });
  const resource = h.resource("backend"), child = h.control.children.get(resource.groupId);
  h.control.onSave = () => { events.push("save"); h.control.onSave = null; throw failure("RECEIPT_FAILED"); };
  assert.doesNotThrow(() => child.stdin.emit("error", failure("SECRET_SHOULD_NOT_ESCAPE")));
  assert.deepEqual(events, ["notify", "save"]);
  assert.deepEqual(copy(notices), [{ value: { role: "backend", runId, code: "OWNED_APPLICATION_INPUT_WRITE_FAILED" },
    latched: "OWNED_APPLICATION_INPUT_WRITE_FAILED" }]);
  assert.equal(resource.monitorReceiptError, "OWNED_APPLICATION_RECEIPT_FAILED");
  assert.throws(() => h.api.verifyOwnedApplicationProcess(h.run, "backend"), error => error.code === "OWNED_APPLICATION_INPUT_WRITE_FAILED");
  assert.equal(h.control.signals.length, 0);
  assert.equal((await h.api.closeOwnedApplicationProcesses(h.run)).closed, true);
  assert.equal(resource.status, "RELEASED"); assert.equal(notices.length, 1);
  assert(!JSON.stringify(h.control.saved).includes("SECRET_SHOULD_NOT_ESCAPE"));
});

test("a stdin end callback error without an error event still notifies once and preserves exact closure", async () => {
  for (const pipeFailure of ["callback-only", true]) {
    const h = await fixture(), notices = [];
    h.control.pipeFailure = pipeFailure;
    await assert.rejects(() => h.api.startOwnedApplication(h.run, "backend", h.input("backend"), { onFailure(notice) { notices.push(notice); } }),
      error => error.code === "OWNED_APPLICATION_INPUT_WRITE_FAILED");
    assert.deepEqual(copy(notices), [{ role: "backend", runId, code: "OWNED_APPLICATION_INPUT_WRITE_FAILED" }]);
    assert.equal(h.resource("backend").monitorError, "OWNED_APPLICATION_INPUT_WRITE_FAILED");
    assert.equal(h.control.fds.size, 0); assert.equal(h.control.signals.length, 0);
    assert.equal((await h.api.closeOwnedApplicationProcesses(h.run)).closed, true);
    assert.equal(h.resource("backend").status, "RELEASED"); assert.equal(notices.length, 1);
  }
});

test("a throwing failure callback cannot replace the first monitor error or block exact cleanup", async () => {
  for (const mode of ["error", "throwing-code", "proxy"]) {
    const h = await fixture(); let notified = 0, exceptionReads = 0;
    const codeGetter = Object.defineProperty({}, "code", { get() { exceptionReads++; throw failure("EXCEPTION_CODE_READ_FAILED"); } });
    const notificationError = mode === "error" ? failure("PARENT_NOTIFY_FAILED") : mode === "throwing-code" ? codeGetter
      : new Proxy({}, { get() { exceptionReads++; throw failure("EXCEPTION_PROXY_READ_FAILED"); } });
    h.run.state.firstError = { code: "FIRST_BUSINESS_ERROR" }; h.run.state.business = "FAIL";
    await h.api.startOwnedApplication(h.run, "backend", h.input("backend"), { onFailure() { notified++; throw notificationError; } });
    h.api.refreshOwnedApplicationProcess(h.run, "backend");
    const resource = h.resource("backend"), child = h.control.children.get(resource.groupId), timer = [...h.control.timers][0];
    const originalCommand = child.command; child.command = originalCommand.replace(" -B ", " -E -B ");
    assert.doesNotThrow(() => timer.fn());
    assert.equal(notified, 1); assert.equal(resource.monitorError, "OWNED_APPLICATION_SUPERVISOR_CHANGED");
    assert.equal(resource.monitorNotifyError, "OWNED_APPLICATION_FAILURE_NOTIFY_FAILED"); assert.equal(exceptionReads, 0);
    assert.equal(h.run.state.firstError.code, "FIRST_BUSINESS_ERROR"); assert.equal(h.control.signals.length, 0);
    child.command = originalCommand;
    assert.equal((await h.api.closeOwnedApplicationProcesses(h.run)).closed, true);
    assert.equal(resource.status, "RELEASED"); assert.equal(h.run.state.firstError.code, "FIRST_BUSINESS_ERROR");
  }
});

test("non-void failure callback results never await or invoke thenables and retain the original error", async () => {
  for (const mode of ["rejected-promise", "pending-promise", "thenable", "value"]) {
    const h = await fixture(); let notified = 0, thenReads = 0, thenCalls = 0;
    const thenable = Object.defineProperty({}, "then", { get() { thenReads++; return () => { thenCalls++; }; } });
    await h.api.startOwnedApplication(h.run, "backend", h.input("backend"), { onFailure() {
      notified++;
      if (mode === "rejected-promise") return Promise.reject(failure("ASYNC_NOTIFY_REJECTED"));
      if (mode === "pending-promise") return new Promise(() => {});
      return mode === "thenable" ? thenable : true;
    } });
    const resource = h.resource("backend"), child = h.control.children.get(resource.groupId);
    assert.doesNotThrow(() => child.stdin.emit("error", failure("PIPE_FAILED")));
    assert.equal(notified, 1); assert.equal(resource.monitorError, "OWNED_APPLICATION_INPUT_WRITE_FAILED");
    assert.equal(resource.monitorNotifyError, mode.endsWith("promise")
      ? "OWNED_APPLICATION_FAILURE_NOTIFY_ASYNC" : "OWNED_APPLICATION_FAILURE_NOTIFY_RESULT_INVALID");
    assert.equal(thenReads, 0); assert.equal(thenCalls, 0); assert.equal(h.control.signals.length, 0);
    await Promise.resolve();
    assert.equal((await h.api.closeOwnedApplicationProcesses(h.run)).closed, true);
    assert.equal(resource.status, "RELEASED"); assert.equal(notified, 1);
  }
});

test("reentrant and repeated monitor or stdin failures notify once even when every failure receipt throws", async () => {
  const h = await fixture(), notices = []; let timer;
  await h.api.startOwnedApplication(h.run, "backend", h.input("backend"), { onFailure(notice) {
    notices.push(notice); timer.fn();
  } });
  h.api.refreshOwnedApplicationProcess(h.run, "backend");
  const resource = h.resource("backend"), child = h.control.children.get(resource.groupId);
  timer = [...h.control.timers][0]; const originalCommand = child.command;
  child.command = originalCommand.replace(" -B ", " -E -B ");
  h.control.onSave = () => { throw failure("RECEIPT_FAILED"); };
  assert.doesNotThrow(() => timer.fn());
  assert.doesNotThrow(() => child.stdin.emit("error", failure("LATER_INPUT_ERROR")));
  assert.doesNotThrow(() => timer.fn());
  assert.equal(notices.length, 1); assert.equal(notices[0].code, "OWNED_APPLICATION_SUPERVISOR_CHANGED");
  assert.equal(resource.monitorError, "OWNED_APPLICATION_SUPERVISOR_CHANGED");
  assert.equal(h.control.signals.length, 0);
  h.control.onSave = null; child.command = originalCommand;
  assert.equal((await h.api.closeOwnedApplicationProcesses(h.run)).closed, true);
  assert.equal(resource.status, "RELEASED"); assert.equal(notices.length, 1);
});

test("failure notification grants no signal authority to unknown or drifted process identities", async () => {
  for (const mode of ["unknown", "drift"]) {
    const h = await fixture(), notices = [];
    await h.api.startOwnedApplication(h.run, "backend", h.input("backend"), { onFailure(notice) { notices.push(notice); } });
    h.api.refreshOwnedApplicationProcess(h.run, "backend");
    const resource = h.resource("backend"), timer = [...h.control.timers][0], originalLedger = copy(resource.ledger);
    const member = h.control.rows.find(row => row.pid === resource.groupId + 1);
    if (mode === "unknown") {
      // No live prior identity remains to prove the newly observed group member.
      h.control.rows = h.control.rows.filter(row => row.pgid !== resource.groupId);
      h.control.rows.push({ ...member, pid: member.pid + 1, parentPid: 999 });
    } else member.lstart = "reused pid";
    assert.doesNotThrow(() => timer.fn());
    assert.equal(notices.length, 1); assert.equal(notices[0].code, "REGRESSION_PERSISTED_PROCESS_LEDGER_UNPROVEN");
    assert.equal((await h.api.closeOwnedApplicationProcesses(h.run)).closed, false);
    assert.equal(h.control.signals.length, 0); assert.equal(resource.status, "CREATED");
    assert.deepEqual(copy(resource.ledger), originalLedger); assert.equal(h.control.logReads.length, 0);
  }
});

test("omitting failure notification preserves monitor and stdin failure latching and exact cleanup", async () => {
  for (const mode of ["monitor", "stdin"]) {
    const h = await fixture(); await h.api.startOwnedApplication(h.run, "backend", h.input("backend"));
    h.api.refreshOwnedApplicationProcess(h.run, "backend");
    const resource = h.resource("backend"), child = h.control.children.get(resource.groupId), timer = [...h.control.timers][0];
    const originalCommand = child.command;
    if (mode === "monitor") { child.command = originalCommand.replace(" -B ", " -E -B "); assert.doesNotThrow(() => timer.fn()); }
    else assert.doesNotThrow(() => child.stdin.emit("error", failure("PIPE_FAILED")));
    const expected = mode === "monitor" ? "OWNED_APPLICATION_SUPERVISOR_CHANGED" : "OWNED_APPLICATION_INPUT_WRITE_FAILED";
    assert.equal(resource.monitorError, expected); assert.equal(resource.monitorNotifyError, undefined);
    assert.equal(h.control.signals.length, 0); child.command = originalCommand;
    assert.equal((await h.api.closeOwnedApplicationProcesses(h.run)).closed, true); assert.equal(resource.status, "RELEASED");
  }
});
