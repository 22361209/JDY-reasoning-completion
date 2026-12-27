<template>
  <section class="fitment-page" data-testid="product-fitment">
    <div class="controls">
      <AppButton :aria-pressed="!dictionary" @click="switchTab(false)">适配总表</AppButton>
      <AppButton :aria-pressed="dictionary" @click="switchTab(true)">车型字典</AppButton>
      <AppButton v-if="manage" :disabled="dirty" @click="emit('import','productVehicle')">导入适配车型</AppButton>
      <AppButton v-if="manage" :disabled="dirty" @click="emit('import','productOe')">导入 OE 互换码</AppButton>
      <span v-if="!manage">仅有查看权限，维护请联系管理员。</span>
    </div>
    <VehicleDictionary v-if="dictionary" :account="account" :manage="manage" @dirty="change" />
    <template v-else>
      <form class="controls" @submit.prevent="load()">
        <input v-model="q" class="search" placeholder="物料编码、名称、中文或英文车型、OE" />
        <AppButton variant="primary" type="submit">查询</AppButton>
        <AppButton type="button" @click="reset">重置</AppButton>
      </form>
      <div class="controls">
        <label v-for="(label,key) in visibleIssues" :key="key"><input v-model="missing" type="checkbox" :value="key" @change="load()" /> {{ label }}</label>
        <select v-model="enabled" @change="load()">
          <option value="">全部状态</option><option value="true">启用</option><option value="false">停用</option>
        </select>
        <AppButton v-if="manage" @click="grouped = !grouped; load()">{{ grouped ? '返回总表' : 'OE 撞码分组' }}</AppButton>
        <small>缺失项匹配任一，其他条件同时满足。{{ grouped ? '显示命中组的全部物料，仅供核对。' : '' }}</small>
      </div>
      <p v-if="error || !rows.length" role="status">{{ error || (busy ? '查询中…' : '暂无结果') }}</p>
      <TableCore v-else :key="String(grouped)" test-id="fitment-grid" fill-width :rows="rows" :columns="columns" class="results">
        <template #cell="{row,column}">
          <AppButton size="compact" v-if="column.key === 'action'" @click="selected = row">{{ manage && row.enabled ? '编辑' : '查看' }}</AppButton>
          <template v-else-if="column.key === 'enabled'">{{ row.enabled ? '启用' : '停用' }}</template>
          <button v-else-if="['vehicleSummary','oeSummary','nameEn'].includes(column.key)" class="summary" type="button"
            @mouseenter="show(row.id)" @focus="show(row.id)" @click="pin(row.id)" @mouseleave="leave" @blur="hide" @keydown.esc="hide">
            {{ row[column.key] || '—' }}
          </button>
          <template v-else>{{ row[column.key] }}</template>
        </template>
      </TableCore>
      <div v-if="hint" class="details" role="tooltip" @mousedown.prevent>{{ hint }}</div>
      <div class="controls">
        <AppButton :disabled="busy || page === 1" @click="load(page-1)">上一页</AppButton>第 {{ page }} 页
        <AppButton :disabled="busy || (grouped ? Number(rows.at(-1)?.bucket || 0) : rows.length) < 20" @click="load(page+1)">下一页</AppButton>
      </div>
      <Teleport to="body">
      <div v-if="selected" class="modal-mask fitment-mask">
        <section class="drawer" role="dialog">
          <div class="controls"><strong>车型与 OE 适配 · {{ selected.code }}</strong><AppButton @click="close">关闭</AppButton></div>
          <FitmentEditor :key="selected.id" :account="account" :product="selected.id" :manage="manage" @dirty="change" @saved="load(page)" />
        </section>
      </div>
      </Teleport>
    </template>
  </section>
</template>
<script setup lang="ts">
import { computed, ref, watch } from "vue";
import AppButton from "../../../components/ui/AppButton.vue";
import TableCore from "../../../components/table/TableCore.vue";
import FitmentEditor from "./FitmentEditor.vue";
import VehicleDictionary from "./VehicleDictionary.vue";
import { issues, useFitment } from "./useFitment";

type Selection = { id: string; code: string };
const props = defineProps<{ account: string; manage: boolean }>();
const emit = defineEmits<{ dirty: [value: boolean]; import: [type: "productVehicle" | "productOe"] }>();
const dictionary = ref(false);
const selected = ref<Selection>();
const dirty = ref(false);
const { rows, q, enabled, missing, grouped, page, error, busy, hint, load, reset, show, pin, leave, hide } = useFitment(props.account, () => props.manage);
const visibleIssues = computed(() => Object.fromEntries(
  Object.entries(issues).filter(([key]) => key !== "collision" || props.manage)
));
watch(() => props.manage, reset);
function change(value: boolean) { dirty.value = value; emit("dirty", value); }
function close() {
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
.fitment-page { display:flex; flex-direction:column; height:100%; min-width:0; padding:var(--erp-space-6); gap:var(--erp-space-5); background:var(--erp-color-surface); overflow:auto; box-sizing:border-box; }
.fitment-page :deep(.controls) { display:flex; align-items:center; flex-wrap:wrap; gap:12px; }
.fitment-page :deep(input:not([type=checkbox])), .fitment-page :deep(select) { height:var(--erp-control-height-regular); padding:0 var(--erp-space-4); border:1px solid var(--erp-color-border); border-radius:var(--erp-radius-sm); color:var(--erp-color-text); font-size:var(--erp-font-size-sm); }
.search { min-width:340px; width:40%; }
.results { flex:1; min-height:180px; overflow:auto; }
/* The 34px settings rail is a sibling of the scrollport. */
.results :deep(.col--right) { right: 0; text-align:center; box-shadow:-1px 0 #d2dbe7, -5px 0 8px #172d490d; }
.results :deep(td.col--right) { background:white; }
.summary { max-width:100%; overflow:hidden; text-overflow:ellipsis; border:0; background:transparent; color:var(--erp-color-primary); }
.drawer { margin-left:auto; background:var(--erp-color-surface); width:min(860px,100vw); height:100%; overflow:auto; padding:18px; box-sizing:border-box; }
.details { position:fixed; bottom:65px; right:32px; z-index:12; max-height:36vh; max-width:50vw; overflow:auto; white-space:pre-wrap; background:var(--erp-color-text); color:white; padding:14px; border-radius:6px; }
.controls [aria-pressed=true] { color:var(--uc-primary); background:var(--uc-selected); box-shadow:inset 0 -2px var(--uc-primary); }
.fitment-mask { z-index:1250; }
.drawer > .controls { display:flex; align-items:center; position:sticky; top:-18px; z-index:1; justify-content:space-between; background:white; padding-block:10px; }
</style>
