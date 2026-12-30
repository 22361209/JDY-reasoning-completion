import { outputFixture, signIn } from "./output-fixture.mjs"
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";

const requireFrontend = createRequire(new URL("../../frontend/package.json", import.meta.url));
const ts = requireFrontend("typescript");
const vue = requireFrontend("vue");
const read = path => readFileSync(new URL("../../frontend/src/components/" + path, import.meta.url), "utf8");

// Run the actual composable with deterministic API responses and no browser/network.
function compile(file, api = {}, transport = () => { throw new Error("unexpected fetch"); }) {
  const exports = {};
  const output = outputFixture({fetch:transport})
  const dependencies = {
    "../../composables/useOutputTask.ts":output, "../../services/outputPipeline.ts":output, "./outputPipeline.ts":output,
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
  Function("exports", "require", "document", "fetch", outputText)(exports, key => dependencies[key],
    { createElement: () => ({ click() {} }) }, transport);
  return exports;
}

function setup(overrides = {}) {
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
    defaultSortField: "amount", defaultSortOrder: "asc", ...overrides });
  const complete = async action => {
    requests.at(-1).finish();
    await action;
  };
  return { state, requests, exported, complete };
}

test("报表条件逐项保留到翻页和导出",async()=>{
  const { state, complete, requests, exported } = setup();
  const phrases = ["TOYOTA CAMRY","球头,左"];
  state.terms.value = [...phrases];
  await complete(state.query());
  state.terms.value = [];
  await complete(state.goToPage(2));
  assert.deepEqual(requests.at(-1).query.terms, phrases);
  await state.exportCsv();
  assert.deepEqual(exported.at(-1).terms, phrases);
});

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

test("切换销售汇总维度只在提交时清除不适用列，并同步导出", async () => {
  const { state, complete, exported } = setup({
    reportKey: "sales-summary",
    filters: [{ parameter: "dimension", defaultValue: "CUSTOMER" }],
    columns: [{ key: "customerName", title: "客户" }, { key: "qty", title: "数量" }]
  });
  const equals = value => ({ operator: "等于", value });
  const shared = { currency: equals("CNY"), amount: equals("2.00") };
  await complete(state.loadInitial());
  await complete(state.reportQueryColumns(JSON.stringify({ ...shared, customerName: equals("张三") })));
  state.filters.dimension = "PRODUCT_UNIT";
  await complete(state.goToPage(3));
  assert.equal(state.appliedQuery.value.dimension, "CUSTOMER");
  await complete(state.query());
  assert.equal(state.page.value, 1);
  assert.match(state.dimensionNotice.value, /客户/);
  assert.deepEqual(JSON.parse(state.appliedQuery.value.columnFilters), shared);
  await complete(state.reportQueryColumns(JSON.stringify({
    ...shared, dimension: equals("商品 + 单位"), productCode: equals("P"), productName: equals("产品"),
    specification: equals("S"), unit: equals("件"), qty: equals("2")
  })));
  state.filters.dimension = "CUSTOMER";
  await complete(state.query());
  assert.match(state.dimensionNotice.value, /数量/);
  await state.exportCsv();
  assert.equal(exported[0].dimension, "CUSTOMER");
  assert.deepEqual(JSON.parse(exported[0].columnFilters), shared);
  await complete(state.reset());
  assert.equal(state.dimensionNotice.value, "");
});

test("两种导出接口遇到 413 都返回中文行数提示且无下载", async () => {
  const tooLarge = async () => new Response("", { status: 413 });
  const report = compile("../services/reportApi.ts", {}, tooLarge);
  const list = compile("../services/listApi.ts", {}, tooLarge);
  const query = { keyword: "商品", page: 2, pageSize: 200 };
  for (const result of [await report.exportReportRows("sales-detail", query),
    await list.exportListRows("purchase-summary-report", query)]) {
    assert.equal(result.ok, false);
    assert.equal(result.status, 413);
    assert.match(result.message, /20,?000.*缩小筛选范围/);
    assert.equal(result.blob, null);
  }
});

test("采购合计按单位或币种展示服务端精确值，首列为数值时也保留该值", () => {
  const { reportTotalValue } = compile("list/useDataListSummary.ts");
  const row = { unit: "箱", orderQty: "1234567890123456.125", pendingReviewQty: "0" };
  assert.equal(reportTotalValue(row, "orderQty", "orderQty"), "数量合计 箱 · 1234567890123456.125");
  assert.equal(reportTotalValue(row, "pendingReviewQty", "orderQty"), "0");
  assert.equal(reportTotalValue(row, "orderAmount", "orderQty"), "");
  assert.equal(reportTotalValue({ currency: "CNY", orderAmount: "2.00" }, "orderAmount", "supplier"), "2.00");
});
