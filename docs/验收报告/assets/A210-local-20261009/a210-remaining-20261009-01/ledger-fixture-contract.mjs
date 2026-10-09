#!/usr/bin/env node

import assert from "node:assert/strict";
import { createHash, createPrivateKey, sign } from "node:crypto";
import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import {
  appendFileSync,
  chmodSync,
  closeSync,
  existsSync,
  linkSync,
  mkdtempSync,
  readFileSync,
  readSync,
  renameSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

import {
  initializeRegressionDetachedSpawnLedger,
  inspectUnreferencedRegressionDetachedSpawnLedger,
  readRegressionDetachedSpawnLedger,
  removeRegressionDetachedSpawnLedger,
  removeUnpublishedRegressionDetachedSpawnCapability
} from "file:///Users/linzhenyue/Documents/Codex/2026-10-05/task/a210-remaining-20261009-01/ledger-source-fixture/scripts/helpers/regression-detached-spawn-ledger.mjs";
import { readRegressionDockerWatchdogAck } from "file:///Users/linzhenyue/Documents/Codex/2026-10-05/task/a210-remaining-20261009-01/ledger-source-fixture/scripts/helpers/regression-docker-lease.mjs";
import {
  captureRegressionExecutionBaselineSync,
  createRegressionExecutionBaselineCapability
} from "file:///Users/linzhenyue/Documents/Codex/2026-10-05/task/a210-remaining-20261009-01/ledger-source-fixture/scripts/helpers/regression-execution-integrity.mjs";

const rootDir = "/Users/linzhenyue/Documents/Codex/2026-10-05/task/a210-remaining-20261009-01/ledger-source-fixture";
const directReportPath = path.join(import.meta.dirname, "ledger-fixture-result.json");
const ownedWatchdogProofs = [];
let lastChildDiagnostic = null;
let runtimeFailure = null;
assert(!Object.keys(process.env).some(key=>key.startsWith('JDY_REGRESSION_')||key==='NODE_OPTIONS'), 'outer direct environment must contain no inherited regression credentials or Node injection');
const guardPath = path.join(rootDir, "scripts/helpers/regression-child-process-guard.mjs");
const secretDir = mkdtempSync(path.join(import.meta.dirname, "ledger-fixture-owned-"));
chmodSync(secretDir, 0o700);
const runId = "1".repeat(32);
const childScript = "scripts/a10-entry-efficiency-regression.mjs";
let executionBaseline;

function closeCapability(capability) {
  for (const field of ["descriptor", "signingKeyDescriptor"]) {
    if (Number.isInteger(capability?.[field]) && capability[field] >= 0) {
      closeSync(capability[field]);
      capability[field] = -1;
    }
  }
}

async function createSealedLedger(index, expectedExit = 0) {
  const guardToken = String(index).repeat(32).slice(0, 32);
  const capability = initializeRegressionDetachedSpawnLedger({
    secretDir,
    index,
    runId,
    childScript,
    guardToken
  });
  const executionCapability = createRegressionExecutionBaselineCapability({
    secretDir,
    baseline: executionBaseline,
    rootDir
  });
  const source = `
    import { pathToFileURL } from "node:url";
    // Match production bootstrap: auth consumes its marker before guard import.
    await import(${JSON.stringify(pathToFileURL(path.join(rootDir, "scripts/helpers/regression-auth.mjs")).href)});
    process.env.JDY_REGRESSION_SECRET_REPORT_FD = "3";
    const guard = await import(pathToFileURL(process.argv[1]).href);
    guard.assertRegressionChildProcessGuardInstalled(process.env.JDY_REGRESSION_CHILD_GUARD_TOKEN);
    ${expectedExit === 1 ? 'throw new Error("A210_DIRECT_INTENTIONAL_CHILD_FAILURE");' : 'guard.sealRegressionDetachedSpawnLedger();'}
  `;
  let child;
  try {
    child = spawn(process.execPath, ["--no-addons", "--input-type=module", "--eval", source, guardPath], {
      cwd: rootDir,
      env: {
        ...process.env,
        JDY_REGRESSION_CHILD_GUARD_TOKEN: guardToken,
        JDY_REGRESSION_SECRET_REPORT_FD: "3",
        JDY_REGRESSION_DETACHED_SPAWN_LEDGER_FD: "4",
        JDY_REGRESSION_DETACHED_SPAWN_SIGNING_KEY_FD: "5",
        JDY_REGRESSION_DETACHED_SPAWN_LEDGER_PATH: capability.path,
        JDY_REGRESSION_DETACHED_SPAWN_LEDGER_REFERENCE: JSON.stringify(capability.reference),
        JDY_REGRESSION_DOCKER_WATCHDOG_PATH: path.join(rootDir, "scripts/helpers/regression-docker-lease-watchdog.mjs"),
        JDY_REGRESSION_DOCKER_WATCHDOG_ACK_FD: "7",
        JDY_REGRESSION_EXECUTION_BASELINE_FD: "8",
        JDY_REGRESSION_DOCKER_WATCHDOG_OWNER_FD: "9"
      },
      stdio: [
        "ignore", "ignore", "pipe", "pipe",
        capability.descriptor, capability.signingKeyDescriptor,
        "pipe", "pipe", executionCapability.descriptor, "pipe"
      ]
    });
  } finally {
    closeCapability(capability);
    closeCapability(executionCapability);
  }
  let stderr = "";
  child.stderr.on("data", (chunk) => { stderr += chunk.toString(); });
  const dockerAckPromise = collectDockerAck(child);
  dockerAckPromise.catch(()=>{});
  let primaryError;
  let exitTimer;
  try {
    await Promise.race([once(child,'exit'),new Promise((_,reject)=>{exitTimer=setTimeout(()=>reject(new Error('owned contract child did not exit within 20 seconds')),20000);})]);
    assert.equal(child.exitCode, expectedExit, stderr);
    if(expectedExit===1)assert(stderr.includes('A210_DIRECT_INTENTIONAL_CHILD_FAILURE'),'failure probe must contain its intentional child marker');
  } catch (error) { primaryError = error; }
  finally {
    clearTimeout(exitTimer);
    child.stdio[6].destroy();
    child.stdio[9].destroy();
  }
  const errorLine=stderr.split(/\r?\n/).find(line=>/^\s*(?:Error|AssertionError|TypeError):/.test(line));
  lastChildDiagnostic={pid:child.pid,actualExit:child.exitCode,expectedExit,stderrSha256:createHash('sha256').update(stderr).digest('hex'),errorLine:errorLine?errorLine.trim().replace(/[0-9a-f]{32}/g,'[run-token]').slice(0,600):null};
  const dockerAck = await dockerAckPromise;
  capability.expectedParentPid = child.pid;
  const verifiedAck = readRegressionDockerWatchdogAck({
    payload: dockerAck,
    ledgerFile: capability.reference.file,
    runId,
    guardToken,
    expectedIntentIds: [],
    expectedCompletedIds: [],
    requireSealed: true
  });
  const closedLedger = readRegressionDetachedSpawnLedger({ secretDir, reference: capability.reference, expectedParentPid: child.pid, requireClosed: true });
  assert.deepEqual(closedLedger.dockerIntents, [], "direct contract must perform zero actual Docker exec intents");
  assert.deepEqual(closedLedger.pendingDockerIntents, [], 'no pending actual Docker exec intents');
  assert.equal(closedLedger.sealed,true);assert.equal(closedLedger.hasPartialRecord,false);assert.equal(closedLedger.members.length,1);
  const member=closedLedger.members[0];
  assert.equal(member.parentPidAtProof,child.pid);assert.equal(member.pgidAtProof,member.pid);
  const deadline=Date.now()+5000;let terminal;
  do {
    let raw='';
    try{raw=execFileSync('/bin/ps',['-p',String(member.pid),'-o','pid=,pgid=,lstart=,state='],{encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();}
    catch(error){if(error.status===1){terminal={absent:true};break;}throw Error('owned watchdog state query failed');}
    const match=/^(\d+)\s+(\d+)\s+(\S+\s+\S+\s+\d+\s+\S+\s+\d+)\s+(\S+)$/.exec(raw);
    assert(match,'owned watchdog state format');
    if(match[3].replace(/\s+/g,' ')!==member.lstart){terminal={originalIdentityAbsent:true,pidReused:true};break;}
    assert.equal(Number(match[1]),member.pid);assert.equal(Number(match[2]),member.pgidAtProof);
    if(match[4].startsWith('Z')){terminal={zombieCannotExecute:true};break;}
    await new Promise(resolve=>setTimeout(resolve,100));
  }while(Date.now()<deadline);
  assert(terminal,'owned watchdog must be terminal after exact OWNER_EOF acknowledgement');
  ownedWatchdogProofs.push({ childPid: child.pid, childExitCode: child.exitCode, dockerIntents: 0, members: closedLedger.members, safeSummary: closedLedger.safeSummary,terminal,ack:{trigger:verifiedAck.trigger,sealed:verifiedAck.sealed,partialLedgerRecord:verifiedAck.partialLedgerRecord,ok:verifiedAck.ok,intentIds:verifiedAck.intentIds,completedIds:verifiedAck.completedIds,cleanedIds:verifiedAck.cleanedIds,errors:verifiedAck.errors} });
  if (primaryError) throw primaryError;
  return capability;
}

function collectDockerAck(child) {
  return new Promise((resolve, reject) => {
    let payload = "";
    const timer = setTimeout(() => reject(new Error("Docker watchdog acknowledgement timed out")), 30_000);
    child.stdio[7].on("data", (chunk) => { payload += chunk.toString(); });
    child.stdio[7].once("error", reject);
    child.stdio[7].once("close", () => {
      clearTimeout(timer);
      resolve(payload);
    });
  });
}

function readOwnedLedger(capability, options = {}) {
  return readRegressionDetachedSpawnLedger({
    secretDir,
    reference: capability.reference,
    expectedParentPid: capability.expectedParentPid,
    ...options
  });
}

function restoreLedger(file, content) {
  writeFileSync(file, content, { mode: 0o600 });
  chmodSync(file, 0o600);
}

try {
  executionBaseline = captureRegressionExecutionBaselineSync({ rootDir });
  const sealed = await createSealedLedger(1);
  const sealedRead = readOwnedLedger(sealed, {
    requireClosed: true
  });
  assert.equal(sealedRead.sealed, true);
  assert.equal(sealedRead.headerOnly, false);
  assert.equal(sealedRead.members.length, 1);
  assert.deepEqual(sealedRead.dockerIntents, []);
  const original = readFileSync(sealed.path);
  assert.equal(sealedRead.safeSummary.bytes, original.length);
  assert.equal(sealedRead.safeSummary.sha256, createHash("sha256").update(original).digest("hex"));
  assert.deepEqual(sealedRead.safeSummary.docker, { intent: 0, active: 0, completed: 0, aborted: 0, pending: 0,
    tools: { psql: 0, "redis-cli": 0, pg_dump: 0, createdb: 0, dropdb: 0 } });
  assert.equal(sealedRead.safeSummary.spawn.spawned, 1);

  const lines = original.toString("utf8").trimEnd().split("\n");
  assert.equal(lines.length, 4,
    "an empty owned-group ledger must contain header, watchdog intent/member, and seal");
  restoreLedger(sealed.path, `${lines.slice(0, -1).join("\n")}\n`);
  assert.throws(() => readOwnedLedger(sealed, {
    requireClosed: true
  }), /unclosed spawn intent/, "tail truncation must remove the required seal");

  restoreLedger(sealed.path, original);
  const forgedSeal = JSON.parse(lines.at(-1));
  forgedSeal.signature = `${forgedSeal.signature[0] === "A" ? "B" : "A"}${forgedSeal.signature.slice(1)}`;
  restoreLedger(sealed.path, `${lines.slice(0, -1).join("\n")}\n${JSON.stringify(forgedSeal)}\n`);
  assert.throws(() => readOwnedLedger(sealed, {
    requireClosed: true
  }), /signature is invalid/, "a forged seal must never close the ledger");

  restoreLedger(sealed.path, original);
  appendFileSync(sealed.path, "{}\n");
  assert.throws(() => readOwnedLedger(sealed, {
    requireClosed: true
  }), /record after its seal|record sequence is invalid/,
  "records after the signed seal must be rejected");

  restoreLedger(sealed.path, original);
  appendFileSync(sealed.path, "{");
  assert.equal(readOwnedLedger(sealed).safeSummary.partial, true);
  assert.throws(() => readOwnedLedger(sealed, {
    requireClosed: true
  }), /unclosed spawn intent/, "a partial tail must fail closed");

  restoreLedger(sealed.path, original);
  // A real signed fixture proves aborted intents remain in admitted/tool totals.
  const counted = initializeRegressionDetachedSpawnLedger({ secretDir, index: 4, runId, childScript, guardToken: "4".repeat(32) });
  try {
    const buffer = Buffer.alloc(8192);
    const length = readSync(counted.signingKeyDescriptor, buffer, 0, buffer.length, 0);
    const key = createPrivateKey({ key: Buffer.from(JSON.parse(buffer.subarray(0, length).toString()).privateKey, "base64"), format: "der", type: "pkcs8" });
    const canonical = record => Buffer.from(JSON.stringify(Object.fromEntries(Object.entries(record).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0))));
    let sequence = 0, previousHash = createHash("sha256").update(canonical(JSON.parse(readFileSync(counted.path, "utf8").trim()))).digest("hex");
    const append = value => {
      const row = { ...value, sequence: ++sequence, previousHash };
      row.signature = sign(null, canonical(row), key).toString("base64");
      appendFileSync(counted.path, JSON.stringify(row) + "\n");
      previousHash = createHash("sha256").update(canonical(row)).digest("hex");
    };
    for (let i = 1; i <= 3; i++) {
      const id = String(i).repeat(32);
      append({ type: "docker-intent", id, container: "jdy-erp-postgres", containerId: "a".repeat(64), containerStartedAt: "2026-10-04T00:00:00Z",
        daemonId: "11111111-1111-4111-8111-111111111111", endpointFingerprint: "b".repeat(64), imageId: "sha256:" + "c".repeat(64),
        tool: "psql", applicationName: "jdy_regression_" + id });
      if (i < 3) append({ type: i === 1 ? "docker-completed" : "docker-aborted", id });
    }
    const summary = readRegressionDetachedSpawnLedger({ secretDir, reference: counted.reference }).safeSummary;
    assert.deepEqual(summary.docker, { intent: 3, active: 2, completed: 1, aborted: 1, pending: 1,
      tools: { psql: 3, "redis-cli": 0, pg_dump: 0, createdb: 0, dropdb: 0 } });
    assert.equal(summary.sealed, false);
    assert(!JSON.stringify(summary).includes("jdy_regression_"));
    assert(!JSON.stringify(summary).includes("4".repeat(32)));
    appendFileSync(counted.path, "{");
    assert.equal(readRegressionDetachedSpawnLedger({ secretDir, reference: counted.reference }).safeSummary.partial, true);
    appendFileSync(counted.path, Buffer.from([0xe4]));
    const partial = readRegressionDetachedSpawnLedger({ secretDir, reference: counted.reference }).safeSummary;
    const partialBytes = readFileSync(counted.path);
    assert.equal(partial.bytes, partialBytes.length);
    assert.equal(partial.sha256, createHash("sha256").update(partialBytes).digest("hex"));
  } finally { closeCapability(counted); }
  const hardlink = path.join(secretDir, "ledger-hardlink");
  linkSync(sealed.path, hardlink);
  assert.throws(() => readOwnedLedger(sealed, {
    requireClosed: true
  }), /not one private owned file/);
  unlinkSync(hardlink);

  const backup = `${sealed.path}.owned-backup`;
  renameSync(sealed.path, backup);
  symlinkSync(backup, sealed.path);
  assert.throws(() => readOwnedLedger(sealed, {
    requireClosed: true
  }), /not one private owned file/);
  unlinkSync(sealed.path);
  renameSync(backup, sealed.path);

  appendFileSync(sealed.path, Buffer.alloc(1024 * 1024, 0x20));
  assert.throws(() => readOwnedLedger(sealed, {
    requireClosed: true
  }), /identity or size changed/);
  restoreLedger(sealed.path, original);

  const headerOnly = initializeRegressionDetachedSpawnLedger({
    secretDir,
    index: 2,
    runId,
    childScript,
    guardToken: "2".repeat(32)
  });
  closeCapability(headerOnly);
  const recoveredHeader = inspectUnreferencedRegressionDetachedSpawnLedger({
    secretDir,
    file: headerOnly.reference.file,
    runId,
    requireClosed: true
  });
  assert.equal(recoveredHeader.headerOnly, true,
    "an unpublished start-gated child ledger may be recovered from its signed header alone");
  assert.throws(() => removeRegressionDetachedSpawnLedger({
    secretDir,
    reference: headerOnly.reference,
    expectedParentPid: 0
  }), /unclosed spawn intent/, "header-only cleanup requires an explicit safe-terminal opt-in");
  removeRegressionDetachedSpawnLedger({
    secretDir,
    reference: headerOnly.reference,
    expectedParentPid: 0,
    allowHeaderOnly: true
  });
  assert.equal(existsSync(headerOnly.path), false,
    "an explicitly allowed header-only ledger must be removable");

  const provisionalFile = ".003.detached-processes.jsonl.0123456789abcdef.tmp";
  writeFileSync(path.join(secretDir, provisionalFile), "partial", { mode: 0o600, flag: "wx" });
  removeUnpublishedRegressionDetachedSpawnCapability({ secretDir, file: provisionalFile });
  assert.equal(existsSync(path.join(secretDir, provisionalFile)), false);

  removeRegressionDetachedSpawnLedger({
    secretDir,
    reference: sealed.reference,
    expectedParentPid: sealed.expectedParentPid
  });
  assert.equal(existsSync(sealed.path), false);
  const failedChild = await createSealedLedger(5, 1);
  const failedChildClosed = readOwnedLedger(failedChild, { requireClosed: true });
  assert.equal(failedChildClosed.sealed, true, 'nonzero child exit is automatically sealed by installed guard');
  assert.deepEqual(failedChildClosed.dockerIntents, []);
  removeRegressionDetachedSpawnLedger({secretDir,reference:failedChild.reference,expectedParentPid:failedChild.expectedParentPid});
  assert.equal(existsSync(failedChild.path),false,'nonzero-child ledger removed only after exact owned closure');
  const directResult = {
    ok: true,
    scope: "Current-helper-byte-bound direct contract in a real temporary Git source fixture",
    originalMainEntryPassClaimed: false,
    formalWrites: false,
    actualDockerExecIntents: 0,
    noERPIdentitiesOrPasswords: true,
    ownedWatchdogProofs,
    nonzeroChildFailureCleanupVerified: true,
    failureProbe: 'Guard-installed child throws; actual exit1 auto-seal and OWNER_EOF acknowledgement plus watchdog terminal verified; not an unsealed/SIGKILL probe',
    signedSealVerified: true,
    tailTruncationRejected: true,
    forgedSealRejected: true,
    postSealAppendRejected: true,
    partialTailRejected: true,
    inodeSafetyVerified: true,
    unpublishedHeaderRecovered: true,
    headerOnlySafeTerminalVerified: true,
    provisionalCapabilityRecovered: true
  };
  writeFileSync(directReportPath, JSON.stringify(directResult, null, 2) + "\n");
  console.log(JSON.stringify({ok:true,scope:directResult.scope,actualDockerExecIntents:0}));
} catch(error) {
  runtimeFailure=error;
  writeFileSync(directReportPath,JSON.stringify({ok:false,scope:"direct detached ledger contract",errorKind:error.name,errorMessage:String(error.message).slice(0,1500),ownedWatchdogProofs,lastChildDiagnostic,secretDirRetained:true},null,2)+"\n");
  console.log(JSON.stringify({ok:false,errorKind:error.name,errorMessage:String(error.message).slice(0,1000)}));
  process.exitCode=1;
} finally {
  if(!runtimeFailure){
    rmSync(secretDir,{recursive:true,force:true});
    assert.equal(existsSync(secretDir),false,'owned ledger directory removed');
    const saved=JSON.parse(readFileSync(directReportPath,'utf8'));saved.ownedTemporaryDirectoryRemoved=true;
    writeFileSync(directReportPath,JSON.stringify(saved,null,2)+'\n');
  }
}
