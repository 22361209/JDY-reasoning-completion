import { clientUuid } from "./clientUuid.ts";
import { isPrintLayoutV2, type PrintLayout as VersionedLayout } from "../modules/print/printLayout";
import {businessReason} from "../modules/workspace/assist";
import { printColumnLabel, type DisplayMode } from "../app/displayMode";
import { useSessionStore } from "../stores/session";
import { productionResponse } from "./productionResponse";
import { productionAttempt } from "./productionRetry";
import { fetchOutput } from "./tradeOutput";
import { parseTradeJson } from "./tradeJson";
interface ProductionFields {
  parentLineId?: string;
  parentLineNo?: number;
  issueType?: "MANUAL" | "SUPPLEMENT";
  supplementReason?: string;
  approvedSupplementLimit?: string;
  moldNo?: string;
}
interface DocumentDraftPayload extends ProductionFields {
  billNo: string;
  documentId?: string;
  version?: string;
  expectedAccountSetId?: string;
  sourceOrderNo?: string;
  partyCode: string;
  billDate: string;
  exchangeRate?: string;
  currency?: import("./partnerMaterialPriceApi").CurrencyCode;
  department: string;
  ownerName: string;
  remark?: string;
  validUntil?: string;
  lines: Array<import("../app/documentModel").SalesBinding & {
    lineId?: string;
    lineNo?: number;
    productId?: string;
    productCode: string;
    unit?: string;
    netWeight?: number | string;
    grossWeight?: number | string;
    warehouseCode: string;
    targetWarehouseCode?: string;
    sourceOrderNo?: string;
    sourceVersion?: string | number;
    sourceRequisitionLineId?: string;
    sourcePurchasePlanId?: string;
    sourcePurchasePlanLineId?: string;
    sourcePurchasePlanNo?: string;
    sourcePurchasePlanLineNo?: number;
    sourceDeliveryNoticeNo?: string;
    sourceDeliveryLineNo?: number;
    materialLineId?: string;
    sourceIssueLineId?: string;
	    sourceLineNo?: number;
	    customerMaterialCode?: string;
	    supplierMaterialCode?: string;
	    customerPoNo?: string;
	    customerOrderNo?: string;
	    qty: number | string;
    unitPrice: number | string | null;
    taxRate?: number | string;
    heatLotNo?: string;
    scrapQty?: string;
    scrapReason?: string;
    lineRemark?: string;
    planDeliveryDate?: string;
  }>;
}

const endpointByType = {
  salesOrder: "/api/sales-orders",
  salesQuote: "/api/sales-quotes",
  deliveryNotice: "/api/delivery-notices",
  purchaseOrder: "/api/purchase-orders",
  purchaseIn: "/api/purchase-ins",
  purchaseReturn: "/api/purchase-returns",
  salesReturn: "/api/sales-returns",
  productionTask: "/api/production/tasks",
  salesOut: "/api/sales-outs",
  materialIssue: "/api/production/material-issues",
  materialReturn: "/api/production/material-returns",
  materialScrap: "/api/production/material-scraps",
  productIn: "/api/production/product-ins",
  otherStockIn: "/api/other-stock-ins",
  otherStockOut: "/api/other-stock-outs",
  stockTransfer: "/api/stock-transfers",
  stockCount: "/api/stock-counts",
  stockCountGain: "/api/stock-count-gains",
  stockCountLoss: "/api/stock-count-losses",
} as const;

const detailEndpointByType = {
  salesOrder: "/api/sales-orders",
  salesQuote: "/api/sales-quotes",
  deliveryNotice: "/api/delivery-notices",
  purchaseOrder: "/api/purchase-orders",
  purchaseIn: "/api/purchase-ins",
  purchaseReturn: "/api/purchase-returns",
  salesReturn: "/api/sales-returns",
  salesOut: "/api/sales-outs",
  materialIssue: "/api/production/material-issues",
  materialReturn: "/api/production/material-returns",
  materialScrap: "/api/production/material-scraps",
  productIn: "/api/production/product-ins",
  otherStockIn: "/api/other-stock-ins",
  otherStockOut: "/api/other-stock-outs",
  stockTransfer: "/api/stock-transfers",
  stockCount: "/api/stock-counts",
  stockCountGain: "/api/stock-count-gains",
  stockCountLoss: "/api/stock-count-losses"
} as const;

const outputTypeByDocumentType = {
  salesOrder: "sales-order",
  salesQuote: "sales-quote",
  deliveryNotice: "delivery-notice",
  purchaseOrder: "purchase-order",
  purchaseIn: "purchase-in",
  purchaseReturn: "purchase-return",
  salesReturn: "sales-return",
  salesOut: "sales-out",
  materialIssue: "material-issue",
  materialReturn: "material-return",
  productIn: "product-in",
  otherStockIn: "other-stock-in",
  otherStockOut: "other-stock-out",
  stockTransfer: "stock-transfer",
  stockCountLoss: "stock-count-loss"
} as const;

export type DocumentType = keyof typeof endpointByType;
export function isRoutableDocument(type: string): type is RoutableDocumentType {
  return Object.prototype.hasOwnProperty.call(detailEndpointByType, type);
}
export type RoutableDocumentType = keyof typeof detailEndpointByType;
export type OpenableDocumentType = Exclude<RoutableDocumentType, "materialScrap">;
export type OutputDocumentType = keyof typeof outputTypeByDocumentType;

export interface DocumentLockState {
  mode: "editable" | "readonly" | "overridden" | string;
  locked: boolean;
  readOnly: boolean;
  holderName?: string;
  holderUsername?: string;
  expiresAt?: string;
  canOverride: boolean;
  overridden?: boolean;
}

