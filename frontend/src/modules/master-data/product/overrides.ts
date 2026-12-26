import type { MasterDataField } from "../types";

export const overrideFields = ["purchaseOverReceiptPctOverride", "productionOverCompletionPctOverride"];
export function overrideAccess(fields: MasterDataField[], allowed: boolean) {
  return allowed ? fields : fields.map(field => overrideFields.includes(field.name) ? {...field, readonly:true} : field);
}
export function overrideValue(text:string) {
  const value = text.trim();
  if (!value) return null;
  if (!/^\d{1,3}(?:\.\d{1,4})?$/.test(value) || Number(value)>100)
    throw new Error("比例须在 0 到 100 之间，最多四位小数。");
  return value;
}
