import { initialMaterialIssueForm } from "../../../app/documentModel";
import { useDocumentModule } from "../../documents/useDocumentModule";

export function useMaterialReturnDocument(options: Parameters<typeof useDocumentModule>[1]) {
  return useDocumentModule({
    documentType: "materialReturn", saveType: "materialReturn", outputType: "materialReturn",
    title: "生产退料单", testPrefix: "material-return", partyKind: "customer", partyLabel: "来源",
    auditPermission: "production.document.audit", billPrefix: "SCTL", defaultDepartment: "生产部",
    defaultPartyCode: "", defaultUnitPrice: 0, remainingQtyLabel: "可退数量", qtyLabel: "退料数量",
    showExecutedQtyColumn: false, showStockColumns: false, showPriceAmountColumns: false,
    showProductInfoSection: false, sourceTraceType: "materialIssue", reversible: true,
    reloadAfterLifecycle: true, skipZeroEntryWarnings: true, allowDraftDelete: true, initialForm: { ...initialMaterialIssueForm, lines: [] },
    riskySummaryTitle: "生产退料单",
    reverseImpact: "反审核将扣回原仓库存，并恢复生产任务净已领量；库存不足或已有后续消耗时会拒绝。"
  }, options);
}
