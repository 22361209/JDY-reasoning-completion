import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { activeAuditChoice, selectAuditChoice } from "../../frontend/src/components/list/auditQuickFilter.ts";

const page = readFileSync(new URL("../../frontend/src/components/DataListPage.vue", import.meta.url), "utf8");
const equal = value => ({ operator: "等于", value });
const sales = "sales-order-form-list";

function listHandlers(listKey) {
  const query = { keyword: "球头", status: listKey === "bom-list" ? "禁用" : "草稿", page: 4 };
  const filters = { productCode: equal("M1"), auditStatus: equal("未审核") };
  const calls = [];
  const scope = {
    props: { listKey }, query, columnFilters: filters, selectAuditChoice,
    reload() { calls.push(structuredClone({ query, filters })); },
    replaceColumnFilters(next) {
      for (const field of Object.keys(filters)) delete filters[field];
      Object.assign(filters, next);
    },
    showAuditSwitch: { value: true }, canReadCurrentList: { value: true }, documentBatchBusy: { value: false },
    isKitAnalysisList: { value: false }, isOperationLogList: { value: false }, isStockReport: { value: false },
    kitTask: {}, kitInput: {}, trackingMode: {}, reportSort: {}, selectedProductCategory: {},
    selectedProductName: {}, presetMessage: {}, committedKeyword: ""
  };
  const code = ["filterAudit", "submitQuery", "resetQuery", "defaultListStatus"].map(name => {
    const start = page.indexOf("function " + name + "(");
    assert.notEqual(start, -1);
    return page.slice(start, page.indexOf("\n}", start) + 2);
  }).join("\n");
  const handlers = Function(...Object.keys(scope), stripTypeScriptTypes(code) + "\nreturn {filterAudit, resetQuery}")(...Object.values(scope));
  return { ...handlers, scope, query, filters, calls, active: () => activeAuditChoice(listKey, query.status, filters) };
}

for (const list of [sales, "bom-list"]) {
  test(list + " 审核快筛互斥，保留其它条件，恢复与重置按各自字段处理", () => {
    const { filterAudit, resetQuery, active, calls, query, filters } = listHandlers(list);
    const bom = list === "bom-list";
    if (!bom) Object.assign(filters, { status: equal("草稿"), statusCode: equal("DRAFT") });
    const field = bom ? "auditStatus" : "status";
    for (const choice of ["全部", "待审核", "已审核", "待审核", "全部", "已审核"]) {
      filterAudit(choice);
      assert.equal(active(), choice);
      const saved = JSON.parse(JSON.stringify(calls.at(-1)));
      assert.equal(activeAuditChoice(list, saved.query.status, saved.filters), choice);
      assert.equal(saved.query.status, bom ? "禁用" : "");
      assert.equal(saved.query.page, 1);
      assert.equal(saved.query.keyword, "球头");
      const expected = { productCode: equal("M1") };
      if (choice !== "全部") expected[field] = equal(choice === "已审核" ? choice : bom ? "未审核" : "草稿");
      assert.deepEqual(saved.filters, expected);
    }
    resetQuery();
    assert.equal(calls.length, 7);
    assert.equal(active(), "全部");
    assert.equal(query.status, bom ? "启用" : "");
    assert.deepEqual(calls.at(-1).filters, {});
  });
}

test("生产任务保留领料条件，旧状态码和手工列筛选不会误选", () => {
  const key = "production-task-form-list";
  const state = listHandlers(key);
  state.filters.status = equal("部分领料");
  state.filterAudit("已审核");
  assert.deepEqual(state.filters.status, equal("部分领料"));
  assert.deepEqual(state.filters.auditStatus, equal("已审核"));
  state.filterAudit("全部");
  assert.equal(state.active(), "全部");
  assert.deepEqual(state.filters.status, equal("部分领料"));
  for (const value of ["AUDITED", "APPROVED", "已审核"]) {
    assert.equal(activeAuditChoice(sales, "", { status: equal(value) }), "已审核");
    assert.equal(activeAuditChoice("bom-list", "禁用", { auditStatus: equal(value) }), "已审核");
  }
  assert.equal(activeAuditChoice(sales, "", { status: { operator: "不等于", value: "已审核" } }), undefined);
});

test("批处理、上下文切换和无权状态阻止快筛写入，恢复后允许重新查询", () => {
  const { filterAudit, calls, scope, query, filters } = listHandlers(sales);
  const snapshot = structuredClone({ query, filters });
  for (const guard of [scope.documentBatchBusy, scope.canReadCurrentList, scope.showAuditSwitch]) {
    guard.value = !guard.value;
    filterAudit("已审核");
    guard.value = !guard.value;
  }
  scope.props.masterContextSwitching = true;
  filterAudit("已审核");
  assert.equal(calls.length, 0);
  assert.deepEqual({ query, filters }, snapshot);
  scope.props.masterContextSwitching = false;
  filterAudit("已审核");
  assert.equal(calls.length, 1);
  assert.match(page, /pending \? \{ pending: true \} : \{ rows:rows\.value/);
  assert.match(page, /if \(loading\.value\) void reload\(\);\s*else refreshInPlace\(\)/);
});
