<template>
  <aside role="status">
    当前编辑版本 {{ version }}
    <button type="button" @click="compare">对照新版</button>
    <dialog ref="panel" aria-label="对照已保存版本">
      <h3>{{ billNo }} · 已保存版本 {{ latest?.document.version }}</h3>
      <p v-if="message">{{ message }}</p>
      <template v-if="latest">
        <p>当前编辑版本 {{ version }}，关闭窗口可继续编辑。</p>
        <p>{{ latest.document.billDate }}　{{ latest.document.remark }}</p>
        <table><thead><tr><th>物料</th><th>仓库</th><th>数量</th><th>备注</th></tr></thead>
          <tbody><tr v-for="(line, i) in latest.lines" :key="i">
            <td>{{ line.productCode }} {{ line.productName }}</td><td>{{ line.warehouseCode }}</td>
            <td>{{ line.qty }}</td><td>{{ line.lineRemark }}</td>
          </tr></tbody>
        </table>
        <button type="button" @click="reload">放弃本次编辑并载入新版</button>
      </template>
      <button type="button" @click="panel?.close()">保留编辑并关闭</button>
    </dialog>
  </aside>
</template>
<script setup lang="ts">
import { ref } from "vue";
import { fetchDocumentDetail } from "../../services/documentApi";
import { fetchPurchaseRequisitionDetail } from "../../services/purchasePlanningApi";
const props = defineProps<{type:"purchaseOrder"|"purchaseIn"|"purchaseReturn"|"purchaseRequisition";billNo:string;version?:string}>();
const emit = defineEmits<{reload:[]}>();
const panel = ref<HTMLDialogElement>();
const message = ref("");
const latest = ref<{document:{version?:string|number;billDate?:string;remark?:string};
  lines:Array<{productCode?:string;productName?:string;warehouseCode?:string;qty?:number|string;lineRemark?:string}>}>();
async function compare() {
  const no = props.billNo;
  const result = props.type === "purchaseRequisition" ? await fetchPurchaseRequisitionDetail(no) : await fetchDocumentDetail(props.type,no);
  if (no !== props.billNo || !panel.value) return;
  latest.value = result.data;
  message.value = result.message;
  if (!panel.value.open) panel.value.showModal();
}
function reload() {
  panel.value?.close();
  emit("reload");
}
</script>
<style scoped>
aside { position:fixed; bottom:24px; right:32px; background:white; color:#793d09; padding:12px; z-index:30; box-shadow:0 2px 12px #0002 }
dialog { border:1px solid #ccd4dd; padding:24px; max-height:80vh }
td, th { padding:6px 12px; text-align:left }
button { margin:10px }
</style>
