import { clientUuid } from "./clientUuid";
import { useSessionStore } from "../stores/session";
import type { OrderForm } from "../app/documentModel";

export async function fetchOutput(url:string) {
  const session=useSessionStore();
  const account=session.accountSetId.value;
  const identity=session.masterDataSessionKey.value;
  const response=await fetch(url,{headers:{"X-Account-Set-Id":account}});
  const current=()=>account===session.accountSetId.value && identity===session.masterDataSessionKey.value;
  return {response,current};
}

export async function tradeOutput(form:OrderForm, path:string, allowed:boolean) {
  if (!allowed || !form.tradeType || !form.billNo) return;
  const type=form.tradeType.replace(/[A-Z]/g,v=>"-"+v.toLowerCase());
  const bill=form.billNo, id=form.documentId;
  const token=path==="print.pdf" ? "&requestId="+clientUuid() : "";
  try {
    const {response,current}=await fetchOutput("/api/documents/"+type+"/"+encodeURIComponent(bill)+"/"+path+"?displayMode="+(form.outputMode??"OWN")+token);
    if (!response.ok) throw new Error();
    const blob=await response.blob();
    if (!current() || form.billNo!==bill || form.documentId!==id) return;
    const link=document.createElement("a");
    link.href=URL.createObjectURL(blob);
    if (path==="export.csv") link.download=type+"-"+bill+".csv";
    else {link.target="_blank"; link.rel="noopener";}
    try { link.click(); } finally { setTimeout(()=>URL.revokeObjectURL(link.href),60000); }
    if (path==="print.pdf" && response.headers.has("X-Print-Count")) return Math.max(form.printCount??0,Number(response.headers.get("X-Print-Count")));
  } catch { window.alert("单据打印或引出失败，请重试"); }
}
