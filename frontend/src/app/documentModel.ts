import { currencies } from "../services/partnerMaterialPriceApi";
import type { DownstreamDocumentRef, PrintTemplateConfig } from "../services/documentApi";

export interface MasterOption {
  id?: string;
  code: string;
  name: string;
  spec?: string;
  unit?: string;
  category?: string;
  netWeight?: string;
  grossWeight?: string;
  [key: string]: string | undefined;
}

export interface EntryPasteRefs {
  products: MasterOption[];
  warehouses: MasterOption[];
}

export interface EntryPasteConflict {
  lineIndex: number;
  productText: string;
  candidates: MasterOption[];
  selectedCode?: string;
  activeIndex?: number;
}

export interface SalesBinding {
  sourceOrderId?: string;
  sourceOrderLineId?: string;
  sourceNoticeId?: string;
  sourceNoticeLineId?: string;
  noticeLineId?: string;
  pickingQty?: string | number;
  packedQty?: string | number;
  releasedQty?: string | number;
  cartonCount?: number;
  shippingMark?: string;
  shortCloseMode?: string;
  manualReleasedQty?: string | number;
  shortResolution?: "SHORT_RELEASE_TO_ORDER" | "EXPORT_HOLD_CONTAINER";
  urgentDirectShip?: boolean;
  urgentDirectQty?: string | number;
  reshipRequired?: boolean;
  availableNoticeQty?: string | number;
  closedShortQty?: string | number;
  lineClosed?: boolean;
}
export interface OrderLineForm extends SalesBinding {
  heatLotNo?: string;
  scrapQty?: string;
  scrapReason?: string;
  isFinalScrapOutput?: boolean;
  replenishedQty?: string;
  remainingReplenishQty?: string;
  supplierId?: string;
  lineId?: string;
  lineNo?: number;
  productId?: string;
  productCode: string;
  productName?: string;
  spec?: string;
  unit?: string;
  netWeight?: string | number;
  grossWeight?: string | number;
  warehouseCode: string;
  targetWarehouseCode?: string;
  sourceOrderNo?: string;
  sourceOutNo?: string;
  sourceLineId?: string;
  sourceDocNo?: string;
  materialLineId?: string;
  sourceIssueLineId?: string;
  sourceLineNo?: number;
  sourceRequisitionLineId?: string;
  sourceFrozen?: boolean;
  sourceVersion?: string | number;
  sourcePurchasePlanId?: string;
  sourcePurchasePlanLineId?: string;
  sourcePurchasePlanNo?: string;
  sourcePurchasePlanLineNo?: number;
  sourceDeliveryNoticeNo?: string;
  sourceDeliveryLineNo?: number;
  customerMaterialCode?: string;
  supplierMaterialCode?: string;
  customerPoNo?: string;
  customerOrderNo?: string;
  qty: number | string;
  executedQty?: number | string;
  remainingQty?: number | string;
  /** Read-only purchase fulfillment quantities; excluded from save payloads. */
  overReceivedQty?: number | string;
  receivableWithTolerance?: number | string;
  grossReceivedQty?: number | string;
  netReceivedQty?: number | string;
  pendingReviewQty?: number | string;
  /** Read-only production-return facts; never included in document save payloads. */
  taskQty?: number | string | null;
  completedQty?: number | string | null;
  taskNetIssuedQty?: number | string | null;
  minimumRetainedQty?: number | string | null;
  sourceRemainingQty?: number | string | null;
  taskReturnableQty?: number | string | null;
  returnedQty?: number | string | null;
  issueQty?: number | string | null;
  /** Frontend-only stock-count lookup state; excluded from document save payloads. */
  stockCountCandidate?: import("../services/documentApi").StockCountRecountCandidate;
  stockCountBookQuantityPending?: boolean;
  stockCountBookQuantityError?: string;
  baselineStatus?: "CURRENT" | "CHANGED" | "UNKNOWN";
  baselineCapturedAt?: string | null;
  lineCloseStatus?: "OPEN" | "CLOSED" | string;
  lineFrozenStatus?: "NORMAL" | "FROZEN" | string;
  partnerMappingId?: string | null;
  pendingPartnerCode?: string;
  partnerMaterialCode?: string;
  partnerMaterialName?: string;
  mappingVersion?: number;
  priceVersion?: number | null;
  priceSource?: string;
  taxIncluded?: boolean;
  priceHint?: string;
  mappingRequired?: boolean;
  openSourcePrice?: boolean;
  unitPrice: number | string | null;
  amount?: number | string;
  taxInclusiveUnitPrice?: number | string;
  taxRate?: number | string;
  taxAmount?: number | string;
  priceTaxTotal?: number | string;
  lineRemark?: string;
  planDeliveryDate?: string;
  downstreamDocs?: DownstreamDocumentRef[];
  stockOnHand?: number | string;
  stockReserved?: number | string;
  stockAvailable?: number | string;
  stockProduct?: string;
  stockWarehouse?: string;
  stockInTransit?: number | string;
}

