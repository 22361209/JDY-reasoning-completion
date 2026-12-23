<template>
  <dialog ref="modal" @cancel.prevent="close">
    <h3>生成采购订单 · {{ no }}</h3>
    <template v-if="!result?.orders">
      <button :disabled="busy" @click="reset">整单剩余</button>
      <fieldset :disabled="busy" @input="invalidate">
        <label v-for="row in rows" :key="row.lineId">
          <input type="checkbox" v-model="row.selected" />
          第 {{ row.lineNo }} 行 · {{ row.product }} · 可转 {{ row.remaining }}
          <input v-model="row.qty" inputmode="decimal" :disabled="!row.selected" aria-label="本次转单量" />
        </label>
      </fieldset>
      <button :disabled="busy || !rows.some(r=>r.selected)" @click="run(true)">重新预览</button>
      <section v-for="group in result?.groups" :key="group.supplierCode">
        <b>{{ group.supplierName }} · {{ group.key.currencyCode }} · 汇率 {{ group.key.exchangeRate }} · 合计 {{ group.total }}</b>
        <div v-for="line in group.lines" :key="line.sourceLineNo">第 {{ line.sourceLineNo }} 行 × {{ line.qty }}</div>
      </section>
      <p v-for="block in result?.blockers" :key="block.lineNo">第 {{ block.lineNo }} 行 · {{ block.reasons.join('、') }}。取消勾选或清理下游后反审核补录。</p>
      <div v-for="d in result?.drafts" :key="d.billNo+'-'+d.lineNo">在途草稿 {{ d.billNo }} · 第 {{ d.lineNo }} 行 · 数量 {{ d.qty }}</div>
      <label v-if="result?.drafts?.length"><input v-model="confirmDrafts" :disabled="busy" type="checkbox" @change="requestKey.reset()" />确认仍要生成新草稿</label>
      <button :disabled="busy || !canConfirm(result,confirmDrafts)" @click="run(false)">确认生成</button>
    </template>
    <button v-for="order in result?.orders" :key="order.id" @click="emit('open',order.billNo);close()">{{ order.billNo }}</button>
    <p role="alert">{{ error }}</p>
    <button @click="close">关闭</button>
  </dialog>
</template>
<script setup lang="ts">
import { ref, onMounted, onBeforeUnmount } from "vue";
import { canConfirm, retryKey } from "../../../app/requisition";
import { convertOrders, type Conversion } from "../../../services/purchasePlanningApi";
import type { PurchasePlanningEntryLine } from "./PurchasePlanningEntryTable.vue";
const props=defineProps<{no:string;id:string;version:string;lines:PurchasePlanningEntryLine[]}>();
const emit=defineEmits<{close:[];open:[no:string]}>();
const modal=ref<HTMLDialogElement>();
const controller=new AbortController();
const result=ref<Conversion>();
const error=ref("");
const busy=ref(false);
const confirmDrafts=ref(false);
const requestKey=retryKey();
const rows=ref(props.lines.map(l=>({lineId:l.id,lineNo:l.lineNo,product:l.productName,
  remaining:String(l.remainingQty),qty:String(l.remainingQty),selected:Number(l.remainingQty)>0})));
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
    row.selected=Number(row.remaining)>0;
  }
  void run(true);
}
async function run(preview:boolean) {
  if (busy.value || (!preview && !canConfirm(result.value,confirmDrafts.value))) return;
  busy.value=true;
  error.value="";
  if(preview) invalidate();
  const allRemaining=rows.value.every(r=>r.selected===(Number(r.remaining)>0) && r.qty===r.remaining);
  const lines=allRemaining?undefined:rows.value.filter(r=>r.selected).map(({lineId,qty})=>({lineId,qty}));
  try {
    const res=await convertOrders(props.no,{id:props.id,expectedVersion:props.version,lines,allRemaining,
      confirmDrafts:confirmDrafts.value,requestId:preview?undefined:requestKey.get()},preview,controller.signal);
    if(controller.signal.aborted) return;
    if(res.ok) result.value=res.data;
    else error.value=res.message;
  } finally { busy.value=false; }
}
function close(){controller.abort();emit("close");}
onMounted(()=>{modal.value?.showModal();reset();});
onBeforeUnmount(()=>controller.abort());
</script>
<style scoped>
dialog { width:min(680px,90vw); max-height:80vh; overflow:auto; border:1px solid #cbd5e1; border-radius:8px; padding:24px }
label,section { display:block; margin:10px 0 }
button { padding:6px 12px; margin:6px }
p { color:#a43b1c }
</style>
