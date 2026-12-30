<script setup lang="ts">
import { appFeedback } from "../../../components/ui/useAppFeedback.ts";
import { readWithin } from "../../../services/readWithin";
import { useReadChannel } from "../useReadChannel";
import MasterDialog from "../MasterDialog.vue";
import TableCore from "../../../components/table/TableCore.vue";
import { masterColumns } from "../masterGrid";
import { formatAmount, formatQty } from "../../shell/formatters";
import { clientUuid } from "../../../services/clientUuid.ts";
import { computed, onBeforeUnmount, reactive, ref, watch } from "vue";
import { priceReason, reasonPasteError, currencies, partnerMaterialPriceApi, type Preview, type Side } from "../../../services/partnerMaterialPriceApi";
const props = defineProps<{ active?: boolean; ids: string[]; side: Side; account: string }>();
const emit = defineEmits<{ close: []; saved: [batch: string]; dirty: [value: boolean] }>();
const form = reactive({ currencyCode: "CNY", expectedTaxIncluded: false, mode: "PERCENT", delta: "", reason: "", confirmZeroPrice: false });
const signature = computed(() => JSON.stringify([form.currencyCode,form.expectedTaxIncluded,form.mode,form.delta,form.reason]));
const initial = signature.value;
const saving = ref(false), error = ref(""), preview = ref<Preview>();
const cannotConfirm = computed(() => !!preview.value && (!preview.value.canConfirm ||
  preview.value.blockedCount > 0 || !preview.value.changedCount || (preview.value.hasZeroPriceTarget && !form.confirmZeroPrice)));
const dirty = computed(() => signature.value !== initial || saving.value);
watch(dirty, v => emit("dirty",v));

const previewRead = useReadChannel();
const previewing = previewRead.loading;
watch(() => [props.account, props.side, ...props.ids, signature.value], () => {
  previewRead.cancel();
  preview.value = undefined;
  error.value = "";
  form.confirmZeroPrice = false;
}, { flush: "sync" });
const controller = new AbortController();

