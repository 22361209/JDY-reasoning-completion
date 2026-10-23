import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, openSync, readFileSync } from "node:fs";
import path from "node:path";
import { RunResources, runOwnedProcess } from "./helpers/layered-regression-resources.mjs";
import { regressionExecutionLimits } from "./helpers/regression-execution-integrity.mjs";
import { preparationMatrixPath } from "./helpers/regression-full-preparation.mjs";

// Real CLI probes in a dirty, oversized checkout. No business suite is run.
assert.equal(process.argv.length, 2, "contract takes no arguments");
const rootDir = path.resolve(import.meta.dirname, "..");
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const runner = "scripts/run-regression-tier.mjs";
const a143 = "scripts/a143-master-data-import-regression.mjs";
const manifestPath = "config/regression-manifest.json";
const manifest = JSON.parse(readFileSync(path.join(rootDir, manifestPath), "utf8"));
const boundFiles = [runner, "scripts/regression-readonly-list-contract.mjs",
  "scripts/helpers/regression-full-preparation.mjs", "scripts/helpers/regression-script-selection.mjs",
  "scripts/validate-regression-manifest.mjs", "scripts/helpers/regression-execution-integrity.mjs",
  "scripts/helpers/layered-regression-resources.mjs", a143, manifestPath, preparationMatrixPath];
const binding = () => Object.fromEntries(boundFiles.map(f => [f, sha(readFileSync(path.join(rootDir, f)))]));
const run = RunResources.create("contract-legacy-readonly-list");
const outputs = run.directory("outputs", "bounded read-only CLI probe output; delete after assertions");
const cases = [], cliResults = [];
run.state.binding = binding(); run.save();
async function check(label, fn) {
  await fn(); cases.push({ label, status: "PASS" });
}

