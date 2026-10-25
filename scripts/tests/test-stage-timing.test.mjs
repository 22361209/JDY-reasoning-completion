import test from "node:test";
import assert from "node:assert/strict";
import { createTestStageTiming, TEST_TIMING_STAGES } from "../helpers/test-stage-timing.mjs";

// Synthetic monotonic clocks and in-memory operations only: no subprocesses,
// sockets, real timers, files, database, browser, or machine probes.
function model(options = {}) {
  let now = 100;
  const timer = createTestStageTiming({ clock: () => now, ...options });
  return { timer, advance(ms) { now += ms; }, set(ms) { now = ms; } };
}

function passed(timer) {
  timer.recordOutcome("business", "PASS");
  timer.recordOutcome("recovery", "NOT_REQUIRED");
  timer.recordOutcome("cleanup", "NOT_REQUIRED");
}

function segment(m, name, ms) {
  m.timer.startStage(name);
  m.advance(ms);
  m.timer.endStage(name);
}

test("whole command includes preparation, repeated stages, publication, and unassigned gaps", async () => {
  const m = model();
  m.advance(2);
  segment(m, "capability_probe", 3);
  segment(m, "setup", 5);
  segment(m, "build", 7);
  await m.timer.measureStage("execution", async () => { m.advance(11); m.timer.markFirstMeaningfulResult(); });
  segment(m, "execution", 13);
  segment(m, "recovery", 17);
  segment(m, "cleanup", 19);
  await m.timer.measureStage("reporting", async () => { m.advance(23); });
  m.advance(2);
  m.timer.recordOutcome("business", "PASS");
  m.timer.recordOutcome("recovery", "PASS");
  m.timer.recordOutcome("cleanup", "PASS");
  const result = m.timer.finish();
  assert.equal(result.totalMs, 102);
  assert.equal(result.attributedMs, 98);
  assert.equal(result.unattributedMs, 4);
  assert.equal(result.automatedMs, result.totalMs);
  assert.equal(result.firstMeaningfulResultMs, 28);
  assert.equal(result.stages.execution.durationMs, 24);
  assert.equal(result.stages.execution.completedSegments, 2);
  assert.equal(result.stages.reporting.durationMs, 23);
  assert.equal(result.status, "PASS");
  m.advance(1000);
  assert.deepEqual(m.timer.snapshot(), result, "post-publication reads do not extend the completed run");
});

test("manual waiting and acceptance tail remain in total but not automatic budget metrics", () => {
  const m = model({ budget: { targetMs: 10, gracefulDeadlineMs: 12, cleanupMs: 2 } });
  segment(m, "execution", 8);
  segment(m, "manual_wait", 1000);
  segment(m, "acceptance_tail", 2000);
  segment(m, "cleanup", 2);
  m.timer.recordOutcome("business", "PASS");
  m.timer.recordOutcome("recovery", "NOT_REQUIRED");
  m.timer.recordOutcome("cleanup", "PASS");
  const result = m.timer.finish();
  assert.equal(result.totalMs, 3010);
  assert.equal(result.automatedMs, 10);
  assert.equal(result.nonAutomatedObservedMs, 3000);
  assert.equal(result.budgetEvaluation.target.status, "WITHIN_BUDGET");
  assert.equal(result.budgetEvaluation.cleanup.status, "WITHIN_BUDGET");
  assert.equal(result.status, "PASS");
});

test("unobserved durations and first feedback stay unknown, while an observed zero is valid", () => {
  const m = model();
  const before = m.timer.snapshot();
  assert.equal(before.totalMs, null);
  assert.equal(before.firstMeaningfulResultMs, null);
  for (const stage of TEST_TIMING_STAGES) assert.equal(before.stages[stage].durationMs, null);
  segment(m, "setup", 0);
  const result = m.timer.finish();
  assert.equal(result.stages.setup.durationMs, 0);
  assert.equal(result.stages.setup.completedSegments, 1);
  assert.equal(result.stages.execution.durationMs, null);
  assert.notEqual(result.status, "PASS");
});

test("a running or active measurement can never publish PASS or a final total", () => {
  const m = model({ budget: { targetMs: 1, gracefulDeadlineMs: 2 } });
  passed(m.timer);
  m.timer.startStage("execution");
  m.advance(3);
  const result = m.timer.snapshot();
  assert.equal(result.status, "INCOMPLETE");
  assert.equal(result.totalMs, null);
  assert.equal(result.stages.execution.durationMs, null);
  assert.equal(result.stages.execution.activeElapsedMs, 3);
  assert.equal(result.budgetEvaluation.gracefulDeadline.status, "EXCEEDED");
  assert.throws(() => m.timer.finish(), /TIMING_STAGE_UNFINISHED/);
  m.timer.endStage("execution");
  assert.equal(m.timer.finish().status, "DEADLINE_EXCEEDED");
});

