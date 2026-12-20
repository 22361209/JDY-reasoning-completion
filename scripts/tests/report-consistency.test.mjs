import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";

const requireFrontend = createRequire(new URL("../../frontend/package.json", import.meta.url));
const ts = requireFrontend("typescript");
const vue = requireFrontend("vue");
const read = path => readFileSync(new URL("../../frontend/src/components/" + path, import.meta.url), "utf8");

// Run the actual composable with deterministic API responses and no browser/network.
function compile(file, api = {}) {
  const exports = {};
  const dependencies = {
    vue: { ...vue, onBeforeUnmount() {} },
    "../../stores/session": { useSessionStore: () => ({
      masterDataSessionKey: vue.ref("session"), permissionCodes: vue.ref([]),
      accountSetId: vue.ref("tenant"), hasPermission: () => true
    }) },
    "../../services/reportApi": api
  };
  const { outputText } = ts.transpileModule(read(file), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS }
  });
  Function("exports", "require", "document", outputText)(exports, key => dependencies[key],
    { createElement: () => ({ click() {} }) });
  return exports;
}

function setup() {
  const requests = [], exported = [];
  const { useReportQuery } = compile("report/useReportQuery.ts", {
    fetchReportRows: (_, query) => new Promise(resolve => requests.push({
      query, finish: (ok = true) => resolve({ ok, data: ok ? {
        query, page: query.page, pageSize: query.pageSize, rows: [], total: 123,
        totals: [{ amount: "99" }]
      } : null, message: "失败" })
    })),
    exportReportRows: async (_, query) => {
      exported.push(query);
      return { ok: true, blob: new Blob(["csv"]), fileName: "query.csv" };
    }
  });
  const state = useReportQuery({ serverColumnFilters: true, filters: [], columns: [{ sortField: "amount" }],
    defaultSortField: "amount", defaultSortOrder: "asc" });
  const complete = async action => {
    requests.at(-1).finish();
    await action;
  };
  return { state, requests, exported, complete };
}

test("报表查询区分草稿和生效条件，列筛、排序与页长复位", async () => {
  const { state, complete, requests, exported } = setup();
  state.keyword.value = "生效";
  await complete(state.query());
  state.keyword.value = "草稿";
  await complete(state.goToPage(3));
  const snapshot = JSON.stringify({ specification: { operator: "包含", value: "X" } });
  await complete(state.reportQueryColumns(snapshot));
  assert.equal(state.page.value, 1);
  await complete(state.goToPage(2));
  await complete(state.changeSort("amount"));
  assert.equal(state.page.value, 1);
  await complete(state.goToPage(2));
  await complete(state.changePageSize(20));
  await complete(state.refresh());
  assert.equal(state.page.value, 1);
  assert(requests.every(({ query }) => query.keyword === "生效"));
  await state.exportCsv();
  assert.equal(exported[0].keyword, "生效");
  assert.equal(exported[0].columnFilters, snapshot);
  assert.doesNotMatch(state.exportMessage.value, /123/);
  assert.equal(state.totals.value[0].amount, "99");
  await complete(state.resetForAccountSet());
  assert.equal(state.appliedQuery.value.columnFilters, undefined);
  assert.equal(state.appliedQuery.value.keyword, undefined);
});

test("旧响应不覆盖新查询，失败后禁止导出", async () => {
  const { state, complete, requests, exported } = setup();
  const stale = state.loadInitial();
  state.keyword.value = "新";
  await complete(state.query());
  requests[0].finish();
  await stale;
  assert.equal(state.appliedQuery.value.keyword, "新");
  const failure = state.refresh();
  requests.at(-1).finish(false);
  await failure;
  await state.exportCsv();
  assert.equal(state.hasLoaded.value, false);
  assert.equal(exported.length, 0);
});

test("受控表格不在当前页重复过滤，保留生产报表旧行为", () => {
  const table = read("table/TableCore.vue");
  assert.match(table, /props.serverFilters \|\| !managed .*rowMatchesFilters/);
  assert.match(table, /emit\("filtersChanged", snapshot\)/);
  assert.match(table, /!keys.includes\(key\).*delete columnFilters/);
  assert.match(read("report/ReportQueryPage.vue"), /:server-filters="definition.serverColumnFilters"/);
  assert.doesNotMatch(read("../modules/reports/materialScrapReport.ts"), /serverColumnFilters/);
});

test("列表导出与合计使用已成功的查询和服务端分组", () => {
  const page = read("DataListPage.vue");
  assert.match(page, /keyword: committedKeyword/);
  assert.match(page, /exportListRows\(listKey, appliedReport.value \?\?/);
  assert.match(page, /isStockReport.value && !appliedReport.value/);
  assert.match(page, /serial !== reloadSerial/);
  assert.match(page, /reportTotals.value = response.data.totals/);
  assert.match(page, /if \(isStockReport.value\) return reloadFromFirstPage/);
  const { reportTotalValue } = compile("list/useDataListSummary.ts");
  assert.equal(reportTotalValue({ unit: "件", pendingReviewQty: "3" }, "pendingReviewQty", "supplier"), "3");
  assert.equal(reportTotalValue({ currency: "USD" }, "supplier", "supplier"), "金额合计 USD");
});
