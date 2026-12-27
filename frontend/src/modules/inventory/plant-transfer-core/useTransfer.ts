import { computed, onBeforeUnmount, ref, watch, type Ref } from "vue";
import { modalLayer } from "../../workspace/overlayStack";
import { useSessionStore } from "../../../stores/session";
import { transferApi, ScopeConflict, TransferError } from "./transferApi";

export function useTransfer(receiving=false) {
  const session=useSessionStore();
  const key=()=>JSON.stringify([session.accountSetId.value,session.masterDataSessionKey.value,receiving
    ? [session.hasPermission("inventory.transfer.receive"),session.hasPermission("inventory.stock_transfer.audit")]
    : session.permissionCodes.value]);
  const scope=key(), account=session.accountSetId.value;
  const controller=new AbortController();
  watch(key,()=>controller.abort(),{flush:"sync"});
  onBeforeUnmount(()=>controller.abort());
  const current=()=>!controller.signal.aborted && key()===scope;
  const api=transferApi(account,controller.signal,()=>current()?session.accountSetId.value:"");
  const attempt=ref(0),error=ref(""),writing=ref(false),blocked=ref(false);
  const readDenied=ref(false), reading=ref(false), busy=computed(()=>reading.value || writing.value);
  let reader:AbortController|undefined;
  function cancelRead() {
    const previous=reader;
    reader=undefined;
    reading.value=false;
    previous?.abort();
  }
  controller.signal.addEventListener("abort",cancelRead,{once:true});
  async function read(action:(signal:AbortSignal)=>Promise<void>) {
    if(!current() || busy.value || blocked.value) return false;
    const owner=reader=new AbortController();
    reading.value=true;
    error.value="";
    try {
      await action(owner.signal);
      if(reader===owner && current()) readDenied.value=false;
      return reader===owner && current();
    } catch(e) {
      if(reader===owner && current()) {
        readDenied.value=e instanceof TransferError && e.status===403;
        error.value=e instanceof Error && !(e instanceof TypeError)?e.message:"网络异常，请刷新清单";
      }
      return false;
    } finally {
      if(reader===owner) { reader=undefined; reading.value=false; }
    }
  }
  async function run(action:()=>Promise<unknown>) {
    if(!current() || busy.value || blocked.value) return;
    attempt.value++;
    writing.value=true;
    error.value="";
    try { await action(); return current(); }
    catch(e) {
      if(current()) {
        blocked.value=e instanceof ScopeConflict;
        error.value=e instanceof Error && !(e instanceof TypeError)?e.message:"网络异常，请刷新核对后再操作";
      }
    } finally { if(current()) writing.value=false; }
  }
  return {scope,api,current,run,busy,writing,read,readDenied,cancelRead,attempt,error,blocked,can:session.hasPermission};
}

// Native dialog and the workspace Escape stack must have identical lifetimes.
export function useTransferDialog(element:Ref<HTMLDialogElement|undefined>, cancel:()=>void) {
  const visible=ref(false);
  let active:HTMLDialogElement|undefined;
  let release:(()=>void)|undefined;
  function dispose() {
    active?.close();
    active=undefined;
    release?.();
    release=undefined;
  }
  watch([visible,element],([open,node])=>{
    dispose();
    if(!open || !node) return;
    active=node;
    release=modalLayer(node,cancel);
    try { node.showModal(); }
    catch(e) { dispose(); throw e; }
  },{flush:"post"});
  onBeforeUnmount(dispose);
  return visible;
}

export function useTransferDirty(value:()=>boolean,emit:(event:"dirty",value:boolean)=>void) {
  watch(value,dirty=>emit("dirty",dirty),{immediate:true,flush:"sync"});
  onBeforeUnmount(()=>emit("dirty",false));
}
