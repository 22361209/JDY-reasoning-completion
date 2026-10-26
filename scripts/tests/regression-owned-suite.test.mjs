import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { constants, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { createContext, runInContext } from "node:vm";
import { adoptRegressionProcessLedgerRecords, classifyRegressionProcessGroupLedger, mergeRegressionProcessGroupLedger,
  signalRegressionProcessGroupLedger } from "../helpers/regression-process-tree.mjs";
import { createTestStageTiming } from "../helpers/test-stage-timing.mjs";
import { parseFullPreparationArguments } from "../helpers/regression-full-preparation.mjs";

const runnerSource = readFileSync(new URL("../run-regression-tier.mjs", import.meta.url), "utf8");
const a86Source = readFileSync(new URL("../a86-other-stock-in-regression.mjs", import.meta.url), "utf8");
const resourcesSource = readFileSync(new URL("../helpers/layered-regression-resources.mjs", import.meta.url), "utf8");
const copy = value => JSON.parse(JSON.stringify(value));
function productionFunction(source, name) {
  const matches = [...source.matchAll(new RegExp(`^(?:export )?(?:async )?function ${name}\\([\\s\\S]*?^\\}`, "gm"))];
  assert.equal(matches.length, 1, `production function ${name} must remain unique`);
  return matches[0][0].replace(/^export /, "");
}

test("owned integration synchronous profiling preserves returns and original failures without asynchronous work", () => {
  let now = 0;
  const context = createContext({ performance: { now: () => now } });
  runInContext(productionFunction(runnerSource, "observeOwnedA86Sync"), context);
  const counter = { callCount: 0, failedCount: 0, durationMs: 0 }, value = { unchanged: true };
  assert.equal(context.observeOwnedA86Sync(counter, () => { now = 7; return value; }), value);
  const failure = new Error("original failure");
  assert.throws(() => context.observeOwnedA86Sync(counter, () => { now = 12; throw failure; }), error => error === failure);
  assert.deepEqual(counter, { callCount: 2, failedCount: 1, durationMs: 12 });
  assert.equal(context.observeOwnedA86Sync(null, () => value), value);
  assert.deepEqual(counter, { callCount: 2, failedCount: 1, durationMs: 12 });
});

test("owned prestart parser admits only the two exact A86 execution boundaries", () => {
  const base = ["area:inventory", "--only", "scripts/a86-other-stock-in-regression.mjs", "--owned-a86"];
  assert.equal(parseFullPreparationArguments(base).ownedA86Boundary, null);
  for (const args of [[], ["smoke"], ["full"], ["full", "--prepare-only"], ["smoke", "--list"],
    ["full", "--help"], ["smoke", "--owned-smoke", "--continue-on-failure"], [...base, "--prepare-only"], [...base, "--list"]]) {
    const parsed = parseFullPreparationArguments(args);
    assert.equal(parsed.ownedA86Boundary, null); assert.equal(parsed.tier, args[0] ?? "smoke");
    assert.equal(parsed.prepareOnly, args.includes("--prepare-only"));
    assert.equal(parsed.readOnlyListing, args.includes("--list") || args.includes("--help"));
    assert.equal(parsed.ownedA86, args.includes("--owned-a86"));
    assert.equal(parsed.ownedSmoke, args.includes("--owned-smoke"));
  }
  for (const args of [["full", ...base.slice(1)], ["smoke", ...base.slice(1)], ["area:sales", ...base.slice(1)],
    ["area:inventory:continue", ...base.slice(1)], [...base, "--continue"], [...base, "--continue-on-failure"],
    [...base, "--owned-smoke"], [...base, "--target", "not-read.json"], [...base, "--only", "scripts/a58-user-management-regression.mjs"],
    ["area:inventory", "--owned-a86"], ["area:inventory", "--owned-a86", "--only", "scripts/a58-user-management-regression.mjs"]])
    assert.throws(() => parseFullPreparationArguments(args), /OWNED_A86_ONLY/);
  assert.throws(() => parseFullPreparationArguments([...base, "--owned-a86"]), /PREPARATION_DUPLICATE_FLAG/);
  for (const boundary of ["before-start-cancel", "reject-child-binding"]) {
    const parsed = parseFullPreparationArguments([...base, "--owned-a86-boundary", boundary]);
    assert.equal(parsed.ownedA86Boundary, boundary); assert.equal(parsed.ownedA86, true);
    assert.equal(parsed.prepareOnly, false); assert.equal(parsed.readOnlyListing, false);
    assert.deepEqual(parsed.remainingArgs, base.slice(0, -1));
    for (const contradictory of ["--prepare-only", "--list", "--help", "-h", "--continue", "--continue-on-failure"])
      assert.throws(() => parseFullPreparationArguments([...base, "--owned-a86-boundary", boundary, contradictory]), contradictory);
    for (const args of [base.filter(value => value !== "--owned-a86"), ["full", ...base.slice(1)],
      ["area:inventory:continue", ...base.slice(1)], ["smoke", ...base.slice(1)],
      ["area:inventory", "--owned-a86"],
      ["area:inventory", "--only", "scripts/a87-other-stock-out-regression.mjs", "--owned-a86"],
      [...base, "--only", "scripts/a87-other-stock-out-regression.mjs"], [...base, "--owned-smoke"],
      [...base, "--target", "memory-target.json"]]) {
      assert.throws(() => parseFullPreparationArguments([...args, "--owned-a86-boundary", boundary]), JSON.stringify(args));
    }
    assert.throws(() => parseFullPreparationArguments([...base, "--owned-a86-boundary", boundary, "--owned-a86-boundary", boundary]));
    assert.throws(() => parseFullPreparationArguments([...base, "--owned-a86-boundary", boundary, "--owned-a86-boundary",
      boundary === "before-start-cancel" ? "reject-child-binding" : "before-start-cancel"]));
  }
  for (const value of ["", "before-start", "before-start-cancel ", "reject-child-binding/extra", "arbitrary", "--list"])
    assert.throws(() => parseFullPreparationArguments([...base, "--owned-a86-boundary", value]), JSON.stringify(value));
  assert.throws(() => parseFullPreparationArguments([...base, "--owned-a86-boundary"]));
  assert.throws(() => parseFullPreparationArguments([...base, "--owned-a86-boundary=before-start-cancel"]));
});

test("owned prestart FD8 rejection changes one copied digest deterministically without changing its owner binding", () => {
  const start = runnerSource.indexOf("    const childBinding = ownedContext"), end = runnerSource.indexOf("    activeChildDetachedSpawnLedger =", start);
  assert(start >= 0 && end > start);
  for (const boundary of [null, "before-start-cancel", "reject-child-binding"]) for (const first of ["0", "1", "f"]) {
    const original = Object.freeze({ bindingSha256: first + "a".repeat(63), version: 2,
      runId: "memory-owner", descriptor: Object.freeze({ identity: "memory-runtime" }) });
    const before = JSON.stringify(original), calls = [];
    const context = createContext({ ownedContext: { boundary, createChildBinding() { calls.push("binding"); return original; } },
      secretDir: "/memory/private", executionBaseline: { rootDigest: "b".repeat(64) }, rootDir: "/memory/repo",
      createRegressionOwnedExecutionBaselineCapability(value) { calls.push(value); return {}; },
      createRegressionExecutionBaselineCapability() { assert.fail("owned binding must retain its owned capability"); } });
    runInContext(runnerSource.slice(start, end), context);
    assert.equal(calls.length, 2); assert.equal(calls[0], "binding");
    const dispatched = calls[1].owned;
    assert.equal(JSON.stringify(original), before); assert.equal(dispatched.descriptor, original.descriptor);
    assert.deepEqual(Object.keys(dispatched), Object.keys(original));
    if (boundary === "reject-child-binding") {
      assert.notEqual(dispatched, original); assert.match(dispatched.bindingSha256, /^[a-f0-9]{64}$/);
      assert.notEqual(dispatched.bindingSha256, original.bindingSha256);
      assert.equal(dispatched.bindingSha256, (first === "0" ? "1" : "0") + original.bindingSha256.slice(1));
    } else assert.equal(dispatched, original);
  }
});

test("owned prestart injection follows owner CAS and ledger monitor before the real start gate exactly once", async () => {
  const marker = "      onChild: async (handle) => {", start = runnerSource.indexOf(marker);
  const end = runnerSource.indexOf("\n      }\n    });", start);
  const gateStart = runnerSource.indexOf("      Promise.resolve(onChild(handle)).then(() => {");
  const gateEnd = runnerSource.indexOf("\n    });\n  } finally", gateStart);
  assert(start >= 0 && end > start && gateStart > end && gateEnd > gateStart);
  for (const boundary of [null, "before-start-cancel", "reject-child-binding"]) {
    const events = [], { control } = suiteControlFixture(), handle = controlledHandle(events);
    handle.startGateOpened = false; handle.identityReady = false;
    handle.childProcessLedger = [{ pid: 502, parentPidAtProof: 401, pgidAtProof: 502, lstart: "memory-start", commandFingerprint: "a".repeat(64) }];
    handle.childDetachedSpawnLedger = { file: "001.detached-processes.jsonl", runId: "memory-suite" };
    let release; const persisted = new Promise(resolve => { release = resolve; });
    const context = createContext({ Error, ownedContext: { boundary, control, recordChildStart: () => events.push("child-start") },
      handle, child: handle.child, script: "scripts/a86-other-stock-in-regression.mjs", settled: false,
      activeChild: null, lastChild: null, childProcessGroupClosed: true, processOwnershipComplete: true, setupError: "", stderr: "", secretDir: "/memory/private",
      cancelOwnedSuiteChild: () => events.push("cancel"), proveChildProcessLeaderOwnership: () => { events.push("leader-proof"); return "a".repeat(64); },
      assertSuiteExecutionIntegrity: () => events.push("source-proof"), refreshChildProcessLedger: () => events.push("ledger-proof"),
      suiteLock: { update: async () => { events.push("owner-CAS"); await persisted; events.push("owner-CAS-complete"); } },
      startChildProcessLedgerMonitor: () => events.push("monitor-start"),
      readRegressionDetachedSpawnLedger(options) {
        assert.deepEqual(copy(options), { secretDir: "/memory/private", reference: handle.childDetachedSpawnLedger,
          expectedParentPid: 502, requireClosed: true, allowHeaderOnly: true }); events.push("header-read");
        return { headerOnly: true, sealed: false, hasPartialRecord: false, failedCount: 0, members: [], dockerIntents: [],
          pendingDockerIntents: [], completedDockerIntentIds: [], abortedDockerIntentIds: [], pendingIntentIds: [],
          safeSummary: { available: true, bytes: 72, sha256: "c".repeat(64), sealed: false, partial: false } };
      } });
    runInContext(productionFunction(runnerSource, "assertOwnedA86PrestartHeader"), context);
    runInContext(`async function onChild(handle) {${runnerSource.slice(start + marker.length, end)}\n}`, context);
    const pending = runInContext(runnerSource.slice(gateStart, gateEnd), context);
    assert.equal(control.firstFailure(), null); assert.equal(handle.identityReady, false);
    assert.equal(events.includes("monitor-start"), false); assert(!events.some(event => Array.isArray(event) && event[0] === "start"));
    release(); await pending;
    assert.equal(handle.identityReady, true); assert(events.indexOf("owner-CAS-complete") < events.indexOf("monitor-start"));
    if (boundary) {
      assert.deepEqual(copy(handle.identityAtStart), handle.childProcessLedger); assert.notEqual(handle.identityAtStart, handle.childProcessLedger);
      assert.notEqual(handle.identityAtStart[0], handle.childProcessLedger[0]);
      assert.deepEqual(copy(handle.observedProcessIdentities), handle.childProcessLedger); assert.notEqual(handle.observedProcessIdentities[0], handle.identityAtStart[0]);
      assert.deepEqual(copy(handle.prestartHeaderEvidence), { bytes: 72, sha256: "c".repeat(64) }); assert.equal(Object.isFrozen(handle.prestartHeaderEvidence), true);
      assert(events.indexOf("monitor-start") < events.indexOf("header-read"));
    } else { assert.equal(handle.identityAtStart, undefined); assert(!events.includes("header-read")); }
    assert.equal(events.filter(event => event === "monitor-start").length, 1);
    const starts = events.filter(event => Array.isArray(event) && event[0] === "start");
    assert.equal(starts.length, boundary === "before-start-cancel" ? 0 : 1);
    if (boundary === "before-start-cancel") {
      assert.equal(control.firstFailure().code, "OWNED_A86_BEFORE_START_CANCELLED");
      assert(events.indexOf("monitor-start") < events.indexOf("fd0-close"));
      assert.equal(events.filter(event => event === "cancel").length, 1);
      assert(!events.some(event => Array.isArray(event) && event[0] === "force-close"));
    } else { assert.equal(control.firstFailure(), null); assert.equal(handle.startGateOpened, true); }
  }
});

function prestartCredentialFixture() {
  const file = "/memory/private/001.json", bytes = Buffer.from('{"private":"memory-credential"}'), calls = [];
  const metadata = { dev: 7, ino: 11, uid: 501, nlink: 1, mode: 0o100600, size: bytes.length, mtimeMs: 10, ctimeMs: 11,
    isFile: () => true, isSymbolicLink: () => false };
  const control = { before: { ...metadata }, after: { ...metadata }, named: { ...metadata }, bytes: Buffer.from(bytes), error: null };
  let stats = 0;
  const context = createContext({ Error, constants, process: { getuid: () => 501 },
    openSync(selected, flags) { assert.equal(selected, file); assert.equal(flags, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      calls.push("open"); if (control.error) throw control.error; return 9; },
    fstatSync(fd) { assert.equal(fd, 9); return stats++ % 2 === 0 ? control.before : control.after; },
    readFileSync(fd) { assert.equal(fd, 9); return control.bytes; },
    lstatSync(selected) { assert.equal(selected, file); return control.named; }, closeSync(fd) { assert.equal(fd, 9); calls.push("close"); } });
  runInContext(productionFunction(runnerSource, "assertOwnedA86CredentialUnconsumed"), context);
  return { calls, control, metadata, context, file, bytes,
    check: original => context.assertOwnedA86CredentialUnconsumed(file, { device: "7", inode: "11" }, bytes, original) };
}

test("owned prestart credential proof binds complete bytes one private inode and every metadata observation before unlink", async () => {
  const good = prestartCredentialFixture(), snapshot = good.check();
  assert.deepEqual(copy(snapshot), Object.fromEntries(["dev", "ino", "uid", "nlink", "mode", "size", "mtimeMs", "ctimeMs"].map(key => [key, good.metadata[key]])));
  assert.deepEqual(copy(good.check(snapshot)), copy(snapshot)); assert.deepEqual(good.calls, ["open", "close", "open", "close"]);
  for (const point of ["before", "after", "named", "original"]) for (const key of Object.keys(snapshot)) {
    const f = prestartCredentialFixture(), original = { ...snapshot };
    if (point === "original") original[key]++; else f.control[point][key]++;
    assert.throws(() => f.check(original), /OWNED_A86_CREDENTIAL_CONSUMPTION_UNPROVEN/, `${point}.${key}`);
    assert.deepEqual(f.calls, ["open", "close"]);
  }
  for (const mutate of [f => { f.control.before.isFile = () => false; }, f => { f.control.named.isSymbolicLink = () => true; },
    f => { f.control.bytes[0] ^= 1; }, f => { f.control.bytes = f.control.bytes.subarray(1); },
    f => { f.control.before.mode = f.control.after.mode = f.control.named.mode = 0o100644; },
    f => { f.control.before.nlink = f.control.after.nlink = f.control.named.nlink = 2; }]) {
    const f = prestartCredentialFixture(); mutate(f);
    assert.throws(() => f.check(), /OWNED_A86_CREDENTIAL_CONSUMPTION_UNPROVEN/); assert.deepEqual(f.calls, ["open", "close"]);
  }
  const absent = prestartCredentialFixture(); absent.control.error = Object.assign(new Error("memory consumed credential"), { code: "ENOENT" });
  assert.throws(() => absent.check(), error => error === absent.control.error); assert.deepEqual(absent.calls, ["open"]);
  // runScript has a multiline destructured signature whose closing brace is at
  // column zero. Use its two fixed top-level boundaries instead of the compact
  // function extractor, which would stop in that signature before its body.
  const starts = [...runnerSource.matchAll(/^async function runScript\(/gm)];
  const ends = [...runnerSource.matchAll(/^function assertOwnedA86CredentialUnconsumed\(/gm)];
  assert.equal(starts.length, 1); assert.equal(ends.length, 1); assert(ends[0].index > starts[0].index);
  const production = runnerSource.slice(starts[0].index, ends[0].index);
  const finalizers = [...production.matchAll(/^  \} finally \{/gm)], endings = [...production.matchAll(/^  \}\n\}/gm)];
  assert.equal(finalizers.length, 1, "runScript must keep one outer finally independent of its first statement or comments");
  assert.equal(endings.length, 1, "runScript must keep one outer finally and function closing brace pair");
  assert(endings[0].index > finalizers[0].index);
  const cleanup = production.slice(finalizers[0].index + finalizers[0][0].length, endings[0].index);
  for (const boundary of ["before-start-cancel", "reject-child-binding", null, "legacy"]) {
    for (const failure of [null, "inode", "bytes", "mode", "nlink", "read", "missing-child", "missing-baseline", "unlink"]) {
      const f = prestartCredentialFixture(), baseline = f.check(), childHandle = { credentialUnconsumed: false };
      f.calls.length = 0;
      if (failure === "inode") f.control.named.ino++;
      if (failure === "bytes") f.control.bytes[0] ^= 1;
      if (failure === "mode") f.control.before.mode = 0o100644;
      if (failure === "nlink") f.control.before.nlink = 2;
      if (failure === "read") f.control.error = Object.assign(new Error("memory identity unreadable"), { code: "EACCES" });
      Object.assign(f.context, { ownedContext: boundary === "legacy" ? null : { boundary },
        childHandle: failure === "missing-child" ? null : childHandle,
        credentialBaseline: failure === "missing-baseline" ? null : baseline,
        credentialPath: f.file, credentialIdentity: { device: "7", inode: "11" }, credentialBytes: f.bytes,
        unlink: async selected => { assert.equal(selected, f.file); f.calls.push("unlink"); if (failure === "unlink") throw new Error("memory unlink unavailable"); } });
      runInContext(`async function finalizeCredential() {${cleanup}\n}`, f.context);
      await f.context.finalizeCredential();
      const proven = failure === null || failure === "unlink", selectedBoundary = boundary !== null && boundary !== "legacy";
      assert.equal(childHandle.credentialUnconsumed, proven, `${boundary}:${failure}`);
      assert.equal(f.calls.includes("unlink"), !selectedBoundary || proven, `${boundary}:${failure}`);
      if (proven) assert(f.calls.indexOf("close") < f.calls.indexOf("unlink"), "the real successful final proof closes its descriptor before unlink");
      if (selectedBoundary && !proven) assert.equal(f.calls.filter(value => value === "unlink").length, 0,
        "failed or unavailable proof preserves the exact credential path for independent cleanup");
    }
  }
});

const prestartClosureFields = ["processOwnershipComplete", "childProcessGroupClosed", "dockerLeaseClosureComplete", "secretChannelComplete",
  "auxiliaryFixturesClosed", "suiteReleased", "noActiveChild", "lastChildGone", "lastChildEvidenceClosed"];
function prestartClosureFixture(boundary = "before-start-cancel") {
  const script = "scripts/a86-other-stock-in-regression.mjs", events = [], runId = "memory-suite", { control } = suiteControlFixture();
  if (boundary === "before-start-cancel") control.revoke(Object.assign(new Error("memory expected cancellation"), { code: "OWNED_A86_BEFORE_START_CANCELLED" }));
  const handle = { child: { pid: 502 }, childScript: script, runId, childProcessFingerprint: "a".repeat(64), childProcessGuardToken: "b".repeat(32),
    childDetachedSpawnLedger: { file: "001.detached-processes.jsonl", guardToken: "b".repeat(32), childScript: script, runId },
    childProcessLedger: [], identityAtStart: [{ pid: 502, parentPidAtProof: 401, pgidAtProof: 502,
      lstart: "Mon Oct 26 00:00:00 2026", commandFingerprint: "a".repeat(64) }], secretDir: "/memory/private", identityReady: true, credentialUnconsumed: true,
    processLedgerError: null, prestartTerminationRequested: false, forceCloseRequested: false, outputDescriptorsClosed: true,
    dockerLeaseClosureVerified: false, dockerWatchdogAckPayload: "", startGateOpened: boundary === "reject-child-binding", notStartedProof: null,
    completion: { exitObserved: true, closeObserved: true, exitStatus: 1, closeStatus: 1, exitSignal: null, closeSignal: null,
      childCloseForced: false, forcedCloseMessage: "", channelError: false, secretStreamClosed: true, secretStreamEnded: true,
      secretReportComplete: true, dockerWatchdogAckClosed: true, dockerWatchdogAckEnded: true, failureCode: "OWNED_AUTH_CONTEXT_UNPROVEN" } };
  const detached = { headerOnly: true, sealed: false, hasPartialRecord: false, failedCount: 0, members: [], dockerIntents: [],
    pendingDockerIntents: [], completedDockerIntentIds: [], abortedDockerIntentIds: [], pendingIntentIds: [],
    safeSummary: { available: true, bytes: 72, sha256: "c".repeat(64), sealed: false, partial: false } };
  const state = { sourceError: null, ledgerError: null, ackPresent: false, ackError: null,
    classification: { matching: [], drifted: [], unproven: [] }, launched: [], alive: false, durableAck: "", ackResult: { closed: true }, ackReadError: null };
  handle.observedProcessIdentities = copy(handle.identityAtStart); handle.observedIdentityDrift = false;
  const context = createContext({ Error, Buffer, path, runId, scripts: [script], fullScripts: [script], secretDir: "/memory/private", childInvocationEvidence: [],
    ownedContext: { boundary, control, captureFailure: error => events.push(["failure", error.code]) },
    assertSuiteExecutionIntegrity() { events.push("source"); if (state.sourceError) throw state.sourceError; },
    readRegressionDetachedSpawnLedger(options) { events.push(["ledger", copy(options)]); if (state.ledgerError) throw state.ledgerError; return detached; },
    lstatSync(file) { assert.equal(file, "/memory/private/001.docker-watchdog.ack"); events.push("ack-absence");
      if (state.ackError) throw state.ackError; if (state.ackPresent) return {}; throw Object.assign(new Error("memory absent ack"), { code: "ENOENT" }); },
    persistedChildProcessClassification(observed) { assert.equal(observed, handle); events.push("classification"); return state.classification; },
    classifyRegressionProcessGroupLedger, processGroupIdentitySnapshot: () => state.launched,
    processGroupIsAlive(observed) { assert.equal(observed, handle); events.push("group-absence"); return state.alive; },
    readDurableDockerWatchdogAck: () => state.durableAck,
    readRegressionDockerWatchdogAck(options) { events.push(["read-ack", copy(options)]); if (state.ackReadError) throw state.ackReadError; return state.ackResult; },
    unlinkSync: file => events.push(["unlink", file]) });
  runInContext(["assertChildProcessLedgerMetadata", "dockerWatchdogDurableAckPath", "captureChildInvocationEvidence", "proveOwnedA86NotStarted",
    "closeChildDockerLeaseWatchdog", "isOwnedA86NotStartedProof", "childLeaseClosureProven"].map(name => productionFunction(runnerSource, name)).join("\n"), context);
  return { context, handle, detached, state, events, control,
    prove: () => context.proveOwnedA86NotStarted(handle), close: () => context.closeChildDockerLeaseWatchdog(handle),
    closed: () => context.childLeaseClosureProven(handle) };
}

test("owned prestart NOT_STARTED requires every natural completion credential identity source and zero-ledger fact", () => {
  const fixture = boundary => {
    const f = prestartClosureFixture(boundary), read = f.context.readRegressionDetachedSpawnLedger;
    f.context.readRegressionDetachedSpawnLedger = options => {
      const ledger = read(options);
      // The real signed reader accepts an unsealed header only when the caller
      // explicitly opts into allowHeaderOnly. Normal ACK closure has no such opt-in.
      if (options.requireClosed && (ledger.hasPartialRecord || ledger.pendingIntentIds?.length > 0
        || (!ledger.sealed && !(options.allowHeaderOnly && ledger.headerOnly)))) {
        throw new Error("regression detached spawn ledger has an unclosed spawn intent");
      }
      return ledger;
    };
    return f;
  };
  for (const boundary of ["before-start-cancel", "reject-child-binding"]) {
    const f = fixture(boundary), proof = f.close();
    assert.equal(Object.isFrozen(proof), true); assert.equal(proof.status, "NOT_STARTED"); assert.equal(proof.boundary, boundary);
    assert.equal(f.handle.notStartedProof, proof); assert.equal(f.closed(), true);
    assert.equal(f.handle.dockerLeaseClosureVerified, false); assert.equal(f.handle.dockerLeaseClosureResult, undefined);
    assert.equal(f.detached.sealed, false); assert.equal(f.handle.dockerWatchdogAckPayload, "");
    assert.equal(f.events.some(event => Array.isArray(event) && event[0] === "read-ack"), false);
    assert.deepEqual(f.events.filter(event => Array.isArray(event) && event[0] === "failure"), [["failure", proof.reasonCode]]);
    const mutations = [g => { g.context.ownedContext = null; }, g => { g.context.ownedContext.boundary = "other"; },
      g => { g.context.scripts.push("scripts/other.mjs"); }, g => { g.handle.childScript = "scripts/other.mjs"; },
      g => { g.handle.childProcessFingerprint = "unproven"; }, g => { g.handle.childDetachedSpawnLedger.runId = "other"; },
      g => { g.handle.childDetachedSpawnLedger.guardToken = "c".repeat(32); }, g => { g.handle.processLedgerError = new Error("memory monitor lost"); },
      g => { g.handle.startGateOpened = !g.handle.startGateOpened; }, g => { g.handle.dockerWatchdogAckPayload = "memory partial ACK"; },
      g => { g.handle.identityAtStart = []; }, g => { g.handle.identityAtStart.push(copy(g.handle.identityAtStart[0])); }, g => { g.handle.identityAtStart[0].pid = 503; },
      g => { g.handle.identityAtStart = null; }, g => { g.state.launched = copy(g.handle.identityAtStart); },
      g => { g.state.launched = [{ ...g.handle.identityAtStart[0], lstart: "reused PID" }]; },
      g => { g.state.launched = [{ ...g.handle.identityAtStart[0], pid: 999 }]; },
      g => { g.handle.observedProcessIdentities = null; }, g => { g.handle.observedProcessIdentities = []; },
      g => { g.handle.observedProcessIdentities.push(copy(g.handle.observedProcessIdentities[0])); },
      g => { g.handle.observedIdentityDrift = true; }, g => { delete g.handle.observedIdentityDrift; },
      g => { g.detached.safeSummary.available = false; }, g => { g.detached.safeSummary.sealed = true; }, g => { g.detached.safeSummary.partial = true; },
      g => { g.control.revoke(new Error("memory second failure")); }, g => { g.state.sourceError = new Error("memory source changed"); },
      g => { g.state.ledgerError = new Error("memory signature invalid"); }, g => { g.state.ackPresent = true; },
      g => { g.state.ackError = Object.assign(new Error("memory ACK unreadable"), { code: "EACCES" }); }, g => { g.state.alive = true; }];
    for (const key of ["identityReady", "credentialUnconsumed", "outputDescriptorsClosed"])
      for (const value of [false, undefined, 1]) mutations.push(g => { g.handle[key] = value; });
    for (const key of ["prestartTerminationRequested", "forceCloseRequested", "dockerLeaseClosureVerified"])
      for (const value of [true, undefined]) mutations.push(g => { g.handle[key] = value; });
    for (const [key, value] of Object.entries(f.handle.completion)) {
      mutations.push(g => { delete g.handle.completion[key]; });
      mutations.push(g => { g.handle.completion[key] = typeof value === "boolean" ? !value : value === 1 ? 0 : value === null ? "SIGTERM" : "other"; });
    }
    for (const key of ["headerOnly", "sealed", "hasPartialRecord", "failedCount"]) {
      mutations.push(g => { delete g.detached[key]; });
      mutations.push(g => { g.detached[key] = key === "failedCount" ? 1 : !g.detached[key]; });
    }
    for (const key of ["members", "dockerIntents", "pendingDockerIntents", "completedDockerIntentIds", "abortedDockerIntentIds", "pendingIntentIds"]) {
      mutations.push(g => { delete g.detached[key]; }); mutations.push(g => { g.detached[key].push({ id: "memory-intent" }); });
    }
    for (const key of ["matching", "drifted", "unproven"]) mutations.push(g => { g.state.classification[key].push({ pid: 502 }); });
    for (const [index, mutate] of mutations.entries()) {
      const g = fixture(boundary); mutate(g);
      assert.throws(g.close, `${boundary} missing prerequisite ${index}`);
      assert.equal(g.handle.notStartedProof, null); assert.equal(g.handle.dockerLeaseClosureResult, undefined);
      assert(!g.events.some(event => Array.isArray(event) && event[0] === "failure"));
      if (g.context.ownedContext === null) {
        assert.throws(g.prove, /OWNED_A86_NOT_STARTED_UNPROVEN/);
        assert(!g.events.some(event => Array.isArray(event) && event[0] === "read-ack"),
          "the normal route refuses its unclosed signed ledger before any ACK parser can accept it");
      }
    }
    const probes = fixture(boundary);
    probes.handle.identityAtStart.push({ pid: 503, parentPidAtProof: 502, pgidAtProof: 502,
      lstart: "Mon Oct 26 00:00:00 2026", commandFingerprint: "d".repeat(64) });
    probes.handle.observedProcessIdentities = copy(probes.handle.identityAtStart);
    assert.equal(probes.close().status, "NOT_STARTED", "closed accurately registered auth probes do not imply a business start");
  }
});

test("owned prestart ledger refresh retains observed closed probes and latches reuse without changing normal live membership", () => {
  const leader = { pid: 502, parentPidAtProof: 401, pgidAtProof: 502, lstart: "Mon Oct 26 00:00:00 2026", commandFingerprint: "a".repeat(64), proof: "root" };
  const probe = { ...leader, pid: 503, parentPidAtProof: 502, commandFingerprint: "b".repeat(64), proof: "descendant" };
  const observation = ({ proof, ...value }) => value;
  const live = row => ({ pid: row.pid, parentPid: row.parentPidAtProof, pgid: row.pgidAtProof, lstart: row.lstart, commandFingerprint: row.commandFingerprint });
  for (const boundary of [null, "reject-child-binding"]) {
    const handle = { child: { pid: 502 }, childProcessLedger: [copy(leader)], identityAtStart: [copy(leader)], identityReady: true,
      observedProcessIdentities: boundary ? [observation(leader)] : null, observedIdentityDrift: false };
    let members = [live(leader), live(probe)], observations = 0;
    const context = createContext({ ownedContext: { boundary }, secretDir: "/memory/private", adoptRegressionProcessLedgerRecords, mergeRegressionProcessGroupLedger,
      readRegressionDetachedSpawnLedger: () => ({ members: [] }), processGroupIdentitySnapshot() { observations++; return members; } });
    runInContext(["assertOwnedA86PrestartHeader", "canSkipOwnedPrestartEmptyLedgerMerge", "refreshChildProcessLedger"]
      .map(name => productionFunction(runnerSource, name)).join("\n"), context);
    assert.equal(context.refreshChildProcessLedger(handle), true); assert.deepEqual(copy(handle.childProcessLedger), [leader, probe]);
    members = [live(leader)]; assert.equal(context.refreshChildProcessLedger(handle), true);
    assert.deepEqual(copy(handle.childProcessLedger), [leader]);
    if (boundary) {
      assert.deepEqual(copy(handle.observedProcessIdentities), [observation(leader), observation(probe)]);
      members = [live(leader), live({ ...probe, lstart: "Mon Oct 26 00:01:00 2026" })];
      context.refreshChildProcessLedger(handle); assert.equal(handle.observedIdentityDrift, true);
      assert.deepEqual(copy(handle.observedProcessIdentities), [observation(leader), observation(probe)], "reused PID cannot replace the original observation");
      members = []; context.refreshChildProcessLedger(handle); assert.equal(handle.observedIdentityDrift, true);
      assert.deepEqual(copy(handle.childProcessLedger), []); assert.deepEqual(copy(handle.identityAtStart), [leader]);
    } else assert.equal(handle.observedProcessIdentities, null);
    assert.equal(observations, boundary ? 4 : 2, "the observation copy never starts a second process scan");
  }
});

function prestartEmptyLedgerFixture(boundary = "before-start-cancel") {
  const f = prestartClosureFixture(boundary), leader = copy(f.handle.identityAtStart[0]);
  const probe = { ...leader, pid: 503, parentPidAtProof: 502, commandFingerprint: "d".repeat(64) };
  const state = { live: [leader], groupAlive: false, snapshotError: null, groupError: null };
  const merges = [], snapshots = [], signals = [], publications = [];
  f.handle.childProcessLedger = [copy(leader)]; f.handle.detachedLedgerClosed = false;
  const read = f.context.readRegressionDetachedSpawnLedger;
  Object.assign(f.context, {
    processOwnershipComplete: true, setupError: "", adoptRegressionProcessLedgerRecords, classifyRegressionProcessGroupLedger,
    mergeRegressionProcessGroupLedger(options) { merges.push(copy(options)); return mergeRegressionProcessGroupLedger(options); },
    processGroupIdentitySnapshot(groupId, persisted, descendants) {
      assert.equal(groupId, 502); assert.equal(descendants, true); snapshots.push(copy(persisted));
      if (state.snapshotError) throw state.snapshotError; return copy(state.live);
    },
    readRegressionDetachedSpawnLedger(options) {
      const ledger = read(options);
      if (options.requireClosed && (ledger.hasPartialRecord || ledger.pendingIntentIds?.length > 0
        || (!ledger.sealed && !(options.allowHeaderOnly && ledger.headerOnly)))) {
        throw new Error("regression detached spawn ledger has an unclosed spawn intent");
      }
      return ledger;
    },
    process: { platform: "darwin", kill(pid, signal) {
      if (signal === 0) {
        assert.equal(pid, -502); if (state.groupError) throw state.groupError;
        if (state.groupAlive) return; throw Object.assign(new Error("memory group absent"), { code: "ESRCH" });
      }
      signals.push([pid, signal]); assert.fail("empty-ledger closure cannot signal any process");
    } },
    signalPersistedChildProcessMembers(...args) { signals.push(args); assert.fail("empty-ledger closure cannot create a signal capability"); },
    setInterval: () => ({ unref() {} }), clearInterval: () => f.events.push("monitor-clear")
  });
  runInContext(["assertOwnedA86PrestartHeader", "canSkipOwnedPrestartEmptyLedgerMerge", "refreshChildProcessLedger", "startChildProcessLedgerMonitor",
    "processGroupIsAlive", "persistedChildProcessClassification", "closeCompletedChildGroup", "closeChildDetachedSpawnLedger"]
    .map(name => productionFunction(runnerSource, name)).join("\n"), f.context);
  f.handle.prestartHeaderEvidence = f.context.assertOwnedA86PrestartHeader(f.detached);
  return { ...f, emptyState: state, merges, snapshots, signals, publications, leader, probe,
    async reachEmpty() {
      state.live = [leader, probe]; assert.equal(f.context.refreshChildProcessLedger(f.handle), true);
      f.context.startChildProcessLedgerMonitor(f.handle, async ledger => publications.push(copy(ledger)), async error => { throw error; });
      state.live = []; await f.handle.stopProcessLedgerMonitor();
      assert.deepEqual(copy(f.handle.childProcessLedger), []);
      assert.deepEqual(publications, [[]]); assert.equal(f.handle.processLedgerError, null);
      assert.equal(merges.length, 2, "the original merge must establish live membership and then prune it exactly once");
    }
  };
}

test("owned prestart repeated empty ledger preserves proven absence through monitor group and detached closure", async () => {
  assert.throws(() => mergeRegressionProcessGroupLedger({ ledger: [], members: [], groupId: 502 }),
    /root exited before its ownership ledger was persisted/, "the original empty initialization rejection remains unchanged");
  for (const boundary of ["before-start-cancel", "reject-child-binding"]) {
    const f = prestartEmptyLedgerFixture(boundary); await f.reachEmpty();
    const observed = copy(f.handle.observedProcessIdentities), launch = copy(f.handle.identityAtStart);
    assert.deepEqual(observed, [f.leader, f.probe]); assert.deepEqual(launch, [f.leader]);
    assert.equal(await f.context.closeCompletedChildGroup(f.handle), "");
    assert.equal(f.context.refreshChildProcessLedger(f.handle), false, "the next empty refresh is an unchanged live set");
    assert.equal(f.close().status, "NOT_STARTED", "empty closure does not replace the original strict non-start proof");
    assert.equal(f.context.closeChildDetachedSpawnLedger(f.handle), false);
    assert.equal(f.context.closeChildDetachedSpawnLedger(f.handle), false, "the complete detached close remains repeatable");
    assert.equal(f.handle.detachedLedgerClosed, true); assert.equal(f.closed(), true);
    assert.equal(f.handle.dockerLeaseClosureVerified, false); assert.equal(f.detached.sealed, false);
    assert.deepEqual(copy(f.handle.childProcessLedger), []); assert.deepEqual(copy(f.handle.observedProcessIdentities), observed);
    assert.deepEqual(copy(f.handle.identityAtStart), launch); assert.equal(f.merges.length, 2);
    assert(f.snapshots.some(rows => rows.length === 2 && rows[0].pid === 502 && rows[1].pid === 503),
      "every historical process remains in the read-only absence selector after the live ledger empties");
    assert.deepEqual(f.signals, []); assert.deepEqual(f.publications, [[]]);
    assert(!f.events.some(event => Array.isArray(event) && ["unlink", "read-ack"].includes(event[0])));
  }
});

test("owned prestart empty ledger rejects missing launch proof header source reuse and surviving groups without side effects", async () => {
  const mutations = [
    ["normal", f => { f.context.ownedContext.boundary = null; }], ["legacy", f => { f.context.ownedContext = null; }],
    ["unknown-boundary", f => { f.context.ownedContext.boundary = "other"; }], ["not-ready", f => { f.handle.identityReady = false; }],
    ["missing-header", f => { f.handle.prestartHeaderEvidence = null; }], ["launch-missing", f => { f.handle.identityAtStart = []; }],
    ["launch-duplicate", f => { f.handle.identityAtStart.push(copy(f.handle.identityAtStart[0])); }],
    ["history-missing", f => { f.handle.observedProcessIdentities = []; }], ["history-drift", f => { f.handle.observedIdentityDrift = true; }],
    ["wrong-script", f => { f.handle.childScript = "scripts/other.mjs"; }], ["owner-drift", f => { f.handle.childDetachedSpawnLedger.runId = "other"; }],
    ["source-drift", f => { f.state.sourceError = new Error("memory source changed"); }],
    ["header-bytes", f => { f.detached.safeSummary.bytes++; }], ["header-hash", f => { f.detached.safeSummary.sha256 = "e".repeat(64); }],
    ["header-only", f => { f.detached.headerOnly = false; }], ["header-seal", f => { f.detached.sealed = true; }],
    ["header-partial", f => { f.detached.hasPartialRecord = true; }], ["header-failed", f => { f.detached.failedCount = 1; }],
    ["summary-unavailable", f => { f.detached.safeSummary.available = false; }], ["summary-sealed", f => { f.detached.safeSummary.sealed = true; }],
    ["summary-partial", f => { f.detached.safeSummary.partial = true; }],
    ["leader-live", f => { f.emptyState.live = [f.leader]; }], ["probe-live", f => { f.emptyState.live = [f.probe]; }],
    ["leader-reused", f => { f.emptyState.live = [{ ...f.leader, lstart: "reused leader" }]; }],
    ["probe-reused", f => { f.emptyState.live = [{ ...f.probe, lstart: "reused probe" }]; }],
    ["command-drift", f => { f.emptyState.live = [{ ...f.probe, commandFingerprint: "f".repeat(64) }]; }],
    ["unknown-member", f => { f.emptyState.live = [{ ...f.probe, pid: 999 }]; }],
    ["group-live", f => { f.emptyState.groupAlive = true; }],
    ["group-unproven", f => { f.emptyState.groupError = Object.assign(new Error("memory group inaccessible"), { code: "EPERM" }); }],
    ["snapshot-error", f => { f.emptyState.snapshotError = new Error("memory process enumeration failed"); }]
  ];
  for (const key of ["dockerIntents", "pendingDockerIntents", "completedDockerIntentIds", "abortedDockerIntentIds", "pendingIntentIds"])
    mutations.push([key, f => { f.detached[key].push({ id: "memory-new-intent" }); }]);
  for (const boundary of ["before-start-cancel", "reject-child-binding"]) for (const operation of ["group-close", "detached-close"]) {
    for (const [name, mutate] of mutations) {
      const f = prestartEmptyLedgerFixture(boundary); await f.reachEmpty();
      const historical = copy(f.handle.observedProcessIdentities); mutate(f);
      const beforeClose = copy(f.handle.childProcessLedger);
      if (operation === "group-close") await assert.rejects(f.context.closeCompletedChildGroup(f.handle), `${boundary}:${operation}:${name}`);
      else assert.throws(() => f.context.closeChildDetachedSpawnLedger(f.handle), `${boundary}:${operation}:${name}`);
      assert.equal(f.handle.detachedLedgerClosed, false, name); assert.equal(f.handle.notStartedProof, null, name);
      assert.equal(f.handle.dockerLeaseClosureVerified, false, name); assert.deepEqual(copy(f.handle.childProcessLedger), beforeClose, name);
      if (!["history-missing", "history-drift"].includes(name)) assert.deepEqual(copy(f.handle.observedProcessIdentities), historical, name);
      assert.deepEqual(f.signals, [], name); assert.deepEqual(f.publications, [[]], name);
      assert(!f.events.some(event => Array.isArray(event) && ["unlink", "read-ack", "failure"].includes(event[0])), name);
    }
  }
  for (const boundary of ["before-start-cancel", "reject-child-binding"]) {
    const f = prestartEmptyLedgerFixture(boundary); await f.reachEmpty();
    f.detached.headerOnly = false; f.detached.sealed = true;
    f.detached.members = [{ ...f.probe, pid: 504, pgidAtProof: 504 }];
    f.detached.safeSummary.bytes++; f.detached.safeSummary.sha256 = "e".repeat(64); f.detached.safeSummary.sealed = true;
    assert.throws(() => f.context.canSkipOwnedPrestartEmptyLedgerMerge(f.handle, f.detached), /PRESTART_HEADER_UNPROVEN/);
    const count = f.merges.length;
    f.context.refreshChildProcessLedger(f.handle);
    assert.equal(f.merges.length, count + 1, "new signed members go through the original adoption and real merge, never the empty shortcut");
    assert.deepEqual(copy(f.handle.childProcessLedger), []);
    assert.throws(f.close, /NOT_STARTED_UNPROVEN/, "a later ordinary merge cannot turn the changed header into accepted non-start evidence");
    assert.equal(f.handle.notStartedProof, null); assert.equal(f.handle.dockerLeaseClosureVerified, false); assert.deepEqual(f.signals, []);
  }
});

test("owned prestart cancellation defers only a signed watchdog and grants natural EOF before exact TERM fallback", () => {
  const install = f => {
    const timers = [], signals = [];
    f.handle.childProcessLedger = [{ pid: 502, parentPidAtProof: 401, pgidAtProof: 502,
      lstart: "Mon Oct 26 00:00:00 2026", commandFingerprint: "a".repeat(64) }];
    Object.assign(f.context, { processOwnershipComplete: true, setupError: "", classifyRegressionProcessGroupLedger, signalRegressionProcessGroupLedger,
      process: { kill: (pid, signal) => signals.push([pid, signal]) },
      refreshChildProcessLedger: () => f.events.push("refresh"),
      processGroupIdentitySnapshot: () => copy(f.handle.childProcessLedger),
      setTimeout(callback, delay) { const timer = { callback, delay, unref() {} }; timers.push(timer); return timer; } });
    f.handle.forceClose = value => { f.handle.forceCloseRequested = true; f.events.push(["force-close", value]); };
    runInContext(["dockerWatchdogPid", "signalPersistedChildProcessMembers", "cancelOwnedSuiteChild"]
      .map(name => productionFunction(runnerSource, name)).join("\n"), f.context);
    return { timers, signals, cancel: () => f.context.cancelOwnedSuiteChild(f.handle) };
  };
  for (const count of [0, 1]) for (const startGateOpened of [false, true]) {
    const f = prestartClosureFixture("reject-child-binding"), g = install(f); f.context.ownedContext.boundary = null;
    f.handle.startGateOpened = startGateOpened;
    if (count) { f.detached.members = [{ pid: 503 }]; f.handle.childProcessLedger.push({ ...f.handle.childProcessLedger[0], pid: 503, pgidAtProof: 503 }); }
    g.cancel(); assert.deepEqual(g.signals, [[502, "SIGTERM"]]); assert.equal(g.timers.length, 0);
    assert.equal(f.context.processOwnershipComplete, true); assert.equal(f.context.setupError, "");
    assert.equal(f.events.filter(event => Array.isArray(event) && event[0] === "force-close").length, 1);
  }
  const natural = prestartClosureFixture(), g = install(natural); g.cancel();
  assert.deepEqual(g.signals, []); assert.equal(g.timers.length, 1); assert.equal(g.timers[0].delay, 5000);
  assert.equal(natural.handle.prestartTerminationRequested, false); assert.equal(natural.handle.forceCloseRequested, false);
  g.timers[0].callback(); assert.deepEqual(g.signals, [[502, "SIGTERM"]]);
  assert.equal(natural.handle.prestartTerminationRequested, true); assert.equal(natural.handle.forceCloseRequested, true);
  assert.throws(natural.prove, /OWNED_A86_NOT_STARTED_UNPROVEN/);
  const ambiguous = prestartClosureFixture("reject-child-binding"), a = install(ambiguous);
  ambiguous.detached.members = [{ pid: 503 }, { pid: 504 }]; a.cancel();
  assert.deepEqual(a.signals, []); assert.equal(ambiguous.context.processOwnershipComplete, false);
  assert.equal(ambiguous.context.setupError, "OWNED_A86_WATCHDOG_IDENTITY_UNPROVEN");
});

function prestartSuiteOutcome(boundary = "before-start-cancel") {
  return { ok: false, total: 1, expectedTotal: 1, infrastructurePassed: true, suiteIdentityClosed: true, postflightPassed: true,
    closure: Object.fromEntries(prestartClosureFields.map(key => [key, true])),
    notStartedProof: { version: 1, status: "NOT_STARTED", boundary,
      reasonCode: boundary === "before-start-cancel" ? "OWNED_A86_BEFORE_START_CANCELLED" : "OWNED_AUTH_CONTEXT_UNPROVEN",
      sourceUnchanged: true, identityReady: true, credentialUnconsumed: true, headerOnly: true, naturalCompletion: true, allProcessesGone: true, ackAbsent: true },
    observation: { child: { script: "scripts/a86-other-stock-in-regression.mjs", invocation: { available: true, sealed: false, partial: false } } } };
}

test("owned prestart expected boundary requires all nine closures original recovery infrastructure and exact first refusal", () => {
  const context = createContext({ Error });
  runInContext(["assertOwnedSuiteClosure", "isOwnedA86NotStartedProof", "assertOwnedA86ExpectedBoundary", "ownedA86ExpectedBoundaryControlPassed"]
    .map(name => productionFunction(runnerSource, name)).join("\n"), context);
  for (const boundary of ["before-start-cancel", "reject-child-binding"]) {
    const good = prestartSuiteOutcome(boundary), first = { code: good.notStartedProof.reasonCode };
    const { control } = suiteControlFixture(), reason = Object.assign(new Error("memory primary"), first);
    if (boundary === "before-start-cancel") control.revoke(reason);
    assert.equal(context.ownedA86ExpectedBoundaryControlPassed(control, boundary), true);
    if (boundary === "before-start-cancel") { control.revoke(reason); assert.equal(context.ownedA86ExpectedBoundaryControlPassed(control, boundary), true); }
    control.revoke(Object.assign(new Error("memory new application failure"), { code: "OWNED_A86_APPLICATION_FAILED" }));
    assert.equal(context.ownedA86ExpectedBoundaryControlPassed(control, boundary), false);
    assert.equal(context.assertOwnedA86ExpectedBoundary(good, boundary, first), true);
    const mutations = [value => { value.ok = true; }, value => { value.total = 0; }, value => { value.expectedTotal = 2; },
      value => { value.notStartedProof = null; }, value => { value.notStartedProof.boundary = "other"; },
      value => { value.notStartedProof.status = "PASS"; }, value => { value.notStartedProof.version = 2; },
      value => { value.notStartedProof.reasonCode = "OWNED_A86_SUITE_FAILED"; }, value => { value.observation.child.script = "scripts/other.mjs"; },
      value => { value.observation.child.invocation.sealed = true; }, value => { value.observation.child.invocation.partial = true; },
      value => { value.observation.child.invocation.available = false; }];
    for (const key of ["infrastructurePassed", "suiteIdentityClosed", "postflightPassed"])
      for (const invalid of [false, undefined, 1]) mutations.push(value => { value[key] = invalid; });
    for (const key of prestartClosureFields) for (const invalid of [false, undefined, 1]) mutations.push(value => { value.closure[key] = invalid; });
    for (const key of ["sourceUnchanged", "identityReady", "credentialUnconsumed", "headerOnly", "naturalCompletion", "allProcessesGone", "ackAbsent"])
      for (const invalid of [false, undefined, 1]) mutations.push(value => { value.notStartedProof[key] = invalid; });
    for (const [index, mutate] of mutations.entries()) {
      const value = copy(good); mutate(value);
      assert.throws(() => context.assertOwnedA86ExpectedBoundary(value, boundary, first), `prerequisite ${index}`);
    }
    for (const firstError of [null, {}, { code: "OWNED_A86_SUITE_FAILED" }, { code: "OWNED_A86_CLOSE_FAILED" }])
      assert.throws(() => context.assertOwnedA86ExpectedBoundary(good, boundary, firstError));
    assert.throws(() => context.assertOwnedA86ExpectedBoundary(good, "other", first));
  }
});

test("owned prestart normal watchdog closure still requires the real sealed ACK and rejects ordinary failures", () => {
  for (const owned of [true, false]) {
    const f = prestartClosureFixture(); f.context.ownedContext = owned ? { boundary: null } : null;
    f.detached.headerOnly = false; f.detached.sealed = true; f.detached.members = [{ pid: 503 }];
    f.detached.dockerIntents = [{ id: "memory-intent" }]; f.detached.completedDockerIntentIds = ["memory-intent"];
    f.state.durableAck = "memory-signed-ack"; f.handle.dockerWatchdogAckPayload = "memory-partial-stream";
    assert.equal(f.close(), f.state.ackResult); assert.equal(f.closed(), true); assert.equal(f.handle.notStartedProof, null);
    assert.equal(f.handle.dockerLeaseClosureVerified, true);
    const ack = f.events.find(event => Array.isArray(event) && event[0] === "read-ack")[1];
    assert.equal(ack.payload, "memory-signed-ack"); assert.equal(ack.requireSealed, true);
    assert.deepEqual(ack.expectedIntentIds, ["memory-intent"]); assert.deepEqual(ack.expectedCompletedIds, ["memory-intent"]);
    assert.equal(f.events.filter(event => Array.isArray(event) && event[0] === "unlink").length, 1);
    assert.equal(f.close(), f.state.ackResult, "normal signed closure remains idempotent");
    const bad = prestartClosureFixture(); bad.context.ownedContext = owned ? { boundary: null } : null;
    bad.state.ackReadError = new Error("memory ACK rejected");
    assert.throws(bad.close, /memory ACK rejected/); assert.equal(bad.closed(), false);
    assert.equal(bad.handle.dockerLeaseClosureVerified, false); assert.equal(bad.handle.notStartedProof, null);
  }
});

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
    assert.equal(control.hasAdditionalFailure(), false);
    control.attachChild(handle, observed => { assert.equal(observed, handle); events.push("cancel"); throw second; });
    assert.equal(control.revoke(first), first); assert.equal(control.revoke(second), first);
    assert.equal(control.hasAdditionalFailure(), true);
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
  const context = createContext({ Buffer, path, createHash, preparationArguments: { ownedA86Boundary: null },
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

function timingObservationFixture(f = parentDiagnosticsFixture()) {
  const receiptFiles = new Map(), reads = new Map();
  const timingControl = { saveError: null, beforeRead: null, afterSave: null };
  f.run.scope = "A227-03"; f.run.state.runId = "memory-run";
  const identity = { owner: f.run.scope, runId: f.run.state.runId, root: f.run.root };
  Object.assign(f.run.state, identity);
  const result = { ...identity, ok: true, note: "计时观察", timingBeforePublication: { state: "RUNNING" } };
  const publishResult = value => receiptFiles.set("result.json", Buffer.from(JSON.stringify(value, null, 2) + "\n"));
  publishResult(result);
  const save = f.run.save.bind(f.run), report = f.run.report?.bind(f.run);
  f.run.save = () => {
    if (f.run.state.ownedTimingObservation) {
      f.events.push("timing-save");
      if (timingControl.saveError) throw timingControl.saveError;
    }
    save();
    receiptFiles.set("resources.json", Buffer.from(JSON.stringify(f.run.state, null, 2) + "\n"));
    if (f.run.state.ownedTimingObservation) timingControl.afterSave?.(receiptFiles);
  };
  if (report) f.run.report = options => {
    const published = { ...identity, ...report(options) };
    publishResult(published); return published;
  };
  f.context.readOwnedA86Evidence = (file, limit) => {
    assert.equal(limit, 16 * 1024 * 1024);
    const relative = path.relative(f.run.root, file);
    assert(["resources.json", "result.json"].includes(relative));
    f.events.push(["evidence-read", relative]); reads.set(relative, (reads.get(relative) ?? 0) + 1);
    timingControl.beforeRead?.(relative, reads.get(relative));
    assert(receiptFiles.has(relative), `missing memory receipt ${relative}`);
    return Buffer.from(receiptFiles.get(relative));
  };
  runInContext(["captureOwnedA86ResultEvidence", "persistOwnedA86TimingObservation"]
    .map(name => productionFunction(runnerSource, name)).join("\n"), f.context);
  if (f.context.authContext) f.context.authContext.readOwnedAuthTimingObservation = () => ({
    recheck: { callCount: 1, failedCount: 0, durationMs: 2 },
    ps: { callCount: 2, failedCount: 0, durationMs: 1 }, lsof: { callCount: 1, failedCount: 0, durationMs: 0.5 }
  });
  return { ...f, result, receiptFiles, reads, timingControl, publishResult,
    capture: (value = result) => f.context.captureOwnedA86ResultEvidence(f.run, value),
    persistTiming: (baseline, elapsed, profile) => f.context.persistOwnedA86TimingObservation(f.run, baseline, elapsed, profile) };
}

async function prestartOuterFixture(boundary, failure = null, observation = null) {
  const f = parentDiagnosticsFixture(), logs = [], outcome = prestartSuiteOutcome(boundary);
  const primaryCode = ["business-and-cleanup", "after-business-checkpoint"].includes(failure) ? "OWNED_A86_BUSINESS_FIRST" : outcome.notStartedProof.reasonCode;
  const primary = Object.assign(new Error("PRIVATE_PRESTART_FIRST"), { code: primaryCode });
  const cleanup = Object.assign(new Error("PRIVATE_PRESTART_CLEANUP"), { code: "OWNED_A86_CLEANUP_SECOND" });
  const origin = observation?.origin ?? 0;
  let clockMs = origin, invalidClock = false, sourceChanged = false;
  const timing = createTestStageTiming({ clock: () => invalidClock ? NaN : clockMs,
    metadata: { cacheState: "mixed", machine: { platform: "darwin", arch: "arm64", cpuCount: 12, memoryGiB: 24 },
      workload: { testCount: 1, concurrency: 1 } },
    budget: { targetMs: 300000, gracefulDeadlineMs: 900000, cleanupMs: 180000 } });
  if (failure === "missing-proof") outcome.notStartedProof = null;
  if (failure?.startsWith("closure:")) outcome.closure[failure.slice(8)] = false;
  if (failure === "normal-success") outcome.ok = true;
  if (failure === "diagnostics") f.control.writeError = cleanup;
  Object.assign(f.run, {
    save() { f.events.push("save"); if (this.state.expectedBoundary) {
      f.events.push("expected-proof-save"); if (failure === "proof-save") throw cleanup;
    } },
    directory: relative => ({ relative, status: "CREATED" }),
    firstError(code) { this.state.firstError ??= { code }; this.state.business = "FAIL"; this.save(); },
    cleanupFiles() { f.events.push("files-cleanup"); if (failure === "file-cleanup") throw cleanup; this.state.cleanup = "PASS"; },
    seal() { f.events.push("artifacts-seal"); },
    report(options) { clockMs += 2; f.events.push("report"); return { ok: this.state.business === "PASS" && this.state.cleanup === "PASS",
      contract: options.contract, timingBeforePublication: options.timingBeforePublication }; }
  });
  Object.assign(f.context, { Error, began: origin, performance: { now: () => clockMs }, runId: "memory-run", scope: "A227-03", timing,
    preparationArguments: { ownedA86Boundary: boundary },
    sourceBinding: () => [{ path: "memory-source", sha256: (sourceChanged ? "b" : "a").repeat(64) }],
    RunResources: { create: () => f.run }, acquireLayerLease: () => ({ release: () => f.events.push("lease-release") }),
    runtime: { prepareOwnedRuntimeInputs: () => { clockMs += 2; return {}; }, startOwnedRuntime: async () => { clockMs += 3; },
      closeOwnedRuntime: async () => { clockMs += failure === "cleanup-budget" ? 180001 : 5; f.events.push("runtime-close");
        if (failure === "runtime-close") throw cleanup; return { stopped: true }; } },
    authContext: { initializeOwnedAuthParent: async () => ({ paths: { privateDir: "/memory/run/private" } }) },
    executeSuite: async owned => {
      assert.equal(owned.boundary, boundary); f.events.push("suite-enter");
      owned.control.setClosureProbe(() => outcome.closure);
      observation?.onSuite(owned, milliseconds => { clockMs += milliseconds; });
      if (failure !== "normal-success") {
        if (boundary === "before-start-cancel" && failure !== "business-and-cleanup") owned.control.revoke(primary);
        owned.captureFailure(primary);
      }
      if (["suite-cleanup", "business-and-cleanup"].includes(failure)) owned.captureCleanupFailure("suite-restoration", cleanup);
      if (failure === "extra-revoke") owned.control.revoke(cleanup);
      sourceChanged = failure === "source-changed";
      clockMs += failure === "target-budget" ? 300001 : failure === "deadline-budget" ? 900001 : 7;
      invalidClock = failure === "invalid-clock";
      return outcome;
    },
    retainOwnedA86Screenshots() { f.events.push("retain-screenshots"); return []; },
    setTimeout: () => ({ unref() {} }), clearTimeout() {}, process: { on() {}, off() {}, exitCode: null },
    console: { log: value => logs.push(JSON.parse(value)) }
  });
  const t = timingObservationFixture(f);
  if (failure === "timing-publication") t.timingControl.saveError = cleanup;
  t.timingControl.beforeRead = () => { clockMs += 1; };
  runInContext(["assertOwnedSuiteClosure", "createOwnedA86Control", "isOwnedA86NotStartedProof", "assertOwnedA86ExpectedBoundary", "ownedA86ExpectedBoundaryControlPassed",
    "ownedA86ExpectedBoundaryTimingPassed"].map(name => productionFunction(runnerSource, name)).join("\n"), f.context);
  const production = productionFunction(runnerSource, "runOwnedA86"), marker = "  let binding, capability, lease, run, artifacts, targets, suiteResult, result, outcomeError = null;";
  const start = production.indexOf(marker); assert(start > 0); assert.equal(start, production.lastIndexOf(marker));
  runInContext(`async function executeOuter() {\n${production.slice(start, -1)}\n}`, f.context);
  await f.context.executeOuter(); assert.equal(logs.length, 1);
  return { ...f, ...t, summary: logs[0], primary, cleanup, outcome };
}

test("owned prestart continuous outer accepts only restored expected rejection while business remains FAIL", async () => {
  for (const boundary of ["before-start-cancel", "reject-child-binding"]) {
    const f = await prestartOuterFixture(boundary), summary = f.summary;
    assert.equal(summary.ok, true); assert.equal(summary.expectedBoundary, "PASS"); assert.equal(summary.expectedBoundaryVerified, true);
    assert.equal(summary.business, "FAIL"); assert.equal(summary.suitePassed, false); assert.equal(summary.cleanup, "PASS");
    assert.equal(summary.firstError.code, f.primary.code); assert.equal(f.context.process.exitCode, 0);
    assert.equal(summary.timingThroughResultPublication.status, "FAIL");
    assert.deepEqual(summary.timingThroughResultPublication.outcomes, { business: "FAIL", recovery: "PASS", cleanup: "PASS" });
    assert.equal(f.run.state.lease.status, "RELEASED"); assert.equal(f.run.state.expectedBoundary.status, "PROVEN_BEFORE_FILE_CLEANUP");
    assert(!f.events.includes("retain-screenshots"));
    assert.equal(f.run.state.expectedBoundary.business, "FAIL"); assert.equal(f.run.state.expectedBoundary.firstError.code, f.primary.code);
    assert.deepEqual(copy(f.run.state.expectedBoundary.closure), f.outcome.closure);
    assert(f.events.indexOf("diagnostics-write") < f.events.indexOf("runtime-close"));
    assert(f.events.indexOf("expected-proof-save") < f.events.indexOf("artifacts-seal"));
    assert(f.events.indexOf("artifacts-seal") < f.events.indexOf("files-cleanup"));
    assert(f.events.indexOf("files-cleanup") < f.events.indexOf("lease-release"));
    assert.equal(JSON.parse(f.files.get(f.file)).firstFailure.message, f.primary.message);
    assert.equal(JSON.parse(f.receiptFiles.get("result.json")).ok, false, "expected rejection must not rewrite the business result");
    assert(!JSON.stringify(summary).includes("PRIVATE_"));
  }
});

test("owned prestart continuous outer rejects missing recovery extra failures cleanup budgets and invalid timing without masking first error", async () => {
  const failures = ["missing-proof", "normal-success", "suite-cleanup", "business-and-cleanup", "extra-revoke", "source-changed",
    "diagnostics", "proof-save", "runtime-close", "file-cleanup", "target-budget", "deadline-budget", "cleanup-budget", "invalid-clock", "timing-publication",
    ...prestartClosureFields.map(key => `closure:${key}`)];
  for (const boundary of ["before-start-cancel", "reject-child-binding"]) for (const failure of failures) {
    const f = await prestartOuterFixture(boundary, failure), summary = f.summary;
    assert.equal(summary.ok, false, `${boundary}:${failure}`); assert.equal(summary.expectedBoundary, "FAIL", failure);
    assert.notEqual(f.context.process.exitCode, 0, failure);
    if (failure !== "normal-success") {
      assert.equal(summary.business, "FAIL", failure); assert.equal(summary.firstError.code, f.primary.code, failure);
      if (failure !== "diagnostics") assert.equal(JSON.parse(f.files.get(f.file)).firstFailure.message, f.primary.message, failure);
    }
    if (["missing-proof", "suite-cleanup", "business-and-cleanup", "extra-revoke", "source-changed", "diagnostics", "proof-save", "runtime-close", "invalid-clock"].includes(failure)
      || failure.startsWith("closure:")) {
      assert.equal(summary.cleanup, "CLEANUP_PENDING", failure);
      assert(!f.events.includes("files-cleanup"), failure); assert(!f.events.includes("lease-release"), failure);
    }
    if (failure === "business-and-cleanup") {
      const diagnostic = JSON.parse(f.files.get(f.file));
      assert.equal(diagnostic.firstFailure.message, f.primary.message);
      assert.equal(diagnostic.cleanupFailures[0].error.message, f.cleanup.message);
      assert.equal(diagnostic.cleanupFailures[0].operation, "suite-restoration");
    }
    if (failure.endsWith("-budget")) {
      const budgets = summary.timingThroughResultPublication?.budgetEvaluation;
      assert(Object.values(budgets).some(row => row.status === "EXCEEDED"), failure);
    }
    assert(!JSON.stringify(summary).includes("PRIVATE_"));
  }
});

test("owned integration outer milestones and first business time retain their first shared-origin observations through later failure", async () => {
  const names = ["entered", "preflightComplete", "childWaitStarted", "childWaitComplete", "postflightStarted", "postflightComplete", "completed"];
  const expected = { entered: 7, preflightComplete: 9, childWaitStarted: 11, childWaitComplete: 17,
    postflightStarted: 19, postflightComplete: 21, completed: 23 };
  for (const failedAfterMarker of [false, true]) {
    const visited = failedAfterMarker ? names.slice(0, 4) : names;
    const f = await prestartOuterFixture(null, failedAfterMarker ? "after-business-checkpoint" : "normal-success", {
      origin: 1000,
      onSuite(owned, advance) {
        for (const name of visited) {
          advance(2); owned.recordSuiteMilestone(name);
          if (name === "childWaitStarted") {
            advance(2); owned.recordFirstBusinessResult();
            advance(2); owned.recordFirstBusinessResult();
          }
        }
        advance(3);
        for (const name of visited) owned.recordSuiteMilestone(name);
        owned.recordSuiteMilestone("unknown"); owned.recordFirstBusinessResult();
      }
    });
    const observation = f.run.state.ownedTimingObservation, profile = observation.workProfile;
    const expectedMilestones = Object.fromEntries(names.map(name => [name, visited.includes(name) ? expected[name] : null]));
    assert.equal(profile.milestoneOrigin, "OWNED_OWNER_ENTRY");
    assert.deepEqual(copy(profile.suiteMilestonesMs), expectedMilestones);
    assert.equal(Object.hasOwn(profile.suiteMilestonesMs, "unknown"), false);
    assert.equal(profile.firstBusinessResultMs, 13);
    assert.equal(observation.timing.firstMeaningfulResultMs, 13, "suite completion or a later error cannot replace the marker time");
    assert(observation.timing.stages.execution.durationMs > 13);
    assert.deepEqual(copy(observation.timing.instrumentationErrors), []);
    assert.deepEqual(f.summary.errors, []);
    assert.deepEqual(JSON.parse(f.receiptFiles.get("resources.json")).ownedTimingObservation.workProfile, copy(profile));
    assert.equal(f.summary.ok, !failedAfterMarker); assert.equal(f.summary.business, failedAfterMarker ? "FAIL" : "PASS");
    assert.equal(observation.timing.outcomes.business, failedAfterMarker ? "FAIL" : "PASS");
    assert.deepEqual(f.summary.firstError, failedAfterMarker ? { code: "OWNED_A86_BUSINESS_FIRST" } : null);
    if (failedAfterMarker) {
      assert.equal(JSON.parse(f.files.get(f.file)).firstFailure.message, f.primary.message);
      assert.equal(JSON.parse(f.receiptFiles.get("result.json")).ok, false);
    }
  }
  const unobserved = await prestartOuterFixture(null, "normal-success"), profile = unobserved.run.state.ownedTimingObservation.workProfile;
  assert.deepEqual(copy(profile.suiteMilestonesMs), Object.fromEntries(names.map(name => [name, null])));
  assert.equal(profile.firstBusinessResultMs, null);
});

test("owned prestart timing acceptance keeps FAIL business but requires valid finished recovery cleanup and all budgets", () => {
  let clockMs = 0;
  const timing = createTestStageTiming({ clock: () => clockMs, budget: { targetMs: 100, gracefulDeadlineMs: 200, cleanupMs: 50 } });
  timing.startStage("execution"); clockMs = 10; timing.endStage("execution");
  timing.startStage("cleanup"); clockMs = 20; timing.endStage("cleanup");
  timing.recordOutcome("business", "FAIL"); timing.recordOutcome("recovery", "PASS"); timing.recordOutcome("cleanup", "PASS");
  const elapsed = timing.finish(), context = createContext({});
  runInContext(productionFunction(runnerSource, "ownedA86ExpectedBoundaryTimingPassed"), context);
  assert.equal(context.ownedA86ExpectedBoundaryTimingPassed(elapsed), true);
  const mutations = [value => { value.state = "RUNNING"; }, value => { value.status = "PASS"; }, value => { value.timingValid = false; },
    value => { value.instrumentationErrors.push("TIMING_CLOCK_REGRESSED"); }, value => { value.activeStage = "cleanup"; },
    value => { value.totalMs = null; }, value => { value.totalMs = -1; }, value => { value.totalMs = NaN; },
    value => { value.outcomes.business = "PASS"; }, value => { value.outcomes.cleanup = "FAIL"; },
    value => { value.outcomes.recovery = "NOT_REQUIRED"; }, value => { value.outcomes.recovery = "FAIL"; }];
  for (const key of ["target", "gracefulDeadline", "cleanup"]) for (const status of ["EXCEEDED", "NOT_CONFIGURED", "UNOBSERVED", "IN_PROGRESS", "NOT_APPLICABLE"])
    mutations.push(value => { value.budgetEvaluation[key].status = status; });
  for (const mutate of mutations) { const value = copy(elapsed); mutate(value); assert.equal(context.ownedA86ExpectedBoundaryTimingPassed(value), false); }
});

test("owned integration timing capture binds exact result bytes hash and owner before accepting publication", () => {
  const f = timingObservationFixture(), original = Buffer.from(f.receiptFiles.get("result.json"));
  assert.deepEqual(copy(f.capture()), { relative: "result.json", bytes: original.length,
    sha256: createHash("sha256").update(original).digest("hex") });
  assert(original.length > original.toString("utf8").length, "the baseline counts UTF-8 bytes, not characters");
  assert.deepEqual(f.events, ["root-proof", ["evidence-read", "result.json"]]);
  assert(f.receiptFiles.get("result.json").equals(original));
  for (const invalid of [null, { ...f.result, owner: "A226" }, { ...f.result, runId: "other-run" },
    { ...f.result, root: "/memory/other" }]) {
    const g = timingObservationFixture(); g.publishResult(invalid);
    assert.throws(() => g.capture(invalid), /OWNED_A86_RESULT_OWNER_CHANGED/);
    assert.deepEqual(g.events, ["root-proof"], "cross-run receipts are refused before reading");
  }
  for (const bytes of [Buffer.from(JSON.stringify(f.result)), Buffer.concat([original, Buffer.from(" ")]),
    Buffer.from(JSON.stringify({ ...f.result, ok: false }, null, 2) + "\n")]) {
    const g = timingObservationFixture(); g.receiptFiles.set("result.json", bytes);
    assert.throws(() => g.capture(), /OWNED_A86_RESULT_PUBLICATION_CHANGED/);
  }
  const unreadable = timingObservationFixture(), readError = new Error("memory result read failed");
  unreadable.timingControl.beforeRead = () => { throw readError; };
  assert.throws(() => unreadable.capture(), error => error === readError);
  const changedRoot = timingObservationFixture(), rootError = new Error("memory result root changed");
  changedRoot.control.rootError = rootError;
  assert.throws(() => changedRoot.capture(), error => error === rootError);
  assert.equal(changedRoot.reads.size, 0);
});

test("owned integration timing observation retains finished copied timing with fixed measurement boundaries", () => {
  let clockMs = 0;
  const timing = createTestStageTiming({ clock: () => clockMs,
    metadata: { cacheState: "mixed", machine: { platform: "darwin", arch: "arm64", cpuCount: 12, memoryGiB: 24 },
      workload: { testCount: 1, concurrency: 1 } },
    budget: { targetMs: 1000, gracefulDeadlineMs: 2000, cleanupMs: 100 } });
  timing.startStage("setup"); clockMs = 5; timing.endStage("setup");
  timing.startStage("execution"); clockMs = 17; timing.markFirstMeaningfulResult(); timing.endStage("execution");
  timing.startStage("cleanup"); clockMs = 20; timing.endStage("cleanup");
  timing.startStage("reporting");
  const f = timingObservationFixture();
  clockMs += 2; // The simulated base report publication belongs in reporting.
  f.timingControl.beforeRead = () => { clockMs += 4; };
  const baseline = f.capture();
  timing.endStage("reporting");
  timing.recordOutcome("business", "PASS"); timing.recordOutcome("recovery", "NOT_REQUIRED"); timing.recordOutcome("cleanup", "PASS");
  const elapsed = timing.finish();
  const profile = { scope: "PARENT_PROCESS_ONLY", durations: "INCLUSIVE_DO_NOT_SUM_WITH_STAGE_TOTALS",
    integrity: { assertBaseline: { callCount: 2, failedCount: 0, durationMs: 4 } },
    ownedAuth: { recheck: { callCount: 1, failedCount: 0, durationMs: 3 } } };
  f.timingControl.afterSave = () => { clockMs += 100; };
  f.timingControl.beforeRead = () => { clockMs += 7; };
  const original = Buffer.from(f.receiptFiles.get("result.json")), expected = {
    version: 1, observationalOnly: true, eligibleForMeasurement: false,
    runId: "memory-run", scope: "A227-03", baseResult: copy(baseline),
    boundary: { start: "OWNED_TIMER_CONSTRUCTION", end: "TIMING_FINISH_AFTER_BASE_RESULT_READBACK",
      excludedTail: ["OBSERVATION_SAVE_AND_READBACK", "TERMINAL_OUTPUT", "INDEPENDENT_ACCEPTANCE"],
      unresolved: ["NODE_STARTUP_AND_ENTRY_PREPARATION", "PRE_TIMER_DYNAMIC_IMPORTS", "BUILD_WITHIN_SETUP", "RECOVERY_WITHIN_EXECUTION"] },
    timing: copy(elapsed), workProfile: copy(profile)
  };
  f.events.length = 0;
  assert.equal(f.persistTiming(baseline, elapsed, profile), true);
  assert.deepEqual(copy(f.run.state.ownedTimingObservation), expected);
  assert.deepEqual(JSON.parse(f.receiptFiles.get("resources.json")).ownedTimingObservation, expected);
  assert.equal(elapsed.totalMs, 26); assert.equal(elapsed.automatedMs, 26);
  assert.equal(elapsed.firstMeaningfulResultMs, 17); assert.equal(elapsed.stages.reporting.durationMs, 6);
  assert.equal(elapsed.budgetEvaluation.target.status, "WITHIN_BUDGET");
  assert.equal(elapsed.metadata.workload.testCount, 1);
  assert.equal(clockMs, 140, "observation save and readback advance the clock without changing the finished 26 ms interval");
  assert.deepEqual(f.events, ["root-proof", "timing-save", "save", ["evidence-read", "resources.json"],
    ["evidence-read", "result.json"], "root-proof"]);
  elapsed.stages.reporting.durationMs = 999; elapsed.outcomes.business = "FAIL";
  profile.integrity.assertBaseline.durationMs = 999;
  baseline.bytes++; baseline.sha256 = "f".repeat(64);
  assert.deepEqual(copy(f.run.state.ownedTimingObservation), expected, "caller mutations cannot rewrite the retained observation");
  assert(f.receiptFiles.get("result.json").equals(original), "the provisional base result is never rewritten");
  assert.equal(JSON.parse(original).timingBeforePublication.state, "RUNNING");
});

test("owned integration timing observation refuses unfinished timing and invalid result baselines before save", () => {
  const valid = timingObservationFixture().capture();
  const cases = [
    ...[null, {}, { state: "RUNNING" }, { state: "INCOMPLETE" }, { state: "finished" }]
      .map(elapsed => ({ baseline: valid, elapsed })),
    ...[null, {}, { ...valid, relative: "resources.json" }, { ...valid, relative: "../result.json" },
      { ...valid, bytes: 0 }, { ...valid, bytes: -1 }, { ...valid, bytes: 1.5 },
      { ...valid, bytes: Number.MAX_SAFE_INTEGER + 1 }, { ...valid, bytes: "1" },
      { ...valid, sha256: "" }, { ...valid, sha256: "a".repeat(63) },
      { ...valid, sha256: "A".repeat(64) }, { ...valid, sha256: "g".repeat(64) }]
      .map(baseline => ({ baseline, elapsed: { state: "FINISHED", status: "PASS" } }))
  ];
  for (const { baseline, elapsed } of cases) {
    const f = timingObservationFixture();
    assert.throws(() => f.persistTiming(baseline, elapsed), /OWNED_A86_TIMING_OBSERVATION_INVALID/);
    assert.equal(f.run.state.ownedTimingObservation, undefined);
    assert.deepEqual(f.events, ["root-proof"]); assert.equal(f.receiptFiles.size, 1);
  }
});

test("owned integration timing observation rejects save readback tampering and result drift", () => {
  const elapsed = { state: "FINISHED", status: "PASS" };
  for (const failure of ["save", "resources-read", "result-read"]) {
    const f = timingObservationFixture(), baseline = f.capture(), error = new Error(`memory ${failure} failed`);
    if (failure === "save") f.timingControl.saveError = error;
    else f.timingControl.beforeRead = relative => { if (relative === `${failure.split("-")[0]}.json`) throw error; };
    assert.throws(() => f.persistTiming(baseline, elapsed), observed => observed === error);
    assert.equal(f.reads.get("resources.json") ?? 0, failure === "save" ? 0 : 1);
    assert.equal(f.reads.get("result.json"), failure === "result-read" ? 2 : 1);
  }
  for (const change of [saved => { saved.ownedTimingObservation.eligibleForMeasurement = true; },
    saved => { delete saved.ownedTimingObservation; }, saved => { saved.owner = "A226"; },
    saved => { saved.runId = "other-run"; }, saved => { saved.root = "/memory/other"; },
    saved => { saved.cleanup = "PASS"; }, saved => { saved.resources[0].identity.inode++; }]) {
    const f = timingObservationFixture(), baseline = f.capture();
    f.timingControl.afterSave = files => {
      const saved = JSON.parse(files.get("resources.json")); change(saved);
      files.set("resources.json", Buffer.from(JSON.stringify(saved, null, 2) + "\n"));
    };
    assert.throws(() => f.persistTiming(baseline, elapsed), /OWNED_A86_TIMING_OBSERVATION_CHANGED/);
  }
  const rewritten = timingObservationFixture(), rewrittenBaseline = rewritten.capture();
  rewritten.timingControl.afterSave = files => {
    rewritten.run.state.cleanup = "PASS";
    files.set("resources.json", Buffer.from(JSON.stringify(rewritten.run.state, null, 2) + "\n"));
  };
  assert.throws(() => rewritten.persistTiming(rewrittenBaseline, elapsed), /OWNED_A86_TIMING_OBSERVATION_CHANGED/,
    "the entire expected receipt is fixed before save, including non-observation fields");
  for (const sameLength of [false, true]) {
    const f = timingObservationFixture(), baseline = f.capture();
    f.timingControl.afterSave = files => {
      const bytes = Buffer.from(files.get("result.json"));
      if (sameLength) bytes[0] ^= 1;
      files.set("result.json", sameLength ? bytes : Buffer.concat([bytes, Buffer.from(" ")]));
    };
    assert.throws(() => f.persistTiming(baseline, elapsed), /OWNED_A86_TIMING_OBSERVATION_CHANGED/);
  }
  const changedRoot = timingObservationFixture(), baseline = changedRoot.capture(), rootError = new Error("memory root changed after save");
  changedRoot.timingControl.afterSave = () => { changedRoot.control.rootError = rootError; };
  assert.throws(() => changedRoot.persistTiming(baseline, elapsed), error => error === rootError);
});

test("owned integration suite outcome retains only copied observational identities without changing closure", () => {
  const privateFields = { token: "PRIVATE_TOKEN", secret: "PRIVATE_SECRET", rawSql: "PRIVATE_SQL",
    command: "PRIVATE_COMMAND", path: "/PRIVATE_PATH" };
  const member = { pid: 502, parentPidAtProof: 401, pgidAtProof: 502,
    lstart: "Mon Oct 26 00:00:00 2026", commandFingerprint: "a".repeat(64), ...privateFields };
  const invocation = { available: true, bytes: 123, sha256: "b".repeat(64), sealed: true, partial: false, ...privateFields };
  const closure = { childProcessGroupClosed: false }, closureError = new Error("memory closure unavailable");
  let failClosure = false;
  const context = createContext({ results: [{}], scripts: ["scripts/a86-other-stock-in-regression.mjs"],
    suiteIdentity: { cleanup: { ok: true, closed: true } }, postflight: { ok: true },
    setupError: "", executionIntegrityComplete: true, secretScan: { ok: true }, terminationSignal: null,
    runId: "memory-suite", executionBaseline: { rootDigest: "c".repeat(64), ...privateFields },
    lastChild: { child: { pid: 502 }, childScript: "scripts/a86-other-stock-in-regression.mjs",
      childProcessFingerprint: "d".repeat(64), childProcessLedger: [member], invocationEvidence: invocation, ...privateFields },
    ownedClosureProof() { if (failClosure) throw closureError; return closure; } });
  runInContext(productionFunction(runnerSource, "ownedSuiteResult"), context);
  const result = context.ownedSuiteResult(false), expected = {
    version: 1, observationalOnly: true, suiteRunId: "memory-suite", sourceRootDigest: "c".repeat(64),
    child: { pid: 502, script: "scripts/a86-other-stock-in-regression.mjs", processFingerprint: "d".repeat(64),
      processes: [{ pid: 502, parentPidAtProof: 401, pgidAtProof: 502,
        lstart: "Mon Oct 26 00:00:00 2026", commandFingerprint: "a".repeat(64) }],
      invocation: { available: true, bytes: 123, sha256: "b".repeat(64), sealed: true, partial: false } }
  };
  assert.deepEqual(copy(result.observation), expected);
  assert.equal(result.infrastructurePassed, true); assert.equal(result.notStartedProof, null);
  assert.equal(result.ok, false); assert.equal(result.total, 1); assert.equal(result.expectedTotal, 1);
  assert.equal(result.closure, closure); assert.equal(result.closure.childProcessGroupClosed, false);
  assert(!JSON.stringify(result).includes("PRIVATE_"));
  member.pid = 999; invocation.sha256 = "e".repeat(64); context.lastChild.childProcessLedger.push({ ...member });
  assert.deepEqual(copy(result.observation), expected, "later ledger changes cannot rewrite retained evidence");
  context.lastChild.invocationEvidence = { ...invocation, sealed: false, partial: true };
  const incomplete = context.ownedSuiteResult();
  assert.deepEqual(copy(incomplete.observation.child.invocation), { available: true,
    bytes: 123, sha256: "e".repeat(64), sealed: false, partial: true });
  assert.equal(incomplete.ok, false); assert.equal(incomplete.closure, closure);
  const proof = prestartSuiteOutcome().notStartedProof;
  context.lastChild.notStartedProof = proof; context.lastChild.observedProcessIdentities = [copy(member)];
  const retainedProof = context.ownedSuiteResult().notStartedProof;
  assert.deepEqual(copy(retainedProof), proof); assert.notEqual(retainedProof, proof);
  proof.ackAbsent = false; assert.equal(retainedProof.ackAbsent, true);
  for (const [key, invalid] of [["setupError", "memory failure"], ["executionIntegrityComplete", false], ["secretScan", { ok: false }], ["terminationSignal", "SIGTERM"]]) {
    const before = context[key]; context[key] = invalid;
    assert.equal(context.ownedSuiteResult().infrastructurePassed, false, key); context[key] = before;
  }
  context.lastChild.invocationEvidence = { available: false, ...privateFields };
  assert.deepEqual(copy(context.ownedSuiteResult().observation.child.invocation), { available: false });
  context.lastChild = null; context.results = [];
  const empty = context.ownedSuiteResult();
  assert.equal(empty.observation.child, null); assert.equal(empty.total, 0); assert.equal(empty.ok, false);
  assert.equal(empty.closure, closure);
  failClosure = true;
  assert.throws(() => context.ownedSuiteResult(true), error => error === closureError);
});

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
      timing: { startStage: stage => f.events.push(["stage", stage]), endStage() {}, markFirstMeaningfulResult() {}, snapshot: () => ({}), recordOutcome() {}, finish: () => ({ state: "FINISHED", status: "FAIL" }) },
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
    timingObservationFixture(f);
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

test("owned integration parent outer saves suite outcome before cleanup and preserves finally on save failure", async () => {
  const production = productionFunction(runnerSource, "runOwnedA86");
  const marker = "  let binding, capability, lease, run, artifacts, targets, suiteResult, result, outcomeError = null;";
  const start = production.indexOf(marker); assert(start > 0); assert.equal(start, production.lastIndexOf(marker));
  for (const saveFails of [false, true]) {
    const f = parentDiagnosticsFixture(), logs = [], saved = [];
    const outcome = { ok: true, suiteIdentityClosed: true, postflightPassed: true,
      observation: { observationalOnly: true, child: null } };
    let outcomeAttempted = false;
    Object.assign(f.run, {
      save() {
        if (this.state.ownedSuiteOutcome && !outcomeAttempted) {
          outcomeAttempted = true; f.events.push("outcome-save");
          assert.equal(this.state.business, "NOT_RUN", "evidence is saved before business acceptance");
          if (saveFails) throw Object.assign(new Error("PRIVATE_OUTCOME_SAVE"), { code: "OWNED_A86_RECEIPT_FAILED" });
          saved.push(copy(this.state.ownedSuiteOutcome));
        }
        f.events.push("save");
      },
      directory: relative => ({ relative, status: "CREATED" }),
      firstError(code) { f.events.push(["first-error", code]); this.state.business = "FAIL"; },
      cleanupFiles() { f.events.push("files-cleanup"); this.state.cleanup = "PASS"; },
      seal() { f.events.push("artifacts-seal"); },
      report() { f.events.push("report"); return { ok: this.state.business === "PASS" && this.state.cleanup === "PASS" }; }
    });
    Object.assign(f.context, { Error, began: 0, performance: { now: () => 1 }, runId: "memory-run", scope: "A227-03",
      sourceBinding: () => [{ path: "memory-source", sha256: "a".repeat(64) }],
      timing: { startStage: stage => f.events.push(["stage", stage]), endStage() {}, markFirstMeaningfulResult() {},
        snapshot: () => ({}), recordOutcome() {}, finish: () => ({ state: "FINISHED", status: "PASS" }) },
      RunResources: { create: () => f.run }, acquireLayerLease: () => ({ release: () => f.events.push("lease-release") }),
      runtime: { prepareOwnedRuntimeInputs: () => ({}), startOwnedRuntime: async () => {}, closeOwnedRuntime: async observed => {
        assert.equal(observed, f.run); f.events.push("runtime-close"); return { stopped: true };
      } },
      authContext: { initializeOwnedAuthParent: async () => ({ paths: { privateDir: "/memory/run/private" } }) },
      executeSuite: async () => { f.events.push("suite-return"); return outcome; },
      retainOwnedA86Screenshots() { assert.equal(saveFails, false); f.events.push("retain-screenshots"); return []; },
      setTimeout: () => ({ unref() {} }), clearTimeout() {}, process: { on() {}, off() {}, exitCode: null },
      console: { log: value => logs.push(JSON.parse(value)) }
    });
    timingObservationFixture(f);
    runInContext(["assertOwnedSuiteClosure", "createOwnedA86Control"].map(name => productionFunction(runnerSource, name)).join("\n"), f.context);
    runInContext(`async function executeOuter() {\n${production.slice(start, -1)}\n}`, f.context);
    await f.context.executeOuter();
    assert.equal(f.run.state.ownedSuiteOutcome, outcome);
    assert(f.events.indexOf("suite-return") < f.events.indexOf("outcome-save"));
    assert(f.events.indexOf("outcome-save") < f.events.indexOf("diagnostics-write"));
    assert(f.events.indexOf("diagnostics-write") < f.events.indexOf("runtime-close"));
    assert(f.events.indexOf("runtime-close") < f.events.indexOf("report"));
    assert.deepEqual(saved, saveFails ? [] : [outcome]);
    assert.equal(logs.length, 1); assert.equal(logs[0].ok, !saveFails);
    assert.equal(f.context.process.exitCode, saveFails ? 2 : 0);
    assert.equal(f.events.includes("files-cleanup"), !saveFails);
    assert.equal(f.events.includes("lease-release"), !saveFails);
    if (saveFails) {
      assert.equal(f.run.state.business, "FAIL"); assert.equal(f.run.state.cleanup, "CLEANUP_PENDING");
      assert.equal(f.run.state.evidenceRetention.status, "REVIEW_REQUIRED");
      assert.deepEqual(logs[0].firstError, { code: "OWNED_A86_RECEIPT_FAILED" });
      assert.equal(JSON.parse(f.files.get(f.file)).firstFailure.message, "PRIVATE_OUTCOME_SAVE");
      assert(!JSON.stringify(logs).includes("PRIVATE_"));
    }
  }
});

test("owned integration parent outer publishes timing only after capture and finish while preserving publication failures", async () => {
  const production = productionFunction(runnerSource, "runOwnedA86");
  const marker = "  let binding, capability, lease, run, artifacts, targets, suiteResult, result, outcomeError = null;";
  const start = production.indexOf(marker); assert(start > 0); assert.equal(start, production.lastIndexOf(marker));
  for (const failure of [null, "base-read", "observation-save", "resources-read", "result-read", "observation-tamper", "base-drift"]) {
    for (const primaryFails of [false, true]) {
      const f = parentDiagnosticsFixture(), logs = [], outcomes = {};
      const primary = Object.assign(new Error("PRIVATE_BUSINESS_FIRST"), { code: "OWNED_BUSINESS_FIRST" });
      const later = new Error(`PRIVATE_PUBLICATION_${failure}`);
      Object.assign(f.run, {
        directory: relative => ({ relative, status: "CREATED" }),
        firstError(code) { this.state.firstError ??= { code }; this.state.business = "FAIL"; this.save(); },
        cleanupFiles() { f.events.push("files-cleanup"); this.state.cleanup = "PASS"; },
        seal() { f.events.push("artifacts-seal"); },
        report(options) {
          f.events.push("report");
          return { ok: this.state.business === "PASS" && this.state.cleanup === "PASS",
            timingBeforePublication: options.timingBeforePublication };
        }
      });
      Object.assign(f.context, { Error, began: 0, performance: { now: () => 1 }, runId: "memory-run", scope: "A227-03",
        sourceBinding: () => [{ path: "memory-source", sha256: "a".repeat(64) }],
        timing: { startStage: stage => f.events.push(["stage-start", stage]),
          endStage: stage => f.events.push(["stage-end", stage]), markFirstMeaningfulResult() {},
          snapshot: () => ({ state: "RUNNING", status: "INCOMPLETE" }),
          recordOutcome: (kind, status) => { outcomes[kind] = status; },
          finish() { f.events.push("timing-finish"); return { state: "FINISHED",
            status: Object.values(outcomes).includes("FAIL") ? "FAIL" : "PASS", outcomes: copy(outcomes) }; } },
        RunResources: { create: () => f.run }, acquireLayerLease: () => ({ release: () => f.events.push("lease-release") }),
        runtime: { prepareOwnedRuntimeInputs: () => ({}), startOwnedRuntime: async () => {},
          closeOwnedRuntime: async () => { f.events.push("runtime-close"); return { stopped: true }; } },
        authContext: { initializeOwnedAuthParent: async () => ({ paths: { privateDir: "/memory/run/private" } }) },
        executeSuite: async owned => {
          if (primaryFails) { owned.captureFailure(primary); throw primary; }
          return { ok: true, suiteIdentityClosed: true, postflightPassed: true };
        },
        retainOwnedA86Screenshots: () => [], setTimeout: () => ({ unref() {} }), clearTimeout() {},
        process: { on() {}, off() {}, exitCode: null }, console: { log: value => logs.push(JSON.parse(value)) }
      });
      const t = timingObservationFixture(f);
      const capture = f.context.captureOwnedA86ResultEvidence, persist = f.context.persistOwnedA86TimingObservation;
      f.context.captureOwnedA86ResultEvidence = (...args) => { f.events.push("result-capture"); return capture(...args); };
      f.context.persistOwnedA86TimingObservation = (...args) => { f.events.push("timing-persist"); return persist(...args); };
      if (failure === "observation-save") t.timingControl.saveError = later;
      t.timingControl.beforeRead = (relative, count) => {
        if (failure === "base-read" && relative === "result.json" && count === 1
          || failure === "resources-read" && relative === "resources.json"
          || failure === "result-read" && relative === "result.json" && count === 2) throw later;
      };
      t.timingControl.afterSave = files => {
        if (failure === "observation-tamper") {
          const saved = JSON.parse(files.get("resources.json")); saved.ownedTimingObservation.eligibleForMeasurement = true;
          files.set("resources.json", Buffer.from(JSON.stringify(saved, null, 2) + "\n"));
        }
        if (failure === "base-drift") files.set("result.json", Buffer.concat([files.get("result.json"), Buffer.from(" ")]));
      };
      runInContext(["assertOwnedSuiteClosure", "createOwnedA86Control"].map(name => productionFunction(runnerSource, name)).join("\n"), f.context);
      runInContext(`async function executeOuter() {\n${production.slice(start, -1)}\n}`, f.context);
      await f.context.executeOuter();
      assert.equal(logs.length, 1);
      const summary = logs[0], expectedFailure = failure === "base-read" ? "OWNED_A86_REPORT_FAILED" : "OWNED_A86_TIMING_PUBLICATION_FAILED";
      assert(f.events.indexOf("report") < f.events.indexOf("result-capture"));
      assert(f.events.indexOf("result-capture") < f.events.indexOf("timing-finish"));
      const reportingEnded = f.events.findIndex(event => Array.isArray(event) && event[0] === "stage-end" && event[1] === "reporting");
      assert(reportingEnded > f.events.indexOf("result-capture") && reportingEnded < f.events.indexOf("timing-finish"));
      assert.equal(f.events.includes("timing-persist"), failure !== "base-read");
      if (failure !== "base-read") assert(f.events.indexOf("timing-finish") < f.events.indexOf("timing-persist"));
      assert.equal(summary.ok, !failure && !primaryFails);
      assert.equal(summary.timingObservationPublished, !failure);
      assert.equal(f.context.process.exitCode, failure || primaryFails ? 2 : 0);
      assert.equal(summary.cleanup, failure || primaryFails ? "CLEANUP_PENDING" : "PASS");
      assert.deepEqual(summary.firstError, primaryFails ? { code: "OWNED_BUSINESS_FIRST" } : failure ? { code: expectedFailure } : null);
      if (failure) {
        const operation = failure === "base-read" ? "base-result-publication" : "timing-publication";
        assert(summary.errors.some(row => row.operation === operation && row.code === expectedFailure));
        assert(f.run.state.recoveryErrors.some(row => row.operation === operation && row.code === expectedFailure));
        assert.equal(f.run.state.ownedTimingObservation, undefined);
        assert.equal(JSON.parse(t.receiptFiles.get("resources.json")).ownedTimingObservation, undefined,
          "the failed observation is removed from the final resource receipt");
      }
      const base = JSON.parse(t.receiptFiles.get("result.json"));
      assert.equal(base.ok, !primaryFails, "the earlier base result remains provisional even after publication fails");
      assert.deepEqual(base.timingBeforePublication, { state: "RUNNING", status: "INCOMPLETE" });
      if (primaryFails) {
        assert.deepEqual(f.run.state.firstError, { code: "OWNED_BUSINESS_FIRST" });
        assert.equal(JSON.parse(f.files.get(f.file)).firstFailure.message, primary.message);
      } else if (failure && failure !== "base-read") {
        assert.equal(summary.timingThroughResultPublication.status, "PASS",
          "even a finished PASS timer and successful base result cannot mask a failed observation publication");
      }
      assert(!JSON.stringify(summary).includes("PRIVATE_"));
    }
  }
});

function childCompletionFixture({ writeFails = false, boundary = null, script = "scripts/a86-other-stock-in-regression.mjs" } = {}) {
  const start = runnerSource.indexOf('      let stdout = "";');
  const end = runnerSource.indexOf("      const scheduleSecretDescriptorFailure =", start);
  const closeTimerStart = runnerSource.indexOf("      const scheduleChildCloseFailure =", end);
  const closeTimerEnd = runnerSource.indexOf("      const scheduleDockerWatchdogAckFailure =", closeTimerStart);
  const eventsStart = runnerSource.indexOf('      child.stdout.on("data",', end);
  const eventsEnd = runnerSource.indexOf("      Promise.resolve(onChild(handle)).then(() => {", eventsStart);
  assert(start >= 0 && end > start && closeTimerStart > end && closeTimerEnd > closeTimerStart && eventsStart > closeTimerEnd && eventsEnd > eventsStart);
  const production = `${productionFunction(runnerSource, "isOwnedA86BusinessCheckpoint")}\n${runnerSource.slice(start, end)}\n${runnerSource.slice(closeTimerStart, closeTimerEnd)}\n${runnerSource.slice(eventsStart, eventsEnd)}`;
    const child = new EventEmitter(), saved = [], results = [], calls = [], timers = [];
    child.stdout = new EventEmitter(); child.stderr = new EventEmitter(); child.stdin = new EventEmitter(); child.stdio = [];
    child.stdout.destroy = () => calls.push("stdout-destroy"); child.stderr.destroy = () => calls.push("stderr-destroy");
    for (const fd of [3, 6, 7, 9]) { child.stdio[fd] = new EventEmitter(); child.stdio[fd].destroy = () => calls.push(["destroy", fd]); }
    const report = { ok: true, error: "", values: new Set(["PRIVATE_COMPLETION_SECRET"]) };
    const handle = { outputDescriptorsClosed: false, closeParentWatchdogControl: () => calls.push("fd6-close"),
      closeDockerWatchdogOwnerControl: () => calls.push("fd9-close") };
    const context = createContext({ Error, Buffer, child, handle, script, processOwnershipComplete: true, setupError: "",
      RegressionSecretFrameCollector: class {
        push() {} fail(message) { report.ok = false; report.error = message; } finish() { return report; }
      },
      ownedContext: { boundary, recordChildOutput(value) { if (writeFails) throw new Error("memory private output unavailable"); saved.push(copy(value)); },
        control: { revoke() { assert.fail("completion events must not open a new start-gate failure"); } } },
      resolve: value => results.push(copy(value)), clearTimeout() {}, childDescriptorCloseGraceMs: 10,
      setTimeout(callback) { timers.push(callback); return {}; },
      scheduleSecretDescriptorFailure: () => calls.push("secret-deadline"),
      scheduleDockerWatchdogAckFailure: () => calls.push("ack-deadline")
    });
    runInContext(production, context);
    return { child, saved, results, calls, timers, handle, context,
      closeStreams() { child.stdio[3].emit("close"); child.stdio[7].emit("close"); } };
}

test("owned integration parent child completion retains raw events and closure failures without secret payloads", () => {
  const fixture = childCompletionFixture;
  const expectedKeys = ["finishStatus", "exitObserved", "exitStatus", "exitSignal", "closeObserved", "closeStatus", "closeSignal",
    "childCloseForced", "secretStreamClosed", "secretReportOk", "secretReportComplete", "secretReportError",
    "dockerWatchdogAckClosed", "dockerWatchdogAckComplete", "dockerWatchdogAckError", "forcedCloseMessage",
    "secretStreamEnded", "dockerWatchdogAckEnded", "channelError", "failureCode"].sort();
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
    assert.equal(f.handle.completion.secretStreamEnded, false); assert.equal(f.handle.completion.dockerWatchdogAckEnded, false,
      "close events alone cannot claim a natural EOF");
    assert.equal(f.handle.completion.channelError, ackFails);
    for (const key of ["secretStreamEnded", "dockerWatchdogAckEnded", "channelError", "failureCode"])
      assert.equal(completion[key], f.handle.completion[key], key);
    assert.equal(completion.failureCode, null);
    assert.deepEqual(f.results[0].sensitiveValues, ["PRIVATE_COMPLETION_SECRET"]);
    assert.equal(f.results[0].dockerWatchdogAckPayload, "PRIVATE_COMPLETION_ACK_PAYLOAD");
    f.child.emit("close", 0, null); assert.equal(f.saved.length, 1, "finish remains one-shot");
  }
  const natural = fixture(); natural.child.stderr.emit("data", Buffer.from("Error: OWNED_AUTH_CONTEXT_UNPROVEN\n"));
  natural.child.emit("exit", 1, null); natural.child.stdio[3].emit("end"); natural.child.stdio[7].emit("end");
  natural.closeStreams(); natural.child.emit("close", 1, null);
  assert.equal(natural.handle.completion.secretStreamEnded, true); assert.equal(natural.handle.completion.dockerWatchdogAckEnded, true);
  assert.equal(natural.handle.completion.channelError, false); assert.equal(natural.handle.completion.failureCode, "OWNED_AUTH_CONTEXT_UNPROVEN");
  assert.equal(natural.saved[0].completion.secretStreamEnded, true); assert.equal(natural.saved[0].completion.dockerWatchdogAckEnded, true);
  assert.equal(natural.saved[0].completion.channelError, false); assert.equal(natural.saved[0].completion.failureCode, "OWNED_AUTH_CONTEXT_UNPROVEN");
  const channelError = fixture({ boundary: "before-start-cancel" }); channelError.child.stdio[3].emit("error", new Error("memory FD3 error"));
  channelError.child.emit("exit", 1, null); channelError.closeStreams(); channelError.child.emit("close", 1, null);
  assert.equal(channelError.handle.completion.channelError, true); assert.equal(channelError.handle.completion.secretReportComplete, false);
  assert.equal(channelError.saved[0].completion.channelError, true);
  for (const selected of ["stdout", "stderr", 6, 9]) {
    const f = fixture({ boundary: "reject-child-binding" });
    const stream = typeof selected === "number" ? f.child.stdio[selected] : f.child[selected];
    stream.emit("error", new Error("memory owned stream failure"));
    f.child.emit("exit", 1, null); f.closeStreams(); f.child.emit("close", 1, null);
    assert.equal(f.handle.completion.channelError, true, String(selected));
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

test("owned prestart child stderr provenance survives parent diagnostics and chunking without accepting parent-only errors", async () => {
  const gateStart = runnerSource.indexOf("      Promise.resolve(onChild(handle)).then(() => {");
  const gateEnd = runnerSource.indexOf("\n    });\n  } finally", gateStart);
  const forceStart = runnerSource.indexOf("        forceClose(message) {"), forceEnd = runnerSource.indexOf("\n      };", forceStart);
  assert(gateStart >= 0 && gateEnd > gateStart && forceStart >= 0 && forceEnd > forceStart);
  const auth = "Error: OWNED_AUTH_CONTEXT_UNPROVEN\n", code = "OWNED_AUTH_CONTEXT_UNPROVEN";
  const cases = [
    { name: "parent-prefix", prefix: [], suffix: [auth], parent: "OWNED_A86_BEFORE_START_CANCELLED", expected: code },
    { name: "child-chunks", prefix: [], suffix: ["Er", "ror: OWNED_", "AUTH_CONTEXT_UN", "PROVEN", "\n"],
      parent: "OWNED_A86_BEFORE_START_CANCELLED", expected: code },
    { name: "parent-between-chunks", prefix: ["Error: OWNED_AUTH_"], suffix: ["CONTEXT_UNPROVEN", "\n"],
      parent: "OWNED_A86_BEFORE_START_CANCELLED", expected: code },
    { name: "parent-only-auth", prefix: [], suffix: ["memory unrelated child error\n"], parent: `\n${auth}`, expected: null },
    { name: "parent-supplies-missing-suffix", prefix: ["Error: OWNED_AUTH_"], suffix: [], parent: "CONTEXT_UNPROVEN\n", expected: null },
    { name: "normal-raw-status", prefix: [], suffix: ["memory ordinary stderr\n"], parent: null, expected: null }
  ];
  for (const entry of cases) {
    const f = childCompletionFixture({ boundary: entry.parent === null ? null : "before-start-cancel" }), { control } = suiteControlFixture();
    f.context.ownedContext.control = control; f.context.onChild = async () => {};
    f.child.stdin.destroy = () => f.calls.push("fd0-close"); f.child.stdin.write = value => f.calls.push(["start", value]);
    Object.assign(f.handle, { child: f.child, identityReady: true, startGateOpened: false, forceCloseRequested: false });
    runInContext(`Object.assign(handle, {${runnerSource.slice(forceStart, forceEnd)}});`, f.context);
    if (entry.parent !== null) control.revoke(Object.assign(new Error(entry.parent), { code: "OWNED_A86_BEFORE_START_CANCELLED" }));
    for (const chunk of entry.prefix) f.child.stderr.emit("data", Buffer.from(chunk));
    await runInContext(runnerSource.slice(gateStart, gateEnd), f.context);
    for (const chunk of entry.suffix) f.child.stderr.emit("data", Buffer.from(chunk));
    const status = entry.parent === null ? 0 : 1;
    f.child.emit("exit", status, null); f.child.stdio[3].emit("end"); f.child.stdio[7].emit("end");
    f.closeStreams(); f.child.emit("close", status, null);
    assert.equal(f.saved.length, 1, entry.name); assert.equal(f.results.length, 1, entry.name);
    const mixed = entry.prefix.join("") + (entry.parent === null ? "" : `\nregression child ledger update failed: ${entry.parent}`) + entry.suffix.join("");
    assert.equal(f.saved[0].stderr, mixed, `${entry.name}: private mixed stderr preserves its original byte ordering`);
    assert.equal(f.results[0].stderr, mixed, entry.name); assert.equal(f.results[0].status, status, entry.name);
    assert.equal(f.saved[0].completion.finishStatus, status); assert.equal(f.saved[0].completion.exitStatus, status);
    assert.equal(f.saved[0].completion.closeStatus, status);
    assert.equal(f.handle.completion.failureCode, entry.expected, entry.name);
    assert.equal(f.saved[0].completion.failureCode, entry.expected, entry.name);
    assert.equal(f.saved[0].completion.secretStreamEnded, true); assert.equal(f.saved[0].completion.dockerWatchdogAckEnded, true);
    assert.equal(f.saved[0].completion.channelError, false); assert.equal(f.handle.outputDescriptorsClosed, true);
    assert(!Object.hasOwn(f.saved[0], "childStderr"), "the isolated classification buffer does not create a new persisted raw field");
    assert.equal(f.handle.forceCloseRequested, false);
    assert.equal(f.calls.filter(value => Array.isArray(value) && value[0] === "start").length, entry.parent === null ? 1 : 0);
    const retained = copy(f.saved[0]), retainedCompletion = copy(f.handle.completion);
    f.child.stderr.emit("data", Buffer.from(auth)); f.child.emit("close", status, null);
    f.handle.forceClose("memory late close request"); assert.equal(f.handle.forceCloseRequested, true);
    assert.equal(f.saved.length, 1); assert.deepEqual(f.saved[0], retained); assert.deepEqual(copy(f.handle.completion), retainedCompletion);
  }
});

test("owned integration first business checkpoint consumes one complete normal A86 stdout line without changing later failure", () => {
  const marker = '{"event":"A86_BUSINESS_CHECKPOINT","stage":"AUDIT_POSTING_ASSERTIONS_PASSED"}\n';
  for (const prefix of ["", "memory startup output\n"]) {
    const f = childCompletionFixture(), observed = [];
    f.context.ownedContext.recordFirstBusinessResult = () => observed.push("business-checkpoint");
    for (const part of [prefix, marker.slice(0, 11), marker.slice(11, -1)]) f.child.stdout.emit("data", Buffer.from(part));
    assert.deepEqual(observed, [], "a partial line is not a business result");
    f.child.stdout.emit("data", Buffer.from("\n")); assert.deepEqual(observed, ["business-checkpoint"]);
    f.child.stdout.emit("data", Buffer.from(marker + marker)); assert.equal(observed.length, 1);
    assert.equal(f.results.length, 0, "the checkpoint cannot complete the child");
    f.child.stderr.emit("data", Buffer.from("memory later reverse failed\n"));
    f.child.emit("exit", 1, null); f.closeStreams(); f.child.emit("close", 1, null);
    assert.equal(f.results[0].status, 1); assert.equal(f.saved[0].completion.finishStatus, 1);
    assert.equal(f.saved[0].stdout, prefix + marker + marker + marker);
    f.child.stdout.emit("data", Buffer.from(marker)); assert.equal(observed.length, 1); assert.equal(f.saved.length, 1);
  }
  for (const options of [{ boundary: "before-start-cancel" }, { boundary: "reject-child-binding" },
    { script: "scripts/a87-other-stock-out-regression.mjs" }, { unowned: true }]) {
    const f = childCompletionFixture(options), observed = [];
    if (options.unowned) f.context.ownedContext = null;
    else f.context.ownedContext.recordFirstBusinessResult = () => observed.push("business-checkpoint");
    f.child.stdout.emit("data", Buffer.from(marker)); assert.deepEqual(observed, []);
    assert.equal(runInContext("ownedBusinessCheckpointObserved", f.context), false);
  }
  for (const lookalike of ["prefix" + marker, marker.trimEnd(), marker.replace("PASSED", "PENDING"),
    marker.replace('"stage":', '"extra":true,"stage":')]) {
    const f = childCompletionFixture(), observed = [];
    f.context.ownedContext.recordFirstBusinessResult = () => observed.push("business-checkpoint");
    f.child.stdout.emit("data", Buffer.from(lookalike)); f.child.stderr.emit("data", Buffer.from(marker));
    assert.deepEqual(observed, []); assert.equal(runInContext("ownedBusinessCheckpointObserved", f.context), false);
  }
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

function a86CleanupSqlFixture(kind) {
  const ids = Array.from({ length: 16 }, (_, index) => `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`);
  const [runUserId, accountSetId, roleId, grantId, sessionToken, scopeToken, warehouseId, productId,
    headerId, lineId, auditId, reverseId, balanceId, logId, foreignId] = ids;
  const values = { runUserId, accountSetId, warehouseId, productId, headerId, lineId,
    runUsername: "a86_memory_admin", runDisplayName: "A86 memory admin", runPasswordHash: "memory-password-hash",
    fixtureKey: "A86-MEMORY", warehouseCode: "A86-MEMORY", warehouseName: "A86 memory warehouse",
    billNo: "QTRK123456", billDate: "2026-06-25", qty: 7, unitPrice: 1 };
  const log = { id: logId, operated_by: runUserId, actor_username: values.runUsername, target_id: headerId, target_no: values.billNo };
  const lock = { document_type: "otherStockIn", bill_no: values.billNo, holder_user_id: runUserId, holder_username: values.runUsername };
  const identity = {
    users: [{ id: runUserId, username: values.runUsername, display_name: values.runDisplayName,
      password_hash: values.runPasswordHash, enabled: true, default_account_set_id: accountSetId }],
    roleLinks: [{ link: { user_id: runUserId, role_id: roleId }, role: { id: roleId, code: "ADMIN", enabled: true } }],
    grants: [{ grant: { id: grantId, user_id: runUserId, account_set_id: accountSetId, role_code: "ADMIN", is_default: true, enabled: true },
      accountSet: { id: accountSetId, code: "BLD-TEST", schema_name: "public", enabled: true } }],
    sessionScopes: [{ session_token: sessionToken, scope_token: scopeToken, user_id: runUserId, account_set_id: accountSetId }],
    logs: [log], locks: [lock]
  };
  const transaction = { id: auditId, account_set_id: accountSetId, product_id: productId, warehouse_id: warehouseId,
    source_bill_type: "OTHER_STOCK_IN", source_bill_id: headerId, source_bill_line_id: lineId, source_bill_no: values.billNo,
    source_bill_date: values.billDate, trace_quality: "EXACT", posting_action: "AUDIT", txn_type: "OTHER_STOCK_IN",
    qty_delta: "7", reversal_of_txn_id: null };
  const business = {
    warehouses: [{ id: warehouseId, code: values.warehouseCode, name: values.warehouseName, warehouse_type: "普通仓", manager: "A86",
      allow_negative_stock: false, remark: values.fixtureKey, enabled: true, audit_status: "AUDITED" }],
    headers: [{ id: headerId, bill_no: values.billNo, department: values.fixtureKey, bill_date: values.billDate,
      business_type: "其他入库", status: "DRAFT", total_amount: "7" }],
    lines: [{ id: lineId, bill_id: headerId, product_id: productId, warehouse_id: warehouseId,
      line_no: 1, qty: "7", unit_price: "1", amount: "7", line_remark: values.fixtureKey }],
    transactions: [transaction, { ...transaction, id: reverseId, posting_action: "REVERSE", txn_type: "OTHER_STOCK_IN_REVERSE",
      qty_delta: "-7", reversal_of_txn_id: auditId }],
    balances: [{ id: balanceId, account_set_id: accountSetId, product_id: productId, warehouse_id: warehouseId }],
    logs: [copy(log)], locks: [copy(lock)]
  };
  const snapshots = kind === "identity" ? identity : business;
  const batchKeys = kind === "identity" ? ["roleLinks", "grants", "sessionScopes", "identityLogs", "identityLocks"]
    : ["lines", "transactions", "balances", "logs", "locks"];
  const residue = Object.fromEntries((kind === "identity" ? ["users", "roles", "grants", "sessionScopes", "logs", "locks"]
    : ["headers", "lines", "transactions", "balances", "warehouse", "logs", "locks"]).map(key => [key, 0]));
  const calls = [], failure = new Error("memory SQL read failed"), control = { failRead: 0, failWrite: false, rawBatch: undefined };
  let readCount = 0;
  const context = createContext({ ...values, executionTargets: { owned: true }, cleanup: { attempted: false, passed: false },
    identityCleanup: { attempted: false, passed: false },
    executeRegressionSql(sql) {
      const write = /^\s*BEGIN;/.test(sql); calls.push({ write, sql });
      if (write) { if (control.failWrite) throw failure; return ""; }
      const step = ++readCount;
      if (control.failRead === step) throw failure;
      if (kind === "identity" && step === 1) {
        assert.match(sql, /SELECT id::text FROM public\.sys_account_set WHERE code = 'BLD-TEST' AND schema_name = 'public' AND enabled = TRUE/);
        return accountSetId;
      }
      if (step < 3) {
        const key = kind === "identity" ? "users" : step === 1 ? "warehouses" : "headers";
        assert(sql.includes(kind === "identity" ? "FROM public.sys_user app_user" : step === 1 ? "FROM public.md_warehouse warehouse_row" : "FROM public.other_stock_in header"));
        return JSON.stringify(snapshots[key]);
      }
      if (step === 3) {
        for (const key of batchKeys) assert(sql.includes(`'${key}'`), `batch must contain ${key}`);
        assert.equal((sql.match(/\)::jsonb/g) || []).length, 5, "each text subquery must become structured JSON in the same SQL read");
        if (control.rawBatch !== undefined) return control.rawBatch;
        return JSON.stringify(kind === "identity" ? { roleLinks: snapshots.roleLinks, grants: snapshots.grants,
          sessionScopes: snapshots.sessionScopes, identityLogs: snapshots.logs, identityLocks: snapshots.locks }
          : { lines: snapshots.lines, transactions: snapshots.transactions, balances: snapshots.balances, logs: snapshots.logs, locks: snapshots.locks });
      }
      assert.equal(step, 4, "cleanup retains exactly four SQL reads");
      assert(calls.some(call => call.write), "post-commit residue must follow the CAS write");
      assert.match(sql, /SELECT count\(\*\)/); return JSON.stringify(residue);
    }
  });
  runInContext(["assert", "assertUuid", "sqlLiteral", "uuidArray", "textArray", "lockKeyPredicate", "dbScalar", "dbExecute", "dbJson", "dbJsonBatch",
    "cleanupRunIdentity", "discoverCleanupArtifacts", "cleanupRun"].map(name => productionFunction(a86Source, name)).join("\n"), context);
  return { values, foreignId, snapshots, residue, calls, control, failure, context,
    state: kind === "identity" ? context.identityCleanup : context.cleanup,
    run: () => kind === "identity" ? context.cleanupRunIdentity() : context.cleanupRun() };
}

test("owned integration A86 batched cleanup keeps structured snapshots and four reads around one CAS write", () => {
  for (const kind of ["identity", "business"]) {
    const f = a86CleanupSqlFixture(kind); f.run();
    assert.equal(f.state.attempted, true); assert.equal(f.state.passed, true);
    assert.deepEqual(f.calls.map(call => call.write), [false, false, false, true, false]);
    assert.deepEqual(copy(f.state.targets.snapshots), f.snapshots);
    for (const rows of Object.values(f.state.targets.snapshots)) {
      assert.equal(Array.isArray(rows), true);
      assert(f.calls[3].sql.includes(f.context.sqlLiteral(JSON.stringify(rows))), "CAS binds the exact discovered structured snapshot");
    }
    const batch = f.calls[2].sql, { runUserId, accountSetId, warehouseId, headerId, runUsername, billNo } = f.values;
    if (kind === "identity") {
      assert(batch.includes(`link.user_id = ANY(ARRAY['${runUserId}']::uuid[])`));
      assert(batch.includes(`grant_row.user_id = ANY(ARRAY['${runUserId}']::uuid[])`));
      assert(batch.includes(`scope_row.user_id = ANY(ARRAY['${runUserId}']::uuid[])`));
      assert(batch.includes(`log_row.actor_username = '${runUsername}'`));
      assert(batch.includes(`lock_row.holder_username = '${runUsername}'`));
      assert.equal(f.state.targets.snapshots.grants[0].accountSet.id, accountSetId);
    } else {
      assert(batch.includes(`line.bill_id = ANY(ARRAY['${headerId}']::uuid[])`));
      assert(batch.includes(`txn.source_bill_id = ANY(ARRAY['${headerId}']::uuid[])`));
      assert(batch.includes(`balance.warehouse_id = '${warehouseId}'::uuid`));
      assert(batch.includes(`log_row.actor_username = '${runUsername}'`));
      assert(batch.includes(`lock_row.bill_no = ANY(ARRAY['${billNo}']::text[])`));
      const discovered = a86CleanupSqlFixture("business"), artifacts = discovered.context.discoverCleanupArtifacts();
      assert.deepEqual(copy(artifacts.snapshots), discovered.snapshots); assert.equal(discovered.calls.length, 3);
      assert(discovered.calls.every(call => !call.write));
    }
  }
});

test("owned integration A86 batched cleanup rejects every changed owner and tenant before any CAS write", () => {
  const cases = {
    identity: [
      ["users", f => { f.snapshots.users[0].default_account_set_id = f.foreignId; }, /changed user fields/, 2],
      ["roleLinks", f => { f.snapshots.roleLinks[0].link.user_id = f.foreignId; }, /role-link semantics/, 3],
      ["grants", f => { f.snapshots.grants[0].grant.account_set_id = f.foreignId; }, /grant semantics/, 3],
      ["sessionScopes", f => { f.snapshots.sessionScopes[0].account_set_id = f.foreignId; }, /cross-account session scope/, 3],
      ["logs", f => { f.snapshots.logs[0].operated_by = f.foreignId; }, /external actor log/, 3],
      ["locks", f => { f.snapshots.locks[0].holder_user_id = f.foreignId; }, /changed lock holder/, 3]
    ],
    business: [
      ["warehouses", f => { f.snapshots.warehouses[0].remark = "FOREIGN"; }, /warehouse ownership mismatch/, 1],
      ["headers", f => { f.snapshots.headers[0].department = "FOREIGN"; }, /header ownership mismatch/, 2],
      ["lines", f => { f.snapshots.lines[0].product_id = f.foreignId; }, /line ownership mismatch/, 3],
      ["transactions", f => { f.snapshots.transactions[0].account_set_id = f.foreignId; }, /transaction ownership mismatch/, 3],
      ["balances", f => { f.snapshots.balances[0].account_set_id = f.foreignId; }, /balance ownership mismatch/, 3],
      ["logs", f => { f.snapshots.logs[0].operated_by = f.foreignId; }, /external actor log/, 3],
      ["locks", f => { f.snapshots.locks[0].holder_user_id = f.foreignId; }, /document-lock holder/, 3]
    ]
  };
  for (const [kind, mutations] of Object.entries(cases)) for (const [label, mutate, message, reads] of mutations) {
    const f = a86CleanupSqlFixture(kind); mutate(f);
    assert.throws(f.run, message, `${kind}.${label}`); assert.equal(f.state.passed, false);
    assert.equal(f.calls.length, reads); assert(f.calls.every(call => !call.write));
  }
  for (const kind of ["identity", "business"]) {
    const keys = kind === "identity" ? ["roleLinks", "grants", "sessionScopes", "logs", "locks"]
      : ["lines", "transactions", "balances", "logs", "locks"];
    for (const key of keys) for (const malformed of [null, {}, "[]"]) {
      const f = a86CleanupSqlFixture(kind); f.snapshots[key] = malformed;
      assert.throws(f.run, undefined, `${kind}.${key} must not accept a scalar or object as a row array`);
      assert.equal(f.state.passed, false); assert.equal(f.calls.length, 3); assert(f.calls.every(call => !call.write));
    }
  }
});

test("owned integration A86 batched cleanup preserves read and CAS failures and rejects each post-commit residue", () => {
  for (const kind of ["identity", "business"]) {
    for (const read of [1, 2, 3]) {
      const f = a86CleanupSqlFixture(kind); f.control.failRead = read;
      assert.throws(f.run, error => error === f.failure); assert.equal(f.state.passed, false);
      assert.equal(f.calls.length, read); assert(f.calls.every(call => !call.write));
    }
    for (const raw of ["", "{", "null"]) {
      const f = a86CleanupSqlFixture(kind); f.control.rawBatch = raw;
      assert.throws(f.run); assert.equal(f.state.passed, false); assert(f.calls.every(call => !call.write));
    }
    const writeFailure = a86CleanupSqlFixture(kind); writeFailure.control.failWrite = true;
    assert.throws(writeFailure.run, error => error === writeFailure.failure);
    assert.deepEqual(writeFailure.calls.map(call => call.write), [false, false, false, true]);
    assert.equal(writeFailure.state.passed, false);
    const residueFailure = a86CleanupSqlFixture(kind); residueFailure.control.failRead = 4;
    assert.throws(residueFailure.run, error => error === residueFailure.failure);
    assert.equal(residueFailure.calls.length, 5); assert.equal(residueFailure.state.passed, false);
    for (const key of Object.keys(a86CleanupSqlFixture(kind).residue)) {
      const f = a86CleanupSqlFixture(kind); f.residue[key] = 1;
      assert.throws(f.run, /residue must be zero/, `${kind}.${key}`);
      assert.deepEqual(f.calls.map(call => call.write), [false, false, false, true, false]); assert.equal(f.state.passed, false);
    }
  }
});

function a86BusinessSnapshotFixture() {
  const f = a86CleanupSqlFixture("business"), events = [], queries = [], markers = [], control = { failAt: null }, failure = new Error("memory business snapshot failed");
  const { accountSetId, productId, warehouseId, headerId, lineId, billNo, billDate } = f.values;
  const auditId = f.snapshots.transactions[0].id, reverseId = f.snapshots.transactions[1].id;
  const audit = { id: auditId, txnType: "OTHER_STOCK_IN", accountSetId, productId, warehouseId, qtyDelta: "7",
    sourceBillType: "OTHER_STOCK_IN", sourceBillNo: billNo, sourceBillId: headerId, sourceBillLineId: lineId,
    sourceBillDate: billDate, postingAction: "AUDIT", qtyOnHandAfter: "7", traceQuality: "EXACT", reversalOfTxnId: null };
  const snapshots = {
    AUDITED: { stock: { rows: 1, onHand: "7", available: "7", reserved: "0" }, transactions: [audit] },
    DRAFT: { stock: { rows: 1, onHand: "0", available: "0", reserved: "0" }, transactions: [copy(audit),
      { ...audit, id: reverseId, txnType: "OTHER_STOCK_IN_REVERSE", qtyDelta: "-7", postingAction: "REVERSE", qtyOnHandAfter: "0", reversalOfTxnId: auditId }] }
  };
  let status = "BEFORE";
  Object.assign(f.context, { auditTxnId: "", reverseTxnId: "", detailAfterAudit: null, detailAfterReverse: null,
    afterAuditState: null, afterReverseState: null, auditCandidates: [], reverseCandidates: [],
    console: { log(value) { markers.push(value); events.push("business-checkpoint"); } },
    async request(pathname, options = {}) {
      if (options.method === "POST") {
        assert.equal(pathname, `/api/other-stock-ins/${billNo}/reverse`); assert.equal(status, "AUDITED");
        events.push("POST:reverse"); status = "DRAFT"; return { body: {} };
      }
      assert.equal(pathname, `/api/other-stock-ins/${billNo}`); events.push(`GET:${status}`);
      return { body: { document: { status } } };
    },
    executeRegressionSql(sql) {
      events.push(`SQL:${status}`); queries.push(sql);
      assert(sql.includes(`balance.account_set_id = '${accountSetId}'::uuid`));
      assert(sql.includes(`balance.product_id = '${productId}'::uuid`));
      assert(sql.includes(`balance.warehouse_id = '${warehouseId}'::uuid`));
      if (status === "BEFORE") {
        assert(!sql.includes("inv_stock_txn")); return JSON.stringify({ rows: 0, onHand: "0", available: "0", reserved: "0" });
      }
      assert.equal(events.at(-2), `GET:${status}`, "each combined read follows its own HTTP state read");
      assert(sql.includes(`txn.account_set_id = '${accountSetId}'::uuid`));
      assert(sql.includes(`txn.warehouse_id = '${warehouseId}'::uuid`));
      assert(sql.includes(`txn.source_bill_id = '${headerId}'::uuid`));
      assert.equal((sql.match(/\)::jsonb/g) || []).length, 2);
      if (control.failAt === status) throw failure;
      return JSON.stringify(snapshots[status]);
    }
  });
  runInContext(["stockStateSql", "stockState", "txnCandidatesSql", "stockAndTxnState", "assertFormalTxn"]
    .map(name => productionFunction(a86Source, name)).join("\n"), f.context);
  const start = a86Source.indexOf("  detailAfterAudit = (await request("), marker = "  reverseTxnId = reverseTxn.id;";
  const end = a86Source.indexOf(marker, start);
  assert(start > 0 && end > start);
  runInContext(`async function businessChecks() {\n${a86Source.slice(start, end + marker.length)}\n}`, f.context);
  return { ...f, events, queries, markers, snapshots, control, failure, auditId, reverseId,
    run: () => { status = "AUDITED"; return f.context.businessChecks(); } };
}

test("owned integration A86 stock and transaction batches stay fresh on each side of the reverse write", async () => {
  const good = a86BusinessSnapshotFixture();
  assert.deepEqual(copy(good.context.stockState()), { rows: 0, onHand: "0", available: "0", reserved: "0" });
  await good.run();
  assert.deepEqual(good.events, ["SQL:BEFORE", "GET:AUDITED", "SQL:AUDITED", "business-checkpoint", "POST:reverse", "GET:DRAFT", "SQL:DRAFT"]);
  assert.deepEqual(good.markers, ['{"event":"A86_BUSINESS_CHECKPOINT","stage":"AUDIT_POSTING_ASSERTIONS_PASSED"}']);
  assert.equal(good.queries.length, 3);
  assert.deepEqual(copy(good.context.afterAuditState), good.snapshots.AUDITED.stock);
  assert.deepEqual(copy(good.context.afterReverseState), good.snapshots.DRAFT.stock);
  assert.deepEqual(copy(good.context.auditCandidates), good.snapshots.AUDITED.transactions);
  assert.deepEqual(copy(good.context.reverseCandidates), good.snapshots.DRAFT.transactions);
  assert.equal(good.context.auditTxnId, good.auditId); assert.equal(good.context.reverseTxnId, good.reverseId);
  for (const stage of ["AUDITED", "DRAFT"]) {
    const f = a86BusinessSnapshotFixture(); f.control.failAt = stage;
    await assert.rejects(f.run, error => error === f.failure);
    assert.equal(f.events.filter(event => event.startsWith("SQL:")).length, stage === "AUDITED" ? 1 : 2);
    assert.equal(f.events.includes("POST:reverse"), stage === "DRAFT"); assert.equal(f.context.reverseTxnId, "");
    assert.equal(f.markers.length, stage === "DRAFT" ? 1 : 0);
    for (const mutate of [snapshot => { snapshot.stock.onHand = "99"; },
      snapshot => { snapshot.transactions[0].accountSetId = f.foreignId; },
      snapshot => { snapshot.transactions = "[]"; }, snapshot => { snapshot.stock = null; }]) {
      const invalid = a86BusinessSnapshotFixture(); mutate(invalid.snapshots[stage]);
      await assert.rejects(invalid.run); assert.equal(invalid.events.includes("POST:reverse"), stage === "DRAFT");
      assert.equal(invalid.context.reverseTxnId, "");
      assert.equal(invalid.markers.length, stage === "DRAFT" ? 1 : 0);
    }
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
