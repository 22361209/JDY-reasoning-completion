import { PERMISSIONS } from "../../../shared/standards/permissions/permissionCatalog.generated.ts"
import { initialProductInForm } from "../../../app/documentModel";
import type { OrderForm } from "../../../app/documentModel";
import { useDocumentModule } from "../../documents/useDocumentModule";

type ProductInTaskInfo = NonNullable<OrderForm["productInfo"]> & {
  productLineRemark?: string;
};

export function useProductInDocument(options: Parameters<typeof useDocumentModule>[1]) {
  return useDocumentModule({
    documentType: "productIn",
    saveType: "productIn",
    outputType: "productIn",
    title: "产品入库单",
    testPrefix: "product-in",
    partyKind: "customer",
    partyLabel: "来源",
    auditPermission: PERMISSIONS.PRODUCTION_DOCUMENT_AUDIT,
    billPrefix: "SCRK",
    defaultDepartment: "生产部",
    defaultPartyCode: "",
    defaultUnitPrice: 1,
    showPriceAmountColumns: false,
    showProductInfoSection: true,
    reversible: true,
    newLineDefaults: (form) => {
      const taskInfo = form.productInfo as ProductInTaskInfo | undefined;
      const product = form.lines.find((line) => Boolean(line.productId || line.productCode));
      if (!taskInfo?.productCode || !product) {
        return {};
      }
      const unitPrice = Number(product.unitPrice);
      return {
        sourceOrderNo: form.sourceOrderNo ?? "",
        sourceLineNo: undefined,
        productId: product.productId,
        productCode: taskInfo.productCode,
        productName: taskInfo.productName ?? product.productName,
        spec: taskInfo.spec ?? product.spec,
        unit: taskInfo.unit ?? product.unit,
        warehouseCode: String(taskInfo.warehouseCode ?? ""),
        lineRemark: String(taskInfo.productLineRemark ?? ""),
        unitPrice: Number.isFinite(unitPrice) && unitPrice > 0 ? unitPrice : 1
      };
    },
    initialForm: initialProductInForm,
    riskySummaryTitle: "产品入库单",
	    redReverseImpact: "红冲将生成负数产品入库草稿，在原单关联红字单；审核红字单后才回写产品入库库存流水。",
    reverseImpact: "反审核将冲销产品入库库存流水，并保留生产任务执行链路。"
  }, options);
}