// In-memory preload: only the read-only modules may load. All mutations,
// subprocesses and network calls are refused, including caught attempts.
const probeSource = String.raw`
import fs from "node:fs";
import fsp from "node:fs/promises";
import child from "node:child_process";
import net from "node:net";
import http from "node:http";
import https from "node:https";
import dgram from "node:dgram";
import { registerHooks, syncBuiltinESMExports } from "node:module";
import { fileURLToPath } from "node:url";
const root = process.cwd(), fault = process.env.READONLY_PROBE_FAULT;
let attempted = false, manifestRead = false;
const deny = () => { attempted = true; throw new Error("OFFLINE_LIST_SIDE_EFFECT_REFUSED"); };
process.on("exit", code => { if (attempted && code === 0) process.exitCode = 91; });
const allowed = new Set(["scripts/run-regression-tier.mjs", "scripts/helpers/regression-full-preparation.mjs",
  "scripts/helpers/regression-script-selection.mjs", "scripts/validate-regression-manifest.mjs"]);
registerHooks({ resolve(specifier, context, nextResolve) {
  const result = nextResolve(specifier, context);
  if (result.url.startsWith("file:") && !allowed.has(fileURLToPath(result.url).slice(root.length + 1))) {
    attempted = true; throw new Error("OFFLINE_LIST_EXECUTION_MODULE_REFUSED");
  }
  return result;
} });
for (const key of ["writeFile", "appendFile", "mkdir", "mkdtemp", "rm", "rmdir", "unlink", "rename", "chmod", "chown",
  "lchmod", "lchown", "fchmod", "fchown", "truncate", "ftruncate", "copyFile", "cp", "link", "symlink", "utimes", "lutimes", "futimes"]) {
  if (fs[key]) fs[key] = deny;
  if (fs[key + "Sync"]) fs[key + "Sync"] = deny;
  if (fsp[key]) fsp[key] = deny;
}
fs.createWriteStream = deny;
const writeSync = fs.writeSync;
fs.writeSync = (fd, ...args) => fd === 1 || fd === 2 ? writeSync(fd, ...args) : deny();
const write = fs.write;
fs.write = (fd, ...args) => fd === 1 || fd === 2 ? write(fd, ...args) : deny();
fs.writev = deny; fs.writevSync = deny;
const readFlags = flags => typeof flags === "number"
  ? !(flags & (fs.constants.O_WRONLY | fs.constants.O_RDWR | fs.constants.O_CREAT | fs.constants.O_TRUNC | fs.constants.O_APPEND))
  : flags === "r" || flags === "rs";
const descriptors = new Map(), originalOpen = fs.openSync;
fs.openSync = (file, flags, ...rest) => {
  if (!readFlags(flags)) return deny();
  const fd = originalOpen(file, flags, ...rest); descriptors.set(fd, String(file)); return fd;
};
for (const obj of [fs, fsp]) {
  const open = obj.open;
  obj.open = (file, flags, ...rest) => readFlags(flags) ? open(file, flags, ...rest) : deny();
}
const originalRead = fs.readSync;
fs.readSync = (fd, buffer, offset, length, position) => {
  const count = originalRead(fd, buffer, offset, length, position);
  if (fault === "manifest" && descriptors.get(fd) === root + "/config/regression-manifest.json" && position === 0) {
    const changed = buffer.subarray(offset, offset + count).toString().replace('"version": 1', '"version": 2');
    buffer.write(changed, offset, count);
  }
  return count;
};
const originalReadFileSync = fs.readFileSync;
fs.readFileSync = (file, ...rest) => {
  const value = originalReadFileSync(file, ...rest);
  if ((fault === "source" || fault === "late-source" && manifestRead)
      && String(file) === root + "/scripts/a143-master-data-import-regression.mjs")
    return Buffer.concat([Buffer.from(value), Buffer.from("\n// unaccepted probe edit\n")]);
  return value;
};
const originalReadFile = fsp.readFile;
fsp.readFile = async (file, ...rest) => {
  const value = await originalReadFile(file, ...rest);
  if (String(file) === root + "/config/regression-manifest.json") {
    manifestRead = true;
    if (fault === "layers" || fault === "manifest-race") {
      const changed = JSON.parse(value);
      if (fault === "layers") changed.layers.fast.tests = ["MissingProbeTest"];
      else changed.smoke.reverse();
      return JSON.stringify(changed);
    }
  }
  return value;
};
const originalReaddir = fsp.readdir;
fsp.readdir = async (file, ...rest) => {
  const entries = await originalReaddir(file, ...rest);
  if (fault === "unregistered" && String(file) === root + "/scripts")
    entries.push({ name: "unregistered-probe-regression.mjs", isFile: () => true });
  return entries;
};
for (const key of ["exec", "execSync", "execFile", "execFileSync", "spawn", "spawnSync", "fork"]) child[key] = deny;
for (const key of ["request", "get"]) { http[key] = deny; https[key] = deny; }
net.connect = deny; net.createConnection = deny; net.Socket.prototype.connect = deny;
net.Server.prototype.listen = deny; dgram.createSocket = deny; globalThis.fetch = deny;
syncBuiltinESMExports();
`;
const probe = "data:text/javascript;base64," + Buffer.from(probeSource).toString("base64");
async function invoke(args, { error = null, fault = "", text = false } = {}) {
  const file = path.join(run.path(outputs), `cli-${cliResults.length}.log`), fd = openSync(file, "wx", 0o600);
  let outcome;
  try {
    outcome = await runOwnedProcess(run, process.execPath, ["--import", probe, path.join(rootDir, runner), ...args],
      { env: { PATH: "/nonexistent-offline-path", READONLY_PROBE_FAULT: fault }, log: fd, timeoutMs: 30000 });
  } finally { closeSync(fd); }
  const output = readFileSync(file, "utf8");
  cliResults.push({ args, fault, expectedError: error, outcome, bytes: Buffer.byteLength(output), sha256: sha(output) });
  run.state.cliResults = cliResults; run.save();
  assert.equal(outcome.interrupted, null); assert.equal(outcome.signal, null);
  assert.equal(outcome.monitorError, null); assert.equal(outcome.timedOut, false); assert.notEqual(outcome.spawnError, true);
  assert.equal(outcome.code, error ? 1 : 0, output.slice(-6000));
  if (error) { assert(output.includes(error), output.slice(-6000)); return; }
  return text ? output : JSON.parse(output);
}
const unique = entries => [...new Set(entries)];
const suffix = scripts => scripts.length === 1 ? `-only-${path.basename(scripts[0], ".mjs")}`
  : `-selected-${scripts.length}-${sha(JSON.stringify(scripts)).slice(0, 16)}`;
