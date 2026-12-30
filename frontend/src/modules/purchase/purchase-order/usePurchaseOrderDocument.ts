import { PERMISSIONS } from "../../../shared/standards/permissions/permissionCatalog.generated.ts"
import { initialPurchaseOrderForm } from "../../../app/documentModel";
import { useDocumentModule } from "../../documents/useDocumentModule";

export function usePurchaseOrderDocument(options: Parameters<typeof useDocumentModule>[1]) {
  return useDocumentModule({
    documentType: "purchaseOrder",
    saveType: "purchaseOrder",
    reloadAfterLifecycle: true,
    allowDraftDelete: true,
    outputType: "purchaseOrder",
    title: "采购订单",
    testPrefix: "purchase",
    partyKind: "supplier",
    partyLabel: "供应商",
    auditPermission: PERMISSIONS.PURCHASE_ORDER_AUDIT,
    billPrefix: "CGDD",
    defaultDepartment: "采购部",
    defaultPartyCode: "",
    defaultUnitPrice: null,
    reversible: true,
    showSupplierMaterialCodeColumn: true,
    showStockColumns: true,
    showTaxColumns: true,
    executionQtyLabel: "订单净已入库",
    remainingQtyLabel: "可继续入库",
    initialForm: initialPurchaseOrderForm
  }, options);
}
