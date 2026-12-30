import type { TaskParent, parentPayload } from "../modules/production/multiparent/taskBinding";
import { useSessionStore } from "../stores/session";
import { productionResponse } from "./productionResponse";
import { productionAttempt } from "./productionRetry";
import { fetchListRows } from "./listApi";
import { exactSourceFilter, fetchSourceSelectorRows, type SourceSelectorColumnFilters } from "./sourceSelectorListApi";

export function resolveIssuePolicy(strategy: unknown, method: unknown): "ISSUE" | "COMMON" | "" {
  if (strategy != null && strategy !== "ISSUE" && strategy !== "COMMON") return "";
  if (method == null) return strategy ?? "ISSUE";
  if (typeof method !== "string") return "";
  const label = method.trim();
  const value = ["实领", "按单领料", "ISSUE"].includes(label) ? "ISSUE"
    : ["公用辅料", "COMMON"].includes(label) ? "COMMON" : "";
  return strategy == null || strategy === value ? value : "";
}

export interface ProductionWriteResult {
  accountConflict?: boolean;
  versionConflict?: boolean;
  ok: boolean;
  status: number;
  message: string;
  data?: Record<string, unknown>;
}

export interface BomPayload {
  id?: string;
  expectedRevision?: string;
  productCode: string;
  qty: number | string;
  bomCategory?: string;
  remark?: string;
  lines: Array<{
    materialCode: string;
    qty?: number | string;
    productQty?: number | string;
    materialQty?: number | string;
    unitQty?: number | string;
    issueStrategy?: string;
    issueWarehouseCode?: string;
    fixedLossQty?: number | string;
    lossRate?: number | string;
    childBomCode?: string;
    childBomId?: string;
    childBomVersionNo?: number;
    lineRemark?: string;
  }>;
}

export interface BomAuditConfirmation {
  confirmNewVersion?: boolean;
  latestBomCode?: string;
  latestVersionNo?: string | number;
}

export interface ProductionPlanPayload {
  planReason?: string;
  expectedVersion?: string | number;
  requestId?: string;
  billNo?: string;
  productCode?: string;
  bomCode?: string;
  warehouseCode?: string;
  qty?: string;
  sourceType?: string;
  departmentCode?: string;
  planDeliveryDate?: string;
  lines?: ProductionPlanLinePayload[];
}

export interface ProductionPlanLinePayload {
  sourceSalesOrderId?: string;
  sourceSalesOrderNo?: string;
  sourceSalesOrderLineId?: string;
  priority?: number;
  expectedBomVersion?: number;
  expectedBomId?: string;
  expectedBomRevision?: string;
  productId: string;
  productCode: string;
  bomCode?: string;
  warehouseCode?: string;
  qty: string;
  departmentCode?: string;
  planDeliveryDate?: string;
  expandMultilevelTasks?: boolean;
  generatePurchaseRequisition?: boolean;
  lineRemark?: string;
}


export interface ProductionTaskPayload {
  parentLines?: ReturnType<typeof parentPayload>;
  expectedBomId?: string;
  expectedBomVersion?: string | number;
  expectedBomRevision?: string;
  expectedVersion?: string | number;
  requestId?: string;
  draftId?: string;
  billNo?: string;
  planNo?: string;
  planLineNo?: number;
  bomCode?: string;
  warehouseCode?: string;
  qty?: string;
  productLineRemark?: string;
}

export interface SelectableProductionTaskLine {
  parentLineId?: string;
  parentLineNo?: number;
  warehouseName?: string;
  billNo?: string;
  planNo?: string;
  billDate?: string;
  department?: string;
  productId?: string;
  productCode?: string;
  productName?: string;
  spec?: string;
  unit?: string;
  warehouseCode?: string;
  bomCode?: string;
  bomVersionNo?: number | string;
  taskQty?: number | string;
  completedQty?: number | string;
  remainingProductQty?: number | string;
  issuedSets?: number | string;
  completableQty?: number | string;
  requiredQty?: number | string;
  issuedQty?: number | string;
  remainingQty?: number | string;
  productLineRemark?: string;
}

