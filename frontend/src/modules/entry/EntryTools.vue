<template>
  <div ref="root" style="display:contents" @entry-preview="open" @paste.capture="specialPaste"
    @focusin="selectRow" @click.capture="selectRow($event); beforeAction($event)" @keydown.capture="reverse" @keydown="move" @input="edited" @change="edited" @entry-reference-change="edited" @focusout="blurLookup">
    <input v-if="tab.documentType!=='purchaseRequisition' && grid.grid?.paste && grid.grid.emptyPaste?.()!==false && grid.grid.editable() && !grid.grid.rows().length" class="paste-start"
      data-testid="paste-start" placeholder="在此粘贴编码和数量" aria-label="在此粘贴编码和数量">
    <slot/>
    <LinePanel v-if="grid.grid && tab.documentType && !['bom','cashTransfer'].includes(tab.documentType)
        && !tab.loadingDetail && !tab.loadFailed && !tab.externalConflict && tabs.activeTab.value.id===tab.id"
      :type="tab.documentType" :bill-no="tab.billNo" :line="contextRow" :party="grid.grid.party?.()">
      <template #extra-sections="scope"><section v-if="co?.banner.value" class="co-card"><strong>单据协同</strong><p><ControlIcon v-if="co.urgent.value?.urgentPriority && co.dismissed.value !== co.urgent.value.id" name="urgent" />{{co.banner.value}}</p><button @click="co.drawer.value=true" type="button">查看待办</button></section><slot name="extra-sections" v-bind="scope" /></template>
    </LinePanel>
    <dialog ref="dialog" class="paste" data-testid="entry-preview" @cancel.prevent>
      <header><strong>粘贴预览 · {{ rows.length }} 行</strong>
        <label><input type="checkbox" v-model="onlyErrors" data-testid="only-errors">只看异常 / 多候选行</label>
        <button type="button" :disabled="busy" @click="close">取消</button>
        <button class="primary-action" type="button" data-testid="apply-paste" :disabled="busy || !ready.length || !active() || !grid.grid?.editable()" @click="apply">确认粘贴 {{ ready.length }} 行</button>
        <ModalClose inline :disabled="busy" @close="close" />
      </header>
      <p v-if="options?.hint">{{ options.hint }}</p>
      <p role="status">{{ notice || (ready.length < rows.length ? '仅写入就绪行，未解决行将跳过。' : '全部就绪') }}</p>
      <div class="preview-scroll">
        <TableCore test-id="paste-preview" table-label="粘贴预览" fill-last
          :columns="previewColumns" :rows="visible" :row-key="row => row.rowIndex" :pad-rows="false"
          :row-class="row => row.error ? row.error==='请选择物料'?'choose':'bad':'good'">
          <template #header-cell="{ column }">{{ column.title }}</template>
          <template #cell="{ row, column }">
            <template v-if="column.key === 'rowIndex'">{{ row.rowIndex+1 }}</template>
            <template v-else-if="column.key === 'price'">{{ row.price || "—" }}</template>
            <template v-else-if="column.key === 'item'">
              <select v-if="row.result.status==='CANDIDATES'" v-model="choices[row.rowIndex]" :disabled="busy">
                <option :value="undefined">请选择</option>
                <option v-for="p in row.result.candidates" :key="p.productId" :value="p">{{ p.code }} · {{ p.name }} {{ p.spec }}</option>
              </select><span v-else>{{ row.item?.name }}</span>
              <div v-if="hasPo" class="preview-po">客户订单号 {{ row.customerPoNo || "—" }}</div>
            </template>
            <template v-else-if="column.key === 'error'">{{ row.error || '就绪' }}</template>
            <template v-else>{{ row[column.key] }}</template>
          </template>
        </TableCore>
      </div>
    </dialog>
  </div>