export interface PrintLayoutField { key: string; label: string; visible: boolean }
export interface PrintLayout {
  schemaVersion: 1; documentType: string; codeMode: DisplayMode;
  page: { size: "A4" | "A5"; orientation: "PORTRAIT" | "LANDSCAPE"; marginMm: [number, number, number, number]; copies: number };
  header: { companyName: string; titleOverride: string; headerNote: string; showPrintTime: boolean; fields: PrintLayoutField[] };
  table: { repeatHead: boolean; columns: (PrintLayoutField & { widthPct: number; align: "left" | "center" | "right" })[] };
  summary: { visible: boolean; showInWords: boolean; fields: PrintLayoutField[] };
  signatures: { visible: boolean; showSeal: boolean; slots: (PrintLayoutField & { key: "maker" | "auditor" | "finance" | "warehouse" | "receiver" })[] };
  footer: { footerNote: string; showPageNumber: boolean };
}
export interface PrintRevision {
  revisionNo: number; status: "DRAFT" | "PUBLISHED"; changeSummary: string;
  createdBy: string; createdAt: string; publishedBy?: string; publishedAt?: string; schemaVersion: 1 | 2; layout?: VersionedLayout;
}
type PreviewOptions = { templateCode?: string; stage?: "published" | "draft"; roleCode?: string };
function queryString(params: Record<string,string | undefined>, prefix = "?") {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value !== undefined) query.set(key, value);
  return query.size ? prefix + query.toString() : "";
}
function printObject(value: unknown): value is Record<string,unknown> {
  return !!value && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype && Object.keys(value).length > 0;
}
// Normalize fresh response objects only. Never rewrite the outgoing draft or user-entered text.
function normalizePrintLabels(value: unknown, type: string) {
  if (!printObject(value)) return;
  const layout = value.editLayout ?? value.layout;
  const columns = printObject(layout) && printObject(layout.table) ? layout.table.columns : value.lineColumns;
  if (!Array.isArray(columns)) return;
  for (const column of columns) {
    if (printObject(column) && typeof column.key === "string" && typeof column.label === "string")
      column.label = printColumnLabel(type, column.key, column.label);
  }
}
function validTemplate(value: unknown) {
  if (!printObject(value) || typeof value.documentType !== "string" || typeof value.templateCode !== "string") return false;
  const layout = value.editLayout;
  if (printObject(layout) && layout.schemaVersion===2) return isPrintLayoutV2(layout);
  return layout === undefined || (printObject(layout) && layout.schemaVersion===1 && printObject(layout.header) && printObject(layout.footer)
    && printObject(layout.signatures) && printObject(layout.page) && Array.isArray(layout.page.marginMm)
    && layout.page.marginMm.length === 4);
}
async function templateRequest<T>(type: string, path: string, method: string, body?: unknown, signal?: AbortSignal) {
  if (method==="PUT" && printObject(body) && printObject(body.layout) && body.layout.schemaVersion===2
      && (!isPrintLayoutV2(body.layout) || body.layout.documentType!==type)) {
    return {ok:false,status:400,versionConflict:false,accountConflict:false,message:"新版打印模板版式不合法，请检查后保存。",data:undefined};
  }
  const url = "/api/documents/" + encodeURIComponent(type) + "/" + path;
  const result = await callDocument(url, method, body, signal, useSessionStore().accountSetId.value);
  const data = result.data;
  const valid = path.split("?")[0].endsWith("/revisions") ? Array.isArray(data) && data.every(printObject)
    : path.endsWith("/archive") ? printObject(data) && data.archived===true && validTemplate(data)
    : path.startsWith("print-sample-data") ? printObject(data) : validTemplate(data);
  if (result.ok && !valid) return { ...result, ok: false, message: "打印模板响应格式异常。", data: undefined };
  if (result.ok) for (const item of Array.isArray(data) ? data : [data]) normalizePrintLabels(item, type);
  return { ...result, data: result.ok ? data as T : undefined };
}
export function clonePrintTemplate(type: string, body: { templateCode: string; sourceTemplateCode: string; templateName: string; roleCode?: string }, signal?: AbortSignal) {
  return templateRequest<PrintTemplateConfig>(type, "print-templates/clone", "POST", body, signal);
}
export function savePrintDraft(type: string, code: string, body: { expectedVersion: number; layout: VersionedLayout; templateName?: string; roleCode?: string }, signal?: AbortSignal) {
  return templateRequest<PrintTemplateConfig>(type, "print-templates/" + encodeURIComponent(code) + "/draft", "PUT", body, signal);
}
export function renamePrintTemplate(type:string, code:string, body:{expectedVersion:number;templateName:string},signal?:AbortSignal) {
  return templateRequest<PrintTemplateConfig>(type,"print-templates/"+encodeURIComponent(code)+"/rename","POST",body,signal);
}
export function archivePrintTemplate(type:string, code:string, body:{expectedVersion:number},signal?:AbortSignal) {
  return templateRequest<{documentType:string;templateCode:string;archived:true}>(type,"print-templates/"+encodeURIComponent(code)+"/archive","POST",body,signal);
}
export function publishPrintTemplate(type: string, code: string, body: { expectedVersion: number; setAsDefault: boolean; changeSummary?: string }, signal?: AbortSignal) {
  return templateRequest<PrintTemplateConfig>(type, "print-templates/" + encodeURIComponent(code) + "/publish", "POST", body, signal);
}
export function setPrintDefault(type: string, body: { templateCode: string; roleCode?: string; expectedVersion?: number }, signal?: AbortSignal) {
  return templateRequest<PrintTemplateConfig>(type, "print-templates/default", "POST", body, signal);
}
export function printRevisions(type: string, code: string, revisionNo?: number, signal?: AbortSignal) {
  return templateRequest<PrintRevision[]>(type, "print-templates/" + encodeURIComponent(code) + "/revisions" +
    (revisionNo === undefined ? "" : "?revisionNo=" + encodeURIComponent(String(revisionNo))), "GET", undefined, signal);
}
export function getPrintSampleData(type: string, options: PreviewOptions & { displayMode?: DisplayMode }, signal?: AbortSignal) {
  return templateRequest<PrintData>(type, "print-sample-data" + queryString(options), "GET", undefined, signal);
}

