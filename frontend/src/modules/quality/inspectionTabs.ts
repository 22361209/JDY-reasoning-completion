import { computed, ref } from "vue"
import { tabSessions, type WorkTab, type useTabStore } from "../../stores/tabs.ts"
import type { Inspection } from "./qualityApi"

export const inspectionEntry="quality-daily"
export const inspectionList="quality-daily-list"
export function inspectionTabs(tabs:ReturnType<typeof useTabStore>,allowed:()=>boolean,record:()=>boolean) {
  const reports=computed(()=>tabs.tabs.value.filter(t=>t.documentType==="qualityInspection"))
  const revision=ref(0)
  const removing=ref("")
  const ownDrafts=new WeakSet<WorkTab>()
  const shared={entryId:inspectionEntry,module:"质量管理"}
  function list(){
    if(allowed())tabs.openTab({...shared,id:inspectionList,kind:"list",title:"检验报告列表"})
  }
  function open(id?:string,summary?:string){
    if(!allowed())return
    if(!id && !record())return list()
    if(id && removing.value===id)return
    const opened=tabs.openDocumentTab({...shared,title:"检验报告",documentType:"qualityInspection",billNo:id,
      collaborationContext:summary?{summary}:undefined})
    if(opened?.created && id)opened.tab.title="检验报告"
    return opened?.tab
  }
  function bind(tab:WorkTab,doc:Inspection,changed:boolean){
    if(!reports.value.includes(tab) || tab.billNo && tab.billNo!==doc.id)return
    const other=reports.value.find(t=>t!==tab && t.billNo===doc.id)
    if(other){
      if(!other.pendingWrites && !other.dirty)tabs.closeNow(other.id)
      else { tabs.closeNow(tab.id); return }
    }
    tabSessions.promote(tab,doc.id)
    tab.title="检验报告 · "+(doc.reportNo || doc.snapshot?.product?.code || "已保存")
    if(doc.ownDraft && doc.status==="DRAFT")ownDrafts.add(tab)
    else ownDrafts.delete(tab)
    if(changed)revision.value++
  }
  function reserve(id:string){
    if(removing.value || reports.value.some(t=>t.billNo===id && t.pendingWrites))return false
    removing.value=id
    return true
  }
  function removed(id:string){
    const report=reports.value.find(t=>t.billNo===id)
    const active=report && report.id===tabs.activeTabId.value
    if(report)tabs.closeNow(report.id)
    if(active)list()
    revision.value++
  }
  function completed(tab:WorkTab){
    const active=tab.id===tabs.activeTabId.value
    tabs.closeNow(tab.id)
    revision.value++
    if(active)list()
  }
  function reconcile(view:boolean){
    for(const tab of [...reports.value]){
      if(!allowed() || !record() && !tab.billNo || !view && tab.billNo && !ownDrafts.has(tab))
        tabs.closeNow(tab.id)
      else if(!view)tab.collaborationContext=undefined
    }
    if(!allowed() && tabs.tabs.value.some(t=>t.id===inspectionList))tabs.closeNow(inspectionList)
  }
  return {reports,revision,removing,list,open,bind,reserve,removed,completed,reconcile}
}
