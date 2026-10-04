#!/usr/bin/env node

import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";

import { loginAsAdmin } from "./helpers/regression-auth.mjs";

const rootDir = path.resolve(import.meta.dirname, "..");
const verificationDir = path.join(rootDir, "verification");
const screenshotDir = path.join(verificationDir, "playwright");
const resultPath = path.join(verificationDir, "a187-standard-document-header-remark-regression.json");
const frontendUrl = process.env.JDY_WEB_BASE || "http://127.0.0.1:5173/";
const runId = randomUUID();
const runShort = runId.replaceAll("-", "").slice(0, 12).toUpperCase();

const matrix = Object.freeze([
  {
    type: "purchaseIn",
    label: "采购入库",
    moduleName: "采购管理",
    formId: "purchase-in-form",
    listKey: "purchase-in-form-list",
    apiBase: "/api/purchase-ins",
    billNo: "CGRK900001",
    billNoTestId: "purchase-in-bill-no",
    remarkTestId: "purchase-in-remark"
  },
  {
    type: "materialIssue",
    label: "生产领料",
    moduleName: "生产管理",
    formId: "material-issue-form",
    listKey: "material-issue-form-list",
    apiBase: "/api/production/material-issues",
    billNo: "SOUT900001",
    billNoTestId: "material-issue-bill-no",
    remarkTestId: "material-issue-remark"
  },
  {
    type: "otherStockIn",
    label: "其他入库",
    moduleName: "库存管理",
    formId: "other-in-form",
    listKey: "other-in-form-list",
    apiBase: "/api/other-stock-ins",
    billNo: "QTRK900001",
    billNoTestId: "other-stock-in-bill-no",
    remarkTestId: "other-stock-in-remark"
  },
  {
    type: "otherStockOut",
    label: "其他出库",
    moduleName: "库存管理",
    formId: "other-out-form",
    listKey: "other-out-form-list",
    apiBase: "/api/other-stock-outs",
    billNo: "QTCK900001",
    billNoTestId: "other-stock-out-bill-no",
    remarkTestId: "other-stock-out-remark"
  },
  {
    type: "stockCountGain",
    label: "盘盈",
    moduleName: "库存管理",
    formId: "stock-count-gain-form",
    listKey: "stock-count-gain-form-list",
    apiBase: "/api/stock-count-gains",
    billNo: "PY900001",
    billNoTestId: "stock-count-gain-bill-no",
    remarkTestId: "stock-count-gain-remark"
  },
  {
    type: "stockCountLoss",
    label: "盘亏",
    moduleName: "库存管理",
    formId: "stock-count-loss-form",
    listKey: "stock-count-loss-form-list",
    apiBase: "/api/stock-count-losses",
    billNo: "PK900001",
    billNoTestId: "stock-count-loss-bill-no",
    remarkTestId: "stock-count-loss-remark"
  }
]);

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

async function openDetailFromList(page, scenario) {
  await page.getByTestId(`module-${scenario.moduleName}`).hover();
  await page.getByTestId(`query-${scenario.formId}`).click();
  await page.getByTestId(`tab-${scenario.listKey}`).waitFor({ state: "visible", timeout: 10000 });
  await page.getByTestId("list-keyword").fill(scenario.billNo);
  await page.getByTestId("list-keyword").press("Enter");
  await page.getByTestId(`open-document-${scenario.billNo}`).waitFor({ state: "visible", timeout: 10000 });
  await page.getByTestId(`open-document-${scenario.billNo}`).click();
  await waitForInputValue(page, scenario.billNoTestId, scenario.billNo);
}

async function closeDocumentForm(page, scenario, expectedLockCount) {
  await page.getByTestId(`close-${scenario.formId}`).click();
  await page.getByTestId(`tab-${scenario.formId}`).waitFor({ state: "hidden", timeout: 10000 });
  await waitUntil(
    () => evidence.requests.documentLocks.length === expectedLockCount,
    10000,
    `${scenario.type} document-lock release`
  );
}

function listRow(scenario) {
  return {
    billNo: scenario.billNo,
    sourceOrderNo: scenario.type === "materialIssue" ? "SCRW900001" : "",
    supplierCode: scenario.type === "purchaseIn" ? "GYS-001" : "",
    supplier: scenario.type === "purchaseIn" ? "A187 供应商" : "",
    billDate: "2026-08-17",
    status: "DRAFT",
    department: "A187",
    businessType: scenario.label,
    productCode: "CP-A187",
    productName: "A187 备注物料",
    warehouse: "CK-001",
    qty: 1,
    amount: 1
  };
}

const stockCountIdentities = new Map(["stockCountGain", "stockCountLoss"].map((type) => [type, { id: randomUUID(), lineId: randomUUID(), version: "0" }]));
let fixtureAccountSetId;

