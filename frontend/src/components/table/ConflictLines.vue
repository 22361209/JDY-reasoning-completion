<script setup lang="ts">
import TableCore, { type TableCoreColumn } from "./TableCore.vue"

defineProps<{ lines: unknown[] }>()
const columns: TableCoreColumn[] = [
  { key: "productCode", title: "物料", width: 196 },
  { key: "warehouseCode", title: "仓库", width: 116 },
  { key: "qty", title: "数量", width: 112, valueType: "quantity" },
  { key: "lineRemark", title: "备注", width: 176 }
]
</script>

<template>
  <TableCore test-id="conflict-lines" class="preview-table conflict-lines" table-label="已保存版本明细"
    :rows="lines" :columns="columns" :pad-rows="false" fill-last>
    <template #header-cell="{ column }">{{ column.title }}</template>
    <template #cell="{ row, column, value }">
      <template v-if="column.key === 'productCode'">{{ row.productCode }} {{ row.productName }}</template>
      <template v-else>{{ value }}</template>
    </template>
  </TableCore>
</template>

<style>
.table-core-frame:where(.conflict-lines) { width: min(660px, 80vw); }
</style>
