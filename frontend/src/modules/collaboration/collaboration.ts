import { PERMISSIONS } from "../../shared/standards/permissions/permissionCatalog.generated.ts";
import { computed, onBeforeUnmount, ref, watch, type InjectionKey } from "vue";
import { useSessionStore } from "../../stores/session";
import { useTabStore } from "../../stores/tabs";
import { previewDocument } from "../../services/documentApi";
import { onDocumentMutated } from "../workspace/workspaceEvents";

export const priorityTypes:Record<string,string>={purchaseOrder:"purchase-order",purchaseIn:"purchase-in",outsourcingWorkOrder:"outsourcing-work-order",outsourcingIn:"outsourcing-receipt"};
const supported=new Set([...Object.keys(priorityTypes),"productionPlan","productionTask","productIn","otherStockIn"]);
export type Link={docType:string;docId:string;docNo:string;draft:boolean};
export type Task={summaryCode?:string;deepLink?:string;id:string;version:number;summary:string;remark?:string;intent:string;status:string;readAt?:string;dueDate?:string;
  issuerUserId?:string;issuerEnabled?:boolean;assigneeEnabled?:boolean;issuerDisplayName?:string;assigneeDisplayName:string;docType?:string;docId?:string;docNo?:string;planLineId?:string};
export function qualityTarget(task:Task) {
  if(task.summaryCode!=="QUALITY_FAILED" || task.status==="CANCELLED") return
  return /^\/api\/quality\/inspections\/([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})$/i.exec(task.deepLink??"")?.[1]
}
export type Line={planId:string;planLineId:string;planNo:string;lineNo:number;productCode:string;productName:string;eligible:boolean;version:number;
  watching:boolean;watchState:string;sharedMaterialWarning:boolean;suspended:boolean};
type Flag={urgentPriority:boolean;verifyWarehouse:boolean};
export type Priority=Flag & {id:string;lines:(Flag & {lineNo:number})[]};
export const flag=(x?:Flag)=>x?.urgentPriority?"计划急等":x?.verifyWarehouse?"计划急等 · 仓库待核":"";
export const stateName=(line:Line)=>line.watching?((line.suspended?"暂停":({SHORT:"缺料盯防",ARRIVED:"已到厂待入库",READY:"已齐套·可排产"} as Record<string,string>)[line.watchState]||"待核")+(line.sharedMaterialWarning?" · 共料":"")):"急产盯料";
export async function taskStream(signal:AbortSignal,id:string,user:string,refresh:()=>void) {
  let delay=1000, passive=false;
  let channel:BroadcastChannel|undefined;
  let broadcastTimer:ReturnType<typeof setTimeout>|undefined;
  try {
    channel=new BroadcastChannel("collaboration:"+JSON.stringify([id,user]));
    channel.onmessage=()=>{
      if(!passive || signal.aborted || broadcastTimer!==undefined)return;
      broadcastTimer=setTimeout(()=>{
        broadcastTimer=undefined;
        if(passive && !signal.aborted)refresh();
      },100);
    };
  } catch { /* visibility recovery also works without cross-tab messaging */ }
  function pause(evicted:boolean) {
    return new Promise<void>(resolve=>{
      function wake(){
        clearTimeout(timer);
        document.removeEventListener("visibilitychange",visible);
        signal.removeEventListener("abort",wake);
        resolve();
      }
      function visible(){ if(!document.hidden)wake(); }
      const timer=evicted?undefined:setTimeout(wake,delay);
      if(evicted)document.addEventListener("visibilitychange",visible);
      signal.addEventListener("abort",wake,{once:true});
      if(signal.aborted)wake();
    });
  }
  try {
    while(!signal.aborted) {
      let opened:number|undefined;
      passive=false;
      try {
        const res=await fetch("/api/collaboration/stream",{headers:{"X-Account-Set-Id":id,Accept:"text/event-stream"},signal});
        if(!res.ok||!res.body) {
          if([401,403,409].includes(res.status))refresh();
          throw Error();
        }
        opened=Date.now();
        const reader=res.body.pipeThrough(new TextDecoderStream()).getReader();
        try {
          let buf="";
          while(!signal.aborted){
            const {done,value}=await reader.read();
            if(done||signal.aborted)break;
            const events=(buf+value).split(/\r?\n\r?\n/);
            buf=events.pop()!;
            if(events.some(e=>/^event: *evicted$/m.test(e))) {
              passive=true;
              void reader.cancel().catch(()=>{});
              break;
            }
            if(events.some(e=>/^event: *refresh$/m.test(e))) {
              refresh();
              channel?.postMessage("refresh");
            }
          }
        } finally {reader.releaseLock();}
      } catch { if(signal.aborted)return; }
      if(opened!==undefined && Date.now()-opened>=10000)delay=1000;
      await pause(passive);
      if(!passive)delay=Math.min(30000,delay*2);
    }
  } finally { clearTimeout(broadcastTimer);channel?.close(); }
}

