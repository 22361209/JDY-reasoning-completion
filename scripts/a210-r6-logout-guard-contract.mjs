#!/usr/bin/env node
// Uses the existing real child guard/ledger/watchdog protocol, without ERP I/O.
import assert from "node:assert/strict";
import { randomBytes, createHash } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { closeSync, mkdtempSync, chmodSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { initializeRegressionDetachedSpawnLedger, readRegressionDetachedSpawnLedger, removeRegressionDetachedSpawnLedger } from "./helpers/regression-detached-spawn-ledger.mjs";
import { readRegressionDockerWatchdogAck } from "./helpers/regression-docker-lease.mjs";
import { captureRegressionExecutionBaselineSync, createRegressionExecutionBaselineCapability } from "./helpers/regression-execution-integrity.mjs";

const rootDir = path.resolve(import.meta.dirname, "..");
const secretDir = mkdtempSync(path.join(tmpdir(), "jdy-r6-logout-guard-")); chmodSync(secretDir, 0o700);
writeFileSync(path.join(secretDir, "owner.json"), "{}\n", {mode: 0o600});
const token = randomBytes(16).toString("hex"), runId = randomBytes(16).toString("hex");
const baseline = captureRegressionExecutionBaselineSync({rootDir});
const capability = createRegressionExecutionBaselineCapability({secretDir, baseline, rootDir});
const ledger = initializeRegressionDetachedSpawnLedger({secretDir, index: 1, runId,
  childScript: "scripts/a210-r6-logout-guard-contract.mjs", guardToken: token});
const calls = [], sockets = new Set(), ids = new Map(); let nextId = 0;
const server = createServer((req, res) => {
  assert.equal(req.headers.cookie, "R6-guard-contract-cookie");
  calls.push({path: req.url, method: req.method, socket: ids.get(req.socket)}); req.resume();
  res.writeHead(200, {"Content-Type": "application/json", Connection: "keep-alive"});
  res.end(req.url === "/api/system/logout" ? '{"ok":true}' : '{"authenticated":false}');
});
server.keepAliveTimeout = 60_000;
server.on("connection", socket => { sockets.add(socket); ids.set(socket, ++nextId); socket.once("close", () => sockets.delete(socket)); });
server.listen(0, "127.0.0.1"); await once(server, "listening");
const origin = `http://127.0.0.1:${server.address().port}`;
const source = `
  const auth = await import(${JSON.stringify(new URL("./helpers/regression-auth.mjs", import.meta.url).href)});
  process.env.JDY_REGRESSION_SECRET_REPORT_FD = "3";
  const guard = await import(${JSON.stringify(new URL("./helpers/regression-child-process-guard.mjs", import.meta.url).href)});
  guard.assertRegressionChildProcessGuardInstalled(process.env.JDY_REGRESSION_CHILD_GUARD_TOKEN);
  await auth.logoutApiSession(${JSON.stringify(origin)}, "R6-guard-contract-cookie");
  console.log(JSON.stringify({ok:true, guardedLogout:true, authImportedBeforeGuard:true}));
`;
let child, timeout, ackTimer, closed = false;
const environment = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("JDY_REGRESSION_")));
try {
  child = spawn(process.execPath, ["--no-addons", "--input-type=module", "--eval", source], {
    cwd: rootDir, detached: process.platform !== "win32",
    env: {...environment, JDY_REGRESSION_CHILD_GUARD_TOKEN: token, JDY_REGRESSION_SECRET_REPORT_FD: "3",
      JDY_REGRESSION_DETACHED_SPAWN_LEDGER_FD: "4", JDY_REGRESSION_DETACHED_SPAWN_SIGNING_KEY_FD: "5",
      JDY_REGRESSION_DETACHED_SPAWN_LEDGER_PATH: ledger.path,
      JDY_REGRESSION_DETACHED_SPAWN_LEDGER_REFERENCE: JSON.stringify(ledger.reference),
      JDY_REGRESSION_DOCKER_WATCHDOG_PATH: path.join(rootDir, "scripts/helpers/regression-docker-lease-watchdog.mjs"),
      JDY_REGRESSION_DOCKER_WATCHDOG_ACK_FD: "7", JDY_REGRESSION_EXECUTION_BASELINE_FD: "8",
      JDY_REGRESSION_DOCKER_WATCHDOG_OWNER_FD: "9"},
    stdio: ["ignore", "pipe", "pipe", "pipe", ledger.descriptor, ledger.signingKeyDescriptor, "pipe", "pipe", capability.descriptor, "pipe"]
  });
} finally {
  closeSync(ledger.descriptor); ledger.descriptor = -1;
  closeSync(ledger.signingKeyDescriptor); ledger.signingKeyDescriptor = -1;
  closeSync(capability.descriptor); capability.descriptor = -1;
}
let stdout = "", stderr = "", ack = "";
const childClosed = once(child, "close");
child.stdout.on("data", chunk => { stdout += chunk; }); child.stderr.on("data", chunk => { stderr += chunk; });
const ackPromise = new Promise((resolve, reject) => {
  ackTimer = setTimeout(() => reject(new Error("R6 watchdog acknowledgement timed out")), 40_000);
  child.stdio[7].on("data", chunk => { ack += chunk; }); child.stdio[7].once("error", reject);
  child.stdio[7].once("close", () => { clearTimeout(ackTimer); resolve(ack); });
});
ackPromise.catch(() => {});
try {
  await Promise.race([Promise.all([once(child, "exit"), once(child.stdio[3], "close")]),
    new Promise((_, reject) => { timeout = setTimeout(() => reject(new Error("R6 guarded logout timed out")), 30_000); })]);
  clearTimeout(timeout); child.stdio[9].destroy(); const payload = await ackPromise;
  await Promise.race([childClosed, new Promise((_, reject) => {
    timeout = setTimeout(() => reject(new Error("R6 child stdio did not close")), 5_000);
  })]);
  clearTimeout(timeout);
  // Guard diagnostics remain private on failure, including any capability data.
  if (child.exitCode !== 0) {
    writeFileSync(path.join(secretDir, "child-error.txt"), stderr, {mode: 0o600});
    throw new Error(`R6 guarded logout failed; private diagnostic retained at ${secretDir}`);
  }
  const report = JSON.parse(stdout.trim().split(/\r?\n/).at(-1)); assert.equal(report.ok, true);
  assert.deepEqual(calls.map(c => [c.path, c.method]), [["/api/system/logout", "POST"], ["/api/system/session", "GET"]]);
  assert.equal(new Set(calls.map(c => c.socket)).size, 2); assert.equal(sockets.size, 0);
  const terminal = readRegressionDetachedSpawnLedger({secretDir, reference: ledger.reference, expectedParentPid: child.pid, requireClosed: true});
  assert.equal(terminal.pendingIntentIds.length, 0); assert.equal(terminal.members.length, 1);
  assert.equal(terminal.sealed, true); assert.deepEqual(terminal.dockerIntents, []);
  readRegressionDockerWatchdogAck({payload, ledgerFile: ledger.reference.file, runId, guardToken: token,
    expectedIntentIds: [], expectedCompletedIds: [], requireSealed: true});
  const member = terminal.members[0]; let watchdogExited = false;
  for (let attempt = 0; attempt < 60; attempt++) {
    const observed = spawnSync("/bin/ps", ["-ww", "-p", String(member.pid), "-o", "pid=,pgid=,lstart=,command="], {encoding: "utf8"});
    if (observed.status === 1 && observed.stdout.trim() === "") { watchdogExited = true; break; }
    assert.equal(observed.status, 0, "watchdog process observation failed");
    const match = observed.stdout.trim().match(/^(\d+)\s+(\d+)\s+(\S+\s+\S+\s+\d+\s+\S+\s+\d+)\s+(.+)$/);
    assert(match, "watchdog process identity is unproven");
    assert.equal(Number(match[1]), member.pid); assert.equal(Number(match[2]), member.pgidAtProof);
    assert.equal(match[3].trim().replace(/\s+/g, " "), member.lstart);
    assert.equal(createHash("sha256").update(match[4]).digest("hex"), member.commandFingerprint);
    await sleep(50);
  }
  assert(watchdogExited, "signed watchdog identity did not exit; preserve private evidence");
  closed = true;
  console.log(JSON.stringify({ok: true, ...report, requests: 2, distinctSockets: 2, socketsRemaining: 0,
    ledgerSealed: true, pendingIntents: 0, dockerIntents: 0, watchdogAckVerified: true, watchdogExited: true, childStdioClosed: true,
    executionRootDigest: baseline.rootDigest,
    authSourceSha256: createHash("sha256").update(readFileSync(path.join(rootDir, "scripts/helpers/regression-auth.mjs"))).digest("hex")}, null, 2));
} finally {
  clearTimeout(timeout); clearTimeout(ackTimer);
  child.stdio[9].destroy();
  if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
  server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
  if (closed) {
    removeRegressionDetachedSpawnLedger({secretDir, reference: ledger.reference, expectedParentPid: child.pid});
    rmSync(secretDir, {recursive: true, force: true});
  }
}
