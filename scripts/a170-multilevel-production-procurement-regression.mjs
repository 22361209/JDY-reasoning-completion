#!/usr/bin/env node

import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import path from "node:path";
import { installApiSession, createIsolatedRoleSessionFixture } from "./helpers/regression-auth.mjs";
import { upsertMasterDataFixture } from "./helpers/master-data-actions.mjs";

const rootDir = path.resolve(import.meta.dirname, "..");
const verificationDir = path.join(rootDir, "verification");
const resultPath = path.join(verificationDir, "a170-multilevel-production-procurement-regression.json");
const apiBase = process.env.JDY_API_BASE || "http://127.0.0.1:8080";

const batch = new Date().toISOString().replace(/\D/g, "").slice(0, 14);
const billDate = new Date().toISOString().slice(0, 10);
const rootProduct = `A170-FG-ROOT-${batch}`;
const midProduct = `A170-SA-MID-${batch}`;
const purchaseOnlyRoot = `A170-FG-PUR-${batch}`;
const taskOnlyRoot = `A170-FG-TASK-${batch}`;
const warehouseRoot = `A170-FG-WH-${batch}`;
const inactiveWarehouseRoot = `A170-FG-IWH-${batch}`;
const staleRoot = `A170-FG-STALE-${batch}`;
const staleMid = `A170-SA-STALE-${batch}`;
const materialA = `A170-RM-A-${batch}`;
const materialB = `A170-RM-B-${batch}`;
const materialC = `A170-RM-C-${batch}`;
const warehouseMaterial = `A170-RM-WH-${batch}`;
const inactiveWarehouseMaterial = `A170-RM-IWH-${batch}`;
const staleMaterial = `A170-RM-STALE-${batch}`;
const rootBom = `BOM-A170-ROOT-${batch}`;
const midBom = `BOM-A170-MID-${batch}`;
const purchaseOnlyBom = `BOM-A170-PUR-${batch}`;
const taskOnlyBom = `BOM-A170-TASK-${batch}`;
const warehouseBom = `BOM-A170-WH-${batch}`;
const inactiveWarehouseBom = `BOM-A170-IWH-${batch}`;
const staleRootBom = `BOM-A170-STALE-ROOT-${batch}`;
const staleMidBomV1 = `BOM-A170-STALE-MID-V1-${batch}`;
const staleMidBomV2 = `BOM-A170-STALE-MID-V2-${batch}`;
const inactiveWarehouseCode = `A170-IWH-${batch}`;

const runId = randomUUID().replaceAll("-", "");
const artifactDir = path.join(verificationDir, "a210-r10", runId);
const durableResultPath = path.join(artifactDir, "result.json");
const sourcePaths = [
  "scripts/a170-multilevel-production-procurement-regression.mjs",
  "scripts/helpers/regression-auth.mjs",
  "scripts/helpers/master-data-actions.mjs"
];
const pendingRequests = new Set();
let acceptingRequests = true;
let warehouseActor = null;
let warehouseCookie = "";
let unknownWrite = false;
let phase = "setup";
let privateEvidenceDirectory = "";
const failures = [];
const result = {
  ok: false, runId, batch, startedAt: new Date().toISOString(), businessComplete: false,
  checks: {}, sourcePins: [], sourcePinsUnchanged: false,
  requests: { started: 0, completed: 0, rejected: 0, pending: 0 },
  warehouse: { creationAttempted: false, created: false, loginAttempted: false,
    loginReturned: false, permissionStatus: null },
  cleanup: { clientsDrained: false, logoutAttempted: false, loggedOut: false,
    fenceState: null, fenceActiveCount: null, identityCleanupAttempted: false,
    identityClosed: false, principalDeleted: false, runtimeAccessCleaned: false, errors: [], ok: false },
  limits: ["A170 retains its original run-prefixed synthetic public business fixtures. Role identity closure does not claim complete business restoration.",
    "No browser evidence is produced by this API-only script. Parent suite result is required for acceptance."]
};

function trackRequest(operation, mutates = false) {
  assert(acceptingRequests, "A170 refuses new business requests during cleanup");
  const promise = Promise.resolve().then(operation);
  pendingRequests.add(promise);
  result.requests.started++;
  promise.then(() => {
    pendingRequests.delete(promise);
    result.requests.completed++;
  }, () => {
    pendingRequests.delete(promise);
    result.requests.rejected++;
    if (mutates) unknownWrite = true;
  });
  return promise;
}

async function settlePendingRequests() {
  while (pendingRequests.size > 0) await Promise.allSettled([...pendingRequests]);
}

function recordFailure(error, failurePhase) {
  failures.push({ phase: failurePhase, error });
  return { phase: failurePhase, kind: error instanceof Error ? error.name : "Error" };
}

async function readSourcePins() {
  return Promise.all(sourcePaths.map(async (file) => ({
    path: file, sha256: createHash("sha256").update(await readFile(path.join(rootDir, file))).digest("hex")
  })));
}

function upsertFixture(options) {
  // The helper includes multiple writes and response bodies; a rejection can leave
  // a partially confirmed workflow, so preserve that uncertainty for the parent.
  return trackRequest(() => upsertMasterDataFixture(options), true);
}

