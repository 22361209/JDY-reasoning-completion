import { createStatus } from "../fieldContract";
import type { MasterDataField } from "../types";

const switches: MasterDataField[] = [
  ["defaultIsPurchase","默认可采购"], ["defaultIsSale","默认可销售"], ["defaultIsInventory","默认可库存"],
  ["defaultIsProduce","默认可自制"], ["defaultIsSubcontract","默认可委外"]
].map(([name, label]) => ({ name, label, section: "新建物料默认项", segmented: true, options: [
  { value: "", label: "不预设" }, { value: "true", label: "默认是" }, { value: "false", label: "默认否" }
] }));

export const productCategoryFields: MasterDataField[] = [
  { name: "code", label: "分类编码", inputmode: "numeric", placeholder: "留空自动编号，如 001", section: "基本信息", readonlyWhenEditing: true },
  { name: "name", label: "分类名称", placeholder: "如 球头", section: "基本信息", required: true },
  { name: "parentCode", label: "上级分类", placeholder: "按编码或名称搜索，留空为一级分类", section: "基本信息" },
  ...switches,
  { name: "defaultUnitCode", label: "默认单位", section: "新建物料默认项", lookup: { listKey: "unit-master-list", valueField: "code" } },
  { name: "defaultWarehouseCode", label: "默认仓库", section: "新建物料默认项", lookup: { listKey: "warehouse-master-selector", valueField: "code" } },
  { name: "status", label: "状态", section: "状态", ...createStatus },
  { name: "remark", label: "备注", placeholder: "分类用途说明", section: "状态", type: "textarea", span: 2 }
];
