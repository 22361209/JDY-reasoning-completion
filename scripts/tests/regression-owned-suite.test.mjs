import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { createContext, runInContext } from "node:vm";
import { classifyRegressionProcessGroupLedger, signalRegressionProcessGroupLedger } from "../helpers/regression-process-tree.mjs";

const runnerSource = readFileSync(new URL("../run-regression-tier.mjs", import.meta.url), "utf8");
const a86Source = readFileSync(new URL("../a86-other-stock-in-regression.mjs", import.meta.url), "utf8");
const resourcesSource = readFileSync(new URL("../helpers/layered-regression-resources.mjs", import.meta.url), "utf8");
const copy = value => JSON.parse(JSON.stringify(value));
function productionFunction(source, name) {
  const matches = [...source.matchAll(new RegExp(`^(?:export )?(?:async )?function ${name}\\([\\s\\S]*?^\\}`, "gm"))];
  assert.equal(matches.length, 1, `production function ${name} must remain unique`);
  return matches[0][0].replace(/^export /, "");
}

function suiteControlFixture(checkDeadline = () => {}) {
  const context = createContext({ Error, checkDeadline });
  runInContext(["assertOwnedSuiteClosure", "createOwnedA86Control"].map(name => productionFunction(runnerSource, name)).join("\n"), context);
  return { context, control: runInContext("createOwnedA86Control(checkDeadline)", context) };
}
function controlledHandle(events, { fallback = false, brokenStdin = false } = {}) {
  const handle = { child: { pid: 502, exitCode: null, stdin: { destroy() { events.push("fd0-close"); if (brokenStdin) throw new Error("memory close failure"); },
    write: value => events.push(["start", value]) }, stdio: [] }, forceClose: reason => events.push(["force-close", reason]) };
  if (fallback) handle.child.stdio[6] = { destroy: () => events.push("fd6-close") };
  else handle.closeParentWatchdogControl = () => events.push("fd6-close");
  return handle;
}

test("owned integration parent control latches first failure and closes both gates before exact cancellation", () => {
  for (const options of [{}, { fallback: true }, { brokenStdin: true }]) {
    const events = [], first = new Error("memory-first"), second = new Error("memory-second"), { control } = suiteControlFixture();
    const handle = controlledHandle(events, options);
    assert.equal(control.firstFailure(), null);
    control.attachChild(handle, observed => { assert.equal(observed, handle); events.push("cancel"); throw second; });
    assert.equal(control.revoke(first), first); assert.equal(control.revoke(second), first);
    assert.equal(control.firstFailure(), first);
    assert.deepEqual(events, options.brokenStdin ? ["fd0-close", "fd6-close"] : ["fd0-close", "fd6-close", "cancel"]);
    if (options.brokenStdin) assert.throws(() => control.assertClosed(), /OWNED_A86_CONTROL_CLOSE_UNPROVEN/);
    assert.throws(() => control.assertActive(), error => error === first);
    assert.equal(Object.isFrozen(control), true);
  }
  const events = [], failure = new Error("memory-deadline"), { control } = suiteControlFixture(() => { throw failure; });
  control.attachChild(controlledHandle(events), () => events.push("cancel"));
  assert.throws(() => control.assertActive(), error => error === failure);
  assert.deepEqual(events, ["fd0-close", "fd6-close", "cancel"]);
  const late = suiteControlFixture().control; late.revoke(failure);
  const lateEvents = [];
  assert.throws(() => late.attachChild(controlledHandle(lateEvents), () => lateEvents.push("cancel")), error => error === failure);
  assert.deepEqual(lateEvents, ["fd0-close", "fd6-close", "cancel"]);
});

test("owned integration parent actual start gate refuses revocation during owner persistence", async () => {
  const start = runnerSource.indexOf("      Promise.resolve(onChild(handle)).then(() => {");
  const end = runnerSource.indexOf("\n    });\n  } finally", start);
  assert(start >= 0 && end > start); const gate = runnerSource.slice(start, end);
  for (const revoked of [false, true]) {
    const events = [], { control } = suiteControlFixture(), handle = controlledHandle(events);
    control.attachChild(handle, () => events.push("cancel"));
    let release;
    const persisted = new Promise(resolve => { release = resolve; });
    const context = createContext({ Error, ownedContext: { control }, handle, child: handle.child, settled: false,
      onChild: () => persisted, stderr: "", processOwnershipComplete: true, setupError: "" });
    const pending = runInContext(gate, context);
    if (revoked) control.revoke(new Error("memory-monitor-failure"));
    release(); await pending;
    assert.equal(events.filter(event => Array.isArray(event) && event[0] === "start").length, revoked ? 0 : 1);
    assert.equal(handle.startGateOpened === true, !revoked);
    if (revoked) assert.throws(() => control.assertActive(), /memory-monitor-failure/);
  }
});

test("owned integration parent ledger monitor revokes before saving failure even when persistence rejects", async () => {
  const events = [], first = new Error("memory-ledger-drift"), { control } = suiteControlFixture();
  const handle = controlledHandle(events); control.attachChild(handle, () => events.push("cancel"));
  let tick;
  const context = createContext({ Error, ownedContext: { control }, processOwnershipComplete: true, setupError: "",
    refreshChildProcessLedger() { throw first; }, setInterval(callback) { tick = callback; return { unref() {} }; }, clearInterval: () => events.push("monitor-stop") });
  runInContext(productionFunction(runnerSource, "startChildProcessLedgerMonitor"), context);
  context.startChildProcessLedgerMonitor(handle, async () => { assert.fail("invalid ledger must not be published"); },
    async error => { assert.equal(error, first); events.push("failure-save"); throw new Error("memory-storage-failure"); });
  tick(); await handle.processLedgerUpdate;
  assert.equal(handle.processLedgerError, first); assert.equal(handle.processLedgerStopped, true); assert.equal(handle.processLedgerMonitor, null);
  assert(events.indexOf("fd0-close") < events.indexOf("failure-save"));
  assert(events.indexOf("fd6-close") < events.indexOf("failure-save")); assert(events.indexOf("cancel") < events.indexOf("failure-save"));
  await assert.rejects(handle.stopProcessLedgerMonitor(), error => error === first);
  assert.equal(context.processOwnershipComplete, false); assert.equal(events.filter(value => value === "failure-save").length, 1);
});