export interface PendingEntryPaste {
  startIndex: number;
  targetLine?: OrderLineForm;
  lines: OrderLineForm[];
  conflicts: EntryPasteConflict[];
}

export interface ZeroEntryWarning {
  lineNo: number;
  productCode: string;
  warehouseCode: string;
  qty: number;
  unitPrice: number;
  reasons: string[];
  reason: string;
}

export interface PendingZeroEntrySave {
  target: "salesOrder" | "document";
  warnings: ZeroEntryWarning[];
}

export type RiskyDocumentAction = "reverse" | "redReverse";
export type LifecycleDocumentAction = "close" | "unclose" | "freeze" | "unfreeze" | "void";

export interface DownstreamTraceState {
  title: string;
  lineNo: number;
  executedQty: string;
  docs: DownstreamDocumentRef[];
}

export interface OrderForm {
  packingStatus?: string;
  totalCartons?: number;
  pickingQty?: string | number;
  packedQty?: string | number;
  parentLineId?: string;
  parentLineNo?: number;
  issueType?: "MANUAL" | "SUPPLEMENT";
  supplementReason?: string;
  approvedSupplementLimit?: string;
  moldNo?: string;
  billNo: string;
  documentId?: string;
  version?: string;
  expectedAccountSetId?: string;
  hasDownstream?: boolean;
  sourceOrderNo?: string;
  redReverseBillNo?: string;
  redSourceBillNo?: string;
  partyCode: string;
  partyName?: string;
  billDate: string;
  originalDate?: string;
  createdByName?: string;
  printCount?: number;
  currency?: DocumentCurrency;
  exchangeRate?: string;
  fxStatus?: string;
  partyId?: string;
  tradeType?: string;
  outputMode?: import("./displayMode").DisplayMode;
  department: string;
  ownerName: string;
  remark?: string;
  enabled?: boolean;
  validUntil?: string;
  status: "DRAFT" | "AUDITED" | "REVERSED" | "VOIDED" | "RED_REVERSED";
  closeStatus?: "OPEN" | "CLOSED" | string;
  closeMode?: "AUTO" | "MANUAL" | string | null;
  frozenStatus?: "NORMAL" | "FROZEN" | string;
  totalAmount?: number | string;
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
  lines: OrderLineForm[];
}

export type DocumentCurrency = import("../services/partnerMaterialPriceApi").CurrencyCode;

export function normalizeDocumentCurrency(value: unknown): DocumentCurrency {
  const raw = value && typeof value === "object" && "currency" in value ? value.currency : value;
  const code = String(raw ?? "").toUpperCase();
  return currencies.includes(code) ? code as DocumentCurrency : "CNY";
}

export interface PendingPushLine extends OrderLineForm {
  sourceQty: number;
  executedQty: number;
  remainingQty: number;
  availableNoticeQty?: number;
  selected?: boolean;
}

export const zeroReasonOptions = ["赠品", "样品", "补录", "其他已确认"];

