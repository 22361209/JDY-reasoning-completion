import { performance } from "node:perf_hooks";

export const TEST_TIMING_STAGES = Object.freeze([
  "capability_probe", "setup", "build", "execution", "recovery", "cleanup",
  "reporting", "manual_wait", "acceptance_tail",
]);

const domains = ["business", "recovery", "cleanup"];
const outcomeValues = ["UNKNOWN", "PASS", "FAIL", "NOT_REQUIRED"];
const nonAutomatedStages = ["manual_wait", "acceptance_tail"];

function requireCondition(condition, code) {
  if (!condition) throw Object.assign(new Error(code), { code });
}

function objectWithKeys(value, keys, code) {
  requireCondition(value !== null && typeof value === "object" &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null) &&
    Reflect.ownKeys(value).every((key) => keys.includes(key)), code);
}

function nonNegativeNumber(value) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= Number.MAX_SAFE_INTEGER;
}

function optionalNumber(value, integer = false, positive = false) {
  if (value === undefined || value === null) return null;
  requireCondition(nonNegativeNumber(value) && (!integer || Number.isSafeInteger(value)) &&
    (!positive || value > 0), "TIMING_METADATA_NUMBER_INVALID");
  return value;
}

function enumValue(value, values) {
  requireCondition(value === undefined || values.includes(value), "TIMING_METADATA_ENUM_INVALID");
  return value ?? "unknown";
}

// No caller-provided identifiers, paths, commands, exception text, environment,
// or free-form labels are accepted. Unknown fields are rejected without echoing
// their key or value. Metadata is descriptive, never an automatic host probe.
function normalizeMetadata(input = {}) {
  objectWithKeys(input, ["cacheState", "machine", "workload"], "TIMING_METADATA_KEYS_INVALID");
  const machine = input.machine ?? {};
  const workload = input.workload ?? {};
  objectWithKeys(machine, ["platform", "arch", "cpuCount", "memoryGiB"], "TIMING_MACHINE_KEYS_INVALID");
  objectWithKeys(workload, ["testCount", "dataRows", "concurrency"], "TIMING_WORKLOAD_KEYS_INVALID");
  return {
    cacheState: enumValue(input.cacheState, ["cold", "warm", "mixed", "unknown"]),
    machine: {
      platform: enumValue(machine.platform, ["aix", "android", "darwin", "freebsd", "linux", "openbsd", "sunos", "win32", "unknown"]),
      arch: enumValue(machine.arch, ["arm", "arm64", "ia32", "loong64", "mips", "mipsel", "ppc", "ppc64", "riscv64", "s390", "s390x", "x64", "unknown"]),
      cpuCount: optionalNumber(machine.cpuCount, true, true),
      memoryGiB: optionalNumber(machine.memoryGiB, false, true),
    },
    workload: {
      testCount: optionalNumber(workload.testCount, true),
      dataRows: optionalNumber(workload.dataRows, true),
      concurrency: optionalNumber(workload.concurrency, true, true),
    },
  };
}

function normalizeBudget(input = {}) {
  objectWithKeys(input, ["targetMs", "gracefulDeadlineMs", "cleanupMs"], "TIMING_BUDGET_KEYS_INVALID");
  const result = {};
  for (const key of ["targetMs", "gracefulDeadlineMs", "cleanupMs"]) {
    const value = input[key] ?? null;
    requireCondition(value === null || nonNegativeNumber(value), "TIMING_BUDGET_VALUE_INVALID");
    result[key] = value;
  }
  requireCondition(result.targetMs === null || result.gracefulDeadlineMs === null ||
    result.targetMs <= result.gracefulDeadlineMs, "TIMING_BUDGET_ORDER_INVALID");
  return result;
}

function evaluateBudget(limitMs, observedMs, complete, scope, notRequired = false) {
  const status = limitMs === null ? "NOT_CONFIGURED" : notRequired ? "NOT_APPLICABLE" :
    observedMs === null ? "UNOBSERVED" : observedMs > limitMs ? "EXCEEDED" :
      complete ? "WITHIN_BUDGET" : "IN_PROGRESS";
  return { scope, limitMs, observedMs, status };
}