test("owned integration parent checks the complete fresh ledger before every TERM and signals no unknown identity", () => {
  const ledger = [502, 503, 504].map((pid, index) => ({ pid, parentPidAtProof: index ? 502 : 401, pgidAtProof: pid === 504 ? 504 : 502,
    lstart: "Mon Oct 26 00:00:00 2026", commandFingerprint: String(index + 1).repeat(64) }));
  const fixture = (observe, owned = true) => {
    const signals = [], handle = { child: { pid: 502 }, childProcessLedger: copy(ledger) }; let snapshots = 0;
    const context = createContext({ ownedContext: owned ? {} : null, assertChildProcessLedgerMetadata: value => value.child,
      dockerWatchdogPid: () => 504, classifyRegressionProcessGroupLedger, signalRegressionProcessGroupLedger,
      processGroupIdentitySnapshot: () => observe(++snapshots, copy(ledger)), process: { kill: (pid, signal) => signals.push([pid, signal]) } });
    runInContext(productionFunction(runnerSource, "signalPersistedChildProcessMembers"), context);
    return { signals, signal: (requested = "SIGTERM", options = {}) => context.signalPersistedChildProcessMembers(handle, requested, options) };
  };
  const healthy = fixture((_, rows) => rows); healthy.signal("SIGTERM", { deferDockerWatchdog: true });
  assert.deepEqual(healthy.signals, [[502, "SIGTERM"], [503, "SIGTERM"]]);
  for (const observe of [(_, rows) => { rows[0].lstart = "reused PID"; return rows; },
    (_, rows) => [...rows, { ...rows[1], pid: 999 }],
    (count, rows) => { if (count > 1) rows[0].commandFingerprint = "9".repeat(64); return rows; },
    (_, rows) => { rows[2].commandFingerprint = "9".repeat(64); return rows; }]) {
    const f = fixture(observe); assert.throws(() => f.signal("SIGTERM", { onlyPid: 503 }), /OWNED_A86_PROCESS_IDENTITY_UNPROVEN/);
    assert.deepEqual(f.signals, []);
  }
  const refused = fixture((_, rows) => rows); assert.throws(() => refused.signal("SIGKILL"), /OWNED_A86_SIGNAL_REFUSED/); assert.deepEqual(refused.signals, []);
  const legacy = fixture((_, rows) => rows, false); legacy.signal("SIGKILL", { onlyPid: 503 }); assert.deepEqual(legacy.signals, [[503, "SIGKILL"]]);
});

test("owned integration parent closure requires every child lease descriptor fixture and suite proof", () => {
  const { context, control } = suiteControlFixture(); assert.equal(control.assertClosed(), true);
  const fields = ["processOwnershipComplete", "childProcessGroupClosed", "dockerLeaseClosureComplete", "secretChannelComplete",
    "auxiliaryFixturesClosed", "suiteReleased", "noActiveChild", "lastChildGone", "lastChildEvidenceClosed"];
  const proof = Object.fromEntries(fields.map(field => [field, true]));
  assert.equal(context.assertOwnedSuiteClosure(proof), true);
  for (const field of fields) for (const invalid of [false, null, undefined, 1]) {
    assert.throws(() => context.assertOwnedSuiteClosure({ ...proof, [field]: invalid }), /OWNED_A86_SUITE_CLOSURE_UNPROVEN/);
  }
  control.attachChild(controlledHandle([]), () => {});
  assert.throws(() => control.assertClosed(), /OWNED_A86_SUITE_CLOSURE_UNPROVEN/);
  control.setClosureProbe(() => proof); assert.equal(control.assertClosed(), true);
  proof.lastChildGone = false; assert.throws(() => control.assertClosed(), /OWNED_A86_SUITE_CLOSURE_UNPROVEN/);
  assert.throws(() => control.setClosureProbe(() => ({ ...proof, lastChildGone: true })), /OWNED_A86_CLOSURE_PROBE_INVALID/);
});

test("owned integration parent preserves legacy suite targets and manifest ordered listing", async () => {
  const start = runnerSource.indexOf("async function executeSuite(ownedContext = null) {"), end = runnerSource.indexOf("\nconst {", start);
  assert(start >= 0 && end > start);
  const prefix = runnerSource.slice(start, end);
  const context = createContext({ path, rootDir: "/memory/repo", console });
  runInContext(`${prefix}\nreturn { verificationDir, suiteApiBase };\n}\n${productionFunction(runnerSource, "unique")}\n${productionFunction(runnerSource, "scriptsForTier")}`, context);
  assert.deepEqual(copy(await context.executeSuite()), { verificationDir: "/memory/repo/verification", suiteApiBase: "http://127.0.0.1:8080" });
  assert.deepEqual(copy(await context.executeSuite({ diagnostics: [], targets: { paths: { artifactsDir: "/memory/owned/artifacts" }, apiBase: "http://127.0.0.1:18081" } })),
    { verificationDir: "/memory/owned/artifacts", suiteApiBase: "http://127.0.0.1:18081" });
  const manifest = { smoke: ["s1", "s2"], full: ["s1", "s2", "a1"], areas: { inventory: ["s2", "a1"] } };
  assert.deepEqual(copy(await context.scriptsForTier("smoke", manifest)), manifest.smoke);
  assert.deepEqual(copy(await context.scriptsForTier("full", manifest)), manifest.full);
  assert.deepEqual(copy(await context.scriptsForTier("area:inventory", manifest)), manifest.full);
  await assert.rejects(context.scriptsForTier("area:missing", manifest));
  assert(runnerSource.indexOf("if (preparationArguments.readOnlyListing)") < runnerSource.indexOf("async function executeSuite"));
  assert.match(runnerSource, /if \(preparationArguments\.ownedA86\) await runOwnedA86\(\);\s*else await executeSuite\(\);/);
});

function parentDiagnosticsFixture() {
  const root = "/memory/run", file = `${root}/private/parent-diagnostics.json`, files = new Map(), events = [];
  const control = { rootError: null, writeError: null, directory: {} };
  const run = { root, state: { business: "NOT_RUN", cleanup: "CLEANUP_PENDING", recoveryErrors: [], lease: { status: "ACTIVE" },
    ownedParentDiagnostics: { relative: "private/parent-diagnostics.json", status: "INTENT" },
    resources: [{ kind: "tree", relative: "private", status: "CREATED", identity: { device: 7, inode: 10, uid: 501 } }] },
    assertRoot() { events.push("root-proof"); if (control.rootError) throw control.rootError; },
    save() { events.push("save"); } };
  const context = createContext({ Buffer, path, createHash,
    lstatSync(selected) { assert.equal(selected, `${root}/private`); events.push("private-proof");
      return { dev: 7, ino: 10, uid: 501, isDirectory: () => true, isSymbolicLink: () => false, ...control.directory }; },
    writeFileSync(selected, bytes, options) {
      assert.equal(selected, file); assert.deepEqual(copy(options), { flag: "wx", mode: 0o600 }); events.push("diagnostics-write");
      if (control.writeError) throw control.writeError;
      if (files.has(selected)) throw Object.assign(new Error("memory file exists"), { code: "EEXIST" });
      files.set(selected, Buffer.from(bytes));
    } });
  runInContext(productionFunction(runnerSource, "persistOwnedA86ParentDiagnostics"), context);
  return { run, file, files, events, control, context, persist: payload => context.persistOwnedA86ParentDiagnostics(run, payload) };
}