export interface PrintTemplateConfig {
  printedAt?: string;
  version?: number; isBuiltin?: boolean; hasDraft?: boolean; effective?: boolean;
  publishedRevisionNo?: number; draftRevisionNo?: number; editLayout?: VersionedLayout; publicBaseUrl?: string;
  documentType: string;
  documentTitle: string;
  templateCode: string;
  templateName: string;
  roleCode?: string;
  companyName: string;
  headerNote: string;
  footerNote: string;
  showSignature: boolean;
  showSeal: boolean;
  isDefault: boolean;
  paperSize: string;
  pageOrientation: string;
  marginTopMm: string;
  marginRightMm: string;
  marginBottomMm: string;
  marginLeftMm: string;
  copyCount: number;
  enabled: boolean;
}

export interface DownstreamDocumentRef {
  billNo: string;
  type: OpenableDocumentType;
  typeLabel?: string;
  status?: string;
  billDate?: string;
  sourceLineNo?: number | string;
  downstreamLineNo?: number | string;
  qty?: number | string;
  amount?: number | string;
  riskLevel?: string;
  reverseImpact?: string;
  redReverseImpact?: string;
}

export interface DocumentDetail {
  action?: string;
  document: ProductionFields & {
    packingStatus?: string;
    totalCartons?: number;
    pickingQty?: string | number;
    packedQty?: string | number;
    id?: string;
    billNo: string;
    version?: string | number;
    expectedAccountSetId?: string;
    hasDownstream?: boolean;
    sourceOrderNo?: string;
    sourceIssueNo?: string;
    businessType?: string;
    workshopId?: string;
    workshopCode?: string;
    workshopName?: string;
    stockInStatus?: string;
    customerCode?: string;
    supplierCode?: string;
    customer?: string;
    supplier?: string;
    billDate: string;
    exchangeRate?: string;
    fxStatus?: string;
    currency?: string;
    department?: string;
    ownerName?: string;
    createdByName?: string;
    partyId?: string;
    printCount?: number;
    remark?: string;
    status: string;
    closeStatus?: string;
    closeMode?: string | null;
    frozenStatus?: string;
    redReverseBillNo?: string;
    redSourceBillNo?: string;
    enabled?: boolean;
    validUntil?: string;
    totalAmount?: number | string;
  };
  productInfo?: {
    currentProductName?: string;
    warehouseName?: string;
    currentWarehouseName?: string;
    productCode?: string;
    productName?: string;
    spec?: string;
    unit?: string;
    warehouseCode?: string;
    taskQty?: number | string;
    remainingQty?: number | string;
    bomCode?: string;
    bomVersionNo?: number | string;
  };
  lines: Array<import("../app/documentModel").SalesBinding & {
    lineId?: string;
    baselineStatus?: StockCountBaselineStatus;
    baselineCapturedAt?: string | null;
    lineNo?: number | string;
    sourceOrderNo?: string;
    sourceOutNo?: string;
    sourceDocNo?: string;
    sourceLineId?: string;
    sourceLineNo?: number | string;
    sourceVersion?: string | number;
    sourceRequisitionLineId?: string;
    sourcePurchasePlanId?: string;
    sourcePurchasePlanLineId?: string;
    sourcePurchasePlanNo?: string;
    sourcePurchasePlanLineNo?: number | string;
    sourceDeliveryNoticeNo?: string;
    sourceDeliveryLineNo?: number | string;
    customerMaterialCode?: string;
    supplierMaterialCode?: string;
    customerPoNo?: string;
    customerOrderNo?: string;
    productId?: string;
    productCode?: string;
    productName?: string;
    spec?: string;
    unit?: string;
    netWeight?: number | string;
    grossWeight?: number | string;
    warehouseCode?: string;
    targetWarehouseCode?: string;
    qty?: number | string;
    receivedQty?: number | string;
    overReceivedQty?: number | string;
    receivableWithTolerance?: number | string;
    grossReceivedQty?: number | string;
    netReceivedQty?: number | string;
    pendingReviewQty?: number | string;
    shippedQty?: number | string;
    remainingQty?: number | string;
    availableNoticeQty?: number | string;
    sourceFrozen?: boolean;
    lineCloseStatus?: string;
    lineFrozenStatus?: string;
    unitPrice?: number | string;
    amount?: number | string;
    taxInclusiveUnitPrice?: number | string;
    taxRate?: number | string;
    taxAmount?: number | string;
    priceTaxTotal?: number | string;
    systemQty?: number | string;
    diffQty?: number | string;
    heatLotNo?: string;
    lineRemark?: string;
    planDeliveryDate?: string;
    downstreamDocs?: DownstreamDocumentRef[];
    stockOnHand?: number | string;
    stockReserved?: number | string;
    stockAvailable?: number | string;
    stockInTransit?: number | string;
    materialLineId?: string;
    sourceIssueLineId?: string;
    sourceWarehouseId?: string;
    sourceWarehouseCode?: string;
    issueQty?: number | string | null;
    taskQty?: number | string | null;
    completedQty?: number | string | null;
    taskNetIssuedQty?: number | string | null;
    minimumRetainedQty?: number | string | null;
    sourceRemainingQty?: number | string | null;
    taskReturnableQty?: number | string | null;
    returnedQty?: number | string | null;
    availableScrapQty?: number | string;
    isFinalScrapOutput?: boolean;
    replenishedQty?: string;
    remainingReplenishQty?: string;
    scrapQty?: number | string;
    scrapReason?: string;
    reissueQty?: number | string;
    isStockIn?: boolean;
    targetWarehouseId?: string;
    stockInStatus?: string;
  }>;
}

