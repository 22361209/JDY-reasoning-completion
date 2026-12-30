<script setup lang="ts">
import { PERMISSIONS } from "../../../shared/standards/permissions/permissionCatalog.generated.ts"
import FeedbackToast from "../../../components/FeedbackToast.vue"
import RoutingGuide from "../../production/routing/RoutingGuide.vue";
import { nextTick, ref, watch } from "vue";
import { clientUuid } from "../../../services/clientUuid";
import { useTransfer, useTransferDirty } from "./useTransfer";
import { normalizeTicket, ScopeConflict, TransferError, type Shipment } from "./transferApi";
import { encodeTransferQr, sameReceiptLine, type Receipt, type PendingTransfer } from "./plantTransferModel";
import MobileTransferReceiveView from "./MobileTransferReceiveView.vue";

const props=defineProps<{active:boolean;embedded?:boolean;initialTicket?:string}>();
const emit=defineEmits<{conflict:[];leave:[];consumed:[];dirty:[value:boolean];scanNotice:[text:string]}>();
function routingConflict() {
  blocked.value=true;
  error.value="账套已切换，请刷新后再操作";
  emit("conflict");
}
const {api,can,scope,current,error,blocked,run,busy,writing,read,readDenied,cancelRead}=useTransfer(true);
const pending=ref<Shipment[]>([]);
const recovery=ref<{id:string; row:Receipt}>();
const uncertain=ref(false),forbidden=ref(false),edited=ref(false);
const flow={busy,writing,uncertain};
const view=ref<InstanceType<typeof MobileTransferReceiveView>>();
defineExpose({busy,writing,uncertain,edited,goBack:()=>view.value?.goBack()});
const notice=ref("");
useTransferDirty(()=>!blocked.value && (edited.value || uncertain.value || !!recovery.value),emit);
function fail(e:unknown):never {
  if(current() && e instanceof ScopeConflict) {
    blocked.value=true;
    uncertain.value=forbidden.value=edited.value=false;
    pending.value=[];
    recovery.value=undefined;
    error.value=e.message;
  } else if(current() && e instanceof TransferError && e.status===403) {
    pending.value=[];
    if(recovery.value) {
      uncertain.value=forbidden.value=true;
      notice.value="仓管权限已变化，请联系当前仓管核对签收记录，切勿重复签收。";
    } else {
      readDenied.value=true;
      uncertain.value=forbidden.value=edited.value=false;
      notice.value="";
    }
  }
  throw e;
}
const lastReceived=ref<Shipment>();
function confirmed(qty:string,billNo?:string) {
  const line=recovery.value?.row.lineId;
  const shipment=pending.value.find(row=>row.lineId===line);
  lastReceived.value=recovery.value?.row.confirmShortage?undefined:shipment;
  pending.value=pending.value.filter(row=>row.lineId!==line);
  const result=recovery.value?.row.confirmShortage?"已确认短少，转差异处理":"已签收 "+qty+(shipment?" "+shipment.unit:"");
  const source=shipment?shipment.billNo+" · "+shipment.material+" · ":"";
  notice.value=(billNo?"调拨入库单 "+billNo+" 已审核\n":"")+source+result;
  recovery.value=undefined;
  uncertain.value=forbidden.value=false;
}
async function loadPending(signal:AbortSignal, retiredTicket?:string) {
  try {
    if(!recovery.value) notice.value="";
    if(recovery.value) {
      try {
        const receipt=await api.receipt(recovery.value.id,signal);
        signal.throwIfAborted();
        if(!current()) return;
        confirmed(receipt.receivedQty,receipt.billNo);
      } catch(e) {
        signal.throwIfAborted();
        if(!(e instanceof TransferError && e.status===404)) throw e;
        forbidden.value=false;
        notice.value="暂未查到回执，请继续刷新核对或按原请求重试签收。";
      }
    }
    const list=await api.pending(signal);
    signal.throwIfAborted();
    if(!current()) return;
    pending.value=list.map(normalizeTicket).filter(item=>item.ticket!==retiredTicket);
    uncertain.value=!!recovery.value;
    if(!uncertain.value) forbidden.value=false;
  } catch(e) { signal.throwIfAborted(); fail(e); }
}
function refresh() { return read(loadPending); }
function verify(row:PendingTransfer|string) {
  return read(async signal=>{
    try {
      const checked=await api.verify(typeof row==="string" ? row : encodeTransferQr(row.ticket),signal);
      signal.throwIfAborted();
      if(!current() || typeof row==="string" || !sameReceiptLine(row,normalizeTicket(checked))) throw new Error("跟车票已更新，请刷新清单");
    } catch(e) {
      signal.throwIfAborted();
      if (current() && typeof row !== "string" && e instanceof TransferError && e.status===409 && !(e instanceof ScopeConflict)) {
        // Revoke the stale local choice before refreshing. Never promote the replacement to a selection.
        pending.value=pending.value.filter(item=>item.ticket!==row.ticket);
        try {
          await loadPending(signal,row.ticket);
        } catch(refreshError) {
          signal.throwIfAborted();
          if (refreshError instanceof ScopeConflict || (refreshError instanceof TransferError && refreshError.status===403))
            throw refreshError;
          throw new TransferError(409,e.message+"。清单刷新失败，请手动刷新");
        }
      }
      fail(e);
    }
  });
}
async function receive(row:Receipt) {
  const request=recovery.value??{id:clientUuid(),row:{...row}};
  notice.value="";
  recovery.value=request;
  try {
    const result=await api.receive(request.row,request.id);
    if(current()) confirmed(result.receivedQty,result.billNo);
  } catch(e) {
    if(current()) {
      if(e instanceof TransferError && [400,409].includes(e.status)) {
        recovery.value=undefined;
        uncertain.value=forbidden.value=false;
        notice.value=e.message;
      } else {
        uncertain.value=true;
      }
    }
    fail(e);
  }
}
function retry() {
  const original=recovery.value;
  if(original && !forbidden.value) void run(()=>receive(original.row));
}
function exitRecovery() {
  if(writing.value || !recovery.value || !uncertain.value || !forbidden.value) return;
  cancelRead();
  pending.value=[];
  recovery.value=undefined;
  uncertain.value=forbidden.value=edited.value=false;
  emit("leave");
}
async function cancel(row:PendingTransfer) {
  try {
    const leg=pending.value.find(r=>sameReceiptLine(r,row));
    if(!leg) throw new Error("待收清单已更新");
    await api.cancel(leg);
    if(current()) pending.value=pending.value.filter(r=>r.lineId!==row.lineId);
  } catch(e) {
    if(current() && !(e instanceof TransferError && [400,403,409].includes(e.status))) uncertain.value=true;
    fail(e);
  }
}
async function reissue(row:Shipment) {
  if(uncertain.value || recovery.value || readDenied.value || blocked.value) return;
  if(await run(()=>api.reissue(row).catch(fail)) && props.active) void refresh();
}
// Consume once on entry. Do not replay after a refresh, permission change or tab switch.
async function enter() {
  const ticket = props.initialTicket;
  if (ticket) emit("consumed");
  const loaded = await refresh();
  if (!ticket || !loaded) return;
  await nextTick();
  if (current() && props.active && can(PERMISSIONS.INVENTORY_TRANSFER_RECEIVE) && !blocked.value &&
      !busy.value && !uncertain.value && !edited.value) view.value?.scanTicket(ticket, true);
}
watch(()=>props.active,on=>{
  if(!on) cancelRead();
  else if(!uncertain.value && !edited.value) void enter();
},{immediate:true,flush:"sync"});
</script>
<template>
  <section class="handheld">
    <MobileTransferReceiveView @conflict="routingConflict" ref="view" @scan-notice="emit('scanNotice', $event)" :embedded="embedded" :active="active" :blocked="blocked" :unavailable="blocked || (readDenied && !recovery)"
      :flow="flow" :scope-key="scope" @dirty="edited=$event" :pending="pending.filter(r=>!r.expired)"
      :cancel="can(PERMISSIONS.INVENTORY_STOCK_TRANSFER_AUDIT) ? cancel : undefined" :refresh="refresh" :verify="verify" :receive="receive" @leave="$emit('leave')">
      <template #feedback="{message,selected}">
        <FeedbackToast :message="(recovery && uncertain && notice) || error || message || notice" :persistent="uncertain" :tone="uncertain ? 'warn' : 'info'" />
        <RoutingGuide @conflict="routingConflict" v-if="notice && !selected && !error && !blocked && !readDenied && !recovery && lastReceived?.productId"
          :active="active" receipt :ids="[lastReceived.productId]" :place="lastReceived.destination" />
      </template>
      <button v-if="recovery && uncertain && forbidden" :disabled="writing" @click="exitRecovery">退出待核并返回工作台</button>
      <button v-else-if="recovery && uncertain" :disabled="busy" @click="retry">按原请求重试签收 {{recovery.row.receivedQty}}</button>
      <template v-if="!blocked && !readDenied">
        <p v-for="row in pending.filter(r=>r.expired)" :key="row.lineId">
          {{row.billNo}} · {{row.material}} 跟车票已过期
          <button v-if="can(PERMISSIONS.INVENTORY_STOCK_TRANSFER_AUDIT)" :disabled="busy||uncertain" @click="reissue(row)">换发跟车票</button>
          <span v-else>请联系发运审核人换票</span>
        </p>
      </template>
    </MobileTransferReceiveView>
  </section>
</template>
<style scoped>
.receive-notice {
  white-space:pre-line; margin:10px 0 16px; padding:14px 16px; overflow-wrap:anywhere;
  background:white; border:1px solid #597380; border-radius:12px; color:#214875;
  font-size:16px; font-weight:400; line-height:1.65;
}
.handheld {height:100%;overflow:auto;background:#f2f6f7;color:#15304a}
@media(max-width:600px){.handheld {position:fixed;inset:0;z-index:1000;height:100dvh}}
</style>
