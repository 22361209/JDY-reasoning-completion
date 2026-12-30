import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = path => readFileSync(new URL("../../" + path, import.meta.url), "utf8");
const definitions = read("frontend/src/components/list/useDataListDefinition.ts");
const backend = "backend/src/main/java/com/bld/erp/system/application/list/";
const registry = read(backend + "ListQueryContractRegistry.java");
const exportsSource = read(backend + "ListExportColumnProvider.java");
const keys = [
  "production-task-form-list", "task-track-report", "other-in-form-list", "other-out-form-list",
  "stock-transfer-form-list", "outsourcing-work-order-list", "outsourcing-issue-list",
  "outsourcing-receipt-list", "outsourcing-return-list", "outsourcing-scrap-list"
];

function definition(key) {
  const start = definitions.indexOf('  "' + key + '": {');
  assert.notEqual(start, -1, key);
  return definitions.slice(start, definitions.indexOf("\n  }", start));
}

test("each product list puts a single visible specification beside the name", () => {
  for (const key of keys) {
    const section = definition(key);
    assert.match(section, /field: "productName"[^\n]+\n\s*\{ field: "spec", title: "规格型号"[^\n]+visible: true/, key);
    assert.equal(section.match(/field: "spec"/g)?.length, 1, key);
  }
  for (const key of ["production-plan-list", "stock-count-form-list", "stock-count-gain-form-list", "stock-count-loss-form-list"]) {
    assert.doesNotMatch(definition(key), /field: "spec"/, key);
  }
});

test("task keywords and generic row search include the exported specification", () => {
  assert.match(registry, /case "production-task-list", "production-task-form-list", "task-track-report" ->\s*new ListQueryContract[^\n]+"productName", "spec"/);
  const generic = registry.slice(registry.indexOf("GENERIC_LIST_KEYS ="), registry.indexOf("public ListQueryContract contractFor"));
  for (const key of keys) {
    if (!key.startsWith("production-task") && key !== "task-track-report") assert.ok(generic.includes('"' + key + '"'), key);
    assert.ok(exportsSource.includes('"' + key + '"'), key);
  }
  assert.match(read(backend + "ListSqlQuery.java"), /keywordFields\(\).isEmpty\(\)[^}]+jsonb_each_text/);
  assert.match(exportsSource, /col\("spec",\s*"规格型号"\)/);
});

test("outsourcing source dialog reads the parent specification", () => {
  const form = read("frontend/src/modules/outsourcing/OutsourcingDocumentForm.vue");
  assert.match(form, /key: "spec", title: "规格型号"/);
  assert.match(form, /spec: textValue\(row.spec\)/);
  assert.match(form, /spec: source.spec/);
});

test("held entries retain their delivery status and deferred reports stay absent", () => {
  const policy = read("frontend/src/app/deliveryEntryPolicy.generated.ts");
  assert.match(policy.split('"bom-list": {')[1]?.split("}")[0], /"exposure": "published"/);
  for (const key of ["kit-analysis-list","material-return-form"]) {
    const section = policy.split('"'+key+'": {')[1]?.split("}")[0];
    assert.match(section, /"exposure": "published"/);
    assert.doesNotMatch(section,/有限试用/);
  }
  for (const key of ["delivery-notice-form"]) {
    const section = policy.split('"' + key + '": {')[1]?.split("}")[0];
    assert.match(section, /"exposure": "hold"/);
  }
  assert.doesNotMatch(read("frontend/src/modules/catalog.ts"), /委外报表|库龄|足缺料|outsourcing-report|inventory-aging/);
});

test("fitment search preserves product export contract", () => {
  const sql = read(backend + "ListSqlQuery.java");
  assert.match(sql, /"product-master-list".equals\(request.listKey\(\)\)/);
  const fitment = read("backend/src/main/java/com/bld/erp/masterdata/application/FitmentReads.java");
  assert.match(sql, /FitmentReads\.searchClause\(token, !request\.terms\(\)\.isEmpty\(\), args\)/);
  assert.match(fitment, /return VEHICLE \+ " OR " \+ OE/);
  assert.match(fitment, /explicit && .*literalOnly\(term\)[^]*return LITERAL/);
  const query = read("backend/src/main/java/com/bld/erp/masterdata/application/ProductFitmentQueryService.java");
  assert.match(query, /search.key_term IS NULL AND [^]*FitmentReads\.LITERAL/);
  assert.match(query, /search.key_term IS NOT NULL AND [^]*FitmentReads\.VEHICLE[^]*FitmentReads\.OE/);
  assert.match(sql, /FitmentReads.OE/);
  assert.doesNotMatch(exportsSource, /vehicleSummary|oeSummary/);
  assert.doesNotMatch(exportsSource, /oeNo/);
  assert.match(read(backend + "StubListSeedRowsProvider.java"), /AS "oeNo"/);
});

test("逐词 LIKE 使用显式反斜线转义，快照摘要包含条件数量", () => {
  for (const [name,count] of [["SalesOrder",22],["SourceSelector",1],["OperationLog",1],["MaterialScrap",1]]) {
    const source=read(backend+name+"ListQueryAdapter.java");
    assert.equal(source.split("LIKE ? ESCAPE '\\\\'").length-1,count,name);
  }
  const paging=read(backend+"SnapshotPagingListQueryAdapter.java");
  assert.match(paging,/update\(digest, Integer\.toString\(request\.terms\(\)\.size\(\)\)\);\s*request\.terms\(\)\.forEach/);
});