export const printTemplateDocumentTypes = [
  { documentType: "sales-quote", documentTitle: "销售报价单" },
  { documentType: "sales-order", documentTitle: "销售订单" },
  { documentType: "delivery-notice", documentTitle: "发货通知单" },
  { documentType: "sales-out", documentTitle: "销售出库单" },
  { documentType: "sales-return", documentTitle: "销售退货单" },
  { documentType: "purchase-requisition", documentTitle: "采购申请单" },
  { documentType: "purchase-order", documentTitle: "采购订单" },
  { documentType: "purchase-in", documentTitle: "采购入库单" },
  { documentType: "purchase-return", documentTitle: "采购退货单" },
  { documentType: "other-stock-in", documentTitle: "其他入库单" },
  { documentType: "other-stock-out", documentTitle: "其他出库单" },
  { documentType: "stock-transfer", documentTitle: "调拨单" },
  { documentType: "stock-count-loss", documentTitle: "盘亏单" },
  { documentType: "material-issue", documentTitle: "生产领料单" },
  { documentType: "material-return", documentTitle: "生产退料单" },
  { documentType: "product-in", documentTitle: "产品入库单" },
  { documentType: "production-plan", documentTitle: "生产计划单" },
  { documentType: "production-task", documentTitle: "生产任务单" },
  { documentType: "material-scrap", documentTitle: "材料报废单" },
  { documentType: "outsourcing-work-order", documentTitle: "委外加工单" },
  { documentType: "outsourcing-material-issue", documentTitle: "委外发料单" },
  { documentType: "outsourcing-receipt", documentTitle: "委外入库单" },
  { documentType: "outsourcing-return", documentTitle: "委外退回单" },
  { documentType: "outsourcing-scrap", documentTitle: "委外报废单" }
];

export const defaultPrintTemplateForm: PrintTemplateConfig = {
  documentType: "sales-order",
  documentTitle: "销售订单",
  templateCode: "STANDARD",
  templateName: "标准套打模板",
  roleCode: "",
  companyName: "",
  headerNote: "",
  footerNote: "本单据由 BLD ERP 生成，请按公司制度完成签字、盖章与归档。",
  showSignature: true,
  showSeal: true,
  isDefault: true,
  paperSize: "A4",
  pageOrientation: "PORTRAIT",
  marginTopMm: "12",
  marginRightMm: "12",
  marginBottomMm: "12",
  marginLeftMm: "12",
  copyCount: 1,
  enabled: true
};

export const initialSalesOrderForm: OrderForm = {
  billNo: "",
  partyCode: "",
  billDate: "2026-06-23",
  currency: "CNY",
  department: "销售部",
  ownerName: "本地管理员",
  status: "DRAFT",
  lines: [{ productCode: "CP-001", warehouseCode: "CK-001", qty: 20, unitPrice: null, taxRate: 13 }]
};

export const initialSalesQuoteForm: OrderForm = {
  billNo: "",
  partyCode: "",
  billDate: "2026-06-23",
  validUntil: "2026-07-23",
  department: "销售部",
  ownerName: "本地管理员",
  status: "DRAFT",
  lines: [{ productCode: "CP-001", warehouseCode: "CK-001", qty: 0, unitPrice: null, taxRate: 13 }]
};

export const initialPurchaseOrderForm: OrderForm = {
  billNo: "",
  partyCode: "",
  billDate: "2026-06-23",
  currency: "CNY",
  department: "采购部",
  ownerName: "本地管理员",
  status: "DRAFT",
  lines: [{ productCode: "CP-001", warehouseCode: "CK-001", qty: 50, unitPrice: null, taxRate: 13 }]
};

export const initialPurchaseInForm: OrderForm = {
  billNo: "",
  sourceOrderNo: "",
  partyCode: "",
  billDate: "2026-06-23",
  currency: "CNY",
  department: "采购部",
  ownerName: "本地管理员",
  status: "DRAFT",
  lines: [{ productCode: "CP-001", warehouseCode: "CK-001", qty: 10, unitPrice: null, taxRate: 13 }]
};

export const initialPurchaseReturnForm: OrderForm = {
  billNo: "",
  sourceOrderNo: "",
  partyCode: "",
  billDate: "2026-06-23",
  department: "采购部",
  ownerName: "本地管理员",
  status: "DRAFT",
  lines: [{ productCode: "", warehouseCode: "", qty: 0, unitPrice: null, taxRate: 13 }]
};

export const initialSalesReturnForm: OrderForm = {
  billNo: "",
  version: undefined,
  sourceOrderNo: "",
  partyCode: "",
  billDate: "2026-06-23",
  currency: undefined,
  department: "销售部",
  ownerName: "本地管理员",
  status: "DRAFT",
  lines: []
};