async function checkWarehousePermission(requisitionNo) {
  phase = "warehouse-create";
  result.warehouse.creationAttempted = true;
  warehouseActor = createIsolatedRoleSessionFixture(apiBase, {
    label: "a170_warehouse", roleCode: "WAREHOUSE", expectedRole: "仓库员",
    accountSetCodes: ["BLD-TEST"], defaultAccountSetCode: "BLD-TEST",
    autoManageRequestFence: true, allowForcedRedisRelease: true
  });
  result.warehouse.created = true;
  result.warehouse.userId = warehouseActor.userId;
  result.warehouse.roleCode = warehouseActor.roleCode;
  phase = "warehouse-login";
  result.warehouse.loginAttempted = true;
  warehouseCookie = await warehouseActor.login("BLD-TEST");
  result.warehouse.loginReturned = true;
  phase = "warehouse-permission";
  const denied = await request(`/api/purchase-requisitions/${encodeURIComponent(requisitionNo)}`, {
    headers: { Cookie: warehouseCookie }
  });
  result.warehouse.permissionStatus = denied.response.status;
  assert(denied.response.status === 403, "warehouse role must not bypass purchase planning permission", denied.data);
}

async function closeWarehouseFixture() {
  acceptingRequests = false;
  await settlePendingRequests();
  result.cleanup.clientsDrained = pendingRequests.size === 0;
  if (!warehouseActor) {
    result.cleanup.ok = !result.warehouse.creationAttempted;
    return;
  }
  if (warehouseCookie) {
    result.cleanup.logoutAttempted = true;
    try { await warehouseActor.logout(warehouseCookie); result.cleanup.loggedOut = true; }
    catch (error) { result.cleanup.errors.push(recordFailure(error, "warehouse-logout")); }
  }
  let cleanupAllowed = true;
  try {
    const fence = await warehouseActor.closeAndDrainRequestFence();
    cleanupAllowed = false;
    result.cleanup.fenceState = fence.state;
    result.cleanup.fenceActiveCount = fence.activeCount;
    // An invalid returned receipt must not authorize identity deletion. If the
    // helper throws, its own cleanup still enforces/retries the close guard.
    cleanupAllowed = fence.activeCount === 0 && (fence.state === "CLOSED"
      || (!result.warehouse.loginReturned && fence.state === "UNMANAGED"));
    assert(cleanupAllowed, "A170 warehouse request fence did not close safely");
  } catch (error) { result.cleanup.errors.push(recordFailure(error, "warehouse-fence")); }
  if (cleanupAllowed) {
    result.cleanup.identityCleanupAttempted = true;
    try {
      const closed = await warehouseActor.cleanup({ allowForcedRedisRelease: true });
      result.cleanup.identityClosed = closed.closed === true;
      result.cleanup.principalDeleted = closed.principalDeleted === true;
      result.cleanup.runtimeAccessCleaned = closed.runtimeAccessCleaned === true;
      assert(result.cleanup.identityClosed && result.cleanup.principalDeleted && result.cleanup.runtimeAccessCleaned,
        "A170 warehouse identity cleanup did not complete");
    } catch (error) { result.cleanup.errors.push(recordFailure(error, "warehouse-identity")); }
  }
  result.cleanup.ok = result.cleanup.clientsDrained && result.cleanup.identityClosed
    && result.cleanup.principalDeleted && result.cleanup.runtimeAccessCleaned && result.cleanup.errors.length === 0;
}

function assert(condition, message, details = undefined) {
  if (!condition) {
    throw new Error(`${message}${details === undefined ? "" : `: ${JSON.stringify(details)}`}`);
  }
}

function numberOf(value) {
  const number = Number(value);
  assert(Number.isFinite(number), "expected finite number", value);
  return number;
}

function request(pathname, options = {}) {
  const method = options.method || "GET";
  return trackRequest(async () => {
    const response = await fetch(`${apiBase}${pathname}`, {
      method,
      headers: options.headers || (options.body === undefined ? undefined : { "Content-Type": "application/json" }),
      body: options.body === undefined ? undefined : JSON.stringify(options.body)
    });
    const text = await response.text();
    let data = {};
    try { data = text ? JSON.parse(text) : {}; }
    catch { data = { text }; }
    return { response, data, text };
  }, !["GET", "HEAD", "OPTIONS"].includes(method.toUpperCase()));
}

async function requireJson(pathname, options = {}) {
  const result = await request(pathname, options);
  if (!result.response.ok) {
    throw new Error(`${options.method || "GET"} ${pathname} failed ${result.response.status}: ${result.text}`);
  }
  return result.data;
}

async function upsertProduct(code, payload) {
  return upsertFixture({
    apiBase,
    type: "product",
    payload: { code, ...payload },
    audit: true
  });
}

async function saveAndAuditBom(code, productCode, lines) {
  const saved = await requireJson("/api/production/boms", {
    method: "POST",
    body: { code, productCode, qty: 1, lines }
  });
  await requireJson(`/api/production/boms/${encodeURIComponent(code)}/audit`, { method: "POST" });
  return saved;
}

async function listRows(listKey, keyword = "") {
  const query = new URLSearchParams({ keyword, page: "1", pageSize: "500", view: "header" });
  const result = await requireJson(`/api/lists/${listKey}?${query}`);
  return Array.isArray(result.rows) ? result.rows : [];
}

