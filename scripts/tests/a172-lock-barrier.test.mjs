import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

// Read only the exact pure contract block; never import the manifest entry or
// execute its API/SQL setup. Runtime and tests therefore use the same source.
const manifestSource = await readFile(new URL("../a172-purchase-planning-concurrency-regression.mjs", import.meta.url), "utf8");
const beginMarker = "// A172_LOCK_BARRIER_PURE_BEGIN";
const endMarker = "// A172_LOCK_BARRIER_PURE_END";
assert.equal(manifestSource.split(beginMarker).length, 2);
assert.equal(manifestSource.split(endMarker).length, 2);
const begin = manifestSource.indexOf(beginMarker) + beginMarker.length;
const end = manifestSource.indexOf(endMarker);
assert(end > begin);
const pureSource = manifestSource.slice(begin, end);
assert(!/\b(?:import|require|fetch|spawn|execFileSync|process)\b/.test(pureSource));
const { assertIdentity, createWorkLedger, parseReceipt, requireChainReceipt, verifySourceQueries } =
  vm.runInNewContext(`${pureSource}\n; ({ assertIdentity, createWorkLedger, parseReceipt, requireChainReceipt, verifySourceQueries });`,
    { barrierAssert: assert, setTimeout }, { filename: "a172-pure-lock-contract", timeout: 1_000 });

const plan = { applicationName: "a172_lock_1234567890", database: "jdy_erp", user: "jdy",
  marker: "a172_0123456789abcdef_winner", fixtureHash: "a".repeat(64) };
const backend = (pid, transactionId, applicationName = "PostgreSQL JDBC Driver") => ({
  pid, transactionId, applicationName, database: "jdy_erp", user: "jdy",
  backendStart: `2026-10-05 12:00:0${pid % 10}+00`, transactionStart: "2026-10-05 12:01:00+00",
  queryStart: "2026-10-05 12:01:01+00", state: "active", waitEvent: "transactionid", waitType: "Lock", queryHash: "b".repeat(32)
});
const holder = backend(101, "4001", plan.applicationName);
const audit = { ...backend(102, "4002"), blockingPid: 101, blockingTransactionId: "4001" };
const reverse = { ...backend(103, "4003"), blockingPid: 102, blockingTransactionId: "4002" };
const receipt = () => ({ version: 1, marker: plan.marker, fixtureHash: plan.fixtureHash,
  outcome: "PASS", reason: "CHAIN_CONFIRMED", sqlState: null, finishedAt: "2026-10-05 12:01:03+00",
  snapshot: { holders: [holder], audits: [audit], reverses: [reverse] }, pinnedAudit: audit });
const frame = (value) => `NOTICE:  A172_BARRIER_RECEIPT:${JSON.stringify(value)}\n`;

await test("one exact chain is accepted, but an unrelated transaction cannot stand in for either waiter", () => {
  const good = parseReceipt(frame(receipt()), plan);
  assert.equal(requireChainReceipt(good, plan, holder, audit), good);
  for (const [side, key, value] of [["audits", "blockingPid", 999], ["audits", "blockingTransactionId", "9"],
    ["reverses", "blockingPid", 999], ["reverses", "blockingTransactionId", "9"]]) {
    const bad = structuredClone(receipt()); bad.snapshot[side][0][key] = value;
    assert.throws(() => requireChainReceipt(bad, plan, holder, audit));
  }
});

await test("a reverse waiting on its first row lock may have no assigned transaction ID", () => {
  const unassigned = structuredClone(receipt());
  unassigned.snapshot.reverses[0].transactionId = null;
  const good = parseReceipt(frame(unassigned), plan);
  assert.equal(requireChainReceipt(good, plan, holder, audit), good);
});

