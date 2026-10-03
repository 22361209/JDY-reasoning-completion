#!/usr/bin/env node

import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";

import { loginAsAdmin } from "./helpers/regression-auth.mjs";

const rootDir = path.resolve(import.meta.dirname, "..");
const verificationDir = path.join(rootDir, "verification");
const screenshotDir = path.join(verificationDir, "playwright");
const resultPath = path.join(verificationDir, "a188-production-line-remark-regression.json");
const frontendUrl = process.env.JDY_WEB_BASE || "http://127.0.0.1:5173/";
const runId = randomUUID();
const runShort = runId.replaceAll("-", "").slice(0, 12).toUpperCase();

const ids = Object.freeze({
  bomCode: "BOM-A188-900001",
  planNo: "SCJH900001",
  taskNo: "SCRW900001",
  issueBills: ["SOUT900001", "SOUT900002"],
  productInBills: ["SCRK900001", "SCRK900002"],
  finishedProductId: "PRODUCT-A188-FINISHED",
  finishedProductCode: "CP-A188",
  materialProductId: "PRODUCT-A188-MATERIAL",
  materialProductCode: "WL-A188"
});

const remarks = Object.freeze({
  bomBaseline: "A188 BOM baseline",
  planBaseline: "A188 plan baseline",
  bomSnapshot: `A188 BOM snapshot ${runShort}`,
  planSnapshot: `A188 plan snapshot ${runShort}`,
  bomLater: `A188 BOM changed later ${runShort}`,
  planLater: `A188 plan changed later ${runShort}`,
  issueOverride: `A188 issue target override ${runShort}`,
  zeroReason: "零值原因：补录（单价为 0）"
});
const warehouses = Object.freeze({
  taskDefault: "CK-001",
  secondFinished: "CK-002"
});

const expectedFirstIssueRemark = `${remarks.issueOverride}；${remarks.zeroReason}`;
const expectedSecondIssueRemark = `${remarks.bomSnapshot}；${remarks.zeroReason}`;

await mkdir(verificationDir, { recursive: true });
await mkdir(screenshotDir, { recursive: true });

function assert(condition, message, details) {
  if (!condition) {
    const suffix = details === undefined ? "" : `: ${JSON.stringify(details)}`;
    throw new Error(`${message}${suffix}`);
  }
}

async function fulfillJson(route, payload, status = 200) {
  await route.fulfill({
    status,
    contentType: "application/json",
    body: JSON.stringify(payload)
  });
}

async function waitUntil(predicate, timeoutMs, label) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`${label} timed out after ${timeoutMs}ms`);
}

async function waitForInputValue(page, testId, expected) {
  await page.waitForFunction(
    ({ id, value }) => document.querySelector(`[data-testid="${id}"]`)?.value === value,
    { id: testId, value: expected }
  );
}

async function waitForTabDirtyState(page, formId, dirty) {
  await page.waitForFunction(
    ({ id, expected }) => document.querySelector(`[data-testid="tab-${id}"]`)?.classList.contains("dirty") === expected,
    { id: formId, expected: dirty }
  );
}

async function waitForFormMessage(page, expected) {
  await page.getByTestId("form-message").filter({ hasText: expected }).waitFor({ state: "visible", timeout: 10000 });
}

async function openList(page, formId, listKey) {
  const existingTab = page.getByTestId(`tab-${listKey}`);
  if (await existingTab.count()) {
    await existingTab.click();
    await page.waitForFunction(
      (id) => document.querySelector(`[data-testid="tab-${id}"]`)?.classList.contains("active") === true,
      listKey
    );
    return;
  }
  const queryEntryId = ({
    "bom-list": "bom-list",
    "production-plan-list": "production-plan-list"
  })[listKey] ?? formId;
  await page.getByTestId("module-生产管理").hover();
  await page.getByTestId(`query-${queryEntryId}`).click();
  await page.getByTestId(`tab-${listKey}`).waitFor({ state: "visible", timeout: 10000 });
  await page.waitForFunction(
    (id) => document.querySelector(`[data-testid="tab-${id}"]`)?.classList.contains("active") === true,
    listKey
  );
}

async function queryList(page, keyword) {
  await page.getByTestId("list-keyword").fill(keyword);
  await page.getByTestId("list-query").click();
}

async function openSourceFromList(page, { formId, listKey, rowTestId, valueTestId, value }) {
  await openList(page, formId, listKey);
  await queryList(page, value);
  await page.getByTestId(rowTestId).waitFor({ state: "visible", timeout: 10000 });
  await page.getByTestId(rowTestId).click();
  await waitForInputValue(page, valueTestId, value);
}

async function closeForm(page, formId) {
  await page.getByTestId(`close-${formId}`).click();
  await page.getByTestId(`tab-${formId}`).waitFor({ state: "hidden", timeout: 10000 });
}

async function createFromList(page, formId, listKey) {
  await openList(page, formId, listKey);
  await page.getByTestId("list-create").click();
  await page.getByTestId(`tab-${formId}`).waitFor({ state: "visible", timeout: 10000 });
}

async function confirmZeroValueSave(page) {
  await page.getByTestId("entry-zero-confirm-dialog").waitFor({ state: "visible", timeout: 10000 });
  await page.getByTestId("entry-zero-reason").selectOption("补录");
  await page.getByTestId("entry-zero-confirm").click();
  await page.getByTestId("entry-zero-confirm-dialog").waitFor({ state: "hidden", timeout: 10000 });
}

async function assertZeroValueConfirmationAbsent(page, details) {
  await page.waitForTimeout(100);
  const dialog = page.getByTestId("entry-zero-confirm-dialog");
  assert(!(await dialog.isVisible().catch(() => false)), "product-in save must not require zero-value confirmation", details);
}

function sourceListResponse(rows, view = "header") {
  return {
    page: 1,
    pageSize: 200,
    total: rows.length,
    view,
    rows
  };
}

const sourceState = {
  bomLineRemark: remarks.bomBaseline,
  planLineRemark: remarks.planBaseline
};

const frozenTask = {
  frozen: false,
  productLineRemark: "",
  materialLineRemark: ""
};

const targetState = {
  materialIssue: new Map(),
  productIn: new Map()
};
const controlledLockTypeByBill = new Map([
  ...ids.issueBills.map((billNo) => [billNo, "materialIssue"]),
  ...ids.productInBills.map((billNo) => [billNo, "productIn"])
]);

function freezeTaskSnapshot() {
  if (frozenTask.frozen) return;
  assert(sourceState.bomLineRemark === remarks.bomSnapshot, "task material snapshot must freeze the saved BOM line remark", sourceState);
  assert(sourceState.planLineRemark === remarks.planSnapshot, "task product snapshot must freeze the saved plan line remark", sourceState);
  frozenTask.frozen = true;
  frozenTask.productLineRemark = sourceState.planLineRemark;
  frozenTask.materialLineRemark = sourceState.bomLineRemark;
}

function bomDetail() {
  return {
    code: ids.bomCode,
    bomCategory: "总成",
    productCode: ids.finishedProductCode,
    productName: "A188 成品",
    spec: "A188-F",
    unit: "PCS",
    warehouseCode: "CK-001",
    qty: 1,
    remark: "A188 BOM",
    versionNo: 1,
    auditStatus: "DRAFT",
    enabled: true,
    isCurrent: false,
    lines: [{
      lineNo: 1,
      materialCode: ids.materialProductCode,
      materialName: "A188 子件",
      spec: "A188-M",
      unit: "PCS",
      productQty: 1,
      materialQty: 2,
      qty: 2,
      issueMethod: "按单领料",
      issueWarehouseCode: "CK-001",
      fixedLossQty: 0,
      lossRate: 0,
      childBomCode: "",
      childBomVersionNo: "",
      lineRemark: sourceState.bomLineRemark
    }]
  };
}

