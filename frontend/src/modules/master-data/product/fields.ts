import { createCode, productDefaults } from "../fieldContract";
import type { MasterDataField } from "../types";

export const productCategorySuggestions = [
  "成品总成",
  "原材料",
  "自制半成品",
  "委外半成品",
  "冲压材料",
  "物料容器",
  "支架",
  "装配管件",
  "摆臂",
  "衬套",
  "球头",
  "标准件",
  "包装辅料",
  "辅料"
];

export const unitSuggestions = ["PCS", "只", "件", "套", "个", "条", "箱", "KGS", "kg", "米"];

export const productMasterFields: MasterDataField[] = [
  { name: "systemNo", label: "系统编号", placeholder: "保存后自动生成", section: "基本信息", readonly: true, defaultValue: "保存后生成" },
  { name: "code", label: "物料编码", placeholder: "如 QD8029-1", section: "基本信息", ...createCode },
  { name: "name", label: "物料名称", placeholder: "输入关键字选择名称", section: "基本信息", required: true, lookup: { listKey: "product-name-list", valueField: "name", displayFields: ["name"], strict: true } },
  { name: "category", label: "物料类别", placeholder: "按编码或名称搜索并选择", section: "基本信息", required: true, lookup: { strict: true, listKey: "product-category-list", valueField: "name", displayFields: ["code", "name"], searchFields: ["parentCode"] } },
  { name: "spec", label: "规格型号", placeholder: "规格/位置/颜色/处理方式", section: "基本信息" },
  { name: "unit", label: "计量单位", placeholder: "输入单位名称", section: "基本信息", required: true, defaultValue: productDefaults.unit, suggestions: unitSuggestions, lookup: { listKey: "unit-master-list", valueField: "code", displayFields: ["code", "decimalPlaces"], searchFields: ["name"] } },
  { name: "purchaseOverReceiptPctOverride", label: "采购超收比例覆写（%）", placeholder: "留空继承，填 0 禁止超收", section: "基本信息", type: "number", step: "0.0001", min: 0, max: 100 },
  { name: "productionOverCompletionPctOverride", label: "生产超产比例覆写（%）", placeholder: "留空继承，填 0 禁止超产", section: "基本信息", type: "number", step: "0.0001", min: 0, max: 100 },
  { name: "netWeight", label: "净重", placeholder: "最多 8 位小数，可空", section: "基本信息", type: "number", step: "0.00000001" },
  { name: "grossWeight", label: "毛重", placeholder: "最多 8 位小数，可空", section: "基本信息", type: "number", step: "0.00000001" },
  { name: "surfaceTreatment", label: "表面处理", placeholder: "输入关键字选择处理方式", section: "基本信息", suggestions: ["本色", "磷化", "达克罗", "本色防锈处理", "磷化防锈处理"], strictSuggestions: true },

  { name: "isSale", label: "可销售", section: "商品特性", type: "checkbox", defaultValue: productDefaults.isSale },
  { name: "isPurchase", label: "可采购", section: "商品特性", type: "checkbox", defaultValue: productDefaults.isPurchase },
  { name: "isInventory", label: "可库存", section: "商品特性", type: "checkbox", defaultValue: productDefaults.isInventory },
  { name: "isProduce", label: "可自制", section: "商品特性", type: "checkbox", defaultValue: productDefaults.isProduce },
  { name: "isSubcontract", label: "可委外", section: "商品特性", type: "checkbox", defaultValue: productDefaults.isSubcontract },

  { name: "purchasePrice", label: "采购价", placeholder: "采购参考价，最多六位小数", section: "价格设置", type: "number", step: "0.000001" },
  { name: "costPrice", label: "参考成本", placeholder: "仅作参考，不用于成本核算", section: "价格设置", type: "number", step: "0.000001" },
  { name: "minSalePrice", label: "最低销售价", placeholder: "仅作销售参考，不触发审批", section: "价格设置", type: "number", step: "0.000001" },
  { name: "taxRate", label: "进项/销项税率(%)", placeholder: "13", section: "价格设置", type: "number", defaultValue: productDefaults.taxRate },


  { name: "defaultWorkshop", label: "默认生产车间", placeholder: "输入部门编码或名称", section: "生产信息", lookup: { listKey: "production-department-list", valueField: "code", displayFields: ["code", "name"], searchFields: ["manager"] } },

  { name: "defaultWarehouseCode", label: "默认仓库", placeholder: "输入仓库编码或名称", section: "其他信息", lookup: { listKey: "warehouse-master-selector", valueField: "code", displayFields: ["code", "name"], searchFields: ["warehouseType", "manager"] } },
  { name: "defaultSupplierCode", label: "默认供应商", placeholder: "输入供应商编码或名称", section: "其他信息", lookup: { listKey: "supplier-master-selector", valueField: "code", displayFields: ["code", "name"] } },
  { name: "drawingFileName", label: "图纸(PDF)", placeholder: "选择1份PDF，将替换当前图纸", section: "附件", type: "file", accept: ".pdf,application/pdf", maxFiles: 1, fileDataName: "drawingFileData", span: 2 },
  { name: "imageFileNames", label: "图片", placeholder: "选择最多5张PNG/JPEG，将替换当前图片组", section: "附件", type: "file", accept: ".png,.jpg,.jpeg,image/png,image/jpeg", multiple: true, maxFiles: 5, fileDataName: "imageFileData", span: 2 }
];