/**
 * Construct at the command entry, before capability/setup/build work. Call
 * finish() only after the final result publication has settled; publication
 * itself belongs in reporting. snapshot() is provisional and cannot be PASS.
 * The caller owns persistence and business/recovery/cleanup decisions.
 *
 * This helper does not run commands, create timers, cancel work, or enforce a
 * deadline. Budget results are observations for a future owned runner to act on.
 * The clock returns monotonic milliseconds. A bad reading permanently makes
 * the run invalid, even if a later reading recovers. Unobserved stages stay null.
 */
export function createTestStageTiming(options = {}) {
  objectWithKeys(options, ["clock", "metadata", "budget"], "TIMING_OPTIONS_INVALID");
  const clock = options.clock ?? (() => performance.now());
  requireCondition(typeof clock === "function", "TIMING_CLOCK_INVALID");
  const instrumentationErrors = new Set();
  let lastReading = null;
  const startedAt = readClock();
  const metadata = normalizeMetadata(options.metadata);
  const budget = normalizeBudget(options.budget);
  let finishedAt = null;
  let active = null;
  let firstMeaningfulResultMs = null;
  const outcomes = { business: "UNKNOWN", recovery: "UNKNOWN", cleanup: "UNKNOWN" };
  const stages = Object.fromEntries(TEST_TIMING_STAGES.map((name) => [name, { durationMs: null, completedSegments: 0 }]));

  function readClock() {
    let reading;
    try {
      reading = clock();
    } catch {
      instrumentationErrors.add("TIMING_CLOCK_FAILED");
      requireCondition(false, "TIMING_CLOCK_FAILED");
    }
    const code = !nonNegativeNumber(reading) ? "TIMING_CLOCK_READING_INVALID" :
      lastReading !== null && reading < lastReading ? "TIMING_CLOCK_REGRESSED" : null;
    if (code !== null) {
      instrumentationErrors.add(code);
      requireCondition(false, code);
    }
    lastReading = reading;
    return reading;
  }

  function requireRunning() {
    requireCondition(finishedAt === null, "TIMING_ALREADY_FINISHED");
  }

  function requireStage(name) {
    requireCondition(TEST_TIMING_STAGES.includes(name), "TIMING_STAGE_INVALID");
  }

  function startStage(name) {
    requireRunning();
    requireStage(name);
    requireCondition(active === null, "TIMING_STAGE_OVERLAP");
    active = { name, startedAt: readClock() };
  }

  function endStage(name) {
    requireRunning();
    requireStage(name);
    requireCondition(active?.name === name, "TIMING_STAGE_NOT_ACTIVE");
    const endedAt = readClock();
    const row = stages[name];
    row.durationMs = (row.durationMs ?? 0) + (endedAt - active.startedAt);
    row.completedSegments += 1;
    active = null;
  }

  async function measureStage(name, operation) {
    requireCondition(typeof operation === "function", "TIMING_OPERATION_INVALID");
    startStage(name);
    let operationFailed = false;
    try {
      return await operation();
    } catch (error) {
      operationFailed = true;
      throw error;
    } finally {
      try {
        endStage(name);
      } catch (error) {
        instrumentationErrors.add(error?.code ?? "TIMING_STAGE_FINALIZATION_FAILED");
        // Timing must not replace an existing business/recovery/cleanup error.
        if (!operationFailed) throw error;
      }
    }
  }

  function markFirstMeaningfulResult() {
    requireRunning();
    requireCondition(firstMeaningfulResultMs === null, "TIMING_FIRST_RESULT_ALREADY_RECORDED");
    firstMeaningfulResultMs = readClock() - startedAt;
  }

  function recordOutcome(domain, status) {
    requireRunning();
    requireCondition(domains.includes(domain) && outcomeValues.includes(status) &&
      !(domain === "business" && status === "NOT_REQUIRED"), "TIMING_OUTCOME_INVALID");
    requireCondition(outcomes[domain] === "UNKNOWN" || outcomes[domain] === status, "TIMING_OUTCOME_ALREADY_RECORDED");
    outcomes[domain] = status;
  }

  function report(observedAt) {
    const complete = finishedAt !== null;
    const timingValid = instrumentationErrors.size === 0;
    const observedTotalMs = observedAt - startedAt;
    const stageReport = Object.fromEntries(TEST_TIMING_STAGES.map((name) => [name, {
      ...stages[name],
      activeElapsedMs: active?.name === name ? observedAt - active.startedAt : null,
    }]));
    const observedStageMs = (name) => stageReport[name].durationMs === null && stageReport[name].activeElapsedMs === null ? null :
      (stageReport[name].durationMs ?? 0) + (stageReport[name].activeElapsedMs ?? 0);
    const observedAttributedMs = TEST_TIMING_STAGES.reduce((sum, name) => sum + (observedStageMs(name) ?? 0), 0);
    const nonAutomatedObservedMs = nonAutomatedStages.reduce((sum, name) => sum + (observedStageMs(name) ?? 0), 0);
    // Uninstrumented gaps stay visible. Unobserved manual phases are not claimed
    // as measured zero; the automated metric subtracts only observed exclusions.
    const observedAutomatedMs = observedTotalMs - nonAutomatedObservedMs;
    const observedUnattributedMs = Math.max(0, observedTotalMs - observedAttributedMs);
    const budgetEvaluation = {
      target: evaluateBudget(budget.targetMs, timingValid ? observedAutomatedMs : null, complete, "automated"),
      gracefulDeadline: evaluateBudget(budget.gracefulDeadlineMs, timingValid ? observedAutomatedMs : null, complete, "automated"),
      cleanup: evaluateBudget(budget.cleanupMs, timingValid ? observedStageMs("cleanup") : null, complete, "cleanup",
        outcomes.cleanup === "NOT_REQUIRED" && observedStageMs("cleanup") === null),
    };
    let status = "PASS";
    if (!complete) status = "INCOMPLETE";
    else if (!timingValid) status = "INVALID_TIMING";
    else if (outcomes.business === "FAIL") status = "FAIL";
    else if (outcomes.cleanup === "FAIL") status = "CLEANUP_FAILED";
    else if (outcomes.cleanup === "UNKNOWN") status = "CLEANUP_PENDING";
    else if (outcomes.recovery === "FAIL") status = "RECOVERY_FAILED";
    else if (outcomes.recovery === "UNKNOWN") status = "RECOVERY_PENDING";
    else if (outcomes.business === "UNKNOWN") status = "UNKNOWN";
    else if (budgetEvaluation.gracefulDeadline.status === "EXCEEDED") status = "DEADLINE_EXCEEDED";
    else if (budgetEvaluation.cleanup.status === "EXCEEDED") status = "CLEANUP_BUDGET_EXCEEDED";
    else if (budgetEvaluation.target.status === "EXCEEDED") status = "OVER_TARGET";
    else if (Object.values(budgetEvaluation).some((row) => row.status === "UNOBSERVED")) status = "MEASUREMENT_INCOMPLETE";
    return {
      schemaVersion: 1,
      state: complete ? "FINISHED" : "RUNNING",
      status,
      timingValid,
      instrumentationErrors: [...instrumentationErrors],
      metadata: { ...metadata, machine: { ...metadata.machine }, workload: { ...metadata.workload } },
      outcomes: { ...outcomes },
      totalMs: complete && timingValid ? observedTotalMs : null,
      observedTotalMs,
      automatedMs: complete && timingValid ? observedAutomatedMs : null,
      observedAutomatedMs,
      nonAutomatedObservedMs,
      attributedMs: complete && timingValid ? observedAttributedMs : null,
      observedAttributedMs,
      unattributedMs: complete && timingValid ? observedUnattributedMs : null,
      observedUnattributedMs,
      firstMeaningfulResultMs,
      activeStage: active?.name ?? null,
      stages: stageReport,
      budgetEvaluation,
    };
  }

  function snapshot() {
    return report(finishedAt ?? readClock());
  }

  function finish() {
    requireRunning();
    requireCondition(active === null, "TIMING_STAGE_UNFINISHED");
    finishedAt = readClock();
    return report(finishedAt);
  }

  return Object.freeze({ startStage, endStage, measureStage, markFirstMeaningfulResult, recordOutcome, snapshot, finish });
}
