import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { deriveEffectiveFeatureScope, reconcileApprovedFeatureIds } from "../helpers/effective-feature-scope.mjs";

const config = name => JSON.parse(readFileSync(new URL(`../../config/${name}.json`, import.meta.url), "utf8"));
const approvedScope = config("approved-feature-scope");
const { additions, overrides } = config("implementation-overrides");
const derive = (items, changes = overrides) =>
  deriveEffectiveFeatureScope({ approvedScope, implementationOverrides: { overrides: changes, additions: items } }).features;
const planned = derive(additions);

test("explicit additions leave original identities, exclusions and effective decisions intact", () => {
  const baseline = derive([]);
  assert.deepEqual(planned.slice(0, baseline.length), baseline);
  assert.deepEqual(planned.filter(f => f.decision === "exclude").map(f => f.id),
    ["F019", "F025", "F026", "F027", "F030", "F032", "F036", "F037", "F050", "F051", "F053", "F054",
     "F080", "F081", "F082", "F083", "F084", "F085", "F088", "F089", "F090", "F091", "F092", "F100"]);
  for (const [id, name, related, date = "2026-12-12"] of [["F105", "发货通知单", "F023"], ["F106", "委外产品报废单", "F075"],
    ["F107", "管板算重与目标核价", "F010", "2026-12-25"]]) {
    const feature = planned.find(f => f.id === id);
    assert.equal(feature.feature, name);
    assert.equal(feature.module, planned.find(f => f.id === related).module);
    assert.equal(feature.approvedOn, date);
    assert.equal(feature.originalDecision, null);
    assert.equal(approvedScope.features.some(f => f.id === id), false);
  }
});

test("workbook drift and ordinary overrides still cannot add or rebind an identity", () => {
  const originals = approvedScope.features;
  assert.deepEqual(reconcileApprovedFeatureIds({ existingFeatures: originals, candidateFeatures: [...originals].reverse() }), originals);
  assert.throws(() => reconcileApprovedFeatureIds({ existingFeatures: originals, candidateFeatures: [...originals, additions[0]] }), /身份集合发生漂移/);
  assert.throws(() => derive([], { F105: {} }), /未知功能 ID/);
  assert.throws(() => derive([], { F001: { feature: "改名" } }), /受保护字段/);
});

test("collisions, malformed approval and forged original fields fail closed", () => {
  const first = additions[0];
  assert.throws(() => derive([first, first]), /重复/);
  assert.throws(() => derive([first, { ...first, id: "F999" }]), /重复/);
  for (const patch of [
    { id: "F001" }, { id: "105" }, { feature: "销售订单" }, { approval: "" },
    { approvedOn: "2026-02-30" }, { decision: "exclude" }, { originalApproval: "要" }
  ]) assert.throws(() => derive([{ ...first, ...patch }]), /实施增补/);
});