export const initialSalesOutForm: OrderForm = {
  billNo: "",
  sourceOrderNo: "",
  partyCode: "",
  billDate: "2026-06-23",
  currency: "CNY",
  department: "销售部",
  ownerName: "本地管理员",
  status: "DRAFT",
  lines: [{ productCode: "CP-001", warehouseCode: "CK-001", qty: 5, unitPrice: null, taxRate: 13 }]
};

export const initialDeliveryNoticeForm: OrderForm = {
  billNo: "",
  sourceOrderNo: "",
  partyCode: "",
  billDate: "2026-06-26",
  currency: "CNY",
  department: "销售部",
  ownerName: "本地管理员",
  status: "DRAFT",
  lines: [{ productCode: "CP-001", warehouseCode: "CK-001", qty: 5, unitPrice: null, taxRate: 13 }]
};

export const initialMaterialIssueForm: OrderForm = {
  billNo: "",
  sourceOrderNo: "",
  partyCode: "",
  billDate: "2026-06-23",
  department: "生产部",
  ownerName: "本地管理员",
  status: "AUDITED",
  lines: [{ productCode: "WL-001", warehouseCode: "CK-001", qty: 2, unitPrice: 1 }]
};

export const initialProductInForm: OrderForm = {
  billNo: "",
  sourceOrderNo: "",
  partyCode: "",
  billDate: "2026-06-23",
  department: "生产部",
  ownerName: "本地管理员",
  status: "AUDITED",
  lines: [{ productCode: "CP-001", warehouseCode: "CK-001", qty: 1, unitPrice: 1 }]
};

export const initialOtherStockInForm: OrderForm = {
  billNo: "",
  partyCode: "",
  billDate: "2026-06-25",
  department: "仓储部",
  ownerName: "本地管理员",
  status: "DRAFT",
  lines: [{ productCode: "CP-001", warehouseCode: "CK-001", qty: 10, unitPrice: 0 }]
};

export const initialOtherStockOutForm: OrderForm = {
  billNo: "",
  partyCode: "",
  billDate: "2026-06-25",
  department: "仓储部",
  ownerName: "本地管理员",
  status: "DRAFT",
  lines: [{ productCode: "CP-001", warehouseCode: "CK-001", qty: 5, unitPrice: 0 }]
};

export const initialStockTransferForm: OrderForm = {
  billNo: "",
  partyCode: "",
  billDate: "2026-06-25",
  department: "仓储部",
  ownerName: "本地管理员",
  status: "DRAFT",
  lines: [{ productCode: "CP-001", warehouseCode: "CK-001", targetWarehouseCode: "CK-002", qty: 5, unitPrice: 0 }]
};

export const initialStockCountForm: OrderForm = {
  billNo: "",
  partyCode: "",
  billDate: "2026-06-26",
  department: "仓储部",
  ownerName: "本地管理员",
  status: "DRAFT",
  lines: [{ productCode: "CP-001", warehouseCode: "CK-001", qty: 10, unitPrice: 0 }]
};

export const initialStockCountGainForm: OrderForm = {
  billNo: "",
  sourceOrderNo: "",
  partyCode: "",
  billDate: "2026-06-26",
  department: "仓储部",
  ownerName: "本地管理员",
  status: "DRAFT",
  lines: [{ productCode: "CP-001", warehouseCode: "CK-001", sourceLineNo: 1, qty: 1, unitPrice: 0 }]
};

export const initialStockCountLossForm: OrderForm = {
  billNo: "",
  sourceOrderNo: "",
  partyCode: "",
  billDate: "2026-06-26",
  department: "仓储部",
  ownerName: "本地管理员",
  status: "DRAFT",
  lines: [{ productCode: "CP-001", warehouseCode: "CK-001", sourceLineNo: 1, qty: 1, unitPrice: 0 }]
};

export const knownProductOptions: MasterOption[] = [
  { code: "CP-001", name: "控制臂总成", spec: "左前 / 黑色", unit: "只", netWeight: "1.20", grossWeight: "1.35" },
  { code: "CP-T413874", name: "验收商品总成", spec: "左前 / 蓝色", unit: "只", netWeight: "1.10", grossWeight: "1.25" },
  { code: "PJ-014", name: "衬套", spec: "65mm / 加强", unit: "件", netWeight: "0.08", grossWeight: "0.10" }
];
