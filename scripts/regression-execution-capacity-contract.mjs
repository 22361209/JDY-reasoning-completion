import assert from "node:assert/strict";
import child from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { syncBuiltinESMExports } from "node:module";
import { RunResources, runOwnedProcess, processSnapshot } from "./helpers/layered-regression-resources.mjs";

const rootDir = path.resolve(import.meta.dirname, "..");
const helper = "scripts/helpers/regression-execution-integrity.mjs";
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const chunk = 1024 * 1024, fileLimit = 512 * chunk, totalLimit = 4 * fileLimit;
const boundFiles = [helper, "scripts/regression-execution-capacity-contract.mjs",
  "scripts/regression-execution-integrity-contract.mjs", "scripts/regression-readonly-list-contract.mjs",
  "scripts/run-regression-tier.mjs", "scripts/helpers/regression-child-process-guard.mjs", "config/regression-manifest.json"];
const binding = () => Object.fromEntries(boundFiles.map(file => [file, sha(fs.readFileSync(path.join(rootDir, file)))]));

if (process.argv.length === 2) {
  const run = RunResources.create("contract-execution-capacity");
  const fixtures = run.directory("fixtures", "small fixtures and private baseline payloads; no large files");
  const outputs = run.directory("outputs", "bounded worker/probe output, deleted after assertions");
  const cases = [], workers = [];
  run.state.binding = binding(); run.save();
  async function invoke(label, args, env = {}) {
    const log = path.join(run.path(outputs), `worker-${workers.length}.log`), fd = fs.openSync(log, "wx", 0o600);
    let outcome;
    try { outcome = await runOwnedProcess(run, process.execPath, args,
      { env: { PATH: "/usr/bin:/bin", ...env }, log: fd, timeoutMs: 120000 }); }
    finally { fs.closeSync(fd); }
    const output = fs.readFileSync(log, "utf8");
    workers.push({ label, outcome, bytes: Buffer.byteLength(output), sha256: sha(output) });
    run.state.workers = workers; run.save();
    assert.equal(outcome.interrupted, null); assert.equal(outcome.signal, null);
    assert.equal(outcome.monitorError, null); assert.equal(outcome.timedOut, false); assert.notEqual(outcome.spawnError, true);
    assert.equal(outcome.code, 0, output.slice(-6000));
    const report = JSON.parse(output); assert.equal(report.ok, true);
    workers.at(-1).report = report; cases.push(...report.cases); run.state.workers = workers; run.save();
  }
  try {
    for (const mode of ["synthetic", "repository"])
      await invoke(mode, [import.meta.filename, "--owned-worker", run.state.runId, mode]);
    await invoke("real-runner-before-services", ["--import", "data:text/javascript;base64," + Buffer.from(runnerProbe()).toString("base64"),
      path.join(rootDir, "scripts/run-regression-tier.mjs"), "smoke", "--only", "scripts/a94-tax-amount-regression.mjs"]);
    assert.deepEqual(binding(), run.state.binding);
    run.state.business = "PASS";
  } catch (error) { run.firstError("EXECUTION_CAPACITY_CONTRACT_ASSERTION", { message: error.message }); }
  finally {
    for (const resource of [fixtures, outputs]) {
      try { if (resource.status === "CREATED") run.seal(resource); }
      catch (error) { run.state.cleanupErrors.push({ code: error.code || "SEAL_FAILED" }); run.save(); }
    }
    run.cleanupFiles();
    const result = run.report({ checks: cases.length, cases, workers, servicesContacted: 0, testsExecutedInFull: 0 });
    console.log(JSON.stringify({ ok: result.ok, runId: result.runId, checks: cases.length, business: result.business,
      cleanup: result.cleanup, firstError: result.firstError, cleanupErrors: result.cleanupErrors, result: path.join(run.root, "result.json") }, null, 2));
    process.exit(result.ok ? 0 : 1);
  }
}

