import { computed, toValue, type ComputedRef, type MaybeRefOrGetter } from "vue"
import { useSessionStore } from "../../../stores/session"
import { hasDocumentPermission, type DocumentPermissionAction } from "../../../app/documentPermissions"
import { type PermissionCode } from "./permissionCatalog.generated.ts";

import { permissionReason } from "./permissionReason.ts"
export { permissionReason }

export function usePermission() {
  const { hasPermission } = useSessionStore()
  const check = (code: PermissionCode) => !!code && hasPermission(code)
  const can = (code: PermissionCode): ComputedRef<boolean> => computed(() => check(code))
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
  return { can, canAny, canAll, canDoc, guardAction }
}
