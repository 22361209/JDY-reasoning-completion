<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, watch } from "vue";
import EntryRowActions from "../../../components/EntryRowActions.vue";
import {
  createGrid, edit, insertAfter, maxParents, remove, select, selected, totals, trimQuantity,
  type Bom, type Grid, type Parent
} from "./masterDetailModel.ts";

const props = defineProps<{ catalog: readonly Bom[] }>();
const emit = defineEmits<{ change: [rows: readonly Parent[]] }>();
const grid = shallowRef(createGrid());
const table = ref<HTMLTableElement>();
const active = computed(() => selected(grid.value));
const products = computed(() => totals(grid.value.rows.flatMap(row =>
  row.bom && row.details.length ? [{ qty: row.qty, unit: row.bom.unit }] : [])));
const materials = computed(() => totals(active.value.row.details.map(line => ({ qty: line.requiredQty, unit: line.unit }))));

function apply(next: Grid) {
  grid.value = next;
  emit("change", next.rows);
}

function activate(id: number) {
  if (grid.value.selectedId !== id) grid.value = select(grid.value, id);
}

function update(id: number, key: "code" | "qty" | "start" | "due" | "warehouse" | "sourceLineId", event: Event) {
  const value = (event.target as HTMLInputElement | HTMLSelectElement).value;
  apply(edit(grid.value, id, { [key]: value }, props.catalog));
}

async function focusRow(next: Grid) {
  apply(next);
  await nextTick();
  table.value?.querySelector<HTMLInputElement>(`input[data-code="${next.selectedId}"]`)?.focus();
}

// The host replaces the catalog on a revision change and remounts the editor on a tenant change.
watch(() => props.catalog, catalog => {
  apply(grid.value.rows.reduce((state, row) => edit(state, row.id, {}, catalog), grid.value));
});
</script>

<template>
  <section class="multi-task" aria-label="生产任务单">
    <h3>成品 / 母件</h3>
    <div class="scroll">
      <table ref="table" aria-label="母件明细">
        <thead><tr>
          <th>序号</th><th>母件编码</th><th>母件名称</th><th>BOM 版本</th><th>任务量</th><th>单位</th>
          <th>计划开工</th><th>计划完工</th><th>完工仓库</th><th>源单行</th><th>行状态</th>
        </tr></thead>
        <tbody>
          <tr v-for="(row, i) in grid.rows" :key="row.id" :class="{ active: row.id === grid.selectedId }"
              :aria-selected="row.id === grid.selectedId" @click="activate(row.id)" @focusin="activate(row.id)">
            <td class="actions">
              <EntryRowActions :index="i" :can-add="grid.rows.length < maxParents" :can-remove="grid.rows.length > 1"
                @add="focusRow(insertAfter(grid, row.id))" @remove="focusRow(remove(grid, row.id))" />
            </td>
            <td><input :data-code="row.id" :aria-label="`第${i+1}行母件编码`" :value="row.code"
                       placeholder="输入编码" @input="update(row.id, 'code', $event)" /></td>
            <td>{{ row.bom?.name || "—" }}</td>
            <td>{{ row.bom?.version || "—" }}</td>
            <td><input class="num" inputmode="decimal" :aria-label="`第${i+1}行任务量`" :value="row.qty"
                       @input="update(row.id, 'qty', $event)"
                       @blur="apply(edit(grid, row.id, { qty: trimQuantity(row.qty) }, catalog))" /></td>
            <td>{{ row.bom?.unit }}</td>
            <td><input type="date" aria-label="计划开工" :value="row.start" @input="update(row.id, 'start', $event)" /></td>
            <td><input type="date" aria-label="计划完工" :value="row.due" @input="update(row.id, 'due', $event)" /></td>
            <td><input aria-label="完工仓库" :value="row.warehouse" @input="update(row.id, 'warehouse', $event)" /></td>
            <td><select aria-label="源单行" :value="row.sourceLineId" @change="update(row.id, 'sourceLineId', $event)">
              <option value="">手工录入</option>
              <option v-for="source in row.bom?.sources" :key="source.id" :value="source.id">{{ source.label }}</option>
            </select></td>
            <td :class="{ error: row.error }">{{ row.error || (row.bom ? "草稿" : "待录入") }}</td>
          </tr>
        </tbody>
        <tfoot><tr><td colspan="4">合计</td><td colspan="7">{{ products }}</td></tr></tfoot>
      </table>
    </div>
    <h3 aria-live="polite">{{ active.title }}</h3>
    <div class="scroll">
      <table :aria-label="active.title + ' 子件明细'">
        <thead><tr>
          <th>序号</th><th>子件编码</th><th>子件名称</th><th>单位</th><th>用量 / 产量</th>
          <th>损耗率</th><th>固定损耗</th><th>单件含损用量</th><th>应领量</th>
        </tr></thead>
        <tbody :key="active.row.id">
          <tr v-for="(part, i) in active.row.details" :key="part.materialLineId">
            <td>{{ i+1 }}</td><td>{{ part.code }}</td><td>{{ part.name }}</td><td>{{ part.unit }}</td>
            <td class="num">{{ trimQuantity(part.materialQty) }} / {{ trimQuantity(part.productQty) }}</td>
            <td class="num">{{ trimQuantity(part.lossRate) }}%</td>
            <td class="num">{{ trimQuantity(part.fixedLossQty) }}</td>
            <td class="num">{{ part.unitWithLoss }}</td><td class="num">{{ part.requiredQty }}</td>
          </tr>
          <tr v-if="!active.row.details.length"><td colspan="9">{{ active.row.error || "输入母件编码和任务量后显示子件" }}</td></tr>
        </tbody>
        <tfoot><tr><td colspan="8">合计</td><td class="num">{{ materials }}</td></tr></tfoot>
      </table>
    </div>
  </section>
</template>

<style scoped>
.multi-task { min-width: 0; color: #23374c; font-size: 13px; font-variant-numeric: tabular-nums; }
h3 { margin: 12px 0 6px; font-size: 14px; font-weight: 600; }
.scroll { overflow: auto; max-height: 310px; }
table { border-collapse: collapse; width: 100%; white-space: nowrap; }
th, td { box-sizing: border-box; height: 31px; padding: 0 8px; border: 1px solid #dae2ec; text-align: left; }
th { background: #f1f5fa; position: sticky; top: 0; z-index: 1; }
tfoot td { background: #fff1c5; font-weight: 600; position: sticky; bottom: 0; }
.active td { background: #e4f2ff; }
.num { text-align: right; }
.error { color: #bd2a34; }
input, select { font: inherit; background: transparent; color: inherit; border: 0; padding: 0 3px; box-sizing: border-box; height: 27px; min-height: 0; width: 100%; min-width: 106px; }
input[type="date"] { min-width: 128px; }
input:focus, select:focus { outline: 1px solid #2475d6; background: white; }
.actions { min-width: 62px; text-align: center; }
.actions :deep(button[type="button"]) { position: absolute; opacity: 0; pointer-events: none; border: 0; border-radius: 50%; color: white; background: #1976d2; width: 18px; min-width: 18px; height: 18px; min-height: 0; }
.actions :deep(button[title="删除本行"]) { background: #db3845; }
tr:is(:hover, :focus-within) .actions :deep(.line-controls > span) { display: none; }
tr:is(:hover, :focus-within) .actions :deep(button[type="button"]) { position: static; opacity: 1; pointer-events: auto; }
</style>
