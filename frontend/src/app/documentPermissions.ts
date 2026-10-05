export type DocumentPermissionAction = "read" | "create" | "audit" | "reverse" | "delete" | "lock";

const permissionGroups: Readonly<Record<string, string>> = Object.freeze({
  salesQuote: "sales.order",
  salesOrder: "sales.order",
  deliveryNotice: "sales.out",
  salesOut: "sales.out",
  salesReturn: "sales.out",
  purchaseRequisition: "purchase.order",
  purchasePlan: "purchase.order",
  purchaseOrder: "purchase.order",
  purchaseIn: "purchase.in",
  purchaseReturn: "purchase.return",
  productionPlan: "production.task",
  productionTask: "production.task",
  materialIssue: "production.document",
  materialReturn: "production.document",
  materialScrap: "production.document",
  productIn: "production.document",
  otherStockIn: "inventory.other_stock_in",
  otherStockOut: "inventory.other_stock_out",
  stockTransfer: "inventory.stock_transfer",
  stockCount: "inventory.stock_count",
  stockCountGain: "inventory.stock_count_gain",
  stockCountLoss: "inventory.stock_count_loss",
  receipt: "finance.settle",
  payment: "finance.settle",
  outsourcingWorkOrder: "production.document",
  outsourcingIssue: "production.document",
  outsourcingReturn: "production.document",
  outsourcingIn: "production.document",
  outsourcingScrap: "production.document"
});

const writeActions = ["create", "audit", "reverse", "delete"] as const;

/** Permission intent is separate from lifecycle, lock and output capabilities. */
export function hasDocumentPermission(
  hasPermission: (code: string) => boolean,
  type: string,
  action: DocumentPermissionAction
): boolean {
  const group = Object.prototype.hasOwnProperty.call(permissionGroups, type) ? permissionGroups[type] : undefined;
  if (!group || !["read", ...writeActions, "lock"].includes(action)) return false;
  if (group === "finance.settle") return hasPermission(group);
  if (!hasPermission(`${group}.read`)) return false;
  if (action === "read") return true;
  if (action === "lock") return writeActions.some(write => hasPermission(`${group}.${write}`));
  return hasPermission(`${group}.${action}`);
}
