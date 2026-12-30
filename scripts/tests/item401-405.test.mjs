import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const ROOT = process.cwd();
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

function loadDisplayLabels() {
  const src = read("frontend/src/components/list/displayLabels.ts")
    .replace(/export\s+const\s+/g, "const ")
    .replace(/export\s+function\s+/g, "function ")
    .replace(/:\s*Record<string,\s*Record<string,\s*string>>/g, "")
    .replace(/:\s*Record<[^>]+>/g, "")
    .replace(/:\s*keyof typeof auditLabels/g, "")
    .replace(/:\s*unknown/g, "")
    .replace(/:\s*string\s*\|\s*null\s*\|\s*undefined/g, "")
    .replace(/:\s*string/g, "")
    .replace(/moduleCode\?/g, "moduleCode");
  const mod = {};
  vm.runInNewContext(
    `${src}\nmod.auditLabels = auditLabels; mod.auditLabel = auditLabel; mod.moduleActionLabels = moduleActionLabels;`,
    { mod }
  );
  return mod;
}

test("displayLabels covers SECURITY module, all 118 item-405 action codes, and module-scoped resolution", () => {
  const { auditLabels, auditLabel } = loadDisplayLabels();
  assert.equal(auditLabel("module", "SECURITY"), "安全");
  assert.equal(auditLabel("action", "AUDIT_ISSUE", "OUTSOURCING"), "委外发料审核");
  assert.equal(auditLabel("action", "AUDIT_ISSUE", "PRODUCTION"), "领料审核");
  assert.equal(auditLabel("action", "REVERSE_ISSUE", "OUTSOURCING"), "委外发料反审核");
  assert.equal(auditLabel("action", "REVERSE_ISSUE", "PRODUCTION"), "领料反审核");

  const expected118 = [
    "WRITE_DENIED", "WRITE_FAILED",
    "UNCLOSE", "LINE_CLOSE", "LINE_UNCLOSE", "LINE_FREEZE", "LINE_UNFREEZE",
    "CREATE_MASTER_DATA", "PATCH_MASTER_DATA", "ENABLE_MASTER_DATA", "DISABLE_MASTER_DATA",
    "AUDIT_MASTER_DATA", "REVERSE_MASTER_DATA",
    "CREATE_MODEL", "UPDATE_MODEL", "MERGE_MODEL",
    "MANUAL", "ORDERS",
    "ENABLE_BOM", "DISABLE_BOM", "AUDIT_PLAN", "REVERSE_PLAN",
    "SAVE_MATERIAL_RETURN_DRAFT", "AUDIT_MATERIAL_RETURN", "REVERSE_MATERIAL_RETURN", "DELETE_MATERIAL_RETURN_DRAFT",
    "SAVE_MATERIAL_SCRAP_DRAFT", "DELETE_MATERIAL_SCRAP_DRAFT", "AUDIT_MATERIAL_SCRAP", "REVERSE_MATERIAL_SCRAP",
    "MATERIAL_SCRAP_STOCK_IN", "REVERSE_MATERIAL_SCRAP_STOCK_IN",
    "CMD_SAVE", "CMD_AUDIT", "CMD_REVERSE", "CMD_DELETE", "CMD_RED_REVERSE", "CMD_ISSUE", "CMD_COMPLETE",
    "CMD_TASKS", "CMD_PUSH_DOWN", "CMD_GENERATE_TASKS", "CMD_GENERATE_REQUISITION", "CMD_REPLENISH", "CMD_PUSH_PRODUCT_IN",
    "CMD_PUSH_MATERIAL_SCRAP", "CMD_STOCK_IN", "CMD_REVERSE_STOCK_IN",
    "CMD_CLOSE", "CMD_UNCLOSE", "CMD_FREEZE", "CMD_UNFREEZE", "CMD_VOID",
    "CMD_LINE_CLOSE", "CMD_LINE_UNCLOSE", "CMD_LINE_FREEZE", "CMD_LINE_UNFREEZE",
    "CMD_BATCH_AUDIT", "CMD_BATCH_REVERSE", "CMD_BATCH_CLOSE", "CMD_BATCH_UNCLOSE",
    "CMD_BATCH_FREEZE", "CMD_BATCH_UNFREEZE", "CMD_BATCH_VOID", "CMD_BATCH_DELETE", "RECEIPT_PART",
    "AUDIT_WORK_ORDER", "REVERSE_WORK_ORDER", "AUDIT_RECEIPT", "REVERSE_RECEIPT",
    "AUDIT_RETURN", "REVERSE_RETURN", "AUDIT_SCRAP", "REVERSE_SCRAP", "VOID_DRAFT",
    "WATCH", "UNWATCH", "TASK_CREATE", "TASK_READ", "TASK_COMPLETE", "TASK_CANCEL",
    "CATALOG_PROFILE", "CATALOG_PRICE", "CATALOG_PACKAGING", "INQUIRY_FEEDBACK", "INQUIRY_EXPORT",
    "PROSPECT_CREATE", "PROSPECT_EDIT", "PROSPECT_STATUS", "PROSPECT_PROMOTE", "CUSTOMER_CREATE",
    "SWITCH_ACCOUNT_SET", "LOGIN", "LOGIN_LOCKED", "LOGIN_REPLACED",
    "RESEND_NOTIFICATION", "SYNC_NOTIFICATION_RECEIPT", "RENAME_LOGIN", "DISCONNECT_USER",
    "CREATE_USER", "UPDATE_USER", "SAVE_USER_ACCOUNT_SETS", "RESET_PASSWORD",
    "HANDLE_PASSWORD_RESET_REQUEST", "UNLOCK_USER", "SEND_PASSWORD_RESET_NOTICE",
    "CREATE_DEPARTMENT", "UPDATE_DEPARTMENT", "LINK_EMPLOYEE_ACCOUNT",
    "UPDATE_ACCOUNT_SET_NAME", "ENABLE_ACCOUNT_SET", "DISABLE_ACCOUNT_SET", "REVIEW_INTERRUPTED_JOB",
    "CREATE_ACCOUNT_SET", "BACKUP_ACCOUNT_SET", "RESTORE_ACCOUNT_SET", "ARCHIVE_ACCOUNT_SET", "DELETE_ACCOUNT_SET"
  ];
  assert.equal(expected118.length, 118);
  const missing = expected118.filter((code) => !Object.prototype.hasOwnProperty.call(auditLabels.action, code));
  assert.deepEqual(missing, []);
  for (const code of expected118) {
    const label = auditLabel("action", code);
    assert.ok(label && !label.includes("未知"), `${code} -> ${label}`);
  }
  assert.equal(auditLabel("targetType", "inv_safety_stock_setting"), "安全库存设置");
});