test("target, graceful deadline, and cleanup budget have independent exact boundaries", () => {
  for (const [executionMs, cleanupMs, expected] of [[8, 2, "PASS"], [9, 2, "OVER_TARGET"], [10, 2, "OVER_TARGET"], [11, 2, "DEADLINE_EXCEEDED"], [7, 3, "CLEANUP_BUDGET_EXCEEDED"]]) {
    const m = model({ budget: { targetMs: 10, gracefulDeadlineMs: 12, cleanupMs: 2 } });
    segment(m, "execution", executionMs);
    segment(m, "cleanup", cleanupMs);
    m.timer.recordOutcome("business", "PASS");
    m.timer.recordOutcome("recovery", "NOT_REQUIRED");
    m.timer.recordOutcome("cleanup", "PASS");
    assert.equal(m.timer.finish().status, expected);
  }
});

test("a business failure, deadline excess, and cleanup failure survive together", () => {
  const m = model({ budget: { targetMs: 1, gracefulDeadlineMs: 2, cleanupMs: 1 } });
  segment(m, "execution", 3);
  m.timer.recordOutcome("business", "FAIL");
  segment(m, "recovery", 4);
  m.timer.recordOutcome("recovery", "FAIL");
  segment(m, "cleanup", 5);
  m.timer.recordOutcome("cleanup", "FAIL");
  assert.throws(() => m.timer.recordOutcome("business", "PASS"), /TIMING_OUTCOME_ALREADY_RECORDED/);
  const result = m.timer.finish();
  assert.equal(result.status, "FAIL");
  assert.deepEqual(result.outcomes, { business: "FAIL", recovery: "FAIL", cleanup: "FAIL" });
  assert.equal(result.budgetEvaluation.gracefulDeadline.status, "EXCEEDED");
  assert.equal(result.budgetEvaluation.cleanup.status, "EXCEEDED");
});

test("business success cannot conceal unknown cleanup or missing cleanup timing", () => {
  const m = model({ budget: { cleanupMs: 10 } });
  m.timer.recordOutcome("business", "PASS");
  m.timer.recordOutcome("recovery", "NOT_REQUIRED");
  assert.equal(m.timer.finish().status, "CLEANUP_PENDING");
  const unmeasured = model({ budget: { cleanupMs: 10 } });
  unmeasured.timer.recordOutcome("business", "PASS");
  unmeasured.timer.recordOutcome("recovery", "NOT_REQUIRED");
  unmeasured.timer.recordOutcome("cleanup", "PASS");
  const result = unmeasured.timer.finish();
  assert.equal(result.status, "MEASUREMENT_INCOMPLETE");
  assert.equal(result.budgetEvaluation.cleanup.status, "UNOBSERVED");
});

test("async failures retain the original error and allow separately timed finally cleanup", async () => {
  const m = model();
  const original = new Error("synthetic business error");
  await assert.rejects(async () => {
    try {
      await m.timer.measureStage("execution", async () => { m.advance(7); throw original; });
    } catch (error) {
      m.timer.recordOutcome("business", "FAIL");
      throw error;
    } finally {
      await m.timer.measureStage("cleanup", async () => { m.advance(11); });
      m.timer.recordOutcome("cleanup", "PASS");
      m.timer.recordOutcome("recovery", "NOT_REQUIRED");
    }
  }, (error) => error === original);
  const result = m.timer.finish();
  assert.equal(result.stages.execution.durationMs, 7);
  assert.equal(result.stages.cleanup.durationMs, 11);
  assert.equal(result.status, "FAIL");
  assert(!JSON.stringify(result).includes(original.message));
});

test("stage wrapper returns the original value and also closes a synchronously throwing operation", async () => {
  const m = model();
  const value = {};
  assert.equal(await m.timer.measureStage("setup", () => { m.advance(0.5); return value; }), value);
  await assert.rejects(m.timer.measureStage("execution", () => { m.advance(1.25); throw null; }), (error) => error === null);
  assert.equal(m.timer.snapshot().activeStage, null);
  assert.equal(m.timer.snapshot().stages.execution.durationMs, 1.25);
});

test("NOT_REQUIRED does not exempt observed cleanup time from its budget", () => {
  const m = model({ budget: { cleanupMs: 1 } });
  segment(m, "cleanup", 2);
  passed(m.timer);
  const result = m.timer.finish();
  assert.equal(result.budgetEvaluation.cleanup.status, "EXCEEDED");
  assert.equal(result.status, "CLEANUP_BUDGET_EXCEEDED");
});

