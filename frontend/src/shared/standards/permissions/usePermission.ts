import { computed, toValue, type ComputedRef, type MaybeRefOrGetter } from "vue"
import { useSessionStore } from "../../../stores/session"
import { hasDocumentPermission, type DocumentPermissionAction } from "../../../app/documentPermissions"
import { type PermissionCode } from "./permissionCatalog.generated.ts";

import { permissionReason } from "./permissionReason.ts"
export { permissionReason }

export function usePermission() {
  const session = useSessionStore()
  const { hasPermission } = session
  const check = (code: PermissionCode) => !!code && hasPermission(code)
  const can = (code: PermissionCode): ComputedRef<boolean> => computed(() => check(code))
  // /system/session exposes the account grants, not a second list of platform grants.
  // Only a matching role can reuse that list for a non-admin platform identity.
  const canPlatform = (code: PermissionCode): ComputedRef<boolean> => computed(() => {
    const platform = session.platformRoleCode.value
    return check(code) && !!platform && (platform === session.userRoleCode.value ||
      (platform === "ADMIN" && session.isPlatformAdmin.value))
  })
  const canAny = (codes: readonly PermissionCode[]): ComputedRef<boolean> => computed(() => codes.some(check))
  const canAll = (codes: readonly PermissionCode[]): ComputedRef<boolean> => computed(() => codes.every(check))
  const canDoc = (type: MaybeRefOrGetter<string>, action: DocumentPermissionAction): ComputedRef<boolean> =>
    computed(() => hasDocumentPermission(hasPermission, toValue(type), action))
  function guardAction(code: PermissionCode, stateAllowed: MaybeRefOrGetter<boolean> = true,
    stateReason: MaybeRefOrGetter<string> = "") {
    return computed(() => {
      const permitted = check(code)
      const allowed = permitted && toValue(stateAllowed)
      return { allowed, disabled: !allowed, reason: allowed ? "" : permitted ? toValue(stateReason) : permissionReason(code) }
    })
  }
  return { can, canPlatform, canAny, canAll, canDoc, guardAction }
}
