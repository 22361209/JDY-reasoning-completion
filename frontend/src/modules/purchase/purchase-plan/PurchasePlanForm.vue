<template>
  <dialog @cancel.prevent ref="drawer" aria-label="历史采购计划" @close="emit('close')">
    <header>
      <h2>采购计划 {{ billNo }}（历史只读）</h2>
      <BillNumberCopy :bill-no="billNo" />
      <DocStamp label="历史只读" tone="muted" />
      <ModalClose inline @close="drawer?.close()" />
    </header>
    <p v-if="message" role="status">{{ message }}</p>
    <template v-else-if="detail">
      <p>{{ detail.document.billDate }}　{{ detail.document.supplierName }}</p>
      <p>来源请购单 {{ detail.document.sourceRequisitionNo }}</p>
      <table>
        <thead><tr><th>行号</th><th>物料编码</th><th>物料名称</th><th>规格</th><th>数量</th><th>交期</th></tr></thead>
        <tbody>
          <tr v-for="line in detail.lines" :key="line.id">
            <td>{{ line.lineNo }}</td><td>{{ line.productCode }}</td><td>{{ line.productName }}</td>
            <td>{{ line.spec }}</td><td>{{ formatNumber(String(line.qty)) }} {{ line.unit }}</td><td>{{ line.planDeliveryDate }}</td>
          </tr>
        </tbody>
      </table>
    </template>
  </dialog>
</template>

<script setup lang="ts">
import { showLayer } from "../../workspace/overlayStack";
let releaseDialog: (() => void) | undefined;
import BillNumberCopy from "../../../components/BillNumberCopy.vue";
import DocStamp from "../../../shared/ui-constitution/DocStamp.vue";
import { formatNumber } from "../../../shared/ui-constitution/numberFormat";
import { onMounted, onBeforeUnmount, ref } from "vue";
import { fetchPurchasePlanDetail, type PurchasePlanDetail } from "../../../services/purchasePlanningApi";

const props = defineProps<{ billNo: string }>();
const emit = defineEmits<{ close: [] }>();
const drawer = ref<HTMLDialogElement>();
const detail = ref<PurchasePlanDetail>();
const message = ref("正在读取历史采购计划…");
const controller = new AbortController();
onBeforeUnmount(() => {
  controller.abort();
  releaseDialog?.();
  detail.value = undefined;
  message.value = "";
});
onMounted(async () => {
  if (drawer.value) releaseDialog = showLayer(drawer.value, () => drawer.value?.close());
  const result = await fetchPurchasePlanDetail(props.billNo, controller.signal);
  if (controller.signal.aborted) return;
  detail.value = result.data;
  message.value = result.ok ? "" : result.message;
});
</script>

<style scoped>
dialog { margin: 0 0 0 auto; width: min(840px, 94vw); height: 100%; max-height: 100%; border: 0; padding: 24px; }
dialog::backdrop { background: rgb(15 23 42 / 28%); }
header { display: flex; align-items: center; justify-content: space-between; }
table { min-width:0; width: 100%; table-layout:fixed; overflow-wrap:anywhere; border-collapse: collapse; }
th, td { white-space:normal; padding: 8px 4px; text-align: left; border-bottom: 1px solid #dde4ee; }
th:first-child { width:8%; } th:nth-child(3) { width:24%; } th:nth-child(5) { width:20%; }
</style>
