<script setup lang="ts">
import { appFeedback } from "../../../components/ui/useAppFeedback.ts";
import RoutingGuide from "../../production/routing/RoutingGuide.vue";
import { computed, onBeforeUnmount, nextTick, ref, watch, type Ref } from "vue";
import MobileScanButton from "../../mobile/MobileScanButton.vue";
import { auditLabels } from "../../../components/list/displayLabels";
import { useTransferDialog, useTransferDirty } from "./useTransfer";
import { createScanGuard, parseTransferQr, receiptDifference, sameReceiptLine, selectReceipt } from "./plantTransferModel";
import type { PendingTransfer, Receipt } from "./plantTransferModel";

const props = defineProps<{
  scopeKey: string;
  active: boolean;
  embedded?: boolean;
  blocked?: boolean;
  unavailable?: boolean;
  flow: {busy:Readonly<Ref<boolean>>;writing:Ref<boolean>;uncertain:Ref<boolean>};
  pending: readonly PendingTransfer[];
  verify: (row: PendingTransfer|string) => Promise<boolean>;
  receive: (receipt: Receipt) => Promise<void>;
  cancel?: (row: PendingTransfer) => Promise<void>;
  refresh: () => Promise<boolean>;
}>();

const emit=defineEmits<{conflict:[];leave:[];dirty:[value:boolean];scanNotice:[text:string]}>();
const code = ref("");
const container = ref<HTMLElement>();
const chosen = ref<PendingTransfer>();
const returnDialog = ref<HTMLDialogElement>();
const switchDialog = ref<HTMLDialogElement>();
const switchTarget = ref<PendingTransfer>();
const actual = ref("");
const confirmShortage=ref(false);
watch([chosen,actual],()=>{confirmShortage.value=false;},{flush:"sync"});
const message = ref("");
const {busy,writing,uncertain}=props.flow;
function closeReturn(){ if(!busy.value) returning.value=false; }
const returning=useTransferDialog(returnDialog,closeReturn);
const switching=useTransferDialog(switchDialog,cancelSwitch);
const edited=computed(()=>!!chosen.value && actual.value!==chosen.value.dispatchQty);
useTransferDirty(()=>edited.value,emit);
async function leave(){
  if(!edited.value || await appFeedback.confirm({ title: "确认操作", message: "实收数量尚未提交，放弃修改并返回？", danger: true })) emit("leave");
}
watch(uncertain,pending=>{
  if(!pending) message.value="";
});
watch(()=>props.pending,rows=>{
  if(chosen.value && !rows.some(r=>sameReceiptLine(chosen.value,r))) {
    chosen.value=undefined;
    returning.value=false;
    if(!uncertain.value) message.value="";
  }
});
const completed = ref(new Set<string>());
let acceptScan = createScanGuard();
let generation = 0;
onBeforeUnmount(()=>{ generation++; });

const rows = computed(() => props.pending.filter(row => !completed.value.has(row.ticket)));
const selected = computed(() => rows.value.find(row => sameReceiptLine(chosen.value, row)));
const result = computed(() => receiptDifference(selected.value?.dispatchQty ?? "", actual.value, confirmShortage.value));

watch(() => props.scopeKey, () => {
  generation++;
  acceptScan = createScanGuard();
  completed.value.clear();
  returning.value=false;
  uncertain.value = false;
  cancelSwitch();
  chosen.value = undefined;
  message.value = code.value = actual.value = "";
}, { flush: "sync" });

function choose(row: PendingTransfer) {
  if (busy.value || uncertain.value || switchTarget.value || !rows.value.some(item=>sameReceiptLine(row,item))) return;
  code.value = message.value = "";
  const selection = selectReceipt(chosen.value, actual.value, row);
  if (selection.confirmTarget) {
    switchTarget.value = selection.confirmTarget;
    switching.value=true;
    return;
  }
  chosen.value = selection.row;
  actual.value = selection.actual;
  nextTick(() => container.value?.scrollTo(0, 0));
}

function cancelSwitch() {
  switching.value=false;
  switchTarget.value = undefined;
}