async function list(args, tier, scripts, requested = [], continuation = false) {
  assert.deepEqual(await invoke(args), {
    tier, resultTier: (continuation && tier === "full" ? "full-continue" : tier) + (requested.length ? suffix(scripts) : ""),
    scriptSelection: { mode: requested.length ? "selected" : "tier", requestedScripts: requested, scripts },
    total: scripts.length, manifest: manifestPath, scripts
  });
}
try {
  await check("oversized tracked baseline and dirty checkout are the real test conditions", () => {
    const git = args => execFileSync("git", args, { cwd: rootDir, encoding: "utf8", maxBuffer: 8 * 1024 * 1024 });
    const rows = git(["ls-tree", "-rlz", "HEAD"]).split("\0").filter(Boolean);
    const bytes = rows.reduce((sum, row) => sum + Number(row.match(/^\d+ blob [a-f0-9]+\s+(\d+)\t/)?.[1] ?? 0), 0);
    run.state.conditions = { baseline: git(["rev-parse", "HEAD"]).trim(), trackedBlobs: rows.length,
      trackedBytes: bytes, legacyExecutionLimitBytes: 512 * 1024 * 1024, currentExecutionLimitBytes: regressionExecutionLimits.maximumTrackedBytes, dirty: Boolean(git(["status", "--porcelain"]).trim()) };
    run.save(); assert(bytes > run.state.conditions.legacyExecutionLimitBytes); assert(run.state.conditions.dirty);
  });
  for (const args of [["--list"], ["smoke", "--list"], ["smoke:continue", "--list"]])
    await check(`smoke schema and order: ${args.join(" ")}`, () => list(args, "smoke", manifest.smoke));
  for (const args of [["full", "--list"], ["full:continue", "--list"], ["full", "--continue", "--list"], ["full", "--continue-on-failure", "--list"]])
    await check(`full schema and order: ${args.join(" ")}`, () => list(args, "full", manifest.full, [], args.length === 3 || args[0].includes(":")));
  for (const area of ["sales", "inventory"]) {
    await check(`area ${area} includes smoke and deduplicates in order`, () =>
      list([`area:${area}`, "--list", "--continue"], `area:${area}`, unique([...manifest.smoke, ...manifest.areas[area]])));
  }
  await check("A143 single selection retains filename suffix", () => list(["full", "--only", a143, "--list"], "full", [a143], [a143]));
  const requested = [manifest.full.at(-1), manifest.full[0]], selected = [...requested].reverse();
  await check("multiple selection records request order and emits manifest order", () =>
    list(["full:continue", "--only", requested[0], "--only", requested[1], "--list"], "full", selected, requested, true));
  const areaScript = manifest.areas.sales[0];
  await check("area selection retains its original preparation boundary", () =>
    list(["area:sales", "--only", areaScript, "--list"], "area:sales", [areaScript], [areaScript]));
  const help = `Usage: node scripts/run-regression-tier.mjs smoke|area:<module>|full [--continue-on-failure] [--only <manifest-script> ...] [--list]

Examples:
  node scripts/run-regression-tier.mjs smoke
  node scripts/run-regression-tier.mjs area:sales
  node scripts/run-regression-tier.mjs full
  node scripts/run-regression-tier.mjs full --continue-on-failure
  node scripts/run-regression-tier.mjs full --list

Areas:
  ${Object.keys(manifest.areas).sort().join(", ")}
`;
  for (const args of [["--help"], ["-h"], ["full", "--list", "--help"]])
    await check(`help format and precedence: ${args.join(" ")}`, async () => assert.equal(await invoke(args, { text: true }), help));
  await check("prepare precedes list and help without granting execution", async () => {
    const report = await invoke(["full", "--prepare-only", "--list", "--help"]);
    assert.equal(report.mode, "prepare-only"); assert.equal(report.selectedCount, 172);
    for (const field of ["testsExecuted", "servicesContacted", "credentialsCreated", "resourcesCreated"]) assert.equal(report[field], 0);
    assert.equal(report.readyToExecute, false);
  });
  const smokeOnly = manifest.smoke.find(script => !manifest.areas.sales.includes(script));
  assert(smokeOnly);
  for (const [args, error] of [
    [["other", "--list"], "PREPARATION_UNKNOWN_TIER"], [["area:unknown", "--list"], "PREPARATION_UNKNOWN_AREA"],
    [["full", "--list", "--unknown"], "PREPARATION_UNKNOWN_FLAG"], [["full", "smoke", "--list"], "PREPARATION_MULTIPLE_TIERS"],
    [["full", "--list", "--only"], "PREPARATION_SCRIPT_REQUIRED"], [["full", "--list", "--only", "../private.mjs"], "PREPARATION_SCRIPT_REQUIRED"],
    [["full", "--list", "--only=x"], "PREPARATION_UNKNOWN_FLAG"],
    [["full", "--list", "--only", a143, "--only", a143], "Duplicate --only script"],
    [["full", "--list", "--only", "scripts/unknown.mjs"], "--only script is not part of tier"],
    [["area:sales", "--list", "--only", smokeOnly], "--only script is not part of tier"],
    [["full", "--list", "--target", "/dev/null"], "PREPARATION_FILE_NOT_REGULAR"]
  ]) await check(`invalid request refused: ${args.join(" ")}`, () => invoke(args, { error }));
  for (const [fault, error] of [["manifest", "PREPARATION_MANIFEST_DIGEST_CHANGED"], ["source", "PREPARATION_SOURCE_DIGEST_CHANGED"],
    ["late-source", "PREPARATION_SOURCE_DIGEST_CHANGED"], ["layers", "test source is missing or ambiguous"],
    ["unregistered", "unregistered regression script"], ["manifest-race", "PREPARATION_MANIFEST_CHANGED_DURING_LISTING"]])
    await check(`complete validation preserved: ${fault}`, () => invoke(["full", "--list"], { fault, error }));
  await check("real full still stops at the manual boundary", () => invoke(["full"], { error: "REGRESSION_MANUAL_PASSWORD_REQUIRED" }));
  await check("selected real full still stops at the target boundary", () => invoke(["full", "--only", a143], { error: "REGRESSION_EXCLUSIVE_TARGET_BINDING_NOT_READY" }));
  const safeSmoke = "scripts/a94-tax-amount-regression.mjs";
  assert(manifest.smoke.includes(safeSmoke), "known nonmanual smoke selection missing");
  await check("non-list execution still reaches execution-integrity before services", () =>
    invoke(["smoke", "--only", safeSmoke], { error: "OFFLINE_LIST_EXECUTION_MODULE_REFUSED" }));
  await check("tested and protected source bindings remain unchanged", () => assert.deepEqual(binding(), run.state.binding));
  run.state.business = "PASS";
} catch (error) { run.firstError("READONLY_LIST_CONTRACT_ASSERTION", { message: error.message }); }
finally {
  try { if (outputs.status === "CREATED") run.seal(outputs); }
  catch (error) { run.state.cleanupErrors.push({ code: error.code || "OUTPUT_SEAL_FAILED" }); run.save(); }
  run.cleanupFiles();
  const result = run.report({ checks: cases.length, cases, cliResults, mode: "read-only-cli", testsExecutedInFull: 0,
    servicesContacted: 0, runtimeTargetBindingProven: false, fullExecutionAuthorized: false });
  console.log(JSON.stringify({ ok: result.ok, runId: result.runId, checks: cases.length, business: result.business,
    cleanup: result.cleanup, firstError: result.firstError, cleanupErrors: result.cleanupErrors, result: path.join(run.root, "result.json") }, null, 2));
  if (!result.ok) process.exitCode = 1;
}