export function collaborationError(error:unknown) {
  const {name,message}=error as {name?:string;message?:string} ?? {};
  if(name==="AbortError")return "";
  if(name==="TimeoutError" || /timed?\s*out/i.test(message??""))return "请求超时，请核对后重试。";
  if(name==="TypeError" || name==="NetworkError" || /network|failed to fetch|load failed/i.test(message??""))
    return "网络连接失败，请检查网络后重试。";
  return typeof message==="string" && /[\u4e00-\u9fff]/.test(message)?message:"操作失败，请刷新后重试。";
}

export function createCollaboration(allowed:(type:string)=>boolean,switching:()=>boolean,onConflict?:()=>void) {
  const session=useSessionStore(), tabs=useTabStore(), tab=tabs.activeTab;
  const revision=ref(0), drawer=ref(false), compose=ref(false), link=ref<Link>(), doc=ref<Link>(), urgent=ref<Priority>();
  const lines=ref<Line[]>([]), candidates=ref<Line[]>([]), pending=ref(false), message=ref(""), dismissed=ref("");
  const writing=ref(false), available=ref(false), count=ref(0), scope=ref(0), restored=ref(0);
  let controller=new AbortController(), account="", serial=0;
  async function request<T>(path:string,body?:unknown,method=body?"POST":"GET", parent?:AbortSignal):Promise<T>{
    const signal=method==="GET" || path==="collaboration/priority"
      ? AbortSignal.any([controller.signal, ...(parent ? [parent] : []), AbortSignal.timeout(15000)])
      : controller.signal;
    if(!account || signal.aborted) throw new DOMException("","AbortError");
    const response=await fetch("/api/"+path,{method,signal,cache:"no-store",headers:{"X-Account-Set-Id":account,"Content-Type":"application/json"},body:JSON.stringify(body)});
    const data=await response.json().catch(()=>null);
    signal.throwIfAborted();
    if(!response.ok) {
      const status=response.status;
      if(status===403 && !signal.aborted && typeof window!=="undefined" && !window.__bldFetchWrapped)
        window.dispatchEvent(new Event("partner-permission-refresh"));
      const conflict=status===409 && (method==="GET" || response.headers.get("X-Account-Conflict")==="true" || /账套/.test(data?.message??""));
      if(conflict)onConflict?.();
      if(status===401 || (status===403 && (path.startsWith("collaboration/tasks") || path.startsWith("collaboration/recipients"))) || conflict) {
        reset();
        message.value=conflict?"账套已切换，请刷新后再操作":"权限已变更，请刷新后再操作";
      }
      throw Object.assign(new Error(status===404||status===403?"记录不可访问或权限已变更":
        data?.message || (status===409?"内容已更新，请核对后重试":"操作失败，请重试")),{status});
    }
    return data;
  }
  function read<T>(path:string, signal:AbortSignal) {
    return request<T>(path,undefined,"GET",signal);
  }
  function refresh() {
    if(!account) return;
    const seq=++serial;
    revision.value++;
    for(const item of tabs.tabs.value) {
      const context=item.collaborationContext;
      if(!context?.taskId)continue;
      const clear=()=>{
        if(seq===serial && item.collaborationContext===context)item.collaborationContext=undefined;
      };
      request<Task>("collaboration/tasks/"+context.taskId).then(task=>{
        if(task.status!=="OPEN")clear();
      }).catch(e=>{if([403,404].includes(e.status))clear();});
    }
    request<{total:number}>("collaboration/tasks/summary").then(s=>{
      if(seq===serial) count.value=s.total;
    }).catch(()=>{if(seq===serial)count.value=0;});
  }
  function reset() {
    if(account)for(const item of tabs.tabs.value)if(item.collaborationContext?.taskId)item.collaborationContext=undefined;
    controller.abort();account="";serial++;scope.value++;
    writing.value=false;available.value=false;count.value=0;drawer.value=compose.value=pending.value=false;
    doc.value=link.value=urgent.value=undefined;lines.value=[];candidates.value=[];message.value=dismissed.value="";
  }
  watch([session.accountSetId,session.loginEpoch,session.authenticatedUsername,session.permissionCodes,session.userRoleCode,session.platformRoleCode,restored,switching],([id,,name],_,cleanup)=>{
    reset();
    if(!id||!name||switching())return;
    account=id;available.value=true;controller=new AbortController();
    const signal=controller.signal;
    refresh();
    const timer=setTimeout(()=>void taskStream(signal,id,name,refresh),1300);
    cleanup(()=>{clearTimeout(timer);controller.abort();});
  },{immediate:true,flush:"sync"});
  const off=onDocumentMutated(e=>{if(e.accountSetId===account)refresh();});
  function restore(e:PageTransitionEvent){if(e.persisted)restored.value++;}
  window.addEventListener("pageshow",restore);
  window.addEventListener("focus",refresh);
  window.addEventListener("pagehide",reset);
  onBeforeUnmount(()=>{off();reset();window.removeEventListener("pageshow",restore);window.removeEventListener("focus",refresh);window.removeEventListener("pagehide",reset);});
  const active=computed(()=>{
    const t=tab.value,type=t.documentType;
    return type && supported.has(type) && t.billNo && !t.loadFailed && !t.loadingDetail && !t.externalConflict && allowed(type)
      ? {type,no:t.billNo} : undefined;
  });
  watch(active,()=>{doc.value=urgent.value=undefined;lines.value=[];dismissed.value="";},{flush:"sync"});
  watch([active,revision],async([current],_,cleanup)=>{
    if(!current||!account)return;
    let stale=false;
    cleanup(()=>{stale=true;});
    const {type,no}=current;
    const result=await previewDocument(type,no,controller.signal,account).catch(()=>undefined);
    if(stale)return;
    const id=String(result?.head.id||"");
    if(!id || result?.head.status==="VOID") {doc.value=urgent.value=undefined;lines.value=[];return;}
    doc.value={docType:type,docId:id,docNo:no,draft:result?.head.status==="DRAFT"};
    if(type==="productionPlan"){
      const data=await request<Line[]>("collaboration/plan-lines?planId="+id).catch(()=>[]);
      if(!stale) lines.value=data;
    } else if(priorityTypes[type]) {
      const data=await request<Priority[]>("collaboration/priority",{type:priorityTypes[type],ids:[id]}).catch(()=>[]);
      if(!stale) urgent.value=data[0];
    }
  },{immediate:true});
  const banner=computed(()=>!active.value?"":[tab.value.collaborationContext?.summary,
    dismissed.value!==urgent.value?.id && flag(urgent.value) ? flag(urgent.value)+(doc.value?.draft && ["purchaseIn","outsourcingIn"].includes(doc.value.docType)?" · 已到厂待入库":""):""].filter(Boolean).join("　"));
  function begin(target?:Link){link.value=target;compose.value=true;message.value="";}
  function fail(e:unknown){
    const text=collaborationError(e);
    if(text)message.value=text;
  }
  async function toggle(line:Line){
    if(pending.value || (!line.eligible&&!line.watching))return;
    const owner=scope.value;
    pending.value=true;
    try{
      await request("production/plans/"+line.planId+"/lines/"+line.planLineId+"/watch",{enabled:!line.watching,expectedVersion:line.version},"PUT");
      candidates.value=[];message.value=line.watching?"已取消盯料":"已开启急产盯料";
    } catch(e){fail(e);candidates.value=[];}
    finally {if(owner===scope.value){pending.value=false;refresh();}}
  }
  async function group(id:string,current:()=>boolean){
    if(pending.value || !current())return;
    const owner=scope.value, original=tab.value;
    const valid=()=>owner===scope.value && current() && tab.value===original;
    pending.value=true;
    try{
      const data=await request<Line[]>("collaboration/plan-lines?groupId="+encodeURIComponent(id));
      if(!valid())return;
      if(data.length===1 && (data[0].eligible||data[0].watching)){
        pending.value=false;
        return await toggle(data[0]);
      }
      if(!data.length)message.value="暂无可盯料的计划行";
      candidates.value=data;
    } catch(e){if(valid())fail(e);}
    finally {if(owner===scope.value)pending.value=false;}
  }
  const focused=computed(()=>tab.value.collaborationContext ? tab.value.sourceLineNo : undefined);
  return {writing,available,focused,scope,revision,doc,drawer,compose,link,urgent,banner,dismissed,lines,candidates,count,pending,message,refresh,request,read,begin,toggle,group,fail,
    canWatch:computed(()=>session.hasPermission(PERMISSIONS.PRODUCTION_TASK_CREATE)&&session.hasPermission(PERMISSIONS.PRODUCTION_TASK_READ))};
}
export const collaborationKey:InjectionKey<ReturnType<typeof createCollaboration>>=Symbol("collaboration");