export interface SalesUnitPriceQuote {
  customerCode: string;
  productCode: string;
  unitPrice: number | string;
  source: "salesOrder" | "salesOut" | "productDefault" | "zero" | string;
  sourceBillNo?: string;
}

export interface SalesUnitPriceSource {
  value: number | string | null;
  available: boolean;
  label: string;
  sourceBillNo?: string;
}

export interface SalesUnitPriceSourcesByProduct {
  targetPriceDifference?: string | number;
  productCode: string;
  defaultPrice?: SalesUnitPriceSource;
  quotePrice?: SalesUnitPriceSource;
  recentPrice?: SalesUnitPriceSource;
  historyMaxPrice?: SalesUnitPriceSource;
  historyMinPrice?: SalesUnitPriceSource;
  historyAvgPrice?: SalesUnitPriceSource;
  costPrice?: SalesUnitPriceSource;
}

export interface SalesUnitPriceSourcesResponse {
  customerCode: string;
  products: Record<string, SalesUnitPriceSourcesByProduct>;
}

export interface StockCountBookQuantity {
  productId: string;
  productCode: string;
  warehouseCode: string;
  candidate?: StockCountRecountCandidate;
  bookQuantity: number | string;
  lineId?: string;
  baselineStatus?: StockCountBaselineStatus;
  capturedAt?: string | null;
}

export type StockCountBaselineStatus = "CURRENT" | "CHANGED" | "UNKNOWN";

export interface StockCountMutationRequest {
  documentId: string;
  version: string;
  expectedAccountSetId: string;
}

export interface StockCountRecountCandidate {
  inventoryScopeId: string;
  balanceId: string | null;
  balanceVersion: string | null;
  systemQty: string;
  state: "PRESENT" | "ABSENT";
}

export interface StockCountRecountPreview extends StockCountMutationRequest {
  billNo: string;
  lines: Array<{
    lineId: string;
    productId: string;
    productCode: string;
    productName: string;
    warehouseId: string;
    warehouseCode: string;
    oldSystemQty: number | string;
    oldCountedQty: number | string;
    oldDiffQty: number | string;
    oldBaselineStatus: StockCountBaselineStatus;
    oldCapturedAt: string | null;
    candidate: StockCountRecountCandidate;
  }>;
}

export async function previewStockCountRecount(billNo: string, payload: StockCountMutationRequest, signal?: AbortSignal) {
  const result = await callDocument(`/api/stock-counts/${encodeURIComponent(billNo)}/recount-preview`, "POST", payload, signal, payload.expectedAccountSetId);
  return { ...result, data: result.data as StockCountRecountPreview | undefined };
}

export async function submitStockCountRecount(billNo: string, payload: StockCountMutationRequest & {
  lines: Array<{ lineId: string; candidate: StockCountRecountCandidate; countedQty: string }>;
}) {
  return callDocument(`/api/stock-counts/${encodeURIComponent(billNo)}/recount`, "POST", payload);
}

export interface PurchaseDraftRetry {
  pending?: { fingerprint: string; requestId: string };
}

export async function saveDocumentDraft(type: DocumentType, payload: DocumentDraftPayload, retry?: PurchaseDraftRetry) {
  const body = toBackendPayload(type, payload);
  const url = `${endpointByType[type]}/draft`;
  if (!type.startsWith("purchase")) return callDocument(url, "POST", body);

  const fingerprint = JSON.stringify([type, body]);
  // An unacknowledged create may already exist. Let the server reject changed content on the same key.
  const pending = retry?.pending;
  const requestId = pending && (!payload.billNo || pending.fingerprint === fingerprint)
    ? pending.requestId : purchaseRequestId();
  const intent = { fingerprint, requestId };
  if (retry) retry.pending = intent;
  const result = await callDocument(url, "POST", { ...body, requestId: intent.requestId });
  // A successful response only settles the attempt once the current form consumes it.
  if (retry?.pending === intent && result.status >= 400 && result.status < 500 && result.status !== 408) {
    retry.pending = undefined;
  }
  return result;
}

export function purchaseRequestId() {
  return clientUuid();
}

export async function fetchSalesUnitPriceQuote(customerCode: string, productCode: string): Promise<{ ok: boolean; message: string; data?: SalesUnitPriceQuote }> {
  const search = new URLSearchParams({ customerCode, productCode });
  const result = await callDocument(`/api/sales-prices/unit-price?${search.toString()}`, "GET");
  if (!result.ok || !result.data) {
    return { ok: false, message: result.message || "销售价格查询失败。" };
  }
  return { ok: true, message: "", data: result.data as SalesUnitPriceQuote };
}

export async function fetchSalesUnitPriceSources(customerCode: string, productCodes: string[]): Promise<{ ok: boolean; message: string; data?: SalesUnitPriceSourcesResponse }> {
  const uniqueCodes = Array.from(new Set(productCodes.map((code) => code.trim()).filter(Boolean)));
  if (!customerCode.trim() || uniqueCodes.length === 0) {
    return { ok: false, message: "请先选择客户和商品。" };
  }
  const search = new URLSearchParams({ customerCode, productCodes: uniqueCodes.join(",") });
  const result = await callDocument(`/api/sales-prices/unit-price-sources?${search.toString()}`, "GET");
  if (!result.ok || !result.data) {
    return { ok: false, message: result.message || "销售价格来源查询失败。" };
  }
  return { ok: true, message: "", data: result.data as SalesUnitPriceSourcesResponse };
}

