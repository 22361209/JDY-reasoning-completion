import { categoryOrder, createCode, createStatus } from "../fieldContract";
import type { MasterDataField } from "../types";
import { productCategorySuggestions } from "../product/fields";

const switches: MasterDataField[] = [
  ["defaultIsPurchase","默认可采购"], ["defaultIsSale","默认可销售"], ["defaultIsInventory","默认可库存"],
  ["defaultIsProduce","默认可自制"], ["defaultIsSubcontract","默认可委外"]
].map(([name, label]) => ({ name, label, section: "新建物料默认项", segmented: true, options: [
  { value: "", label: "不预设" }, { value: "true", label: "默认是" }, { value: "false", label: "默认否" }
] }));

export const productCategoryFields: MasterDataField[] = [
  { name: "code", label: "类别编码", placeholder: "如 QT", section: "基本信息", ...createCode },
  { name: "name", label: "类别名称", placeholder: "如 球头", section: "基本信息", required: true, suggestions: productCategorySuggestions },
  { name: "parentCode", label: "上级类别编码", placeholder: "为空表示一级类别", section: "基本信息" },
  { name: "sortNo", label: "排序", placeholder: "数字越小越靠前", section: "基本信息", ...categoryOrder },
  ...switches,
  { name: "defaultUnitCode", label: "默认单位", section: "新建物料默认项", lookup: { listKey: "unit-master-list", valueField: "code" } },
  { name: "defaultWarehouseCode", label: "默认仓库", section: "新建物料默认项", lookup: { listKey: "warehouse-master-selector", valueField: "code" } },
  { name: "status", label: "状态", section: "状态", ...createStatus },
  { name: "remark", label: "备注", placeholder: "类别用途说明", section: "状态", type: "textarea", span: 2 }
];
