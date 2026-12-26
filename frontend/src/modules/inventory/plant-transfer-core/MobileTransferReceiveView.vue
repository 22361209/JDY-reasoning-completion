<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import { createScanGuard, parseTransferQr, receiptDifference } from "./plantTransferModel";
import type { PendingTransfer, Receipt } from "./plantTransferModel";

const props = defineProps<{
  scopeKey: string;
  pending: readonly PendingTransfer[];
  receive: (receipt: Receipt) => Promise<void>;
  refresh: () => Promise<void>;
}>();

const code = ref("");
const container = ref<HTMLElement>();
const chosen = ref<PendingTransfer>();
const actual = ref("");
const message = ref("");
const busy = ref(false);
const uncertain = ref(false);
const completed = ref(new Set<string>());
let acceptScan = createScanGuard();
let generation = 0;

const rows = computed(() => props.pending.filter(row => !completed.value.has(row.ticket)));
const selected = computed(() => rows.value.find(row =>
  row.ticket === chosen.value?.ticket && row.lineId === chosen.value.lineId &&
  row.version === chosen.value.version && row.dispatchQty === chosen.value.dispatchQty));
const result = computed(() => receiptDifference(selected.value?.dispatchQty ?? "", actual.value));

watch(() => props.scopeKey, () => {
  generation++;
  acceptScan = createScanGuard();
  completed.value.clear();
  busy.value = uncertain.value = false;
  chosen.value = undefined;
  message.value = code.value = actual.value = "";
}, { flush: "sync" });

function choose(row: PendingTransfer) {
  if (busy.value || uncertain.value) return;
  code.value = message.value = "";
  chosen.value = { ...row };
  actual.value = row.dispatchQty;
  nextTick(() => container.value?.scrollTo(0, 0));
}

function scan() {
  if (busy.value || uncertain.value) return;
  const row = parseTransferQr(code.value.trim(), rows.value);
  code.value = "";
  if (!row) {
    chosen.value = undefined;
    message.value = "未找到待签收货物，请核对跟车码或刷新清单";
    return;
  }
  if (acceptScan(row.ticket)) {
    choose(row);
  } else if (selected.value?.ticket !== row.ticket) {
    chosen.value = undefined;
    message.value = "刚扫过此码，请稍后重扫或从清单选择";
  }
}

async function confirmReceipt() {
  const row = selected.value;
  const qty = result.value;
  if (!row || code.value || busy.value || uncertain.value || "error" in qty) return;
  const current = generation;
  busy.value = true;
  try {
    await props.receive({ lineId: row.lineId, ticket: row.ticket, version: row.version, receivedQty: qty.receivedQty });
    if (current !== generation) return;
    completed.value.add(row.ticket);
    chosen.value = undefined;
    message.value = row.material + " 已签收 " + qty.receivedQty + row.unit;
  } catch {
    if (current !== generation) return;
    uncertain.value = true;
    message.value = "签收结果待核对，请刷新清单后再操作";
  } finally {
    if (current === generation) busy.value = false;
  }
}

async function reload() {
  if (busy.value) return;
  const current = generation;
  busy.value = true;
  try {
    await props.refresh();
    if (current !== generation) return;
    uncertain.value = false;
    message.value = "已更新待签收清单";
  } catch {
    if (current === generation) message.value = "刷新失败，请检查网络后重试";
  } finally {
    if (current === generation) busy.value = false;
  }
}
</script>

<template>
  <main ref="container" class="receive">
    <header>
      <h1>调拨签收</h1>
      <button type="button" :disabled="busy" @click="reload">刷新清单</button>
    </header>
    <form @submit.prevent="scan">
      <input v-model="code" :disabled="busy || uncertain" aria-label="跟车码" autocomplete="off" autofocus
        autocapitalize="off" enterkeyhint="go" placeholder="扫描或粘贴跟车码" />
      <button type="submit" :disabled="busy || uncertain || !code.trim()">查找</button>
    </form>
    <p v-if="message" role="status">{{ message }}</p>
    <article v-if="selected && !code" class="card">
      <div class="route">{{ selected.source }} → {{ selected.destination }}</div>
      <h2>{{ selected.material }}</h2>
      <small>{{ selected.billNo }}</small>
      <p>实发 <strong>{{ selected.dispatchQty }}</strong> {{ selected.unit }}</p>
      <label>实收数量
        <input v-model="actual" :disabled="busy || uncertain" inputmode="decimal"
          autocomplete="off" @focus="($event.target as HTMLInputElement).select()" />
      </label>
      <p aria-live="polite" class="warn" v-if="'error' in result">{{ result.error }}</p>
      <p aria-live="polite" class="warn" v-else-if="result.shortage !== '0'">
        差异 <strong>{{ result.difference }}</strong> {{ selected.unit }}，签收后自动通知发出方核对
      </p>
      <button type="button" class="confirm" :disabled="busy || uncertain || 'error' in result" @click="confirmReceipt">
        {{ uncertain ? "请先刷新核对" : busy ? "处理中…" : "确认实收" }}
      </button>
    </article>
    <h2>待签收 · {{ rows.length }}</h2>
    <p v-if="!rows.length">暂无待签收货物</p>
    <button v-for="row in rows" :key="row.ticket" class="item" type="button" :disabled="busy || uncertain"
      :aria-pressed="selected?.ticket === row.ticket" @click="choose(row)">
      <span>{{ row.source }} → {{ row.destination }} · {{ row.billNo }}</span>
      <b>{{ row.material }}</b>
      <span>实发 {{ row.dispatchQty }} {{ row.unit }}</span>
    </button>
  </main>
</template>

<style scoped>
.receive, .receive * { box-sizing: border-box; min-width: 0; overflow-wrap: anywhere; }
.receive {
  max-height: 100vh; max-height: 100dvh; overflow-y: auto;
  width: 100%; max-width: 30rem; margin: auto; padding: 16px; color: #142d3b;
  background: #f2f6f7; font: 16px/1.45 system-ui, sans-serif; font-variant-numeric: tabular-nums;
}
header, form { display: flex; align-items: center; gap: 8px; justify-content: space-between; }
form, .card, h2 { margin: 14px 0 8px; }
h1 { font-size: 24px; margin: 0; }
h2 { font-size: 19px; }
button, input {
  font: inherit; min-height: 48px; color: inherit; background: white;
  padding: 9px 12px; border: 1px solid #80959f; border-radius: 10px;
}
button { flex: none; font-weight: 650; cursor: pointer; white-space: normal; }
input { width: 100%; }
.card, .item { display: block; padding: 16px; border-radius: 14px; background: white; }
.card { border: 2px solid #046b60; }
.route { color: #046357; font-weight: 700; }
small, .item span { font-size: 15px; color: #374f5c; }
strong, label input { font-size: 26px; font-weight: 700; }
label input { margin-top: 4px; }
.warn { color: #a22419; font-weight: 650; }
.confirm { width: 100%; margin-top: 12px; font-size: 20px; min-height: 56px; }
.confirm, form button { background: #076554; color: white; border-color: #076554; }
.item { margin-top: 10px; width: 100%; text-align: left; border-color: #bacbd0; }
.item b { display: block; margin: 4px 0; font-size: 19px; }
.item[aria-pressed=true] { border-color: #046b60; background: #e1f4ed; }
.receive :disabled { background: #dfe7eb; color: #334956; border-color: #83959e; cursor: default; }
</style>
