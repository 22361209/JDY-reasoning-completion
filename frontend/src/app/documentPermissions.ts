import { DOCUMENT_PERMISSION_MAP, type PermissionCode } from "../shared/standards/permissions/permissionCatalog.generated.ts";

export type DocumentPermissionAction = "read" | "create" | "audit" | "reverse" | "delete" | "lock";
const writes = ["create", "audit", "reverse", "delete"] as const;
type DocumentRights = Partial<Record<Exclude<DocumentPermissionAction, "lock">, PermissionCode>>;

export function documentRights(type: string): DocumentRights | undefined {
  if (!Object.hasOwn(DOCUMENT_PERMISSION_MAP, type)) return;
  return DOCUMENT_PERMISSION_MAP[type as keyof typeof DOCUMENT_PERMISSION_MAP];
}

export function hasDocumentPermission(
  hasPermission: (code: string) => boolean,
  type: string,
  action: DocumentPermissionAction
): boolean {
  const rights = documentRights(type);
  if (!rights?.read || !hasPermission(rights.read)) return false;
  if (action === "read") return true;
  if (type === "stockTransfer") return false;
  const permitted = (write: typeof writes[number]) => !!rights[write] && hasPermission(rights[write]);
  return action === "lock" ? writes.some(permitted) : writes.includes(action) && permitted(action);
}
