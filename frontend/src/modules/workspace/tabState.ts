import { isRef, onBeforeUnmount, watch, type Ref } from "vue";
import { tabSessions, useTabStore } from "../../stores/tabs";

// Only explicitly selected business state crosses an unmount. Never retain a component,
// DOM node, request, password, listener or timer in a tab slot.
export function rememberForm(fields: Record<string, unknown>, identity: () => string, writing?: Ref<boolean>) {
  const tab = useTabStore().activeTab.value;
  const slot = tabSessions.slot(tab.id);
  const saved = slot.get("form") as string | undefined;
  if (saved) {
    const record = JSON.parse(saved);
    for (const [key, field] of Object.entries(fields)) {
      if (isRef(field)) field.value = record[key];
      else if (Array.isArray(field)) field.splice(0,field.length,...record[key]);
      else if (field && typeof field === "object") Object.assign(field,record[key]);
    }
  }
  // Copying a BOM temporarily assigns the source ID before clearing it.
  watch(identity, no => { if (no && !tab.documentKey) tabSessions.promote(tab,no); });
  if (isRef(fields.highlightedSourceLineNo) && isRef(fields.highlightedSourceBillNo)) {
    const line = fields.highlightedSourceLineNo;
    const bill = fields.highlightedSourceBillNo;
    watch(()=>tab.sourceLineNo,no=>{ if (no) { line.value=no; bill.value=tab.billNo; } });
  }
  if (writing) watch(writing, busy => { tab.settling = busy; }, {flush:"sync"});
  onBeforeUnmount(() => {
    slot.set("form",JSON.stringify(Object.fromEntries(Object.entries(fields)
      .map(([key, field]) => [key,isRef(field) ? field.value : field]))));
  });
  return Boolean(saved);
}
