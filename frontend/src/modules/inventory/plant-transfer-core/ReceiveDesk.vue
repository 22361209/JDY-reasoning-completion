<script setup lang="ts">
import FeedbackToast from "../../../components/FeedbackToast.vue";
import { ref, watch } from "vue";
import { clientUuid } from "../../../services/clientUuid";
import { useTransfer, useTransferDirty } from "./useTransfer";
import { normalizeTicket, ScopeConflict, TransferError, type Shipment } from "./transferApi";
import { encodeTransferQr, sameReceiptLine, type Receipt, type PendingTransfer } from "./plantTransferModel";
import MobileTransferReceiveView from "./MobileTransferReceiveView.vue";

const props=defineProps<{active:boolean}>();
const emit=defineEmits<{leave:[];dirty:[value:boolean]}>();
const {api,can,scope,current,error,blocked,run,busy,writing,read,cancelRead}=useTransfer(true);
const pending=ref<Shipment[]>([]);
const recovery=ref<{id:string; row:Receipt}>();
const uncertain=ref(false),forbidden=ref(false),edited=ref(false);
const flow={busy,writing,uncertain};
defineExpose({writing,uncertain,edited});
const notice=ref("");
useTransferDirty(()=>!blocked.value && (edited.value || uncertain.value || !!recovery.value),emit);
function fail(e:unknown):never {
  if(current() && e instanceof ScopeConflict) {
    blocked.value=true;
    pending.value=[];
    recovery.value=undefined;
    error.value=e.message;
  } else if(current() && e instanceof TransferError && e.status===403) {
    forbidden.value=true;
    notice.value="仓管权限已变化，请联系当前仓管核对签收记录，切勿重复签收。";
  }
  throw e;
}
function confirmed(qty:string) {
  const line=recovery.value?.row.lineId;
  pending.value=pending.value.filter(row=>row.lineId!==line);
  notice.value="回执确认已签收 "+qty;
  recovery.value=undefined;
  uncertain.value=forbidden.value=false;
}
async function loadPending(signal:AbortSignal) {
  try {
    if(recovery.value) {
      try {
        const receipt=await api.receipt(recovery.value.id,signal);
        signal.throwIfAborted();
        if(!current()) return;
        confirmed(receipt.receivedQty);
      } catch(e) {
        signal.throwIfAborted();
        if(!(e instanceof TransferError && e.status===404)) throw e;
        notice.value="暂未查到回执，请继续刷新核对或按原请求重试签收。";
      }
    }
    const list=await api.pending(signal);
    signal.throwIfAborted();
    if(!current()) return;
    pending.value=list.map(normalizeTicket);
    uncertain.value=!!recovery.value;
    if(!uncertain.value) forbidden.value=false;
  } catch(e) { signal.throwIfAborted(); fail(e); }
}
function refresh() { return read(loadPending); }
function verify(row:PendingTransfer) {
  return read(async signal=>{
    try {
      const checked=await api.verify(encodeTransferQr(row.ticket),signal);
      signal.throwIfAborted();
      if(!current() || !sameReceiptLine(row,normalizeTicket(checked))) throw new Error("跟车票已更新，请刷新清单");
    } catch(e) { signal.throwIfAborted(); fail(e); }
  });
}
async function receive(row:Receipt) {
  const request=recovery.value??{id:clientUuid(),row:{...row}};
  notice.value="";
  recovery.value=request;
  try {
    const result=await api.receive(request.row,request.id);
    if(current()) confirmed(result.receivedQty);
  } catch(e) {
    if(current() && e instanceof TransferError && [400,409].includes(e.status)) {
      recovery.value=undefined;
      notice.value=e.message;
    }
    fail(e);
  }
}
function retry() {
  const original=recovery.value;
  if(original && !forbidden.value) void run(()=>receive(original.row));
}
function exitRecovery() {
  if(busy.value || !forbidden.value) return;
  pending.value=[];
  recovery.value=undefined;
  uncertain.value=edited.value=false;
  emit("leave");
}
async function cancel(row:PendingTransfer) {
  try {
    const leg=pending.value.find(r=>sameReceiptLine(r,row));
    if(!leg) throw new Error("待收清单已更新");
    await api.cancel(leg);
    if(current()) pending.value=pending.value.filter(r=>r.lineId!==row.lineId);
  } catch(e) { fail(e); }
}
async function reissue(row:Shipment) {
  if(await run(()=>api.reissue(row)) && props.active) void refresh();
}
watch(()=>props.active,on=>{
  if(!on) cancelRead();
  else if(!uncertain.value && !edited.value) void refresh();
},{immediate:true,flush:"sync"});
</script>
<template>
  <section class="handheld">
    <FeedbackToast v-if="blocked" :message="error" persistent />
    <MobileTransferReceiveView v-if="!blocked" :flow="flow" :scope-key="scope" @dirty="edited=$event" :pending="pending.filter(r=>!r.expired)"
      :cancel="can('inventory.stock_transfer.audit') ? cancel : undefined" :refresh="refresh" :verify="verify" :receive="receive" @leave="$emit('leave')">
      <template #feedback="{message}">
        <FeedbackToast :message="forbidden ? notice : (recovery && uncertain && notice) || message || error || notice"
          :persistent="uncertain || forbidden || (!!notice && !message && !error)" />
      </template>
      <button v-if="error && !forbidden" :disabled="busy" @click="refresh">重新加载</button>
      <button v-if="forbidden" :disabled="busy" @click="exitRecovery">退出待核并返回工作台</button>
      <button v-else-if="recovery && uncertain" :disabled="busy" @click="retry">按原请求重试签收 {{recovery.row.receivedQty}}</button>
      <p v-for="row in pending.filter(r=>r.expired)" :key="row.lineId">
        {{row.billNo}} · {{row.material}} 跟车票已过期
        <button v-if="can('inventory.stock_transfer.audit')" :disabled="busy||uncertain" @click="reissue(row)">换发跟车票</button>
        <span v-else>请联系发运审核人换票</span>
      </p>
    </MobileTransferReceiveView>
    <button v-else @click="$emit('leave')">返回工作台</button>
  </section>
</template>
<style scoped>
.handheld {height:100%;overflow:auto;background:#f2f6f7;color:#15304a}
@media(max-width:600px){.handheld {position:fixed;inset:0;z-index:1000;height:100dvh}}
</style>