export interface MaterialIssuePreviewLine {
  materialLineId?: string;
  parentLineId?: string;
  parentLineNo?: number;
  issueStrategy?: string; // Read-only snapshots can contain retired strategies.
  issueMethod?: string;
  lineNo?: number | string;
  sourceLineNo?: number | string;
  productId?: string;
  productCode?: string;
  productName?: string;
  spec?: string;
  unit?: string;
  netWeight?: number | string;
  grossWeight?: number | string;
  warehouseCode?: string;
  remainingQty?: number | string;
  stockOnHand?: number | string;
  stockReserved?: number | string;
  stockAvailable?: number | string;
  stockInTransit?: number | string;
  qty?: number | string;
  lineRemark?: string;
}

export interface ProductionTaskQuantityChangeBlocker {
  documentType: "PRODUCTION_TASK" | "PURCHASE_REQUISITION";
  billNo: string;
  status: string;
  reason: string;
  sourceLineNo?: number | string;
}

export interface MaterialIssuePreview {
  parentLineId?: string;
  parentLineNo?: number;
  parentLines?: TaskParent[];
  document?: {
    id?: string;
    billNo?: string;
    sourceOrderNo?: string;
    planNo?: string;
    planLineNo?: number | string;
    sourceKind?: string;
    sourceLevel?: number | string;
    parentTaskNo?: string;
    rootTaskNo?: string;
    bomPath?: string;
    billDate?: string;
    department?: string;
    status?: string;
    closeStatus?: string;
    frozenStatus?: string;
    quantityChangeBlocked?: boolean;
    quantityChangeBlockers?: ProductionTaskQuantityChangeBlocker[];
  };
  productInfo?: {
    productCode?: string;
    productName?: string;
    spec?: string;
    unit?: string;
    warehouseCode?: string;
    taskQty?: number | string;
    remainingQty?: number | string;
    bomCode?: string;
    bomVersionNo?: number | string;
    productLineRemark?: string;
  };
  lines?: MaterialIssuePreviewLine[];
}

export interface MaterialScrapLine {
  sourceWarehouseName?: string;
  targetWarehouseName?: string;
  id?: string;
  lineNo?: number | string;
  sourceIssueLineId: string;
  productId?: string;
  productCode: string;
  productName: string;
  spec: string;
  unit: string;
  sourceWarehouseId?: string;
  sourceWarehouseCode: string;
  issueQty: number | string;
  availableScrapQty: number | string;
  scrapQty: number | string;
  scrapReason: string;
  reissueQty: number | string;
  isStockIn: boolean;
  targetWarehouseId?: string;
  targetWarehouseCode: string;
  stockInStatus: "NOT_REQUIRED" | "PENDING" | "STOCKED_IN" | "REVERSED" | string;
}

export interface MaterialScrapDocument {
  originalDate?:string; printCount?:number; createdByName?:string;
  parentLineId?: string;
  parentLineNo?: number;
  ownerName?: string; auditorName?: string;
  id?: string;
  billNo: string;
  billDate: string;
  businessType: "PRODUCTION_SCRAP" | string;
  sourceIssueId?: string;
  sourceIssueNo: string;
  workshopId?: string;
  workshopCode: string;
  workshopName: string;
  status: "PREVIEW" | "DRAFT" | "AUDITED" | "VOID" | string;
  closeStatus?: string;
  frozenStatus?: string;
  stockInStatus: "NOT_REQUIRED" | "PENDING" | "STOCKED_IN" | "REVERSED" | string;
  version?: number | string;
}

export interface MaterialScrapDetail {
  action?: string;
  document?: Partial<MaterialScrapDocument>;
  lines?: MaterialScrapLine[];
}

export interface MaterialScrapDraftPayload {
  parentLineId?: string;
  expectedVersion?: string | number;
  requestId?: string;
  billNo?: string;
  sourceIssueNo: string;
  billDate: string;
  businessType: "PRODUCTION_SCRAP";
  lines: Array<{
    sourceIssueLineId: string;
    scrapQty: number | string;
    scrapReason?: string;
    reissueQty: number | string;
    isStockIn: boolean;
    targetWarehouseCode?: string;
  }>;
}

