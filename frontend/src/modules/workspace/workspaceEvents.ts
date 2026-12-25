import { tabSessions, type WorkTab } from "../../stores/tabs";

export type DocumentMutation = {
  accountSetId:string; documentType:string; billNo:string; version?:number;
  action:"saved"|"approved"|"unapproved"|"closed"|"reopened"|"frozen"|"unfrozen"|"voided"|"deleted"|"validity-changed";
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
  "audit-and-issue":"approved", "stock-in":"saved", "reverse-stock-in":"saved", recount:"saved",
  draft:"saved", manual:"saved", audit:"approved", reverse:"unapproved", close:"closed", unclose:"reopened",
  reopen:"reopened", freeze:"frozen", unfreeze:"unfrozen", void:"voided", valid:"validity-changed",
  enable:"validity-changed", disable:"validity-changed"
};

// Called only for successful, same-session write receipts. Never infer success from a button click.
export async function observeDocumentWrite(tab:WorkTab, accountSetId:string, path:string, response:Response,
    current:()=>boolean, method="POST") {
  const documentType=tab.documentType;
  if (!documentType || !/^\/api\/(sales-|purchase-|delivery-notices|production\/|outsourcing\/|cash-transfers|other-stock-|stock-|document-lifecycle\/)/.test(path)) return;
  const verb=path.split("/").pop()!;
  if (method==="DELETE") {
    if (tab.billNo && decodeURIComponent(verb)===tab.billNo && current())
      emitDocumentMutated({accountSetId,documentType,billNo:tab.billNo,action:"deleted"});
    return;
  }
  const generated:Record<string,string> = {
    "push-issue":"outsourcingIssue", "push-receipt":"outsourcingIn",
    "push-return":"outsourcingReturn", "push-scrap":"outsourcingScrap",
    "generate-tasks":"productionTask", "generate-requisition":"purchaseRequisition",
    issue:"materialIssue", "push-product-in":"productIn", "push-material-scrap":"materialScrap",
    replenish:"productionTask", orders:"purchaseOrder"
  };
  const target = generated[verb];
  const save = /^\/api\/(production\/(plans|tasks|boms)|outsourcing\/(issues|receipts)\/[^/]+)$/.test(path);
  const action = save || target || verb==="red-reverse" ? "saved" : actions[verb];
  if (!action) return;
  const data=await response.clone().json();
  if (!current()) return;
  const doc=data.document ?? data.order ?? data.bom ?? data.plan ?? data.task ?? data;
  function publish(type:string, no:unknown, value:unknown, change:DocumentMutation["action"]) {
    const billNo=String(no ?? "").trim();
    if (!billNo) return;
    const version=typeof value==="string" && /^\d+$/.test(value) ? Number(value) : value;
    emitDocumentMutated({accountSetId,documentType:type,billNo,action:change,
      version:typeof version==="number" && Number.isSafeInteger(version) ? version : undefined});
  }
  if (target) {
    for (const result of data.productionTasks ?? data.orders ?? [doc])
      publish(target,result.requisitionNo ?? result.billNo,result.version,"saved");
    if (tab.billNo) publish(documentType,tab.billNo,undefined,"saved");
    return;
  }
  const billNo=String((documentType==="bom" ? doc.id : doc.billNo) ?? tab.billNo ?? "").trim();
  if (!billNo || (verb!=="red-reverse" && tab.billNo && billNo!==tab.billNo)) return;
  if (action==="saved" && !tab.documentKey) tabSessions.promote(tab,billNo);
  publish(documentType,billNo,doc.version,action);
  if (verb==="audit-and-issue") publish("outsourcingIssue",data.issueBillNo,undefined,"saved");
}