</template>
<script setup lang="ts">
import TableCore, { type TableCoreColumn } from "../../components/table/TableCore.vue"
import { showLayer } from "../workspace/overlayStack";
let releaseDialog: (() => void) | undefined;
import ControlIcon from "../../components/ui/ControlIcon.vue";
import {inject as injectCo} from "vue";
import {collaborationKey} from "../collaboration/collaboration";
const co=injectCo(collaborationKey,null);
import {shallowRef} from "vue";
import LinePanel from "../workspace/LinePanel.vue";
import {computed,nextTick,onBeforeUnmount,onMounted,provide,ref,shallowReactive,watch} from "vue";
import {useTabStore,type WorkTab} from "../../stores/tabs";
import {useSessionStore} from "../../stores/session";
import {onDocumentMutated} from "../workspace/workspaceEvents";
import {pasteColumns,isStructuredEntryClipboard} from "../../app/entryPaste";
import {resolvePasteItems,type PasteCandidate,type PasteRow} from "../../services/workspaceApi";
import {cancelSearch} from "./useMasterTypeahead";
import {fetchMasterCandidates} from "../../services/masterCandidateApi";
import {verticalTarget,nativeArrow,gridMove,shortcut,canSubmit,fieldError,type EntryError} from "./useEntryKeyboard";
import {verifyPasteCodes,pasteRowsVisible,oneStep,exceptional,previewRow,type PasteOptions,type GridScope} from "./useEntryPaste";
const props=defineProps<{tab:WorkTab}>();
const tabs=useTabStore(), session=useSessionStore();
const grid=shallowReactive<GridScope>({capture,clear});
provide("entry-grid",grid);
const root=ref<HTMLElement>(),dialog=ref<HTMLDialogElement>();
const active=()=>tabs.activeTab.value.id===props.tab.id && !props.tab.externalConflict && !props.tab.loadingDetail && !props.tab.loadFailed && !props.tab.lockReadOnly;
const undoable=ref(false), history=oneStep();
let revision=0;
function clear(){clearError();revision++;history.clear();undoable.value=false;}
function capture(){
  const g=grid.grid;
  if (!active() || !g?.editable()) return;
  const started=revision;
  const before=JSON.stringify(g.snapshot?.() ?? g.rows());
  return ()=>{
    if (started!==revision || !active() || grid.grid!==g || before===JSON.stringify(g.snapshot?.() ?? g.rows())) return;
    revision++;
    history.record(()=>{
      const lines=g.rows();
      if(g.restore) g.restore(JSON.parse(before));
      else lines.splice(0,lines.length,...JSON.parse(before));
      g.dirty();
    });
    undoable.value=true;
  };
}
function undo(){
  if (!active() || !grid.grid?.editable() || props.tab.pendingWrites || props.tab.settling) return;
  history.undo();clear();
}
const off=onDocumentMutated(event=>{
  if(event.accountSetId===session.accountSetId.value && event.documentType===props.tab.documentType && event.billNo===props.tab.billNo) clear();
});
watch(()=>props.tab.billNo,clear);
watch(()=>[props.tab.loadingDetail,props.tab.externalConflict,props.tab.dirty],([loading,conflict,dirty])=>{
  if(loading || conflict || !dirty) clear();
},{flush:"sync"});
let controller:AbortController|undefined, options:PasteOptions|undefined;
const inputs=ref<ReturnType<typeof pasteColumns>>([]), results=ref<PasteRow[]>([]);
const choices=ref<Record<number,PasteCandidate>>({});
const notice=ref(""),busy=ref(false),onlyErrors=ref(false);
const hasPo=computed(()=>inputs.value.some(row=>row.customerPoNo!==undefined) && options?.documentType==="salesOrder");
const hasPrice=computed(()=>inputs.value.some(row=>!!row.price));
watch(()=>active() && !!grid.grid?.editable(),ok=>{
  if(!ok){clear();if(dialog.value?.open || controller) close();}
},{flush:"sync"});
watch(()=>session.accountSetId.value,()=>{clear();close();},{flush:"sync"});
const rows=computed(()=>results.value.map(result=>{
  const input=inputs.value[result.rowIndex];
  return {...input,result,...previewRow(input,result,choices.value[result.rowIndex],options)};
}));
const visible=computed(()=>rows.value.filter(row=>!onlyErrors.value || exceptional(row)));
const ready=computed(()=>rows.value.filter(row=>!row.error));
function close(){
  controller?.abort();controller=undefined;options=undefined;
  releaseDialog?.(); releaseDialog=undefined;
  inputs.value=[];results.value=[];choices.value={};onlyErrors.value=false;busy.value=false;
}
const chosen=shallowRef<unknown>();
const contextRow=computed(()=>{
  const rows=grid.grid?.rows() || [];
  return (rows.includes(chosen.value) ? chosen.value : rows[0]) as {productCode?:string;warehouseCode?:string}|undefined;
});
function selectRow(event:Event) {
  const row=(event.target as Element).closest<HTMLTableRowElement>(".entry-table:not(.component-demand-table) tbody tr");
  if (!row || !grid.grid) return;
  const rows=grid.grid.rows();
  if (row.dataset.gridIndex!==undefined) {
    chosen.value=rows[Number(row.dataset.gridIndex)];
    return;
  }
  const no=row.dataset.lineNo;
  chosen.value=no ? rows.find(item=>String((item as {lineNo?:number}).lineNo)===no) ?? rows[Number(no)-1]
    : rows[row.sectionRowIndex];
}
function specialPaste(event:ClipboardEvent){
  const input=event.target as HTMLElement;
  if ((!input.closest(".entry-table:not(.component-demand-table) tbody") && input.dataset.testid!=="paste-start") || !grid.grid?.paste || !grid.grid.editable() || !active()) return;
  const text=event.clipboardData?.getData("text/plain") || "";
  if(!isStructuredEntryClipboard(text)) return;
  const row=input.closest("tr");
  const number=row?.dataset.lineNo || row?.dataset.testid?.match(/-row-(\d+)$/)?.[1];
  const index=row?.dataset.gridIndex!=null ? parseInt(row.dataset.gridIndex,10) : number ? parseInt(number,10)-1 : row?.sectionRowIndex ?? 0;
  const config=grid.grid.paste(index);
  if(!config) return;
  event.preventDefault();
  const body=row?.closest("tbody");
  config.current=()=>!body || (body.isConnected && pasteRowsVisible(Array.from(body.rows)));
  void preview(text,config);
}
function open(e:Event){const {text,options}= (e as CustomEvent).detail;void preview(text,options);}
const filterWarning="当前表格已启用列筛选，请先清除筛选后再批量粘贴";
async function preview(text:string,config:PasteOptions){
  if(!active() || !grid.grid?.editable()) return;
  close();
  controller=new AbortController();
  const {signal}=controller;
  options=config;
  if (dialog.value) releaseDialog = showLayer(dialog.value, () => { if (!busy.value) close(); });
  notice.value="正在核对编码…";
  try {
    if(config.current && !config.current()){notice.value=filterWarning;return;}
    inputs.value=pasteColumns(text);
    if(!inputs.value.length || inputs.value.length>200){notice.value="请一次粘贴 1 至 200 行";return;}
    if(config.verify){
      const found=await verifyPasteCodes(inputs.value.map(row=>row.rawCode),signal,config.verify);
      if(signal.aborted) return;
      const warehouses=config.warehouse
        ? await verifyPasteCodes(inputs.value.map(row=>row.rawWarehouse),signal,config.warehouse) : undefined;
      if(signal.aborted) return;
      results.value=inputs.value.map(({rowIndex,rawCode,rawWarehouse})=>{
        const item=found.get(rawCode);
        const invalid=rawWarehouse && warehouses?.get(rawWarehouse)!==true;
        return {rowIndex,status:item?"UNIQUE":"NOT_FOUND",candidates:item?[item]:[],
          warehouseCode:invalid?undefined:rawWarehouse || item?.defaultWarehouseCode,
          warehouseStatus:invalid?"WAREHOUSE_UNRESOLVED":undefined};
      });
    } else {
      const mode=grid.grid?.mode?.() ?? "BOTH";
      if(mode!=="OWN" && !config.partnerId && config.partyCode?.trim()){
        const code=config.partyCode.trim();
        const source=config.documentType.startsWith("purchase")?"supplier-master-selector":"customer-master-selector";
        const result=await fetchMasterCandidates(source,{keyword:"",columnFilters:{code:{operator:"等于",value:code}},page:1,pageSize:2},signal);
        if(signal.aborted) return;
        if(!result.ok){notice.value=result.message || "往来方查询失败，请稍后重试";return;}
        const match=result.data?.rows[0];
        if(result.data?.total===1 && match?.code===code && match.id) config.partnerId=String(match.id);
      }
      if(mode==="PARTNER" && !config.partnerId){notice.value="请先选择往来方";return;}
      const valid=inputs.value.filter(row=>row.rawCode && row.rawCode.length<=256 && row.rawWarehouse.length<=256);
      if(!valid.length){
        results.value=inputs.value.map(({rowIndex})=>({rowIndex,status:"NOT_FOUND",candidates:[]}));
        notice.value="";return;
      }
      const response=await resolvePasteItems({documentType:config.documentType,partnerId:config.partnerId||undefined,codeMode:mode,
        items:valid.map(({rowIndex,rawCode,rawWarehouse})=>({rowIndex,rawCode,rawWarehouse:rawWarehouse||undefined}))},
        {accountSetId:session.accountSetId.value,signal});
      if(signal.aborted) return;
      if(!response.ok){
        notice.value=response.accountConflict?"账套已切换，请刷新后重试"
          :response.status===403?"无权解析此单据的粘贴内容":"解析失败，请核对编码、往来方与权限后重试";
        return;
      }
      if(response.data.items.length!==valid.length || response.data.items.some((r,i)=>r.rowIndex!==valid[i].rowIndex)){
        notice.value="解析结果与粘贴行不一致，请重试";
        return;
      }
      results.value=inputs.value.map(({rowIndex})=>response.data.items.find(r=>r.rowIndex===rowIndex) ??
        {rowIndex,status:"NOT_FOUND",candidates:[]});
    }
    notice.value="";
  } catch(error){
    if(!signal.aborted) notice.value=error instanceof Error && /^(子件|仓库)查询失败，请稍后重试$/.test(error.message)
      ?error.message:"请检查粘贴格式及引号。";
  }
}
async function apply(){
  const op=options;
  if(op?.current && !op.current()){notice.value=filterWarning;return;}
  if(!op || !controller || busy.value || !ready.value.length || !active() || !grid.grid?.editable()) return;
  busy.value=true;
  const done=capture();
  try {
    const error=await op.apply(ready.value.map(({result,item,qty,price,customerPoNo})=>({
      ...(op.documentType==="salesOrder" ? {customerPoNo} : {}),
      productId:item!.productId,productCode:item!.code,productName:item!.name,spec:item!.spec,unit:item!.unit,
      warehouseCode:result.warehouseCode || op.fallback || "",qty,unitPrice:price||null,priceSource:price?"MANUAL":"UNPRICED",taxRate:13,lineRemark:""
    })),controller.signal);
    if(op!==options) return;
    if(error) notice.value=error;
    else {done?.();close();}
  } catch {if(op===options) notice.value="分录未能写入，请检查后重试。";}
  finally {if(op===options) busy.value=false;}
}
const controls="input:not([disabled]):not([readonly]):not([type=hidden]):not([type=checkbox]),select:not([disabled]),textarea:not([disabled]):not([readonly])";
const fields=(el:Element)=>Array.from(el.querySelectorAll<HTMLElement>(controls)).filter(x=>x.getClientRects().length);
function focus(el?:HTMLElement){
  if(!el) return;
  el.focus({preventScroll:true});
  el.scrollIntoView({block:"nearest",inline:"nearest",behavior:"smooth"});
  if(el instanceof HTMLInputElement && el.type==="text") el.select();
}
function reverse(e:KeyboardEvent){
  if(e.key!=="Enter" || (e.isComposing || e.keyCode===229) || menu(e.target as HTMLElement)) return;
  if(e.shiftKey) {move(e); if(e.defaultPrevented) e.stopPropagation();}
  else if((e.target as HTMLElement).closest('[data-testid="entry-table-core"] tbody')){
    const count=grid.grid?.rows().length;
    const done=capture();
     requestAnimationFrame(()=>{if(count!==grid.grid?.rows().length) done?.();});
  }
}
function menu(el:HTMLElement) {
  const picker=el.closest(".reference-picker")
  // Vue patches aria-expanded on its next tick. Enter can close the popover synchronously.
  if (picker) return !!picker.querySelector('[role="listbox"]:popover-open')
  const lookup=el.closest(".master-selector, .master-lookup-control")
  return !!lookup && (!!lookup.querySelector('[aria-expanded="true"]') ||
    Array.from(lookup.querySelectorAll(".master-selector__menu button, [role=option], .master-lookup-menu button"))
      .some(option=>option.getClientRects().length>0))
}
function move(e:KeyboardEvent){
  const el=e.target as HTMLInputElement;
  if(!props.tab.documentType || !active() || e.defaultPrevented || (e.isComposing || e.keyCode===229) || e.ctrlKey || e.metaKey || e.altKey || !el.matches(controls) ||
     el.closest("dialog,.modal-mask,thead") || el.tagName==="TEXTAREA") return;
  const table=el.closest("tbody");
  if(nativeArrow(el.tagName,e.key) || menu(el)) return;
  if(!table && e.key!=="Enter") return;
  const getRows=()=>table ? Array.from(table.rows).map(fields).filter(r=>r.length) : [fields(root.value!)];
  const current=getRows(),r=current.findIndex(row=>row.includes(el));
  if(r<0) return;
  if(table && (e.key==="ArrowUp" || e.key==="ArrowDown")){
    const index=(x:HTMLElement)=>x.closest("td")?.cellIndex??-1;
    e.preventDefault();
    focus(verticalTarget(current,r,index(el),e.key==="ArrowUp"?-1:1,index));
    return;
  }
  const target=gridMove(e.key,e.shiftKey,current.map(row=>row.length),r,current[r].indexOf(el),
    el.selectionStart===0 && el.selectionEnd===0,el.selectionStart===el.value.length && el.selectionEnd===el.value.length,menu(el));
  if(!target) return;
  e.preventDefault();
  if(target.insert && table && grid.grid?.editable() && grid.grid.add){
    const done=capture();grid.grid.add();void nextTick(()=>{done?.();focus(getRows()[target.row]?.[0]);});
  } else focus(current[target.row]?.[target.col]);
}
let marked:HTMLElement|undefined;
function blurLookup(event:FocusEvent){
  if((event.target as Element).closest(".master-selector,.master-lookup-control")) cancelSearch();
}
function edited(event:Event){
  const el=event.target as HTMLElement;
  if(el===marked) clearError();
  if(el.closest(".entry-table tbody")){revision++;history.clear();undoable.value=false;}
}
function clearError(){marked?.removeAttribute("aria-invalid");marked=undefined;}
function locate(error:EntryError){
  const page=root.value;
  if(!page || !active()) return;
  const rows=Array.from(page.querySelectorAll(".entry-table tbody:not([aria-hidden]) tr"));
  const region=error.rowKey ? rows.find(row=>row.getAttribute("data-line-no")===error.rowKey)
    ?? rows[parseInt(error.rowKey,10)-1] : page;
  const candidates=Array.from((region??page).querySelectorAll<HTMLElement>(controls));
  const matching=candidates.filter(x=>(x.dataset.testid??"").toLowerCase().includes(error.field));
  const match=matching.find(x=>!(x as HTMLInputElement).value) ?? matching[0];
  const el=match ?? candidates.find(x=>x.getAttribute("aria-invalid")==="true") ?? candidates[0];
  if(!el) return;
  clearError();
  el.closest("details")?.setAttribute("open","");
  el.setAttribute("aria-invalid","true");marked=el;
  reveal(el);
}
function reveal(el:HTMLElement){
  if(!el.getClientRects().length && el.closest(".compact-fields")){
    el.closest(".compact-fields")?.querySelector<HTMLButtonElement>('.field-collapse[aria-expanded="false"]')?.click();
    void nextTick(()=>{if(active() && el.isConnected) focus(el);});
  } else focus(el);
}
function firstInvalid(msg = ""){
  const page=root.value;
  if(!page || !active()) return;
  const source = page.querySelector<HTMLButtonElement>('[data-action="sourceSelect"]:enabled');
  if (msg && source && grid.grid && !grid.grid.rows().length) {
    clearError();
    source.focus();
    return;
  }
  const invalid=page.querySelector<HTMLElement>('input[aria-invalid=true]:not(:disabled)');
  if(invalid && invalid!==marked){reveal(invalid);return;}
  if(msg && /请输入|请核对|请先核对|实发量须大于|请从|请至少|缺少|报废仓|须为|找不到|不允许|第\s*\d+\s*行|不能|无效|请填写|至少保留|请选择|必须|必填|不合法|不正确|请先选择/.test(msg)) locate(fieldError(msg));
}
function validateDate() {
  clearError();
  const badDate = root.value?.querySelector<HTMLInputElement>(".bill-date input:invalid:not(:disabled)");
  if (badDate) {
    reveal(badDate);
    badDate.reportValidity();
    return false;
  }
  requestAnimationFrame(() => firstInvalid());
  return true;
}
provide("entry-date-validation",validateDate);
let saveCommand:(()=>boolean)|undefined;
provide("entry-save",(save:()=>boolean)=>{
  saveCommand=save;
  return ()=>{ if(saveCommand===save) saveCommand=undefined; };
});
function beforeAction(event:MouseEvent){
  const button=(event.target as HTMLElement).closest("button");
  if(!button || !props.tab.documentType || !active()) return;
  const id=button.dataset.testid??"";
  if(/^(save|audit)-/.test(id)){
    if (!validateDate()) {
      event.preventDefault();
      event.stopPropagation();
    }
  } else if(/insert|delete-line|remove|copy-line|add-line|line-copy|line-delete/.test(id) ||
      /插入|删除本行|删除行|移除|新增行|批量填充/.test(button.title+button.innerText)){
    const done=capture();requestAnimationFrame(()=>done?.());
  }
}
function hotkey(e:KeyboardEvent){
  if((e.isComposing || e.keyCode===229) || tabs.activeTab.value.id!==props.tab.id) return;
  const typing=(e.target as HTMLElement)?.matches?.("input,textarea,select,[contenteditable=true]");
  const action=shortcut(e.altKey?e.code:e.key,e.ctrlKey||e.metaKey,e.shiftKey,e.altKey,typing);
  if(!action) return;
  if(document.querySelector("dialog[open],.modal-mask,[role=dialog]:not([hidden])") || !active()) return;
  if(action==="previous" || action==="next"){
    const list=tabs.tabs.value,index=list.findIndex(t=>t.id===props.tab.id);
    if(index<0 || list.length<2 || props.tab.pendingWrites || props.tab.settling) return;
    const target=list[(index+(action==="next"?1:-1)+list.length)%list.length];
    tabs.activeTabId.value=target.id;
    if(tabs.activeTabId.value===target.id) e.preventDefault();
  } else if(action==="undo" && undoable.value){e.preventDefault();undo();}
  else if(action==="save" && props.tab.documentType && canSubmit(active(),!!props.tab.pendingWrites,!!props.tab.settling,e.repeat)){
    if (!saveCommand || grid.grid && !grid.grid.editable()) return;
    if (!validateDate() || saveCommand()) e.preventDefault();
  }
}
provide("entry-validation", (message:string) => {
  if (props.tab.documentType && !dialog.value?.open) void nextTick(() => firstInvalid(message));
});
onMounted(()=>window.addEventListener("keydown",hotkey,true));
onBeforeUnmount(()=>{window.removeEventListener("keydown",hotkey,true);off();close();cancelSearch();clear();});