export async function fetchStockCountBookQuantity(
  productId: string | undefined,
  productCode: string,
  warehouseCode: string,
  billNo?: string
): Promise<{ ok: boolean; message: string; data?: StockCountBookQuantity }> {
  if (!productCode.trim() || !warehouseCode.trim()) {
    return { ok: false, message: "请先选择商品和仓库。" };
  }
  const search = new URLSearchParams({ productCode: productCode.trim(), warehouseCode: warehouseCode.trim() });
  if (productId?.trim()) {
    search.set("productId", productId.trim());
  }
  if (billNo?.trim()) {
    search.set("billNo", billNo.trim());
  }
  const result = await callDocument(`/api/stock-counts/book-quantity?${search.toString()}`, "GET");
  if (!result.ok || !result.data) {
    return { ok: false, message: result.message || "盘点账面数量查询失败。" };
  }
  return { ok: true, message: "", data: result.data as StockCountBookQuantity };
}

export type LifecycleMutation = StockCountMutationRequest | { expectedVersion: string; documentId?: string; expectedAccountSetId?: string; lineId?: string; reason?: string };

export async function auditDocument(type: DocumentType, billNo: string, mutation?: LifecycleMutation, account?:string) {
  return callDocument(`${endpointByType[type]}/${encodeURIComponent(billNo)}/audit`, "POST", mutation, undefined, account);
}

export async function fetchDocumentDetail(type: RoutableDocumentType, billNo: string, signal?: AbortSignal): Promise<{ ok: boolean; message: string; data?: DocumentDetail }> {
  const result = await callDocument(`${detailEndpointByType[type]}/${encodeURIComponent(billNo)}`, "GET", undefined, signal);
  if (!result.ok || !result.data) {
    return { ok: false, message: result.message };
  }
  return normalizeDocumentDetail(result.data);
}

export async function fetchDocumentLockStatus(type: RoutableDocumentType, billNo: string): Promise<{ ok: boolean; message: string; data?: DocumentLockState }> {
  return callDocumentLock(`/api/document-locks/${encodeURIComponent(type)}/${encodeURIComponent(billNo)}`, "GET");
}

export async function acquireDocumentLock(type: RoutableDocumentType, billNo: string): Promise<{ ok: boolean; message: string; data?: DocumentLockState }> {
  return callDocumentLock(`/api/document-locks/${encodeURIComponent(type)}/${encodeURIComponent(billNo)}/acquire`, "POST");
}

export async function overrideDocumentLock(type: RoutableDocumentType, billNo: string): Promise<{ ok: boolean; message: string; data?: DocumentLockState }> {
  return callDocumentLock(`/api/document-locks/${encodeURIComponent(type)}/${encodeURIComponent(billNo)}/override`, "POST");
}

export async function releaseDocumentLock(type: RoutableDocumentType, billNo: string): Promise<{ ok: boolean; message: string; data?: DocumentLockState }> {
  return callDocumentLock(`/api/document-locks/${encodeURIComponent(type)}/${encodeURIComponent(billNo)}`, "DELETE");
}

export async function reverseDocument(type: DocumentType, billNo: string, mutation?: LifecycleMutation) {
  return callDocument(`${endpointByType[type]}/${encodeURIComponent(billNo)}/reverse`, "POST", mutation);
}

export async function deleteDocument(type: DocumentType, billNo: string, mutation?: LifecycleMutation) {
  return callDocument(`${endpointByType[type]}/${encodeURIComponent(billNo)}`, "DELETE", mutation);
}

export async function voidDocument(type: DocumentType, billNo: string) {
  return callDocument(`${endpointByType[type]}/${encodeURIComponent(billNo)}/void`, "POST");
}

export function purchaseBatch(type: DocumentType | "productionPlan", action: string,
  targets: Array<{ billNo: string; documentId?: string; expectedVersion?: string }>,
  reason: string, username: string, password: string, signal?: AbortSignal) {
  return callDocument(`/api/document-lifecycle/${encodeURIComponent(type)}/actions/batch/${encodeURIComponent(action)}`,
    "POST", { targets, reason, ...(action === "void" ? { username, password } : {}) }, signal);
}

export async function lifecycleDocument(type: DocumentType, billNo: string, action: "close" | "unclose" | "freeze" | "unfreeze", reason: string, mutation?: LifecycleMutation) {
  return callDocument(`/api/document-lifecycle/${encodeURIComponent(type)}/${encodeURIComponent(billNo)}/${action}`, "POST", { ...mutation, reason });
}

export async function lifecycleLine(type: DocumentType, billNo: string, lineNo: number, action: "close" | "unclose" | "freeze" | "unfreeze", reason: string, mutation?: LifecycleMutation, signal?: AbortSignal, account?: string) {
  return callDocument(`/api/document-lifecycle/${encodeURIComponent(type)}/${encodeURIComponent(billNo)}/lines/${encodeURIComponent(String(lineNo))}/${action}`, "POST", { ...mutation, reason }, signal, account);
}

export async function voidDocumentHardened(type: DocumentType, billNo: string, payload: { reason: string; username: string; password: string }, mutation?: LifecycleMutation) {
  return callDocument(`/api/document-lifecycle/${encodeURIComponent(type)}/${encodeURIComponent(billNo)}/void`, "POST", { ...mutation, ...payload });
}