async function runBusinessScenario() {
  const session = await requireJson("/api/system/session");
  assert(session.tenant?.code === "BLD-TEST" && session.tenant?.schemaName === "public", "A170 may only write BLD-TEST/public", session.tenant);

  const commonFinishedProduct = {
    category: "成品总成",
    unit: "只",
    defaultWarehouseCode: "CK-002",
    defaultWorkshop: "HJ",
    isSale: "true",
    isInventory: "true",
    isProduce: "true",
    isPurchase: "false",
    taxRate: "13",
    status: "启用"
  };

  const rootRow = await upsertProduct(rootProduct, {
    ...commonFinishedProduct,
    name: "A170多层任务总成",
    spec: "A170 / 多层"
  });
  await upsertProduct(midProduct, {
    ...commonFinishedProduct,
    name: "A170自制中间件",
    spec: "A170 / 中间件",
    defaultWarehouseCode: "CK-003",
    defaultWorkshop: "CY"
  });
  const purchaseOnlyRow = await upsertProduct(purchaseOnlyRoot, {
    ...commonFinishedProduct,
    name: "A170仅采购下推总成",
    spec: "A170 / 仅采购"
  });
  const taskOnlyRow = await upsertProduct(taskOnlyRoot, {
    ...commonFinishedProduct,
    name: "A170仅根任务总成",
    spec: "A170 / 仅根任务"
  });
  const warehouseRootRow = await upsertProduct(warehouseRoot, {
    ...commonFinishedProduct,
    name: "A170仓库覆盖总成",
    spec: "A170 / 仓库覆盖"
  });
  const inactiveWarehouseRootRow = await upsertProduct(inactiveWarehouseRoot, {
    ...commonFinishedProduct,
    name: "A170失效发料仓总成",
    spec: "A170 / 失效发料仓"
  });
  const staleRootRow = await upsertProduct(staleRoot, {
    ...commonFinishedProduct,
    name: "A170失效子BOM总成",
    spec: "A170 / 失效子 BOM"
  });
  await upsertProduct(staleMid, {
    ...commonFinishedProduct,
    name: "A170失效子BOM中间件",
    spec: "A170 / 失效中间件",
    defaultWarehouseCode: "CK-003",
    defaultWorkshop: "CY"
  });

  await upsertProduct(materialA, {
    name: "A170默认供应商一零件",
    category: "零配件",
    unit: "件",
    spec: "A170 / A",
    defaultWarehouseCode: "CK-001",
    defaultSupplierCode: "GYS-001",
    isPurchase: "true",
    isInventory: "true",
    isProduce: "false",
    purchasePrice: "2.50",
    taxRate: "13",
    status: "启用"
  });
  await upsertProduct(materialB, {
    name: "A170待补供应商零件",
    category: "零配件",
    unit: "件",
    spec: "A170 / B",
    defaultWarehouseCode: "CK-004",
    defaultSupplierCode: "",
    isPurchase: "true",
    isInventory: "true",
    isProduce: "false",
    purchasePrice: "3.50",
    taxRate: "13",
    status: "启用"
  });
  await upsertProduct(materialC, {
    name: "A170可删除采购零件",
    category: "零配件",
    unit: "件",
    spec: "A170 / C",
    defaultWarehouseCode: "CK-002",
    defaultSupplierCode: "GYS-002",
    isPurchase: "true",
    isInventory: "true",
    isProduce: "false",
    purchasePrice: "4.50",
    taxRate: "13",
    status: "启用"
  });
  await upsertProduct(warehouseMaterial, {
    name: "A170仓库覆盖零件",
    category: "零配件",
    unit: "件",
    spec: "A170 / 仓库覆盖",
    defaultWarehouseCode: "CK-001",
    defaultSupplierCode: "GYS-001",
    isPurchase: "true",
    isInventory: "true",
    isProduce: "false",
    purchasePrice: "5.50",
    taxRate: "13",
    status: "启用"
  });
  await upsertProduct(inactiveWarehouseMaterial, {
    name: "A170失效发料仓零件",
    category: "零配件",
    unit: "件",
    spec: "A170 / 失效发料仓",
    defaultWarehouseCode: "CK-001",
    defaultSupplierCode: "GYS-001",
    isPurchase: "true",
    isInventory: "true",
    isProduce: "false",
    purchasePrice: "5.80",
    taxRate: "13",
    status: "启用"
  });
  await upsertProduct(staleMaterial, {
    name: "A170失效子BOM零件",
    category: "零配件",
    unit: "件",
    spec: "A170 / 失效子 BOM",
    defaultWarehouseCode: "CK-001",
    defaultSupplierCode: "GYS-001",
    isPurchase: "true",
    isInventory: "true",
    isProduce: "false",
    purchasePrice: "6.50",
    taxRate: "13",
    status: "启用"
  });

  await upsertFixture({
    apiBase,
    type: "warehouse",
    payload: {
      code: inactiveWarehouseCode,
      name: `A170失效发料仓${batch}`,
      warehouseType: "普通仓",
      stockPolicy: "不允许负库存",
      status: "启用",
      remark: "A170发料仓有效性回归"
    },
    audit: true
  });

  await saveAndAuditBom(midBom, midProduct, [
    { materialCode: materialA, qty: 2, issueWarehouseCode: "CK-001" },
    { materialCode: materialB, qty: 3, issueWarehouseCode: "CK-004" }
  ]);
  await saveAndAuditBom(rootBom, rootProduct, [
    { materialCode: midProduct, qty: 4, childBomCode: midBom, issueWarehouseCode: "CK-003" }
  ]);
  await saveAndAuditBom(purchaseOnlyBom, purchaseOnlyRoot, [
    { materialCode: materialC, qty: 1, issueWarehouseCode: "CK-002" }
  ]);
  await saveAndAuditBom(taskOnlyBom, taskOnlyRoot, [
    { materialCode: materialC, qty: 1, issueWarehouseCode: "CK-002" }
  ]);
  await saveAndAuditBom(warehouseBom, warehouseRoot, [
    { materialCode: warehouseMaterial, qty: 1, issueWarehouseCode: "CK-004" }
  ]);
  await saveAndAuditBom(inactiveWarehouseBom, inactiveWarehouseRoot, [
    { materialCode: inactiveWarehouseMaterial, qty: 1, issueWarehouseCode: inactiveWarehouseCode }
  ]);
  await saveAndAuditBom(staleMidBomV1, staleMid, [
    { materialCode: staleMaterial, qty: 1, issueWarehouseCode: "CK-001" }
  ]);
  await saveAndAuditBom(staleRootBom, staleRoot, [
    { materialCode: staleMid, qty: 1, childBomCode: staleMidBomV1, issueWarehouseCode: "CK-003" }
  ]);
  await saveAndAuditBom(staleMidBomV2, staleMid, [
    { materialCode: staleMaterial, qty: 2, issueWarehouseCode: "CK-001" }
  ]);

  const plan = await requireJson("/api/production/plans", {
    method: "POST",
    body: {
      sourceType: "SELF",
      lines: [
        {
          productId: rootRow.id,
          productCode: rootProduct,
          bomCode: rootBom,
          warehouseCode: "CK-002",
          departmentCode: "HJ",
          qty: 2,
          planDeliveryDate: billDate,
          expandMultilevelTasks: true,
          generatePurchaseRequisition: true
        },
        {
          productId: purchaseOnlyRow.id,
          productCode: purchaseOnlyRoot,
          bomCode: purchaseOnlyBom,
          warehouseCode: "CK-002",
          departmentCode: "HJ",
          qty: 5,
          planDeliveryDate: billDate,
          expandMultilevelTasks: false,
          generatePurchaseRequisition: true
        },
        {
          productId: taskOnlyRow.id,
          productCode: taskOnlyRoot,
          bomCode: taskOnlyBom,
          warehouseCode: "CK-002",
          departmentCode: "HJ",
          qty: 7,
          planDeliveryDate: billDate,
          expandMultilevelTasks: false,
          generatePurchaseRequisition: false
        }
      ]
    }
  });
  assert(plan.lines.length === 3, "one production plan must persist three models", plan.lines);
  assert(plan.lines[0].expandMultilevelTasks === true && plan.lines[0].generatePurchaseRequisition === true, "line one switches must persist", plan.lines[0]);
  assert(plan.lines[1].expandMultilevelTasks === false && plan.lines[1].generatePurchaseRequisition === true, "line two switches must persist independently", plan.lines[1]);
  assert(plan.lines[2].expandMultilevelTasks === false && plan.lines[2].generatePurchaseRequisition === false, "line three switches must persist independently", plan.lines[2]);
  await requireJson(`/api/production/plans/${encodeURIComponent(plan.billNo)}/audit`, { method: "POST" });

  const pushed = await requireJson(`/api/production/plans/${encodeURIComponent(plan.billNo)}/push-down`, { method: "POST" });
  assert(pushed.productionTasks?.length === 4, "three root tasks plus one selected BOM child task must be generated", pushed.productionTasks);
  const lineOneTasks = pushed.productionTasks.filter((task) => numberOf(task.planLineNo) === 1);
  const lineTwoTasks = pushed.productionTasks.filter((task) => numberOf(task.planLineNo) === 2);
  const lineThreeTasks = pushed.productionTasks.filter((task) => numberOf(task.planLineNo) === 3);
  assert(lineOneTasks.length === 2, "line one must expand to root and child task", lineOneTasks);
  assert(lineTwoTasks.length === 1 && lineThreeTasks.length === 1, "unchecked lines must create root tasks only", pushed.productionTasks);
  const rootTask = lineOneTasks.find((task) => task.sourceKind === "PLAN_ROOT");
  const childTask = lineOneTasks.find((task) => task.sourceKind === "BOM_CHILD");
  assert(rootTask && childTask && numberOf(childTask.sourceLevel) === 1, "child task must expose BOM source and level", lineOneTasks);
  const childTaskDetail = await requireJson(`/api/production/tasks/${encodeURIComponent(childTask.billNo)}`);
  assert(childTaskDetail.document.parentTaskNo === rootTask.billNo, "child task must point to its root parent task", childTaskDetail.document);
  assert(childTaskDetail.document.rootTaskNo === rootTask.billNo, "child task must preserve root task trace", childTaskDetail.document);

  assert(pushed.purchaseRequisitions?.length === 1, "all selected plan lines must generate one editable requisition", pushed.purchaseRequisitions);
  const requisitionNo = pushed.purchaseRequisitions[0].billNo;
  let requisition = await requireJson(`/api/purchase-requisitions/${encodeURIComponent(requisitionNo)}`);
  assert(requisition.document.status === "DRAFT" && requisition.lines.length === 3, "generated requisition must be draft with three selected demand lines", requisition);
  const lineA = requisition.lines.find((line) => line.productCode === materialA);
  const lineB = requisition.lines.find((line) => line.productCode === materialB);
  const lineC = requisition.lines.find((line) => line.productCode === materialC);
  assert(lineA?.supplierCode === "GYS-001" && numberOf(lineA.qty) === 16, "nested line A must default supplier and calculate 2*4*2", lineA);
  assert(!lineB?.supplierCode && numberOf(lineB?.qty) === 24, "nested line B must expose missing supplier and calculate 3*4*2", lineB);
  assert(lineC?.supplierCode === "GYS-002" && numberOf(lineC.qty) === 5, "line two purchase switch must create its own demand", lineC);

  requisition = await requireJson("/api/purchase-requisitions/draft", {
    method: "POST",
    body: {
      billNo: requisitionNo,
      version: numberOf(requisition.document.version),
      lines: [
        { id: lineA.id, qty: 15, supplierCode: "GYS-001" },
        { id: lineB.id, qty: 24, supplierCode: "" }
      ]
    }
  });
  assert(requisition.lines.length === 2, "draft save must allow deleting the selected C line", requisition.lines);
  assert(numberOf(requisition.lines.find((line) => line.productCode === materialA)?.qty) === 15, "draft save must allow changing line quantity", requisition.lines);
  await requireJson(`/api/purchase-requisitions/${encodeURIComponent(requisitionNo)}/audit`, { method: "POST" });

  const missingSupplierPush = await request(`/api/purchase-requisitions/${encodeURIComponent(requisitionNo)}/push-down`, { method: "POST" });
  assert(missingSupplierPush.response.status === 409, "missing line supplier must block purchase plan pushdown", missingSupplierPush.data);
  const missingMessage = String(missingSupplierPush.data.reason || missingSupplierPush.data.message || missingSupplierPush.text);
  assert(missingMessage.includes(materialB) && missingMessage.includes("供应商"), "missing supplier failure must identify the material line", missingMessage);

  requisition = await requireJson(`/api/purchase-requisitions/${encodeURIComponent(requisitionNo)}/reverse`, { method: "POST" });
  const revisedLines = requisition.lines.map((line) => ({
    id: line.id,
    qty: numberOf(line.qty),
    supplierCode: line.productCode === materialB ? "GYS-002" : line.supplierCode
  }));
  requisition = await requireJson("/api/purchase-requisitions/draft", {
    method: "POST",
    body: {
      billNo: requisitionNo,
      version: numberOf(requisition.document.version),
      lines: revisedLines
    }
  });
  assert(requisition.lines.find((line) => line.productCode === materialB)?.supplierCode === "GYS-002", "reversed draft must accept a replacement supplier", requisition.lines);
  await requireJson(`/api/purchase-requisitions/${encodeURIComponent(requisitionNo)}/audit`, { method: "POST" });
  let planned = await requireJson(`/api/purchase-requisitions/${encodeURIComponent(requisitionNo)}/push-down`, { method: "POST" });
  assert(planned.purchasePlans?.length === 2, "two line suppliers must generate two purchase plans", planned.purchasePlans);

  let purchasePlanDetails = await Promise.all(planned.purchasePlans.map((planRow) => (
    requireJson(`/api/purchase-plans/${encodeURIComponent(planRow.billNo)}`)
  )));
  let supplierOnePlan = purchasePlanDetails.find((detail) => detail.document.supplierCode === "GYS-001");
  let supplierTwoPlan = purchasePlanDetails.find((detail) => detail.document.supplierCode === "GYS-002");
  assert(supplierOnePlan?.document.status === "DRAFT" && numberOf(supplierOnePlan.document.totalQty) === 15, "supplier one plan must be a 15-unit draft", supplierOnePlan);
  assert(supplierTwoPlan?.document.status === "DRAFT" && numberOf(supplierTwoPlan.document.totalQty) === 24, "supplier two plan must be a 24-unit draft", supplierTwoPlan);

  const selectableDraftSupplierOne = await requireJson(`/api/purchase-orders/selectable-requisition-lines?supplierCode=${encodeURIComponent("GYS-001")}`);
  const selectableDraftSupplierTwo = await requireJson(`/api/purchase-orders/selectable-requisition-lines?supplierCode=${encodeURIComponent("GYS-002")}`);
  assert((selectableDraftSupplierOne.lines || []).some((line) => line.billNo === requisitionNo && numberOf(line.remainingQty) === 15), "draft plan must not occupy supplier-one requisition quantity", selectableDraftSupplierOne.lines);
  assert((selectableDraftSupplierTwo.lines || []).some((line) => line.billNo === requisitionNo && numberOf(line.remainingQty) === 24), "draft plan must not occupy supplier-two requisition quantity", selectableDraftSupplierTwo.lines);

  const deletedDraftPlanNo = supplierOnePlan.document.billNo;
  await requireJson(`/api/purchase-plans/${encodeURIComponent(deletedDraftPlanNo)}`, { method: "DELETE" });
  const partiallyRegenerated = await requireJson(`/api/purchase-requisitions/${encodeURIComponent(requisitionNo)}/push-down`, { method: "POST" });
  assert(partiallyRegenerated.purchasePlans?.length === 1
    && partiallyRegenerated.purchasePlans[0].supplierCode === "GYS-001"
    && numberOf(partiallyRegenerated.purchasePlans[0].totalQty) === 15,
  "deleting one supplier draft must regenerate only its uncovered source line", partiallyRegenerated.purchasePlans);
  const preservedSupplierTwoPlan = await requireJson(`/api/purchase-plans/${encodeURIComponent(supplierTwoPlan.document.billNo)}`);
  assert(preservedSupplierTwoPlan.document.status === "DRAFT" && numberOf(preservedSupplierTwoPlan.document.totalQty) === 24,
    "regenerating one supplier plan must preserve the other supplier draft", preservedSupplierTwoPlan.document);
  const regeneratedDraftPlanNo = partiallyRegenerated.purchasePlans[0].billNo;
  const reversedDraftRequisition = await requireJson(`/api/purchase-requisitions/${encodeURIComponent(requisitionNo)}/reverse`, { method: "POST" });
  assert(reversedDraftRequisition.document.status === "DRAFT", "draft purchase plans must not block requisition reverse", reversedDraftRequisition.document);
  const removedRegeneratedDraftPlan = await request(`/api/purchase-plans/${encodeURIComponent(regeneratedDraftPlanNo)}`);
  const removedPreservedDraftPlan = await request(`/api/purchase-plans/${encodeURIComponent(supplierTwoPlan.document.billNo)}`);
  assert(removedRegeneratedDraftPlan.response.status === 404 && removedPreservedDraftPlan.response.status === 404,
    "reversing a requisition must discard all remaining linked draft plans", {
      removedRegeneratedDraftPlan: removedRegeneratedDraftPlan.data,
      removedPreservedDraftPlan: removedPreservedDraftPlan.data
    });
  await requireJson(`/api/purchase-requisitions/${encodeURIComponent(requisitionNo)}/audit`, { method: "POST" });
  planned = await requireJson(`/api/purchase-requisitions/${encodeURIComponent(requisitionNo)}/push-down`, { method: "POST" });
  assert(planned.purchasePlans?.length === 2, "re-audited requisition must regenerate supplier-grouped draft plans", planned.purchasePlans);
  purchasePlanDetails = await Promise.all(planned.purchasePlans.map((planRow) => (
    requireJson(`/api/purchase-plans/${encodeURIComponent(planRow.billNo)}`)
  )));
  supplierOnePlan = purchasePlanDetails.find((detail) => detail.document.supplierCode === "GYS-001");
  supplierTwoPlan = purchasePlanDetails.find((detail) => detail.document.supplierCode === "GYS-002");

  const planOneNo = supplierOnePlan.document.billNo;
  const auditedPlan = await requireJson(`/api/purchase-plans/${encodeURIComponent(planOneNo)}/audit`, { method: "POST" });
  assert(auditedPlan.document.status === "AUDITED", "purchase plan must support audit", auditedPlan.document);
  const occupiedRequisition = await requireJson(`/api/purchase-requisitions/${encodeURIComponent(requisitionNo)}`);
  assert(numberOf(occupiedRequisition.lines.find((line) => line.productCode === materialA)?.plannedQty) === 15, "audited purchase plan must occupy its requisition line", occupiedRequisition.lines);
  const selectableAuditedSupplierOne = await requireJson(`/api/purchase-orders/selectable-requisition-lines?supplierCode=${encodeURIComponent("GYS-001")}`);
  const selectableAuditedSupplierTwo = await requireJson(`/api/purchase-orders/selectable-requisition-lines?supplierCode=${encodeURIComponent("GYS-002")}`);
  assert(!(selectableAuditedSupplierOne.lines || []).some((line) => line.billNo === requisitionNo), "audited purchase plan must block its requisition line from direct purchase order selection", selectableAuditedSupplierOne.lines);
  assert((selectableAuditedSupplierTwo.lines || []).some((line) => line.billNo === requisitionNo && numberOf(line.remainingQty) === 24), "other draft plans must remain non-occupying", selectableAuditedSupplierTwo.lines);
  const blockedRequisitionReverse = await request(`/api/purchase-requisitions/${encodeURIComponent(requisitionNo)}/reverse`, { method: "POST" });
  assert(blockedRequisitionReverse.response.status === 409, "audited purchase plan must block requisition reverse", blockedRequisitionReverse.data);
  const reversedPlan = await requireJson(`/api/purchase-plans/${encodeURIComponent(planOneNo)}/reverse`, { method: "POST" });
  assert(reversedPlan.document.status === "DRAFT", "purchase plan must support reverse audit", reversedPlan.document);
  const releasedRequisition = await requireJson(`/api/purchase-requisitions/${encodeURIComponent(requisitionNo)}`);
  assert(numberOf(releasedRequisition.lines.find((line) => line.productCode === materialA)?.plannedQty) === 0, "reversed purchase plan must release its requisition line", releasedRequisition.lines);
  const selectableReversedSupplierOne = await requireJson(`/api/purchase-orders/selectable-requisition-lines?supplierCode=${encodeURIComponent("GYS-001")}`);
  assert((selectableReversedSupplierOne.lines || []).some((line) => line.billNo === requisitionNo && numberOf(line.remainingQty) === 15), "reversed purchase plan must restore direct purchase order selection", selectableReversedSupplierOne.lines);

  const requisitionRows = await listRows("purchase-requisition-list", requisitionNo);
  assert(requisitionRows.length === 1 && numberOf(requisitionRows[0].lineCount) === 2, "requisition list must show one header row and current line count", requisitionRows);
  const purchasePlanRows = await listRows("purchase-plan-list", requisitionNo);
  assert(purchasePlanRows.length === 2, "purchase plan list must show both supplier-grouped plans", purchasePlanRows);
  const finalReversedRequisition = await requireJson(`/api/purchase-requisitions/${encodeURIComponent(requisitionNo)}/reverse`, { method: "POST" });
  assert(finalReversedRequisition.document.status === "DRAFT", "reversed purchase plans must leave the requisition reversible", finalReversedRequisition.document);

  const warehouseOverridePlan = await requireJson("/api/production/plans", {
    method: "POST",
    body: {
      sourceType: "SELF",
      lines: [{
        productId: warehouseRootRow.id,
        productCode: warehouseRoot,
        bomCode: warehouseBom,
        warehouseCode: "CK-002",
        departmentCode: "HJ",
        qty: 3,
        planDeliveryDate: billDate,
        expandMultilevelTasks: false,
        generatePurchaseRequisition: true
      }]
    }
  });
  await requireJson(`/api/production/plans/${encodeURIComponent(warehouseOverridePlan.billNo)}/audit`, { method: "POST" });
  const warehouseOverridePush = await requireJson(`/api/production/plans/${encodeURIComponent(warehouseOverridePlan.billNo)}/push-down`, { method: "POST" });
  assert(warehouseOverridePush.purchaseRequisitions?.length === 1, "warehouse override plan must create one requisition", warehouseOverridePush);
  const warehouseOverrideRequisition = await requireJson(`/api/purchase-requisitions/${encodeURIComponent(warehouseOverridePush.purchaseRequisitions[0].billNo)}`);
  const warehouseOverrideLine = warehouseOverrideRequisition.lines.find((line) => line.productCode === warehouseMaterial);
  assert(warehouseOverrideLine?.warehouseCode === "CK-004", "purchase demand must inherit the BOM issue warehouse instead of the material default warehouse", warehouseOverrideLine);

  const inactiveWarehousePlan = await requireJson("/api/production/plans", {
    method: "POST",
    body: {
      sourceType: "SELF",
      lines: [{
        productId: inactiveWarehouseRootRow.id,
        productCode: inactiveWarehouseRoot,
        bomCode: inactiveWarehouseBom,
        warehouseCode: "CK-002",
        departmentCode: "HJ",
        qty: 1,
        planDeliveryDate: billDate,
        expandMultilevelTasks: false,
        generatePurchaseRequisition: true
      }]
    }
  });
  await requireJson(`/api/production/plans/${encodeURIComponent(inactiveWarehousePlan.billNo)}/audit`, { method: "POST" });
  await requireJson(`/api/master-data/warehouse/${encodeURIComponent(inactiveWarehouseCode)}/status`, {
    method: "PATCH",
    body: { status: "禁用" }
  });
  const inactiveWarehousePush = await request(`/api/production/plans/${encodeURIComponent(inactiveWarehousePlan.billNo)}/push-down`, { method: "POST" });
  assert(inactiveWarehousePush.response.status === 409, "disabled BOM issue warehouse must block production-plan pushdown", inactiveWarehousePush.data);
  const inactiveWarehouseMessage = String(inactiveWarehousePush.data.reason || inactiveWarehousePush.data.message || inactiveWarehousePush.text);
  assert(inactiveWarehouseMessage.includes(inactiveWarehouseMaterial) && inactiveWarehouseMessage.includes("发料仓"),
    "disabled issue-warehouse failure must identify the affected material", inactiveWarehouseMessage);
  const inactiveWarehouseTasks = await listRows("production-task-list", inactiveWarehousePlan.billNo);
  const inactiveWarehouseRequisitions = await listRows("purchase-requisition-list", inactiveWarehousePlan.billNo);
  assert(!inactiveWarehouseTasks.some((row) => row.planNo === inactiveWarehousePlan.billNo),
    "failed warehouse validation must not persist production tasks", inactiveWarehouseTasks);
  assert(!inactiveWarehouseRequisitions.some((row) => row.sourcePlanNo === inactiveWarehousePlan.billNo),
    "failed warehouse validation must not persist purchase requisitions", inactiveWarehouseRequisitions);

  const staleChildPlan = await requireJson("/api/production/plans", {
    method: "POST",
    body: {
      sourceType: "SELF",
      lines: [{
        productId: staleRootRow.id,
        productCode: staleRoot,
        bomCode: staleRootBom,
        warehouseCode: "CK-002",
        departmentCode: "HJ",
        qty: 1,
        planDeliveryDate: billDate,
        expandMultilevelTasks: true,
        generatePurchaseRequisition: false
      }]
    }
  });
  await requireJson(`/api/production/plans/${encodeURIComponent(staleChildPlan.billNo)}/audit`, { method: "POST" });
  const staleChildPush = await request(`/api/production/plans/${encodeURIComponent(staleChildPlan.billNo)}/push-down`, { method: "POST" });
  assert(staleChildPush.response.status === 409, "superseded explicit child BOM must block multilevel pushdown", staleChildPush.data);
  assert(String(staleChildPush.data.reason || staleChildPush.data.message || staleChildPush.text).includes("缺少可用子 BOM"), "stale child BOM failure must identify unavailable child BOM", staleChildPush.data);

  await checkWarehousePermission(requisitionNo);

  return {
    batch,
    planNo: plan.billNo,
    productionTaskNos: pushed.productionTasks.map((task) => task.billNo),
    purchaseRequisitionNo: requisitionNo,
    purchasePlanNos: planned.purchasePlans.map((planRow) => planRow.billNo),
    checks: {
      perLineTaskSwitches: true,
      perLinePurchaseSwitches: true,
      nestedTaskTrace: true,
      nestedBomQuantities: true,
      defaultSupplier: true,
      removeLineAndEditQty: true,
      missingSupplierBlocked: true,
      supplierGroupedPlans: true,
      draftPlanDoesNotOccupy: true,
      singleSupplierDraftCanBeDeletedAndRegenerated: true,
      auditedPlanOccupiesAndReverseReleases: true,
      bomIssueWarehousePreserved: true,
      disabledIssueWarehouseRejectedAtomically: true,
      staleChildBomRejected: true,
      purchasePermissionFailClosed: true
    }
  };
}

