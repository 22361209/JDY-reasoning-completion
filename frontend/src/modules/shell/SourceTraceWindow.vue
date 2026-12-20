<template>
  <main class="source-trace">
    <header>
      <h1>{{ title }}</h1>
      <strong>{{ detail.document.billNo }}</strong>
      <span>只读</span>
      <small>{{ tenantName }} · {{ accountSetCode }}</small>
    </header>
    <p v-if="policy?.notice" role="note">{{ policy.label }}　{{ policy.notice }}</p>
    <dl>
      <div><dt>单据日期</dt><dd>{{ detail.document.billDate }}</dd></div>
      <div><dt>状态</dt><dd>{{ backendStatusLabel(detail.document.status) }}</dd></div>
      <div><dt>部门</dt><dd>{{ detail.document.department }}</dd></div>
      <div><dt>往来单位</dt><dd>{{ detail.document.customer ?? detail.document.supplier }}</dd></div>
    </dl>
    <TableCore
      test-id="source-trace-table"
      :rows="detail.lines"
      :columns="columns"
      :row-class="traceLineClass"
      :cell-title="(line, column) => String(line[column.key] ?? '')"
    >
      <template #tools>
        <h2>物料明细</h2>
      </template>
      <template #cell="{ row, column }">{{ row[column.key] }}</template>
    </TableCore>
  </main>
</template>

<script setup lang="ts">
import type { DeliveryEntryPolicy } from "../../app/deliveryEntryPolicy";
import TableCore, { type TableCoreColumn } from "../../components/table/TableCore.vue";
import type { DocumentDetail } from "../../services/documentApi";
import { backendStatusLabel } from "./formatters";

const props = defineProps<{
  title: string;
  detail: DocumentDetail;
  policy?: DeliveryEntryPolicy;
  sourceLineNo: number | null;
  tenantName: string;
  accountSetCode: string;
}>();

function traceLineClass(line: DocumentDetail["lines"][number]) {
  return { "source-highlight": !!props.sourceLineNo && Number(line.lineNo) === props.sourceLineNo };
}

const columns: TableCoreColumn[] = [
  { key: "lineNo", title: "行号", width: 72, auxiliary: true, align: "center" },
  { key: "productCode", title: "物料编码", width: 156 },
  { key: "productName", title: "物料名称", width: 190, visibilityLocked: true },
  { key: "spec", title: "规格型号", width: 196, visibilityLocked: true },
  { key: "qty", title: "数量", width: 118, align: "right" },
  { key: "remainingQty", title: "剩余", width: 118, align: "right" },
  { key: "lineRemark", title: "备注", width: 260 }
];
</script>

<style scoped>
.source-trace {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 22px;
  height: 100dvh;
  overflow: auto;
  background: var(--erp-color-workspace);
}
.source-trace header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
}
.source-trace h1 { margin: 0; font-size: 22px; }
.source-trace h2 { margin: 0 auto 0 0; font-size: 16px; }
.source-trace header span {
  color: var(--erp-color-primary);
  background: #dff5ed;
  padding: 3px 9px;
  border-radius: 5px;
  font-size: 12px;
}
.source-trace header small { margin-left: auto; color: var(--erp-color-text-secondary); }
.source-trace p { margin: 0; color: var(--erp-color-text-secondary); }
.source-trace dl {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));
  margin: 0;
  padding: 16px 20px;
  border-radius: 10px;
  gap: 14px;
  background: var(--erp-color-surface);
  border: 1px solid var(--erp-color-border);
}
.source-trace dt { color: var(--erp-color-text-secondary); font-size: 12px; }
.source-trace dd { margin: 6px 0 0; overflow-wrap: anywhere; }
.source-trace .table-core-frame { flex: 1; min-height: 190px; }
.source-trace :deep(.source-highlight td) { background: #fff1d8; }
.source-trace :deep(.source-highlight td:first-child) { box-shadow: inset 3px 0 #c27610; }
</style>