test("timing failure during finally does not replace the operation error or later become PASS", async () => {
  const m = model();
  const original = new Error("original error identity");
  await assert.rejects(m.timer.measureStage("execution", async () => { m.set(99); throw original; }), (error) => error === original);
  m.set(101);
  m.timer.endStage("execution");
  passed(m.timer);
  const result = m.timer.finish();
  assert.equal(result.status, "INVALID_TIMING");
  assert.equal(result.totalMs, null);
  assert.deepEqual(result.instrumentationErrors, ["TIMING_CLOCK_REGRESSED"]);
});

test("invalid, overlapping, mismatched, and unfinished stages are rejected without erasing the active stage", () => {
  const m = model();
  assert.throws(() => m.timer.startStage("unknown"), /TIMING_STAGE_INVALID/);
  assert.throws(() => m.timer.endStage("setup"), /TIMING_STAGE_NOT_ACTIVE/);
  m.timer.startStage("setup");
  assert.throws(() => m.timer.startStage("execution"), /TIMING_STAGE_OVERLAP/);
  assert.throws(() => m.timer.endStage("execution"), /TIMING_STAGE_NOT_ACTIVE/);
  assert.equal(m.timer.snapshot().activeStage, "setup");
  m.timer.endStage("setup");
  m.timer.markFirstMeaningfulResult();
  assert.throws(() => m.timer.markFirstMeaningfulResult(), /TIMING_FIRST_RESULT_ALREADY_RECORDED/);
  m.timer.finish();
  assert.throws(() => m.timer.startStage("execution"), /TIMING_ALREADY_FINISHED/);
  assert.throws(() => m.timer.finish(), /TIMING_ALREADY_FINISHED/);
  assert.throws(() => m.timer.recordOutcome("business", "PASS"), /TIMING_ALREADY_FINISHED/);
});

test("NaN, infinity, negative, wrong-type and regressing clock readings are rejected", () => {
  for (const value of [NaN, Infinity, -1, "100", 1n, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => createTestStageTiming({ clock: () => value }), /TIMING_CLOCK_READING_INVALID/);
  }
  const m = model();
  m.set(99);
  assert.throws(() => m.timer.snapshot(), /TIMING_CLOCK_REGRESSED/);
  m.set(NaN);
  assert.throws(() => m.timer.snapshot(), /TIMING_CLOCK_READING_INVALID/);
  m.set(101);
  passed(m.timer);
  assert.equal(m.timer.finish().status, "INVALID_TIMING");
});

test("a throwing clock is sanitized and a wrapper cannot silently suppress its own timing error", async () => {
  const secret = "synthetic-clock-secret";
  assert.throws(() => createTestStageTiming({ clock() { throw new Error(secret); } }),
    (error) => error.code === "TIMING_CLOCK_FAILED" && !error.message.includes(secret));
  const m = model();
  await assert.rejects(m.timer.measureStage("setup", () => { m.set(NaN); }), /TIMING_CLOCK_READING_INVALID/);
  m.set(101);
  m.timer.endStage("setup");
  passed(m.timer);
  assert.equal(m.timer.finish().status, "INVALID_TIMING");
});

test("metadata is copied, restricted to public categorical/numeric values, and never echoes rejected secrets", () => {
  const metadata = { cacheState: "cold", machine: { platform: "darwin", arch: "arm64", cpuCount: 10, memoryGiB: 24 }, workload: { testCount: 13, dataRows: 0, concurrency: 1 } };
  const m = model({ metadata });
  metadata.machine.cpuCount = 100;
  const first = m.timer.snapshot();
  assert.equal(first.metadata.machine.cpuCount, 10);
  first.metadata.machine.cpuCount = 200;
  assert.equal(m.timer.snapshot().metadata.machine.cpuCount, 10);
  const secret = "synthetic-secret-do-not-export";
  for (const rejected of [{ command: secret }, { machine: { hostname: secret } }, { cacheState: secret }, { workload: { testCount: secret } }]) {
    assert.throws(() => model({ metadata: rejected }), (error) => !String(error).includes(secret));
  }
  assert.deepEqual(model().timer.snapshot().metadata, { cacheState: "unknown", machine: { platform: "unknown", arch: "unknown", cpuCount: null, memoryGiB: null }, workload: { testCount: null, dataRows: null, concurrency: null } });
});

test("invalid budgets and outcome labels cannot smuggle arbitrary content into the report", () => {
  for (const budget of [{ targetMs: NaN }, { cleanupMs: -1 }, { gracefulDeadlineMs: Infinity }, { targetMs: 10, gracefulDeadlineMs: 9 }, { timeout: 1 }]) {
    assert.throws(() => model({ budget }), /TIMING_BUDGET_/);
  }
  const m = model();
  assert.throws(() => m.timer.recordOutcome("password", "synthetic-secret"), /TIMING_OUTCOME_INVALID/);
  assert.throws(() => m.timer.recordOutcome("business", "NOT_REQUIRED"), /TIMING_OUTCOME_INVALID/);
});
