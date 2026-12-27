<template>
  <aside role="status">
    当前编辑版本 {{ version }}
    <button type="button" :disabled="loading" @click="compare">对照新版</button>
    <dialog @cancel.prevent ref="panel" @close="!panel?.open && reset()" aria-label="对照已保存版本">
      <ModalClose @close="reset" />
      <h3>{{ billNo }} · 已保存版本 {{ latest?.document.version }}</h3>
      <p v-if="loading">正在加载已保存版本…</p>
      <p v-else-if="message">{{ message }}</p>
      <template v-if="latest">
        <p>当前编辑版本 {{ version }}，关闭窗口可继续编辑。</p>
        <p>{{ latest.document.billDate || latest.document.createdDate }}　{{ latest.document.remark }}</p>
        <table><thead><tr><th>物料</th><th>仓库</th><th>数量</th><th>备注</th></tr></thead>
          <tbody><tr v-for="(line, i) in latest.lines" :key="i">
            <td>{{ line.productCode }} {{ line.productName }}</td><td>{{ line.warehouseCode }}</td>
            <td>{{ line.qty }}</td><td>{{ line.lineRemark }}</td>
          </tr></tbody>
        </table>
      </template>
      <div class="dialog-actions">
        <button type="button" @click="reset">保留编辑并关闭</button>
        <button v-if="latest" class="danger-action" type="button" @click="reload">放弃本次编辑并载入新版</button>
      </div>
    </dialog>
  </aside>
</template>
<script setup lang="ts">
import { useReadChannel } from "../master-data/useReadChannel";
import { showLayer } from "../workspace/overlayStack";
let releaseDialog: (() => void) | undefined;
import { onBeforeUnmount, ref, watch } from "vue";
import { fetchDocumentDetail } from "../../services/documentApi";
import { fetchProductionPlanDetail, fetchProductionTaskDetail, fetchMaterialScrapDetail } from "../../services/productionApi";
import { useSessionStore } from "../../stores/session";
const session = useSessionStore();
const props = defineProps<{type:"materialIssue"|"materialReturn"|"productIn"|"productionPlan"|"productionTask"|"materialScrap";billNo:string;version?:string}>();
const emit = defineEmits<{reload:[]}>();
const panel = ref<HTMLDialogElement>();
const message = ref("");
const latest = ref<{document:{version?:string|number;createdDate?:string;billDate?:string;remark?:string};
  lines:Array<{productCode?:string;productName?:string;warehouseCode?:string;qty?:number|string;lineRemark?:string}>}>();
const comparison = useReadChannel(15_000);
const { loading } = comparison;

function reset() {
  comparison.cancel();
  releaseDialog?.();
  releaseDialog = undefined;
  latest.value = undefined;
  message.value = "";
}
watch(() => [props.type, props.billNo, props.version, session.accountSetId.value, session.masterDataSessionKey.value, JSON.stringify(session.permissionCodes.value)], reset, { flush: "sync" });
onBeforeUnmount(reset);

async function compare() {
  if (loading.value || !panel.value) return;
  latest.value = undefined;
  message.value = "";
  if (!panel.value.open) releaseDialog = showLayer(panel.value, reset);
  await comparison.run(async signal => {
    return props.type === "productionPlan" ? await fetchProductionPlanDetail(props.billNo, signal)
      : props.type === "productionTask" ? await fetchProductionTaskDetail(props.billNo, signal)
      : props.type === "materialScrap" ? await fetchMaterialScrapDetail(props.billNo, signal)
      : await fetchDocumentDetail(props.type, props.billNo, signal);
  }, result => {
    if (!panel.value?.open) return;
    if (result.ok && result.data) {
      const raw = result.data as Record<string, unknown>;
      const rows = (raw.lines ?? raw.materialLines ?? []) as Record<string,unknown>[];
      latest.value = { document: raw.document ?? raw, lines: rows.map(line => ({
        ...line, qty:line.qty ?? line.scrapQty ?? line.plannedQty ?? line.requiredQty,
        warehouseCode:line.warehouseCode ?? line.targetWarehouseCode ?? line.sourceWarehouseCode,
        lineRemark:line.lineRemark ?? line.scrapReason ?? line.productLineRemark
      })) } as NonNullable<(typeof latest)["value"]>;
    }
    message.value = result.message;
  }, () => {
    if (panel.value?.open) message.value = "加载已保存版本失败，请关闭后重试";
  });
}
function reload() {
  reset();
  emit("reload");
}
</script>
<style scoped>
aside { position:fixed; bottom:24px; right:32px; background:white; color:#793d09; padding:12px; z-index:30; box-shadow:0 2px 12px #0002 }
dialog { border:1px solid #ccd4dd; padding:24px; max-height:80vh }
td, th { padding:6px 12px; text-align:left }
button { margin:10px }
</style>