function planDetail() {
  return {
    billNo: ids.planNo,
    warehouseCode: "CK-001",
    sourceType: "SELF",
    departmentCode: "SCB-A188",
    status: "DRAFT",
    lines: [{
      id: "PLAN-LINE-A188-1",
      lineNo: 1,
      productId: ids.finishedProductId,
      productCode: ids.finishedProductCode,
      productName: "A188 成品",
      spec: "A188-F",
      bomCode: ids.bomCode,
      bomVersionNo: 1,
      unit: "PCS",
      warehouseCode: "CK-001",
      departmentCode: "SCB-A188",
      qty: 5,
      planDeliveryDate: "2026-08-31",
      inProgressQty: 5,
      assignedQty: 5,
      remainingQty: 0,
      expandMultilevelTasks: false,
      generatePurchaseRequisition: false,
      lineRemark: sourceState.planLineRemark
    }]
  };
}

function taskPreview() {
  freezeTaskSnapshot();
  return {
    document: {
      id: "TASK-A188-1",
      billNo: ids.taskNo,
      sourceOrderNo: ids.taskNo,
      planNo: ids.planNo,
      planLineNo: 1,
      billDate: "2026-08-17",
      department: "A188 生产部",
      status: "AUDITED",
      closeStatus: "OPEN",
      frozenStatus: "NORMAL",
      sourceKind: "PLAN_ROOT",
      sourceLevel: 0,
      parentTaskNo: "",
      rootTaskNo: ids.taskNo,
      bomPath: ids.bomCode
    },
    productInfo: {
      productCode: ids.finishedProductCode,
      productName: "A188 成品",
      spec: "A188-F",
      unit: "PCS",
      warehouseCode: "CK-001",
      taskQty: 5,
      remainingQty: 5,
      bomCode: ids.bomCode,
      bomVersionNo: 1,
      productLineRemark: frozenTask.productLineRemark
    },
    lines: [{
      lineNo: 1,
      sourceLineNo: 1,
      productId: ids.materialProductId,
      productCode: ids.materialProductCode,
      productName: "A188 子件",
      spec: "A188-M",
      unit: "PCS",
      warehouseCode: "CK-001",
      qty: 10,
      remainingQty: 10,
      stockOnHand: 50,
      stockReserved: 0,
      stockAvailable: 50,
      stockInTransit: 0,
      lineRemark: frozenTask.materialLineRemark
    }]
  };
}

function selectorTaskRow({ strictProductAlias = false } = {}) {
  freezeTaskSnapshot();
  const row = {
    billNo: ids.taskNo,
    planNo: ids.planNo,
    billDate: "2026-08-17",
    department: "A188 生产部",
    productId: ids.finishedProductId,
    productCode: ids.finishedProductCode,
    productName: "A188 成品",
    spec: "A188-F",
    unit: "PCS",
    warehouseCode: "CK-001",
    bomCode: ids.bomCode,
    bomVersionNo: 1,
    taskQty: 5,
    completedQty: 0,
    remainingProductQty: 5,
    issuedSets: 5,
    completableQty: 5,
    requiredQty: 10,
    issuedQty: 0,
    remainingQty: 10,
    productLineRemark: frozenTask.productLineRemark
  };
  if (strictProductAlias) {
    assert(!Object.hasOwn(row, "lineRemark"), "product-in task selector fixture must not expose target alias lineRemark", row);
  }
  return row;
}

function targetDetail(type, billNo) {
  const state = targetState[type].get(billNo);
  assert(state, `${type} detail requested before controlled save`, billNo);
  const isIssue = type === "materialIssue";
  return {
    action: "DETAIL",
    document: {
      billNo,
      version: 1,
      sourceOrderNo: ids.taskNo,
      customerCode: "",
      supplierCode: "",
      billDate: "2026-08-17",
      department: "A188 生产部",
      ownerName: "admin",
      remark: "",
      status: "DRAFT",
      closeStatus: "OPEN",
      frozenStatus: "NORMAL",
      currency: "CNY"
    },
    productInfo: {
      productCode: ids.finishedProductCode,
      productName: "A188 成品",
      spec: "A188-F",
      unit: "PCS",
      warehouseCode: "CK-001",
      taskQty: 5,
      remainingQty: 5,
      bomCode: ids.bomCode,
      bomVersionNo: 1,
      productLineRemark: frozenTask.productLineRemark
    },
    lines: state.lines.map((line, index) => ({
      lineNo: line.lineNo ?? index + 1,
      sourceOrderNo: ids.taskNo,
      sourceLineNo: 1,
      productId: isIssue ? ids.materialProductId : ids.finishedProductId,
      productCode: isIssue ? ids.materialProductCode : ids.finishedProductCode,
      productName: isIssue ? "A188 子件" : "A188 成品",
      spec: isIssue ? "A188-M" : "A188-F",
      unit: "PCS",
      warehouseCode: line.warehouseCode,
      qty: line.qty,
      unitPrice: line.unitPrice,
      taxRate: 0,
      amount: Number(line.qty) * Number(line.unitPrice),
      stockOnHand: 50,
      stockReserved: 0,
      stockAvailable: 50,
      stockInTransit: 0,
      lineRemark: line.lineRemark
    }))
  };
}

function targetListRows(type, keyword, view) {
  const isIssue = type === "materialIssue";
  const entries = [...targetState[type].entries()]
    .filter(([billNo]) => !keyword || billNo.includes(keyword))
    .map(([billNo, state]) => ({ billNo, state }));
  if (view === "detail") {
    return entries.flatMap(({ billNo, state }) => state.lines.map((line, index) => ({
      id: `${type}-${billNo}-${line.lineNo ?? index + 1}`,
      billNo,
      sourceOrderNo: ids.taskNo,
      billDate: "2026-08-17",
      status: "DRAFT",
      amount: Number(line.qty) * Number(line.unitPrice),
      warehouse: line.warehouseCode,
      lineNo: line.lineNo ?? index + 1,
      productCode: isIssue ? ids.materialProductCode : ids.finishedProductCode,
      productName: isIssue ? "A188 子件" : "A188 成品",
      spec: isIssue ? "A188-M" : "A188-F",
      unit: "PCS",
      qty: line.qty,
      unitPrice: line.unitPrice,
      lineRemark: line.lineRemark,
      sourceBillNo: ids.taskNo,
      sourceLineNo: 1
    })));
  }
  return entries
    .map(({ billNo, state }) => ({
      id: `${type}-${billNo}`,
      billNo,
      sourceOrderNo: ids.taskNo,
      billDate: "2026-08-17",
      status: "DRAFT",
      amount: state.lines.reduce((sum, line) => sum + Number(line.qty) * Number(line.unitPrice), 0),
      warehouse: state.lines[0]?.warehouseCode ?? warehouses.taskDefault
    }));
}

