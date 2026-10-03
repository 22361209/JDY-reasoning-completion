import { chromium } from "playwright";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { installApiSession, loginAsAdmin, regressionAdminIdentity } from "./helpers/regression-auth.mjs";
import { createSalesOutDraftViaDeliveryNotice } from "./helpers/sales-delivery-notice-flow.mjs";

const rootDir = path.resolve(import.meta.dirname, "..");
const screenshotDir = path.join(rootDir, "verification/playwright");
const resultPath = path.join(rootDir, "verification/a42-operation-log-operator-target-filter-regression.json");
const runId = randomBytes(8).toString("hex");
const runResultPath = path.join(rootDir, `verification/a42-${runId}-result.json`);
const frontendUrl = "http://127.0.0.1:5173/";
const apiBase = "http://127.0.0.1:8080";
await installApiSession(apiBase);
const batch = runId;
const billDate = "2026-06-24";
const logDate = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Shanghai" });
const actorUsername = regressionAdminIdentity().username;
const actorDisplayName = "本地管理员";
const operatorLabel = `${actorDisplayName}（${actorUsername}）`;
const lines = [
  { productCode: "CP-001", warehouseCode: "CK-001", qty: 2, unitPrice: 86 },
  { productCode: "CP-T413874", warehouseCode: "CK-003", qty: 2, unitPrice: 94 },
  { productCode: "PJ-014", warehouseCode: "CK-002", qty: 3, unitPrice: 12 }
];

await mkdir(screenshotDir, { recursive: true });

async function api(pathname, options = {}) {
  const response = await fetch(`${apiBase}${pathname}`, {
    method: options.method ?? "POST",
    headers: options.body ? { "Content-Type": "application/json" } : undefined,
    body: options.body ? JSON.stringify(options.body) : undefined
  });
  const text = await response.text();
  const data = text ? JSON.parse(text) : {};
  return { ok: response.ok, status: response.status, data };
}

async function requireApi(pathname, options = {}) {
  const result = await api(pathname, options);
  if (!result.ok) {
    throw new Error(`${options.method ?? "POST"} ${pathname} failed ${result.status}: ${JSON.stringify(result.data)}`);
  }
  return result.data;
}

function generatedBillNo(row, label) {
  const billNo = String(row?.billNo ?? "");
  if (!billNo) {
    throw new Error(`${label} did not return billNo: ${JSON.stringify(row)}`);
  }
  return billNo;
}

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

async function ensureOperationLogFilters(page) {
  const moduleFilter = page.getByTestId("operation-log-module");
  if (await moduleFilter.isVisible({ timeout: 500 }).catch(() => false)) {
    return;
  }
  await page.getByTestId("list-toggle-filter").click();
  if (await moduleFilter.isVisible({ timeout: 500 }).catch(() => false)) {
    return;
  }
  await page.getByTestId("list-toggle-filter").click();
  await moduleFilter.waitFor({ state: "visible" });
}

function isOperationLogRequest(request) {
  return request.method() === "GET" && new URL(request.url()).pathname === "/api/lists/operation-log-list";
}

async function finishListRequest(page, request, label) {
  const response = await request.response();
  assert(response && response.status() === 200, `${label} must receive its own successful list response`);
  assert(await response.finished() === null, `${label} response must finish`);
  const payload = await response.json();
  assert(Array.isArray(payload.rows), `${label} must return real list rows`);
  await page.getByTestId("list-total-loading").waitFor({ state: "hidden" });
  return { request, response, payload };
}

// Match only the actual endpoint/method. Parameters are asserted afterwards,
// never used to skip an incorrect request until a convenient one appears.
async function queryAfterAction(page, action, label) {
  const [request] = await Promise.all([page.waitForRequest(isOperationLogRequest), action()]);
  return finishListRequest(page, request, label);
}