export async function redReverseDocument(type: DocumentType, billNo: string, payload: { redBillNo?: string; billDate: string; ownerName: string }, mutation?: LifecycleMutation) {
  return callDocument(`${endpointByType[type]}/${encodeURIComponent(billNo)}/red-reverse`, "POST", { ...mutation, ...payload });
}

export async function exportDocument(type: OutputDocumentType, billNo: string, displayMode?:import("../app/displayMode").DisplayMode) {
  const outputType = outputTypeByDocumentType[type];
  return callTextDocument(`/api/documents/${outputType}/${encodeURIComponent(billNo)}/export.csv${displayMode ? "?displayMode="+displayMode : ""}`, `${outputType}-${billNo}.csv`);
}

export function downloadDocumentCsv(data: string, filename: string): void {
  const content = data.startsWith("\ufeff") ? data : `\ufeff${data}`;
  const url = URL.createObjectURL(new Blob([content], { type: "text/csv;charset=utf-8" }));
  let link: HTMLAnchorElement | undefined;
  try {
    link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.dataset.testid = "document-export-download-link";
    document.body.appendChild(link);
    link.click();
  } finally {
    try {
      link?.remove();
    } finally {
      URL.revokeObjectURL(url);
    }
  }
}

export async function printDocument(type: OutputDocumentType, billNo: string, displayMode?:import("../app/displayMode").DisplayMode) {
  return callBlobDocument(`/api/documents/${outputTypeByDocumentType[type]}/${encodeURIComponent(billNo)}/print.pdf?requestId=${clientUuid()}${displayMode ? "&displayMode="+displayMode : ""}`);
}

export interface PrintRoleOption { code: string; name: string }

export async function fetchPrintTemplateRoleOptions(signal: AbortSignal, account: string): Promise<PrintRoleOption[] | null> {
  const result = await callDocument("/api/system/print-template-role-options", "GET", undefined, signal, account);
  if (!result.ok || !Array.isArray(result.data)) return null;
  const options: PrintRoleOption[] = [];
  for (const row of result.data) {
    if (!printObject(row) || typeof row.code !== "string" || !row.code.trim()) return null;
    if (row.name != null && typeof row.name !== "string") return null;
    options.push({ code: row.code.trim(), name: row.name?.trim() ?? "" });
  }
  return options;
}

export async function fetchPrintTemplateRoles(signal?: AbortSignal): Promise<string[]> {
  const result = await callDocument("/api/system/print-template-roles", "GET", undefined, signal, useSessionStore().accountSetId.value);
  return result.ok && Array.isArray(result.data)
    ? result.data.filter((code): code is string => typeof code === "string" && !!code.trim())
    : [];
}

export interface PrintFieldDef {
  key: string; label: string; level: string; type: string; precision: number | null;
  unit: string; defaultVisible: boolean; missingPolicy: string;
}
export interface PrintCapability {
  documentType: string; label: string; category: string; permissionPrefix: string;
  allowedStatuses: string[]; supportsDisplayMode: DisplayMode[]; supportsPrice: boolean; supportsCurrency: boolean;
  headerFields: PrintFieldDef[]; lineColumns: PrintFieldDef[]; summaryFields: PrintFieldDef[];
  canRead: boolean; canManage: boolean;
}
export interface PrintData {
  documentId?: string;
  documentType: string; displayMode: DisplayMode; header: Record<string, string>;
  lines: Partial<Record<string, string>>[]; summary: Record<string, string>; template: PrintTemplateConfig; layout: VersionedLayout;
}
export async function getPrintCapabilities(signal?: AbortSignal): Promise<PrintCapability[] | null> {
  const result = await callDocument("/api/documents/print-capabilities", "GET", undefined, signal, useSessionStore().accountSetId.value);
  if (!result.ok || !Array.isArray(result.data) || !result.data.every(item =>
    printObject(item) && typeof item.documentType === "string" && typeof item.label === "string")) return null;
  for (const item of result.data) normalizePrintLabels(item, item.documentType);
  return result.data as PrintCapability[];
}

export async function getDocumentPrintData(type: string, billNo: string, displayMode: DisplayMode | null = "OWN", signal?: AbortSignal, options?: PreviewOptions) {
  const account = useSessionStore().accountSetId.value;
  const url = `/api/documents/${encodeURIComponent(type)}/${encodeURIComponent(billNo)}/print-data`
    + queryString({ displayMode: displayMode ?? undefined, ...options });
  const result = await callDocument(url, "GET", undefined, signal, account);
  const data = result.data;
  if (result.ok && (!data || typeof data !== "object" || Array.isArray(data) || !Object.keys(data).length)) {
    return { ...result, ok: false, data: undefined, message: "打印数据格式异常。" };
  }
  if (result.ok) normalizePrintLabels(data, type);
  return { ...result, data: result.ok ? data as PrintData : undefined };
}

export async function fetchPrintTemplates(signal?: AbortSignal, documentType?: string): Promise<{ ok: boolean; message: string; data: PrintTemplateConfig[] }> {
  const result = await callDocument("/api/documents/print-templates" + (documentType ? "?documentType=" + encodeURIComponent(documentType) : ""), "GET", undefined, signal, useSessionStore().accountSetId.value);
  if (!result.ok || !Array.isArray(result.data)) {
    return { ok: false, message: result.message || "打印模板加载失败。", data: [] };
  }
  const data = result.data.filter(validTemplate) as PrintTemplateConfig[];
  for (const item of data) normalizePrintLabels(item, item.documentType);
  const invalid = result.data.length-data.length;
  return {ok:!invalid || data.length>0,message:invalid ? "已跳过 "+invalid+" 个格式异常的打印模板，请联系管理员核查。" : "",data};
}

