import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import test from "node:test";
import { SourceTextModule } from "node:vm";

const base = new URL("../../frontend/src/modules/inventory/plant-transfer-core/", import.meta.url);
const read = name => readFileSync(new URL(name, base), "utf8");
const moduleFor = name => new SourceTextModule(stripTypeScriptTypes(read(name)), { identifier: name });
const model = moduleFor("plantTransferModel.ts");
await model.link(path => {
  assert.equal(path, "../../../app/tradeMath");
  return moduleFor(path + ".ts");
});
await model.evaluate();
const { encodeTransferQr, parseTransferQr, createScanGuard, receiptDifference, groupRelayRows, arrivalPercent,
  sameReceiptLine, selectReceipt } = model.namespace;

test("a ticket only selects a unique authorized pending line", () => {
  const row = { ticket: "a".repeat(43), lineId: "L1" };
  const code = encodeTransferQr(row.ticket);
  assert.equal(parseTransferQr(code, [row]), row);
  assert.equal(parseTransferQr(code, []), null);
  assert.equal(parseTransferQr(code, [row, { ...row, lineId: "L2" }]), null);
  for (const bad of [code.slice(0, -1) + "b", code + "?received=500", code.replace(":1:", ":2:"),
    "http://example.org/" + code, code + "\n", "", null, row.ticket]) {
    assert.equal(parseTransferQr(bad, [row]), null);
  }
  for (const bad of ["", "a".repeat(42), "a".repeat(44), "a".repeat(42) + "/"]) {
    assert.throws(() => encodeTransferQr(bad));
  }
});

test("interleaved scans are deduplicated per ticket for two seconds", () => {
  let now = 0;
  const accept = createScanGuard(() => now);
  assert.equal(accept("A"), true);
  now = 100;
  assert.equal(accept("B"), true);
  now = 1999;
  assert.equal(accept("A"), false);
  now = 2000;
  assert.equal(accept("A"), true);
  assert.equal(accept("B"), false);
});

test("500 edited to 485 survives a scan at 2 seconds and a tap, switching waits for confirmation", () => {
  let now = 0;
  const accept = createScanGuard(() => now);
  const first = { ticket: "a".repeat(43), lineId: "L1", version: "1", dispatchQty: "500" };
  const other = { ticket: "b".repeat(43), lineId: "L2", version: "1", dispatchQty: "200" };
  const scan = row => parseTransferQr(encodeTransferQr(row.ticket), [first, other]);
  assert.ok(accept(first.ticket));
  let draft = selectReceipt(undefined, "", scan(first));
  assert.equal(draft.actual, "500");
  draft.actual = "485";
  now = 2000;
  assert.ok(accept(first.ticket));
  for (const incoming of [scan(first), { ...first }]) {
    draft = selectReceipt(draft.row, draft.actual, incoming);
    assert.equal(draft.confirmTarget, undefined);
    assert.equal(draft.actual, "485");
    assert.equal(receiptDifference(draft.row.dispatchQty, draft.actual).difference, "-15");
  }
  const switching = selectReceipt(draft.row, draft.actual, scan(other));
  assert.deepEqual(switching.confirmTarget, other);
  assert.deepEqual(switching.row, first);
  assert.equal(switching.actual, "485");
  assert.equal(receiptDifference(switching.row.dispatchQty, switching.actual).difference, "-15");
  assert.equal(selectReceipt(undefined, "", switching.confirmTarget).actual, "200");
});

test("a changed ticket, line, version or quantity cannot silently overwrite a draft", () => {
  const row = { ticket: "a".repeat(43), lineId: "L1", version: "1", dispatchQty: "500" };
  for (const change of [{ ticket: "b".repeat(43) }, { lineId: "L2" }, { version: "2" }, { dispatchQty: "501" }]) {
    const next = { ...row, ...change };
    const choice = selectReceipt(row, "485", next);
    assert.equal(sameReceiptLine(row, next), false);
    assert.equal(choice.actual, "485");
    assert.deepEqual(choice.confirmTarget, next);
    assert.equal(selectReceipt(row, "", next).actual, "");
    assert.deepEqual(selectReceipt(row, "500", next), { row: next, actual: next.dispatchQty });
    next.version = "3";
    assert.equal(sameReceiptLine(choice.confirmTarget, next), false);
  }
});

test("signed shortage is exact at the database precision limit", () => {
  assert.deepEqual(receiptDifference("500.0000", "485.0"), { receivedQty: "485", difference: "-15", shortage: "15" });
  assert.deepEqual(receiptDifference("0.1000", "0.1"), { receivedQty: "0.1", difference: "0", shortage: "0" });
  assert.equal(receiptDifference("99999999999999.9999", "99999999999999.9998").difference, "-0.0001");
  for (const bad of ["500.0001", "0", "-1", "", "1e2", "0.00001", "100000000000000", "1.", " 1", null, 1]) {
    assert.ok(receiptDifference("500", bad).error);
  }
  assert.ok(receiptDifference("0", "1").error);
});

test("relay groups put shortages first and preserve BOM order within each group", () => {
  const rows = ["READY", "SHORT", "IN_TRANSIT", "SHORT"].map((light, index) => ({ light, index }));
  const indices = filter => Object.values(groupRelayRows(rows, filter)).flat().map(row => row.index);
  assert.deepEqual(indices("ALL"), [1, 3, 2, 0]);
  assert.deepEqual(indices("SHORT"), [1, 3]);
  assert.deepEqual(indices("IN_TRANSIT"), [2]);
  assert.deepEqual(indices("READY"), [0]);
  assert.deepEqual(rows.map(row => row.index), [0, 1, 2, 3]);
  assert.equal(arrivalPercent("485", "500"), 97);
  assert.equal(arrivalPercent("99999999999999.9998", "99999999999999.9999"), 99.9);
  assert.equal(arrivalPercent("1200", "1000"), 100);
  assert.equal(arrivalPercent("0", "0"), 0);
});

test("HTTP handheld path needs no randomUUID or faded disabled controls", () => {
  for (const name of ["plantTransferModel.ts", "MobileTransferReceiveView.vue", "PlantRelayKanbanView.vue"]) {
    assert.doesNotMatch(read(name), /crypto\s*(?:\?|)\.\s*randomUUID\s*\(/);
  }
  assert.doesNotMatch(read("MobileTransferReceiveView.vue"), /\bopacity\s*:/);
});