await test("null reverse XID still requires complete identity and the exact audit blocker", () => {
  for (const changed of [
    { pid: null }, { pid: "103" }, { pid: holder.pid }, { pid: audit.pid },
    { backendStart: null }, { transactionStart: undefined }, { queryStart: "" },
    { transactionId: undefined }, { transactionId: "" }, { transactionId: "invalid" },
    { blockingPid: 999 }, { blockingTransactionId: null }, { blockingTransactionId: "9" },
    { database: undefined }, { user: undefined }, { state: "idle" }, { waitType: "Client" }
  ]) {
    const bad = structuredClone(receipt());
    Object.assign(bad.snapshot.reverses[0], { transactionId: null }, changed);
    assert.throws(() => requireChainReceipt(bad, plan, holder, audit), JSON.stringify(changed));
  }
});

await test("PID reuse, pool transaction reuse and cross-database identities fail closed", () => {
  for (const [key, value] of [["backendStart", "new-backend"], ["transactionId", "9000"], ["transactionStart", "new-tx"], ["database", "another_db"]]) {
    assert.throws(() => assertIdentity({ ...audit, [key]: value }, audit));
  }
  const bad = structuredClone(receipt()); bad.snapshot.reverses[0].database = "another_db";
  assert.throws(() => requireChainReceipt(bad, plan, holder, audit));
});

await test("missing, duplicate, malformed and foreign receipts are rejected", () => {
  assert.throws(() => parseReceipt("", plan));
  assert.throws(() => parseReceipt(frame(receipt()) + frame(receipt()), plan));
  assert.throws(() => parseReceipt("NOTICE: A172_BARRIER_RECEIPT:{broken}\n", plan));
  for (const changed of [{ marker: "other" }, { fixtureHash: "f".repeat(64) }, { rawAuthorization: "must-not-enter-evidence" }]) {
    assert.throws(() => parseReceipt(frame({ ...receipt(), ...changed }), plan));
  }
});

await test("failure receipt is preserved and cannot masquerade as a forced business pass", () => {
  const failed = parseReceipt(frame({ ...receipt(), outcome: "FAIL", reason: "BARRIER_DEADLINE" }), plan);
  assert.equal(failed.reason, "BARRIER_DEADLINE");
  assert.throws(() => requireChainReceipt(failed, plan, holder, audit));
  assert.throws(() => parseReceipt(frame({ ...receipt(), outcome: "PASS", reason: "BARRIER_DEADLINE" }), plan));
});

await test("extra waiter or inactive reverse is not a concurrency proof", () => {
  const extra = structuredClone(receipt()); extra.snapshot.audits.push({ ...audit, pid: 900 });
  assert.throws(() => requireChainReceipt(extra, plan, holder, audit));
  const stale = structuredClone(receipt()); stale.snapshot.reverses[0].state = "idle";
  assert.throws(() => requireChainReceipt(stale, plan, holder, audit));
});

await test("cleanup awaits a later writer even when the first operation already rejected", async () => {
  const ledger = createWorkLedger();
  const primary = new Error("original failure");
  let lateWriterFinished = false;
  const failed = ledger.track("audit", Promise.reject(primary));
  ledger.track("holder", new Promise((resolve) => setTimeout(() => {
    lateWriterFinished = true; resolve({ code: 0 });
  }, 25)));
  const summary = await ledger.settle();
  assert.equal(lateWriterFinished, true);
  assert.deepEqual(Array.from(summary, ({ state }) => state), ["rejected", "fulfilled"]);
  assert.equal(summary[1].exitCode, 0);
  await assert.rejects(failed, (error) => error === primary);
});

await test("the two JDBC shapes are tied to the actual source, not an arbitrary LIKE match", async () => {
  const [order, requisition] = await Promise.all([
    readFile(new URL("../../backend/src/main/java/com/jdy/erp/purchase/application/PurchaseOrderAppService.java", import.meta.url), "utf8"),
    readFile(new URL("../../backend/src/main/java/com/jdy/erp/purchase/application/PurchaseRequisitionAppService.java", import.meta.url), "utf8")
  ]);
  verifySourceQueries(order, requisition);
  assert.throws(() => verifySourceQueries(order.replaceAll("FROM purchase_requisition_line", "FROM other_requisition_line"), requisition));
  assert.throws(() => verifySourceQueries(order, requisition.replaceAll("WHERE bill_no = ?", "WHERE id = ?")));
});
