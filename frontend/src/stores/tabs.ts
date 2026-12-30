import { appFeedback } from "../components/ui/useAppFeedback.ts";
import { computed, ref } from "vue";

export type WorkTabKind = "home" | "panel" | "list" | "form" | "report" | "shell";

export interface CollaborationContext {
  taskId?: string;
  kind?: "audit" | "handle" | "ack";
  summary?: string;
}
export interface DocumentTabRequest {
  entryId: string;
  title: string;
  module: string;
  documentType: string;
  billNo?: string;
  collaborationContext?: CollaborationContext;
}
export interface WorkTab {
  entryId?: string;
  documentType?: string;
  documentKey?: string;
  draftId?: string;
  billNo?: string;
  baseTitle?: string;
  collaborationContext?: CollaborationContext;
  pendingWrites?: number;
  settling?: boolean;
  stale?: boolean;
  externalConflict?: boolean;
  externallyDeleted?: boolean;
  loadFailed?: boolean;
  loadingDetail?: boolean;
  sourceLineNo?: number;
  listKey?: string;
  id: string;
  title: string;
  module: string;
  kind: WorkTabKind;
  dirty?: boolean;
  discardOnLeave?: string;
  lockedObjectId?: string;
  lockReadOnly?: boolean;
  lockMessage?: string;
  lockCanOverride?: boolean;
}

export class TabSessionStore {
  private slots = new Map<string, Map<string, unknown>>();
  private scope = "";
  private serial = 0;
  nextTarget(entryId: string) { return entryId + ":" + (this.serial + 1); }
  nextId(entryId: string) { return entryId + ":" + ++this.serial; }
  key(type: string, no: string) { return JSON.stringify([this.scope,type,no.trim()]); }
  reset(scope = "") { this.slots.clear(); this.scope = scope; }
  drop(id: string) { this.slots.delete(id); }
  slot(id: string) {
    if (!this.slots.has(id)) this.slots.set(id,new Map());
    return this.slots.get(id)!;
  }
  promote(tab: WorkTab, no: string) {
    if (!tab.documentType || !no.trim()) return;
    tab.billNo = no.trim();
    tab.documentKey = this.key(tab.documentType,no);
    tab.draftId = undefined;
    tab.title = tab.baseTitle + " · " + (tab.documentType === "bom" ? "已保存" : tab.billNo);
  }
}
export const tabSessions = new TabSessionStore();
const maxTabs = 20;
const tabs = ref<WorkTab[]>([
  { id: "home", title: "首页工作台", module: "首页工作台", kind: "home" }
]);
const selectedId = ref("home");
export type LeaveApproval = (source: WorkTab, destination: string) => boolean
function documentTarget(entryId: string, type: string, no?: string) {
  if (no?.trim()) {
    const key = tabSessions.key(type, no)
    const existing = tabs.value.find(tab => tab.documentKey === key)
    if (existing) return existing.id
  }
  return tabSessions.nextTarget(entryId)
}
function blocked(current: WorkTab | undefined, next: string) {
  if ((current?.pendingWrites && current.entryId !== "quality-daily" || current?.settling) && current.id !== next) {
    overflowMessage.value = "正在提交单据，请稍后切换。";
    return true;
  }
  return false;
}
// Approval belongs to one transition. A failed or abandoned open cannot clear
// the editor or authorize a later navigation through a shared flag.
async function confirmLeave(next: string): Promise<LeaveApproval | undefined> {
  const current = tabs.value.find(tab => tab.id === selectedId.value);
  if (!current || blocked(current,next)) return;
  const destination = tabs.value.find(tab => tab.id === next)
  if (tabs.value.length >= maxTabs && !destination) {
    overflowMessage.value = "已打开太多页签了，请关闭部分页签后再试！";
    return;
  }
  const message = current.discardOnLeave;
  if (message && current.id !== next && (current.pendingWrites || !await appFeedback.confirm({
    title: "放弃未保存更改？", message, danger: true
  }))) return;
  if (!tabs.value.includes(current) || selectedId.value !== current.id || current.discardOnLeave !== message ||
      current.settling || (message && current.pendingWrites) || destination !== tabs.value.find(tab => tab.id === next)) return;
  let used = false
  return (source,id) => {
    if (used || source !== current || next !== id || source.discardOnLeave !== message) return false
    used = true
    return true
  }
}
function activate(id: string, approval?: LeaveApproval, create?: WorkTab) {
  const source = tabs.value.find(tab => tab.id === selectedId.value)
  if (blocked(source,id)) return false
  if (approval && (!source || !approval(source,id))) return false
  if (source?.discardOnLeave && source.id !== id && !approval) return false
  if (create) tabs.value.push(create)
  selectedId.value = id
  if (source?.discardOnLeave && source.id !== id && selectedId.value === id) {
    source.dirty = false
    source.discardOnLeave = undefined
  }
  return selectedId.value === id
}
function selectTab(id: string, approval?: LeaveApproval) {
  return tabs.value.some(tab => tab.id === id) && activate(id,approval)
}
const activeTabId = computed({
  get: () => selectedId.value,
  set: (id: string) => {
    if (selectTab(id)) return
    const current = tabs.value.find(tab => tab.id === selectedId.value)
    if (current?.discardOnLeave && tabs.value.some(tab => tab.id === id))
      void confirmLeave(id).then(ok => { if (ok) selectTab(id,ok) })
  }
});
const overflowMessage = ref("");
const pendingCloseTab = ref<WorkTab | null>(null);
const beforeCloseHandlers: Array<(tab: WorkTab) => void> = [];

