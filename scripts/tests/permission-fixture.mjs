// Legacy snippets remove imports. Bind the real reactive hook to their isolated session.
import { readFileSync } from "node:fs"
import { createRequire, stripTypeScriptTypes } from "node:module"
import { hasDocumentPermission } from "../../frontend/src/app/documentPermissions.ts"
import { permissionReason } from "../../frontend/src/shared/standards/permissions/permissionReason.ts"
import { PERMISSIONS } from "../../frontend/src/shared/standards/permissions/permissionCatalog.generated.ts"

const vue = createRequire(new URL("../../frontend/package.json",import.meta.url))("vue")
const source = readFileSync(new URL("../../frontend/src/shared/standards/permissions/usePermission.ts",import.meta.url),"utf8")
const bind = Function("computed","toValue","useSessionStore","hasDocumentPermission","permissionReason",
  stripTypeScriptTypes(source.replace(/^import .*$/gm,"").replace(/^export \{.*$/gm,"").replace(/^export /gm,""))+"\nreturn { usePermission, permissionReason }")
export function permissionModules(useSessionStore) {
  return {
    "../../../shared/standards/permissions/permissionCatalog.generated.ts": { PERMISSIONS },
    "../../../shared/standards/permissions/usePermission": bind(vue.computed,vue.toValue,useSessionStore,hasDocumentPermission,permissionReason),
    "../../../components/ui/AppNoPermission.vue": { render:()=>null }
  }
}
