<script setup lang="ts">
import { computed, type StyleValue } from "vue";
import { sumExact } from "../app/tradeMath";
import type { TableCoreColumn } from "./table/TableCore.vue";

const props = defineProps<{
  columns: TableCoreColumn[];
  cellStyle: (column: TableCoreColumn) => StyleValue;
  rows: { unit?: string }[];
  fields: string[];
}>();

const totals = computed(() => {
  const groups = new Map<string, typeof props.rows>();
  for (const row of props.rows) {
    const unit = row.unit?.trim() || "—";
    if (!groups.has(unit)) groups.set(unit, []);
    groups.get(unit)!.push(row);
  }
  if (!groups.size) groups.set("", []);
  return Array.from(groups, ([unit, rows]) => {
    const values: Record<string, string> = { rowNo: "合计", unit };
    for (const field of props.fields) {
      const numbers = rows.map(row => String((row as Record<string, unknown>)[field] ?? ""));
      values[field] = numbers.every(n => /^-?\d+(?:\.\d{1,8})?$/.test(n)) ? sumExact(numbers, 8) : "—";
    }
    return values;
  });
});
</script>

<template>
  <tr v-for="values in totals" :key="values.unit" class="entry-total-row">
    <td v-for="column in columns" :key="column.key" :style="[cellStyle(column), { textAlign: column.align }]"
      :class="column.cellClass" :title="values[column.key]">{{ values[column.key] }}</td>
  </tr>
</template>