function confirmSwitch() {
  const target = rows.value.find(row => sameReceiptLine(switchTarget.value, row));
  cancelSwitch();
  if (!target) {
    message.value = "待切换的货物已更新，请重新选择";
    return;
  }
  chosen.value = undefined;
  choose(target);
}

function scanNotice(text:string) {
  if (props.embedded) emit("scanNotice", text);
  else message.value = text;
}

function scanTicket(ticket:string, fresh=false) {
  if (!props.active || props.unavailable || busy.value || uncertain.value || switchTarget.value) return;
  code.value = ticket;
  void scan(fresh);
}

async function scan(fresh=false) {
  if (busy.value || uncertain.value || switchTarget.value) return;
  const raw=code.value.trim();
  let row = parseTransferQr(raw, rows.value);
  const ticket=/^BLD-PT:1:[A-Za-z0-9_-]{43}$/.test(raw);
  if(!fresh && !row && ticket) {
    const current=generation;
    message.value="";
    if(!await props.refresh()) return;
    await nextTick();
    if(current!==generation) return;
    row=parseTransferQr(raw,rows.value);
  }
  code.value = "";
  const edited = chosen.value && actual.value !== chosen.value.dispatchQty;
  if (!row) {
    if (!edited) chosen.value = undefined;
    if(ticket) {
      // Ask for a diagnosis only. A scan missing from the authorized list must never select a row.
      message.value="";
      await props.verify(raw);
      return;
    }
    message.value = "未找到待签收货物，请核对跟车码或刷新清单";
    return;
  }
  if (acceptScan(row.ticket) || (edited && !sameReceiptLine(chosen.value, row))) {
    const current=generation;
    const scanned=row;
    message.value="";
    if(!await props.verify(scanned)) return;
    if(current===generation && rows.value.some(item=>sameReceiptLine(item,scanned))) choose(scanned);
  } else if (!sameReceiptLine(selected.value, row)) {
    chosen.value = undefined;
    message.value = "刚扫过此码，请稍后重扫或从清单选择";
  }
}

async function confirmReceipt() {
  const row = selected.value;
  const qty = result.value;
  if (!row || code.value || busy.value || uncertain.value || switchTarget.value || "error" in qty) return;
  const current = generation;
  writing.value = true;
  try {
    await props.receive({ lineId: row.lineId, ticket: row.ticket, version: row.version, receivedQty: qty.receivedQty, ...(confirmShortage.value?{confirmShortage:true}:{}) });
    if (current !== generation) return;
    completed.value.add(row.ticket);
    chosen.value = undefined;
    message.value = "";
  } catch {
    if (current !== generation) return;
    // The desk owns the request ID and distinguishes a rejection from a lost receipt.
    message.value = uncertain.value ? "签收结果待核对，请刷新清单后再操作" : "";
  } finally {
    if (current === generation) writing.value = false;
  }
}

async function confirmReturn() {
  const row = selected.value;
  returning.value=false;
  if (!row || !props.cancel || busy.value || uncertain.value) return;
  const current = generation;
  writing.value = true;
  try {
    await props.cancel(row);
    if (current !== generation) return;
    completed.value.add(row.ticket);
    chosen.value = undefined;
    message.value = row.billNo + " 已撤销发运";
  } catch {
    if (current !== generation) return;
    message.value = uncertain.value ? "撤销结果待核对，请刷新清单" : "撤销失败，请刷新清单";
  } finally {
    if (current === generation) writing.value = false;
  }
}

function reload() {
  if (busy.value) return;
  message.value = "";
  void props.refresh();
}
async function leaveReceipt(){
  const owner=generation;
  if(!busy.value && !uncertain.value && (!edited.value || await appFeedback.confirm({ title: "确认操作", message: "实收数量尚未提交，放弃修改并返回？", danger: true }))) {
    if(owner!==generation || busy.value || uncertain.value) return;
    generation++; chosen.value=undefined; actual.value=""; message.value="";
  }
}
defineExpose({scanTicket,goBack(){
  if(!chosen.value) return false;
  void leaveReceipt();
  return true;
}});
</script>