export async function savePrintTemplate(documentType: string, payload: Omit<PrintTemplateConfig, "documentType" | "documentTitle" | "enabled">): Promise<{ ok: boolean; message: string; data?: PrintTemplateConfig }> {
  const result = await callDocument(`/api/documents/${encodeURIComponent(documentType)}/print-template`, "PUT", payload, undefined, useSessionStore().accountSetId.value);
  if (!result.ok || !validTemplate(result.data)) {
    return { ok: false, message: result.message || "打印模板保存失败。" };
  }
  normalizePrintLabels(result.data, documentType);
  return { ok: true, message: "", data: result.data as PrintTemplateConfig };
}

function toBackendPayload(type: DocumentType, payload: DocumentDraftPayload) {
  if (type === "materialScrap") {
    throw new Error("materialScrap uses its dedicated production API payload");
  }
  const production = ["materialIssue","materialReturn","productIn"].includes(type);
  const base = {
    billNo: payload.billNo,
    ...(type === "materialIssue" ? {
      issueType: payload.issueType,
      supplementReason: payload.supplementReason,
      approvedSupplementLimit: payload.approvedSupplementLimit
    } : {}),
    ...(type === "productIn" ? { moldNo: payload.moldNo } : {}),
    ...(production ? { expectedVersion: payload.version, parentLineId: payload.parentLineId } : {}),
    ...((type.startsWith("purchase") || type === "otherStockIn" || type === "otherStockOut") && payload.billNo ? { documentId: payload.documentId, expectedVersion: payload.version } : {}),
    ...(type === "salesOut" || (["salesOrder", "salesQuote", "deliveryNotice", "stockTransfer"].includes(type) && payload.billNo) ? { expectedVersion: payload.version } : {}),
    ...(["stockCount", "stockCountGain", "stockCountLoss"].includes(type) ? {
      documentId: payload.documentId,
      ...(type === "stockCount" ? { version: payload.version } : { expectedVersion: payload.version }),
      expectedAccountSetId: payload.expectedAccountSetId
    } : {}),
    sourceOrderNo: payload.sourceOrderNo,
    billDate: payload.billDate,
    ...(payload.currency ? { currency: payload.currency, exchangeRate: payload.exchangeRate } : {}),
    department: payload.department,
    ownerName: payload.ownerName,
    remark: payload.remark,
    validUntil: payload.validUntil,
    lines: payload.lines
  };
  if (["otherStockIn","otherStockOut","stockCount","stockCountGain","stockCountLoss"].includes(type)) return base;
  if (type === "salesOut" || type === "salesOrder" || type === "salesQuote" || type === "deliveryNotice") {
    return { ...base, customerCode: payload.partyCode };
  }
  return { ...base, supplierCode: payload.partyCode };
}

export async function packingRecipients(account: string, signal?: AbortSignal) {
  const result = await callDocument("/api/delivery-notices/packing/recipients", "GET", undefined, signal, account);
  return result.ok && Array.isArray(result.data) ? result.data : [];
}

export function reportPacking(billNo: string, body: object, account: string) {
  return callDocument(`/api/delivery-notices/${encodeURIComponent(billNo)}/packing-reports`, "POST", body, undefined, account);
}

async function callDocument(url: string, method: string, body?: unknown, signal?: AbortSignal, account?: string): Promise<{ ok: boolean; message: string; data?: unknown; status: number; versionConflict: boolean; accountConflict: boolean }> {
  try {
    const attempt = method==="POST" && url.startsWith("/api/production/") && body
      ? await productionAttempt(url,body as Record<string,unknown>) : undefined;
    const response = await fetch(url, {
      method, signal,
      headers: {
        ...(account !== undefined ? { "X-Account-Set-Id": account } : {}),
        ...(body ? { "Content-Type": "application/json" } : {})
      },
      body: body ? JSON.stringify(attempt?.body ?? body) : undefined
    });
    if (url.startsWith("/api/production/") || /^\/api\/document-lifecycle\/(productionPlan|productionTask|materialIssue|materialReturn|materialScrap|productIn)\//.test(url)) {
      const result = await productionResponse(response,url);
      if (result.ok || (result.status >= 400 && result.status < 500)) attempt?.settle();
      return { ...result, accountConflict: response.headers?.get?.("X-Account-Conflict") === "true" };
    }
    if (!response.ok) {
      if (response.status < 500) attempt?.settle();
      return { ok: false, status: response.status, accountConflict: response.headers?.get?.("X-Account-Conflict") === "true", ...await documentError(response,url) };
    }
    const data = method==="GET" && /^\/api\/(?:sales-|purchase-|delivery-notices|other-stock-(?:ins|outs)|stock-transfers|stock-count-(?:gains|losses))/.test(url) ? parseTradeJson(await response.text()) : await response.json();
    return { ok:true,status:response.status,versionConflict:false,accountConflict:false,message:"",data };
  } catch {
    return { ok: false, status: 0, versionConflict: false, accountConflict:false, message: "网络异常，单据操作失败。" };
  }
}

async function callDocumentLock(url: string, method: string): Promise<{ ok: boolean; message: string; data?: DocumentLockState }> {
  const result = await callDocument(url, method);
  if (!result.ok || !result.data) {
    return { ok: false, message: result.message || "单据锁操作失败。" };
  }
  return { ok: true, message: "", data: result.data as DocumentLockState };
}

async function readDocumentErrorMessage(response: Response) {
  return (await documentError(response)).message;
}

