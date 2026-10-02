import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { setTimeout as sleep } from "node:timers/promises";
import { test } from "node:test";
import { createRegressionProcessTreeController } from "../helpers/regression-process-tree.mjs";

// The production snapshot adapter is private. Keep its real ps invocation and
// projection here so the test can observe automatic ticks without forcing refresh.
function snapshotProcesses() {
  const output = execFileSync("ps", ["-ww", "-axo", "pid=,ppid=,state=,lstart=,comm="], {
    encoding: "utf8", stdio: ["ignore", "pipe", "pipe"]
  });
  return output.split(/\r?\n/).flatMap(line => {
    const match = line.match(/^\s*(\d+)\s+(\d+)\s+(\S+)\s+(\S+\s+\S+\s+\d+\s+\S+\s+\d+)\s+(.+)$/);
    return match ? [{ pid: Number(match[1]), parentPid: Number(match[2]), state: match[3],
      lstart: match[4].replace(/\s+/g, " "), command: match[5] }] : [];
  });
}

const live = row => row && !row.state.startsWith("Z");
const sameIdentity = (left, right) => left && right && left.pid === right.pid
  && left.lstart === right.lstart && left.command === right.command;

async function waitFor(predicate, label) {
  const deadline = Date.now() + 6_000;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await sleep(25);
  }
  throw new Error(`timed out waiting for ${label}`);
}

const descendantSource = `
  process.on("SIGTERM", () => {});
  console.log("ready");
  setInterval(() => {}, 1000);
`;
const leaderSource = `
  const { spawn } = require("node:child_process");
  process.stdin.once("data", () => {
    const child = spawn(process.execPath, ["-e", ${JSON.stringify(descendantSource)}], {
      detached: false, stdio: ["ignore", "pipe", "inherit"]
    });
    console.log("descendant:" + child.pid);
    child.stdout.once("data", () => console.log("descendant-ready"));
  });
  console.log("leader-ready");
  setInterval(() => {}, 1000);
`;

test("A208 1000ms monitor discovers and stabilizes a real descendant, then cleans it after leader exit", async t => {
  const leader = spawn(process.execPath, ["-e", leaderSource], {
    detached: false, stdio: ["pipe", "pipe", "inherit"]
  });
  const reader = createInterface({ input: leader.stdout });
  const lines = [];
  let descendantPid = 0;
  let spawnError;
  leader.on("error", error => { spawnError = error; });
  reader.on("line", line => {
    lines.push(line);
    if (/^descendant:\d+$/.test(line)) descendantPid = Number(line.slice("descendant:".length));
  });
  const identities = new Map();
  let automatic = false;
  let automaticSnapshots = 0;
  const descendantObservations = [];
  const processInfo = { child: leader };
  const controller = createRegressionProcessTreeController({
    pollIntervalMs: 1000,
    // Leave the production 400ms stabilization and signal adapters unchanged.
    snapshotProcesses: () => {
      const rows = snapshotProcesses();
      const root = rows.find(row => row.pid === leader.pid && live(row));
      if (root && !identities.has(root.pid)) identities.set(root.pid, root);
      const descendant = rows.find(row => row.pid === descendantPid && live(row));
      if (descendant && descendant.parentPid === leader.pid && sameIdentity(root, identities.get(leader.pid))) {
        if (!identities.has(descendant.pid)) identities.set(descendant.pid, descendant);
      }
      if (automatic) {
        automaticSnapshots += 1;
        if (descendant) descendantObservations.push({ at: Date.now(), identity: descendant });
      }
      return rows;
    }
  });
  let registered = false;
  let retainedAfterLeaderExit = false;
  try {
    await waitFor(() => { if (spawnError) throw spawnError; return lines.includes("leader-ready"); }, "leader readiness");
    controller.register(processInfo);
    registered = true;
    automatic = true;
    // The descendant does not exist at registration: only an automatic monitor
    // can discover it before the first isAlive/signal call below.
    leader.stdin.write("spawn\n");
    await waitFor(() => Number.isInteger(descendantPid) && descendantPid > 1
      && lines.includes("descendant-ready"), "stubborn descendant readiness");
    await waitFor(() => descendantObservations.length >= 2
      && descendantObservations.at(-1).at - descendantObservations[0].at >= 400,
    "two automatic observations spanning the production stabilization window");
    automatic = false;
    assert(automaticSnapshots >= 2);
    assert(descendantObservations.every(observation => sameIdentity(observation.identity, identities.get(descendantPid))));
    assert(descendantObservations.every(observation => observation.identity.parentPid === leader.pid));

    // Exiting the direct child does not refresh the controller. The descendant
    // must already have been discovered and stabilized by the 1000ms monitor.
    leader.kill("SIGTERM");
    await waitFor(() => leader.exitCode !== null || leader.signalCode !== null, "leader exit");
    const reparented = snapshotProcesses().find(row => row.pid === descendantPid && live(row));
    assert(sameIdentity(reparented, identities.get(descendantPid)));
    assert.notEqual(reparented.parentPid, leader.pid);
    assert.equal(controller.isAlive(processInfo), true, "known descendant must survive leader exit in the ownership ledger");
    retainedAfterLeaderExit = true;
    assert.deepEqual(controller.signal(processInfo, "SIGTERM"), [descendantPid]);
    await sleep(100);
    assert(live(snapshotProcesses().find(row => row.pid === descendantPid)), "stubborn descendant must survive TERM");
    assert.deepEqual(controller.signal(processInfo, "SIGKILL"), [descendantPid]);
    await waitFor(() => !snapshotProcesses().some(row => row.pid === descendantPid && live(row)), "descendant SIGKILL cleanup");
    assert.equal(controller.isAlive(processInfo), false);
  } finally {
    automatic = false;
    try {
      const before = snapshotProcesses();
      const root = before.find(row => row.pid === leader.pid && live(row));
      if (root && !identities.has(root.pid) && leader.exitCode === null && leader.signalCode === null) identities.set(root.pid, root);
      if (sameIdentity(root, identities.get(leader.pid))) {
        // Also capture an owned child if an early assertion preceded its stdout.
        for (const row of before.filter(row => row.parentPid === leader.pid && live(row))) {
          if (!identities.has(row.pid)) identities.set(row.pid, row);
        }
      }
      for (const identity of [...identities.values()].sort((left, right) => Number(left.pid === leader.pid) - Number(right.pid === leader.pid))) {
        const current = snapshotProcesses().find(row => row.pid === identity.pid && live(row));
        if (!current) continue;
        assert(sameIdentity(current, identity), "test cleanup refuses a reused process identity");
        try { process.kill(identity.pid, "SIGKILL"); } catch (error) { if (error.code !== "ESRCH") throw error; }
      }
      await waitFor(() => !snapshotProcesses().some(row => live(row) && identities.has(row.pid)), "all test process cleanup");
      if (registered) assert.equal(controller.isAlive(processInfo), false, "final refresh must stop the monitor");
    } finally {
      reader.close();
      leader.stdin.destroy();
      leader.stdout.destroy();
    }
  }
  t.diagnostic(JSON.stringify({ pollIntervalMs: 1000, identityStabilizationMs: 400, automaticSnapshots,
    automaticDescendantObservations: descendantObservations.length, retainedAfterLeaderExit, processesRemaining: 0 }));
});
