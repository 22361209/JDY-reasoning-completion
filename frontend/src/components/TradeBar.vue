<script setup lang="ts">
import { computed, inject, ref, watch, onMounted, onBeforeUnmount } from "vue";
import { currencies } from "../services/partnerMaterialPriceApi";
import { useSessionStore } from "../stores/session";
import { modes, preferenceKey, readMode, type DisplayMode } from "../app/displayMode";
import type { OrderForm } from "../app/documentModel";
import PartnerCandidateModal from "./PartnerCandidateModal.vue";
import { tradeOutput } from "../services/tradeOutput";
import { validRate, allocateFx, tradeAmounts } from "../app/tradeMath";
import { confirmCurrency, changeCurrency, lookup, sourceLocked } from "../app/trade";
const props=defineProps<{form:OrderForm; canOutput?:boolean; editable:boolean}>();
const emit=defineEmits<{dirty:[]; mode:[DisplayMode]; preview:[boolean]}>();
const preview = inject<(() => void) | undefined>("openTradePrintPreview", undefined);
const session=useSessionStore();
const key=computed(()=>preferenceKey(session.authenticatedUsername.value,session.accountSetId.value,props.form.tradeType!));
const mode=ref<DisplayMode>("OWN");
const previewBoth = ref(false);
function hold() {
  previewBoth.value=true;
  emit("preview",true);
}
function release() {
  if (!previewBoth.value) return;
  previewBoth.value=false;
  emit("preview",false);
}
function altDown(e:KeyboardEvent) {
  if (e.key!=="Alt" || e.repeat || e.ctrlKey || e.metaKey || e.isComposing ||
      document.activeElement?.closest("input,select,textarea,[contenteditable=true]") ||
      document.querySelector("dialog[open],.modal-mask,[aria-modal=true]")) return;
  hold();
}
function altUp(e:KeyboardEvent) { if (e.key==="Alt") release(); }
onMounted(()=>{
  window.addEventListener("keydown",altDown);
  window.addEventListener("keyup",altUp);
  window.addEventListener("blur",release);
  document.addEventListener("visibilitychange",release);
});
onBeforeUnmount(()=>{
  window.removeEventListener("keydown",altDown);
  window.removeEventListener("keyup",altUp);
  window.removeEventListener("blur",release);
  document.removeEventListener("visibilitychange",release);
});
const output=ref<DisplayMode>("OWN");
function select(value:DisplayMode, persist=true) {
  release();
  output.value=mode.value=value;
  props.form.outputMode=value;
  emit("mode",value);
  if (persist) try { localStorage.setItem(key.value,value); } catch { /* private browsing */ }
}
watch(key,k=>select(readMode(k),false),{immediate:true});
watch(output,value=>{props.form.outputMode=value;});
watch(()=>props.form.billNo,()=>{output.value=mode.value;});
const locked=computed(()=>!props.editable || Boolean(props.form.sourceOrderNo) || props.form.lines.some(sourceLocked));
const base=computed(()=>allocateFx(props.form.lines.map(l=>
  !props.editable && l.amount!=null && l.priceTaxTotal!=null
    ? {amount:l.amount,priceTaxTotal:l.priceTaxTotal}
    : tradeAmounts(l.qty,l.unitPrice,l.taxRate,l.taxIncluded)
),props.form.exchangeRate)?.header);
function change(event:Event) {
  const input=event.target as HTMLSelectElement;
  const form=props.form;
  if (locked.value || !confirmCurrency(form)) {
    input.value=form.currency ?? "";
    return;
  }
  changeCurrency(form,input.value);
  form.lines.forEach(l=>void lookup(form,l));
  emit("dirty");
}
function rateInput(event:Event) {
  const value=(event.target as HTMLInputElement).value;
  props.form.exchangeRate=value;
  if (props.form.currency && validRate(value)) props.form.fxStatus=undefined;
  emit("dirty");
}
</script>
<template>
  <PartnerCandidateModal :form="form" />
  <div class="trade-bar">
    <label>币种 <select :value="form.currency || ''" :disabled="locked" @change="change"><option v-if="!form.currency" disabled value="">请选择</option><option v-for="c in currencies" :key="c">{{ c }}</option></select></label>
    <label>汇率 <input :value="form.exchangeRate" :readonly="locked || form.currency==='CNY'" inputmode="decimal" placeholder="请输入正汇率" @input="rateInput"></label>
    <strong v-if="form.fxStatus==='LEGACY_UNKNOWN'">汇率缺失，补齐前暂停退冲</strong>
    <span v-else-if="base">本位币参考 · 金额 {{ base.amount }}　税额 {{ base.taxAmount }}　含税金额 {{ base.priceTaxTotal }}</span>
    <div><button v-for="(title,k) in modes" :key="k" type="button" :aria-pressed="(previewBoth?'BOTH':mode)===k" @click="select(k)">{{ title }}</button>
      <button type="button" title="按住 Alt 临时查看双编码" @pointerdown="($event.currentTarget as HTMLElement).setPointerCapture($event.pointerId); hold()"
        @pointerup="release" @pointercancel="release" @lostpointercapture="release" @blur="release"
        @keydown.space.prevent="hold" @keyup.space.prevent="release">按住双显</button>
    </div>
    <template v-if="form.billNo && canOutput">
      <label>打印导出 <select v-model="output"><option v-for="(title,k) in modes" :key="k" :value="k">{{ title }}</option></select></label>
      <button v-if="preview" type="button" @click="preview()">打印预览</button>
      <button type="button" v-for="path in ['print.html','print.pdf','export.csv']" :key="path" @click="tradeOutput(form,path,!!canOutput)">{{ path.split('.')[1].toUpperCase() }}</button>
    </template>
  </div>
</template>
<style scoped>
.trade-bar {display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:6px 10px;font-size:13px;min-width:0}
.trade-bar input {width:110px}
.trade-bar button,.trade-bar select,.trade-bar input {border:1px solid #cad6e1;background:white;padding:4px 8px;border-radius:4px}
.trade-bar button[aria-pressed=true] {background:#1767ba;color:white}
.trade-bar strong {color:#ad4508}
</style>
