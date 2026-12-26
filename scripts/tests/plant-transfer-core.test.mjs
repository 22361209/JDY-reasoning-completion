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
const { encodeTransferQr, parseTransferQr, createScanGuard, receiptDifference, groupRelayRows, arrivalPercent } = model.namespace;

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