onBeforeUnmount(() => { controller.abort(); emit("dirty",false); });
async function close() {
  if (saving.value || (dirty.value && !await appFeedback.confirm({ title: "确认操作", message: "放弃本次调价？", danger: true }))) return;
  finishClose();
}
function finishClose() {
  previewRead.cancel();
  emit("close");
}
let last = "", requestId = "";
async function run() {
  if (saving.value || previewing.value || cannotConfirm.value) return;
  let reason: string;
  try { reason = priceReason(form.reason); }
  catch (e) { error.value = (e as Error).message; return; }
  if (!/^-?[0-9]{1,12}(\.[0-9]{1,6})?$/.test(form.delta) || /^-?0+(\.0+)?$/.test(form.delta)) {
    error.value = "请输入非零调价幅度"; return;
  }
  if (form.mode === "PERCENT" && form.delta.startsWith("-")) {
    const [whole, fraction = ""] = form.delta.slice(1).split(".");
    if (BigInt(whole) > 100n || (BigInt(whole) === 100n && /[1-9]/.test(fraction))) {
      error.value = "降幅不能超过 100%"; return;
    }
  }
  const body = { ...form, confirmZeroPrice: !!preview.value?.hasZeroPriceTarget && form.confirmZeroPrice, reason, mappingIds: props.ids };
  error.value = "";
  if (!preview.value) {
    last = requestId = "";
    form.confirmZeroPrice = false;
    return previewRead.run(
      parent => readWithin(signal => partnerMaterialPriceApi(props.side, props.account, signal)<Preview>("adjustments/preview","POST",body), parent),
      result => { preview.value = result; }, failed);
  }
  saving.value = true;
  try {
    const payload = { ...body, previewDigest: preview.value.previewDigest,
      targets: preview.value.details.map(({mappingId,expectedVersion}) => ({mappingId,expectedVersion})) };
    const key = JSON.stringify(payload);
    if (last !== key) { last = key; requestId = clientUuid(); }
    const request = partnerMaterialPriceApi(props.side,props.account,controller.signal);
    const result = await request<{ batchId: string }>("adjustments/confirm","POST",{ ...payload, requestId });
    if (!controller.signal.aborted) emit("saved",result.batchId);
  } catch (e) {
    if (!controller.signal.aborted) failed(e);
  } finally { saving.value = false; }
}
function failed(e: unknown) {
  error.value = (e as Error).message;
  if ((e as {status?:number}).status === 409 && error.value !== "资料被占用，请重试") {
    preview.value = undefined;
    form.confirmZeroPrice = false;
    error.value = "资料已变化，请重新预览";
  }
}
const columns = masterColumns(
  ["owner",props.side === "customer" ? "客户 / 客户料号" : "供应商 / 供应商料号",190],
  ["basis","币种 / 税口径 / 税率",176], ["result","状态及原因",164],
  ["price","原价 → 新价",144,"right"], ["change","差额",106,"right"], ["ratio","涨跌幅",128,"right"]
);
const rows = computed(() => preview.value?.details.map(d => ({
  mappingId:d.mappingId, owner:d.partner + " / " + d.code,
  basis:[d.currencyCode, d.taxIncluded === null ? "—" : d.taxIncluded ? "含税" : "未税", d.taxRate === null ? "—" : formatQty(d.taxRate)+"%"].join(" / "),
  result:d.status === "BLOCKED" ? "阻断 · "+d.blockReason : d.unchanged ? "未变更" : "可调价",
  price:(formatAmount(d.oldPrice) || "—") + " → " + (formatAmount(d.newPrice) || "—"),
  change:d.unchanged ? "未变更" : formatAmount(d.difference ?? "—"),
  ratio:d.percent === null ? (d.oldZero ? "原价为零，不可比" : "—") : d.percent+"%"
})) ?? []);
</script>
<template>
  <MasterDialog :active="active" :title="'批量调价 · 已选 '+ids.length+' 条'" :busy="saving" :dirty="dirty" @close="finishClose">
  <form class="price-form" @submit.prevent>
    <fieldset :disabled="saving || previewing">
      <select v-model="form.currencyCode"><option v-for="c in currencies" :key="c">{{ c }}</option></select>
      <select v-model="form.expectedTaxIncluded"><option :value="false">未税</option><option :value="true">含税</option></select>
      <select v-model="form.mode"><option value="PERCENT">百分比 (%)</option><option value="FIXED">固定差额</option></select>
      <input v-model="form.delta" placeholder="幅度，降价填负数">
      <input v-model="form.reason" placeholder="调价原因" maxlength="1000" @paste="error = reasonPasteError($event)">
      <label v-if="preview?.hasZeroPriceTarget"><input required type="checkbox" v-model="form.confirmZeroPrice">确认零价</label>
    </fieldset>
    <template v-if="preview">
      <strong>预览 · 变更 {{ preview.changedCount }} 条 · 未变更 {{ preview.unchangedCount }} 条 · 阻断 {{ preview.blockedCount }} 条</strong>
      <TableCore :loading="previewing" class="master-grid" test-id="adjustment-preview" fill-last :columns="columns" :rows="rows"
        :row-key="row => row.mappingId" :cell-title="(row,col) => row[col.key]" style="flex:none;height:38vh">
        <template #cell="{row,column}">{{ row[column.key] }}</template>
      </TableCore>
    </template>
    <p v-if="error" role="alert">{{ error }}</p>
    <footer><button class="uc-btn" type="button" :disabled="saving" @click="close">关闭</button>
      <button class="uc-btn" data-kind="primary" type="button" :disabled="saving || previewing || cannotConfirm" @click="run">{{ previewing ? "生成中…" : preview ? "确认调价" : "生成预览" }}</button></footer>
  </form></MasterDialog>
</template>
