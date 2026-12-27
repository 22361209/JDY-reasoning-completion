<template>
  <section class="fitment-page master-workspace" data-testid="product-fitment">
    <nav class="master-tabs" :inert="!!selected">
      <button :disabled="dictionaryRef?.busy" :aria-pressed="!dictionary" @click="switchTab(false)">适配总表</button>
      <button :disabled="dictionaryRef?.busy" :aria-pressed="dictionary" @click="switchTab(true)">车型字典</button>
      <button v-if="manage" :disabled="dirty || dictionaryRef?.busy" @click="emit('import','productVehicle')">导入适配车型</button>
      <button v-if="manage" :disabled="dirty || dictionaryRef?.busy" @click="emit('import','productOe')">导入 OE 互换码</button>
    </nav>
    <VehicleDictionary v-if="dictionary" ref="dictionaryRef" :account="account" :manage="manage" @dirty="change" />
    <StandardListPage v-else class="query-page" title="车型与 OE 适配" :switchable="false" :detail="false"
      :page="page" :pages="page + Number(count >= 20)" :busy="busy" :left-tree="false"
      :pagination="{ count, unit:grouped ? '组' : '条', size:20, sizes:[], prefix:'fitment' }" @page="load($event)">
      <template #filters>
      <form class="query-tools" :inert="!!selected" @submit.prevent="load()">
        <input v-model="q" class="search" placeholder="物料编码、物料名称、车型、OE" />
        <select v-model="enabled" @change="load()" aria-label="启用状态">
          <option value="">全部状态</option><option value="true">启用</option><option value="false">停用</option>
        </select>
        <AppButton size="compact" :disabled="busy" type="submit">查询</AppButton>
        <AppButton size="compact" type="button" @click="reset">重置</AppButton>
        <span class="issues" title="缺失项匹配任一，其他条件同时满足">
          <label v-for="(label,key) in visibleIssues" :key="key"><input v-model="missing" type="checkbox" :value="key" @change="load()" />{{ label }}</label>
        </span>
        <AppButton size="compact" v-if="manage" @click="grouped = !grouped; load()">{{ grouped ? '返回总表' : 'OE 撞码分组' }}</AppButton>
      </form>
      </template>
      <TableCore :inert="!!selected" :key="String(grouped)" :layout-key="grouped ? 'fitment-collision' : 'fitment-grid'" test-id="fitment-grid"
        :fill-column="grouped ? 'original' : 'vehicleSummary'" :rows="rows" :columns="columns" class="results master-grid" filter-scope="本页"
        :cell-title="(row,col) => col.key==='enabled' ? (row.enabled ? '启用' : '停用') : String(row[col.key]??'')">
        <template #overlay><span v-if="!rows.length" role="status" class="query-empty">{{ error || (busy ? '查询中…' : '暂无结果') }}</span></template>
        <template #cell="{row,column}">
          <button class="grid-link" v-if="column.key === 'action'" @click="selected = row">{{ manage && row.enabled ? '编辑' : '查看' }}</button>
          <template v-else-if="column.key === 'enabled'">{{ row.enabled ? '启用' : '停用' }}</template>
          <button v-else-if="['vehicleSummary','oeSummary','nameEn'].includes(column.key)" class="summary grid-link" type="button"
            @mouseenter="show(row.id)" @focus="show(row.id)" @click="pin(row.id)" @mouseleave="leave" @blur="hide" @keydown.esc="hide">
            {{ row[column.key] || '—' }}
          </button>
          <template v-else>{{ row[column.key] }}</template>
        </template>
      </TableCore>
      <div v-if="hint" class="details" role="tooltip" @mousedown.prevent>{{ hint }}</div>
      <MasterDialog v-if="selected" :active="active" :busy="!!editor?.busy" :title="'车型与 OE 适配 · '+selected.code" @close="close">
        <FitmentEditor ref="editor" :key="selected.id" :account="account" :product="selected.id" :manage="manage" @dirty="change" @saved="load(page)" />
      </MasterDialog>
    </StandardListPage>
  </section>
</template>
<script setup lang="ts">
import { computed, ref, watch } from "vue";
import MasterDialog from "../MasterDialog.vue";
import StandardListPage from "../../../components/StandardListPage.vue";
import "../masterGrid.css";
import AppButton from "../../../components/ui/AppButton.vue";
import TableCore from "../../../components/table/TableCore.vue";
import FitmentEditor from "./FitmentEditor.vue";
import VehicleDictionary from "./VehicleDictionary.vue";
import { issues, useFitment } from "./useFitment";

type Selection = { id: string; code: string };
const props = defineProps<{ account: string; active?: boolean; manage: boolean }>();
const emit = defineEmits<{ dirty: [value: boolean]; import: [type: "productVehicle" | "productOe"] }>();
const dictionary = ref(false);
const selected = ref<Selection>();
const dirty = ref(false);
const { rows, q, enabled, missing, grouped, page, error, busy, hint, load, reset, show, pin, leave, hide } = useFitment(props.account, () => props.manage);
const count = computed(() => grouped.value ? Number(rows.value.at(-1)?.bucket || 0) : rows.value.length);
const editor = ref<InstanceType<typeof FitmentEditor>>();
const dictionaryRef = ref<InstanceType<typeof VehicleDictionary>>();
const visibleIssues = computed(() => Object.fromEntries(
  Object.entries(issues).filter(([key]) => key !== "collision" || props.manage)
));
watch(() => props.manage, reset);
function change(value: boolean) { dirty.value = value; emit("dirty", value); }
function close() {
  if (editor.value?.busy || dictionaryRef.value?.busy) return false;
  if (dirty.value && !window.confirm("放弃未保存的适配修改？")) return false;
  hide();
  change(false);
  selected.value = undefined;
  return true;
}
function switchTab(value: boolean) {
  if (dictionary.value === value || !close()) return;
  dictionary.value = value;
  if (!value) void load(page.value);
}
const columns = computed(() => {
  const fields: [string,string,number][] = grouped.value
    ? [["bucket","组别",90],["original","OE 原文",220],["code","物料编码",100],["name","物料名称",124],["spec","规格",96]]
    : [["code","物料编码",100],["name","物料名称",124],["spec","规格",96],["vehicleSummary","中文车型",122],["nameEn","英文车型",140],["oeSummary","主 OE",128]];
  fields.push(["enabled","状态",80],["action","操作",78]);
  return fields.map(([key,title,width]) => ({ key,title,width,filterable:false }));
});
defineExpose({ refresh: () => load(page.value) });
void load();
</script>
<style scoped>
.fitment-page .query-tools .search { flex:1; min-width:136px; max-width:340px }
.fitment-page .query-tools select { width:96px }
.issues { display:flex; align-items:center; gap:6px; flex-wrap:wrap }
.issues input { margin:0 }
.results :deep(.col--right) { right: 0; text-align:center }
.summary { max-width:100%; overflow:hidden; text-overflow:ellipsis }
.details { position:fixed; bottom:65px; right:32px; z-index:12; max-height:36vh; max-width:50vw; overflow:auto; white-space:pre-wrap; background:var(--erp-color-text); color:white; padding:14px; border-radius:6px }
</style>