export interface SelectableMaterialScrapSourceLine {
  parentLineNo?: number;
  id?: string;
  billNo?: string;
  billDate?: string;
  workshopCode?: string;
  workshopName?: string;
  sourceIssueLineId?: string;
  lineNo?: number | string;
  productId?: string;
  productCode?: string;
  productName?: string;
  spec?: string;
  unit?: string;
  sourceWarehouseCode?: string;
  issueQty?: number | string;
  availableScrapQty?: number | string;
}

export interface ProductionSourceSelectorQuery {
  terms?: string[];
  signal?: AbortSignal;
  keyword: string;
  columnFilters?: SourceSelectorColumnFilters;
}

async function requestJson(path: string, method: "GET" | "POST" | "DELETE", payload?: Record<string, unknown>, options?: {readOnly: true; signal?: AbortSignal; accountSetId?: string}): Promise<ProductionWriteResult> {
  try {
    const accountSetId = options?.accountSetId ?? useSessionStore().accountSetId.value;
    const attempt = !options?.readOnly && method !== "GET" && payload && !path.startsWith("/api/production/boms")
      ? await productionAttempt(path,payload) : undefined;
    const response = await fetch(path, {
      signal: method === "GET" || options?.readOnly
        ? options?.signal ?? AbortSignal.timeout(15_000) : undefined,
      method,
      headers: { "Content-Type": "application/json", "X-Account-Set-Id": accountSetId },
      body: payload == null ? undefined : JSON.stringify(attempt?.body ?? payload)
    });
    const result = await productionResponse(response,path);
    if (result.ok || (result.status >= 400 && result.status < 500)) attempt?.settle();
    return result;
  } catch {
    return {
      ok: false,
      status: 0,
      message: "网络异常，生产单据处理失败。"
    };
  }
}

export function replenishProductIn(billNo: string, lineId: string, expectedVersion: string, qty: string, reason: string) {
  return postJson(`/api/production/product-ins/${encodeURIComponent(billNo)}/lines/${encodeURIComponent(lineId)}/replenish`,
    { expectedVersion, qty, reason });
}

async function postJson(path: string, payload: Record<string, unknown>): Promise<ProductionWriteResult> {
  return requestJson(path, "POST", payload);
}

function compactPayload(payload: Record<string, unknown>) {
  return Object.fromEntries(
    Object.entries(payload).filter(([, value]) => value !== "" && value !== undefined && value !== null)
  );
}

export function saveBom(payload: BomPayload) {
  return postJson("/api/production/boms", compactPayload(payload as unknown as Record<string, unknown>));
}

export function fetchCurrentBom(productCode: string, signal?: AbortSignal, accountSetId?: string) {
  return requestJson(`/api/production/boms/current-lookup?productCode=${encodeURIComponent(productCode)}`, "GET", undefined, {readOnly:true, signal, accountSetId});
}

export function fetchTaskBomLines(id: string, signal: AbortSignal, accountSetId?: string) {
  return requestJson(`/api/production/boms/explosion?bomId=${encodeURIComponent(id)}&demandQty=1`, "GET", undefined, {readOnly:true, signal, accountSetId});
}

export function fetchBomDetail(id: string) {
  return requestJson(`/api/production/boms/${encodeURIComponent(id)}`, "GET");
}

export function fetchBomAuditPreview(id: string) {
  return requestJson(`/api/production/boms/${encodeURIComponent(id)}/audit-preview`, "GET");
}

export function auditBom(id: string, expectedRevision: string, confirmation: BomAuditConfirmation = {}) {
  return postJson(`/api/production/boms/${encodeURIComponent(id)}/audit`, { ...confirmation, expectedRevision });
}

export function reverseBom(id: string, expectedRevision: string) {
  return postJson(`/api/production/boms/${encodeURIComponent(id)}/reverse`, { expectedRevision });
}

