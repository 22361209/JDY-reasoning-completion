#!/usr/bin/env node
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { availableParallelism, totalmem } from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { RunResources, acquireLayerLease, digest, repoRoot, requireThat } from "./helpers/layered-regression-resources.mjs";
import { prepareOwnedRuntimeInputs, startOwnedRuntime, verifyOwnedRuntime, closeOwnedRuntime } from "./helpers/regression-owned-runtime.mjs";
import { createTestStageTiming } from "./helpers/test-stage-timing.mjs";

// Fixed owned application health round trip. No login, business regression,
// original-service mutation, downloads, or adoption by name.
const started = performance.now();
const timing = createTestStageTiming({
  metadata: { cacheState: "mixed", machine: { platform: process.platform, arch: process.arch,
    cpuCount: availableParallelism(), memoryGiB: totalmem() / 1024 ** 3 },
    workload: { testCount: 1, dataRows: 0, concurrency: 1 } },
  budget: { targetMs: 60000, gracefulDeadlineMs: 300000, cleanupMs: 60000 },
});
assert.equal(process.argv.length, 2, "NO_ARGUMENTS_EXPECTED");
const scope = "A227-03", runId = randomUUID();
const sources = [
  "scripts/regression-owned-apps-contract.mjs",
  "scripts/helpers/regression-owned-runtime.mjs",
  "scripts/helpers/regression-owned-app-processes.mjs",
  "scripts/helpers/regression-owned-runtime-context.mjs",
  "scripts/helpers/regression-owned-vite.mjs",
  "scripts/helpers/layered-regression-inputs.mjs",
  "scripts/isolated-app-process.py",
  "scripts/dev-process-identity.sh",
  "scripts/java-env.sh",
  "scripts/helpers/layered-regression-postgres.mjs",
  "scripts/helpers/layered-regression-resources.mjs",
  "scripts/helpers/regression-docker-lease.mjs",
  "scripts/helpers/regression-process-tree.mjs",
  "scripts/helpers/layered-regression-unlink.py",
  "scripts/helpers/regression-safe-unlink.py",
  "scripts/helpers/test-stage-timing.mjs",
];
const sourceBinding = () => sources.map(file => ({ path: file, sha256: digest(readFileSync(path.join(repoRoot, file))) }));
let binding, runtimeInputs, lease, run, result, businessError = null, publicationError = null;
let cancelled = false, sourceUnchanged = false, feedbackRecorded = false;
const secondaryErrors = [];
const codeFor = (error, fallback) => typeof error?.code === "string" ? error.code : fallback;
const onSignal = () => { cancelled = true; };
process.on("SIGINT", onSignal);
process.on("SIGTERM", onSignal);
function recordTimingFailure(error, operation) {
  secondaryErrors.push({ operation: `timing-${operation}`, code: codeFor(error, "TIMING_OBSERVATION_FAILED") });
}
// Instrumentation must never prevent a mandatory close operation.
async function observeStage(name, operation) {
  let active = false;
  try { timing.startStage(name); active = true; }
  catch (error) { recordTimingFailure(error, name); }
  try { return await operation(); }
  finally {
    if (active) {
      try { timing.endStage(name); }
      catch (error) { recordTimingFailure(error, name); }
    }
  }
}
function markFeedback() {
  if (feedbackRecorded) return;
  feedbackRecorded = true;
  try { timing.markFirstMeaningfulResult(); }
  catch (error) { recordTimingFailure(error, "first-feedback"); }
}
function checkCancellation() {
  requireThat(!cancelled, "OWNED_APPLICATIONS_INTERRUPTED");
  requireThat(performance.now() - started <= 300000, "OWNED_APPLICATIONS_DEADLINE");
  if (binding) requireThat(JSON.stringify(sourceBinding()) === JSON.stringify(binding), "EXECUTION_SOURCE_CHANGED");
}
function recordBusinessFailure(error, fallback) {
  businessError ??= error;
  markFeedback();
  const detail = ["info", "inspect", "image", "create", "start", "stop", "rm"].includes(error?.operation)
    ? { operation: error.operation, ...(Number.isInteger(error.exitCode) ? { exitCode: error.exitCode } : {}) } : {};
  try { if (run) run.firstError(codeFor(error, fallback), detail); }
  catch (persistError) { secondaryErrors.push({ operation: "first-error-publication", code: codeFor(persistError, "ERROR_PUBLICATION_FAILED") }); }
}
function recordCloseFailure(error, operation) {
  const row = { operation, code: codeFor(error, "OWNED_APPLICATIONS_CLOSE_FAILED") };
  secondaryErrors.push(row);
  if (!run) return;
  run.state.cleanup = "CLEANUP_PENDING";
  run.state.recoveryErrors.push(row);
  try { run.save(); }
  catch (persistError) { secondaryErrors.push({ operation: "close-error-publication", code: codeFor(persistError, "ERROR_PUBLICATION_FAILED") }); }
}
try {
  await observeStage("capability_probe", () => { binding = sourceBinding(); checkCancellation(); runtimeInputs = prepareOwnedRuntimeInputs(); });
  await observeStage("setup", async () => {
    lease = acquireLayerLease(runId, scope);
    run = RunResources.create("contract-owned-applications", runId, lease, scope);
    run.state.binding = { contract: "A227-03_OWNED_APPLICATIONS_HEALTH", sources: binding };
    run.save();
    await startOwnedRuntime(run, runtimeInputs, checkCancellation);
  });
  await observeStage("execution", async () => {
    checkCancellation();
    run.state.applicationVerification = await verifyOwnedRuntime(run, checkCancellation);
    run.state.business = "PASS"; run.save();
    markFeedback();
  });
} catch (error) {
  recordBusinessFailure(error, "OWNED_APPLICATIONS_CONTRACT_FAILED");
} finally {
  // Every close attempt runs even if another attempt or its receipt fails.
  await observeStage("cleanup", async () => {
    try { if (run) await closeOwnedRuntime(run); }
    catch (error) { recordCloseFailure(error, "runtime-close"); }
    try { if (run) run.cleanupFiles(); }
    catch (error) { recordCloseFailure(error, "file-cleanup"); }
    try {
      if (lease) lease.release();
      if (run?.state.lease) { run.state.lease.status = "RELEASED"; run.save(); }
    } catch (error) { recordCloseFailure(error, "lease-close"); }
  });
  await observeStage("reporting", () => {
    if (cancelled) recordBusinessFailure({ code: "OWNED_APPLICATIONS_INTERRUPTED" }, "OWNED_APPLICATIONS_INTERRUPTED");
    try { requireThat(JSON.stringify(sourceBinding()) === JSON.stringify(binding), "EXECUTION_SOURCE_CHANGED"); sourceUnchanged = true; }
    catch (error) { recordBusinessFailure(error, "EXECUTION_SOURCE_CHANGED"); }
    try {
      let provisional = null;
      try { provisional = timing.snapshot(); }
      catch (error) { recordTimingFailure(error, "snapshot"); }
      if (run) {
        const extra = { contract: { sourceUnchanged, applicationHealthOnly: true }, timingBeforePublication: provisional };
        result = run.report(extra);
        if (cancelled && !result.firstError) {
          recordBusinessFailure({ code: "OWNED_APPLICATIONS_INTERRUPTED" }, "OWNED_APPLICATIONS_INTERRUPTED");
          result = run.report(extra);
        }
      }
    } catch (error) {
      publicationError = error;
      secondaryErrors.push({ operation: "result-publication", code: codeFor(error, "RESULT_PUBLICATION_FAILED") });
    }
  });
  process.removeListener("SIGINT", onSignal);
  process.removeListener("SIGTERM", onSignal);
}
// This terminal receipt includes the settled result.json publication above.
// result.json intentionally carries a provisional snapshot, never a final PASS
// timing. Printing this terminal receipt and independent acceptance are outside
// its measured boundary; it is not yet trusted inventory measurement evidence.
let elapsed = null;
try {
  timing.recordOutcome("business", result?.business === "PASS" && !businessError ? "PASS" : "FAIL");
  timing.recordOutcome("recovery", run?.state.recoveryErrors.length ? "FAIL" : "NOT_REQUIRED");
  timing.recordOutcome("cleanup", run?.state.cleanup === "PASS" && secondaryErrors.length === 0 ? "PASS" : "FAIL");
  elapsed = timing.finish();
} catch (error) { recordTimingFailure(error, "finish"); }
const ok = Boolean(result?.ok && !businessError && !publicationError && secondaryErrors.length === 0 && elapsed?.status === "PASS");
console.log(JSON.stringify({ runId, scope, ok, business: result?.business ?? "NOT_RUN",
  cleanup: run?.state.cleanup ?? "CLEANUP_PENDING",
  firstError: result?.firstError ?? (businessError ? { code: codeFor(businessError, "OWNED_APPLICATIONS_CONTRACT_FAILED") } : null),
  secondaryErrors, sourceUnchanged, timingThroughResultPublication: elapsed,
  result: run ? path.join(run.root, "result.json") : null }, null, 2));
process.exitCode = ok ? 0 : run?.state.cleanup === "PASS" && secondaryErrors.length === 0 ? 1 : 2;
