#!/usr/bin/env node
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { closeSync, lstatSync, openSync, readFileSync, readdirSync } from "node:fs";
import { availableParallelism, totalmem } from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { RunResources, acquireLayerLease, digest, repoRoot, requireThat, runOwnedProcess } from "./helpers/layered-regression-resources.mjs";
import { captureLayerSourceBinding, resolveCachedMaven } from "./helpers/layered-regression-inputs.mjs";
import { createTestStageTiming } from "./helpers/test-stage-timing.mjs";

// Fixed rule tests only. No DB, Redis, application, browser or shared suite.
assert.equal(process.argv.length, 2, "NO_ARGUMENTS_EXPECTED");
const expectedMethods = {
  RegressionOwnedRuntimeContextTest: ["provesOneOwnedRuntimeFromItsFilesAndLiveAncestorChain",
    "ordinaryPathsAreNotCandidatesButBrokenOwnedPathsStayCandidates", "rejectsMixedDescriptorLeaseServiceAndRootIdentities",
    "requiresEveryLivePidStartCommandAndParentWithoutPidOnlyFallback", "acceptsExecutableAliasesOnlyThroughTheSameRealFileAndSecondPrecisionStart",
    "rechecksTheOwnerSupervisorArgumentsAndSourceBeforeEachUse", "rejectsSameContentJournalReplacementAndLinkedControlFiles",
    "refusesDuplicateCreationOrLiveLeaseReplacementEvenWithUnchangedJson", "rechecksRegisteredDirectoriesAndRequiresTheExactListenerPort"],
  RegressionSharedAdminLoginGuardTest: ["mainPortRejectsSharedAdminBeforeLoginWheneverTheSuiteLockExists",
    "lockActivationDrainBarrierCountsEarlierLoginUntilRequestCompletion", "activeSuiteRejectsFixtureLoginThatWouldOverwriteSharedAdminSession",
    "incompleteCanonicalLockFailsClosedForLoginButNotForFixtureControl", "isolatedPortsAndIncompleteTestCapabilitiesRemainUnaffected",
    "fixtureControlRequiresMainPortSuiteLockCapabilityAndLoopback", "recoveryClaimOnlyAuthorizesItsExactSignedFixtureTargets",
    "ownedPortRejectsAdminAndBindsFixtureCapabilityToItsExactOwnerAndRun", "damagedOwnedCandidateCannotFallBackToAnOrdinaryIsolatedPort",
    "ownedLockKeepsExistingSessionsAndRequestCompletionDrainBoundary", "ownedContextStillRequiresProfileCapabilityAndDetectsLockDirectoryReplacement"],
  SystemHealthControllerTest: ["reportsTheInjectedDevelopmentBuildFingerprint", "leavesTheFingerprintEmptyForExternalOrDefaultStarts"],
  CurrentSessionServiceRegressionGuardTest: ["sharedAdminGuardRunsBeforeTheFirstCredentialLookupOrMutation",
    "sharedAdminSessionReplacementGuardRunsBeforeCredentialLookup", "sharedAdminGuardAlsoRunsBeforePasswordConfirmationLookup",
    "sharedAdminPasswordConfirmationLeaseLastsUntilTheOuterRequestCompletes", "loginLeaseIsReleasedAfterTheOuterRequestChainWhenLoginFails",
    "fencedLoginInvalidatesAnAlreadyLoadedSessionInsteadOfResavingIt", "fencedFixtureLoginDoesNotInvalidateAnUnrelatedSharedAdminSession"],
  RegressionRequestCompletionFilterTest: ["wrapsSessionRepositoryFilterAndReleasesOnlyAfterTheInnerChainReturns",
    "excludesFenceControlAndInactiveGuardWithoutOpeningARequestScope", "tracksPotentialSharedAdminLoginBeforeTheSuiteLockExists"],
  RegressionFixtureControllerTest: ["opensEnabledOwnedFixtureAndClosesItWithoutExposingIdentityData",
    "closeAcceptsAnOwnedDisabledTombstoneButOpenDoesNot", "rejectsNamespaceAndOwnershipDriftBeforeChangingFenceState",
    "delayedOldGenerationCannotOpenOrCloseAReenabledFixture", "ownerCapabilityCannotCloseAnOldGenerationWhenTrackerWasRestarted",
    "ownerCapabilityCanCloseTheCurrentDisabledGenerationAfterTheEarlierFenceWasDrained", "recoveryCapabilityCanOnlyCloseItsAuthorizedHistoricalGeneration"],
};
const tests = Object.keys(expectedMethods);
const expectedCases = tests.flatMap(name => expectedMethods[name].map(method => `com.jdy.erp.system.${
  ["SystemHealthControllerTest", "RegressionFixtureControllerTest"].includes(name) ? "api" : "security"}.${name}#${method}`)).sort();