export function setBomEnabled(id: string, expectedRevision: string, enabled: boolean) {
  return postJson(`/api/production/boms/${encodeURIComponent(id)}/${enabled ? "enable" : "disable"}`, { expectedRevision });
}

export function deleteBom(id: string, expectedRevision: string) {
  return requestJson(`/api/production/boms/${encodeURIComponent(id)}`, "DELETE", { expectedRevision });
}

export function createProductionPlan(payload: ProductionPlanPayload) {
  return postJson("/api/production/plans", compactPayload(payload as unknown as Record<string, unknown>));
}

export function fetchProductionPlanDetail(billNo: string, signal?: AbortSignal) {
  return requestJson(`/api/production/plans/${encodeURIComponent(billNo)}`, "GET", undefined, {readOnly:true,signal});
}

export function auditProductionPlan(billNo: string, expectedVersion?: string | number, operationReason?: string) {
  return postJson(`/api/production/plans/${encodeURIComponent(billNo)}/audit`, { expectedVersion, reason: operationReason });
}

export function deleteProductionDraft(kind: "plans" | "tasks", billNo: string, expectedVersion: string | number | undefined, reason: string) {
  return requestJson("/api/production/"+kind+"/"+encodeURIComponent(billNo), "DELETE", { expectedVersion, reason });
}

export function reverseProductionPlan(billNo: string, expectedVersion?: string | number, operationReason?: string) {
  return postJson(`/api/production/plans/${encodeURIComponent(billNo)}/reverse`, { expectedVersion, reason: operationReason });
}

export function pushDownProductionPlan(billNo: string, expectedVersion?: string | number, operationReason?: string) {
  return postJson(`/api/production/plans/${encodeURIComponent(billNo)}/push-down`, { expectedVersion, reason: operationReason });
}

export function pushDownMaterialIssueProductIn(billNo: string, expectedVersion?: string | number, operationReason?: string, moldNo?: string, parentLineId?: string) {
  return postJson(`/api/production/material-issues/${encodeURIComponent(billNo)}/push-product-in`, { expectedVersion, reason: operationReason, moldNo, parentLineId });
}

export function fetchMaterialScrapDetail(billNo: string, signal?: AbortSignal) {
  return requestJson(`/api/production/material-scraps/${encodeURIComponent(billNo)}`, "GET", undefined, {readOnly:true,signal});
}

export function fetchMaterialScrapPreview(issueBillNo: string, signal?: AbortSignal) {
  return requestJson(`/api/production/material-issues/${encodeURIComponent(issueBillNo)}/material-scrap-preview`, "GET", undefined, {readOnly:true,signal});
}

export function pushDownMaterialIssueScrap(issueBillNo: string, expectedVersion?: string | number, operationReason?: string, parentLineId?: string) {
  return postJson(`/api/production/material-issues/${encodeURIComponent(issueBillNo)}/push-material-scrap`, { expectedVersion, reason: operationReason, parentLineId });
}

export function saveMaterialScrapDraft(payload: MaterialScrapDraftPayload) {
  return postJson(
    "/api/production/material-scraps/draft",
    compactPayload(payload as unknown as Record<string, unknown>)
  );
}

export function auditMaterialScrap(billNo: string, expectedVersion?: string | number, operationReason?: string) {
  return postJson(`/api/production/material-scraps/${encodeURIComponent(billNo)}/audit`, { expectedVersion, reason: operationReason });
}

export function reverseMaterialScrap(billNo: string, expectedVersion?: string | number, operationReason?: string) {
  return postJson(`/api/production/material-scraps/${encodeURIComponent(billNo)}/reverse`, { expectedVersion, reason: operationReason });
}

export function deleteMaterialScrap(billNo: string, expectedVersion?: string | number, operationReason?: string) {
  return requestJson(`/api/production/material-scraps/${encodeURIComponent(billNo)}`, "DELETE", { expectedVersion, reason: operationReason });
}

export function stockInMaterialScrap(billNo: string, expectedVersion?: string | number, operationReason?: string) {
  return postJson(`/api/production/material-scraps/${encodeURIComponent(billNo)}/stock-in`, { expectedVersion, reason: operationReason });
}

