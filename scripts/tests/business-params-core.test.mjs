import test from "node:test";
import assert from "node:assert/strict";
import {
  canEdit, canSave, copyParams, DEFAULT_TOLERANCE, isDirty, PERMANENT_RULES,
  previewLimit, receiptProgress, validationError
} from "../../frontend/src/modules/system/business-params/businessParamsModel.ts";

const rule = { enabled: true, ...DEFAULT_TOLERANCE };
const saved = { version: 7, purchase: rule, production: { ...rule }, directPurchaseIn: true };

test("fixed allowance, crossover, percentage and disabled switch", () => {
  for (const [original, extra, maximum] of [
    ["100", "10", "110"], ["200", "10", "210"], ["500", "25", "525"],
    ["201", "10.05", "211.05"], ["200.0019", "10", "210.0019"],
    ["200.002", "10.0001", "210.0021"]
  ]) assert.deepEqual(previewLimit(original, rule), { extra, maximum });
  assert.equal(previewLimit("100", { ...rule, enabled: false }, "100").maximum, "100");
  assert.equal(previewLimit("0", rule), null);
  assert.equal(previewLimit("-2", rule), null);
});

test("material overrides distinguish inheritance, strict zero and nonzero percentage", () => {
  for (const inherit of [undefined, null, "", " "]) assert.equal(previewLimit("500", rule, inherit).extra, "25");
  for (const zero of ["0", "0.0000"]) assert.equal(previewLimit("1", rule, zero).extra, "0");
  assert.equal(previewLimit("500", rule, "10").maximum, "550");
  assert.equal(previewLimit("1", rule, "2").maximum, "11");
  assert.equal(previewLimit("100", { ...rule, percent: "0" }).maximum, "110");
  assert.equal(previewLimit("100", { ...rule, percent: "100", pieces: "0" }).maximum, "200");
});

test("reject invalid settings, overrides and versions before save", () => {
  assert.equal(validationError(saved), "");
  for (const bad of ["", "-1", "1e1", "NaN", "Infinity", "100.0001", "0.00001"]) {
    const draft = copyParams(saved);
    draft.production.percent = bad;
    assert.ok(validationError(draft));
    assert.equal(canSave(true, false, draft, saved), false);
    if (bad) assert.equal(previewLimit("5", rule, bad), null);
  }
  for (const pieces of ["", "-1", "0.1", "123456789012345", "abc"]) {
    assert.ok(validationError({ ...saved, purchase: { ...rule, pieces } }));
  }
  for (const version of [-1, 0.5, Number.MAX_SAFE_INTEGER + 1]) assert.ok(validationError({ ...saved, version }));
});

test("sum remaining quantities after clipping each line and preserve the exact overage", () => {
  const progress = [receiptProgress("100", "110"), receiptProgress("100", "90")];
  assert.equal(progress.reduce((sum, row) => sum + Number(row.remaining), 0), 10);
  assert.deepEqual(progress[0], { remaining: "0", overLabel: "+10" });
  assert.deepEqual(receiptProgress("1", "1.00"), { remaining: "0", overLabel: "" });
  assert.equal(receiptProgress("99999999999999.9998", "99999999999999.9999").overLabel, "+0.0001");
  assert.equal(receiptProgress("5", "-2"), null);
});

test("read-only, in-flight and stale snapshots cannot be edited or submitted", () => {
  const draft = copyParams(saved);
  assert.equal(isDirty(draft, saved), false);
  assert.equal(canSave(true, false, draft, saved), false);
  draft.purchase.enabled = false;
  assert.equal(saved.purchase.enabled, true);
  assert.equal(isDirty(draft, saved), true);
  for (const args of [[false, false, draft, saved], [true, true, draft, saved],
    [true, false, draft, { ...saved, version: 8 }]]) {
    assert.equal(canEdit(...args), false);
    assert.equal(canSave(...args), false);
  }
  assert.equal(canSave(true, false, draft, saved), true);
  draft.purchase.enabled = true;
  draft.purchase.percent = "5.0000";
  assert.equal(isDirty(draft, saved), false);
  draft.directPurchaseIn = false;
  assert.equal(isDirty(draft, saved), true);
});

test("permanent rules are immutable and excluded from changes", () => {
  assert.deepEqual(PERMANENT_RULES, [
    "全链永久禁止负库存", "委外入库不超在制毛坯池", "各类退货/退料永久严格 ≤ 100%"
  ]);
  assert.throws(() => { PERMANENT_RULES[0] = ""; }, TypeError);
  assert.throws(() => PERMANENT_RULES.pop(), TypeError);
  assert.deepEqual(copyParams({ ...saved, rules: [], purchase: { ...rule, rules: [] } }), saved);
});
