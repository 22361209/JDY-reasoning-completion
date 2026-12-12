#!/usr/bin/env node
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { discoverTestInventory } from "./helpers/test-inventory.mjs";

export const policyPath = "config/test-execution-policy.json";
const root = path.resolve(import.meta.dirname, "..");
const categories = ["rule", "database", "browser", "contract", "static", "build", "suite", "migration", "backup", "ci"];
const dispositions = ["support", "operational", "frozen-evidence", "non-test"];
const object = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const nonempty = (value) => typeof value === "string" && value.trim().length >= 8;
const finitePositive = (value) => Number.isSafeInteger(value) && value > 0;

export function validateTestExecutionPolicy(policy, inventory, { manifest, sourceHashes = {} } = {}) {
  const errors = [];
  const check = (condition, message) => { if (!condition) errors.push(message); };
  check(object(policy) && policy.schemaVersion === 1, "policy schemaVersion must be 1");
  if (!object(policy)) return { ok: false, errors, summary: null };
  check(policy.scope === "all-current-and-future-tests", "policy must retain all current and future tests scope");
  check(policy.regressionOwnershipSource === "config/regression-manifest.json", "regression ownership must remain in the existing manifest");
  for (const key of ["full", "smoke", "areas", "layers"]) check(!(key in policy), `policy must not duplicate executable ${key} ownership`);
  check(object(policy.budgets), "budgets must be an object");
  for (const category of categories) {
    const budget = policy.budgets?.[category];
    check(object(budget), `missing budget: ${category}`);
    if (!object(budget)) continue;
    check(finitePositive(budget.targetMs) && finitePositive(budget.gracefulDeadlineMs) && finitePositive(budget.cleanupMs), `${category}: budgets must be positive finite integer milliseconds`);
    check(budget.targetMs <= budget.gracefulDeadlineMs, `${category}: target exceeds graceful deadline`);
    check(budget.status === "proposed" || budget.status === "accepted", `${category}: budget status must be explicit`);
    check(nonempty(budget.rationale), `${category}: budget needs a rationale`);
  }
  check(object(policy.entries), "entries must be an object keyed by discovered id");
  check(object(policy.reviews), "reviews must be an object keyed by exact discovered id");
  for (const entry of inventory.staleFrozenSources ?? []) check(false, `${entry.path}: frozen source changed; review this exact baseline member`);
  const records = policy.entries ?? {};
  const reviews = policy.reviews ?? {};
  const discovered = new Map(inventory.entries.map((entry) => [entry.id, entry]));
  const unresolved = new Map(inventory.unknown.map((entry) => [entry.id, entry]));
  const effective = new Map(discovered);
  for (const [id, entry] of unresolved) {
    check(/^[a-f0-9]{64}$/.test(entry.sourceSha256 ?? ""), `${id}: source could not be verified; discovery/read failures cannot be reviewed away`);
    check(!entry.code || ["UNCLASSIFIED_EXECUTABLE", "UNKNOWN_TEST_FORMAT"].includes(entry.code), `${id}: invalid or unreadable source remains blocking (${entry.code})`);
    const review = reviews[id];
    if (review?.disposition === "current-entry") {
      check(["java", "node", "python", "shell", "static", "build", "package", "ci", "other"].includes(review.kind), `${id}: reviewed current entry needs a supported inventory kind`);
      effective.set(id, { ...entry, kind: review.kind });
    }
    else check(object(review) && dispositions.includes(review.disposition) && nonempty(review.reason), `${id}: unknown candidate requires exact reviewed disposition`);
  }
  for (const [id, review] of Object.entries(reviews)) {
    check(discovered.has(id) || unresolved.has(id), `${id}: stale review is not in the current discovery`);
    check(object(review) && nonempty(review.reason), `${id}: review requires a reason`);
    const source = discovered.get(id) ?? unresolved.get(id);
    check(/^[a-f0-9]{64}$/.test(source?.sourceSha256 ?? "") && review?.sourceSha256 === source.sourceSha256, `${id}: reviewed exclusion/source changed or is unverified and requires renewed classification`);
    if (discovered.has(id) && dispositions.includes(review?.disposition)) effective.delete(id);
    else check(dispositions.includes(review?.disposition) || review?.disposition === "current-entry", `${id}: invalid reviewed disposition`);
  }
  const counts = { current: effective.size, registered: 0, unmeasured: 0, measured: 0, overBudget: 0, blocked: 0, excludedByReview: 0 };
  for (const [id, entry] of effective) {
    const record = records[id];
    check(object(record), `${id}: current entry is not registered`);
    if (!object(record)) continue;
    counts.registered++;
    check(record.path === entry.path && record.kind === entry.kind, `${id}: registered source or kind differs from discovery`);
    check(categories.includes(record.timeClass), `${id}: unknown time class`);
    check(nonempty(record.owner) && nonempty(record.applicability) && nonempty(record.classificationReason), `${id}: owner, applicability and classification reason are required`);
    check(/^[a-f0-9]{64}$/.test(record.sourceSha256 ?? ""), `${id}: source digest missing`);
    const observedHash = sourceHashes[entry.path] ?? entry.sourceSha256;
    check(/^[a-f0-9]{64}$/.test(observedHash ?? "") && record.sourceSha256 === observedHash, `${id}: source changed or is unverified; review classification and invalidate old timing evidence`);
    check(["unmeasured", "measured", "over_budget", "blocked"].includes(record.timingStatus), `${id}: timing status must be explicit`);
    if (record.timingStatus === "unmeasured") {
      counts.unmeasured++;
      check(record.measurement === null, `${id}: unmeasured entry cannot publish a measurement`);
    } else if (record.timingStatus === "blocked") {
      counts.blocked++;
      check(nonempty(record.blockedReason), `${id}: blocked entry needs a reason`);
    } else {
      counts[record.timingStatus === "over_budget" ? "overBudget" : "measured"]++;
      const evidence = record.measurement;
      check(object(evidence) && evidence.sourceSha256 === record.sourceSha256, `${id}: measured status needs current source-bound evidence`);
      check(object(evidence) && typeof evidence.automatedMs === "number" && Number.isFinite(evidence.automatedMs) && evidence.automatedMs >= 0 && evidence.complete === true, `${id}: measured status needs complete finite duration`);
      check(object(evidence) && nonempty(evidence.reference) && ["cold", "warm", "mixed"].includes(evidence.cacheState), `${id}: measured status needs evidence reference and cache conditions`);
      if (object(evidence) && object(policy.budgets?.[record.timeClass])) {
        check((evidence.automatedMs > policy.budgets[record.timeClass].targetMs) === (record.timingStatus === "over_budget"), `${id}: duration and budget status disagree`);
      }
    }
    if (["migration", "backup"].includes(record.timeClass)) check(nonempty(record.specialistReason), `${id}: specialist budget needs an individual reason`);
  }
  for (const id of Object.keys(records)) check(effective.has(id), `${id}: stale or excluded entry must not remain registered as current`);
  // Exemptions include live offline tests and an active layered runner. Never
  // infer retirement from absence in full or from the word exemption.
  const liveRegressionSources = [...(manifest?.full ?? []), ...(manifest?.exemptions ?? []).map((entry) => entry.script)];
  for (const script of liveRegressionSources) check(effective.has(script), `${script}: regression source must remain discoverable, including exempt entries`);
  counts.excludedByReview = Object.values(reviews).filter((review) => dispositions.includes(review?.disposition)).length;
  return {
    ok: errors.length === 0, errors,
    summary: {
      ...counts,
      discovery: inventory.stats,
      registrationComplete: errors.length === 0,
      // Registration is deliberately not a performance pass or goal closure.
      performanceComplete: false,
      measurementVerification: "pending-trusted-runtime-publication",
      enforcement: "registration-and-budget-metadata-only; owned-runtime enforcement pending",
    },
  };
}

