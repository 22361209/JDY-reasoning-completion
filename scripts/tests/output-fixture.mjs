// Execute the actual output layer in tests that extract individual setup scripts.
import { readFileSync } from "node:fs"
import { stripTypeScriptTypes, createRequire } from "node:module"
import { formatDateTime } from "../../frontend/src/shared/ui-constitution/dateFormat.ts"
import { clientUuid } from "../../frontend/src/services/clientUuid.ts"
import { useSessionStore } from "../../frontend/src/stores/session.ts"
const vue = createRequire(new URL("../../frontend/package.json",import.meta.url))("vue")
const script = path => stripTypeScriptTypes(readFileSync(new URL("../../frontend/src/"+path+".ts",import.meta.url),"utf8"))
  .replace(/^import .*$/gm,"").replace(/^export /gm,"")
const code = script("services/outputPipeline") + "\n" + script("composables/useOutputTask")
export function signIn(account="tenant") {
  const store = useSessionStore()
  store.authenticatedUsername.value = "fixture"
  store.accountSetId.value = account
  return store
}
export function outputFixture(env={}) {
  const notices = []
  const session = {workspaceSwitching:vue.ref(false),accountSetId:vue.ref(env.account ?? "tenant"),masterDataSessionKey:vue.ref("fixture")}
  const feedback = { error:text=>notices.push(text), success:text=>notices.push(text) }
  const bindings = {
    ...vue, onBeforeUnmount(){}, onDeactivated(){}, useTabStore:()=>({activeTabId:vue.ref("one")}),
    useSessionStore:()=>session, useAppFeedback:()=>feedback, clientUuid, formatDateTime,
    window:Object.assign(new EventTarget(),{open:()=>({location:{replace(){}},close(){}})}),
    document:{body:{appendChild(){}},createElement:()=>({dataset:{},click(){},remove(){}})},
    setTimeout:()=>0, ...env
  }
  if (env.useSessionStore) bindings.useSessionStore=()=>({...session,...env.useSessionStore()})
  return { notices, fixtureSession:session, ...Function(...Object.keys(bindings),code+
    "\nreturn {refreshOutputPermissions,useOutputTask,runOutputTransfer,downloadBlob,formatOutputFilename,captureOutputSession,triggerBrowserPrint}")(...Object.values(bindings)) }
}
