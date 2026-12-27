<script setup lang="ts">
import { ref, watch } from "vue";
import { clientUuid } from "../../../services/clientUuid";
import { useTransfer } from "./useTransfer";
import { normalizeTicket, ScopeConflict, TransferError, type Shipment } from "./transferApi";
import { encodeTransferQr, sameReceiptLine, type Receipt, type PendingTransfer } from "./plantTransferModel";
import MobileTransferReceiveView from "./MobileTransferReceiveView.vue";

const props=defineProps<{active:boolean}>();
defineEmits<{leave:[]}>();
const {api,can,scope,current,error,blocked,run,busy}=useTransfer();
const pending=ref<Shipment[]>([]);
const recovery=ref("");
const notice=ref("");
function fail(e:unknown):never {
  if(current() && e instanceof ScopeConflict) {
    blocked.value=true;
    pending.value=[];
    error.value=e.message;
  }
  throw e;
}
async function refresh() {
  try {
    let message="";
    if(recovery.value) {
      try {
        const receipt=await api.receipt(recovery.value);
        if(!current()) return;
        message="回执确认已签收 "+receipt.receivedQty;
      } catch(e) {
        if(!(e instanceof TransferError && e.status===404)) throw e;
        message="未查到签收回执，请先核对待收清单";
      }
    }
    const list=await api.pending();
    if(!current()) return;
    recovery.value="";
    pending.value=list.map(normalizeTicket);
    notice.value=message;
  } catch(e) { fail(e); }
}
async function verify(row:PendingTransfer) {
  try {
    const checked=await api.verify(encodeTransferQr(row.ticket));
    if(!current() || !sameReceiptLine(row,normalizeTicket(checked))) throw new Error("跟车票已更新，请刷新清单");
  } catch(e) { fail(e); }
}
async function receive(row:Receipt) {
  recovery.value=clientUuid();
  try {
    await api.receive(row,recovery.value);
    if(current()) { recovery.value=""; notice.value=""; }
  } catch(e) {
    if(current() && e instanceof TransferError && e.status<500) recovery.value="";
    fail(e);
  }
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
  await api.reissue(row);
  if(current()) await refresh();
}
watch(()=>props.active,on=>{ if(on && !recovery.value) void run(refresh); },{immediate:true});
</script>
<template>
  <section class="handheld">
    <p v-if="error" role="alert">{{error}} <button v-if="!blocked" @click="run(refresh)">重新加载</button></p>
    <p v-if="notice" role="status">{{notice}}</p>
    <MobileTransferReceiveView v-if="!blocked" :scope-key="scope" :pending="pending.filter(r=>!r.expired)"
      :cancel="can('inventory.stock_transfer.audit') ? cancel : undefined" :refresh="refresh" :verify="verify" :receive="receive" @leave="$emit('leave')">
      <p v-for="row in pending.filter(r=>r.expired)" :key="row.lineId">
        {{row.billNo}} · {{row.material}} 跟车票已过期
        <button v-if="can('inventory.stock_transfer.audit')" :disabled="busy" @click="run(()=>reissue(row))">换发跟车票</button>
        <span v-else>请联系发运审核人换票</span>
      </p>
    </MobileTransferReceiveView>
    <button v-else @click="$emit('leave')">返回工作台</button>
  </section>
</template>
<style scoped>
.handheld {height:100%;overflow:auto;background:#f2f6f7;color:#15304a}
.handheld>p {margin:0 auto;padding:10px;max-width:30rem}
@media(max-width:600px){.handheld {position:fixed;inset:0;z-index:1000;height:100dvh}}
</style>
