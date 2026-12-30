import { watch } from "vue"
import { printTemplateDocumentTypes, type OrderForm } from "../app/documentModel"
import { useOutputTask } from "../composables/useOutputTask"
import { runOutputTransfer } from "./outputPipeline"

export function outputTitle(type:string) {
  return printTemplateDocumentTypes.find(row => row.documentType === type)?.documentTitle ?? "业务单据"
}

export async function tradeOutput(form:OrderForm, path:string, allowed:boolean, signal?:AbortSignal, active=()=>true) {
  if (!allowed || !form.tradeType || !form.billNo) return
  const type = form.tradeType.replace(/[A-Z]/g,v=>"-"+v.toLowerCase())
  const billNo = form.billNo, id = form.documentId
  const current = () => active() && form.billNo===billNo && form.documentId===id
  const result = await runOutputTransfer({
    url:"/api/documents/"+type+"/"+encodeURIComponent(billNo)+"/"+path+"?displayMode="+(form.outputMode??"OWN"),
    mode:path==="print.pdf" ? "openInTab" : "download",
    expectedMime:path==="print.pdf" ? "application/pdf" : undefined,
    requestId:path==="print.pdf" ? true : undefined,
    title:outputTitle(type), billNo, ext:path.split(".")[1], systemName:type+"-"+billNo,
    signal, current
  })
  if (!signal?.aborted && current() && path==="print.pdf" && result.printCount !== undefined)
    return Math.max(form.printCount??0, result.printCount)
}

export function useTradeOutput(form:()=>OrderForm, allowed:()=>boolean) {
  const task = useOutputTask()
  watch([allowed, form, ()=>form().billNo, ()=>form().documentId], task.cancel, {flush:"sync"})
  return (path:string) => {
    const document = form()
    return task.run(path, signal=>tradeOutput(document,path,allowed(),signal,()=>allowed() && form()===document))
  }
}
