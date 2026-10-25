import assert from "node:assert/strict";
import test from "node:test";
import { validateTestExecutionPolicy } from "../test-execution-policy.mjs";

const sourceSha256 = "a".repeat(64);
function fixture() {
  const entry = { id: "scripts/example-contract.mjs", path: "scripts/example-contract.mjs", kind: "node", sourceSha256 };
  const inventory = { entries: [entry], unknown: [], exclusions: [], stats: { files: 1, entries: 1 } };
  const budgets = Object.fromEntries(["rule", "database", "browser", "contract", "static", "build", "suite", "migration", "backup", "ci"].map((name) => [name, {
    targetMs: 100, gracefulDeadlineMs: 200, cleanupMs: 50, status: "proposed", rationale: "Explicit synthetic workload budget",
  }]));
  const record = { path: entry.path, kind: "node", timeClass: "contract", owner: "test-owner", applicability: "Direct contract changes", classificationReason: "Pure synthetic contract", sourceSha256, timingStatus: "unmeasured", measurement: null };
  const policy = { schemaVersion: 1, scope: "all-current-and-future-tests", regressionOwnershipSource: "config/regression-manifest.json", budgets, entries: { [entry.id]: record }, reviews: {} };
  return { entry, record, inventory, policy, check: (options = {}) => validateTestExecutionPolicy(policy, inventory, options) };
}

test("registration with unmeasured timing never claims performance completion", () => {
  const result = fixture().check();
  assert.equal(result.ok, true);
  assert.equal(result.summary.registrationComplete, true);
  assert.equal(result.summary.performanceComplete, false);
  assert.equal(result.summary.unmeasured, 1);
});

test("newly discovered tests cannot bypass registration", () => {
  const f = fixture();
  f.inventory.entries.push({ id: "new.spec.ts", path: "new.spec.ts", kind: "node" });
  assert(f.check().errors.some((value) => value.includes("not registered")));
});

test("changed source invalidates registration even if an old result passed", () => {
  const f = fixture();
  assert.equal(f.check({ sourceHashes: { [f.entry.path]: "b".repeat(64) } }).ok, false);
});

test("unknown executable requires an exact explained disposition; unrelated review cannot hide it", () => {
  const f = fixture();
  f.inventory.unknown.push({ id: "tools/run.py", path: "tools/run.py", sourceSha256 });
  assert.equal(f.check().ok, false);
  f.policy.reviews["tools/other.py"] = { disposition: "operational", reason: "Operational utility, not a test" };
  assert.equal(f.check().ok, false);
  delete f.policy.reviews["tools/other.py"];
  f.policy.reviews["tools/run.py"] = { disposition: "operational", reason: "Operational utility, not a test", sourceSha256 };
  assert.equal(f.check().ok, true);
});

test("an unknown test promoted to a current entry still needs its budget registration", () => {
  const f = fixture();
  f.inventory.unknown.push({ id: "tools/probe.py", path: "tools/probe.py", sourceSha256 });
  f.policy.reviews["tools/probe.py"] = { disposition: "current-entry", kind: "python", reason: "Independent verification entry", sourceSha256 };
  assert(f.check().errors.some((value) => value.includes("not registered")));
});

test("legacy exempt scripts remain live discoveries, not automatic retirement", () => {
  const f = fixture();
  f.policy.reviews[f.entry.id] = { disposition: "frozen-evidence", reason: "Incorrect attempt to retire a live exemption", sourceSha256 };
  delete f.policy.entries[f.entry.id];
  assert.equal(f.check({ manifest: { full: [], exemptions: [{ script: f.entry.path }] } }).ok, false);
});

test("second full/smoke/area ownership and invalid or unbounded time budgets are rejected", () => {
  const f = fixture();
  f.policy.full = [];
  f.policy.budgets.rule.targetMs = Infinity;
  assert.equal(f.check().ok, false);
  delete f.policy.full;
  f.policy.budgets.rule.targetMs = 300;
  assert.equal(f.check().ok, false);
});

test("measured timing needs source binding, complete finite duration and conditions", () => {
  const f = fixture();
  f.record.timingStatus = "measured";
  assert.equal(f.check().ok, false);
  f.record.measurement = { sourceSha256, automatedMs: 80, complete: true, reference: "synthetic-evidence-only", cacheState: "warm" };
  assert.equal(f.check().ok, true);
  assert.equal(f.check().summary.performanceComplete, false);
  assert.equal(f.check().summary.measurementVerification, "pending-trusted-runtime-publication");
  f.record.measurement.complete = false;
  assert.equal(f.check().ok, false);
});

test("over budget is a separate noncompletion result and cannot be relabeled measured", () => {
  const f = fixture();
  f.record.measurement = { sourceSha256, automatedMs: 150, complete: true, reference: "synthetic-evidence-only", cacheState: "cold" };
  f.record.timingStatus = "measured";
  assert.equal(f.check().ok, false);
  f.record.timingStatus = "over_budget";
  assert.equal(f.check().ok, true);
  assert.equal(f.check().summary.performanceComplete, false);
});

test("specialist and blocked entries require individual explanations", () => {
  const f = fixture();
  f.record.timeClass = "backup";
  f.record.timingStatus = "blocked";
  assert.equal(f.check().ok, false);
  f.record.specialistReason = "Requires restore and verified data equivalence";
  f.record.blockedReason = "No dedicated runtime has been accepted yet";
  assert.equal(f.check().ok, true);
  assert.equal(f.check().summary.performanceComplete, false);
});

test("source read failures cannot be classified away or promoted with an invented digest", () => {
  for (const disposition of ["operational", "support", "frozen-evidence", "non-test", "current-entry"]) {
    const f = fixture();
    const id = "tools/unreadable.py";
    f.inventory.unknown.push({ id, path: id, reason: "SOURCE_TOO_LARGE" });
    f.policy.reviews[id] = { disposition, reason: "Cannot read actual source bytes", sourceSha256, kind: "python" };
    if (disposition === "current-entry") f.policy.entries[id] = { ...f.record, path: id, kind: "python" };
    assert.equal(f.check().ok, false, disposition);
    assert(f.check().errors.some((message) => message.includes("cannot be reviewed away")), disposition);
  }
});

test("changed frozen sources and malformed source observations remain blocking", () => {
  const f = fixture();
  f.inventory.staleFrozenSources = [{ path: "tools/old/test.mjs" }];
  assert.equal(f.check().ok, false);
  f.inventory.staleFrozenSources = [];
  const id = "tools/binary.py";
  f.inventory.unknown.push({ id, path: id, code: "BINARY_SOURCE", sourceSha256 });
  f.policy.reviews[id] = { disposition: "support", reason: "Must not hide invalid source bytes", sourceSha256 };
  assert.equal(f.check().ok, false);
});