const previewColumns = computed<TableCoreColumn[]>(() => [
  { key: "rowIndex", title: "行", width: 48 },
  { key: "rawCode", title: "编码", width: 110 },
  { key: "quantity", title: "数量", width: 88, valueType: "quantity" },
  ...(hasPrice.value ? [{ key: "price", title: ready.value.some(row=>row.price) ? "单价（按手工价写入）" : "单价",
    width: 145, valueType: "unitPrice" as const }] : []),
  { key: "rawWarehouse", title: "仓库", width: 90 },
  { key: "item", title: "物料", width: 154 },
  { key: "error", title: "校验", width: 110 }
]);
</script>
<style scoped>
.preview-po{max-width:32ch;white-space:normal;overflow-wrap:anywhere}
.paste-start{height:30px;max-width:228px;border:1px solid #bccbdd;padding-inline:10px}

.paste{width:min(780px,90vw);border:0;border-radius:8px;padding:18px;color:#203552}
.paste::backdrop{background:#14203966}
header{display:flex;align-items:center;gap:16px}header strong{margin-right:auto}
.paste button{padding:5px 12px;border-radius:4px;border:1px solid #ced6df}
.paste button:last-child{background:#135fc8;color:white}
.paste button:disabled{color:var(--uc-disabled-text);background:var(--uc-disabled-bg);border-color:var(--uc-disabled-border);opacity:1;cursor:not-allowed}
.preview-scroll .table-core-frame{height:min(55vh, 380px)}
.preview-scroll :deep(td){white-space:normal;overflow-wrap:anywhere}
.preview-scroll select{max-width:100%}
:deep(.good td:last-child){color:#087344}:deep(.bad td:last-child){color:#b42318}:deep(.choose td:last-child){color:#935700}

:deep(.entry-table tbody tr[data-testid$="-entry-row"] td),
:deep(.entry-table tbody tr[data-entry-kind] td){padding-block:0!important;height:var(--erp-table-row-entry)!important;min-height:0!important;box-sizing:border-box;white-space:nowrap;line-height:16px}
:deep(.entry-table tbody td > *){vertical-align:middle}
</style>
