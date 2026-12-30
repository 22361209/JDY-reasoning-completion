import { PERMISSION_DETAILS, type PermissionCode } from "./permissionCatalog.generated.ts"

export function permissionReason(code: string) {
  const detail = Object.hasOwn(PERMISSION_DETAILS, code) && PERMISSION_DETAILS[code as PermissionCode]
  return detail ? "需要「"+detail.name+"」权限，请联系管理员" : "当前账号无权执行此操作，请联系管理员"
}