test("salesReturn delete version, stock alert delete version, and document CSV UTF-8 BOM", () => {
  const docModule = read("frontend/src/modules/documents/useDocumentModule.ts");
  assert.match(docModule, /usesSalesVersion\s*=\s*\[[^\]]*"salesReturn"/);

  const listApi = read("frontend/src/services/listApi.ts");
  assert.match(listApi, /export interface StockAlertSetting[\s\S]*?version:\s*number/);
  assert.match(listApi, /deleteStockAlertSetting\(id:\s*string,\s*expectedVersion\?:\s*number\)/);
  assert.match(listApi, /expectedVersion=\$\{encodeURIComponent/);

  const dataList = read("frontend/src/components/DataListPage.vue");
  assert.match(dataList, /deleteStockAlertSetting\(target\.id,\s*target\.version\)/);

  assert.match(dataList, /id: before\?\.id, expectedVersion: before\?\.version/);
  const controller = read("backend/src/main/java/com/bld/erp/system/api/ListStubController.java");
  assert.match(controller, /if \(platformLog\) [\w.]+AccountTimeZone\.currentZone\(\);\s*if [^{]+\{\s*seedRowsProvider\.exportPlatform/);
  const docApi = read("frontend/src/services/documentApi.ts");
  assert.match(docApi, /downloadDocumentCsv[\s\S]*?data\.startsWith\("\\ufeff"\)\s*\?\s*data\s*:\s*`\\ufeff\$\{data\}`/);
});

test("clean tab return auto-refresh covers all source forms without overwriting dirty or locked snapshots", () => {
  const docModule = read("frontend/src/modules/documents/useDocumentModule.ts");
  for (const type of ["purchaseOrder", "salesOrder", "deliveryNotice", "salesOut", "purchaseIn", "productIn", "materialIssue"]) {
    assert.match(docModule, new RegExp(`"${type}"`), type);
  }
  assert.match(docModule, /activationRead\.run\(signal => fetchDocumentDetail\(refreshType, no, signal\)\)/);

  const outsourcing = read("frontend/src/modules/outsourcing/OutsourcingDocumentForm.vue");
  assert.doesNotMatch(outsourcing, /if \(props\.kind==="workOrder" && form\.billNo/);
  assert.match(outsourcing, /void refreshSourceBalance\(\);/);

  const plan = read("frontend/src/modules/production/production-plan/ProductionPlanForm.vue");
  assert.match(plan, /const planDetailRead = readScope\(\)/);
  assert.match(plan, /planDetailRead\.run\(signal => fetchProductionPlanDetail\(billNo, signal\)\)/);
  assert.match(plan, /if \(restored && form\.billNo && !props\.dirty[\s\S]*?void loadPlan\(form\.billNo, false, true\)/);

  const kit = read("frontend/src/modules/sales/kit-core/KitDesk.vue");
  assert.match(kit, /else if\(!dirty\.value && \(mode\.value!=="recipe" \|\| kit\.value\.version>0\)\) open\(mode\.value, kit\.value, warehouse\.value \|\| undefined\)/);

  const exportDoc = read("frontend/src/modules/sales/export-doc-core/ExportDocPage.vue");
  assert.match(exportDoc, /else if \(options\.value\) void search\(lastSourceQuery\)/);
  assert.match(exportDoc, /else if \(draft\.value\?\.saved && !locked\.value && !changed\.value\) void open\(draft\.value\.saved\.id\)/);

  const entryCols = read("frontend/src/components/entry-table/useEntryTableColumns.ts");
  assert.match(entryCols, /key:\s*"productCode"[^\n]*headerMinWidth:\s*108/);
  const tableCore = read("frontend/src/components/table/TableCore.vue");
  assert.match(tableCore, /if \(element\.clientWidth > 0\) availableWidth\.value = element\.clientWidth/);
  const picker = read("frontend/src/shared/ui-constitution/DualTrackMaterialPicker.vue");
  assert.match(picker, /\.uc-lookup\s*\{\s*display:\s*flex;\s*width:\s*100%;\s*min-width:\s*0;\s*\}/);
});

test("hot permission revocation converges ordinary docs, scrap confirm dialog, and quality spec editing", () => {
  const docModule = read("frontend/src/modules/documents/useDocumentModule.ts");
  assert.match(docModule, /canRead\.value && !canCreate\.value && hasUnsavedChanges\.value && !receipt\.writing\.value && !tabBusy/);

  const scrap = read("frontend/src/modules/production/material-scrap/useMaterialScrapDocument.ts");
  assert.match(scrap, /if \(pendingAction\.value && !pendingActionAllowed\(pendingAction\.value\)\) \{\s*cancelAction\(\);/);

  const quality = read("frontend/src/modules/quality/QualityWorkbench.vue");
  assert.match(quality, /watch\(canSpec, allowed => \{[\s\S]*?if \(!allowed && editing\.value && !writing\.value\)[\s\S]*?loadSpec\(published\)/);

  const plan = read("frontend/src/modules/production/production-plan/ProductionPlanForm.vue");
  assert.match(plan, /if \(!canCreate\.value && !saving\.value && !pushing\.value\)[\s\S]*?emit\("clearDirty"\)/);

  const task = read("frontend/src/modules/production/production-task/ProductionTaskForm.vue");
  assert.match(task, /if \(!canCreate\.value && !saving\.value && !pushing\.value && props\.dirty\)[\s\S]*?emit\("clearDirty"\)/);

  const req = read("frontend/src/modules/purchase/purchase-requisition/PurchaseRequisitionForm.vue");
  assert.match(req, /canRead\.value && !canCreate\.value && props\.dirty && !busy\.value[\s\S]*?emit\("clearDirty"\)/);
});

test("BOM forward query uses bomParent, old copy is fixed, and item-401 P2 UI fixes hold", () => {
  const bomQuery = read("frontend/src/modules/production/bom/BomQueryPage.vue");
  assert.match(bomQuery, /:product-selection="reverse \? 'inventory' : 'bomParent'"/);

  const bomForm = read("frontend/src/modules/production/bom/BomForm.vue");
  const planEntry = read("frontend/src/components/ProductionPlanEntryTable.vue");
  assert.doesNotMatch(bomForm, /可自制母件/);
  assert.doesNotMatch(planEntry, /可自制母件/);

  const shipmentModel = read("frontend/src/features/shipment-photo/model.ts");
  assert.match(shipmentModel, /BLOCKED:\s*'已拦截'/);

  const workspaceCss = read("frontend/src/styles/workspace.css");
  const panelZ = Number(workspaceCss.match(/\.command-panel\s*\{[^}]*z-index:\s*(\d+)/)?.[1]);
  assert.match(workspaceCss,/\.doc-toast\s*\{[^}]*z-index:\s*var\(--z-dropdown\)/);
  const toastZ = Number(read("frontend/src/styles/tokens.css").match(/--z-dropdown:\s*(\d+)/)?.[1]);
  assert.ok(panelZ > toastZ, `command-panel z-index (${panelZ}) must exceed doc-toast (${toastZ})`);

  const vendorPool = read("frontend/src/modules/outsourcing/VendorPool.vue");
  assert.match(vendorPool, /委外商在制物料台账\.csv/);
  assert.match(vendorPool, /委外毛坯退料单\.csv/);
  assert.match(vendorPool, /await fetch\(base\+paths\[view\.value\]\+"\/export\.csv\?"\+appliedFilters\.value/);
  assert.match(vendorPool, /response\.blob\(\)/);

  const importPage = read("frontend/src/modules/master-data/import/MasterDataImportPage.vue");
  assert.match(importPage, /是否通用/);
  assert.match(importPage, /适用分类编码/);
});

test("operation log targets from Java commands, master tables, lifecycle and catalog have Chinese labels", () => {
  const { auditLabels } = loadDisplayLabels();
  const dir = path.join(ROOT, "backend/src/main/java");
  const targets = new Set();
  for (const name of fs.readdirSync(dir, {recursive:true}).filter(n => n.endsWith(".java"))) {
    const source = fs.readFileSync(path.join(dir,name), "utf8");
    for (const pattern of [
      /OperationLogCommand\.(?:success|failure)\(\s*[^,]+,\s*[^,]+,\s*"(\w+)"/g,
      /audit\(logs,\s*"\w+",\s*"(\w+)"/g,
      /new BillLifecycleTarget\(\s*[^,]+,[^,]+,[^,]+,[^,]+,\s*"(\w+)"/g,
      /log\([^,]+,\s*"(sys_\w+)"/g
    ]) for (const match of source.matchAll(pattern)) targets.add(match[1]);
    if (name.endsWith("MasterDataController.java")) {
      for (const match of source.matchAll(/case "\w+" -> "(md_\w+)"/g)) targets.add(match[1]);
    }
    if (source.includes("OperationLogCommand.") || source.includes("BillLifecycleTarget"))
      for (const match of source.matchAll(/(?:BILL_TABLE|HEADER_TABLE|TABLE)\s*=\s*"(\w+)"/g)) targets.add(match[1]);
  }
  for (const key of ["md_unit","PRINT_TEMPLATE","http_endpoint","sales_catalog_profile","DOCUMENT_LOCK"]) assert.ok(targets.has(key),key);
  for (const key of targets) assert.match(auditLabels.targetType[key] ?? "", /\p{Script=Han}/u, key);
  assert.equal(auditLabels.action.OVERRIDE_DOCUMENT_LOCK,"强制解锁单据");
  assert.match(read("frontend/src/modules/system/operation-log/OperationLogDetailDrawer.vue"), /auditLabel\("action",detail\?\.action,detail\?\.module\)/);
});