test("owned integration parent diagnostics preserve separate raw failures under the fixed private intent", () => {
  const payload = { firstFailure: { name: "Error", message: "PRIVATE_PARENT_PRIMARY", stack: "PRIVATE_PARENT_PRIMARY_STACK" },
    cleanupFailures: [{ operation: "preparation-cleanup", error: { name: "Error", message: "PRIVATE_PARENT_CLEANUP", stack: "PRIVATE_PARENT_CLEANUP_STACK" } }],
    diagnostics: [{ raw: "PRIVATE_PARENT_DIAGNOSTIC" }], suiteResult: null };
  const f = parentDiagnosticsFixture(); f.persist(payload);
  const bytes = f.files.get(f.file);
  assert.deepEqual(JSON.parse(bytes), payload);
  assert.equal(f.files.size, 1); assert.deepEqual(f.events, ["root-proof", "private-proof", "diagnostics-write", "save"]);
  assert.deepEqual(f.run.state.ownedParentDiagnostics, { relative: "private/parent-diagnostics.json", status: "CREATED",
    bytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") });
  assert.throws(() => f.persist({ replacement: true }), /OWNED_A86_DIAGNOSTIC_INTENT_INVALID/);
  assert(f.files.get(f.file).equals(bytes));
  for (const mutate of [g => { delete g.run.state.ownedParentDiagnostics; },
    g => { g.run.state.ownedParentDiagnostics.relative = "artifacts/public-diagnostics.json"; },
    g => { g.run.state.ownedParentDiagnostics.status = "CREATED"; }]) {
    const g = parentDiagnosticsFixture(); mutate(g);
    assert.throws(() => g.persist(payload), /OWNED_A86_DIAGNOSTIC_INTENT_INVALID/);
    assert.equal(g.files.size, 0); assert(!g.events.includes("save"));
  }
  const rootFailure = new Error("memory root changed"), changedRoot = parentDiagnosticsFixture();
  changedRoot.control.rootError = rootFailure;
  assert.throws(() => changedRoot.persist(payload), error => error === rootFailure);
  assert.deepEqual(changedRoot.events, ["root-proof"]);
  for (const mutate of [g => { g.control.directory.dev = 8; }, g => { g.control.directory.ino = 11; },
    g => { g.control.directory.uid = 502; }, g => { g.control.directory.isDirectory = () => false; },
    g => { g.control.directory.isSymbolicLink = () => true; }, g => { g.run.state.resources = []; },
    g => { g.run.state.resources.push(copy(g.run.state.resources[0])); }]) {
    const g = parentDiagnosticsFixture(); mutate(g);
    assert.throws(() => g.persist(payload), /OWNED_A86_DIAGNOSTIC_ROOT_CHANGED/);
    assert.equal(g.files.size, 0); assert(!g.events.includes("save"));
  }
  const existing = parentDiagnosticsFixture(); existing.files.set(existing.file, Buffer.from("private prior evidence"));
  assert.throws(() => existing.persist(payload), error => error.code === "EEXIST");
  assert.equal(existing.files.get(existing.file).toString(), "private prior evidence");
  assert.equal(existing.run.state.ownedParentDiagnostics.status, "INTENT"); assert(!existing.events.includes("save"));
  const bounded = parentDiagnosticsFixture(); bounded.persist("x".repeat(8 * 1024 * 1024 - 2));
  assert.equal(bounded.files.get(bounded.file).length, 8 * 1024 * 1024);
  const oversized = parentDiagnosticsFixture();
  assert.throws(() => oversized.persist("x".repeat(8 * 1024 * 1024 - 1)), /OWNED_A86_DIAGNOSTIC_TOO_LARGE/);
  assert.equal(oversized.files.size, 0); assert(!oversized.events.includes("diagnostics-write"));
  const failed = parentDiagnosticsFixture(), writeFailure = new Error("PRIVATE_PARENT_WRITE_FAILURE"); failed.control.writeError = writeFailure;
  assert.throws(() => failed.persist(payload), error => error === writeFailure);
  assert.equal(failed.files.size, 0); assert.equal(failed.run.state.ownedParentDiagnostics.status, "INTENT"); assert(!failed.events.includes("save"));
});

test("owned integration parent outer retains a pre-child suite failure and persists diagnostics before runtime close", async () => {
  const production = productionFunction(runnerSource, "runOwnedA86"), marker = "  let binding, capability, lease, run, artifacts, targets, suiteResult, result, outcomeError = null;";
  assert.equal(production.indexOf(marker), production.lastIndexOf(marker));
  const start = production.indexOf(marker); assert(start > 0);
  // Execute the continuous production lifecycle body. Only its preceding
  // imports, source inventory and timing construction use in-memory providers.
  const body = production.slice(start, -1);
  for (const { diagnosticsWriteFails, revoked } of [{ diagnosticsWriteFails: false, revoked: false },
    { diagnosticsWriteFails: false, revoked: true }, { diagnosticsWriteFails: true, revoked: false }]) {
    const f = parentDiagnosticsFixture(), primary = Object.assign(new Error("PRIVATE_PRE_CHILD_PRIMARY"), { code: "OWNED_PRE_CHILD_FIRST" });
    const later = Object.assign(new Error("PRIVATE_PRE_CHILD_LATER"), { code: "OWNED_PRE_CHILD_LATER" }), cleanup = new Error("PRIVATE_PRE_CHILD_CLEANUP"), logs = [];
    if (diagnosticsWriteFails) f.control.writeError = new Error("PRIVATE_PRE_CHILD_WRITE");
    Object.assign(f.run, {
      directory(relative) { assert.equal(relative, "artifacts"); return { relative, status: "CREATED" }; },
      firstError(code) { f.events.push(["first-error", code]); this.state.business = "FAIL"; },
      cleanupFiles() { f.events.push("files-cleanup"); this.state.cleanup = "PASS"; },
      seal() { f.events.push("artifacts-seal"); },
      report() { f.events.push("report"); return { ok: false }; }
    });
    Object.assign(f.context, { Error, began: 0, performance: { now: () => 1 }, runId: "memory-run", scope: "A227-03",
      sourceBinding: () => [{ path: "memory-source", sha256: "a".repeat(64) }],
      timing: { startStage: stage => f.events.push(["stage", stage]), endStage() {}, markFirstMeaningfulResult() {}, snapshot: () => ({}), recordOutcome() {}, finish: () => ({ status: "FAIL" }) },
      RunResources: { create: () => f.run }, acquireLayerLease: () => ({ release: () => f.events.push("lease-release") }),
      runtime: { prepareOwnedRuntimeInputs: () => ({}), startOwnedRuntime: async () => {}, closeOwnedRuntime: async observed => {
        assert.equal(observed, f.run); f.events.push("runtime-close"); return { stopped: true };
      } },
      authContext: { initializeOwnedAuthParent: async () => ({ paths: { privateDir: "/memory/run/private" } }),
        createOwnedAuthChildBinding() { assert.fail("pre-child suite failure must not create a child binding"); } },
      executeSuite: async owned => {
        f.events.push("suite-enter");
        if (revoked) owned.control.revoke(primary);
        owned.captureFailure(revoked ? later : primary); owned.captureCleanupFailure("preparation-cleanup", cleanup); throw revoked ? later : primary;
      },
      retainOwnedA86Screenshots() { assert.fail("failed suite must not retain successful screenshots"); },
      setTimeout: () => ({ unref() {} }), clearTimeout() {}, process: { on() {}, off() {}, exitCode: null }, console: { log: value => logs.push(JSON.parse(value)) }
    });
    runInContext(["assertOwnedSuiteClosure", "createOwnedA86Control"].map(name => productionFunction(runnerSource, name)).join("\n"), f.context);
    runInContext(`async function executeOuter() {\n${body}\n}`, f.context);
    await f.context.executeOuter();
    assert.equal(f.run.state.ownedSuiteOutput.status, "INTENT", "the failure occurred before any child output was produced");
    assert(f.events.indexOf("suite-enter") < f.events.indexOf("diagnostics-write"));
    assert(f.events.indexOf("diagnostics-write") < f.events.indexOf("runtime-close"));
    assert(f.events.indexOf("runtime-close") < f.events.indexOf("report"));
    assert(!f.events.includes("files-cleanup")); assert(!f.events.includes("artifacts-seal")); assert(!f.events.includes("lease-release"));
    assert.equal(f.run.state.cleanup, "CLEANUP_PENDING"); assert.equal(f.run.state.lease.status, "ACTIVE");
    assert.equal(f.run.state.evidenceRetention.status, "REVIEW_REQUIRED"); assert.equal(f.context.process.exitCode, 2);
    if (diagnosticsWriteFails) {
      assert.equal(f.files.size, 0); assert.equal(f.run.state.ownedParentDiagnostics.status, "INTENT");
      assert(f.run.state.recoveryErrors.some(row => row.operation === "private-diagnostics"));
    } else {
      const saved = JSON.parse(f.files.get(f.file));
      assert.deepEqual(saved.firstFailure, { name: primary.name, message: primary.message, stack: primary.stack });
      assert.deepEqual(saved.cleanupFailures, [{ operation: "preparation-cleanup", error: { name: cleanup.name, message: cleanup.message, stack: cleanup.stack } }]);
      assert.equal(f.run.state.ownedParentDiagnostics.status, "CREATED");
    }
    assert.equal(logs.length, 1); assert.deepEqual(logs[0].firstError, { code: "OWNED_PRE_CHILD_FIRST" });
    assert(!JSON.stringify(logs).includes("PRIVATE_"));
  }
});

test("owned integration parent child completion retains raw events and closure failures without secret payloads", () => {
  const start = runnerSource.indexOf('      let stdout = "";');
  const end = runnerSource.indexOf("      const scheduleSecretDescriptorFailure =", start);
  const closeTimerStart = runnerSource.indexOf("      const scheduleChildCloseFailure =", end);
  const closeTimerEnd = runnerSource.indexOf("      const scheduleDockerWatchdogAckFailure =", closeTimerStart);
  const eventsStart = runnerSource.indexOf('      child.stdout.on("data",', end);
  const eventsEnd = runnerSource.indexOf("      Promise.resolve(onChild(handle)).then(() => {", eventsStart);
  assert(start >= 0 && end > start && closeTimerStart > end && closeTimerEnd > closeTimerStart && eventsStart > closeTimerEnd && eventsEnd > eventsStart);
  const production = `${runnerSource.slice(start, end)}\n${runnerSource.slice(closeTimerStart, closeTimerEnd)}\n${runnerSource.slice(eventsStart, eventsEnd)}`;
  const fixture = ({ writeFails = false } = {}) => {
    const child = new EventEmitter(), saved = [], results = [], calls = [], timers = [];
    child.stdout = new EventEmitter(); child.stderr = new EventEmitter(); child.stdin = new EventEmitter(); child.stdio = [];
    child.stdout.destroy = () => calls.push("stdout-destroy"); child.stderr.destroy = () => calls.push("stderr-destroy");
    for (const fd of [3, 7]) { child.stdio[fd] = new EventEmitter(); child.stdio[fd].destroy = () => calls.push(["destroy", fd]); }
    const report = { ok: true, error: "", values: new Set(["PRIVATE_COMPLETION_SECRET"]) };
    const handle = { outputDescriptorsClosed: false, closeParentWatchdogControl: () => calls.push("fd6-close"),
      closeDockerWatchdogOwnerControl: () => calls.push("fd9-close") };
    const context = createContext({ Error, Buffer, child, handle, processOwnershipComplete: true, setupError: "",
      RegressionSecretFrameCollector: class {
        push() {} fail(message) { report.ok = false; report.error = message; } finish() { return report; }
      },
      ownedContext: { recordChildOutput(value) { if (writeFails) throw new Error("memory private output unavailable"); saved.push(copy(value)); },
        control: { revoke() { assert.fail("completion events must not open a new start-gate failure"); } } },
      resolve: value => results.push(copy(value)), clearTimeout() {}, childDescriptorCloseGraceMs: 10,
      setTimeout(callback) { timers.push(callback); return {}; },
      scheduleSecretDescriptorFailure: () => calls.push("secret-deadline"),
      scheduleDockerWatchdogAckFailure: () => calls.push("ack-deadline")
    });
    runInContext(production, context);
    return { child, saved, results, calls, timers, handle, context,
      closeStreams() { child.stdio[3].emit("close"); child.stdio[7].emit("close"); } };
  };
  const expectedKeys = ["finishStatus", "exitObserved", "exitStatus", "exitSignal", "closeObserved", "closeStatus", "closeSignal",
    "childCloseForced", "secretStreamClosed", "secretReportOk", "secretReportComplete", "secretReportError",
    "dockerWatchdogAckClosed", "dockerWatchdogAckComplete", "dockerWatchdogAckError", "forcedCloseMessage"].sort();
  for (const ackFails of [false, true]) {
    const f = fixture(); f.child.stdout.emit("data", Buffer.from("memory child stdout"));
    f.child.stderr.emit("data", Buffer.from("memory child stderr"));
    f.child.stdio[7].emit("data", Buffer.from("PRIVATE_COMPLETION_ACK_PAYLOAD"));
    if (ackFails) f.child.stdio[7].emit("error", new Error("memory acknowledgement failure"));
    f.child.emit("exit", 0, null); f.closeStreams(); f.child.emit("close", 0, null);
    assert.equal(f.saved.length, 1); assert.equal(f.results.length, 1);
    const completion = f.saved[0].completion;
    assert.deepEqual(Object.keys(completion).sort(), expectedKeys);
    assert.equal(completion.finishStatus, 0); assert.equal(f.results[0].status, ackFails ? 1 : 0);
    assert.equal(completion.exitObserved, true); assert.equal(completion.exitStatus, 0); assert.equal(completion.exitSignal, null);
    assert.equal(completion.closeObserved, true); assert.equal(completion.closeStatus, 0); assert.equal(completion.closeSignal, null);
    assert.equal(completion.childCloseForced, false); assert.equal(completion.secretStreamClosed, true);
    assert.equal(completion.secretReportOk, true); assert.equal(completion.secretReportComplete, true); assert.equal(completion.secretReportError, "");
    assert.equal(completion.dockerWatchdogAckClosed, true); assert.equal(completion.dockerWatchdogAckComplete, !ackFails);
    assert.equal(completion.dockerWatchdogAckError, ackFails ? "regression Docker watchdog acknowledgement failed: memory acknowledgement failure" : "");
    assert.equal(completion.forcedCloseMessage, ""); assert(!JSON.stringify(f.saved).includes("PRIVATE_COMPLETION_"));
    assert.deepEqual(f.results[0].sensitiveValues, ["PRIVATE_COMPLETION_SECRET"]);
    assert.equal(f.results[0].dockerWatchdogAckPayload, "PRIVATE_COMPLETION_ACK_PAYLOAD");
    f.child.emit("close", 0, null); assert.equal(f.saved.length, 1, "finish remains one-shot");
  }
  const signaled = fixture(); signaled.child.emit("exit", null, "SIGTERM"); signaled.closeStreams(); signaled.child.emit("close", null, "SIGTERM");
  const signalCompletion = signaled.saved[0].completion;
  assert.equal(signalCompletion.finishStatus, null); assert.equal(signaled.results[0].status, 1);
  assert.equal(signalCompletion.exitObserved, true); assert.equal(signalCompletion.exitStatus, null); assert.equal(signalCompletion.exitSignal, "SIGTERM");
  assert.equal(signalCompletion.closeObserved, true); assert.equal(signalCompletion.closeStatus, null); assert.equal(signalCompletion.closeSignal, "SIGTERM");
  const forced = fixture(); forced.closeStreams();
  assert.equal(forced.timers.length, 1); forced.timers[0]();
  const forcedCompletion = forced.saved[0].completion;
  assert.equal(forcedCompletion.finishStatus, 1); assert.equal(forcedCompletion.childCloseForced, true);
  assert.equal(forcedCompletion.exitObserved, false); assert.equal(forcedCompletion.exitStatus, null); assert.equal(forcedCompletion.exitSignal, null);
  assert.equal(forcedCompletion.closeObserved, false); assert.equal(forcedCompletion.closeStatus, null); assert.equal(forcedCompletion.closeSignal, null);
  assert.equal(forcedCompletion.forcedCloseMessage, "regression child output descriptors did not close after child exit");
  assert.equal(forced.handle.outputDescriptorsClosed, false);
  const missingSecretEof = fixture(); runInContext("finish(1)", missingSecretEof.context);
  assert.equal(missingSecretEof.saved[0].completion.secretStreamClosed, false);
  assert.equal(missingSecretEof.saved[0].completion.secretReportOk, false);
  assert.equal(missingSecretEof.saved[0].completion.secretReportComplete, false);
  assert.equal(missingSecretEof.saved[0].completion.secretReportError, "regression child secret report descriptor did not reach EOF");
  const failed = fixture({ writeFails: true }); failed.child.emit("exit", 0, null); failed.closeStreams(); failed.child.emit("close", 0, null);
  assert.equal(failed.saved.length, 0); assert.equal(failed.results[0].status, 1);
  assert.equal(failed.context.processOwnershipComplete, false); assert.equal(failed.handle.outputDescriptorsClosed, false);
  assert.equal(failed.context.setupError, "OWNED_A86_PRIVATE_OUTPUT_FAILED");
});

test("owned integration parent watchdog owner EOF avoids owned signals while retaining legacy TERM and ACK failure", () => {
  const stateStart = runnerSource.indexOf('      let stdout = "";');
  const stateEnd = runnerSource.indexOf("      const scheduleSecretDescriptorFailure =", stateStart);
  const deadlineStart = runnerSource.indexOf("      const scheduleDockerWatchdogAckFailure =", stateEnd);
  const deadlineEnd = runnerSource.indexOf("      const handle = {", deadlineStart);
  const methodStart = runnerSource.indexOf("        closeDockerWatchdogOwnerControl() {", deadlineEnd);
  const methodEnd = runnerSource.indexOf("        forceClose(message) {", methodStart);
  assert(stateStart >= 0 && stateEnd > stateStart && deadlineStart > stateEnd && deadlineEnd > deadlineStart
    && methodStart > deadlineEnd && methodEnd > methodStart);
  const production = `${runnerSource.slice(stateStart, stateEnd)}\n${runnerSource.slice(deadlineStart, deadlineEnd)}
    Object.assign(handle, {${runnerSource.slice(methodStart, methodEnd)}});`;
  const fixture = ({ owned = true, killError = null, initialError = "" } = {}) => {
    const calls = [], timers = [], results = [], saved = [], reference = { name: "memory-signed-ledger" };
    const child = { pid: 502, stdio: [] }, handle = { dockerWatchdogOwnerControlClosed: false, outputDescriptorsClosed: false };
    child.stdio[9] = { end: () => calls.push("fd9-end"), destroy: () => calls.push("fd9-destroy") };
    child.stdio[7] = { destroy: () => calls.push("fd7-destroy") };
    const context = createContext({ Error, child, handle, initialError, credentialDir: "/memory/private", childDetachedSpawnLedger: { reference },
      ownedContext: owned ? { recordChildOutput: value => saved.push(copy(value)) } : null,
      processOwnershipComplete: true, setupError: "", resolve: value => results.push(copy(value)),
      RegressionSecretFrameCollector: class {
        fail() { assert.fail("the fixture supplies the completed secret stream"); }
        finish() { return { ok: true, error: "", values: new Set() }; }
      },
      refreshChildProcessLedger() { calls.push("refresh-ledger"); },
      signalPersistedChildProcessMembers() { calls.push("signal-members"); },
      dockerWatchdogPid(observed) { assert.equal(observed, handle); calls.push("watchdog-pid"); return 503; },
      process: { kill(pid, signal) { calls.push(["kill", pid, signal]); if (killError) throw killError; } },
      readRegressionDetachedSpawnLedger(options) {
        assert.deepEqual(copy(options), { secretDir: "/memory/private", reference, expectedParentPid: 502, requireClosed: false });
        calls.push("read-signed-ledger"); return { dockerIntents: [{ state: "COMPLETED" }, { state: "PENDING" }] };
      },
      regressionDockerCleanupDeadlineMs(count) { assert.equal(count, 2); calls.push("all-intents-deadline"); return 1234; },
      setTimeout(callback, delay) { const timer = { callback, delay }; timers.push(timer); return timer; }, clearTimeout() {}
    });
    runInContext(`${production}\nsecretStreamClosed = true; childCloseObserved = true; childCloseStatus = 0; dockerWatchdogAckError = initialError;`, context);
    return { calls, timers, results, saved, handle, context,
      ackError: () => runInContext("dockerWatchdogAckError", context), arm: () => runInContext("scheduleDockerWatchdogAckFailure()", context) };
  };
  const owned = fixture(); owned.handle.closeDockerWatchdogOwnerControl(); owned.handle.closeDockerWatchdogOwnerControl();
  assert.deepEqual(owned.calls, ["fd9-end", "fd9-destroy"]);
  assert.equal(owned.handle.dockerWatchdogOwnerControlClosed, true); assert.equal(owned.ackError(), "");
  owned.arm(); owned.arm();
  assert.deepEqual(owned.calls, ["fd9-end", "fd9-destroy", "read-signed-ledger", "all-intents-deadline"]);
  assert.equal(owned.timers.length, 1); assert.equal(owned.timers[0].delay, 1234); assert.equal(owned.results.length, 0);
  owned.timers[0].callback();
  const timeoutError = "regression Docker watchdog acknowledgement did not close within its cleanup deadline";
  assert.equal(owned.ackError(), timeoutError); assert.equal(owned.results[0].status, 1);
  assert.equal(owned.results[0].dockerWatchdogAckComplete, false); assert.equal(owned.results[0].dockerWatchdogAckError, timeoutError);
  assert.equal(owned.saved[0].completion.finishStatus, 0); assert.equal(owned.saved[0].completion.dockerWatchdogAckError, timeoutError);
  assert.equal(owned.calls.filter(call => call === "fd7-destroy").length, 1);
  owned.handle.closeDockerWatchdogOwnerControl(); owned.arm(); assert.equal(owned.ackError(), timeoutError); assert.equal(owned.timers.length, 1);
  assert(!owned.calls.some(call => Array.isArray(call) || ["watchdog-pid", "refresh-ledger", "signal-members"].includes(call)));
  const prior = fixture({ initialError: "memory existing ACK error" }); prior.handle.closeDockerWatchdogOwnerControl();
  assert.equal(prior.ackError(), "memory existing ACK error");
  runInContext("dockerWatchdogAckClosed = true; finish(0);", prior.context);
  assert.equal(prior.results[0].status, 1); assert.equal(prior.saved[0].completion.dockerWatchdogAckError, "memory existing ACK error");
  for (const killError of [null, Object.assign(new Error("memory vanished PID"), { code: "ESRCH" }), new Error("memory TERM denied"), "memory non-Error denial"]) {
    const legacy = fixture({ owned: false, killError });
    legacy.handle.closeDockerWatchdogOwnerControl(); legacy.handle.closeDockerWatchdogOwnerControl();
    assert.deepEqual(legacy.calls, ["fd9-end", "fd9-destroy", "watchdog-pid", ["kill", 503, "SIGTERM"]]);
    assert.equal(legacy.ackError(), killError && killError.code !== "ESRCH"
      ? `regression Docker watchdog owner close failed: ${killError instanceof Error ? killError.message : killError}` : "");
  }
});

function privateA86Result() {
  const secret = "PRIVATE_A86_SNAPSHOT_SENTINEL";
  const cleanup = { attempted: true, passed: true, residue: { headers: "0", lines: 0, transactions: 0, balances: 0, warehouse: 0, logs: 0, locks: 0,
    users: 0, roles: 0, grants: 0, sessionScopes: 0, privateExtra: secret },
    targets: { snapshots: { warehouses: [{ secret }], headers: [{ secret }], lines: [], transactions: [], balances: [], logs: [], locks: [],
      users: [{ password: secret }], roleLinks: [], grants: [], sessionScopes: [] }, rawSql: secret } };
  return { generatedAt: "2026-10-26T00:00:00Z", preconditions: { healthStatus: "UP", testInventoryAdjustmentApi: true, tenantCode: "BLD-TEST", schemaName: "public", secret },
    fixture: { password: secret }, stock: { before: { rows: 0, onHand: "0", available: 0, reserved: 0, secret },
      afterAudit: { rows: "1", onHand: 7, available: 7, reserved: 0, secret }, afterReverse: null },
    statuses: { afterAudit: "AUDITED", afterReverse: "DRAFT", privateExtra: secret },
    ownedCandidates: { afterAudit: [{ secret }], afterReverse: [{ secret }] },
    screenshots: ["verification/runs/A227-03/memory/artifacts/playwright/a86.png"], cleanup: copy(cleanup), identityCleanup: copy(cleanup),
    failure: { message: secret, stack: secret }, cleanupFailure: { message: secret }, secret };
}
function a86OutputFixture({ owned = true, primary = false, cleanup = false, failWrite = 0 } = {}) {
  const writes = [], logs = [], result = privateA86Result(), primaryError = primary ? new Error("PRIVATE_PRIMARY_SENTINEL") : null;
  const cleanupError = cleanup ? new Error("PRIVATE_CLEANUP_SENTINEL") : null;
  const context = createContext({ Buffer, createHash, path, qty: 7, unitPrice: 1, result,
    executionTargets: { owned, privateDir: "/memory/private" }, resultPath: "/memory/artifacts/a86-other-stock-in-regression.json",
    primaryError, cleanupError, console: { log: value => logs.push(value) },
    async writeFile(file, bytes, options) { writes.push({ file, bytes, options: options ? copy(options) : null }); if (writes.length === failWrite) throw new Error("PRIVATE_IO_SENTINEL"); } });
  runInContext(["publicA86Number", "publicA86Stock", "publicA86Cleanup", "publicA86Result"].map(name => productionFunction(a86Source, name)).join("\n"), context);
  const start = a86Source.lastIndexOf("if (executionTargets.owned) {");
  assert(start > a86Source.indexOf("const result = {"));
  return { result, writes, logs, primaryError, cleanupError,
    public: () => copy(runInContext("publicA86Result(result)", context)),
    publish: () => runInContext(`(async () => {\n${a86Source.slice(start)}\n})()`, context) };
}

test("owned integration A86 public result whitelists counts statuses and snapshot hashes", () => {
  const f = a86OutputFixture(), result = f.public();
  assert.deepEqual(Object.keys(result).sort(), ["cleanup", "cleanupFailure", "failure", "fixture", "generatedAt", "identityCleanup", "mode", "ownedCandidateCounts", "preconditions", "screenshots", "statuses", "stock"]);
  assert.equal(result.mode, "OWNED_A86"); assert.deepEqual(result.fixture, { qty: 7, unitPrice: 1 });
  assert.equal(result.preconditions.healthStatus, "UP");
  assert.deepEqual(result.ownedCandidateCounts, { afterAudit: 1, afterReverse: 1 });
  assert.deepEqual(result.stock.afterAudit, { rows: 1, onHand: 7, available: 7, reserved: 0 });
  assert.equal(result.stock.afterReverse, null);
  assert.equal(result.cleanup.snapshotsSha256, createHash("sha256").update(JSON.stringify(f.result.cleanup.targets.snapshots)).digest("hex"));
  assert.deepEqual(result.failure, { code: "A86_BUSINESS_FAILED" }); assert.deepEqual(result.cleanupFailure, { code: "A86_CLEANUP_FAILED" });
  assert(!JSON.stringify(result).includes("PRIVATE_"));
  f.result.identityCleanup.passed = false; f.result.statuses.afterReverse = "PRIVATE_STATUS_SENTINEL";
  f.result.preconditions.healthStatus = "PRIVATE_HEALTH_SENTINEL";
  f.result.stock.afterAudit.onHand = "PRIVATE_SQL_SENTINEL";
  const failed = f.public(); assert.deepEqual(failed.screenshots, []); assert.equal(failed.statuses.afterReverse, null); assert.equal(failed.stock.afterAudit.onHand, null);
  assert.equal(failed.preconditions.healthStatus, null);
});

test("owned integration A86 stores full raw evidence privately before publishing sanitized output", async () => {
  const f = a86OutputFixture(); await f.publish();
  assert.equal(f.writes.length, 2); assert.equal(f.writes[0].file, "/memory/private/a86-cleanup.raw.json");
  assert.equal(f.writes[1].file, "/memory/artifacts/a86-other-stock-in-regression.json");
  for (const write of f.writes) assert.deepEqual(write.options, { flag: "wx", mode: 0o600 });
  assert(f.writes[0].bytes.includes("PRIVATE_A86_SNAPSHOT_SENTINEL"));
  assert(!f.writes[1].bytes.includes("PRIVATE_")); assert.deepEqual(f.logs, [f.writes[1].bytes]);
});

test("owned integration A86 output failure preserves business then cleanup priority without raw stderr", async () => {
  for (const options of [{ primary: true, cleanup: true, failWrite: 1 }, { cleanup: true, failWrite: 2 }, { failWrite: 1 }, { failWrite: 2 }]) {
    const f = a86OutputFixture(options), expected = options.primary ? "A86_BUSINESS_FAILED" : options.cleanup ? "A86_CLEANUP_FAILED" : "A86_OUTPUT_FAILED";
    await assert.rejects(f.publish(), error => error.message === expected && !Object.hasOwn(error, "cause") && !error.stack.includes("PRIVATE_"));
    assert.equal(f.logs.length, 0);
  }
  const legacy = a86OutputFixture({ owned: false, primary: true, cleanup: true });
  await assert.rejects(legacy.publish(), error => error === legacy.primaryError);
  assert.equal(legacy.writes.length, 1); assert.equal(legacy.writes[0].options, null);
  assert.equal(legacy.logs[0], legacy.writes[0].bytes);
});

function productionResourceMethod(name) {
  const matches = [...resourcesSource.matchAll(new RegExp(`^  ${name}\\([\\s\\S]*?^  \\}`, "gm"))];
  assert.equal(matches.length, 1, `resource method ${name} must remain unique`);
  return matches[0][0].replaceAll("import.meta.dirname", "memoryHelperDirectory");
}
function evidenceFixture() {
  const files = new Map(), calls = [], control = { scope: "A227-03", closed: true, onRead: null };
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aXioAAAAASUVORK5CYII=", "base64");
  let nextInode = 1;
  const metadata = file => {
    const entry = files.get(file); assert(entry, `unregistered memory file ${file}`);
    return { device: 7, inode: entry.inode, uid: 501, kind: "file", nlink: 1, size: entry.bytes.length, mtimeMs: 1, ctimeMs: 1,
      sha256: createHash("sha256").update(entry.bytes).digest("hex") };
  };
  const object = { root: "/memory/run", state: { tier: "owned-a86", business: "PASS", resources: [], cleanupErrors: [], recoveryErrors: [] },
    assertRoot() { calls.push("root-proof"); }, processesClosed: () => control.closed,
    intent(kind, relative, purpose) { const value = { kind, relative, purpose, status: "INTENT" }; this.state.resources.push(value); return value; },
    path: resource => `/memory/run/${resource.relative}`, save: () => calls.push("save"), openFiles: () => [] };
  const context = createContext({ Buffer, path, memoryHelperDirectory: "/memory/scripts/helpers", object,
    runBinding: () => ({ scope: control.scope }), metadata,
    writeFileSync(file, bytes, options) { assert.equal(options.flag, "wx"); assert.equal(options.mode, 0o600); assert(!files.has(file));
      files.set(file, { bytes: Buffer.from(bytes), inode: nextInode++ }); calls.push(["write", file]); },
    readFileSync(file) { const bytes = Buffer.from(files.get(file).bytes); control.onRead?.(file); return bytes; },
    readdirSync: () => ["resources.json", ...[...files.keys()].map(file => path.basename(file))],
    constants: { O_RDONLY: 0, O_DIRECTORY: 1, O_NOFOLLOW: 2, O_WRONLY: 4, O_APPEND: 8 },
    openSync: file => file === object.root ? 3 : 4, closeSync: fd => calls.push(["close", fd]),
    execFileSync(command, args, options) { calls.push(["cleanup-helper", command, copy(args), options.input]); assert.equal(options.input, "[]"); },
    pathIsAbsent: file => !files.has(file) });
  runInContext(productionFunction(resourcesSource, "requireThat"), context);
  const sameIdentity = resourcesSource.match(/^const sameIdentity = .*$/m); assert(sameIdentity); runInContext(sameIdentity[0], context);
  runInContext(`Object.assign(object, {${["retainA86Screenshot", "assertRetainedA86Evidence", "cleanupFiles"].map(productionResourceMethod).join(",\n")}})`, context);
  return { run: object, control, files, calls, png };
}

test("owned integration retained A86 screenshots require closed success and fixed bounded PNG identities", () => {
  const f = evidenceFixture();
  for (const name of ["a86-audited-form.png", "a86-audited-list.png"]) f.run.retainA86Screenshot(name, f.png);
  assert.equal(f.run.assertRetainedA86Evidence().length, 2);
  assert(f.run.state.resources.every(row => row.status === "RETAINED" && row.kind === "retained-file"));
  for (const mutate of [g => { g.control.scope = "A226"; }, g => { g.run.state.tier = "other"; },
    g => { g.run.state.business = "FAIL"; }, g => { g.control.closed = false; }]) {
    const g = evidenceFixture(); mutate(g);
    assert.throws(() => g.run.retainA86Screenshot("a86-audited-form.png", g.png), error => error.code === "A86_EVIDENCE_NOT_CLOSED");
    assert.equal(g.files.size, 0); assert.equal(g.run.state.resources.length, 0);
  }
  for (const [name, bytes] of [["../a86-audited-form.png", f.png], ["foreign.png", f.png], ["a86-audited-form.png", "not bytes"],
    ["a86-audited-form.png", Buffer.alloc(7)], ["a86-audited-form.png", Buffer.alloc(8 * 1024 * 1024 + 1)], ["a86-audited-form.png", Buffer.alloc(8)]]) {
    const g = evidenceFixture(); assert.throws(() => g.run.retainA86Screenshot(name, bytes)); assert.equal(g.files.size, 0);
  }
});

test("owned integration resource cleanup preserves only verified retained screenshots and refuses drift", () => {
  const f = evidenceFixture(); f.run.retainA86Screenshot("a86-audited-form.png", f.png);
  assert.equal(f.run.cleanupFiles(), "PASS"); assert(f.files.has("/memory/run/a86-audited-form.png"));
  assert.deepEqual(f.calls.filter(row => Array.isArray(row) && row[0] === "cleanup-helper").map(row => row[3]), ["[]"]);
  for (const mutate of [g => { g.files.get("/memory/run/a86-audited-form.png").inode++; },
    g => { g.files.get("/memory/run/a86-audited-form.png").bytes[8] ^= 1; },
    g => { g.control.onRead = file => { g.files.get(file).inode++; }; },
    g => { g.run.state.resources[0].purpose = "unapproved"; },
    g => { g.files.set("/memory/run/unknown.png", { bytes: g.png, inode: 999 }); }]) {
    const g = evidenceFixture(); g.run.retainA86Screenshot("a86-audited-form.png", g.png); mutate(g);
    assert.equal(g.run.cleanupFiles(), "CLEANUP_PENDING");
    assert.equal(g.calls.filter(row => Array.isArray(row) && row[0] === "cleanup-helper").length, 0);
    assert(g.files.has("/memory/run/a86-audited-form.png"));
  }
});

test("owned integration parent retains the actual distinct A86 form and list filenames after verified closure", () => {
  const rootDir = "/memory/repo", artifacts = `${rootDir}/verification/runs/A227-03/memory/artifacts`, directory = `${artifacts}/playwright`;
  const png = evidenceFixture().png, files = new Map(), fds = new Map(), retained = [];
  const screenshots = ["a86-other-stock-in-form-audited-20261026000100123-MEMORY-ABCDEF12.png", "a86-other-stock-in-list-20261026000100123-MEMORY-ABCDEF12.png"];
  const report = { mode: "OWNED_A86", cleanup: { passed: true }, identityCleanup: { passed: true }, failure: null, cleanupFailure: null,
    screenshots: screenshots.map(name => path.relative(rootDir, `${directory}/${name}`)) };
  files.set(`${artifacts}/a86-other-stock-in-regression.json`, Buffer.from(JSON.stringify(report)));
  for (const name of screenshots) files.set(`${directory}/${name}`, png);
  const metadata = file => ({ dev: 7, ino: file === artifacts ? 10 : file === directory ? 11 : [...files.keys()].indexOf(file) + 20,
    uid: 501, nlink: 1, mode: file === artifacts || file === directory ? 0o40700 : 0o100600, mtimeMs: 1, ctimeMs: 1,
    size: files.get(file)?.length ?? 0, isFile: () => files.has(file), isDirectory: () => file === artifacts || file === directory, isSymbolicLink: () => false });
  const run = { state: { resources: [{ kind: "tree", relative: "artifacts", identity: { device: 7, inode: 10, uid: 501 } }] },
    processesClosed: () => true, assertRoot() {}, retainA86Screenshot(name, bytes) { retained.push({ name, bytes }); } };
  const context = createContext({ Buffer, path, createHash, rootDir, process: { getuid: () => 501 }, constants: { O_RDONLY: 0, O_NOFOLLOW: 1, O_NONBLOCK: 2 },
    lstatSync: metadata, openSync(file) { assert(files.has(file)); const fd = fds.size + 10; fds.set(fd, file); return fd; },
    fstatSync: fd => metadata(fds.get(fd)), readFileSync: fd => Buffer.from(files.get(fds.get(fd))), closeSync: fd => fds.delete(fd) });
  runInContext(["readOwnedA86Evidence", "retainOwnedA86Screenshots"].map(name => productionFunction(runnerSource, name)).join("\n"), context);
  const result = context.retainOwnedA86Screenshots(run, { paths: { artifactsDir: artifacts } }, { ok: true, suiteIdentityClosed: true });
  assert.deepEqual(retained.map(value => value.name), ["a86-audited-form.png", "a86-audited-list.png"]);
  assert(retained.every(value => value.bytes.equals(png))); assert.equal(result.length, 2); assert.equal(fds.size, 0);
  retained.length = 0;
  assert.throws(() => context.retainOwnedA86Screenshots(run, { paths: { artifactsDir: artifacts } }, { ok: true, suiteIdentityClosed: false }));
  assert.equal(retained.length, 0);
});
