<template>
  <span class="uc-lookup partner-lookup" :title="hint">
    <input ref="input" :aria-label="label" :value="text" autocomplete="off" :disabled="!partner"
      :placeholder="hint" @focus="resume" @input="type" @keydown="keys" @blur="blur" @paste="emit('paste',$event)" />
    <button class="selector-trigger" type="button" :aria-label="'选择'+label" :disabled="!partner"
      @mousedown.prevent @click="browse">…</button>
    <div ref="menu" popover="manual" class="partner-results" @mousedown.prevent>
      <div v-if="message" role="status">{{ message }}</div>
      <button v-for="(row,i) in rows" :key="row.mappingId" type="button" :class="{active:i===index}"
        @click="choose(row)" @mouseenter="index=i">
        <strong>{{ row.partnerProductCode }}</strong>　{{ row.productCode }}　{{ row.productName }} {{ row.spec }}
      </button>
    </div>
  </span>
</template>
<script setup lang="ts">
import { computed, ref, watch, onBeforeUnmount, nextTick } from "vue";
import { useSessionStore } from "../stores/session";
import { partnerMaterialPriceApi, type PriceCandidate } from "../services/partnerMaterialPriceApi";
import type { OrderForm, OrderLineForm } from "../app/documentModel";
import { applyMapping, canLookup, sourceLocked, invalidate, clearPrice, lineEditVersion } from "../app/trade";