export function useTabStore() {
  const activeTab = computed(() => tabs.value.find((tab) => tab.id === activeTabId.value) ?? tabs.value[0]);

  function openTab(tab: WorkTab, overflowText?: string, approval?: LeaveApproval) {
    const existing = tabs.value.find((item) => item.id === tab.id);
    if (existing) return activate(existing.id,approval);
    if (tabs.value.length >= maxTabs) {
      overflowMessage.value = overflowText || "已打开太多页签了，请关闭部分页签后再试！";
      return false;
    }
    return activate(tab.id,approval,tab);
  }

  function openDocumentTab(request: DocumentTabRequest, approval?: LeaveApproval) {
    const { entryId, documentType, billNo, title, module, collaborationContext } = request;
    const key = billNo?.trim() ? tabSessions.key(documentType,billNo) : undefined;
    const existing = key && tabs.value.find(tab => tab.documentKey === key);
    if (existing) {
      if (!activate(existing.id,approval)) return;
      if (collaborationContext) existing.collaborationContext = collaborationContext;
      return {tab:existing,created:false};
    }
    const drafts = tabs.value.filter(tab => tab.documentType === documentType && tab.draftId);
    if (!key && drafts.length >= 3) {
      activate(drafts[0].id);
      overflowMessage.value = "同类单据最多同时新建 3 份，请先保存或关闭一份草稿。";
      return;
    }
    const id = tabSessions.nextId(entryId);
    const number = [1,2,3].find(i=>!drafts.some(d=>d.title===title+" · 新建 "+i));
    const tab: WorkTab = { id, entryId, documentType, title:title+" · 新建 "+number,
      baseTitle:title, module, kind:"form", draftId:id, dirty:false, collaborationContext };
    if (billNo) tabSessions.promote(tab,billNo);
    if (!openTab(tab,undefined,approval)) return;
    return {tab:activeTab.value,created:true};
  }

  function requestClose(tabId: string) {
    const tab = tabs.value.find((item) => item.id === tabId);
    if (!tab || tab.id === "home") {
      return;
    }
    if (tab.pendingWrites || tab.settling) { overflowMessage.value = "正在提交单据，请稍后关闭。"; return; }
    if (tab.dirty) {
      pendingCloseTab.value = tab;
      return;
    }
    closeNow(tabId);
  }

  function closeNow(tabId: string) {
    const index = tabs.value.findIndex((item) => item.id === tabId);
    if (index < 0) {
      return;
    }
    beforeCloseHandlers.forEach((handler) => handler(tabs.value[index]));
    tabSessions.drop(tabId);
    tabs.value[index].documentKey = undefined;
    tabs.value.splice(index, 1);
    if (activeTabId.value === tabId) {
      activeTabId.value = tabs.value[Math.max(0, index - 1)]?.id ?? "home";
    }
    pendingCloseTab.value = null;
  }

  function onBeforeClose(handler: (tab: WorkTab) => void) {
    beforeCloseHandlers.push(handler);
  }

  function cancelClose() {
    pendingCloseTab.value = null;
  }

  function clearOverflow() {
    overflowMessage.value = "";
  }

  return {
    confirmLeave, documentTarget, selectTab,
    openDocumentTab,
    resetTabsSilently() {
      tabSessions.reset();
      tabs.value = tabs.value.filter(tab => tab.id === "home");
      activeTabId.value = "home";
      pendingCloseTab.value = null;
      overflowMessage.value = "";
    },
    tabs,
    activeTab,
    activeTabId,
    maxTabs,
    overflowMessage,
    pendingCloseTab,
    openTab,
    requestClose,
    closeNow,
    onBeforeClose,
    cancelClose,
    clearOverflow
  };
}
