<template>
  <dialog ref="modal" @cancel.prevent>
    <ModalClose :disabled="writing" @close="close" />
    <h3>生成采购订单 · {{ no }}</h3>
    <template v-if="!result?.orders">
      <button :disabled="busy" @click="reset">整单剩余</button>
      <fieldset :disabled="busy" @input="invalidate">
        <label v-for="row in rows" :key="row.lineId">
          <input type="checkbox" v-model="row.selected" :disabled="scaled(row.remaining,4)<=0n" />
          第 {{ row.lineNo }} 行 · {{ row.product }} · 可转 {{ row.remaining }}
          <input v-model="row.qty" inputmode="decimal" :disabled="!row.selected" aria-label="本次转单量" />
        </label>
      </fieldset>
      <button :disabled="busy || !rows.some(r=>r.selected)" @click="run(true)">重新预览</button>
      <section v-for="group in result?.groups" :key="`${group.supplierCode}:${group.key.currencyCode}:${group.key.exchangeRate}`">
        <b>{{ group.supplierName }} · {{ group.key.currencyCode }} · 汇率 {{ group.key.exchangeRate }} · 合计 {{ group.total }}</b>
        <div v-for="line in group.lines" :key="line.sourceLineNo">第 {{ line.sourceLineNo }} 行 × {{ line.qty }}</div>
      </section>
      <p v-for="block in result?.blockers" :key="block.lineNo">第 {{ block.lineNo }} 行 · {{ block.reasons.join('、') }}。取消勾选或清理下游后反审核补录。</p>
      <div v-for="d in result?.drafts" :key="d.billNo+'-'+d.lineNo">在途草稿 {{ d.billNo }} · 第 {{ d.lineNo }} 行 · 数量 {{ d.qty }}</div>
      <label v-if="result?.drafts?.length"><input v-model="confirmDrafts" :disabled="busy" type="checkbox" @change="requestKey.reset()" />确认仍要生成新草稿</label>
    </template>
    <button v-for="order in result?.orders" :key="order.id" @click="emit('open',order.billNo);close()">{{ order.billNo }}</button>
    <p role="alert">{{ error }}</p>
    <div class="dialog-actions">
      <button :disabled="writing" @click="close">关闭</button>
      <button v-if="!result?.orders" class="primary-action" :disabled="busy || !canConfirm(result,confirmDrafts)" @click="run(false)">确认生成</button>
    </div>
  </dialog>
</template>
<script setup lang="ts">
import { ref, onMounted, onBeforeUnmount } from "vue";
import { modalLayer } from "../../workspace/overlayStack";
import { readWithin } from "../../../services/readWithin";
import { scaled } from "../../../app/tradeMath";
import { validQuantity, canConfirm, retryKey } from "../../../app/requisition";
import { convertOrders, type Conversion } from "../../../services/purchasePlanningApi";
import type { PurchasePlanningEntryLine } from "./PurchasePlanningEntryTable.vue";
const props=defineProps<{no:string;id:string;version:string;lines:PurchasePlanningEntryLine[]}>();
const emit=defineEmits<{close:[];open:[no:string];converted:[orders:NonNullable<Conversion["orders"]>]}>();
const modal=ref<HTMLDialogElement>();
let controller:AbortController|undefined;
const result=ref<Conversion>();
const error=ref("");
const busy=ref(false), writing=ref(false);
const confirmDrafts=ref(false);
const requestKey=retryKey();
const rows=ref(props.lines.map(l=>({lineId:l.id,lineNo:l.lineNo,product:l.productName,
  remaining:String(l.remainingQty??"0"),qty:String(l.remainingQty??"0"),selected:scaled(l.remainingQty,4)>0n})));
function invalidate() {
  result.value=undefined;
  requestKey.reset();
  confirmDrafts.value=false;
  error.value="";
}
function reset() {
  invalidate();
  for(const row of rows.value) {
    row.qty=row.remaining;
    row.selected=scaled(row.remaining,4)>0n;
  }
  void run(true);
}
async function run(preview:boolean) {
  if (busy.value || (!preview && !canConfirm(result.value,confirmDrafts.value))) return;
  if(preview) invalidate();
  if(!rows.value.some(r=>r.selected)) {
    error.value=rows.value.some(r=>scaled(r.remaining,4)>0n)?"请选择转单行。":"本单已无可转余量。";
    return;
  }
  const invalid=rows.value.find(r=>r.selected && !validQuantity(r.qty,r.remaining));
  if(invalid) {
    error.value=`第 ${invalid.lineNo} 行转单量须为正数，最多四位小数，且不能超过 ${invalid.remaining}。`;
    return;
  }
  busy.value=true;
  writing.value=!preview;
  error.value="";
  controller?.abort();
  const current=controller=new AbortController();
  const allRemaining=rows.value.every(r=>r.selected===(scaled(r.remaining,4)>0n)
    && (!r.selected || scaled(r.qty,4)===scaled(r.remaining,4)));
  const lines=allRemaining?undefined:rows.value.filter(r=>r.selected).map(({lineId,qty})=>({lineId,qty}));
  try {
    const submit=(signal:AbortSignal)=>convertOrders(props.no,{id:props.id,expectedVersion:props.version,lines,allRemaining,
      confirmDrafts:confirmDrafts.value,requestId:preview?undefined:requestKey.get()},preview,signal);
    const res=preview ? await readWithin(submit,current.signal) : await submit(current.signal);
    if(current.signal.aborted || current!==controller) return;
    if(res.ok) {
      result.value=res.data;
      if(res.data?.orders) emit("converted",res.data.orders);
    } else {
      if(res.status===409) invalidate();
      error.value=res.message;
    }
  } catch (e) {
    if (!current.signal.aborted && current===controller)
      error.value=e instanceof Error ? e.message : "请求失败，请重试";
  } finally {
    if(current===controller) busy.value=writing.value=false;
  }
}
function close(){
  if (writing.value) return;
  controller?.abort();
  emit("close");
}
let release:(()=>void)|undefined;
onMounted(()=>{
  if(modal.value) {
    release=modalLayer(modal.value,close);
    modal.value.showModal();
  }
  reset();
});
onBeforeUnmount(()=>{controller?.abort();modal.value?.close();release?.();});
</script>
<style scoped>
dialog { width:min(680px,90vw); max-height:80vh; overflow:auto; border:1px solid #cbd5e1; border-radius:8px; padding:24px }
label,section { display:block; margin:10px 0 }
button { padding:6px 12px; margin:6px }
p { color:#a43b1c }
</style>
