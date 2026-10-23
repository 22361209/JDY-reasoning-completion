#!/usr/bin/env node
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, renameSync, rmdirSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { RunResources, acquireLayerLease, canAwaitSignaledProcessExit, digest, hasExactLayerLeaseReleaseIntent, releaseRecoveredLayerLease,
  repoRoot, runOwnedProcess, selectLayerProcessMembers, signalLayerProcessLedger, taskRoot } from "./helpers/layered-regression-resources.mjs";
import { captureLayerSourceBinding, resolveCachedMaven, sourceTreeDigest } from "./helpers/layered-regression-inputs.mjs";
import { assertPreparationManifestCompatibility, loadFullPreparationMatrix, preparationMatrixPath, preparationSourceBinding } from "./helpers/regression-full-preparation.mjs";
import { mergeRegressionProcessGroupLedger, signalRegressionProcessGroupLedger } from "./helpers/regression-process-tree.mjs";

if (process.argv[2] === "--lease-gap") {
  const id = process.argv[3], lease = acquireLayerLease(id), run = RunResources.create("contract-lease-gap", id, lease);
  run.fileResource("fixture.txt", "owned");
  assert.equal(run.cleanupFiles(), "PASS");
  lease.release(); // Deliberately exit before persisting run.state.lease.status.
  run.report();
} else {
  const args = process.argv.slice(2), caseCount = 9;
  assert(args.length === 0 || (args.length === 2 && args[0] === "--only" && /^[1-9](,[1-9])*$/.test(args[1])), "invalid contract selection");
  const selected = args.length ? args[1].split(",").map(Number) : null;
  assert(!selected || new Set(selected).size === selected.length, "duplicate contract selection");
  const only = selected ? new Set(selected) : null;
  const run = RunResources.create("contract-six-fixes"), cases = [], childRuns = [];
  const fixtures = run.directory("fixtures", "finite synthetic source/cache/process-control fixtures");
  const base = run.path(fixtures), before = captureLayerSourceBinding();
  run.state.binding = { ...before, contractSha256: digest(readFileSync(import.meta.filename)) }; run.save();
  let ordinal = 0;
  async function check(name, fn) {
    ordinal++;
    if (only && !only.has(ordinal)) return;
    await fn(); cases.push({ ordinal, name, status: "PASS" });
  }
  const waitFor = async (fn) => { for (let n = 0; n < 200; n++) { if (fn()) return; await sleep(50); } throw new Error("FIXTURE_WAIT_TIMEOUT"); };
  const legacyDigest = JSON.parse(readFileSync(path.join(repoRoot, preparationMatrixPath))).manifestSha256;
  const manifestBytes = readFileSync(path.join(repoRoot, "config/regression-manifest.json"));
  try {
    await check("legacy and exact additive manifest are compatible; unrelated changes rejected", () => {
      const current = JSON.parse(manifestBytes), legacy = structuredClone(current); delete legacy.layers; legacy.exemptions.pop();
      assertPreparationManifestCompatibility(Buffer.from(JSON.stringify(legacy, null, 2) + "\n"), legacyDigest);
      assertPreparationManifestCompatibility(manifestBytes, legacyDigest);
      const mutations = [
        x => x.full.reverse(), x => x.full[0] = x.full[1], x => x.smoke.reverse(), x => x.areas.sales.reverse(),
        x => x.exemptions[0].reason += " changed", x => x.exemptions.reverse(),
        x => x.layers.fast.timeoutMs++, x => x.exemptions.push(x.exemptions.at(-1)), x => x.unknown = true
      ];
      for (const mutate of mutations) { const x = structuredClone(current); mutate(x);
        assert.throws(() => assertPreparationManifestCompatibility(Buffer.from(JSON.stringify(x, null, 2) + "\n"), legacyDigest), { code: "PREPARATION_MANIFEST_DIGEST_CHANGED" }); }
      assert.throws(() => assertPreparationManifestCompatibility(Buffer.from(manifestBytes.toString().replace('{', '{"version":1,')), legacyDigest));
      assert.throws(() => assertPreparationManifestCompatibility(manifestBytes, "0".repeat(64)));
    });
    await check("accepted A143 source loads while unaccepted source changes remain rejected", () => {
      const matrix = JSON.parse(readFileSync(path.join(repoRoot, preparationMatrixPath)));
      const changed = matrix.entries.filter(e => digest(readFileSync(path.join(repoRoot, e.script))) !== e.sourceSha256).map(e => e.script);
      assert.deepEqual(changed, ["scripts/a143-master-data-import-regression.mjs"]);
      const loaded = loadFullPreparationMatrix(repoRoot), script = changed[0];
      assert.equal(loaded.matrix.entries.length, 172);
      assert.equal(loaded.sourceBindings[script].sourceSha256, digest(readFileSync(path.join(repoRoot, script))));
      assert.equal(loaded.sourceBindings[script].compatibility.id, "A143_SHARED_NAVIGATION_ASSERTIONS_20261014");
      const entry = matrix.entries.find(e => e.script === script);
      assert.throws(() => preparationSourceBinding(entry, Buffer.concat([readFileSync(path.join(repoRoot, script)), Buffer.from("\n// unaccepted change\n")])), { code: "PREPARATION_SOURCE_DIGEST_CHANGED" });
    });
    await check("source binding detects add delete rename and content change", () => {
      const root = path.join(base, "source"); mkdirSync(path.join(root, "src"), { recursive: true });
      writeFileSync(path.join(root, "pom"), "fixed"); writeFileSync(path.join(root, "src/A.java"), "a");
      const hash = () => sourceTreeDigest(root, ["pom"], ["src"]), a = hash(); assert.deepEqual(hash(), a);
      writeFileSync(path.join(root, "src/new.sql"), "migration"); assert.notEqual(hash().sourceSha256, a.sourceSha256); assert.notEqual(hash().sourceFilesSha256, a.sourceFilesSha256);
      unlinkSync(path.join(root, "src/new.sql")); assert.deepEqual(hash(), a);
      writeFileSync(path.join(root, "src/A.java"), "changed"); assert.notEqual(hash().sourceSha256, a.sourceSha256);
      renameSync(path.join(root, "src/A.java"), path.join(root, "src/B.java")); assert.notEqual(hash().sourceFilesSha256, a.sourceFilesSha256);
    });
    await check("cached Maven resolver rejects missing wrong and unsafe caches without bootstrap", () => {
      const root = path.join(base, "cache-probe"), home = path.join(root, "m2");
      mkdirSync(path.join(root, "backend/.mvn/wrapper"), { recursive: true });
      writeFileSync(path.join(root, "backend/.mvn/wrapper/maven-wrapper.properties"), readFileSync(path.join(repoRoot, "backend/.mvn/wrapper/maven-wrapper.properties")));
      writeFileSync(path.join(root, "backend/mvnw"), "#!/bin/sh\nexit 97\n", { mode: 0o700 });
      assert.throws(() => resolveCachedMaven({ root, mavenUserHome: home }), { code: "MAVEN_DISTRIBUTION_NOT_CACHED" }); assert.equal(existsSync(home), false);
      const actual = resolveCachedMaven(), relative = path.relative(path.join(process.env.HOME, ".m2"), actual.executable);
      const fakeExe = path.join(home, relative), cache = path.dirname(path.dirname(fakeExe)); mkdirSync(path.dirname(fakeExe), { recursive: true });
      writeFileSync(fakeExe, "#!/bin/sh\nexit 0\n", { mode: 0o700 }); writeFileSync(path.join(cache, "mvnw.url"), actual.distributionUrl);
      assert.equal(resolveCachedMaven({ root, mavenUserHome: home }).executable, fakeExe);
      writeFileSync(path.join(cache, "mvnw.url"), "wrong"); assert.throws(() => resolveCachedMaven({ root, mavenUserHome: home }), { code: "MAVEN_CACHE_UNPROVEN" });
      writeFileSync(path.join(cache, "mvnw.url"), actual.distributionUrl); chmodSync(fakeExe, 0o600); assert.throws(() => resolveCachedMaven({ root, mavenUserHome: home })); chmodSync(fakeExe, 0o700);
      renameSync(fakeExe, fakeExe + ".saved"); symlinkSync("mvn.saved", fakeExe); assert.throws(() => resolveCachedMaven({ root, mavenUserHome: home }), { code: "MAVEN_CACHE_UNPROVEN" });
      unlinkSync(fakeExe); renameSync(fakeExe + ".saved", fakeExe);
      renameSync(cache, cache + "-wrong-hash"); assert.throws(() => resolveCachedMaven({ root, mavenUserHome: home }), { code: "MAVEN_DISTRIBUTION_NOT_CACHED" });
    });
    await check("backend launcher uses exact cached executable; disappearance cannot bootstrap", async () => {
      const fake = path.join(base, "fake-mvn"), capture = path.join(base, "maven-argv");
      writeFileSync(fake, '#!/bin/sh\nsleep 1\nprintf "%s\\n" "$PWD" "$@" > "$JDY_TEST_CAPTURE"\n', { mode: 0o700 });
      const env = { HOME: path.join(base, "empty-home"), PATH: process.env.PATH, JDY_CACHED_MAVEN: fake, JDY_TEST_CAPTURE: capture, MAVEN_SKIP_RC: "1" };
      const result = await runOwnedProcess(run, "bash", ["scripts/backend-test.sh", "-o", "test"], { env, timeoutMs: 5000 });
      assert.equal(result.code, 0); assert.deepEqual(readFileSync(capture, "utf8").trim().split("\n"), [path.join(repoRoot, "backend"), "-o", "test"]);
      unlinkSync(fake);
      const missing = await runOwnedProcess(run, "bash", ["-c", 'bash scripts/backend-test.sh -o test; resultCode=$?; sleep 1; exit "$resultCode"'], { env, timeoutMs: 5000 });
      assert.notEqual(missing.code, 0); assert.equal(existsSync(env.HOME), false);
    });
    await check("deleted file/tree replacement and dangling links stay protected", () => {
      const r = RunResources.create("contract-reappearance"); childRuns.push(r.state.runId);
      const originalFile = r.fileResource("fixture.txt", "old"), originalTree = r.directory("directory");
      r.seal(originalTree); assert.equal(r.cleanupFiles(), "PASS");
      for (const f of [originalFile, originalTree]) for (const kind of ["file", "directory", "link"]) {
        r.state.testMutation = { relative: f.relative, kind, status: "INTENT", responsibility: "six-fixes contract fixture owner" }; r.save();
        if (kind === "file") writeFileSync(r.path(f), "new-owned-negative");
        else if (kind === "directory") mkdirSync(r.path(f)); else symlinkSync("missing-target", r.path(f));
        const identity = lstatSync(r.path(f)); r.state.testMutation.identity = { device: identity.dev, inode: identity.ino, uid: identity.uid }; r.save();
        assert.equal(r.cleanupFiles(), "CLEANUP_PENDING"); assert.equal(r.state.cleanupErrors[0].code, "DELETED_RESOURCE_REAPPEARED");
        assert.equal(lstatSync(r.path(f)).ino, identity.ino);
        // Only the negative fixture owner removes the replacement it just made.
        assert.equal(lstatSync(r.path(f)).dev, identity.dev);
        if (kind === "directory") rmdirSync(r.path(f)); else unlinkSync(r.path(f));
        r.state.testMutation.status = "RELEASED"; r.save();
        assert.equal(r.cleanupFiles(), "PASS");
      }
      r.state.business = "PASS"; r.save(); r.report();
    });
    await check("live relocated process remains owned and is normally closed", async () => {
      const controls = path.join(base, "process"); mkdirSync(controls);
      const childPidFile = path.join(controls, "child"), move = path.join(controls, "move"), exit = path.join(controls, "exit");
      const code = 'import os,sys,time,signal\np=os.fork()\nif p==0:\n signal.signal(signal.SIGTERM,lambda s,f:sys.exit(0))\n while not os.path.exists(sys.argv[1]): time.sleep(.02)\n os.setsid()\n while True: time.sleep(.02)\nelse:\n open(sys.argv[3],"w").write(str(p))\n while not os.path.exists(sys.argv[2]): time.sleep(.02)\n os._exit(0)\n';
      let resource;
      const pending = runOwnedProcess(run, "/usr/bin/python3", ["-I", "-S", "-c", code, move, exit, childPidFile], { timeoutMs: 12000, onRegistered: (_c, r) => { resource = r; } });
      try {
        await waitFor(() => existsSync(childPidFile) && resource?.ledger.length >= 2);
        const child = Number(readFileSync(childPidFile)); assert(resource.ledger.some(p => p.pid === child && p.pgidAtProof === resource.groupId));
        writeFileSync(move, "move");
        await waitFor(() => resource.ledger.some(p => p.pid === child && p.pgidAtProof === child));
        assert(selectLayerProcessMembers(resource).some(p => p.pid === child));
        assert.equal(run.processesClosed(), false);
        writeFileSync(exit, "exit");
      } finally { const outcome = await pending; assert.equal(outcome.monitorError, null); }
      assert.equal(run.processesClosed(), true); assert.equal(resource.status, "RELEASED");
    });
    await check("PID reuse and signal-time fingerprint drift never receive a signal", () => {
      const groupId = 700001, p = { pid: groupId, parentPid: 1, pgid: groupId, lstart: "Fri Oct 23 19:00:00 2026", commandFingerprint: "a".repeat(64) };
      const ledger = mergeRegressionProcessGroupLedger({ ledger: [], members: [p], groupId });
      for (const changed of [{ ...p, lstart: "Fri Oct 23 19:00:01 2026" }, { ...p, commandFingerprint: "b".repeat(64) }]) {
        let count = 0; const signals = [];
        const result = signalRegressionProcessGroupLedger({ ledger, groupId, snapshotMembers: () => ++count === 1 ? [p] : [changed], signalProcess: pid => signals.push(pid) });
        assert.equal(result.ambiguous, true); assert.deepEqual(signals, []);
        assert.equal(canAwaitSignaledProcessExit(result, ledger), false);
      }
      const afterSignal = { signaled: [p.pid], preSignalDrift: [], drifted: [{ ...ledger[0], commandFingerprint: "b".repeat(64) }], unproven: [] };
      assert.equal(canAwaitSignaledProcessExit(afterSignal, ledger), true);
      assert.equal(canAwaitSignaledProcessExit({ ...afterSignal, drifted: [{ ...afterSignal.drifted[0], lstart: "changed" }] }, ledger), false);
      assert.equal(canAwaitSignaledProcessExit({ ...afterSignal, unproven: [p] }, ledger), false);
      const b = { ...p, pid: p.pid + 1, parentPid: p.pid }, two = mergeRegressionProcessGroupLedger({ ledger: [], members: [p, b], groupId });
      let phase = 0;
      const reordered = signalLayerProcessLedger({ ledger: two, groupId }, { snapshotMembers: () => {
        phase++; return phase === 2 ? [p, { ...b, commandFingerprint: "b".repeat(64) }] : phase >= 4 ? [] : [p, b];
      }, signalProcess() {} });
      assert.deepEqual(reordered.signaled, [p.pid, b.pid]); assert.deepEqual(reordered.preSignalDrift, [b.pid]);
      assert.equal(canAwaitSignaledProcessExit(reordered, two), false);
    });
    await check("lease release gap recovers; another live lock remains protected", async () => {
      const id = randomUUID(); childRuns.push(id);
      const outcome = await runOwnedProcess(run, process.execPath, ["scripts/layered-regression-six-fixes-contract.mjs", "--lease-gap", id], { env: { PATH: process.env.PATH }, timeoutMs: 15000 });
      assert.equal(outcome.code, 0);
      const old = RunResources.load(id); assert.equal(old.state.lease.status, "CREATED"); assert.equal(existsSync(path.join(taskRoot, "active-run.json")), false);
      const lease = { ...old.state.lease, runId: id, owner: old.state.parent };
      const entries = readFileSync(path.join(taskRoot, "run-intents.ndjson"), "utf8").trim().split("\n").map(JSON.parse);
      assert.equal(hasExactLayerLeaseReleaseIntent(entries.filter(e => e.event !== "lease-released"), lease), true);
      assert.equal(hasExactLayerLeaseReleaseIntent(entries.filter(e => e.event !== "lease-release-intent"), lease), false);
      for (const changed of [{ ...lease, token: randomUUID() }, { ...lease, runId: randomUUID() }, { ...lease, owner: { ...lease.owner, pid: 1 } }, { ...lease, rootIdentity: { ...lease.rootIdentity, inode: 0 } }]) assert.throws(() => hasExactLayerLeaseReleaseIntent(entries, changed), { code: "LEASE_REGISTRATION_CHANGED" });
      const newer = acquireLayerLease();
      try { assert.throws(() => releaseRecoveredLayerLease(old), { code: "LEASE_IDENTITY_CHANGED" }); assert.equal(JSON.parse(readFileSync(path.join(taskRoot, "active-run.json"))).token, newer.token); }
      finally { newer.release(); }
      const recovered = JSON.parse(execFileSync(process.execPath, ["scripts/run-layered-regression.mjs", "recover", id], { cwd: repoRoot, encoding: "utf8" }));
      assert.equal(recovered.cleanup, "PASS"); assert.equal(recovered.ok, false); assert.equal(existsSync(path.join(taskRoot, "active-run.json")), false);
    });
    assert.equal(ordinal, caseCount, "contract selection bounds must match declared cases");
    assert.deepEqual(cases.map(c => c.ordinal), selected ? [...selected].sort((a,b) => a-b) : Array.from({ length: caseCount }, (_, n) => n+1), "selected checks must all execute");
    assert.deepEqual(captureLayerSourceBinding(), before, "contract inputs changed during validation");
    run.state.business = "PASS"; run.save();
  } catch (error) { run.firstError("SIX_FIXES_CONTRACT_FAILURE", { ordinal, message: String(error.message).slice(0, 500) }); }
  finally {
    try { run.seal(fixtures); } catch (error) { run.state.recoveryErrors.push({ code: error.code || "FIXTURE_SEAL_FAILED" }); run.save(); }
    run.cleanupFiles();
    const result = run.report({ cases, childRuns });
    console.log(JSON.stringify({ runId: result.runId, ok: result.ok, business: result.business, cleanup: result.cleanup,
      cases, firstError: result.firstError, recoveryErrors: result.recoveryErrors, cleanupErrors: result.cleanupErrors }, null, 2));
    process.exitCode = result.ok ? 0 : 1;
  }
}
