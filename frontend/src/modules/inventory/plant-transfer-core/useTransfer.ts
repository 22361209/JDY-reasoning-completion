import { computed, onBeforeUnmount, ref, watch, type Ref } from "vue";
import { modalLayer } from "../../workspace/overlayStack";
import { useSessionStore } from "../../../stores/session";
import { transferApi, ScopeConflict, TransferError } from "./transferApi";

export function useTransfer(receiving=false,active=()=>true) {
  const session=useSessionStore();
  const key=()=>JSON.stringify([session.accountSetId.value,session.masterDataSessionKey.value,receiving
    ? [session.hasPermission("inventory.transfer.receive"),session.hasPermission("inventory.stock_transfer.audit")]
    : session.permissionCodes.value]);
  const scope=key(), account=session.accountSetId.value;
  const controller=new AbortController();
  watch(key,()=>controller.abort(),{flush:"sync"});
  onBeforeUnmount(()=>controller.abort());
  let page=new AbortController();
  const sameSession=()=>!controller.signal.aborted && key()===scope;
  const current=()=>active() && sameSession();
  const api=transferApi(account,controller.signal,()=>current()?session.accountSetId.value:"",()=>page.signal);
  const attempt=ref(0),error=ref(""),writing=ref(false),blocked=ref(false);
  const readDenied=ref(false), reading=ref(false), busy=computed(()=>reading.value || writing.value);
  let reader:AbortController|undefined;
  function cancelRead() {
    const previous=reader;
    reader=undefined;
    reading.value=false;
    previous?.abort();
  }
  function leave() {
    cancelRead();
    page.abort();
    writing.value=false;
  }
  controller.signal.addEventListener("abort",leave,{once:true});
  watch(active,on=>{ if(on) page=new AbortController(); else leave(); },{flush:"sync"});
  async function read(action:(signal:AbortSignal)=>Promise<void>) {
    if(!current() || busy.value || blocked.value) return false;
    const owner=reader=new AbortController();
    attempt.value++;
    reading.value=true;
    error.value="";
    try {
      await action(owner.signal);
      if(reader===owner && current()) readDenied.value=false;
      return reader===owner && current();
    } catch(e) {
      if(reader===owner && current()) {
        blocked.value=e instanceof ScopeConflict;
        readDenied.value=e instanceof TransferError && e.status===403;
        error.value=e instanceof Error && !(e instanceof TypeError)?e.message:"网络异常，请刷新清单";
      }
      return false;
    } finally {
      if(reader===owner) cancelRead();
    }
  }
  async function run(action:(signal:AbortSignal)=>Promise<unknown>) {
    if(!current() || busy.value || blocked.value) return;
    attempt.value++;
    const owner=page;
    writing.value=true;
    error.value="";
    try { await action(owner.signal); return owner===page && current(); }
    catch(e) {
      if(owner===page && current()) {
        blocked.value=e instanceof ScopeConflict;
        error.value=e instanceof Error && !(e instanceof TypeError)?e.message:"网络异常，请刷新核对后再操作";
      }
    } finally { if(owner===page) writing.value=false; }
  }
  return {scope,api,current,sameSession,run,busy,writing,read,readDenied,cancelRead,attempt,error,blocked,can:session.hasPermission};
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
