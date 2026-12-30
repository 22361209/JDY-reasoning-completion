import { appFeedback } from "../components/ui/useAppFeedback.ts";
import { onBeforeUnmount, onDeactivated, watch } from "vue";
import { useTabStore } from "../stores/tabs";
import { clientUuid } from "./clientUuid";
import { useSessionStore } from "../stores/session";
import type { OrderForm } from "../app/documentModel";

export async function fetchOutput(url:string,signal?:AbortSignal) {
  const session=useSessionStore();
  const account=session.accountSetId.value;
  const identity=session.masterDataSessionKey.value;
  const response=await fetch(url,{signal,headers:{"X-Account-Set-Id":account}});
  const current=()=>account===session.accountSetId.value && identity===session.masterDataSessionKey.value;
  return {response,current};
}

export async function tradeOutput(form:OrderForm, path:string, allowed:boolean, signal?:AbortSignal, active=()=>true) {
  if (signal?.aborted || !active() || !allowed || !form.tradeType || !form.billNo) return;
  const type=form.tradeType.replace(/[A-Z]/g,v=>"-"+v.toLowerCase());
  const bill=form.billNo, id=form.documentId;
  const token=path==="print.pdf" ? "&requestId="+clientUuid() : "";
  try {
    const {response,current}=await fetchOutput("/api/documents/"+type+"/"+encodeURIComponent(bill)+"/"+path+"?displayMode="+(form.outputMode??"OWN")+token,signal);
    if (!response.ok) throw new Error();
    const blob=await response.blob();
    if (signal?.aborted || !active() || !current() || form.billNo!==bill || form.documentId!==id) return;
    const link=document.createElement("a");
    link.href=URL.createObjectURL(blob);
    if (path==="export.csv") link.download=type+"-"+bill+".csv";
    else {link.target="_blank"; link.rel="noopener";}
    try { link.click(); } finally { setTimeout(()=>URL.revokeObjectURL(link.href),60000); }
    if (path==="print.pdf" && response.headers.has("X-Print-Count")) return Math.max(form.printCount??0,Number(response.headers.get("X-Print-Count")));
  } catch { if (!signal?.aborted && active()) appFeedback.error("单据打印或引出失败，请重试"); }
}

export function useTradeOutput(form:()=>OrderForm, allowed:()=>boolean) {
  const {activeTabId}=useTabStore();
  const session=useSessionStore();
  const requests=new Set<AbortController>();
  function cancel() {
    for (const request of requests) request.abort();
    requests.clear();
  }
  watch([activeTabId,session.accountSetId,session.masterDataSessionKey,allowed,form,
    ()=>form().billNo,()=>form().documentId],cancel,{flush:"sync"});
  onDeactivated(cancel);
  onBeforeUnmount(cancel);
  return async (path:string)=>{
    const owner=activeTabId.value, document=form();
    const active=()=>allowed() && activeTabId.value===owner && form()===document;
    const controller=new AbortController();
    requests.add(controller);
    try {
      const count=await tradeOutput(document,path,allowed(),controller.signal,active);
      if (!controller.signal.aborted && active()) return count;
    } finally { requests.delete(controller); }
  };
}
