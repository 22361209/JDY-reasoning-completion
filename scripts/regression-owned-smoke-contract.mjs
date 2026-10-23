import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { lstatSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { admitOwnedSmoke } from "./helpers/regression-owned-smoke.mjs";
import { parseFullPreparationArguments, assertFullPreparationExecutionBoundary, loadFullPreparationMatrix, selectFullPreparation } from "./helpers/regression-full-preparation.mjs";
import { snapshotRegressionArtifacts, persistRegressionArtifactBaselineBackup, restoreRegressionArtifactBaselineBackup } from "./helpers/regression-artifact-safety.mjs";
import { classifyRunScopedAdminUsage } from "./helpers/regression-preflight.mjs";
import { requestWithRegressionA105UiConfirmation } from "./helpers/regression-auth.mjs";
import { RunResources, repoRoot } from "./helpers/layered-regression-resources.mjs";

const run = RunResources.create("contract-owned-smoke");
const artifact = run.directory("artifacts"), backup = run.directory("backup");
const cases = [];
async function check(name, fn) { await fn(); cases.push(name); }
try {
  const parsed = parseFullPreparationArguments(["smoke"]), loaded = loadFullPreparationMatrix(repoRoot);
  const entries = selectFullPreparation(loaded, parsed);
  await check("all 13 smoke entries remain selected", () => assert.equal(entries.length, 13));
  await check("ordinary smoke retains the original manual refusal", () => assert.throws(() => assertFullPreparationExecutionBoundary(parsed, entries), /REGRESSION_MANUAL_PASSWORD_REQUIRED/));
  for (const args of [["full", "--owned-smoke"], ["area:sales", "--owned-smoke"], ["smoke", "--owned-smoke", "--list"], ["smoke", "--owned-smoke", "--prepare-only"]]) {
    await check(`owned admission refuses ${args.join(" ")}`, () => assert.throws(() => admitOwnedSmoke(parseFullPreparationArguments(args), entries, repoRoot), /OWNED_SMOKE_ONLY/));
  }
  await check("no other manual script may inherit the A105 route", () => assert.throws(() => admitOwnedSmoke(
    parseFullPreparationArguments(["smoke", "--owned-smoke"]), [{ manualStopRequired: true, script: "scripts/a196-password-security-regression.mjs" }], repoRoot), /MANUAL_SCOPE_REFUSED/));
  await check("historical A105 source cannot inherit UI execution authority", () => assert.throws(() => admitOwnedSmoke(
    parseFullPreparationArguments(["smoke", "--owned-smoke"]), entries, repoRoot,
    { "scripts/a105-bill-lifecycle-regression.mjs": { sourceSha256: "eb8297fc2c295a0ea35ea7113870467031bc5934840ae75fc53593a00dec80fc", compatibility: null } }), /ADAPTER_SOURCE_REQUIRED/));
  await check("A105 adapter is exactly one import alias; original business bytes retained", () => {
    const source = readFileSync(path.join(repoRoot, "scripts/a105-bill-lifecycle-regression.mjs"), "utf8");
    const original = source.replace("requestWithRegressionA105UiConfirmation as requestWithRegressionAdminConfirmation", "requestWithRegressionAdminConfirmation");
    assert.notEqual(source, original);
    assert.equal(createHash("sha256").update(original).digest("hex"), "eb8297fc2c295a0ea35ea7113870467031bc5934840ae75fc53593a00dec80fc");
  });
  await check("UI credential entry rejects standalone defaults before browser launch", async () => {
    await assert.rejects(requestWithRegressionA105UiConfirmation("http://127.0.0.1:8080", "/api/document-lifecycle/salesOrder/test/void", { invalidPassword: true }), /owned suite identity required/);
  });
  await check("other manifest scripts cannot import the private A105 entry", () => {
    const result = classifyRunScopedAdminUsage([{ script: "scripts/a94-tax-amount-regression.mjs",
      source: 'import { requestWithRegressionA105UiConfirmation } from "./helpers/regression-auth.mjs"; await requestWithRegressionA105UiConfirmation();' }]);
    assert(result.violations.length > 0);
  });
  const root = run.path(artifact), lockDir = run.path(backup), file = path.join(root, "state.json");
  writeFileSync(file, "original\n", { mode: 0o600 });
  const baseline = await snapshotRegressionArtifacts(root);
  await persistRegressionArtifactBaselineBackup({ root, lockDir, baseline });
  await check("unchanged recovery preserves exact file inode and timestamps", async () => {
    const before = lstatSync(file);
    await restoreRegressionArtifactBaselineBackup({ root, lockDir, baseline });
    const after = lstatSync(file);
    for (const key of ["dev", "ino", "mtimeMs", "ctimeMs", "mode"]) assert.equal(after[key], before[key]);
  });
  await check("same-size changed content is restored", async () => {
    writeFileSync(file, "changed!\n");
    await restoreRegressionArtifactBaselineBackup({ root, lockDir, baseline });
    assert.equal(readFileSync(file, "utf8"), "original\n");
  });
  await check("different-size changed content is restored", async () => {
    writeFileSync(file, "changed size\n");
    await restoreRegressionArtifactBaselineBackup({ root, lockDir, baseline });
    assert.equal(readFileSync(file, "utf8"), "original\n");
  });
  run.state.business = "PASS";
} catch (error) { run.firstError(error.code || "OWNED_SMOKE_CONTRACT_FAILED", { message: error.message }); process.exitCode = 1; }
finally {
  for (const resource of [artifact, backup]) run.seal(resource);
  run.cleanupFiles();
  const result = run.report({ checks: cases.length, cases });
  if (!result.ok) process.exitCode = 1;
  console.log(JSON.stringify({ ok: result.ok, checks: cases.length, firstError: result.firstError, cleanup: result.cleanup, runId: result.runId }));
}