type Candidate=PriceCandidate & {exactMatch:boolean};
const props=defineProps<{form:OrderForm;line:OrderLineForm;fixed?:boolean}>();
const emit=defineEmits<{changed:[];paste:[event:ClipboardEvent]}>();
const session=useSessionStore();
const supplier=computed(()=>props.form.tradeType?.startsWith("purchase"));
const partner=computed(()=>props.form.tradeType==="purchaseRequisition" ? props.line.supplierId : props.form.partyId);
const name=computed(()=>supplier.value?"供应商":"客户");
const label=computed(()=>name.value+"料号");
const hint=computed(()=>!partner.value?"请先选择"+name.value:props.line.productCode && !props.line.partnerMaterialCode?"未维护":"");
const input=ref<HTMLInputElement>(), menu=ref<HTMLElement>();
const text=ref(""), rows=ref<Candidate[]>([]), index=ref(-1), message=ref("");
let candidateVersion=0;
let request:AbortController|undefined, timer:ReturnType<typeof setTimeout>|undefined;
function close() {
  clearTimeout(timer);
  request?.abort();
  request=undefined;
  rows.value=[];
  index.value=-1;
  menu.value?.hidePopover();
}
function reset() {
  close();
  delete props.line.pendingPartnerCode;
  text.value=partner.value ? props.line.partnerMaterialCode ?? "" : "";
}
function resume() {
  if (props.line.pendingPartnerCode!==undefined) void search(text.value.trim(),true);
}
watch([partner,()=>props.line],([next,line],[previous,prior])=>{
  if (prior===line && previous && previous!==next) {
    clearPrice(line,line.priceSource==="MANUAL");
    reset();
  }
},{flush:"sync"});
// Editing a price, tax basis or product supersedes an unfinished reverse lookup, including its debounce.
watch([()=>props.line.unitPrice,()=>props.line.taxRate,()=>props.line.taxIncluded,()=>props.line.productId],()=>{
  if (request || props.line.pendingPartnerCode!==undefined) reset();
},{flush:"sync"});
watch(()=>props.form.currency,()=>{
  reset();
  text.value="";
  message.value="";
},{flush:"sync"});
watch([partner,()=>props.line,()=>props.line.productCode,()=>props.line.partnerMaterialCode,
  session.masterDataSessionKey,session.accountSetId],()=>{
  close();
  message.value="";
  text.value=partner.value ? props.line.pendingPartnerCode ?? props.line.partnerMaterialCode ?? "" : "";
},{immediate:true,flush:"sync"});
onBeforeUnmount(close);
function show(note="") {
  if (!input.value || !menu.value || document.activeElement!==input.value) return;
  message.value=note;
  const bounds=input.value.getBoundingClientRect();
  const above=bounds.bottom>window.innerHeight-240;
  Object.assign(menu.value.style,{left:Math.max(4,Math.min(bounds.left,innerWidth-440))+"px",
    top:above?"auto":bounds.bottom+4+"px",bottom:above?innerHeight-bounds.top+4+"px":"auto"});
  menu.value.showPopover();
}
function choose(row:Candidate) {
  if (!partner.value || partner.value!==row.partnerId || !canLookup(props.form) ||
      sourceLocked(props.line) || !rows.value.includes(row)) return;
  if (candidateVersion!==lineEditVersion(props.line)) { reset(); return; }
  if (props.fixed && row.productId!==props.line.productId) { show(label.value+"与申请物料不符"); return; }
  applyMapping(props.line,row,!props.fixed);
  reset();
  emit("changed");
}
async function search(q:string,exact:boolean) {
  close();
  const partnerId=partner.value, currencyCode=props.form.currency;
  if (!partnerId || !canLookup(props.form)) return;
  if (!currencyCode) { show("请先选择币种"); return; }
  const version=lineEditVersion(props.line);
  const {signal}=request=new AbortController();
  const api=partnerMaterialPriceApi(supplier.value?"supplier":"customer",session.accountSetId.value,signal);
  try {
    const list=await api<Candidate[]>("suggestions?"+new URLSearchParams({partnerId,currencyCode,q}));
    if (signal.aborted || partnerId!==partner.value || currencyCode!==props.form.currency) return;
    if (version!==lineEditVersion(props.line)) { reset(); return; }
    candidateVersion=version;
    rows.value=list.filter(c=>c.partnerId===partnerId);
    const matches=rows.value.filter(c=>c.exactMatch);
    if (q && exact && matches.length===1) { choose(matches[0]); return; }
    show(!rows.value.length?"该"+name.value+"未关联此料号":matches.length>1?"请选择对应的本厂物料":"");
  } catch { if (!signal.aborted) show("料号查询失败，请重试"); }
}
function type(event:Event) {
  close();
  if (!partner.value) return;
  invalidate(props.line);
  text.value=(event.target as HTMLInputElement).value;
  props.line.pendingPartnerCode=text.value;
  if (!(event as InputEvent).isComposing) timer=setTimeout(()=>search(text.value.trim(),true),180);
}
function browse() { input.value?.focus(); void search("",false); }
function blur() {
  const q=text.value.trim();
  menu.value?.hidePopover();
  if (!q || q===props.line.partnerMaterialCode) reset();
  else if (props.line.pendingPartnerCode!==undefined) void search(q,true);
}
function keys(event:KeyboardEvent) {
  if (event.isComposing) return;
  if (!["F7","ArrowDown","ArrowUp","Escape","Enter"].includes(event.key)) return;
  event.preventDefault();
  event.stopPropagation();
  if (event.key==="Escape") reset();
  else if (event.key==="F7") browse();
  else if (event.key==="Enter") {
    if (rows.value[index.value]) choose(rows.value[index.value]);
    else void search(text.value.trim(),true);
  } else if (!rows.value.length) void search(text.value.trim(),false);
  else {
    index.value=(index.value+(event.key==="ArrowDown"?1:-1)+rows.value.length)%rows.value.length;
    void nextTick(()=>menu.value?.querySelector(".active")?.scrollIntoView({block:"nearest"}));
  }
}
</script>
<style scoped>
.partner-results { position:fixed; margin:0; width:min(430px,94vw); max-height:218px; padding:4px; color:#263850; background:white; border:1px solid #a4b9d4; border-radius:5px; box-shadow:0 4px 14px #172b4726; }
.partner-results > button,.partner-results > div { display:block; text-align:left; width:100%; padding:7px; color:inherit; background:white; border:0; }
.partner-results > button.active { background:#e5f0ff; }
</style>