async function executeRegression() {
  let artifactReady = false;
  try {
    await mkdir(path.dirname(artifactDir), { recursive: true });
    await mkdir(artifactDir, { mode: 0o700 });
    artifactReady = true;
    privateEvidenceDirectory = await mkdtemp(path.join(tmpdir(), "a210-r10-private-"));
    result.sourcePins = await readSourcePins();
    await installApiSession(apiBase);
    phase = "business";
    Object.assign(result, await runBusinessScenario());
    result.businessComplete = true;
  } catch (error) { recordFailure(error, phase); }
  finally {
    phase = "cleanup";
    try { await closeWarehouseFixture(); }
    catch (error) { recordFailure(error, "client-drain"); }
    try {
      assert(result.sourcePins.length === sourcePaths.length
        && JSON.stringify(await readSourcePins()) === JSON.stringify(result.sourcePins), "A170 source pins changed during execution");
      result.sourcePinsUnchanged = true;
    } catch (error) { recordFailure(error, "source-pins"); }
    result.requests.pending = pendingRequests.size;
    result.unknownWrite = unknownWrite;
    result.endedAt = new Date().toISOString();
    result.ok = failures.length === 0 && result.businessComplete && result.cleanup.ok
      && result.warehouse.loginReturned && result.warehouse.permissionStatus === 403
      && result.cleanup.fenceState === "CLOSED" && result.cleanup.fenceActiveCount === 0
      && !unknownWrite && result.requests.pending === 0;
    result.failures = failures.map(({ phase: failedPhase }) => ({ phase: failedPhase }));
    if (failures.length > 0 && privateEvidenceDirectory) {
      try {
        await writeFile(path.join(privateEvidenceDirectory, "failure.json"), JSON.stringify(failures.map(({ phase: failedPhase, error }) => ({
          phase: failedPhase, message: String(error?.message || error), stack: String(error?.stack || "")
        })), null, 2) + "\n", { flag: "wx", mode: 0o600 });
      } catch (error) { result.ok = false; result.failures.push({ phase: "private-evidence" }); }
    }
    result.privateEvidenceDirectory = privateEvidenceDirectory;
    const bytes = () => JSON.stringify(result, null, 2) + "\n";
    try {
      assert(artifactReady, "A170 durable evidence directory was not created");
      await writeFile(durableResultPath, bytes(), { flag: "wx", mode: 0o600 });
      await writeFile(resultPath, bytes(), { mode: 0o600 });
    } catch (error) {
      result.ok = false;
      result.failures.push({ phase: "result-persistence" });
      // This directory belongs only to the current run. Preserve a failed receipt
      // if the compatibility write failed after the durable receipt succeeded.
      if (artifactReady) {
        try { await writeFile(durableResultPath, bytes(), { mode: 0o600 }); } catch { /* Parent must reject missing evidence. */ }
      }
    }
  }
  console.log(JSON.stringify({ ok: result.ok, runId, businessComplete: result.businessComplete,
    checks: result.checks, requests: result.requests, unknownWrite, cleanup: result.cleanup,
    failures: result.failures, resultPath, durableResultPath, privateEvidenceDirectory }, null, 2));
  if (!result.ok) process.exitCode = 1;
}

await executeRegression();