async function documentError(response: Response, url = "") {
  const status = response.status;
  const fallback = { versionConflict: status===409 && url.includes("/print-template") && response.headers?.get?.("X-Account-Conflict")!=="true", message: status === 401 ? "登录已失效，请重新登录。"
    : status === 403 ? "无权执行此操作。" : status >= 500 ? "服务暂时不可用，请稍后再试。" : "单据操作失败，请刷新后核对。" };
  if (status === 401 || status === 403 || status >= 500) return fallback;
  try {
    const payload = JSON.parse(await response.text());
    const reason = payload?.reason || payload?.message || payload?.detail;
    const message = typeof reason === "string" ? reason.trim() : "";
    return { versionConflict: fallback.versionConflict || status === 409 && (payload?.code === "PURCHASE_VERSION_CONFLICT" || payload?.code === "PRODUCTION_VERSION_CONFLICT"),
      message: message && !/<[^>]*>|failed to convert|type mismatch|exception|java\.|org\.springframework|no enum constant/i.test(message) ? businessReason(message) : fallback.message };
  } catch { return fallback; }
}

function normalizeDocumentDetail(raw: unknown): { ok: boolean; message: string; data?: DocumentDetail } {
  if (!raw || typeof raw !== "object") {
    return { ok: false, message: "单据详情格式异常。" };
  }
  const payload = raw as { action?: string; document?: unknown; order?: unknown; productInfo?: unknown; lines?: unknown };
  const document = payload.document ?? payload.order;
  if (!document || typeof document !== "object") {
    return { ok: false, message: "单据详情缺少单头信息。" };
  }
  const lines = Array.isArray(payload.lines)
    ? payload.lines.map((line) => {
        if (!line || typeof line !== "object") {
          return line;
        }
        const typedLine = line as Record<string, unknown>;
        return {
          ...typedLine,
          sourceOrderNo: typedLine.sourceOrderNo ?? typedLine.sourceOutNo
        };
      })
    : [];
  return {
    ok: true,
    message: "",
    data: {
      action: payload.action,
      document: document as DocumentDetail["document"],
      productInfo: payload.productInfo && typeof payload.productInfo === "object" && !Array.isArray(payload.productInfo)
        ? payload.productInfo as DocumentDetail["productInfo"]
        : undefined,
      lines: lines as DocumentDetail["lines"]
    }
  };
}

function documentCsvFilename(disposition: string | null, fallback: string): string {
  const safeName = (value: string) => value.trim()
    .replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, "_")
    .replace(/^\.+|[. ]+$/g, "");
  const fallbackName = safeName(fallback);
  let filename = "";
  let extendedFilename = "";
  const parameters = /(?:^|;)\s*(filename\*?)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^;]*))/gi;
  for (const match of (disposition ?? "").matchAll(parameters)) {
    const value = match[2] !== undefined ? match[2].replace(/\\(.)/g, "$1") : match[3].trim();
    if (match[1].toLowerCase() === "filename*") {
      const encoded = /^utf-8'[^']*'(.*)$/i.exec(value);
      if (encoded) {
        try { extendedFilename = decodeURIComponent(encoded[1]); } catch { /* Use the plain name or deterministic fallback. */ }
      }
    } else {
      filename = value;
    }
  }
  for (const candidate of [extendedFilename, filename]) {
    const name = safeName(candidate);
    if (name && /\.csv$/i.test(name)) return name;
  }
  return fallbackName;
}

async function callTextDocument(url: string, fallbackFilename: string): Promise<{ ok: boolean; message: string; data?: string; filename?: string }> {
  try {
    const {response,current} = await fetchOutput(url);
    if (!current()) return {ok:false,message:"账套已切换"};
    if (!response.ok) {
      return { ok: false, message: await readDocumentErrorMessage(response) };
    }
    return { ok: true, message: "", data: await response.text(), filename: documentCsvFilename(response.headers.get("Content-Disposition"), fallbackFilename) };
  } catch {
    return { ok: false, message: "网络异常，单据输出失败。" };
  }
}

async function callBlobDocument(url: string): Promise<{ ok: boolean; message: string; data?: string }> {
  try {
    const {response,current} = await fetchOutput(url);
    if (!current()) return {ok:false,message:"账套已切换"};
    if (!response.ok) {
      return { ok: false, message: await readDocumentErrorMessage(response) };
    }
    const blob = await response.blob();
    return { ok: true, message: "", data: URL.createObjectURL(blob) };
  } catch {
    return { ok: false, message: "网络异常，单据输出失败。" };
  }
}

// Special forms expose either a flat header or a nested task document.
const previewPaths:Record<string,string>={
  productionPlan:"production/plans", productionTask:"production/tasks", purchaseRequisition:"purchase-requisitions",
  outsourcingWorkOrder:"outsourcing/work-orders", outsourcingIssue:"outsourcing/issues",
  outsourcingIn:"outsourcing/receipts", outsourcingReturn:"outsourcing/returns", outsourcingScrap:"outsourcing/scraps"
};
export async function previewDocument(type:string,no:string,signal:AbortSignal,account:string) {
  const path=isRoutableDocument(type) ? detailEndpointByType[type] :
    Object.hasOwn(previewPaths,type) ? "/api/"+previewPaths[type] : "";
  if (!path) return;
  const result=await callDocument(path+"/"+encodeURIComponent(no),"GET",undefined,signal,account);
  if (!result.ok || !result.data) return;
  const data=result.data as Record<string,unknown>;
  const head=(data.document ?? data.order ?? data) as Record<string,unknown>;
  const rows=data.lines ?? data.materialLines ?? data.components;
  if (head.billNo!==no || !Array.isArray(rows) || !rows.every(item=>item && typeof item==="object")) return;
  return {head,lines:rows as Record<string,unknown>[]};
}