async function openSettledOperationLog(page) {
  const requests = [];
  const remember = request => { if (isOperationLogRequest(request)) requests.push(request); };
  page.on("request", remember);
  try {
    const [presetsResponse] = await Promise.all([
      page.waitForResponse(response => response.request().method() === "GET"
        && new URL(response.url()).pathname === "/api/list-presets/operation-log-list"),
      page.getByTestId("query-operation-log-list").click()
    ]);
    await page.getByTestId("tab-operation-log-list").waitFor({ state: "visible" });
    assert(presetsResponse.status() === 200, "A42 presets must load from the real backend");
    assert(await presetsResponse.finished() === null, "A42 preset response must finish");
    const presets = await presetsResponse.json();
    assert(Array.isArray(presets), "A42 presets response must be an array");
    await ensureOperationLogFilters(page);
    const ids = presets.map(preset => preset.id).sort();
    await page.waitForFunction(expected => {
      const select = document.querySelector('[data-testid="operation-log-preset-select"]');
      return select && JSON.stringify([...select.options].map(option => option.value).filter(Boolean).sort()) === JSON.stringify(expected);
    }, ids);
    const effectiveDefault = presets.find(preset => preset.isDefault);
    if (effectiveDefault) {
      await page.waitForFunction(id => document.querySelector('[data-testid="operation-log-preset-select"]')?.value === id
        && document.querySelector('[data-testid="operation-log-preset-message"]')?.textContent?.includes("默认预设已应用"), effectiveDefault.id);
    }
    await page.getByTestId("list-total-loading").waitFor({ state: "hidden" });
    assert(requests.length > 0, "A42 initial list request must be observed");
    for (const request of [...requests]) await finishListRequest(page, request, "A42 initial/default query");
    return { presetResponseStatus: presetsResponse.status(), presetCount: presets.length,
      defaultPresetId: effectiveDefault?.id ?? null, initialRequestsCompleted: requests.length };
  } finally {
    page.off("request", remember);
  }
}

async function seedStock() {
  for (const productCode of ["CP-001", "PJ-014", "CP-T413874"]) {
    for (const warehouseCode of ["CK-001", "CK-002", "CK-003"]) {
      await requireApi("/api/inventory/adjustments", {
        body: {
          productCode,
          warehouseCode,
          qtyDelta: 1000,
          txnType: "A42_OPERATION_LOG_FILTER_IN",
          sourceBillType: `A42_OPERATION_LOG:${batch}`
        }
      });
    }
  }
}

async function createRedReverseSalesOut() {
  const orderNo = generatedBillNo(await requireApi("/api/sales-orders/draft", {
    body: {
      customerCode: "KH-001",
      billDate,
      department: "销售部",
      ownerName: actorDisplayName,
      lines
    }
  }), "A42销售订单");
  await requireApi(`/api/sales-orders/${encodeURIComponent(orderNo)}/audit`);
  const billNo = (await createSalesOutDraftViaDeliveryNotice((pathname, body) => requireApi(pathname, { body }), {
    sourceOrderNo: orderNo,
    customerCode: "KH-001",
    billDate,
    department: "销售部",
    ownerName: actorDisplayName,
    lines
  })).salesOutNo;
  await requireApi(`/api/sales-outs/${encodeURIComponent(billNo)}/audit`);
  const redBillNo = generatedBillNo(await requireApi(`/api/sales-outs/${encodeURIComponent(billNo)}/red-reverse`, {
    body: { billDate, ownerName: actorDisplayName }
  }), "A42销售出库红冲");
  await requireApi(`/api/sales-outs/${encodeURIComponent(redBillNo)}/audit`);
  return { orderNo, billNo, redBillNo };
}

