import { onBeforeUnmount, ref, watch } from "vue";
import { useSessionStore } from "../../../stores/session";
import { transferApi, ScopeConflict } from "./transferApi";

export function useTransfer() {
  const session=useSessionStore();
  const key=()=>JSON.stringify([session.accountSetId.value,session.masterDataSessionKey.value,session.permissionCodes.value]);
  const scope=key(), account=session.accountSetId.value;
  const controller=new AbortController();
  watch(key,()=>controller.abort(),{flush:"sync"});
  onBeforeUnmount(()=>controller.abort());
  const current=()=>!controller.signal.aborted && key()===scope;
  const api=transferApi(account,controller.signal,()=>current()?session.accountSetId.value:"");
  const error=ref(""),busy=ref(false),blocked=ref(false);
  async function run(action:()=>Promise<void>) {
    if(!current() || busy.value || blocked.value) return;
    busy.value=true;
    error.value="";
    try { await action(); }
    catch(e) {
      if(current()) {
        blocked.value=e instanceof ScopeConflict;
        error.value=e instanceof Error && !(e instanceof TypeError)?e.message:"网络异常，请刷新核对后再操作";
      }
    } finally { if(current()) busy.value=false; }
  }
  return {scope,api,current,run,busy,error,blocked,can:session.hasPermission};
}