const started = performance.now(), scope = "A227-03", runId = randomUUID();
const timing = createTestStageTiming({
  metadata: { cacheState: "mixed", machine: { platform: process.platform, arch: process.arch,
    cpuCount: availableParallelism(), memoryGiB: totalmem() / 1024 ** 3 },
    workload: { testCount: expectedCases.length, dataRows: 0, concurrency: 1 } },
  budget: { targetMs: 60000, gracefulDeadlineMs: 180000, cleanupMs: 30000 },
});
const sourceBinding = () => ({ ...captureLayerSourceBinding(),
  contractSha256: digest(readFileSync(new URL(import.meta.url))),
  timingSha256: digest(readFileSync(path.join(repoRoot, "scripts/helpers/test-stage-timing.mjs"))) });
// Preserve the pre-existing generated tree, including the known retained APT
// file. This read-only metadata baseline does not claim its earlier restoration.
function originalBuildSnapshot() {
  let count = 0;
  const visit = relative => {
    let info;
    try { info = lstatSync(path.join(repoRoot, relative)); }
    catch (error) { if (error.code === "ENOENT") return [{ relative, absent: true }]; throw error; }
    requireThat(!info.isSymbolicLink() && (info.isDirectory() || info.isFile()) && ++count <= 20000,
      "ORIGINAL_BUILD_BASELINE_UNPROVEN");
    return [{ relative, device: info.dev, inode: info.ino, size: info.size, mtimeMs: info.mtimeMs, ctimeMs: info.ctimeMs },
      ...(info.isDirectory() ? readdirSync(path.join(repoRoot, relative)).sort().flatMap(name => visit(path.join(relative, name))) : [])];
  };
  return visit("backend/target");
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const safeCode = (error, fallback) => /^[A-Z][A-Z0-9_]{0,99}$/.test(String(error?.code)) ? error.code : fallback;
let lease, run, binding, baseline, maven, result, cancelled = false, firstError = null, sourceUnchanged = false;
const secondaryErrors = [];
const signal = () => { cancelled = true; };
process.on("SIGINT", signal); process.on("SIGTERM", signal);
function check() {
  requireThat(!cancelled, "OWNED_AUTH_CONTRACT_INTERRUPTED");
  requireThat(performance.now() - started <= 180000, "OWNED_AUTH_CONTRACT_DEADLINE");
}
function fail(error, fallback) {
  const code = safeCode(error, fallback); firstError ??= code;
  try { run?.firstError(code); }
  catch (error) { secondaryErrors.push({ operation: "first-error-publication", code: safeCode(error, "PUBLICATION_FAILED") }); }
}
function closeFailure(error, operation) {
  const item = { operation, code: safeCode(error, "CLOSE_FAILED") }; secondaryErrors.push(item);
  if (run) {
    run.state.cleanup = "CLEANUP_PENDING"; run.state.recoveryErrors.push(item);
    try { run.save(); } catch { secondaryErrors.push({ operation: "close-error-publication", code: "PUBLICATION_FAILED" }); }
  }
}
async function stage(name, fn) {
  let active = false;
  try { timing.startStage(name); active = true; }
  catch { secondaryErrors.push({ operation: `timing-${name}`, code: "TIMING_FAILED" }); }
  try { return await fn(); }
  finally {
    if (active) try { timing.endStage(name); }
    catch { secondaryErrors.push({ operation: `timing-${name}`, code: "TIMING_FAILED" }); }
  }
}
try {
  await stage("capability_probe", () => {
    requireThat(tests.every(name => expectedMethods[name].length > 0), "TEST_ROSTER_NOT_FROZEN");
    binding = sourceBinding(); baseline = originalBuildSnapshot(); maven = resolveCachedMaven(); check();
  });
  await stage("setup", () => {
    lease = acquireLayerLease(runId, scope);
    run = RunResources.create("contract-owned-auth-java", runId, lease, scope);
    run.state.binding = { contract: "A227-03_OWNED_AUTH_JAVA", sources: binding, tests, expectedCases }; run.save();
    for (const relative of ["build", "private", "tmp"]) run.directory(relative, "fixed Java guard contract output");
    check();
  });
  await stage("execution", async () => {
    requireThat(same(sourceBinding(), binding), "EXECUTION_SOURCE_CHANGED"); check();
    const temp = path.join(run.root, "tmp"), build = path.join(run.root, "build");
    const log = openSync(path.join(run.root, "private/maven.log"), "wx", 0o600);
    let outcome;
    try {
      outcome = await runOwnedProcess(run, "/bin/bash", ["scripts/backend-test.sh", "-Powned-regression-runtime",
        "-o", "--no-transfer-progress", `-Djdy.build.directory=${build}`, `-Djava.io.tmpdir=${temp}`,
        "-DtrimStackTrace=false", "-Dsurefire.skipAfterFailureCount=1", `-Dtest=${tests.join(",")}`, "test"],
      { timeoutMs: 180000, log, env: { HOME: process.env.HOME, PATH: "/usr/bin:/bin:/usr/sbin:/sbin",
        LANG: "en_US.UTF-8", LC_ALL: "en_US.UTF-8", TMPDIR: temp, JDY_CACHED_MAVEN: maven.executable,
        MAVEN_SKIP_RC: "1", MAVEN_OPTS: `-Djava.io.tmpdir=../verification/runs/A227-03/${runId}/tmp`,
        JDY_DB_URL: "jdbc:postgresql://127.0.0.1:1/a227-no-database", JDY_DB_USERNAME: "unavailable",
        JDY_DB_PASSWORD: "unavailable", JDY_REDIS_HOST: "127.0.0.1", JDY_REDIS_PORT: "1" } });
    } finally { closeSync(log); }
    run.state.processOutcome = outcome; run.save();
    if (outcome.code !== 0) {
      // Keep source coordinates only; compiler messages and raw logs are not
      // archival evidence. The exact registered private tree is removed below.
      const raw = readFileSync(path.join(run.root, "private/maven.log"), "utf8");
      run.state.compilerLocations = [...new Set([...raw.matchAll(
        /\[ERROR\] [^\r\n]*?\/(src\/(?:main|test)\/java\/[A-Za-z0-9_./-]+\.java):\[(\d+),(\d+)\]/g
      )].map(match => `${match[1]}:${match[2]}:${match[3]}`))].slice(0, 12);
      run.save();
    }
    const receipt = JSON.parse(execFileSync("/usr/bin/python3", ["-I", "-S",
      path.join(repoRoot, "scripts/helpers/layered-regression-junit.py"), path.join(build, "surefire-reports")],
    { encoding: "utf8", timeout: 10000, maxBuffer: 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] }));
    run.state.assertions = receipt; run.save();
    if (receipt.firstFailure) run.firstError("JUNIT_FAILURE", receipt.firstFailure);
    requireThat(outcome.code === 0 && !outcome.spawnError && !outcome.timedOut && !outcome.interrupted && !outcome.monitorError,
      "JAVA_BUILD_OR_TEST_FAILED");
    requireThat(receipt.executed === expectedCases.length && receipt.passed === receipt.executed
      && same(receipt.tests.map(test => `${test.class}#${test.method}`).sort(), expectedCases),
    "MISSING_OR_SKIPPED_ASSERTIONS");
    check(); run.state.business = "PASS"; run.save();
  });
} catch (error) { fail(error, "OWNED_AUTH_CONTRACT_FAILED"); }
finally {
  try { timing.markFirstMeaningfulResult(); } catch { secondaryErrors.push({ operation: "timing-feedback", code: "TIMING_FAILED" }); }
  await stage("cleanup", () => {
    if (run) {
      for (const resource of run.state.resources.filter(item => item.kind === "tree" && item.status === "CREATED")) {
        try { run.seal(resource); } catch (error) { closeFailure(error, `seal-${resource.relative}`); }
      }
      try { run.cleanupFiles(); } catch (error) { closeFailure(error, "file-cleanup"); }
    }
    try {
      lease?.release();
      if (run?.state.lease) { run.state.lease.status = "RELEASED"; run.save(); }
    } catch (error) { closeFailure(error, "lease-close"); }
  });
  await stage("reporting", () => {
    try { requireThat(same(sourceBinding(), binding), "EXECUTION_SOURCE_CHANGED"); sourceUnchanged = true; }
    catch (error) { fail(error, "EXECUTION_SOURCE_CHANGED"); }
    try { requireThat(same(originalBuildSnapshot(), baseline), "ORIGINAL_BUILD_OUTPUT_CHANGED"); }
    catch (error) { fail(error, "ORIGINAL_BUILD_OUTPUT_CHANGED"); }
    if (cancelled) fail({ code: "OWNED_AUTH_CONTRACT_INTERRUPTED" }, "OWNED_AUTH_CONTRACT_INTERRUPTED");
    let provisional = null;
    try { provisional = timing.snapshot(); }
    catch { secondaryErrors.push({ operation: "timing-snapshot", code: "TIMING_FAILED" }); }
    try {
      if (run) {
        if (secondaryErrors.length) { run.state.cleanup = "CLEANUP_PENDING"; run.save(); }
        result = run.report({ contract: { sourceUnchanged, ruleTestsOnly: true }, timingBeforePublication: provisional });
      }
    } catch (error) { fail(error, "RESULT_PUBLICATION_FAILED"); }
  });
  process.removeListener("SIGINT", signal); process.removeListener("SIGTERM", signal);
}
let elapsed;
try {
  timing.recordOutcome("business", result?.business === "PASS" && !firstError ? "PASS" : "FAIL");
  timing.recordOutcome("recovery", run?.state.recoveryErrors.length ? "FAIL" : "NOT_REQUIRED");
  timing.recordOutcome("cleanup", result?.cleanup === "PASS" && secondaryErrors.length === 0 ? "PASS" : "FAIL");
  elapsed = timing.finish();
} catch { secondaryErrors.push({ operation: "timing-finish", code: "TIMING_FAILED" }); }
const ok = Boolean(result?.ok && !firstError && secondaryErrors.length === 0 && elapsed?.status === "PASS");
console.log(JSON.stringify({ runId, scope, ok, business: result?.business ?? "NOT_RUN", cleanup: run?.state.cleanup ?? "CLEANUP_PENDING",
  firstError: result?.firstError ?? firstError, secondaryErrors, passed: run?.state.assertions?.passed ?? 0,
  executed: run?.state.assertions?.executed ?? 0, sourceUnchanged, timingThroughResultPublication: elapsed,
  result: run ? path.join(run.root, "result.json") : null }, null, 2));
process.exitCode = ok ? 0 : run?.state.cleanup === "PASS" && secondaryErrors.length === 0 ? 1 : 2;