export function reverseStockInMaterialScrap(billNo: string, expectedVersion?: string | number, operationReason?: string) {
  return postJson(`/api/production/material-scraps/${encodeURIComponent(billNo)}/reverse-stock-in`, { expectedVersion, reason: operationReason });
}

export function fetchMaterialIssuePreviewFromTask(taskBillNo: string, parentLineId?: string, signal?: AbortSignal) {
  const query = parentLineId ? `?parentLineId=${encodeURIComponent(parentLineId)}` : "";
  return requestJson(`/api/production/tasks/${encodeURIComponent(taskBillNo)}/material-issue-preview${query}`, "GET", undefined, {readOnly:true,signal});
}

export function pushDownProductionTaskMaterialIssue(taskBillNo: string, payload: {
  parentLineId?: string;
  billNo?: string; expectedVersion?: string; requestId?: string;
  issueType?: "MANUAL" | "SUPPLEMENT"; supplementReason?: string; approvedSupplementLimit?: string;
  lines?: Array<{sourceLineNo:number; productCode:string; unit:string; warehouseCode:string; qty:string; heatLotNo?:string}>;
} = {}) {
  return postJson(`/api/production/tasks/${encodeURIComponent(taskBillNo)}/issue`, compactPayload(payload));
}

export function fetchProductionTaskDetail(billNo: string, signal?: AbortSignal) {
  return requestJson(`/api/production/tasks/${encodeURIComponent(billNo)}`, "GET", undefined, {readOnly:true,signal});
}

export function auditProductionTask(billNo: string, expectedVersion?: string | number, operationReason?: string) {
  return postJson(`/api/production/tasks/${encodeURIComponent(billNo)}/audit`, { expectedVersion, reason: operationReason });
}

export function reverseProductionTask(billNo: string, expectedVersion?: string | number, operationReason?: string) {
  return postJson(`/api/production/tasks/${encodeURIComponent(billNo)}/reverse`, { expectedVersion, reason: operationReason });
}

export function lifecycleProductionTask(billNo: string, action: "close" | "unclose" | "freeze" | "unfreeze", reason: string, expectedVersion?: string | number, operationReason?: string) {
  return postJson(`/api/document-lifecycle/productionTask/${encodeURIComponent(billNo)}/${action}`, { reason, expectedVersion });
}

export function voidProductionTask(billNo: string, payload: { reason: string; username: string; password: string }, expectedVersion?: string | number, operationReason?: string) {
  return postJson(`/api/document-lifecycle/productionTask/${encodeURIComponent(billNo)}/void`, { ...payload, expectedVersion });
}

export async function createProductionTask(payload: ProductionTaskPayload): Promise<ProductionWriteResult> {
  const body = compactPayload(payload as unknown as Record<string, unknown>);
  if (Object.prototype.hasOwnProperty.call(payload, "productLineRemark")) {
    body.productLineRemark = payload.productLineRemark ?? null;
  }
  const planNo = typeof payload.planNo === "string" ? payload.planNo.trim() : "";
  if (planNo && !payload.billNo) {
    return postJson(`/api/production/plans/${encodeURIComponent(planNo)}/tasks`, body);
  }
  if (!payload.parentLines && !planNo && !payload.billNo && !body.expectedBomRevision) {
    const ref = await requestJson("/api/production/boms/task-reference?code=" + encodeURIComponent(payload.bomCode ?? ""), "GET");
    if (!ref.ok || !ref.data?.bomId) return { ...ref, ok: false, message: ref.message || "BOM 不存在或已停用" };
    body.expectedBomId = ref.data.bomId;
    body.expectedBomVersion = ref.data.versionNo;
    body.expectedBomRevision = ref.data.revision;
  }
  return postJson("/api/production/tasks", body);
}

export function fetchMaterialReturnPreview(sourceIssueNo: string, signal?: AbortSignal) {
  return requestJson("/api/production/material-returns/preview?sourceIssueNo=" + encodeURIComponent(sourceIssueNo), "GET", undefined, {readOnly:true,signal});
}