<template>
  <main ref="container" class="receive">
    <Teleport v-if="embedded" defer to="#mw-actions"><button class="receive-refresh" type="button" :disabled="busy || blocked" @click="reload">刷新</button></Teleport>
    <header v-else>
      <button v-if="!embedded" type="button" :disabled="writing || uncertain" @click="leave">返回</button>
      <h1>{{ auditLabels.action.TRANSFER_RECEIVE }}</h1>
      <button type="button" :disabled="busy || blocked" @click="reload">刷新清单</button>
    </header>
    <slot name="feedback" :message="message" :selected="!!selected" />
    <form v-if="!unavailable" @submit.prevent="scan()">
      <input v-model="code" :disabled="busy || uncertain" aria-label="跟车码" autocomplete="off" autofocus
        autocapitalize="off" enterkeyhint="go" placeholder="扫描或粘贴跟车码" />
      <MobileScanButton compact :active="props.active" :disabled="busy || uncertain || !!switchTarget" @receive="scanTicket" @notice="scanNotice" />
      <AppButton size="lg" variant="secondary" type="submit" :disabled="busy || uncertain || !code.trim()">查找</AppButton>
    </form>
    <dialog ref="switchDialog" aria-labelledby="switch-title" @cancel.prevent>
      <ModalClose @close="cancelSwitch" />
      <h2 id="switch-title">放弃当前实收修改？</h2>
      <p>{{ chosen?.material }} 已填实收 <strong>{{ actual || "未填写" }}</strong> {{ chosen?.unit }}，尚未签收。</p>
      <p>切换到 {{ switchTarget?.billNo }} · {{ switchTarget?.material }} 后，当前修改会丢失。</p>
      <button type="button" autofocus @click="cancelSwitch">继续核对</button>
      <button type="button" class="danger-action" @click="confirmSwitch">放弃修改并切换</button>
    </dialog>
    <article v-if="!unavailable && selected && !code" class="card">
      <div class="route">{{ selected.source }} <svg width="20" height="16" viewBox="0 0 20 16" fill="none" stroke="currentColor" stroke-width="1.6" aria-label="至"><path d="M2 8h16m-6-6 6 6-6 6"/></svg> {{ selected.destination }}</div>
      <h2>{{ selected.material }}</h2>
      <small>{{ selected.billNo }}</small>
      <RoutingGuide @conflict="emit('conflict')" v-if="selected.productId" :active="active" receipt :ids="[selected.productId]" :place="selected.destination" />
      <p>应到 <strong>{{ selected.dispatchQty }}</strong> {{ selected.unit }}</p>
      <label>实收数量
        <input v-model="actual" :disabled="busy || uncertain" inputmode="decimal"
          autocomplete="off" @focus="($event.target as HTMLInputElement).select()" />
      </label>
      <label v-if="/^0+(\.0{1,4})?$/.test(actual)">
        <input type="checkbox" v-model="confirmShortage" :disabled="busy || uncertain">确认短少结案，剩余全部转差异处理
      </label>
      <p aria-live="polite" class="difference warn">
        <template v-if="/^0+(\.0{1,4})?$/.test(actual) && !confirmShortage">暂未到货请保留在途，确认短少才可零收。</template>
        <template v-else-if="'error' in result">{{ result.error }}</template>
        <template v-else-if="result.shortage !== '0'">
          差异 <strong>{{ result.difference }}</strong> {{ selected.unit }}，签收后自动通知发出方核对
        </template>
      </p>
      <AppButton size="lg" variant="primary" type="button" class="confirm" :disabled="busy || uncertain || 'error' in result" @click="confirmReceipt">
        {{ uncertain ? "请先刷新核对" : busy ? "处理中…" : "确认实收" }}
      </AppButton>
      <button v-if="cancel && !selected.billNo.startsWith('DBCK')" type="button" class="return" :disabled="busy || uncertain" @click="returning=true">撤销发运</button>
      <dialog ref="returnDialog" @cancel.prevent aria-label="核实实物归还">
        <ModalClose :disabled="busy" @close="closeReturn" />
        <h2>撤销发运前请核实</h2>
        <p>{{ selected.billNo }} · {{ selected.material }} {{ selected.dispatchQty }} {{ selected.unit }} 是否已全部退回 {{ selected.source }}？</p>
        <button type="button" autofocus :disabled="busy" @click="closeReturn">继续核对</button>
        <button type="button" class="danger-action" :disabled="busy" @click="confirmReturn">实物已全部归还，确认撤销</button>
      </dialog>
    </article>
    <slot />
    <template v-if="!unavailable">
      <h2>待签收 · {{ rows.length }}</h2>
      <p v-if="!rows.length">暂无待签收货物</p>
      <button v-for="row in rows" :key="row.ticket" class="item" type="button" :disabled="busy || uncertain"
        :aria-pressed="sameReceiptLine(selected, row)" @click="choose(row)">
        <span>{{ row.source }} <svg width="20" height="16" viewBox="0 0 20 16" fill="none" stroke="currentColor" stroke-width="1.6" aria-label="至"><path d="M2 8h16m-6-6 6 6-6 6"/></svg> {{ row.destination }} · {{ row.billNo }}</span>
        <b>{{ row.material }}</b>
        <span>待签收 {{ row.dispatchQty }} {{ row.unit }}</span>
      </button>
    </template>
  </main>
