<script setup lang="ts" generic="T extends { id: string }">
import { computed, inject } from "vue";
import TableCore, { type TableCoreColumn } from "../../../components/table/TableCore.vue";
import { sources } from "./kitModel";
import "./kit.css";

const props = defineProps<{
  label: string;
  scope: string;
  columns: [string, string, number][];
  rows: T[];
}>();
defineSlots<{ cell?(data: { row: T; field: string; value: string }): unknown }>();
// TableCore's filters teleport to document.body, which is inert behind a modal.
const inDialog = inject("kit-dialog", false);
const fields = computed<TableCoreColumn[]>(() => props.columns.map(([key, title, width]) => ({
  key, title, width, align: ["perKit", "total", "shortage", "boxes", "available", "qty", "amount"].includes(key) ? "right" : "left",
  visibilityLocked: (props.scope==="compare" && ["0","1","2"].includes(key)) || ["check", "code", "name", "shortage", "total", "perKit", "offers"].includes(key)
})));
function text(row: T, field: string) {
  const value = row[field as keyof T];
  if (field === "source") return sources[value as keyof typeof sources];
  if (field === "photo") return value ? "有图" : "暂无图";
  if (field === "preferred") return value ? "已首选" : "设为首选";
  if (field === "offers" && Array.isArray(value)) return value.map(o => o.name).join("、");
  return String(value ?? "");
}
</script>

<template>
  <TableCore class="kit-grid" :test-id="'kit-' + scope" :table-label="label" :columns="fields"
    :rows="rows" :row-key="row => row.id" :cell-title="(row, col) => text(row, col.key)"
    fill-width :min-width="0">
    <template v-if="inDialog" #header-cell="{ column }">{{ column.title }}</template>
    <template #cell="{ row, column }">
      <slot name="cell" :row="row" :field="column.key" :value="text(row, column.key)">
        {{ text(row, column.key) }}
      </slot>
    </template>
  </TableCore>
</template>