export async function fetchSelectableProductionTasks(query: ProductionSourceSelectorQuery) {
  const result = await fetchSourceSelectorRows({
    listKey: "production-task-source-selector",
    keyword: query.keyword, terms: query.terms,
    signal: query.signal, columnFilters: query.columnFilters,
    pageSize: 1000
  });
  return {
    ok: result.ok,
    message: result.message,
    data: result.rows as SelectableProductionTaskLine[]
  };
}

export async function fetchSelectableProductInTasks(query: ProductionSourceSelectorQuery) {
  const result = await fetchSourceSelectorRows({
    listKey: "product-in-task-source-selector",
    keyword: query.keyword, terms: query.terms,
    signal: query.signal, columnFilters: query.columnFilters,
    pageSize: 1000
  });
  return {
    ok: result.ok,
    message: result.message,
    data: result.rows as SelectableProductionTaskLine[]
  };
}

export async function fetchSelectableMaterialScrapSources(query: ProductionSourceSelectorQuery) {
  const result = await fetchSourceSelectorRows({
    listKey: "material-scrap-source-selector",
    keyword: query.keyword, terms: query.terms,
    signal: query.signal, columnFilters: query.columnFilters,
    pageSize: 1000
  });
  return {
    ok: result.ok,
    message: result.message,
    data: result.rows as SelectableMaterialScrapSourceLine[]
  };
}

export async function checkMaterialScrapPushEligibility(issueBillNo: string, signal?: AbortSignal) {
  const billNo = issueBillNo.trim();
  if (!billNo) {
    return { ok: true, message: "", eligible: false };
  }
  const result = await fetchListRows("material-scrap-source-selector", {
    keyword: "",
    page: 1,
    pageSize: 1,
    view: "detail",
    columnFilters: exactSourceFilter("billNo", billNo)
  }, {signal});
  const eligible = Boolean(
    result.ok
    && (result.data?.total ?? 0) > 0
    && result.data?.rows.some((row) => String(row.billNo ?? "") === billNo)
  );
  return {
    ok: result.ok,
    message: result.message,
    eligible
  };
}

export interface MaterialReturnQuantityFacts {
  taskQty?: number | string | null;
  completedQty?: number | string | null;
  taskNetIssuedQty?: number | string | null;
  minimumRetainedQty?: number | string | null;
  sourceRemainingQty?: number | string | null;
  taskReturnableQty?: number | string | null;
  remainingQty?: number | string | null;
  returnedQty?: number | string | null;
  issueQty?: number | string | null;
}

export interface SelectableMaterialReturnLine extends Omit<MaterialIssuePreviewLine, "remainingQty">, MaterialReturnQuantityFacts {
  id: string;
  billNo: string;
  taskNo: string;
  sourceIssueLineId: string;
  department?: string;
}

export async function fetchSelectableMaterialReturnSources(query: ProductionSourceSelectorQuery) {
  const result = await fetchSourceSelectorRows({
    listKey: "material-return-source-selector", keyword: query.keyword, terms: query.terms,
    signal: query.signal, columnFilters: query.columnFilters, pageSize: 1000
  });
  return { ok: result.ok, message: result.message, data: result.rows as unknown as SelectableMaterialReturnLine[] };
}

export function fetchPlanSalesSources(page: number, keyword: string, terms: string[] = []) {
  const params = new URLSearchParams({page:String(page)})
  if (!terms.length) params.set("keyword",keyword);
  for (const term of terms) params.append("terms", term);
  return requestJson("/api/production/plans/sales-sources?"+params,"GET");
}

export function previewPlanNetting(targetPlanId: string, releaseOverrides: Record<string,string>,signal?:AbortSignal) {
  return requestJson("/api/production/plans/netting-preview","POST",{targetPlanId,releaseOverrides},{readOnly:true,signal});
}

export function confirmProductionPlan(no:string,action:"tasks"|"requisition",body:Record<string,unknown>) {
  return postJson("/api/production/plans/"+encodeURIComponent(no)+"/generate-"+action,body);
}