function outputBody(type, billNo, format) {
  const target = targetState[type].get(billNo);
  assert(target, `${type} ${format} requested before target exists`, billNo);
  const label = type === "materialIssue" ? "生产领料单" : "产品入库单";
  if (format === "csv") {
    return ["单据,单号,仓库,行备注", ...target.lines.map((line) => `${label},${billNo},${line.warehouseCode},${line.lineRemark}`), ""].join("\n");
  }
  return `%PDF-1.4\n% A188 ${label} ${billNo}\n${target.lines.map((line) => `% warehouse=${line.warehouseCode} lineRemark=${line.lineRemark}`).join("\n")}\n%%EOF\n`;
}

const evidence = {
  taskId: "A188",
  runId,
  generatedAt: new Date().toISOString(),
  ok: false,
  requests: {
    listGets: [],
    sourceDetails: [],
    sourceSaves: [],
    taskDetails: [],
    materialPreviews: [],
    selectorAliases: [],
    targetDrafts: [],
    targetDetails: [],
    outputs: [],
    documentLocks: [],
    unexpectedWrites: [],
    continuedReads: []
  },
  scenarios: [],
  checks: {},
  screenshots: [],
  error: ""
};

let browser;
let primaryError;
let closeError;
let runCompleted = false;

try {
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1803, height: 960 }, acceptDownloads: true });
  await context.addInitScript(() => {
    window.__a188OpenedUrls = [];
    window.open = (url) => {
      window.__a188OpenedUrls.push(String(url ?? ""));
      return null;
    };
  });
  const page = await context.newPage();
  await page.goto(frontendUrl, { waitUntil: "networkidle" });
  await loginAsAdmin(page);

  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();

    const listExportMatch = url.pathname.match(/^\/api\/lists\/(material-issue-form-list|product-in-form-list)\/export\.csv$/);
    if (method === "GET" && listExportMatch) {
      const listKey = listExportMatch[1];
      const type = listKey === "material-issue-form-list" ? "materialIssue" : "productIn";
      const keyword = url.searchParams.get("keyword") ?? "";
      const view = url.searchParams.get("view") ?? "header";
      const rows = targetListRows(type, keyword, view);
      const body = ["单据编号,行备注", ...rows.map((row) => `${row.billNo},${row.lineRemark ?? ""}`), ""].join("\n");
      evidence.requests.outputs.push({ kind: "list-csv", type, billNo: keyword, view, body });
      await route.fulfill({
        status: 200,
        contentType: "text/csv; charset=utf-8",
        headers: { "content-disposition": `attachment; filename="a188-${listKey}.csv"` },
        body
      });
      return;
    }

    const documentOutputMatch = url.pathname.match(/^\/api\/documents\/(material-issue|product-in)\/([^/]+)\/(export\.csv|print\.pdf)$/);
    if (method === "GET" && documentOutputMatch) {
      const type = documentOutputMatch[1] === "material-issue" ? "materialIssue" : "productIn";
      const billNo = decodeURIComponent(documentOutputMatch[2]);
      const format = documentOutputMatch[3] === "export.csv" ? "csv" : "pdf";
      const body = outputBody(type, billNo, format);
      evidence.requests.outputs.push({
        kind: `form-${format}`,
        type,
        billNo,
        targetRemarks: targetState[type].get(billNo)?.lines.map((line) => line.lineRemark) ?? [],
        body
      });
      await route.fulfill({
        status: 200,
        contentType: format === "csv" ? "text/csv; charset=utf-8" : "application/pdf",
        body
      });
      return;
    }

    const exactListMatch = url.pathname.match(/^\/api\/lists\/([^/]+)$/);
    if (method === "GET" && exactListMatch) {
      const listKey = decodeURIComponent(exactListMatch[1]);
      const keyword = url.searchParams.get("keyword") ?? "";
      const view = url.searchParams.get("view") ?? "header";
      evidence.requests.listGets.push({ listKey, keyword, view });

      if (listKey === "bom-list") {
        const rows = !keyword || ids.bomCode.includes(keyword) || ids.finishedProductCode.includes(keyword)
          ? [{ code: ids.bomCode, productCode: ids.finishedProductCode, productName: "A188 成品", versionNo: 1, status: "启用", auditStatus: "草稿", isCurrent: "否", remark: "A188 BOM" }]
          : [];
        await fulfillJson(route, sourceListResponse(rows, view));
        return;
      }
      if (listKey === "production-plan-list") {
        const rows = !keyword || ids.planNo.includes(keyword)
          ? [{ billNo: ids.planNo, sourceType: "SELF", productCode: ids.finishedProductCode, productName: "A188 成品", qty: 5, status: "DRAFT" }]
          : [];
        await fulfillJson(route, sourceListResponse(rows, view));
        return;
      }
      if (listKey === "production-task-form-list") {
        const rows = !keyword || ids.taskNo.includes(keyword)
          ? [{ billNo: ids.taskNo, planNo: ids.planNo, sourceKindLabel: "计划根任务", sourceLevel: 0, bomCode: ids.bomCode, productCode: ids.finishedProductCode, productName: "A188 成品", unit: "PCS", warehouse: "CK-001", qty: 5, issuedQty: 5, completedQty: 0, status: "AUDITED" }]
          : [];
        await fulfillJson(route, sourceListResponse(rows, view));
        return;
      }
      if (listKey === "material-issue-form-list" || listKey === "product-in-form-list") {
        const type = listKey === "material-issue-form-list" ? "materialIssue" : "productIn";
        const rows = targetListRows(type, keyword, view);
        await fulfillJson(route, sourceListResponse(rows, view));
        return;
      }
      if (listKey === "production-task-source-selector") {
        await fulfillJson(route, sourceListResponse([selectorTaskRow()], "detail"));
        return;
      }
      if (listKey === "product-in-task-source-selector") {
        const row = selectorTaskRow({ strictProductAlias: true });
        evidence.requests.selectorAliases.push({
          listKey,
          keys: Object.keys(row).sort(),
          productLineRemark: row.productLineRemark,
          hasLineRemark: Object.hasOwn(row, "lineRemark")
        });
        await fulfillJson(route, sourceListResponse([row], "detail"));
        return;
      }
      if (listKey === "product-master-list") {
        const columnFilters = JSON.parse(url.searchParams.get("columnFilters") || "{}");
        const page = Number(url.searchParams.get("page") || 1);
        const pageSize = Number(url.searchParams.get("pageSize") || 200);
        assert(Number.isInteger(page) && page > 0 && Number.isInteger(pageSize) && pageSize > 0,
          "product candidate request must have valid pagination", { page, pageSize });
        const rows = [
          { id: ids.finishedProductId, code: ids.finishedProductCode, name: "A188 成品", spec: "A188-F", unit: "PCS", defaultWarehouseCode: "CK-001", defaultWorkshopCode: "SCB-A188", isProduce: "是", isInventory: "是", isSale: "是", isPurchase: "否", auditStatus: "已审核", status: "启用" },
          { id: ids.materialProductId, code: ids.materialProductCode, name: "A188 子件", spec: "A188-M", unit: "PCS", defaultWarehouseCode: "CK-001", isProduce: "否", isInventory: "是", isSale: "否", isPurchase: "是", auditStatus: "已审核", status: "启用" }
        ].filter(row => (!keyword || `${row.code} ${row.name} ${row.spec}`.includes(keyword))
          && Object.entries(columnFilters).every(([field, filter]) => filter.operator === "等于" && String(row[field] ?? "") === filter.value));
        await fulfillJson(route, { page, pageSize, total: rows.length, view, rows: rows.slice((page - 1) * pageSize, page * pageSize) });
        return;
      }
      if (listKey === "warehouse-master-selector") {
        const rows = [
          { id: "WAREHOUSE-A188-DEFAULT", code: warehouses.taskDefault, name: "A188 默认完工仓", status: "启用", auditStatus: "已审核" },
          { id: "WAREHOUSE-A188-SECOND", code: warehouses.secondFinished, name: "A188 第二完工仓", status: "启用", auditStatus: "已审核" }
        ].filter((row) => !keyword || `${row.code} ${row.name}`.includes(keyword));
        await fulfillJson(route, sourceListResponse(rows, view));
        return;
      }
    }

    if (method === "GET" && url.pathname === `/api/production/boms/${ids.bomCode}`) {
      evidence.requests.sourceDetails.push({ type: "bom", lineRemark: sourceState.bomLineRemark });
      await fulfillJson(route, bomDetail());
      return;
    }
    if (method === "GET" && url.pathname === `/api/production/plans/${ids.planNo}`) {
      evidence.requests.sourceDetails.push({ type: "plan", lineRemark: sourceState.planLineRemark });
      await fulfillJson(route, planDetail());
      return;
    }
    if (method === "GET" && url.pathname === `/api/production/tasks/${ids.taskNo}`) {
      const data = taskPreview();
      evidence.requests.taskDetails.push({
        productLineRemark: data.productInfo.productLineRemark,
        materialLineRemark: data.lines[0].lineRemark,
        sourceState: { ...sourceState }
      });
      await fulfillJson(route, data);
      return;
    }
    if (method === "GET" && url.pathname === `/api/production/tasks/${ids.taskNo}/material-issue-preview`) {
      const data = taskPreview();
      evidence.requests.materialPreviews.push({
        productLineRemark: data.productInfo.productLineRemark,
        materialLineRemark: data.lines[0].lineRemark,
        sourceState: { ...sourceState }
      });
      await fulfillJson(route, data);
      return;
    }

    const issueDetailMatch = url.pathname.match(/^\/api\/production\/material-issues\/(SOUT90000[12])$/);
    if (method === "GET" && issueDetailMatch) {
      const billNo = issueDetailMatch[1];
      evidence.requests.targetDetails.push({ type: "materialIssue", billNo, lineRemark: targetState.materialIssue.get(billNo)?.lineRemark ?? null });
      await fulfillJson(route, targetDetail("materialIssue", billNo));
      return;
    }
    const productInDetailMatch = url.pathname.match(/^\/api\/production\/product-ins\/(SCRK90000[12])$/);
    if (method === "GET" && productInDetailMatch) {
      const billNo = productInDetailMatch[1];
      evidence.requests.targetDetails.push({ type: "productIn", billNo, lineRemark: targetState.productIn.get(billNo)?.lineRemark ?? null });
      await fulfillJson(route, targetDetail("productIn", billNo));
      return;
    }

    if (method === "POST" && url.pathname === "/api/production/boms") {
      const payload = request.postDataJSON();
      const ordinal = evidence.requests.sourceSaves.filter((item) => item.type === "bom").length;
      const expected = ordinal === 0 ? remarks.bomSnapshot : remarks.bomLater;
      assert(ordinal < 2, "BOM source must save exactly twice", evidence.requests.sourceSaves);
      assert(payload.code === ids.bomCode, "BOM save must update exact controlled source", payload);
      assert(payload.lines?.[0]?.lineRemark === expected, "BOM save must submit exact visible lineRemark", payload);
      sourceState.bomLineRemark = payload.lines[0].lineRemark;
      evidence.requests.sourceSaves.push({ type: "bom", ordinal: ordinal + 1, lineRemark: sourceState.bomLineRemark, payload });
      await fulfillJson(route, bomDetail(), 201);
      return;
    }
    if (method === "POST" && url.pathname === "/api/production/plans") {
      const payload = request.postDataJSON();
      const ordinal = evidence.requests.sourceSaves.filter((item) => item.type === "plan").length;
      const expected = ordinal === 0 ? remarks.planSnapshot : remarks.planLater;
      assert(ordinal < 2, "production plan source must save exactly twice", evidence.requests.sourceSaves);
      assert(payload.billNo === ids.planNo, "production plan save must update exact controlled source", payload);
      assert(payload.lines?.[0]?.lineRemark === expected, "production plan save must submit exact visible lineRemark", payload);
      sourceState.planLineRemark = payload.lines[0].lineRemark;
      evidence.requests.sourceSaves.push({ type: "plan", ordinal: ordinal + 1, lineRemark: sourceState.planLineRemark, payload });
      await fulfillJson(route, planDetail(), 201);
      return;
    }

    if (method === "POST" && (url.pathname === "/api/production/material-issues/draft" || url.pathname === "/api/production/product-ins/draft")) {
      const type = url.pathname.includes("material-issues") ? "materialIssue" : "productIn";
      const bills = type === "materialIssue" ? ids.issueBills : ids.productInBills;
      const ordinal = evidence.requests.targetDrafts.filter((item) => item.type === type).length;
      assert(ordinal < bills.length, `${type} must create exactly two controlled batches`, evidence.requests.targetDrafts);
      const billNo = bills[ordinal];
      const payload = request.postDataJSON();
      const submittedLines = payload.lines;
      const submittedRemark = submittedLines?.[0]?.lineRemark;
      const expected = type === "materialIssue"
        ? (ordinal === 0 ? expectedFirstIssueRemark : expectedSecondIssueRemark)
        : (ordinal === 0 ? "" : remarks.planSnapshot);
      assert(payload.billNo === "", `${type} batch ${ordinal + 1} must be a new target bill`, payload);
      assert(payload.sourceOrderNo === ids.taskNo, `${type} must preserve the selected production task`, payload);
      assert(submittedRemark === expected, `${type} batch ${ordinal + 1} must submit the exact target-owned lineRemark`, payload);
      assert(Array.isArray(submittedLines) && submittedLines.length > 0, `${type} must submit at least one controlled target line`, payload);
      if (type === "productIn" && ordinal === 0) {
        assert(submittedLines.length === 2, "first product-in batch must persist two finished-product warehouse rows", submittedLines);
        assert(submittedLines.every((line) => line.lineNo == null), "new product-in rows must not reuse an existing line identity", submittedLines);
        assert(submittedLines[0].warehouseCode === warehouses.taskDefault && submittedLines[0].lineRemark === "" && submittedLines[0].qty === 3 && submittedLines[0].unitPrice === 1, "first product-in row must keep its explicit clear, quantity, and unit price in the task default warehouse", submittedLines[0]);
        assert(submittedLines[1].warehouseCode === warehouses.secondFinished && submittedLines[1].lineRemark === remarks.planSnapshot && submittedLines[1].qty === 2 && submittedLines[1].unitPrice === 1, "new second product-in row must accept its manual warehouse and preserve the inherited frozen task remark, quantity, and unit price", submittedLines[1]);
      } else {
        assert(submittedLines.length === 1, `${type} batch ${ordinal + 1} must keep its single controlled line`, submittedLines);
        if (type === "productIn") {
          assert(submittedLines[0].lineNo == null, "new product-in line must not submit an existing line identity", submittedLines[0]);
        }
      }
      const lines = submittedLines.map((line, index) => ({
        lineNo: index + 1,
        warehouseCode: String(line.warehouseCode ?? warehouses.taskDefault),
        lineRemark: String(line.lineRemark ?? ""),
        qty: line.qty,
        unitPrice: line.unitPrice
      }));
      targetState[type].set(billNo, { lineRemark: lines[0].lineRemark, lines, sourceOrderNo: payload.sourceOrderNo });
      evidence.requests.targetDrafts.push({ type, ordinal: ordinal + 1, billNo, payload });
      await fulfillJson(route, { id: `${type}-${billNo}`, billNo, status: "DRAFT" }, 201);
      return;
    }

    const lockAcquireMatch = url.pathname.match(/^\/api\/document-locks\/(materialIssue|productIn)\/([^/]+)\/acquire$/);
    const lockReleaseMatch = url.pathname.match(/^\/api\/document-locks\/(materialIssue|productIn)\/([^/]+)$/);
    const approvedAcquire = method === "POST"
      && lockAcquireMatch
      && controlledLockTypeByBill.get(lockAcquireMatch[2]) === lockAcquireMatch[1];
    const approvedRelease = method === "DELETE"
      && lockReleaseMatch
      && controlledLockTypeByBill.get(lockReleaseMatch[2]) === lockReleaseMatch[1];
    if (approvedAcquire || approvedRelease) {
      evidence.requests.documentLocks.push(`${method} ${url.pathname}`);
      await fulfillJson(route, { mode: "editable", locked: false, readOnly: false, canOverride: false });
      return;
    }

    if (method !== "GET") {
      evidence.requests.unexpectedWrites.push(`${method} ${url.pathname}`);
      await route.abort("blockedbyclient");
      return;
    }
    evidence.requests.continuedReads.push(`${method} ${url.pathname}`);
    await route.continue();
  });

  const sourceScenarios = [
    {
      type: "bom",
      formId: "bom-form",
      listKey: "bom-list",
      rowTestId: `open-master-${ids.bomCode}`,
      valueTestId: "bom-code",
      value: ids.bomCode,
      remarkTestId: "bom-line-remark-1",
      firstRemark: remarks.bomSnapshot,
      laterRemark: remarks.bomLater
    },
    {
      type: "plan",
      formId: "production-plan-form",
      listKey: "production-plan-list",
      rowTestId: `open-document-${ids.planNo}`,
      valueTestId: "production-plan-bill-no",
      value: ids.planNo,
      remarkTestId: "production-plan-line-remark-1",
      firstRemark: remarks.planSnapshot,
      laterRemark: remarks.planLater
    }
  ];

  for (const scenario of sourceScenarios) {
    await openSourceFromList(page, scenario);
    await page.getByTestId(scenario.remarkTestId).fill(scenario.firstRemark);
    await waitForTabDirtyState(page, scenario.formId, true);
    await page.getByTestId("save-sales-order").click();
    await waitUntil(
      () => evidence.requests.sourceSaves.filter((item) => item.type === scenario.type).length === 1,
      10000,
      `${scenario.type} first source save`
    );
    await waitForInputValue(page, scenario.remarkTestId, scenario.firstRemark);
    await waitForTabDirtyState(page, scenario.formId, false);
    await closeForm(page, scenario.formId);

    await openSourceFromList(page, scenario);
    await waitForInputValue(page, scenario.remarkTestId, scenario.firstRemark);
    assert(!(await page.getByTestId(scenario.remarkTestId).isDisabled()), `${scenario.type} DRAFT source lineRemark must remain editable after detail reopen`);
    evidence.scenarios.push({ type: `${scenario.type}-source`, afterSave: scenario.firstRemark, afterDetailReopen: await page.getByTestId(scenario.remarkTestId).inputValue() });
    await closeForm(page, scenario.formId);
  }

  await openSourceFromList(page, {
    formId: "production-task-form",
    listKey: "production-task-form-list",
    rowTestId: `open-document-${ids.taskNo}`,
    valueTestId: "production-task-bill-no",
    value: ids.taskNo
  });
  await waitForInputValue(page, "production-task-product-line-remark", remarks.planSnapshot);
  const taskMaterialRemark = (await page.getByTestId("production-task-material-line-remark-1").innerText()).trim();
  assert(taskMaterialRemark === remarks.bomSnapshot, "task material row must display frozen BOM snapshot", taskMaterialRemark);
  assert(await page.getByTestId("production-task-product-line-remark").isDisabled(), "PLAN_ROOT task productLineRemark must be read-only");
  const taskShot = `a188-task-snapshots-${runShort}.png`;
  await page.screenshot({ path: path.join(screenshotDir, taskShot), fullPage: true });
  evidence.screenshots.push(`verification/playwright/${taskShot}`);
  evidence.scenarios.push({ type: "task-snapshot", productLineRemark: remarks.planSnapshot, materialLineRemark: taskMaterialRemark, productReadonly: true });
  await closeForm(page, "production-task-form");

  async function createTargetBatch(type, ordinal) {
    const isIssue = type === "materialIssue";
    const formId = isIssue ? "material-issue-form" : "product-in-form";
    const listKey = isIssue ? "material-issue-form-list" : "product-in-form-list";
    const testPrefix = isIssue ? "material-issue" : "product-in";
    const remarkTestId = `${testPrefix}-line-remark`;
    const billNoTestId = `${testPrefix}-bill-no`;
    const expectedPrefill = isIssue ? remarks.bomSnapshot : remarks.planSnapshot;
    const expectedSaved = isIssue
      ? (ordinal === 0 ? expectedFirstIssueRemark : expectedSecondIssueRemark)
      : (ordinal === 0 ? "" : remarks.planSnapshot);
    const billNo = (isIssue ? ids.issueBills : ids.productInBills)[ordinal];

    await createFromList(page, formId, listKey);
    await page.getByTestId(`${testPrefix}-open-source-selector`).click();
    await page.getByTestId(`${testPrefix}-source-selector-dialog`).waitFor({ state: "visible", timeout: 10000 });
    const sourceLine = page.getByTestId(`${testPrefix}-source-line-${ids.taskNo}`);
    await sourceLine.waitFor({ state: "visible", timeout: 10000 });
    if (!isIssue) {
      const selectorDialog = page.getByTestId("product-in-source-selector-dialog");
      await selectorDialog.filter({ hasText: remarks.planSnapshot }).waitFor({ state: "visible", timeout: 10000 });
      const dialogText = await selectorDialog.innerText();
      assert(dialogText.includes(remarks.planSnapshot), "product-in selector must display productLineRemark snapshot", dialogText);
    }
    await sourceLine.check();
    await page.getByTestId(`${testPrefix}-source-selector-ok`).click();
    await page.getByTestId(`${testPrefix}-source-selector-dialog`).waitFor({ state: "hidden", timeout: 10000 });
    await waitForInputValue(page, remarkTestId, expectedPrefill);

    if (!isIssue && ordinal === 0) {
      const firstLineRemark = page.getByTestId(remarkTestId);
      await firstLineRemark.hover();
      const insertLine = page.getByTestId(`${testPrefix}-line-insert`);
      await insertLine.waitFor({ state: "visible", timeout: 10000 });
      await insertLine.click();
      await waitForInputValue(page, `${testPrefix}-line-remark-2`, remarks.planSnapshot);
      await waitForInputValue(page, `${testPrefix}-line-warehouse-2`, warehouses.taskDefault);
      await page.getByTestId(`${testPrefix}-line-warehouse-2`).fill(warehouses.secondFinished);
      await page.getByTestId(`${testPrefix}-line-warehouse-2`).press("Enter");
      await waitForInputValue(page, `${testPrefix}-line-warehouse-2`, warehouses.secondFinished);
      await page.getByTestId(`${testPrefix}-line-qty`).fill("3");
      await page.getByTestId(`${testPrefix}-line-qty-2`).fill("2");
      await waitForInputValue(page, `${testPrefix}-line-qty`, "3");
      await waitForInputValue(page, `${testPrefix}-line-qty-2`, "2");
      evidence.scenarios.push({
        type: "productIn-batch-1-second-row-default",
        inheritedWarehouse: warehouses.taskDefault,
        manualWarehouse: await page.getByTestId(`${testPrefix}-line-warehouse-2`).inputValue(),
        inheritedLineRemark: await page.getByTestId(`${testPrefix}-line-remark-2`).inputValue(),
        splitQty: [
          await page.getByTestId(`${testPrefix}-line-qty`).inputValue(),
          await page.getByTestId(`${testPrefix}-line-qty-2`).inputValue()
        ]
      });
    }

    if (isIssue && ordinal === 0) {
      await page.getByTestId(remarkTestId).fill(remarks.issueOverride);
    }
    if (!isIssue && ordinal === 0) {
      await page.getByTestId(remarkTestId).fill("");
    }
    await waitForTabDirtyState(page, formId, true);
    await page.getByTestId("save-sales-order").click();
    if (isIssue) {
      await confirmZeroValueSave(page);
    } else {
      await assertZeroValueConfirmationAbsent(page, { type, ordinal: ordinal + 1 });
    }
    await waitUntil(
      () => evidence.requests.targetDrafts.filter((item) => item.type === type).length === ordinal + 1,
      10000,
      `${type} batch ${ordinal + 1} save`
    );
    if (!isIssue && ordinal === 0) {
      const submittedLines = evidence.requests.targetDrafts.at(-1)?.payload?.lines;
      assert(Array.isArray(submittedLines) && submittedLines.map((line) => line.unitPrice).every((unitPrice) => unitPrice === 1), "hidden product-in unit prices must be observed from the persisted draft payload", submittedLines);
      const splitScenario = evidence.scenarios.find((scenario) => scenario.type === "productIn-batch-1-second-row-default");
      assert(splitScenario, "first product-in split scenario must exist before recording persisted unit prices", evidence.scenarios);
      splitScenario.submittedUnitPrices = submittedLines.map((line) => line.unitPrice);
    }
    await waitForInputValue(page, billNoTestId, billNo);
    await waitForInputValue(page, remarkTestId, expectedSaved);
    if (!isIssue && ordinal === 0) {
      await waitForInputValue(page, `${testPrefix}-line-remark-2`, remarks.planSnapshot);
      await waitForInputValue(page, `${testPrefix}-line-warehouse-2`, warehouses.secondFinished);
      await waitForInputValue(page, `${testPrefix}-line-qty`, "3");
      await waitForInputValue(page, `${testPrefix}-line-qty-2`, "2");
    }
    await waitForTabDirtyState(page, formId, false);
    evidence.scenarios.push({
      type: `${type}-batch-${ordinal + 1}`,
      prefill: expectedPrefill,
      explicitTargetAction: ordinal === 0 ? (isIssue ? "override" : "clear") : "keep-snapshot",
      savedLineRemark: expectedSaved,
      savedLines: targetState[type].get(billNo)?.lines ?? [],
      billNo
    });
    await closeForm(page, formId);
  }

  await createTargetBatch("materialIssue", 0);
  await createTargetBatch("productIn", 0);

  for (const scenario of sourceScenarios) {
    await openSourceFromList(page, scenario);
    await page.getByTestId(scenario.remarkTestId).fill(scenario.laterRemark);
    await waitForTabDirtyState(page, scenario.formId, true);
    await page.getByTestId("save-sales-order").click();
    await waitUntil(
      () => evidence.requests.sourceSaves.filter((item) => item.type === scenario.type).length === 2,
      10000,
      `${scenario.type} later source save`
    );
    await waitForInputValue(page, scenario.remarkTestId, scenario.laterRemark);
    await waitForTabDirtyState(page, scenario.formId, false);
    await closeForm(page, scenario.formId);
  }

  await openSourceFromList(page, {
    formId: "production-task-form",
    listKey: "production-task-form-list",
    rowTestId: `open-document-${ids.taskNo}`,
    valueTestId: "production-task-bill-no",
    value: ids.taskNo
  });
  await waitForInputValue(page, "production-task-product-line-remark", remarks.planSnapshot);
  const taskMaterialAfterSourceChange = (await page.getByTestId("production-task-material-line-remark-1").innerText()).trim();
  assert(taskMaterialAfterSourceChange === remarks.bomSnapshot, "source changes must not rewrite frozen task material snapshot", taskMaterialAfterSourceChange);
  evidence.scenarios.push({
    type: "task-after-source-change",
    sourceNow: { ...sourceState },
    productSnapshotStill: await page.getByTestId("production-task-product-line-remark").inputValue(),
    materialSnapshotStill: taskMaterialAfterSourceChange
  });
  await closeForm(page, "production-task-form");

  async function reopenTarget(type, ordinal, { output = false } = {}) {
    const isIssue = type === "materialIssue";
    const formId = isIssue ? "material-issue-form" : "product-in-form";
    const listKey = isIssue ? "material-issue-form-list" : "product-in-form-list";
    const prefix = isIssue ? "material-issue" : "product-in";
    const billNo = (isIssue ? ids.issueBills : ids.productInBills)[ordinal];
    const expected = isIssue
      ? (ordinal === 0 ? expectedFirstIssueRemark : expectedSecondIssueRemark)
      : (ordinal === 0 ? "" : remarks.planSnapshot);
    const lockCountBeforeOpen = evidence.requests.documentLocks.length;
    await openSourceFromList(page, {
      formId,
      listKey,
      rowTestId: `open-document-${billNo}`,
      valueTestId: `${prefix}-bill-no`,
      value: billNo
    });
    await waitUntil(
      () => evidence.requests.documentLocks.length === lockCountBeforeOpen + 1,
      10000,
      `${type} target ${ordinal + 1} lock acquire`
    );
    await waitForInputValue(page, `${prefix}-line-remark`, expected);
    if (!isIssue && ordinal === 0) {
      await waitForInputValue(page, `${prefix}-line-remark-2`, remarks.planSnapshot);
      await waitForInputValue(page, `${prefix}-line-warehouse-2`, warehouses.secondFinished);
      await waitForInputValue(page, `${prefix}-line-qty`, "3");
      await waitForInputValue(page, `${prefix}-line-qty-2`, "2");
    }
    await waitForTabDirtyState(page, formId, false);
    if (output) {
      const beforeOutputCount = evidence.requests.outputs.length;
      const beforeOpenedUrlCount = await page.evaluate(() => window.__a188OpenedUrls?.length ?? 0);
      await page.getByTestId("export-sales-order").click();
      await waitUntil(() => evidence.requests.outputs.length === beforeOutputCount + 1, 10000, `${type} form CSV`);
      await waitForFormMessage(page, "引出文件已生成");
      await page.getByTestId("print-sales-order").click();
      await waitUntil(() => evidence.requests.outputs.length === beforeOutputCount + 2, 10000, `${type} form PDF`);
      await waitForFormMessage(page, "PDF 打印文件已生成");
      await page.waitForFunction(
        (expectedCount) => (window.__a188OpenedUrls?.length ?? 0) === expectedCount,
        beforeOpenedUrlCount + 1
      );
    }
    evidence.scenarios.push({
      type: `${type}-target-${ordinal + 1}-reopen`,
      billNo,
      lineRemark: expected,
      lines: targetState[type].get(billNo)?.lines ?? [],
      dirty: false,
      outputRequests: output ? 2 : 0
    });
    await closeForm(page, formId);
    await waitUntil(
      () => evidence.requests.documentLocks.length === lockCountBeforeOpen + 2,
      10000,
      `${type} target ${ordinal + 1} lock release`
    );
  }

  await reopenTarget("materialIssue", 0, { output: true });
  await reopenTarget("productIn", 0, { output: true });

  await createTargetBatch("materialIssue", 1);
  await createTargetBatch("productIn", 1);

  await reopenTarget("materialIssue", 1);
  await reopenTarget("productIn", 1, { output: true });

  async function verifyTargetDetailList(type, ordinal) {
    const isIssue = type === "materialIssue";
    const formId = isIssue ? "material-issue-form" : "product-in-form";
    const listKey = isIssue ? "material-issue-form-list" : "product-in-form-list";
    const billNo = (isIssue ? ids.issueBills : ids.productInBills)[ordinal];
    const expected = isIssue
      ? (ordinal === 0 ? expectedFirstIssueRemark : expectedSecondIssueRemark)
      : (ordinal === 0 ? "" : remarks.planSnapshot);
    await openList(page, formId, listKey);
    await queryList(page, billNo);
    await page.getByTestId(`open-document-${billNo}`).waitFor({ state: "visible", timeout: 10000 });
    const detailToggle = page.getByTestId("list-detail-view-toggle");
    if ((await detailToggle.innerText()).includes("明细视图")) {
      await detailToggle.click();
    }
    await waitUntil(
      () => evidence.requests.listGets.some((item) => item.listKey === listKey && item.keyword === billNo && item.view === "detail"),
      10000,
      `${type} detail list request`
    );
    const rows = page.locator(".vxe-body--row", { hasText: billNo });
    await rows.first().waitFor({ state: "visible", timeout: 10000 });
    const rowText = (await rows.allInnerTexts()).join(" ").replace(/\s+/g, " ").trim();
    if (expected) {
      assert(rowText.includes(expected), `${type} detail list must render target-owned lineRemark`, rowText);
    } else {
      const clearedRow = rows.filter({ hasText: warehouses.taskDefault }).first();
      const clearedRowText = (await clearedRow.innerText()).replace(/\s+/g, " ").trim();
      assert(!clearedRowText.includes(remarks.planSnapshot) && !clearedRowText.includes(remarks.planLater), "cleared first product-in row must stay blank in detail list", clearedRowText);
    }
    assert(!rowText.includes(isIssue ? remarks.bomLater : remarks.planLater), `${type} detail list must not dynamically read the later source`, rowText);
    if (!isIssue && ordinal === 0) {
      assert(rowText.includes(remarks.planSnapshot), "multi-warehouse product-in detail list must render the second row frozen task remark", rowText);
      assert(rowText.includes(warehouses.secondFinished), "multi-warehouse product-in detail list must render the manually selected second completion warehouse", rowText);
    }

    const beforeOutputCount = evidence.requests.outputs.length;
    await page.getByTestId("list-more-actions").hover();
    const downloadPromise = page.waitForEvent("download", { timeout: 10000 });
    await page.getByTestId("list-export").click();
    await downloadPromise;
    await waitUntil(() => evidence.requests.outputs.length === beforeOutputCount + 1, 10000, `${type} detail list CSV`);
    await page.getByTestId("list-export-message").waitFor({ state: "visible", timeout: 10000 });
    evidence.scenarios.push({ type: `${type}-detail-list-${ordinal + 1}`, billNo, rowText, targetLineRemark: expected, exportView: "detail" });
  }

  await verifyTargetDetailList("materialIssue", 0);
  await verifyTargetDetailList("productIn", 0);
  await verifyTargetDetailList("productIn", 1);

  const listShot = `a188-target-detail-lists-${runShort}.png`;
  await page.screenshot({ path: path.join(screenshotDir, listShot), fullPage: true });
  evidence.screenshots.push(`verification/playwright/${listShot}`);

  const openedUrls = await page.evaluate(() => window.__a188OpenedUrls ?? []);
  assert(openedUrls.length === 3 && openedUrls.every((url) => url.startsWith("blob:")), "issue, cleared product-in, and non-empty product-in PDFs must open generated blob URLs", openedUrls);
  assert(frozenTask.productLineRemark === remarks.planSnapshot, "task product snapshot must remain frozen after source change", frozenTask);
  assert(frozenTask.materialLineRemark === remarks.bomSnapshot, "task material snapshot must remain frozen after source change", frozenTask);
  assert(sourceState.bomLineRemark === remarks.bomLater && sourceState.planLineRemark === remarks.planLater, "source rows must finish on later values", sourceState);
  assert(targetState.materialIssue.get(ids.issueBills[0])?.lineRemark === expectedFirstIssueRemark, "old material issue target must preserve manual override", [...targetState.materialIssue.entries()]);
  assert(targetState.productIn.get(ids.productInBills[0])?.lineRemark === "", "old product-in target must preserve explicit clear", [...targetState.productIn.entries()]);
  assert(JSON.stringify(targetState.productIn.get(ids.productInBills[0])?.lines) === JSON.stringify([
    { lineNo: 1, warehouseCode: warehouses.taskDefault, lineRemark: "", qty: 3, unitPrice: 1 },
    { lineNo: 2, warehouseCode: warehouses.secondFinished, lineRemark: remarks.planSnapshot, qty: 2, unitPrice: 1 }
  ]), "first product-in batch must retain per-line warehouse, remark, quantity, and unit-price identity after save, reopen, and source change", targetState.productIn.get(ids.productInBills[0]));
  assert(targetState.materialIssue.get(ids.issueBills[1])?.lineRemark === expectedSecondIssueRemark, "second material issue must start from frozen task material snapshot", [...targetState.materialIssue.entries()]);
  assert(targetState.productIn.get(ids.productInBills[1])?.lineRemark === remarks.planSnapshot, "second product-in must start from frozen task product snapshot", [...targetState.productIn.entries()]);
  assert(evidence.requests.sourceSaves.length === 4, "BOM and plan must each save initial and later values", evidence.requests.sourceSaves);
  assert(evidence.requests.sourceDetails.filter((item) => item.type === "bom").length === 3, "BOM source must load initial, saved reopen, and later edit detail", evidence.requests.sourceDetails);
  assert(evidence.requests.sourceDetails.filter((item) => item.type === "plan").length === 3, "plan source must load initial, saved reopen, and later edit detail", evidence.requests.sourceDetails);
  assert(evidence.requests.targetDrafts.length === 4, "two issue and two product-in batches must save", evidence.requests.targetDrafts);
  assert(ids.issueBills.concat(ids.productInBills).every((billNo) => evidence.requests.targetDetails.filter((item) => item.billNo === billNo).length === 2), "each target bill must load detail once after save and once after a fresh list reopen", evidence.requests.targetDetails);
  assert(evidence.requests.taskDetails.length === 2, "task detail must be reopened after source change", evidence.requests.taskDetails);
  assert(evidence.requests.materialPreviews.length === 2, "each material issue batch must consume task preview snapshot", evidence.requests.materialPreviews);
  assert(evidence.requests.selectorAliases.length === 2, "each product-in batch must consume strict selector alias", evidence.requests.selectorAliases);
  assert(evidence.requests.selectorAliases.every((item) => item.productLineRemark === remarks.planSnapshot && item.hasLineRemark === false), "product-in selector must expose only productLineRemark source alias", evidence.requests.selectorAliases);
  assert(evidence.requests.outputs.filter((item) => item.kind === "form-csv").length === 3, "issue plus cleared and non-empty product-in targets must request form CSV", evidence.requests.outputs);
  assert(evidence.requests.outputs.filter((item) => item.kind === "form-pdf").length === 3, "issue plus cleared and non-empty product-in targets must request form PDF", evidence.requests.outputs);
  assert(evidence.requests.outputs.filter((item) => item.kind === "list-csv" && item.view === "detail").length === 3, "issue plus cleared and non-empty product-in detail lists must export CSV", evidence.requests.outputs);
  const formOutputs = evidence.requests.outputs.filter((item) => item.kind.startsWith("form-"));
  assert(formOutputs.every((item) => item.targetRemarks.every((remark) => item.body.includes(remark))), "form CSV/PDF fixtures must carry every target-owned line remark at request time", formOutputs);
  assert(formOutputs.every((item) => !item.body.includes(remarks.bomLater) && !item.body.includes(remarks.planLater)), "form CSV/PDF must not use later source values", formOutputs);
  const issueFormOutputs = formOutputs.filter((item) => item.type === "materialIssue");
  const productInClearedFormOutputs = formOutputs.filter((item) => item.type === "productIn" && item.billNo === ids.productInBills[0]);
  const productInSnapshotFormOutputs = formOutputs.filter((item) => item.type === "productIn" && item.billNo === ids.productInBills[1]);
  assert(issueFormOutputs.every((item) => item.body.includes(expectedFirstIssueRemark) && !item.body.includes(remarks.bomSnapshot)), "material issue CSV/PDF must read manual target override instead of source snapshot", issueFormOutputs);
  assert(productInClearedFormOutputs.length === 2 && productInClearedFormOutputs.every((item) => item.body.includes(remarks.planSnapshot) && item.body.includes(warehouses.secondFinished) && !item.body.includes(remarks.planLater)), "multi-warehouse product-in CSV/PDF must render the new row snapshot and manual warehouse without reading later source data", productInClearedFormOutputs);
  assert(productInSnapshotFormOutputs.length === 2 && productInSnapshotFormOutputs.every((item) => item.body.includes(remarks.planSnapshot) && !item.body.includes(remarks.planLater)), "non-empty second product-in CSV/PDF must render its frozen target remark", productInSnapshotFormOutputs);
  const listOutputs = evidence.requests.outputs.filter((item) => item.kind === "list-csv");
  const issueListOutput = listOutputs.find((item) => item.type === "materialIssue" && item.billNo === ids.issueBills[0]);
  const productInClearedListOutput = listOutputs.find((item) => item.type === "productIn" && item.billNo === ids.productInBills[0]);
  const productInSnapshotListOutput = listOutputs.find((item) => item.type === "productIn" && item.billNo === ids.productInBills[1]);
  assert(issueListOutput?.billNo === ids.issueBills[0] && issueListOutput.view === "detail" && issueListOutput.body.includes(expectedFirstIssueRemark), "material issue detail-list CSV must contain the target override", issueListOutput);
  const clearedProductInDetailRows = productInClearedListOutput?.body.trimEnd().split("\n") ?? [];
  assert(productInClearedListOutput?.view === "detail"
    && JSON.stringify(clearedProductInDetailRows) === JSON.stringify([
      "单据编号,行备注",
      `${ids.productInBills[0]},`,
      `${ids.productInBills[0]},${remarks.planSnapshot}`
    ])
    && !productInClearedListOutput.body.includes(remarks.planLater), "cleared multi-line product-in detail-list CSV must retain its explicit-empty first row and frozen-snapshot second row", productInClearedListOutput);
  assert(productInSnapshotListOutput?.view === "detail" && productInSnapshotListOutput.body.includes(remarks.planSnapshot) && !productInSnapshotListOutput.body.includes(remarks.planLater), "non-empty product-in detail-list CSV must include its frozen target remark", productInSnapshotListOutput);
  const expectedDocumentLocks = [
    `POST /api/document-locks/materialIssue/${ids.issueBills[0]}/acquire`,
    `DELETE /api/document-locks/materialIssue/${ids.issueBills[0]}`,
    `POST /api/document-locks/productIn/${ids.productInBills[0]}/acquire`,
    `DELETE /api/document-locks/productIn/${ids.productInBills[0]}`,
    `POST /api/document-locks/materialIssue/${ids.issueBills[1]}/acquire`,
    `DELETE /api/document-locks/materialIssue/${ids.issueBills[1]}`,
    `POST /api/document-locks/productIn/${ids.productInBills[1]}/acquire`,
    `DELETE /api/document-locks/productIn/${ids.productInBills[1]}`
  ];
  assert(JSON.stringify(evidence.requests.documentLocks) === JSON.stringify(expectedDocumentLocks), "document locks must acquire and release only the four exact controlled target bills", evidence.requests.documentLocks);
  assert(evidence.requests.unexpectedWrites.length === 0, "no unapproved real write may escape the controlled Chromium script", evidence.requests.unexpectedWrites);

  evidence.checks = {
    sourceUiSaveAndDetailReopen: true,
    taskProductAndMaterialSnapshot: true,
    planRootProductRemarkReadonly: true,
    materialIssuePreviewLineRemark: true,
    strictProductInProductLineRemarkAlias: true,
    downstreamManualOverride: true,
    downstreamExplicitClear: true,
    sourceLaterChangeDoesNotBackwrite: true,
    secondBatchReadsFrozenTaskSnapshot: true,
    targetSaveDetailCloseReopen: true,
    targetDetailList: true,
    targetFormCsvPdf: true,
    targetDetailListCsv: true,
    exactDocumentLockSequence: true,
    openedPdfBlobCount: openedUrls.length,
    sourceSaveCount: evidence.requests.sourceSaves.length,
    targetDraftCount: evidence.requests.targetDrafts.length,
    targetDetailGetCount: evidence.requests.targetDetails.length,
    unexpectedWriteCount: evidence.requests.unexpectedWrites.length
  };
  runCompleted = true;
} catch (error) {
  primaryError = error;
  evidence.error = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
} finally {
  if (browser) {
    try {
      await browser.close();
    } catch (error) {
      closeError = error;
    }
  }
  evidence.ok = runCompleted && !primaryError && !closeError;
  if (closeError) {
    const closeMessage = closeError instanceof Error ? `${closeError.name}: ${closeError.message}` : String(closeError);
    evidence.error = evidence.error ? `${evidence.error}; browser cleanup: ${closeMessage}` : `browser cleanup: ${closeMessage}`;
  }
  await writeFile(resultPath, `${JSON.stringify(evidence, null, 2)}\n`, "utf8");
}

if (primaryError && closeError) {
  throw new AggregateError([primaryError, closeError], "A188 production line remark regression and browser cleanup both failed");
}
if (primaryError) {
  throw primaryError;
}
if (closeError) {
  throw closeError;
}

console.log(JSON.stringify({
  ok: evidence.ok,
  runId,
  resultPath,
  checks: evidence.checks,
  screenshots: evidence.screenshots
}, null, 2));
