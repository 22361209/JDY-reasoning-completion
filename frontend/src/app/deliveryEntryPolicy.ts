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
  return deliveryPolicyForEntry(entryId)?.label || "";
}
