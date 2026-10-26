import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { closeSync, openSync, readFileSync } from "node:fs";
import path from "node:path";
import {
  assertFullPreparationExecutionBoundary,
  inspectExclusiveTargetProposal,
  loadFullPreparationMatrix,
  parseFullPreparationArguments,
  preparationMatrixPath,
  preparationMatrixSha256,
  preparationSourceBinding,
  fullPreparationReport,
  readExclusiveTargetProposal,
  selectFullPreparation
} from "./helpers/regression-full-preparation.mjs";

import { RunResources, runOwnedProcess } from "./helpers/layered-regression-resources.mjs";

const rootDir = path.resolve(import.meta.dirname, "..");
const loaded = loadFullPreparationMatrix(rootDir);
const args = process.argv.slice(2);
assert(args.length === 0 || (args.length === 1 && args[0] === "--source-binding-only"), "invalid contract selection");
const sourceBindingOnly = args.length === 1;
const selectedLabels = new Set([
  "complete ordered manifest and matrix", "only the accepted A143 adapted A105 and owned A86 bytes use source compatibility",
  "every one of 172 source edits remains rejected", "A143 compatibility cannot move to another path ordinal or frozen hash",
  "preparation report leaves frozen inventory untouched", "CLI interruption or signal cannot become PASS",
  "dirty offline preparation makes no writes, network or subprocesses",
  "A143 selected preparation reports current and historical hashes separately",
  "real full remains rejected before execution imports", "A143 compatible source grants no full execution authority",
  "preparation branch precedes all original execution helpers and side effects", "tested source binding remains unchanged",
  "A86 compatibility cannot move to another path ordinal or frozen hash",
  "owned A86 arguments reject every incompatible execution mode before resources",
  "owned A86 preparation and listing remain offline exact selections",
  "A86 compatible source grants no full execution authority"
]);
const run = RunResources.create("contract-a143-preparation");
const outputs = run.directory("outputs", "bounded offline CLI stdout, removed after assertions");
const cases = [], cliResults = [];
const binding = () => Object.fromEntries(["scripts/run-regression-tier.mjs", "scripts/helpers/regression-full-preparation.mjs",
  "scripts/regression-full-preparation-contract.mjs", "scripts/a143-master-data-import-regression.mjs", "scripts/a86-other-stock-in-regression.mjs",
  "config/regression-manifest.json", preparationMatrixPath].map(file =>
  [file, createHash("sha256").update(readFileSync(path.join(rootDir, file))).digest("hex")]));
