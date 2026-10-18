import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  assertFullPreparationExecutionBoundary,
  inspectExclusiveTargetProposal,
  loadFullPreparationMatrix,
  parseFullPreparationArguments,
  preparationMatrixPath,
  preparationMatrixSha256,
  readExclusiveTargetProposal,
  selectFullPreparation
} from "./helpers/regression-full-preparation.mjs";

const rootDir = path.resolve(import.meta.dirname, "..");
const loaded = loadFullPreparationMatrix(rootDir);
let checks = 0;
function check(label, fn) { fn(); checks += 1; }
function denied(fn, code) { assert.throws(fn, (error) => error.code === code); }
const choose = (args) => {
  const parsed = parseFullPreparationArguments(args);
  return { parsed, entries: selectFullPreparation(loaded, parsed) };
};
check("complete ordered manifest and matrix", () => {
  assert.equal(loaded.matrix.entries.length, 172);
  assert.deepEqual(loaded.matrix.entries.map((entry) => entry.script), loaded.manifest.full);
  assert.equal(loaded.matrix.entries.filter((entry) => entry.manualStopRequired).length, 18);
  assert.equal(createHash("sha256").update(readFileSync(path.join(rootDir, preparationMatrixPath))).digest("hex"), preparationMatrixSha256);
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

// Exercise only --prepare-only in a process where execution and writes are
// prohibited before any project module loads. Never invoke an execution tier.
const probeDir = mkdtempSync(path.join(tmpdir(), "jdy-preparation-offline-contract-"));
try {
  const probe = path.join(probeDir, "deny-side-effects.mjs");
  writeFileSync(probe, String.raw`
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
`, { mode: 0o600 });
  check("dirty offline preparation makes no writes, network or subprocesses", () => {
    const result = spawnSync(process.execPath, ["--import", probe, path.join(rootDir, "scripts/run-regression-tier.mjs"), "full", "--prepare-only", "--target", path.join(rootDir, "docs/plans/assets/A224-full-preparation-20261010/target-proposal.example.json")],
      { cwd: rootDir, env: { PATH: "/nonexistent-offline-path" }, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
    assert.equal(result.status, 0, result.stderr);
    const report = JSON.parse(result.stdout);
    assert.equal(report.mode, "prepare-only");
    assert.equal(report.selectedCount, 172);
    assert.equal(report.manualScripts.length, 18);
    assert.equal(report.servicesContacted, 0);
    assert.equal(report.testsExecuted, 0);
    assert.equal(report.readyToExecute, false);
    assert.equal(report.runtimeOwnershipVerified, false);
  });
} finally { rmSync(probeDir, { recursive: true, force: true }); }
check("preparation branch precedes all original execution helpers and side effects", () => {
  const source = readFileSync(path.join(rootDir, "scripts/run-regression-tier.mjs"), "utf8");
  const gate = source.indexOf("assertFullPreparationExecutionBoundary(preparationArguments, preparationEntries)");
  const execution = source.indexOf('await import("./helpers/regression-execution-integrity.mjs")');
  assert(gate > 0 && execution > gate);
  assert(source.indexOf("if (preparationArguments.prepareOnly)") < gate);
  assert(source.indexOf("await mkdir(path.dirname(resultPath)") > execution);
  assert(source.indexOf("strictClean: tier === \"full\"") > execution);
});
console.log(JSON.stringify({ ok: true, checks, mode: "pure-offline", testsExecutedInFull: 0,
  serviceCalls: 0, resourcesOrCredentialsCreated: 0, runtimeTargetBindingProven: false,
  resourceCeilingProven: false, fullExecutionAuthorized: false }, null, 2));
