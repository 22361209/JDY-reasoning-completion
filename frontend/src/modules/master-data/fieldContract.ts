import type { MasterDataField } from "./types";

export const createCode = { required: true, readonlyWhenEditing: true } as const;
export const createStatus = { options: ["启用", "禁用"], defaultValue: "启用", readonlyWhenEditing: true };
export const partnerCurrency = { defaultValue: "CNY" };

const integer = { type: "number", step: "1", defaultValue: "0", nonNegativeInteger: true } as const;
export const unitInteger = { ...integer, requiredWhenEditing: true } satisfies Partial<MasterDataField>;
export const categoryOrder = integer;

// The form sends explicit values. An omitted HTTP flag can have a different legacy fallback.
export const productDefaults = {
  unit: "PCS",
  isSale: "true",
  isPurchase: "false",
  isInventory: "true",
  isProduce: "true",
  isSubcontract: "false",
  taxRate: "13"
} as const;
