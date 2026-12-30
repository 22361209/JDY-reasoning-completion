<template>
  <dialog @cancel.prevent ref="drawer" aria-label="历史采购计划" @close="onClosed">
    <header>
      <h2>采购计划 {{ billNo }}（历史只读）</h2>
      <BillNumberCopy :bill-no="billNo" />
      <DocStamp label="历史只读" tone="muted" />
      <ModalClose inline @close="close" />
    </header>
    <AppLoading v-if="historyRead.loading.value" variant="table-skeleton" label="正在读取历史采购计划" />
    <AppEmpty v-else-if="message" kind="error" :title="message" />
    <template v-else-if="detail">
      <p>单据编号 {{ billNo }}　单据日期 {{ detail.document.billDate }}　供应商编码 {{ detail.document.supplierCode }}
        供应商名称 {{ detail.document.supplierName }}　制单人员 {{ detail.document.createdByName }}　打印次数 {{ detail.document.printCount ?? 0 }}</p>
      <p>来源请购单 {{ detail.document.sourceRequisitionNo }}</p>
      <TableCore test-id="purchase-plan-history" table-label="采购计划明细" class="preview-table" fill-last
        :columns="columns" :rows="detail.lines" :row-key="line => line.id" :pad-rows="false">
        <template #header-cell="{ column }">{{ column.title }}</template>
        <template #cell="{ row: line, column, value }">
          <template v-if="column.key === 'qty'">{{ formatNumber(String(line.qty)) }} {{ line.unit }}</template>
          <template v-else>{{ value }}</template>
        </template>
      </TableCore>
    </template>
  </dialog>
</template>

<script setup lang="ts">
import AppEmpty from "../../../components/ui/AppEmpty.vue"
import AppLoading from "../../../components/ui/AppLoading.vue"
import TableCore, { type TableCoreColumn } from "../../../components/table/TableCore.vue"
import { useReadChannel } from "../../master-data/useReadChannel";
import { showLayer } from "../../workspace/overlayStack";
let releaseDialog: (() => void) | undefined;
import BillNumberCopy from "../../../components/BillNumberCopy.vue";
import DocStamp from "../../../shared/ui-constitution/DocStamp.vue";
import { formatNumber } from "../../../shared/ui-constitution/numberFormat";
import { onMounted, onBeforeUnmount, ref, watch } from "vue";
import { fetchPurchasePlanDetail, type PurchasePlanDetail } from "../../../services/purchasePlanningApi";

const props = defineProps<{ billNo: string }>();
const emit = defineEmits<{ close: [] }>();
const drawer = ref<HTMLDialogElement>();
const detail = ref<PurchasePlanDetail>();
const message = ref("");
const historyRead = useReadChannel(15_000);
function close() {
  historyRead.cancel();
  releaseDialog?.();
  releaseDialog = undefined;
}
function onClosed() {
  if (drawer.value?.open) return;
  close();
  emit("close");
}
function loadPlan() {
  if (!drawer.value?.open) return;
  detail.value = undefined;
  message.value = "";
  void historyRead.run(signal => fetchPurchasePlanDetail(props.billNo, signal), result => {
    detail.value = result.data;
    message.value = result.ok ? "" : result.message;
  }, () => { message.value = "读取历史采购计划超时，请关闭后重试。"; });
}
onBeforeUnmount(close);
watch(() => props.billNo, loadPlan, { flush: "sync" });
onMounted(() => {
  if (drawer.value) releaseDialog = showLayer(drawer.value, close);
  loadPlan();
});

const columns: TableCoreColumn[] = [
  { key: "lineNo", title: "行号", width: 58 },
  { key: "productCode", title: "物料编码", width: 128, valueType: "code" },
  { key: "productName", title: "物料名称", width: 166 },
  { key: "spec", title: "规格", width: 118 },
  { key: "qty", title: "数量", width: 138, valueType: "quantity" },
  { key: "planDeliveryDate", title: "交期", width: 116, valueType: "date" }
];
</script>

<style scoped>
dialog { margin: 0 0 0 auto; width: min(840px, 94vw); height: 100%; max-height: 100%; border: 0; padding: 24px; }
dialog::backdrop { background: rgb(15 23 42 / 28%); }
header { display: flex; align-items: center; justify-content: space-between; }
</style>
