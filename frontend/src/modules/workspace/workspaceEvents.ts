import { tabSessions, type WorkTab } from "../../stores/tabs";

export type DocumentMutation = {
  accountSetId:string; documentType:string; billNo:string; version?:number;
  action:"saved"|"approved"|"unapproved"|"closed"|"reopened"|"frozen"|"unfrozen"|"voided"|"validity-changed";
};
const handlers=new Set<(event:DocumentMutation)=>void>();
export function emitDocumentMutated(payload:DocumentMutation) {
  for (const handler of handlers) handler(payload);
}
export function onDocumentMutated(handler:(event:DocumentMutation)=>void) {
  handlers.add(handler);
  return () => { handlers.delete(handler); };
}
const actions:Record<string,DocumentMutation["action"]>={
  draft:"saved", manual:"saved", audit:"approved", reverse:"unapproved", close:"closed", unclose:"reopened",
  reopen:"reopened", freeze:"frozen", unfreeze:"unfrozen", void:"voided", valid:"validity-changed",
  enable:"validity-changed", disable:"validity-changed"
};

// Called only for successful, same-session write receipts. Never infer success from a button click.
export async function observeDocumentWrite(tab:WorkTab, accountSetId:string, path:string, response:Response,
    current:()=>boolean) {
  const documentType=tab.documentType;
  if (!documentType || !/^\/api\/(sales-|purchase-|delivery-notices|production\/|outsourcing\/|cash-transfers|other-stock-|stock-|document-lifecycle\/)/.test(path)) return;
  const verb=path.split("/").pop()!;
  const generated:Record<string,string> = {
    "push-issue":"outsourcingIssue", "push-receipt":"outsourcingIn",
    "push-return":"outsourcingReturn", "push-scrap":"outsourcingScrap"
  };
  const target = path.startsWith("/api/outsourcing/") ? generated[verb] : undefined;
  const save = /^\/api\/(production\/(plans|tasks|boms)|outsourcing\/(issues|receipts)\/[^/]+)$/.test(path);
  const action = save || target || verb==="red-reverse" || (documentType==="productionTask" && verb==="tasks") ? "saved" : actions[verb];
  if (!action) return;
  const data=await response.clone().json();
  const doc=data.document ?? data.order ?? data.bom ?? data.plan ?? data.task ?? data;
  const billNo=String((documentType==="bom" ? doc.id : doc.billNo) ?? tab.billNo ?? "").trim();
  if (!current() || !billNo) return;
  if (!target && verb!=="red-reverse" && tab.billNo && billNo!==tab.billNo) return;
  if (action==="saved" && !tab.documentKey && (!target || target===documentType)) tabSessions.promote(tab,billNo);
  emitDocumentMutated({accountSetId,documentType:target ?? documentType,billNo,action,
    version:Number.isSafeInteger(Number(doc.version)) ? Number(doc.version) : undefined});
}