assert.equal(process.argv.length, 5); assert.equal(process.argv[2], "--owned-worker");
const owner = RunResources.load(process.argv[3]), mode = process.argv[4];
assert(["synthetic", "repository"].includes(mode));
assert.equal(process.ppid, owner.state.parent.pid);
assert(processSnapshot().some(p => p.pid === owner.state.parent.pid && p.lstart === owner.state.parent.lstart));
const fixture = owner.state.resources.find(r => r.kind === "tree" && r.relative === "fixtures" && r.status === "CREATED");
assert(fixture);
const directory = path.join(owner.path(fixture), mode); fs.mkdirSync(directory, { mode: 0o700 });
const cases = [];
function check(label, fn) { fn(); cases.push({ label, status: "PASS" }); }
const imports = () => import("./helpers/regression-execution-integrity.mjs");

if (mode === "repository") {
  const api = await imports();
  let baseline, reference, consumed;
  check("real oversized repository capture and full source verification", () => {
    baseline = api.captureRegressionExecutionBaselineSync({ rootDir });
    assert(baseline.totalBytes > fileLimit && baseline.totalBytes <= totalLimit);
    assert.equal(api.assertRegressionExecutionBaselineSync({ rootDir, baseline }), baseline.rootDigest);
  });
  check("real baseline persists and reads with unchanged version and ownership", () => {
    reference = api.persistRegressionExecutionBaselineSync({ lockDir: directory, baseline, runId: "c".repeat(32), rootDir });
    assert(reference.size < api.regressionExecutionLimits.maximumBaselineBytes);
    assert.deepEqual(api.readPersistedRegressionExecutionBaselineSync({ lockDir: directory, reference, rootDir }), baseline);
  });
  check("real oversized baseline passes an unlinked private capability", () => {
    const capability = api.createRegressionExecutionBaselineCapability({ secretDir: directory, baseline, rootDir });
    try { consumed = api.consumeRegressionExecutionBaselineCapabilitySync(capability.descriptor, rootDir); }
    finally { fs.closeSync(capability.descriptor); }
    assert.deepEqual(consumed, baseline);
  });
  check("real source verification survives public open and close guards", () => {
    const open = fs.openSync, close = fs.closeSync;
    try {
      fs.openSync = fs.closeSync = () => { throw new Error("PUBLIC_DESCRIPTOR_BOUNDARY"); }; syncBuiltinESMExports();
      assert.equal(api.assertRegressionExecutionBaselineSync({ rootDir, baseline: consumed }), baseline.rootDigest);
    } finally { fs.openSync = open; fs.closeSync = close; syncBuiltinESMExports(); }
  });
  check("full clean-workspace policy remains enforced", () => {
    assert.throws(() => api.captureRegressionExecutionBaselineSync({ rootDir, strictClean: true }), /requires one clean/);
  });
  console.log(JSON.stringify({ ok: true, cases, actualRepository: { files: baseline.entries.length, totalBytes: baseline.totalBytes,
    head: baseline.head, rootDigest: baseline.rootDigest, payloadBytes: reference.size, limits: api.regressionExecutionLimits,
    peakRssKiB: process.resourceUsage().maxRSS }, servicesContacted: 0, testsExecutedInFull: 0 }));
} else {
  const workspace = path.join(directory, "workspace"); fs.mkdirSync(workspace, { mode: 0o700 });
  const contents = [Buffer.alloc(0), Buffer.from("x"), Buffer.alloc(chunk, 7), Buffer.alloc(chunk + 1, 19), Buffer.from("fixture")];
  const files = contents.map((_, i) => path.join(workspace, `${i}.bin`));
  files.forEach((file, i) => fs.writeFileSync(file, contents[i]));
  const git = args => child.execFileSync("/usr/bin/git", ["-c", "core.hooksPath=/dev/null", "-C", workspace, ...args], { stdio: "pipe" });
  git(["init", "-q"]); git(["add", "--", "."]);
  git(["-c", "user.name=Capacity Contract", "-c", "user.email=capacity@example.invalid", "commit", "-qm", "fixture"]);
  const original = Object.fromEntries(["openSync", "closeSync", "readSync", "readFileSync", "lstatSync", "fstatSync"].map(k => [k, fs[k]]));
  const descriptors = new Map(); let fault = "", calls = [], mutation = false;
  const virtualSize = file => fault === "file-over" && file === files[0] ? fileLimit + 1
    : ["total-exact", "total-over"].includes(fault) && files.includes(file)
      ? files.indexOf(file) < 4 ? fileLimit : fault === "total-over" ? 1 : 0 : null;
  const stats = (value, file) => {
    const size = virtualSize(file); if (size === null) return value;
    return Object.assign(Object.create(Object.getPrototypeOf(value)), value, { size: typeof value.size === "bigint" ? BigInt(size) : size });
  };
  fs.openSync = (file, ...args) => { const fd = original.openSync(file, ...args); descriptors.set(fd, String(file)); return fd; };
  fs.closeSync = fd => { descriptors.delete(fd); return original.closeSync(fd); };
  fs.lstatSync = (file, ...args) => stats(original.lstatSync(file, ...args), String(file));
  fs.fstatSync = (fd, ...args) => stats(original.fstatSync(fd, ...args), descriptors.get(fd));
  fs.readFileSync = (file, ...args) => {
    assert(!files.includes(descriptors.get(file)), "tracked source must not use whole-file readFileSync");
    return original.readFileSync(file, ...args);
  };
  fs.readSync = (fd, buffer, offset, length, position) => {
    const file = descriptors.get(fd);
    if (!files.includes(file)) return original.readSync(fd, buffer, offset, length, position);
    calls.push({ file: path.basename(file), length, position }); assert(length <= chunk);
    const size = virtualSize(file);
    if (size !== null) { const count = Math.min(length, size - position); buffer.fill(0, offset, offset + count); return count; }
    if (fault === "early-eof" && file === files[3] && position > 0) return 0;
    const count = original.readSync(fd, buffer, offset, fault === "short" ? Math.min(length, 65537) : length, position);
    if (!mutation && file === files[3] && count > 0 && ["content", "growth", "truncate", "replace"].includes(fault)) {
      mutation = true;
      if (fault === "content") fs.writeFileSync(file, Buffer.alloc(contents[3].length, 20));
      if (fault === "growth") fs.appendFileSync(file, "x");
      if (fault === "truncate") fs.truncateSync(file, 0);
      if (fault === "replace") { fs.renameSync(file, file + ".saved"); fs.writeFileSync(file, contents[3]); }
    }
    return count;
  };
  syncBuiltinESMExports();
  const api = await imports();
  const capture = () => api.captureRegressionExecutionBaselineSync({ rootDir: workspace });
  let baseline;
  try {
    check("public immutable limits separate aggregate file buffer and metadata", () => {
      assert.deepEqual(api.regressionExecutionLimits, { maximumBaselineBytes: 8 * chunk, maximumTrackedFiles: 20000,
        maximumTrackedBytes: totalLimit, maximumTrackedFileBytes: fileLimit, executionReadChunkBytes: chunk });
      assert(Object.isFrozen(api.regressionExecutionLimits));
    });
    check("empty byte chunk and chunk-plus-one files preserve complete SHA256", () => {
      baseline = capture(); assert.deepEqual(baseline.entries.map(e => e.sha256), contents.map(sha));
      assert.equal(api.assertRegressionExecutionBaselineSync({ rootDir: workspace, baseline }), baseline.rootDigest);
      assert(calls.some(c => c.length === chunk)); assert(calls.some(c => c.position === chunk));
    });
    check("positive short reads continue until the exact size", () => {
      fault = "short"; calls = []; assert.deepEqual(capture(), baseline); assert(calls.length > 20); fault = "";
    });
    for (const kind of ["early-eof", "content", "growth", "truncate", "replace"]) {
      check(`read-time ${kind} is refused and private descriptor closes`, () => {
        fault = kind; mutation = false;
        try { assert.throws(capture, /changed while being read/); }
        finally {
          fault = "";
          if (kind === "replace" && fs.existsSync(files[3] + ".saved")) { fs.unlinkSync(files[3]); fs.renameSync(files[3] + ".saved", files[3]); }
          else if (mutation) fs.writeFileSync(files[3], contents[3]);
        }
        assert.equal(descriptors.size, 0);
      });
    }
    check("single-file limit rejects before reading its first byte", () => {
      fault = "file-over"; calls = [];
      try { assert.throws(capture, /changed before read/); assert.equal(calls.length, 0); }
      finally { fault = ""; }
    });
    check("exact aggregate boundary accepted using virtual sizes and bounded reads", () => {
      fault = "total-exact"; calls = [];
      try { assert.equal(capture().totalBytes, totalLimit); assert(calls.every(c => c.length <= chunk)); }
      finally { fault = ""; }
    });
    check("aggregate overflow refuses the next file before its first byte", () => {
      fault = "total-over"; calls = [];
      try { assert.throws(capture, /baseline is oversized/); assert(!calls.some(c => c.file === "4.bin")); }
      finally { fault = ""; }
    });
    const forged = sizes => {
      const value = structuredClone(baseline); value.entries.forEach((e, i) => e.size = sizes[i]);
      value.totalBytes = sizes.reduce((a, b) => a + b, 0);
      value.rootDigest = sha(JSON.stringify({ head: value.head, rosterSha256: value.rosterSha256, entries: value.entries })); return value;
    };
    for (const [label, value, error] of [
      ["single-file", forged([fileLimit + 1, 0, 0, 0, 0]), /baseline entry is invalid/],
      ["aggregate", forged([fileLimit, fileLimit, fileLimit, fileLimit, 1]), /baseline shape is invalid/]
    ]) check(`${label} overflow cannot enter verification persistence or either capability direction`, () => {
      assert.throws(() => api.assertRegressionExecutionBaselineSync({ rootDir: workspace, baseline: value }), error);
      assert.throws(() => api.persistRegressionExecutionBaselineSync({ rootDir: workspace, lockDir: directory, baseline: value, runId: "d".repeat(32) }), error);
      assert.throws(() => api.createRegressionExecutionBaselineCapability({ rootDir: workspace, secretDir: directory, baseline: value }), error);
      const persisted = path.join(directory, "execution-baseline.json"), runId = "d".repeat(32);
      const payload = JSON.stringify({ version: 1, runId, baseline: value }) + "\n";
      fs.writeFileSync(persisted, payload, { mode: 0o600 }); const st = fs.lstatSync(persisted);
      const reference = { file: "execution-baseline.json", device: String(st.dev), inode: String(st.ino), size: st.size, sha256: sha(payload), rootDigest: value.rootDigest, runId };
      assert.throws(() => api.readPersistedRegressionExecutionBaselineSync({ rootDir: workspace, lockDir: directory, reference }), error);
      const cap = path.join(directory, "invalid-capability");
      fs.writeFileSync(cap, JSON.stringify({ version: 1, rootDir: workspace, baseline: value }), { mode: 0o600, flag: "wx" });
      const fd = fs.openSync(cap, "r"); fs.unlinkSync(cap);
      try { assert.throws(() => api.consumeRegressionExecutionBaselineCapabilitySync(fd, workspace), error); }
      finally { fs.closeSync(fd); }
    });
    check("same-content replacement and changed HEAD remain rejected", () => {
      fs.renameSync(files[0], files[0] + ".saved"); fs.writeFileSync(files[0], contents[0]);
      try { assert.throws(() => api.assertRegressionExecutionBaselineSync({ rootDir: workspace, baseline }), /file drifted/); }
      finally { fs.unlinkSync(files[0]); fs.renameSync(files[0] + ".saved", files[0]); }
      git(["-c", "user.name=Capacity Contract", "-c", "user.email=capacity@example.invalid", "commit", "--allow-empty", "-qm", "head drift"]);
      assert.throws(() => api.assertRegressionExecutionBaselineSync({ rootDir: workspace, baseline }), /HEAD changed/);
    });
    assert.equal(descriptors.size, 0);
  } finally { Object.assign(fs, original); syncBuiltinESMExports(); }
  console.log(JSON.stringify({ ok: true, cases, actualFixtureBytes: contents.reduce((n, b) => n + b.length, 0),
    virtualByteBoundaryTests: true, largestRequestedRead: chunk, servicesContacted: 0, testsExecutedInFull: 0 }));
}

