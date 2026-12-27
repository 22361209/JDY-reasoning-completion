import type { MasterDataField } from "../types";

export const productNameFields: MasterDataField[] = [
  { name: "code", label: "物料名称", hidden: true, readonlyWhenEditing: true },
  { name: "name", label: "物料名称", placeholder: "如 焊接总成", section: "基本信息", required: true },
  { name: "isUniversal", label: "适用范围", section: "基本信息", defaultValue: "true",
    options: [{value:"true",label:"通用"},{value:"false",label:"限定适用类别"}] },
  { name: "categoryIds", label: "适用类别", section: "基本信息", visibleWhen: {field:"isUniversal",values:["false"]},
    requiredWhen: {field:"isUniversal",values:["false"]}, clearWhenHidden:true },
  { name: "remark", label: "备注", placeholder: "可空", section: "基本信息", type: "textarea" }
];
