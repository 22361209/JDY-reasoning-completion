import { deliveryEntryPolicies } from "./deliveryEntryPolicy.generated";

export interface DeliveryEntryPolicy {
  featureId: string;
  exposure: string;
  decision: string;
  accessible: boolean;
  label: string;
  notice: string;
}
const policies: Record<string, DeliveryEntryPolicy> = deliveryEntryPolicies;

// Form and query tabs must retain the same boundary as their owning catalog entry.
export function deliveryCatalogEntryId(entryId: string): string {
  if (entryId === "product-fitment") return "sales-catalog";
  if (entryId === "user-management") return "user-role-list";
  if (entryId === "permission-matrix") return "role-permission-settings";
  if (policies[entryId]) return entryId;
  if (entryId === "bom-form") return "bom-list";
  if (entryId.endsWith("-form-list") && policies[entryId.slice(0, -5)]) return entryId.slice(0, -5);
  if (entryId.endsWith("-form") && policies[`${entryId.slice(0, -5)}-list`]) return `${entryId.slice(0, -5)}-list`;
  return "";
}
export function deliveryPolicyForEntry(entryId: string): DeliveryEntryPolicy | undefined {
  return policies[deliveryCatalogEntryId(entryId)];
}
export function isDeliveryEntryAccessible(entryId: string): boolean {
  return deliveryPolicyForEntry(entryId)?.accessible === true;
}
export function deliveryEntryLabel(entryId: string): string {
  return entryNotice(entryId) ? deliveryPolicyForEntry(entryId)?.label || "" : "";
}
export function entryNotice(entryId: string): string {
  const id = deliveryCatalogEntryId(entryId);
  const policy = policies[id];
  if (!policy?.accessible) return "";
  switch (id) {
    case "transfer-in":
    case "transfer-in-list":
    case "transfer-out":
    case "transfer-out-list":
    case "quality-drawing":
    case "quality-daily":
    case "opening-stock-settings":
    case "account-set-settings":
    case "notification-provider-settings":
    case "business-params":
    case "security-settings":
    case "delivery-notice-form":
    case "outsourcing-scrap-list":
      return "";
    default:
      return policy.notice;
  }
}