function initialClass(entry) {
  if (entry.kind === "ci") return "ci";
  if (entry.kind === "build" || entry.kind === "package") return "build";
  if (entry.kind === "static") return "static";
  if (entry.kind === "java") return entry.sourceHints?.usesDatabase ? "database" : "rule";
  if (entry.sourceHints?.usesBrowser) return "browser";
  if (/(?:^|[-/])(?:check|scan|validate)(?:[-.])/.test(entry.path)) return "static";
  if (/-contract|\.test\.|test_|-test\./.test(entry.path)) return "contract";
  if (/run-.*regression|backend-test/.test(entry.path)) return "suite";
  if (/migration/.test(entry.path)) return "migration";
  if (/backup|restore/.test(entry.path)) return "backup";
  return /regression/.test(entry.path) ? "suite" : "contract";
}

function initialBudgets() {
  const rows = {
    rule: [60000, 180000, 30000, "Pure rule feedback target; build and publication remain in total time."],
    database: [180000, 600000, 120000, "Owned DB integration target including startup, build and accurate cleanup."],
    browser: [300000, 900000, 180000, "Focused browser flow target; authentication, setup and cleanup included."],
    contract: [60000, 300000, 60000, "Focused platform contract target; actual external resources must be reviewed."],
    static: [60000, 180000, 30000, "Read-only structural gate target, separate from business validation."],
    build: [300000, 900000, 60000, "Warm dependency build target; cold download time is separately observed."],
    suite: [600000, 1800000, 300000, "Aggregate entry provisional target; selected workload must accompany measurements."],
    migration: [900000, 3600000, 300000, "Real migration workload needs explicit fixture size and reversal verification."],
    backup: [1800000, 5400000, 300000, "Real backup/restore workload needs explicit data size and recovery checks."],
    ci: [2400000, 5400000, 300000, "Whole CI job target is provisional and not a measured runner guarantee."],
  };
  return Object.fromEntries(Object.entries(rows).map(([name, [targetMs, gracefulDeadlineMs, cleanupMs, rationale]]) => [name, { targetMs, gracefulDeadlineMs, cleanupMs, rationale, status: "proposed" }]));
}

