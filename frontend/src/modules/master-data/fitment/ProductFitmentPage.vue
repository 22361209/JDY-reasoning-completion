<template>
  <AppNoPermission v-if="!pageAllowed" :code="PERMISSIONS.MASTER_FITMENT_READ" />
  <template v-else>
  <section class="fitment-page master-workspace" data-testid="product-fitment">
    <StandardListPage class="query-page" title="车型与 OE 适配" :switchable="false" :detail="false"
      :page="page" :pages="page + Number(count >= 20)" :busy="busy" :left-tree="false"
      :pagination="{ count, unit:grouped ? '组' : '条', size:20, sizes:[], prefix:'fitment' }" @page="load($event)">
      <template #filters>
      <form class="query-tools" :inert="!!selected" @submit.prevent="searchBox?.submit()">
        <AppSearchTagInput ref="searchBox" v-model="q" class="search" aria-label="搜索车型与 OE" placeholder="物料编码、物料名称、车型、OE" @query="load()" />
        <select v-model="enabled" @change="load()" aria-label="启用状态">
          <option value="">全部状态</option><option value="true">已启用</option><option value="false">已停用</option>
        </select>
        <AppButton size="compact" :disabled="busy" type="submit">查询</AppButton>
        <AppButton size="compact" type="button" @click="reset">重置</AppButton>
        <span class="issues" title="缺失项匹配任一，其他条件同时满足">
          <label v-for="(label,key) in visibleIssues" :key="key"><input v-model="missing" type="checkbox" :value="key" @change="load()" />{{ label }}</label>
        </span>
        <small v-if="!manage">只读（无编辑权限）</small>
        <AppButton size="compact" v-if="manage" @click="grouped = !grouped; load()">{{ grouped ? '返回总表' : 'OE 撞码分组' }}</AppButton>
      </form>
      </template>
      <TableCore :loading="busy" :inert="!!selected" :key="String(grouped)" :layout-key="grouped ? 'fitment-collision' : 'fitment-grid'" test-id="fitment-grid"
        :fill-column="grouped ? 'original' : 'vehicleSummary'" :rows="rows" :columns="columns" class="results master-grid" filter-scope="本页"
        :cell-title="(row,col) => col.key==='enabled' ? (row.enabled ? '已启用' : '已停用') : String(row[col.key]??'')">
        <template #overlay><AppEmpty variant="table" v-if="!rows.length" class="query-empty"><AppSearchEmpty :terms="error || busy ? [] : q" @clear="searchBox?.clear()">{{ error || '暂无结果' }}</AppSearchEmpty></AppEmpty></template>
        <template #cell="{row,column}">
          <AppButton size="xs" variant="link" v-if="column.key === 'action'" @click="selected = row">{{ manage && row.enabled ? '编辑' : '查看' }}</AppButton>
          <StatusBadge v-else-if="column.key === 'enabled'" appearance="text" :status="row.enabled ? 'master.ENABLED' : 'master.DISABLED'" />
          <AppButton size="xs" variant="link" v-else-if="['vehicleSummary','oeSummary','nameEn'].includes(column.key)" class="summary" type="button"
            @mouseenter="show(row.id)" @focus="show(row.id)" @click="pin(row.id)" @mouseleave="leave" @blur="hide" @keydown.esc="hide">
            {{ row[column.key] || '—' }}
          </AppButton>
          <template v-else>{{ row[column.key] }}</template>
        </template>
      </TableCore>
      <div v-if="hint" class="details" role="tooltip" @mousedown.prevent>{{ hint }}</div>
      <MasterDialog v-if="selected" :active="active" :busy="!!editor?.busy" :title="'车型与 OE 适配 · '+selected.code" @close="close">
        <FitmentEditor ref="editor" :key="selected.id" :account="account" :product="selected.id" :manage="manage" @dirty="change" @saved="emit('saved')" @writing="emit('writing', $event)" />
      </MasterDialog>
    </StandardListPage>
  </section>
  </template>
</template>
<script setup lang="ts">
import AppNoPermission from "../../../components/ui/AppNoPermission.vue"
import { usePermission } from "../../../shared/standards/permissions/usePermission"
import { PERMISSIONS } from "../../../shared/standards/permissions/permissionCatalog.generated.ts"
import StatusBadge from "../../../components/ui/StatusBadge.vue"
import AppEmpty from "../../../components/ui/AppEmpty.vue"
import { appFeedback } from "../../../components/ui/useAppFeedback.ts";
import AppSearchTagInput from "../../../components/ui/AppSearchTagInput.vue"
import AppSearchEmpty from "../../../components/ui/AppSearchEmpty.vue"
import { computed, ref, watch } from "vue";
import MasterDialog from "../MasterDialog.vue";
import StandardListPage from "../../../components/StandardListPage.vue";
import "../masterGrid.css";
import AppButton from "../../../components/ui/AppButton.vue";
import TableCore from "../../../components/table/TableCore.vue";
import FitmentEditor from "./FitmentEditor.vue";
import { issues, useFitment } from "./useFitment";

type Selection = { id: string; code: string };
const searchBox = ref<InstanceType<typeof AppSearchTagInput>>()
const props = defineProps<{ account: string; active?: boolean; manage: boolean; revision: number }>();
const pageAllowed = usePermission().canAny([PERMISSIONS.MASTER_FITMENT_READ,PERMISSIONS.MASTER_FITMENT_MANAGE])
const writable = usePermission().can(PERMISSIONS.MASTER_FITMENT_MANAGE)
const manage = computed(()=>props.manage && writable.value)

const emit = defineEmits<{ dirty: [value: boolean]; writing: [value: boolean]; saved: [] }>();
const selected = ref<Selection>();
const dirty = ref(false);
const { rows, q, enabled, missing, grouped, page, error, busy, hint, load, reset, show, pin, leave, hide } = useFitment(props.account, () => manage.value);
const count = computed(() => grouped.value ? Number(rows.value.at(-1)?.bucket || 0) : rows.value.length);
const editor = ref<InstanceType<typeof FitmentEditor>>();
const visibleIssues = computed(() => Object.fromEntries(
  Object.entries(issues).filter(([key]) => key !== "collision" || manage.value)
));
watch(manage, () => { if (pageAllowed.value) reset() });
watch(() => props.revision, () => pageAllowed.value && load(page.value));
function change(value: boolean) { dirty.value = value; emit("dirty", value); }
async function close() {
  if (editor.value?.busy) return false;
  if (dirty.value && !await appFeedback.confirm({ title: "确认操作", message: "放弃未保存的适配修改？", danger: true })) return false;
  hide();
  change(false);
  selected.value = undefined;
  return true;
}
const columns = computed(() => {
  const fields: [string,string,number][] = grouped.value
    ? [["bucket","组别",90],["original","OE 原文",220],["code","物料编码",100],["name","物料名称",124],["spec","规格",96]]
    : [["code","物料编码",100],["name","物料名称",124],["spec","规格",96],["vehicleSummary","中文车型",122],["nameEn","英文车型",140],["oeSummary","主 OE",128]];
  fields.push(["enabled","状态",80],["action","操作",78]);
  return fields.map(([key,title,width]) => ({ key,title,width,filterable:false }));
});
if (pageAllowed.value) void load();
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