run.state.binding = binding(); run.save();
let checks = 0;
function check(label, fn) {
  if (sourceBindingOnly && !selectedLabels.has(label)) return;
  fn(); checks += 1; cases.push({ label, status: "PASS" });
}
function denied(fn, code) { assert.throws(fn, (error) => error.code === code); }
function assertCliOutcome(outcome, expectedCode, diagnostic = "") {
  assert.equal(outcome.interrupted, null);
  assert.equal(outcome.signal, null);
  assert.equal(outcome.monitorError, null);
  assert.equal(outcome.timedOut, false);
  assert.notEqual(outcome.spawnError, true);
  assert.equal(outcome.code, expectedCode, diagnostic);
}
const choose = (args) => {
  const parsed = parseFullPreparationArguments(args);
  return { parsed, entries: selectFullPreparation(loaded, parsed) };
};
try {
check("complete ordered manifest and matrix", () => {
  assert.equal(loaded.matrix.entries.length, 172);
  assert.deepEqual(loaded.matrix.entries.map((entry) => entry.script), loaded.manifest.full);
  assert.equal(loaded.matrix.entries.filter((entry) => entry.manualStopRequired).length, 18);
  assert.equal(createHash("sha256").update(readFileSync(path.join(rootDir, preparationMatrixPath))).digest("hex"), preparationMatrixSha256);
});
check("only the accepted A143 adapted A105 and owned A86 bytes use source compatibility", () => {
  const compatible = Object.entries(loaded.sourceBindings).filter(([, b]) => b.compatibility);
  assert.deepEqual(compatible.map(([script]) => script), ["scripts/a86-other-stock-in-regression.mjs", "scripts/a105-bill-lifecycle-regression.mjs", "scripts/a143-master-data-import-regression.mjs"]);
  assert.equal(compatible[0][1].compatibility.id, "A227_A86_OWNED_TARGETS_20261026");
  assert.equal(compatible[1][1].compatibility.id, "A226_A105_OWNED_UI_20261024");
  assert.equal(compatible[2][1].compatibility.acceptedCommit, "fc391fb0a47e9c2bf6897230c6b2442c1b0dbd5a");
});
check("every one of 172 source edits remains rejected", () => {
  for (const entry of loaded.matrix.entries) denied(() => preparationSourceBinding(entry,
    Buffer.concat([readFileSync(path.join(rootDir, entry.script)), Buffer.from("\n// unaccepted edit\n")])), "PREPARATION_SOURCE_DIGEST_CHANGED");
});
check("A143 compatibility cannot move to another path ordinal or frozen hash", () => {
  const entry = loaded.matrix.entries.find(e => e.ordinal === 123), bytes = readFileSync(path.join(rootDir, entry.script));
  for (const patch of [{ script: "scripts/a58-user-management-regression.mjs" }, { ordinal: 124 }, { sourceSha256: "0".repeat(64) }])
    denied(() => preparationSourceBinding({ ...entry, ...patch }, bytes), "PREPARATION_SOURCE_DIGEST_CHANGED");
});
check("A86 compatibility cannot move to another path ordinal or frozen hash", () => {
  const entry = loaded.matrix.entries.find(e => e.ordinal === 71), bytes = readFileSync(path.join(rootDir, entry.script));
  assert.equal(entry.script, "scripts/a86-other-stock-in-regression.mjs");
  assert.equal(entry.sourceSha256, "9dfd6abc3a5683844ca7f3131e9f5d827e5d07ffc08ffc92456c49398175a84e");
  const binding = preparationSourceBinding(entry, bytes);
  assert.equal(binding.sourceSha256, createHash("sha256").update(bytes).digest("hex"));
  assert.notEqual(binding.sourceSha256, binding.inventorySourceSha256);
  for (const patch of [{ script: "scripts/a58-user-management-regression.mjs" }, { ordinal: 72 }, { sourceSha256: "0".repeat(64) }])
    denied(() => preparationSourceBinding({ ...entry, ...patch }, bytes), "PREPARATION_SOURCE_DIGEST_CHANGED");
});
check("owned A86 arguments reject every incompatible execution mode before resources", () => {
  const selected = ["area:inventory", "--only", "scripts/a86-other-stock-in-regression.mjs", "--owned-a86"];
  assert.equal(parseFullPreparationArguments(selected).ownedA86, true);
  for (const args of [["full", ...selected.slice(1)], ["smoke", ...selected.slice(1)], ["area:sales", ...selected.slice(1)],
    ["area:inventory:continue", ...selected.slice(1)], [...selected, "--continue"], [...selected, "--continue-on-failure"],
    [...selected, "--owned-smoke"], [...selected, "--target", "not-read.json"], [...selected, "--only", "scripts/a58-user-management-regression.mjs"],
    ["area:inventory", "--owned-a86"], ["area:inventory", "--owned-a86", "--only", "scripts/a58-user-management-regression.mjs"]]) {
    denied(() => parseFullPreparationArguments(args), "OWNED_A86_ONLY");
  }
  denied(() => parseFullPreparationArguments([...selected, "--owned-a86"]), "PREPARATION_DUPLICATE_FLAG");
});
check("preparation report leaves frozen inventory untouched", () => {
  const frozen = JSON.stringify(loaded.matrix), parsed = parseFullPreparationArguments(["full", "--prepare-only"]);
  const report = fullPreparationReport(loaded, parsed, selectFullPreparation(loaded, parsed));
  assert.equal(JSON.stringify(loaded.matrix), frozen);
  assert.equal(report.scripts.filter(e => e.compatibility).length, 3);
  assert.equal(report.scripts.filter(e => e.sourceSha256 === e.inventorySourceSha256).length, 169);
});
check("CLI interruption or signal cannot become PASS", () => {
  const normal = { interrupted: null, signal: null, monitorError: null, timedOut: false, code: 0 };
  assertCliOutcome(normal, 0); assertCliOutcome({ ...normal, code: 1 }, 1);
  for (const changed of [{ interrupted: "SIGINT" }, { interrupted: "SIGTERM" }, { signal: "SIGTERM" },
    { monitorError: "PROCESS_IDENTITY_CHANGED" }, { timedOut: true }, { spawnError: true }, { code: 1 }])
    assert.throws(() => assertCliOutcome({ ...normal, ...changed }, 0));
});
check("no classified entry is an execution PASS", () => {
  assert(loaded.matrix.entries.every((entry) => entry.notAnExecutionPass === true));
  assert.equal(loaded.matrix.fullExecutionAllowed, false);
  assert.equal(loaded.matrix.resourceUpperBoundsVerified, false);
});
check("A119 transitive Java counts cannot become a resource hard wall", () => {
  const resource = loaded.matrix.entries.find((row) => row.script === "scripts/a119-full-isolation-regression.mjs").resources;
  assert.equal(resource.javaTransitiveEvidence.classes.length, 8);
  assert.deepEqual(resource.javaTransitiveEvidence.normalPathTotals,
    { tests: 34, identities: 37, tenants: 44, schemas: 46, databasesAdded: 0 });
  for (const key of ["temporaryIdentities", "temporaryAccountSets", "databaseSchemas"]) {
    assert.equal(resource.dimensions[key].runtimeBudgetEnforced, false);
    assert.equal(resource.dimensions[key].peak, null);
  }
  for (const entry of resource.javaTransitiveEvidence.classes) {
    assert.equal(createHash("sha256").update(readFileSync(path.join(rootDir, entry.path))).digest("hex"), entry.sha256);
  }
});
check("shared void helper cannot escape manual classification", () => {
  for (const id of ["a105-bill-lifecycle", "a126-sales-daily-usability", "a142-sales-return", "a220-document-role"]) {
    assert.equal(loaded.matrix.entries.find((entry) => entry.script === `scripts/${id}-regression.mjs`).manualStopRequired, true);
  }
});
check("A60 weak-password reset API negative cannot disappear or inherit successful manual reset", () => {
  const entry = loaded.matrix.entries.find((row) => row.script === "scripts/a60-password-session-regression.mjs");
  const action = entry.password.passwordActions.find((row) => row.kind === "ADMIN_PASSWORD_RESET_EXPECTED_WEAK_PASSWORD_FAILURE");
  assert(action && action.sourceLines.includes(64));
  assert.equal(action.A196Reuse.allowed, false);
  assert.match(action.futureManualScope, /NOT_EXECUTED/);
  assert.equal(entry.manualStopRequired, true);
});
check("migration hash conversion is distinct from human password change", () => {
  assert.equal(loaded.matrix.entries.find((entry) => entry.script === "scripts/a196-password-migration-regression.mjs").manualStopRequired, false);
});
for (const args of [["full"], ["full:continue"], ["full", "--continue"], ["full", "--continue-on-failure"],
  ["full", "--only", "scripts/a58-user-management-regression.mjs"],
  ["full:continue", "--only", "scripts/a220-document-role-regression.mjs"]]) {
  check("manual boundary under supported argument variant", () => {
    const selected = choose(args);
    denied(() => assertFullPreparationExecutionBoundary(selected.parsed, selected.entries), "REGRESSION_MANUAL_PASSWORD_REQUIRED");
  });
}
check("safe selected full still has no target execution permission", () => {
  const selected = choose(["full", "--only", "scripts/a196-password-migration-regression.mjs"]);
  denied(() => assertFullPreparationExecutionBoundary(selected.parsed, selected.entries), "REGRESSION_EXCLUSIVE_TARGET_BINDING_NOT_READY");
});
check("selection remains manifest-ordered", () => {
  const selected = choose(["full", "--only", "scripts/a220-document-role-regression.mjs", "--only", "scripts/a58-user-management-regression.mjs"]);
  assert.deepEqual(selected.entries.map((entry) => entry.script), ["scripts/a58-user-management-regression.mjs", "scripts/a220-document-role-regression.mjs"]);
});
for (const args of [["full", "--skip-manual"], ["full", "--ack-manual"], ["full", "--target=x"], ["full", "--only=x"]]) {
  check("unsupported bypass flag refused", () => denied(() => parseFullPreparationArguments(args), "PREPARATION_UNKNOWN_FLAG"));
}
for (const [args, code] of [[["full", "--prepare-only", "--prepare-only"], "PREPARATION_DUPLICATE_FLAG"],
  [["full", "--target", "a", "--target", "b"], "PREPARATION_DUPLICATE_TARGET"],
  [["full", "--target"], "PREPARATION_TARGET_FILE_REQUIRED"],
  [["full", "smoke"], "PREPARATION_MULTIPLE_TIERS"],
  [["full", "--only", "../private.mjs"], "PREPARATION_SCRIPT_REQUIRED"]]) {
  check("malformed arguments refused", () => denied(() => parseFullPreparationArguments(args), code));
}
check("unknown selection cannot evade matrix", () => {
  assert.throws(() => choose(["full", "--only", "scripts/not-a-manifest-entry.mjs"]));
});

check("special target file refused before any payload read", () => {
  denied(() => readExclusiveTargetProposal("/dev/null", loaded.matrix.baseline), "PREPARATION_FILE_NOT_REGULAR");
});
const proposal = JSON.parse(readFileSync(path.join(rootDir, "docs/plans/assets/A224-full-preparation-20261010/target-proposal.example.json"), "utf8"));
check("valid public proposal grants no ownership or execution", () => {
  const result = inspectExclusiveTargetProposal(proposal, loaded.matrix.baseline);
  assert.equal(result.runtimeOwnershipVerified, false);
  assert.equal(result.readyToExecute, false);
});
const mutate = (fn) => { const changed = structuredClone(proposal); fn(changed); return changed; };
for (const port of [8080, 5173, 5432, 6379, 25432]) {
  check("protected formal/guarded origin refused", () => denied(() => inspectExclusiveTargetProposal(
    mutate((entry) => { entry.apiOrigin = `http://127.0.0.1:${port}`; }), loaded.matrix.baseline), "PREPARATION_PROTECTED_ORIGIN_REFUSED"));
}
for (const origin of ["http://example.com:18244", "http://localhost:18244", "http://127.0.0.1:18244/api", "http://u:p@127.0.0.1:18244", "http://127.0.0.1:18244?x=1"]) {
  check("unbound or password-bearing origin refused", () => denied(() => inspectExclusiveTargetProposal(
    mutate((entry) => { entry.apiOrigin = origin; }), loaded.matrix.baseline), "PREPARATION_ORIGIN_INVALID"));
}
check("canonical identity required", () => denied(() => inspectExclusiveTargetProposal(
  mutate((entry) => { entry.runtimeOwnershipVerified = true; }), loaded.matrix.baseline), "PREPARATION_PROPOSAL_IDENTITY_INVALID"));
check("standard container cannot masquerade as own target", () => denied(() => inspectExclusiveTargetProposal(
  mutate((entry) => { entry.postgres.containerName = "jdy-erp-postgres"; }), loaded.matrix.baseline), "PREPARATION_PROTECTED_RESOURCE_REFUSED"));
check("colliding ports refused", () => denied(() => inspectExclusiveTargetProposal(
  mutate((entry) => { entry.redis.hostPort = entry.postgres.hostPort; }), loaded.matrix.baseline), "PREPARATION_PORTS_INVALID"));
check("database identifier cannot carry SQL", () => denied(() => inspectExclusiveTargetProposal(
  mutate((entry) => { entry.postgres.database = "a;drop database b"; }), loaded.matrix.baseline), "PREPARATION_DATABASE_IDENTIFIER_INVALID"));
check("secret-bearing proposal refused without value echo", () => {
  const marker = "SYNTHETIC_DO_NOT_ECHO";
  try {
    inspectExclusiveTargetProposal(mutate((entry) => { entry.postgres.password = marker; }), loaded.matrix.baseline);
    assert.fail("secret field accepted");
  } catch (error) {
    assert.equal(error.code, "PREPARATION_SECRET_FIELD_REFUSED");
    assert(!error.message.includes(marker));
  }
});

// The preload lives only in the argument bytes. CLI output belongs to the
// registered run; every child is tracked and normally closed before deletion.
const probeSource = String.raw`
import fs from "node:fs";
import fsp from "node:fs/promises";
import child from "node:child_process";
import net from "node:net";
import http from "node:http";
import https from "node:https";
import { syncBuiltinESMExports } from "node:module";
const deny = () => { throw new Error("OFFLINE_PREPARATION_SIDE_EFFECT_REFUSED"); };
for (const key of ["writeFileSync", "appendFileSync", "mkdirSync", "rmSync", "unlinkSync", "renameSync", "chmodSync", "truncateSync", "copyFileSync"]) fs[key] = deny;
for (const key of ["writeFile", "appendFile", "mkdir", "rm", "unlink", "rename", "chmod", "truncate", "copyFile"]) fsp[key] = deny;
for (const key of ["exec", "execSync", "execFile", "execFileSync", "spawn", "spawnSync", "fork"]) child[key] = deny;
for (const key of ["request", "get"]) { http[key] = deny; https[key] = deny; }
net.connect = deny; net.createConnection = deny; net.Socket.prototype.connect = deny;
globalThis.fetch = deny;
syncBuiltinESMExports();
`;
const probe = "data:text/javascript;base64," + Buffer.from(probeSource).toString("base64");
async function invoke(args, expectedError = null) {
  const file = path.join(run.path(outputs), `cli-${cliResults.length}.log`), fd = openSync(file, "wx", 0o600);
  let outcome;
  try { outcome = await runOwnedProcess(run, process.execPath, ["--import", probe, path.join(rootDir, "scripts/run-regression-tier.mjs"), ...args],
    { env: { PATH: "/nonexistent-offline-path" }, log: fd, timeoutMs: 30000 }); }
  finally { closeSync(fd); }
  const output = readFileSync(file, "utf8");
  assertCliOutcome(outcome, expectedError ? 1 : 0, output);
  if (expectedError) assert(output.includes(expectedError), output);
  const report = expectedError ? null : JSON.parse(output);
  cliResults.push({ args, outcome, expectedError,
    report: report ? { mode: report.mode, selectedCount: report.selectedCount, total: report.total,
      testsExecuted: report.testsExecuted, servicesContacted: report.servicesContacted,
      readyToExecute: report.readyToExecute, runtimeOwnershipVerified: report.runtimeOwnershipVerified,
      manualScriptCount: report.manualScripts?.length,
      a143: report.scripts.find(entry => entry.script === "scripts/a143-master-data-import-regression.mjs") } : null });
  run.state.cliResults = cliResults; run.save(); return report;
}
const prepared = await invoke(["full", "--prepare-only", "--target", path.join(rootDir, "docs/plans/assets/A224-full-preparation-20261010/target-proposal.example.json")]);
check("dirty offline preparation makes no writes, network or subprocesses", () => {
  assert.equal(prepared.mode, "prepare-only"); assert.equal(prepared.selectedCount, 172);
  assert.equal(prepared.manualScripts.length, 18); assert.equal(prepared.servicesContacted, 0);
  assert.equal(prepared.testsExecuted, 0); assert.equal(prepared.readyToExecute, false);
  assert.equal(prepared.runtimeOwnershipVerified, false);
});
const a143Only = await invoke(["full", "--prepare-only", "--only", "scripts/a143-master-data-import-regression.mjs"]);
check("A143 selected preparation reports current and historical hashes separately", () => {
  assert.equal(a143Only.selectedCount, 1);
  assert.equal(a143Only.scripts[0].sourceSha256, loaded.sourceBindings[a143Only.scripts[0].script].sourceSha256);
  assert.notEqual(a143Only.scripts[0].sourceSha256, a143Only.scripts[0].inventorySourceSha256);
  assert.equal(a143Only.scripts[0].notAnExecutionPass, true);
});
await invoke(["full"], "REGRESSION_MANUAL_PASSWORD_REQUIRED");
check("real full remains rejected before execution imports", () => {});
await invoke(["full", "--only", "scripts/a143-master-data-import-regression.mjs"], "REGRESSION_EXCLUSIVE_TARGET_BINDING_NOT_READY");
check("A143 compatible source grants no full execution authority", () => {});
const ownedSelection = ["area:inventory", "--only", "scripts/a86-other-stock-in-regression.mjs", "--owned-a86"];
const a86Prepared = await invoke([...ownedSelection, "--prepare-only"]);
const a86Listed = await invoke([...ownedSelection, "--list"]);
check("owned A86 preparation and listing remain offline exact selections", () => {
  assert.equal(a86Prepared.selectedCount, 1); assert.equal(a86Prepared.servicesContacted, 0); assert.equal(a86Prepared.testsExecuted, 0);
  assert.equal(a86Prepared.scripts[0].script, "scripts/a86-other-stock-in-regression.mjs");
  assert.equal(a86Prepared.scripts[0].compatibility.id, "A227_A86_OWNED_TARGETS_20261026");
  assert.equal(a86Prepared.scripts[0].notAnExecutionPass, true);
  assert.deepEqual(a86Listed.scripts, ["scripts/a86-other-stock-in-regression.mjs"]); assert.equal(a86Listed.total, 1);
});
await invoke(["full", "--only", "scripts/a86-other-stock-in-regression.mjs"], "REGRESSION_EXCLUSIVE_TARGET_BINDING_NOT_READY");
check("A86 compatible source grants no full execution authority", () => {});
check("preparation branch precedes all original execution helpers and side effects", () => {
  const source = readFileSync(path.join(rootDir, "scripts/run-regression-tier.mjs"), "utf8");
  const gate = source.indexOf("assertFullPreparationExecutionBoundary(preparationArguments, preparationEntries)");
  const execution = source.indexOf('await import("./helpers/regression-execution-integrity.mjs")');
  assert(gate > 0 && execution > gate);
  assert(source.indexOf("if (preparationArguments.prepareOnly)") < gate);
  assert(source.indexOf("await mkdir(path.dirname(resultPath)") > execution);
  assert(source.indexOf("strictClean: tier === \"full\"") > execution);
});
check("tested source binding remains unchanged", () => assert.deepEqual(binding(), run.state.binding));
if (sourceBindingOnly) assert.deepEqual(cases.map(c => c.label).sort(), [...selectedLabels].sort());
else assert.equal(checks, 56);
run.state.business = "PASS";
} catch (error) { run.firstError("PREPARATION_CONTRACT_ASSERTION", { message: error.message }); }
finally {
  try { if (outputs.status === "CREATED") run.seal(outputs); }
  catch (error) { run.state.cleanupErrors.push({ code: error.code || "OUTPUT_SEAL_FAILED" }); run.save(); }
  run.cleanupFiles();
  const result = run.report({ checks, cases, cliResults, selection: sourceBindingOnly ? "source-binding-only" : "all", mode: "pure-offline", testsExecutedInFull: 0,
    serviceCalls: 0, credentialsCreated: 0, runtimeTargetBindingProven: false,
    resourceCeilingProven: false, fullExecutionAuthorized: false });
  console.log(JSON.stringify({ ok: result.ok, runId: result.runId, checks, business: result.business,
    cleanup: result.cleanup, firstError: result.firstError, cleanupErrors: result.cleanupErrors,
    result: path.join(run.root, "result.json") }, null, 2));
  if (!result.ok) process.exitCode = 1;
}