function runnerProbe() {
  return String.raw`
import fs from "node:fs";
import fsp from "node:fs/promises";
import child from "node:child_process";
import http from "node:http"; import https from "node:https"; import net from "node:net";
import { registerHooks, syncBuiltinESMExports } from "node:module";
import { fileURLToPath } from "node:url";
const root = process.cwd(); let sideEffects = 0, gitCalls = 0, stopped = false;
const stop = "BASELINE_VERIFIED_BEFORE_SERVICES";
const deny = () => { sideEffects++; throw new Error("CAPACITY_PROBE_SIDE_EFFECT_REFUSED"); };
const allowed = new Set(["scripts/run-regression-tier.mjs", "scripts/helpers/regression-full-preparation.mjs",
 "scripts/helpers/regression-script-selection.mjs", "scripts/helpers/regression-execution-integrity.mjs"]);
registerHooks({ resolve(specifier, context, next) {
 const result = next(specifier, context);
 if (result.url.startsWith("file:") && !allowed.has(fileURLToPath(result.url).slice(root.length + 1))) {
   if (context.parentURL && fileURLToPath(context.parentURL) === root + "/scripts/run-regression-tier.mjs"
       && ["./validate-regression-manifest.mjs", "./helpers/regression-auth.mjs", "./helpers/regression-preflight.mjs",
       "./helpers/regression-secret-channel.mjs", "./helpers/regression-process-tree.mjs", "./helpers/regression-detached-spawn-ledger.mjs",
       "./helpers/regression-artifact-safety.mjs", "./helpers/regression-suite-lock.mjs", "./helpers/regression-credential-capability.mjs",
       "./helpers/regression-docker-lease.mjs", "./helpers/regression-fixture-ledger.mjs"].includes(specifier)) {
     stopped = true; throw new Error(stop);
   }
   return deny();
 }
 return result;
} });
const execFile = child.execFileSync;
child.execFileSync = (command, args, options) => {
 const prefix = ["-c","core.fsmonitor=false","-c","core.hooksPath=/dev/null","-c","core.attributesFile=/dev/null",
 "-c","core.excludesFile=/dev/null","-c","submodule.recurse=false","-C",root];
 const tail = args?.slice(prefix.length);
 const accepted = [["config","--local","--no-includes","--null","--list"],["config","--worktree","--no-includes","--null","--list"],
 ["rev-parse","--verify","HEAD"],["ls-files","--stage","-z","--"]];
 if (command !== "/usr/bin/git" || JSON.stringify(args.slice(0,prefix.length)) !== JSON.stringify(prefix)
     || !accepted.some(value => JSON.stringify(value) === JSON.stringify(tail))) return deny();
 gitCalls++; return execFile(command, args, options);
};
for(const key of ["spawn","spawnSync","exec","execSync","execFile","fork"]) child[key] = deny;
for(const key of ["writeFile","appendFile","mkdir","mkdtemp","rm","rmdir","unlink","rename","chmod","chown","truncate","copyFile","cp","link","symlink","utimes"]) {
 if(fs[key]) fs[key]=deny; if(fs[key+"Sync"]) fs[key+"Sync"]=deny; if(fsp[key]) fsp[key]=deny;
}
const flagsReadOnly = flags => typeof flags === "number" ? !(flags & (fs.constants.O_WRONLY|fs.constants.O_RDWR|fs.constants.O_CREAT|fs.constants.O_TRUNC|fs.constants.O_APPEND)) : flags === "r" || flags === "rs";
for(const [object,key] of [[fs,"openSync"],[fs,"open"],[fsp,"open"]]) { const open=object[key]; object[key]=(file,flags,...rest)=>flagsReadOnly(flags)?open(file,flags,...rest):deny(); }
fs.createWriteStream=deny;fs.writev=deny;fs.writevSync=deny;
for(const key of ["write","writeSync"]) {const write=fs[key];fs[key]=(fd,...args)=>fd===1||fd===2?write(fd,...args):deny();}
for(const key of ["request","get"]) {http[key]=deny;https[key]=deny;}
net.connect=deny;net.createConnection=deny;net.Socket.prototype.connect=deny;net.Server.prototype.listen=deny;globalThis.fetch=deny;
process.on("uncaughtException", error => {
 if(error.message !== stop || !stopped || sideEffects || gitCalls !== 14) {
   console.error(String(error));process.exitCode=1;return;
 }
 console.log(JSON.stringify({ok:true,cases:[{label:"real non-list runner captured and reverified all sources before service imports",status:"PASS"}],
   gitCalls,sideEffects,servicesContacted:0,testsExecutedInFull:0,stoppedAt:stop}));
});
syncBuiltinESMExports();
`;
}
