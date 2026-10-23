#!/usr/bin/env node
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { closeSync, existsSync, linkSync, openSync, readFileSync, renameSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { RunResources, acquireLayerLease, digest, installRunSignals, processSnapshot, releaseRecoveredLayerLease, repoRoot, runOwnedProcess, taskRoot } from "./helpers/layered-regression-resources.mjs";
import { closePostgres } from "./helpers/layered-regression-postgres.mjs";
import { classifyRegressionProcessGroupLedger } from "./helpers/regression-process-tree.mjs";

const mode = process.argv[2];
if (mode === "--inspect-case") {
  const run = RunResources.load(process.argv[3]); assert(run.state.tier.startsWith("contract"));
  const held = run.openFiles(); console.log(JSON.stringify({ held, identities: processSnapshot().filter((p) => held.some((h) => h.pid === p.pid)) }));
} else if (mode === "--recover-case") {
  const run = RunResources.load(process.argv[3]); run.assertOrphan();
  assert(run.state.tier.startsWith("contract"));
  run.state.recoveryHistory ??= []; run.state.recoveryHistory.push({ at: new Date().toISOString(), errors: run.state.recoveryErrors });
  run.state.recoveryErrors = []; run.save(); closePostgres(run); run.cleanupFiles();
  if (run.state.cleanup === "PASS") releaseRecoveredLayerLease(run);
  const result = run.report({ recoveryOnly: true }); console.log(JSON.stringify({ runId: result.runId, cleanup: result.cleanup })); process.exitCode = result.cleanup === "PASS" ? 0 : 2;
} else if (mode === "--lease-only") {
  const lease = acquireLayerLease(process.argv[3]); await sleep(30000); lease.release();
} else if (mode === "--setup-probe") {
  const run = RunResources.create("contract-setup-probe", process.argv[3]);
  const cancellation = installRunSignals(run);
  run.fileResource("fixture.txt", "setup private fixture");
  try { for (let n = 0; n < 100; n++) { await sleep(100); cancellation.check(); } }
  catch (error) { run.firstError(error.code || "SETUP_FAILURE"); }
  finally { run.cleanupFiles(); run.report(); cancellation.close(); }
} else if (mode === "--probe") {
  const lease = process.argv[4] === "orphan-lease" ? acquireLayerLease(process.argv[3]) : null;
  const run = RunResources.create("contract-probe", process.argv[3], lease);
  run.fileResource("fixture.txt", "owned fixture");
  const ready = () => { run.state.fixtureReady = true; run.save(); };
  process.on("SIGUSR2", ready);
  const result = await runOwnedProcess(run, process.execPath, ["-e",
    "process.on('SIGTERM',()=>setTimeout(()=>process.exit(0)," + (process.argv[4].startsWith("orphan") ? "400" : "0") + "));process.kill(process.ppid,'SIGUSR2');setTimeout(()=>process.exit(0)," + (process.argv[4].startsWith("orphan") ? "4000" : "30000") + ");"],
  { timeoutMs: process.argv[4] === "timeout" ? 500 : 10000 });
  if (result.interrupted || result.timedOut) run.firstError(result.timedOut ? "TIMEOUT" : "INTERRUPTED", { signal: result.interrupted });
  else run.state.business = "PASS";
  process.removeListener("SIGUSR2", ready);
  run.save(); run.cleanupFiles(); run.report({ processResult: result });
  process.exitCode = run.state.cleanup === "PASS" ? 0 : 2;
} else {
  const rootRun = RunResources.create("contract");
  const cases = [];
  const runs = [];
  const from = mode === "--from" ? Number(process.argv[3]) : 1;
  let ordinal = 0;
  function make() { const r = RunResources.create("contract-case"); runs.push(r); return r; }
  function done(run) { run.state.business = "PASS"; run.save(); assert.equal(run.cleanupFiles(), "PASS"); run.report(); }
  async function check(name, fn) { ordinal++; if (ordinal < from) return; await fn(); cases.push({ ordinal, name, status: "PASS" }); }
  try {
    await check("success: registered tree and exact cleanup", () => {
      const run = make(), tree = run.directory("data");
      writeFileSync(path.join(run.path(tree), "fixture.txt"), "owned");
      run.seal(tree); done(run); assert.equal(existsSync(run.path(tree)), false);
    });
    await check("business failure survives independent cleanup failure and recovery", () => {
      const run = make(), file = run.fileResource("fixture.txt", "before");
      run.firstError("ORIGINAL_ASSERTION", { test: "synthetic.inventory.audit" });
      writeFileSync(run.path(file), "changed");
      assert.equal(run.cleanupFiles(), "CLEANUP_PENDING");
      assert.equal(run.state.firstError.code, "ORIGINAL_ASSERTION");
      assert.equal(run.report().ok, false);
      assert.equal(run.state.cleanupErrors[0].code, "RESOURCE_CHANGED");
      // The test owns the deliberate mutation. Re-register its exact new identity, not a production cleanup adoption.
      const second = run.fileResource("second.txt", "changed");
      const s = run.state.resources.find((r) => r.relative === "fixture.txt");
      s.identity = { ...second.identity, ...fileMetadata(run.path(file)) }; run.save();
      assert.equal(run.cleanupFiles(), "PASS"); assert.equal(run.report().ok, false);
    });
    await check("business PASS + cleanup pending never passes", () => {
      const run = make(), tree = run.directory("data"); run.seal(tree);
      writeFileSync(path.join(run.path(tree), "late.txt"), "concurrent writer");
      run.state.business = "PASS"; run.save();
      assert.equal(run.cleanupFiles(), "CLEANUP_PENDING"); assert.equal(run.report().ok, false);
      unlinkSync(path.join(run.path(tree), "late.txt"));
      // Directory metadata changed by the owned negative fixture; recapture only through test owner.
      tree.status = "CREATED"; run.seal(tree); done(run);
    });
    await check("owner mismatch blocks deletion", () => {
      const run = make(), f = run.fileResource("fixture.txt", "owned");
      f.owner = "someone-else"; run.save();
      assert.equal(run.cleanupFiles(), "CLEANUP_PENDING"); assert(existsSync(path.join(run.root, "fixture.txt")));
      f.owner = run.state.runId; run.save(); done(run);
    });
    await check("inode replacement blocks deletion", () => {
      const run = make(), f = run.fileResource("fixture.txt", "owned");
      renameSync(run.path(f), path.join(run.root, "original.txt"));
      writeFileSync(run.path(f), "owned");
      assert.equal(run.cleanupFiles(), "CLEANUP_PENDING");
      assert(existsSync(run.path(f))); unlinkSync(run.path(f));
      renameSync(path.join(run.root, "original.txt"), run.path(f));
      f.identity = fileMetadata(run.path(f)); run.save(); done(run);
    });
    await check("sealed content mutation blocks deletion", () => {
      const run = make(), tree = run.directory("data");
      writeFileSync(path.join(run.path(tree), "x"), "old"); run.seal(tree);
      writeFileSync(path.join(run.path(tree), "x"), "new");
      assert.equal(run.cleanupFiles(), "CLEANUP_PENDING"); assert.equal(run.state.cleanupErrors[0].code, "CONCURRENT_CHANGE");
      tree.status = "CREATED"; run.seal(tree); done(run);
    });
    await check("root escape blocks deletion of owned sibling", () => {
      const run = make(), f = run.fileResource("fixture.txt", "owned");
      assert.throws(() => run.intent("file", "../outside", "negative"), /ROOT_ESCAPE/);
      f.relative = "../outside"; run.save(); assert.equal(run.cleanupFiles(), "CLEANUP_PENDING");
      f.relative = "fixture.txt"; run.save(); done(run);
    });
    await check("symlink and hardlink block deletion", () => {
      const run = make(), tree = run.directory("data");
      writeFileSync(path.join(run.path(tree), "fixture"), "owned"); run.seal(tree);
      symlinkSync("fixture", path.join(run.path(tree), "link"));
      assert.equal(run.cleanupFiles(), "CLEANUP_PENDING"); assert.equal(readFileSync(path.join(run.path(tree), "fixture"), "utf8"), "owned");
      unlinkSync(path.join(run.path(tree), "link"));
      linkSync(path.join(run.path(tree), "fixture"), path.join(run.path(tree), "hardlink"));
      assert.equal(run.cleanupFiles(), "CLEANUP_PENDING");
      unlinkSync(path.join(run.path(tree), "hardlink")); tree.status = "CREATED"; run.seal(tree); done(run);
    });
    await check("root replacement and symlink root are rejected", () => {
      const run = make(); run.fileResource("fixture.txt", "owned");
      const original = run.root, moved = original + "-held";
      renameSync(original, moved); symlinkSync(moved, original);
      assert.throws(() => RunResources.load(run.state.runId), /UNSAFE_ANCESTOR/);
      unlinkSync(original); renameSync(moved, original); done(run);
    });
    await check("unknown entry is preserved", () => {
      const run = make(); run.fileResource("fixture.txt", "owned");
      writeFileSync(path.join(run.root, "unknown"), "must survive");
      assert.equal(run.cleanupFiles(), "CLEANUP_PENDING"); assert(existsSync(path.join(run.root, "unknown")));
      unlinkSync(path.join(run.root, "unknown")); done(run);
    });
    await check("unreleased file handle prevents cleanup", async () => {
      const run = make(), file = run.fileResource("fixture.txt", "owned");
      // The holder is deliberately external to this run; it is still registered in the contract root.
      let started = false;
      const promise = runOwnedProcess(rootRun, process.execPath, ["-e", "const fs=require('fs');fs.openSync(process.argv[1],'r');setTimeout(()=>{},900);", run.path(file)],
        { timeoutMs: 5000, onRegistered: () => { started = true; } });
      while (!started) await sleep(10);
      await sleep(200);
      try { assert.equal(run.cleanupFiles(), "CLEANUP_PENDING"); assert.equal(run.state.cleanupErrors[0].code, "RESOURCE_IN_USE"); }
      finally { await promise; done(run); }
    });
    await check("live owner is not an orphan", () => { const run = make(); assert.throws(() => run.assertOrphan(), /OWNER_STILL_ACTIVE_OR_CHANGED/); done(run); });
    await check("PID reuse and unproven concurrent group member stay protected", () => {
      const m = { pid: 500001, parentPid: 1, pgid: 500001, lstart: "Mon Oct 19 01:00:00 2026", commandFingerprint: "a".repeat(64) };
      const c = classifyRegressionProcessGroupLedger({ ledger: [m], members: [{ ...m, lstart: "Tue Oct 20 01:00:00 2026" }, { ...m, pid: 500002 }], groupId: m.pid });
      assert.equal(c.matching.length, 0); assert.equal(c.drifted.length, 1); assert.equal(c.unproven.length, 1);
    });
    for (const signal of ["SIGINT", "SIGTERM", "timeout", "orphan", "orphan-lease"]) {
      await check(`real process exit path: ${signal}`, async () => {
        const id = randomUUID();
        let probePid;
        const promise = runOwnedProcess(rootRun, process.execPath, ["scripts/layered-regression-contract.mjs", "--probe", id, signal],
          { env: { PATH: process.env.PATH }, timeoutMs: 20000, onRegistered: (child) => { probePid = child.pid; } });
        const runFile = path.join(taskRoot, id, "resources.json");
        let state;
        for (let n = 0; n < 300; n++) {
          try { state = JSON.parse(readFileSync(runFile, "utf8")); } catch {}
          if (state?.resources.some((r) => r.kind === "process" && r.status === "CREATED") && state.fixtureReady) break;
          await sleep(10);
        }
        assert(state?.resources.some((r) => r.kind === "process" && r.status === "CREATED"), "probe must register its exact child before interruption");
        assert(state.fixtureReady, "probe child must install its signal handler before interruption");
        if (signal !== "timeout") {
          const owner = processSnapshot().find((p) => p.pid === probePid);
          assert.equal(owner?.lstart, state.parent.lstart);
          // SIGKILL is confined to this synthetic owner, after durable child registration.
          process.kill(probePid, signal.startsWith("orphan") ? "SIGKILL" : signal);
        }
        if (signal.startsWith("orphan")) {
          // The outer owner now correctly tracks the inner detached child too.
          // Prove the live-orphan barrier before awaiting the outer normal close.
          const observed = RunResources.load(id);
          for (let n = 0; n < 100 && processSnapshot().some((p) => p.pid === probePid); n++) await sleep(10);
          observed.assertOrphan();
          assert.equal(observed.cleanupFiles(), "CLEANUP_PENDING", "a still-live orphan child must block cleanup");
        }
        await promise;
        const run = RunResources.load(id); runs.push(run);
        if (signal.startsWith("orphan")) {
          run.assertOrphan();
          for (let n = 0; n < 100 && !run.processesClosed(); n++) await sleep(50);
          assert.equal(run.processesClosed(), true);
          const result = execFileSync(process.execPath, ["scripts/run-layered-regression.mjs", "recover", id], { cwd: repoRoot, encoding: "utf8" });
          assert.equal(JSON.parse(result).cleanup, "PASS");
          if (signal === "orphan-lease") assert.equal(existsSync(path.join(taskRoot, "active-run.json")), false);
        } else {
          assert.equal(run.state.cleanup, "PASS");
          assert.equal(run.state.firstError.code, signal === "timeout" ? "TIMEOUT" : "INTERRUPTED");
        }
      });
    }
    await check("exclusive admission blocks simultaneous normal runs", () => {
      const lease = acquireLayerLease();
      try { assert.throws(() => acquireLayerLease(), { code: "EEXIST" }); }
      finally { lease.release(); }
      assert.equal(existsSync(path.join(taskRoot, "active-run.json")), false);
    });
    await check("spawn failure releases a process with no PID", async () => {
      const run = make(); run.fileResource("fixture.txt", "owned");
      const outcome = await runOwnedProcess(run, path.join(run.root, "nonexistent-command"), []);
      assert.equal(outcome.spawnError, true); assert.equal(run.processesClosed(), true); done(run);
    });
    await check("recovery errors never turn into cleanup PASS", () => {
      const run = make(); run.state.business = "PASS"; run.state.recoveryErrors.push({ code: "SYNTHETIC_SHARED_SERVICE_CHANGED" }); run.save();
      assert.equal(run.cleanupFiles(), "CLEANUP_PENDING"); assert.equal(run.report().ok, false);
      run.state.recoveryHistory = [{ errors: run.state.recoveryErrors }]; run.state.recoveryErrors = []; run.save(); done(run);
    });
    await check("partial deletion recovers only sealed identities from a durable plan", () => {
      const run = make(), tree = run.directory("data");
      writeFileSync(path.join(run.path(tree), "a.txt"), "first"); writeFileSync(path.join(run.path(tree), "z.txt"), "second"); run.seal(tree);
      run.state.deletionPlan = [...tree.entries].sort((a, b) => b.relative.localeCompare(a.relative)).map((e) => run.deletion(tree, e, path.join(run.path(tree), e.relative))); run.save();
      const first = run.state.deletionPlan[0], fd = openSync(run.root, "r");
      try { execFileSync("/usr/bin/python3", ["-I", "-S", "scripts/helpers/regression-safe-unlink.py", JSON.stringify(first.capability)], { cwd: repoRoot, stdio: ["ignore", "ignore", "pipe", fd] }); }
      finally { closeSync(fd); }
      writeFileSync(path.join(run.path(tree), "unknown"), "protect");
      assert.equal(run.cleanupFiles(), "CLEANUP_PENDING"); assert(existsSync(path.join(run.path(tree), "a.txt")));
      unlinkSync(path.join(run.path(tree), "unknown")); done(run);
      assert(run.state.absentAfterDeleteIntent.includes("data/z.txt"));
    });
    await check("lease-only initialization crash has an exact recovery entry", async () => {
      const id = randomUUID(); let pid;
      const promise = runOwnedProcess(rootRun, process.execPath, ["scripts/layered-regression-contract.mjs", "--lease-only", id],
        { env: { PATH: process.env.PATH }, timeoutMs: 20000, onRegistered: (child) => { pid = child.pid; } });
      let lock;
      for (let n = 0; n < 200; n++) { try { lock = JSON.parse(readFileSync(path.join(taskRoot, "active-run.json"))); } catch {} if (lock?.runId === id) break; await sleep(10); }
      assert.equal(lock?.runId, id); assert.equal(processSnapshot().find((p) => p.pid === pid)?.lstart, lock.owner.lstart);
      process.kill(pid, "SIGKILL"); await promise;
      const recovered = JSON.parse(execFileSync(process.execPath, ["scripts/run-layered-regression.mjs", "recover", id], { cwd: repoRoot, encoding: "utf8" }));
      assert.equal(recovered.cleanup, "PASS"); assert.equal(recovered.ok, false); assert.equal(existsSync(path.join(taskRoot, "active-run.json")), false); runs.push(RunResources.load(id));
    });
    for (const signal of ["SIGINT", "SIGTERM"]) await check(`setup await is covered by whole-run ${signal}`, async () => {
      const id = randomUUID(); let pid;
      const promise = runOwnedProcess(rootRun, process.execPath, ["scripts/layered-regression-contract.mjs", "--setup-probe", id],
        { env: { PATH: process.env.PATH }, timeoutMs: 20000, onRegistered: (child) => { pid = child.pid; } });
      let state;
      for (let n = 0; n < 200; n++) { try { state = JSON.parse(readFileSync(path.join(taskRoot, id, "resources.json"))); } catch {} if (state?.resources.some((r) => r.status === "SEALED")) break; await sleep(10); }
      assert(state); assert.equal(processSnapshot().find((p) => p.pid === pid)?.lstart, state.parent.lstart);
      process.kill(pid, signal); await promise;
      const run = RunResources.load(id); runs.push(run); assert.equal(run.state.firstError.code, "INTERRUPTED"); assert.equal(run.state.cleanup, "PASS");
    });
    await check("completed container removal is recognized by exact absent ID", () => {
      const run = make();
      const resource = run.intent("container", "postgres", "synthetic removed-container receipt; read-only exact-ID absence check");
      Object.assign(resource, { id: digest(`synthetic-absent-a226-${run.state.runId}`), status: "REMOVE_INTENT" }); run.save(); closePostgres(run);
      assert.equal(resource.status, "RELEASED", JSON.stringify(run.state.recoveryErrors)); assert.equal(resource.disposition, "ABSENT_AFTER_REMOVE_INTENT"); done(run);
    });
    rootRun.state.business = "PASS"; rootRun.save();
  } catch (error) {
    rootRun.firstError("CONTRACT_ASSERTION", { name: ordinal, message: String(error.message).slice(0, 250) });
    console.error(error);
  } finally {
    rootRun.cleanupFiles();
    const result = rootRun.report({ cases, caseRuns: runs.map((r) => r.state.runId) });
    console.log(JSON.stringify({ ok: result.ok, runId: result.runId, passed: cases.length, cases, firstError: result.firstError,
      cleanup: result.cleanup, cleanupErrors: result.cleanupErrors, result: path.join(rootRun.root, "result.json") }, null, 2));
    process.exitCode = result.ok ? 0 : 1;
  }
}
function fileMetadata(file) {
  // Used only to close negative fixtures intentionally modified by this contract owner.
  const { lstatSync } = process.getBuiltinModule("fs"); const s = lstatSync(file);
  return { device: s.dev, inode: s.ino, uid: s.uid, kind: "file", nlink: s.nlink, size: s.size,
    mtimeMs: s.mtimeMs, ctimeMs: s.ctimeMs, sha256: digest(readFileSync(file)) };
}
