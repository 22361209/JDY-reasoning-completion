import { PERMISSIONS } from "../../../shared/standards/permissions/permissionCatalog.generated.ts";
import type { useSessionStore } from "../../../stores/session";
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

export function maySetOverrides(session: Pick<ReturnType<typeof useSessionStore>, "hasPermission" | "isPlatformAdmin" | "userRoleCode">) {
  return session.hasPermission(PERMISSIONS.MASTER_PRODUCT_WRITE) && (session.isPlatformAdmin.value || session.userRoleCode.value === "ADMIN");
}

export function serializeCreateOverrides(payload: Record<string,string>, allowed: boolean) {
  for (const name of overrideFields) {
    const value = allowed ? overrideValue(payload[name] ?? "") : null;
    if (value === null) delete payload[name];
    else payload[name] = value;
  }
}