const result = { runId, batch, ok: false, startedAt: new Date().toISOString(), cleanup: {}, uiQueryPhases: [] };
let browser;
let failure;
try {
await seedStock();
const sales = await createRedReverseSalesOut();
const query = new URLSearchParams({
  keyword: sales.redBillNo,
  scope: "current",
  actorType: "USER",
  columnFilters: JSON.stringify({ status: { operator: "等于", value: "成功" } }),
  module: "SALES",
  action: "RED_REVERSE",
  operator: actorUsername,
  targetType: "sales_out",
  dateFrom: logDate,
  dateTo: logDate,
  page: "1",
  pageSize: "200"
});
const logResult = await requireApi(`/api/lists/operation-log-list?${query.toString()}`, { method: "GET" });
const redLog = logResult.rows.find((row) => row.targetNo === sales.redBillNo && row.action === "RED_REVERSE");
assert(redLog, `operation log should contain RED_REVERSE for ${sales.redBillNo}`);
assert(redLog.module === "SALES", `operation log module expected SALES, got ${redLog?.module}`);
assert(redLog.status === "成功", `operation log status expected 成功, got ${redLog?.status}`);
assert(redLog.actorType === "USER", `operation log actorType expected USER, got ${redLog?.actorType}`);
assert(redLog.actorUsername === actorUsername, `operation log actorUsername expected ${actorUsername}, got ${redLog?.actorUsername}`);
assert(redLog.actorDisplayName === actorDisplayName, `operation log actorDisplayName expected ${actorDisplayName}, got ${redLog?.actorDisplayName}`);
assert(redLog.operator === operatorLabel, `operation log operator expected ${operatorLabel}, got ${redLog?.operator}`);
assert(redLog.accountSetId && redLog.accountSetCode && redLog.accountSetName, `operation log should preserve account-set identity: ${JSON.stringify(redLog)}`);
assert(redLog.targetType === "sales_out", `operation log targetType expected sales_out, got ${redLog?.targetType}`);

const mismatchOperatorQuery = new URLSearchParams(query);
mismatchOperatorQuery.set("operator", "不存在的操作人");
const mismatchOperatorResult = await requireApi(`/api/lists/operation-log-list?${mismatchOperatorQuery.toString()}`, { method: "GET" });
assert(!mismatchOperatorResult.rows.some((row) => row.targetNo === sales.redBillNo), "mismatched operator should exclude red reverse log");

const mismatchTargetQuery = new URLSearchParams(query);
mismatchTargetQuery.set("targetType", "purchase_in");
const mismatchTargetResult = await requireApi(`/api/lists/operation-log-list?${mismatchTargetQuery.toString()}`, { method: "GET" });
assert(!mismatchTargetResult.rows.some((row) => row.targetNo === sales.redBillNo), "mismatched targetType should exclude sales_out red reverse log");

browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
const screenshots = [];
  await page.goto(frontendUrl, { waitUntil: "networkidle" });
  await loginAsAdmin(page);
  await page.getByTestId("module-系统设置").hover();
  result.presetReadiness = await openSettledOperationLog(page);
  await page.getByTestId("list-keyword").fill(sales.redBillNo);
  await page.getByTestId("operation-log-module").selectOption("SALES");
  await page.getByTestId("operation-log-action").selectOption("RED_REVERSE");
  if (await page.getByTestId("operation-log-scope").inputValue() !== "current") {
    await queryAfterAction(page, () => page.getByTestId("operation-log-scope").selectOption("current"), "A42 scope change");
  }
  await page.getByTestId("operation-log-actor-type").selectOption("USER");
  await page.getByTestId("operation-log-operator").fill(actorUsername);
  await page.getByTestId("operation-log-target-type").selectOption("sales_out");
  await page.getByTestId("list-date-range").click();
  await page.getByTestId("list-date-from").fill(logDate);
  await page.getByTestId("list-date-to").fill(logDate);
  const dateQuery = await queryAfterAction(page, () => page.getByTestId("list-date-range-apply").click(), "A42 date apply");
  result.uiQueryPhases.push({ phase: "date", parameters: Object.fromEntries(new URL(dateQuery.request.url()).searchParams), status: dateQuery.response.status() });
  await page.getByTestId("column-filter-status").click();
  await page.getByTestId("column-filter-dialog").getByRole("button", { name: "等于", exact: true }).click();
  await page.getByTestId("column-filter-input").fill("成功");
  const columnQuery = await queryAfterAction(page, () => page.getByTestId("column-filter-ok").click(), "A42 column apply");
  result.uiQueryPhases.push({ phase: "column", parameters: Object.fromEntries(new URL(columnQuery.request.url()).searchParams), status: columnQuery.response.status() });
  const expectedParameters = { keyword: sales.redBillNo, scope: "current", actorType: "USER", module: "SALES",
    action: "RED_REVERSE", operator: actorUsername, targetType: "sales_out", dateFrom: logDate, dateTo: logDate };
  const controls = { keyword: "list-keyword", scope: "operation-log-scope", actorType: "operation-log-actor-type",
    module: "operation-log-module", action: "operation-log-action", operator: "operation-log-operator", targetType: "operation-log-target-type" };
  for (const [field, testId] of Object.entries(controls)) {
    assert(await page.getByTestId(testId).inputValue() === expectedParameters[field], `A42 ${field} control changed before query`);
  }
  const finalQuery = await queryAfterAction(page, () => page.getByTestId("list-query").click(), "A42 final query");
  const listRequest = finalQuery.request;
  const listRequestUrl = new URL(listRequest.url());
  for (const [field, expected] of Object.entries(expectedParameters)) {
    assert(listRequestUrl.searchParams.get(field) === expected, `A42 final request ${field} must equal the entered filter`);
  }
  const uiColumnFilters = JSON.parse(new URL(listRequest.url()).searchParams.get("columnFilters") || "{}");
  assert(uiColumnFilters.status?.operator === "等于" && uiColumnFilters.status?.value === "成功", `UI status filter should preserve exact equality: ${JSON.stringify(uiColumnFilters.status)}`);
  assert(listRequestUrl.searchParams.get("scope") === "current", `UI request should preserve current scope: ${listRequest.url()}`);
  assert(listRequestUrl.searchParams.get("actorType") === "USER", `UI request should preserve USER actor type: ${listRequest.url()}`);
  assert(finalQuery.payload.rows.some(row => row.id === redLog.id && row.targetNo === sales.redBillNo
    && row.action === "RED_REVERSE" && row.actorType === "USER" && row.actorUsername === actorUsername
    && row.targetType === "sales_out"), "A42 the exact final request response must contain the owned red-reverse log");
  result.uiQueryPhases.push({ phase: "final", parameters: Object.fromEntries(listRequestUrl.searchParams),
    status: finalQuery.response.status(), ownedLogMatched: true, rows: finalQuery.payload.rows.length });
  const table = page.getByTestId("vxe-list-table");
  await table.getByText(sales.redBillNo).waitFor({ state: "visible" });
  await table.getByText("sales_out").first().waitFor({ state: "visible" });
  await table.getByText(operatorLabel).first().waitFor({ state: "visible" });
  await table.getByText("RED_REVERSE").first().waitFor({ state: "visible" });
  await table.getByText("SALES").first().waitFor({ state: "visible" });
  const screenshot = `a42-operation-log-operator-target-filter-${batch}.png`;
  await page.screenshot({ path: path.join(screenshotDir, screenshot), fullPage: true });
  screenshots.push(`verification/playwright/${screenshot}`);
Object.assign(result, {
  batch,
  generatedAt: new Date().toISOString(),
  salesOutNo: sales.billNo,
  salesRedReverseBillNo: sales.redBillNo,
  apiChecks: {
    positiveTotal: logResult.total,
    positiveRows: logResult.rows.length,
    mismatchOperatorTotal: mismatchOperatorResult.total,
    mismatchOperatorRows: mismatchOperatorResult.rows.length,
    mismatchTargetTypeTotal: mismatchTargetResult.total,
    mismatchTargetTypeRows: mismatchTargetResult.rows.length,
    redLog
  },
  screenshots
});
} catch (error) {
  failure = error;
  result.error = String(error?.stack || error).slice(0, 10000);
} finally {
  try {
    if (browser) await browser.close();
    result.cleanup.browserClosed = true;
  } catch (error) {
    failure ||= error;
    result.cleanup.error = String(error?.message || error);
  }
  result.cleanup.businessFixturePolicy = "Existing stock adjustments and sales chain fixtures retain the prior script policy; no shared or historical row is deleted";
  result.ok = !failure;
  result.finishedAt = new Date().toISOString();
  await writeFile(runResultPath, JSON.stringify(result, null, 2) + "\n");
  await writeFile(resultPath, JSON.stringify(result, null, 2) + "\n");
  console.log(JSON.stringify({ ...result, resultPath: path.relative(rootDir, runResultPath) }, null, 2));
  if (failure) process.exitCode = 1;
}