export async function main(args = process.argv.slice(2)) {
  if (args.length > 1 || (args.length && !["check", "inventory", "initialize"].includes(args[0]))) throw new Error("Usage: node scripts/test-execution-policy.mjs check|inventory|initialize");
  const command = args[0] ?? "check";
  const policy = command === "initialize" ? null : JSON.parse(await readFile(path.join(root, policyPath), "utf8"));
  // Retained 2.3 MiB parser/frontend artifacts must be byte-verified too.
  const inventory = await discoverTestInventory({ root, maxSourceBytes: 4 * 1024 * 1024, frozenSources: policy?.frozenSources ?? [] });
  if (command === "inventory") {
    console.log(JSON.stringify({ stats: inventory.stats, entries: inventory.entries.map(({ id, path, kind, discoveryReason }) => ({ id, path, kind, discoveryReason })), unknown: inventory.unknown }, null, 2));
    return;
  }
  const sourceHashes = Object.fromEntries([...inventory.entries, ...inventory.unknown].filter((entry) => entry.sourceSha256).map((entry) => [entry.path, entry.sourceSha256]));
  if (command === "initialize") {
    const entries = Object.fromEntries(inventory.entries.map((entry) => {
      const timeClass = initialClass(entry);
      return [entry.id, {
        path: entry.path, kind: entry.kind, timeClass, owner: "project-test-maintainers",
        applicability: entry.discoveryReason,
        classificationReason: "Initial source classification; proposed budget, workload and runtime remain to be measured.",
        sourceSha256: entry.sourceSha256, timingStatus: "unmeasured", measurement: null,
        ...(["migration", "backup"].includes(timeClass) ? { specialistReason: `Source ${entry.path} contains a specialist execution entry; actual workload remains unmeasured.` } : {}),
      }];
    }));
    const policy = { schemaVersion: 1, scope: "all-current-and-future-tests", authorization: "user_authorized_20261025_all_tests_time_governance", regressionOwnershipSource: "config/regression-manifest.json", budgets: initialBudgets(), entries, reviews: {} };
    await writeFile(path.join(root, policyPath), JSON.stringify(policy, null, 2) + "\n", { flag: "wx" });
    console.log(JSON.stringify({ initialized: policyPath, entries: inventory.entries.length, unresolved: inventory.unknown.length, performanceComplete: false }));
    return;
  }
  const manifest = JSON.parse(await readFile(path.join(root, "config/regression-manifest.json"), "utf8"));
  const result = validateTestExecutionPolicy(policy, inventory, { manifest, sourceHashes });
  console.log(JSON.stringify(result, null, 2));
  if (!result.ok) process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch((error) => { console.error(error.code ?? error.message); process.exitCode = 1; });