</template>

<style scoped>
.receive, .receive * { box-sizing: border-box; min-width: 0; overflow-wrap: anywhere; }
.receive {
  max-height: 100%; overflow-y: auto;
  width: 100%; max-width: 30rem; margin: auto; padding: 8px 12px; color: #142d3b;
  background: #f2f6f7; font: 16px/1.45 system-ui, sans-serif; font-variant-numeric: tabular-nums;
}
.receive :deep(button.qr-scan.compact:enabled) { border-color:#597380; }
#mw-actions .receive-refresh { border:0; box-shadow:none; }
header, form { display: flex; align-items: center; gap: 8px; justify-content: space-between; }
form, .card, h2 { margin: 6px 0 8px; }
h1 { font-size: 21px; margin: 0; }
h2 { font-size: 19px; }
button, input {
  font: inherit; min-height: 48px; color: inherit; background: white;
  padding: 9px 10px; border: 1px solid #597380; border-radius: 10px;
}
button { flex: none; font-weight: 650; cursor: pointer; white-space: normal; }
input { width: 100%; }
.card, .item { display: block; padding: 12px; border-radius: 14px; background: white; }
.card { border: 2px solid #0958ad; }
.route { color: #174f87; font-weight: 700; }
small, .item span { font-size: 15px; color: #374f5c; }
strong, label input { font-size: 26px; font-weight: 700; }
label input[type=checkbox] { width:22px; height:22px; vertical-align:middle; }
label input { margin-top: 4px; }
.difference { min-height: 42px; margin-block: 8px; }
.warn { color: var(--uc-danger); font-weight: 650; }
dialog { width: min(90vw, 25rem); color: inherit; border: 0; border-radius: 14px; padding: 18px; }
dialog::backdrop { background: rgb(12 35 53 / 55%); }
dialog button:not(.modal-close) { width: 100%; margin-top: 8px; }
.return, .return:enabled:hover { width: 100%; margin-top: 18px; color: var(--uc-danger); border-color: var(--uc-danger); }
.confirm { width: 100%; margin-top: 12px; font-size: 20px; min-height: 56px; }

.item { margin-top: 10px; width: 100%; text-align: left; border-color: #597380; }
.item b { display: block; margin: 4px 0; font-size: 19px; }
.item[aria-pressed=true] { border-color: #0958ad; background: #e6f1ff; }
.receive :disabled { background: var(--uc-disabled-bg); color: var(--uc-disabled-text); border-color: var(--uc-disabled-border); cursor: not-allowed; }
input::placeholder { color:#35465a; }
svg { vertical-align:middle; }
</style>