function detailPayload(scenario, remark, ordinal) {
  const document = {
    billNo: scenario.billNo,
    sourceOrderNo: scenario.type === "materialIssue" ? "SCRW900001" : "",
    supplierCode: scenario.type === "purchaseIn" ? "GYS-001" : "",
    supplier: scenario.type === "purchaseIn" ? "A187 供应商" : "",
    customerCode: "",
    billDate: "2026-08-17",
    department: `A187-DETAIL-${ordinal}`,
    businessType: scenario.label,
    status: "DRAFT",
    closeStatus: "OPEN",
    frozenStatus: "NORMAL",
    currency: "CNY",
    ownerName: "admin",
    remark
  };
  const line = {
    lineNo: 1,
    sourceOrderNo: scenario.type === "purchaseIn" ? "CGDD900001" : "",
    sourceLineNo: ["stockCountGain", "stockCountLoss"].includes(scenario.type) ? undefined : 1,
    productCode: "CP-A187",
    productName: "A187 备注物料",
    spec: "A187",
    unit: "PCS",
    warehouseCode: "CK-001",
    qty: 1,
    unitPrice: 1,
    amount: 1,
    taxRate: 0,
    lineRemark: "A187 remark line"
  };
  const stockIdentity = stockCountIdentities.get(scenario.type);
  if (stockIdentity) {
    Object.assign(document, { id: stockIdentity.id, version: stockIdentity.version, expectedAccountSetId: fixtureAccountSetId });
    line.lineId = stockIdentity.lineId;
  }
  const payload = { action: "DETAIL", document, lines: [line] };
  if (scenario.type === "materialIssue") {
    payload.productInfo = {
      productCode: "CP-A187-FINISH",
      productName: "A187 完工母件",
      spec: "A187-F",
      unit: "PCS",
      warehouseCode: "CK-001",
      taskQty: 1,
      remainingQty: 1,
      bomCode: "BOM-A187",
      bomVersionNo: 1
    };
  }
  return payload;
}

const byListKey = new Map(matrix.map((scenario) => [scenario.listKey, scenario]));
const byDetailPath = new Map(matrix.map((scenario) => [`${scenario.apiBase}/${scenario.billNo}`, scenario]));
const byDraftPath = new Map(matrix.map((scenario) => [`${scenario.apiBase}/draft`, scenario]));
const remarkByType = Object.fromEntries(matrix.map((scenario) => [scenario.type, `A187 ${scenario.label}原备注`]));
const expectedRemarkByType = Object.fromEntries(matrix.map((scenario) => [scenario.type, `A187 ${scenario.label}复验 ${runShort}`]));

const evidence = {
  taskId: "A187",
  runId,
  generatedAt: new Date().toISOString(),
  ok: false,
  matrix: matrix.map((scenario) => ({ ...scenario })),
  requests: {
    listGets: [],
    detailGets: [],
    drafts: [],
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
  const context = await browser.newContext({ viewport: { width: 1803, height: 960 } });
  const page = await context.newPage();
  await page.goto(frontendUrl, { waitUntil: "networkidle" });
  await loginAsAdmin(page);
  fixtureAccountSetId = await page.evaluate(async () => {
    const response = await fetch("/api/system/session");
    if (!response.ok) throw new Error("A187 current session unavailable");
    return (await response.json()).tenant?.id;
  });
  assert(typeof fixtureAccountSetId === "string" && /^[0-9a-f-]{36}$/.test(fixtureAccountSetId), "A187 requires the real bound account UUID");

  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();

    if (method === "GET" && url.pathname.startsWith("/api/lists/")) {
      const listKey = decodeURIComponent(url.pathname.slice("/api/lists/".length));
      const scenario = byListKey.get(listKey);
      if (scenario) {
        evidence.requests.listGets.push({
          type: scenario.type,
          keyword: url.searchParams.get("keyword") ?? "",
          page: url.searchParams.get("page"),
          pageSize: url.searchParams.get("pageSize"),
          view: url.searchParams.get("view") ?? "header"
        });
        await fulfillJson(route, {
          page: 1,
          pageSize: 50,
          total: 1,
          rows: [listRow(scenario)]
        });
        return;
      }
    }

    const detailScenario = method === "GET" ? byDetailPath.get(url.pathname) : undefined;
    if (detailScenario) {
      const ordinal = evidence.requests.detailGets.filter((item) => item.type === detailScenario.type).length + 1;
      const returnedRemark = remarkByType[detailScenario.type];
      evidence.requests.detailGets.push({ type: detailScenario.type, ordinal, returnedRemark });
      await fulfillJson(route, detailPayload(detailScenario, returnedRemark, ordinal));
      return;
    }

    const draftScenario = method === "POST" ? byDraftPath.get(url.pathname) : undefined;
    if (draftScenario) {
      const payload = request.postDataJSON();
      const expectedRemark = expectedRemarkByType[draftScenario.type];
      assert(payload.billNo === draftScenario.billNo, `${draftScenario.type} must update the exact opened bill`, payload);
      assert(payload.remark === expectedRemark, `${draftScenario.type} must submit the exact visible remark`, payload);
      assert(
        evidence.requests.drafts.filter((item) => item.type === draftScenario.type).length === 0,
        `${draftScenario.type} must save exactly once`,
        evidence.requests.drafts
      );
      const stockIdentity = stockCountIdentities.get(draftScenario.type);
      if (stockIdentity) {
        assert(payload.documentId === stockIdentity.id && payload.version === stockIdentity.version
          && payload.expectedAccountSetId === fixtureAccountSetId, "manual count adjustment save must retain displayed concurrency fields", payload);
        assert(payload.lines.length === 1 && payload.lines[0].lineId === stockIdentity.lineId && payload.lines[0].sourceLineNo == null,
          "manual adjustment must keep its row identity without inventing a count source", payload.lines);
        stockIdentity.version = String(BigInt(stockIdentity.version) + 1n);
      }
      evidence.requests.drafts.push({ type: draftScenario.type, path: url.pathname, payload });
      remarkByType[draftScenario.type] = payload.remark;
      await fulfillJson(route, { id: `A187-${draftScenario.type}`, billNo: draftScenario.billNo, status: "DRAFT" }, 201);
      return;
    }

    const lockScenario = matrix.find((scenario) =>
      url.pathname === `/api/document-locks/${scenario.type}/${scenario.billNo}/acquire`
      || url.pathname === `/api/document-locks/${scenario.type}/${scenario.billNo}`
    );
    if (lockScenario && (
      (method === "POST" && url.pathname.endsWith("/acquire"))
      || (method === "DELETE" && !url.pathname.endsWith("/acquire"))
    )) {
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

  for (const [index, scenario] of matrix.entries()) {
    await openDetailFromList(page, scenario);
    await waitUntil(
      () => evidence.requests.detailGets.filter((item) => item.type === scenario.type).length === 1,
      10000,
      `${scenario.type} initial detail`
    );
    await waitUntil(
      () => evidence.requests.documentLocks.length === index * 4 + 1,
      10000,
      `${scenario.type} initial document lock`
    );
    const departmentTestId = scenario.remarkTestId.replace(/-remark$/, "-department");
    await waitForInputValue(page, departmentTestId, "A187-DETAIL-1");
    const initialBillNo = await page.getByTestId(scenario.billNoTestId).inputValue();
    const initialRemark = await page.getByTestId(scenario.remarkTestId).inputValue();
    const initialDepartment = await page.getByTestId(departmentTestId).inputValue();
    assert(initialBillNo === scenario.billNo, `${scenario.type} initial bill number mismatch`, initialBillNo);
    assert(initialRemark === remarkByType[scenario.type], `${scenario.type} initial remark mismatch`, initialRemark);

    const expectedRemark = expectedRemarkByType[scenario.type];
    await page.getByTestId(scenario.remarkTestId).fill(expectedRemark);
    await waitForTabDirtyState(page, scenario.formId, true);
    await page.getByTestId("save-sales-order").click();
    await waitUntil(
      () => evidence.requests.drafts.filter((item) => item.type === scenario.type).length === 1,
      10000,
      `${scenario.type} draft save`
    );
    await waitUntil(
      () => evidence.requests.detailGets.filter((item) => item.type === scenario.type).length === 2,
      10000,
      `${scenario.type} detail reload after save`
    );
    await waitForTabDirtyState(page, scenario.formId, false);
    await waitForInputValue(page, departmentTestId, "A187-DETAIL-2");
    await waitForInputValue(page, scenario.billNoTestId, scenario.billNo);
    await waitForInputValue(page, scenario.remarkTestId, expectedRemark);
    const afterSaveBillNo = await page.getByTestId(scenario.billNoTestId).inputValue();
    const afterSaveRemark = await page.getByTestId(scenario.remarkTestId).inputValue();
    const afterSaveDepartment = await page.getByTestId(departmentTestId).inputValue();

    await closeDocumentForm(page, scenario, index * 4 + 2);
    await openDetailFromList(page, scenario);
    await waitUntil(
      () => evidence.requests.detailGets.filter((item) => item.type === scenario.type).length === 3,
      10000,
      `${scenario.type} detail reload after reopen`
    );
    await waitUntil(
      () => evidence.requests.documentLocks.length === index * 4 + 3,
      10000,
      `${scenario.type} reopened document lock`
    );
    await waitForTabDirtyState(page, scenario.formId, false);
    await waitForInputValue(page, departmentTestId, "A187-DETAIL-3");
    await waitForInputValue(page, scenario.billNoTestId, scenario.billNo);
    await waitForInputValue(page, scenario.remarkTestId, expectedRemark);
    const afterReopenBillNo = await page.getByTestId(scenario.billNoTestId).inputValue();
    const afterReopenRemark = await page.getByTestId(scenario.remarkTestId).inputValue();
    const afterReopenDepartment = await page.getByTestId(departmentTestId).inputValue();

    const screenshot = `a187-standard-document-header-remark-${scenario.type}-${runShort}.png`;
    await page.screenshot({ path: path.join(screenshotDir, screenshot), fullPage: true });
    evidence.screenshots.push(`verification/playwright/${screenshot}`);
    await closeDocumentForm(page, scenario, index * 4 + 4);

    evidence.scenarios.push({
      type: scenario.type,
      formId: scenario.formId,
      listKey: scenario.listKey,
      billNo: scenario.billNo,
      expectedRemark,
      initial: { billNo: initialBillNo, remark: initialRemark, department: initialDepartment },
      afterSave: { billNo: afterSaveBillNo, remark: afterSaveRemark, department: afterSaveDepartment },
      afterReopen: { billNo: afterReopenBillNo, remark: afterReopenRemark, department: afterReopenDepartment },
      dirtyAfterInput: true,
      dirtyAfterSave: false,
      dirtyAfterReopen: false,
      targetedListGets: evidence.requests.listGets.filter((item) => item.type === scenario.type && item.keyword === scenario.billNo).length,
      observedRawListGets: evidence.requests.listGets.filter((item) => item.type === scenario.type).length,
      detailGets: evidence.requests.detailGets.filter((item) => item.type === scenario.type).length,
      draftPosts: evidence.requests.drafts.filter((item) => item.type === scenario.type).length,
      lockRequests: 4,
      screenshot: `verification/playwright/${screenshot}`
    });
  }

  const expectedDrafts = matrix.map((scenario) => [scenario.type, scenario.billNo, expectedRemarkByType[scenario.type]]);
  const actualDrafts = evidence.requests.drafts.map((item) => [item.type, item.payload.billNo, item.payload.remark]);
  assert(JSON.stringify(actualDrafts) === JSON.stringify(expectedDrafts), "six draft requests must preserve exact type, bill and remark", actualDrafts);
  assert(
    matrix.every((scenario) => evidence.requests.detailGets.filter((item) => item.type === scenario.type).length === 3),
    "each document must load detail exactly three times",
    evidence.requests.detailGets
  );
  assert(
    matrix.every((scenario) => evidence.requests.listGets.filter((item) => item.type === scenario.type && item.keyword === scenario.billNo).length === 2),
    "each document must use exactly two bill-number-targeted list queries",
    evidence.requests.listGets
  );
  const expectedLocks = matrix.flatMap((scenario) => [
    `POST /api/document-locks/${scenario.type}/${scenario.billNo}/acquire`,
    `DELETE /api/document-locks/${scenario.type}/${scenario.billNo}`,
    `POST /api/document-locks/${scenario.type}/${scenario.billNo}/acquire`,
    `DELETE /api/document-locks/${scenario.type}/${scenario.billNo}`
  ]);
  assert(
    JSON.stringify(evidence.requests.documentLocks) === JSON.stringify(expectedLocks),
    "document locks must acquire and release every exact document in order",
    evidence.requests.documentLocks
  );
  assert(evidence.requests.detailGets.length === 18, "six documents must issue 18 detail GETs", evidence.requests.detailGets);
  assert(evidence.requests.drafts.length === 6, "six documents must issue six draft POSTs", evidence.requests.drafts);
  assert(evidence.requests.documentLocks.length === 24, "six documents must issue 24 lock requests", evidence.requests.documentLocks);
  assert(evidence.requests.unexpectedWrites.length === 0, "no unapproved real write may escape the controlled browser script", evidence.requests.unexpectedWrites);
  assert(evidence.screenshots.length === 6, "each document must produce one visible Chromium screenshot", evidence.screenshots);
  evidence.checks = {
    exactDraftSequence: true,
    exactDetailCounts: true,
    exactLockSequence: true,
    targetedListCounts: true,
    failClosedWrites: true,
    scenarioCount: evidence.scenarios.length,
    totalDetailGets: evidence.requests.detailGets.length,
    totalDraftPosts: evidence.requests.drafts.length,
    totalLockRequests: evidence.requests.documentLocks.length,
    totalTargetedListGets: matrix.reduce(
      (total, scenario) => total + evidence.requests.listGets.filter(
        (item) => item.type === scenario.type && item.keyword === scenario.billNo
      ).length,
      0
    )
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
  throw new AggregateError([primaryError, closeError], "A187 header remark regression and browser cleanup both failed");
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
