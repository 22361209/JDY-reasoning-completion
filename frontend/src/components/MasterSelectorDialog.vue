<template>
  <MaterialCreate v-if="accept && canCreate" @close="accept=undefined" @created="created" />
  <DualTrackMaterialPicker v-if="open && type==='product'" :key="catalog.scope.value" dialog-only
    :picker-title="productSelection === 'subcontract' ? '选择物料 · 仅可委外'
      : productSelection === 'bomParent' ? '选择物料 · 可自制或可委外' : undefined"
    :items="catalog.items.value" :categories="catalog.categories.value" :model-value="keyword"
    :message="catalog.message.value" :can-stock="catalog.canStock.value" :can-create="canCreate"
    @create="accept=$event" @choose="pickProducts" @cancel="emit('close')" />
  <SourceSelectorDialog v-else-if="type!=='product'"
    :open="open"
    test-prefix="master-selector"
    :layout-key="type"
    :title="title"
    description="点击行即回填当前字段。"
    :keyword="keyword"
    :search-placeholder="`${label}编码、名称`"
    :loading="busy"
    :rows="rows"
    :columns="selectorColumns"
    :selected="selectedRows"
    :count-label="`共 ${total} 条`"
    :message="optionsMessage || message"
    :row-key="selectorRowKey"
    :format-cell="formatSelectorCell"
    empty-text="暂无可选资料"
    :pagination="{ total, page, pageSize }"
    :page-size-options="[100, 200, 500]"
    :show-select-all="false"
    row-clickable
    @update:keyword="draftKeyword = $event"
    @query-change="handleQueryChange"
    @page-change="changePage"
    @page-size-change="changePageSize"
    @row-click="selectRow"
    @toggle="selectRow"
    @confirm="confirmSelected"
    @close="closeDialog"
  >
    <template #sidebar>
        <button
          type="button"
          class="product-category-sidebar__item active"
          :data-testid="`master-selector-${type || 'master'}-all`"
        >
          全部{{ label }}
        </button>
        <span>启用资料</span>
        <span>最近使用</span>
    </template>
  </SourceSelectorDialog>
</template>

<script setup lang="ts">
import DualTrackMaterialPicker from "../shared/ui-constitution/DualTrackMaterialPicker.vue";
import { useMaterialCatalog } from "./useMaterialCatalog";
import MaterialCreate from "./MaterialCreate.vue";
import type { Material } from "../shared/ui-constitution/materialPickerModel";
import { matchesColumnFilter } from "./table/useColumnFilters";
import { computed, onBeforeUnmount, ref, watch } from "vue";
import type { MasterOption } from "./EntryTable.vue";
import { matchesTerms } from "./ui/searchTerms";
import SourceSelectorDialog, { type SourceSelectorColumn, type SourceSelectorQueryChange } from "./SourceSelectorDialog.vue";
import { createCandidateRead } from "../modules/entry/useMasterTypeahead";
import { masterSelectorDefinition } from "../modules/master-data/registry";
import { buildApprovedEnabledFilters, fetchMasterCandidates, type ProductSelection } from "../services/masterCandidateApi";

type SelectorRow = MasterOption;

const props = defineProps<{
  open: boolean;
  type: string;
  title: string;
  label: string;
  keyword: string;
  options?: MasterOption[];
  optionsLoading?: boolean;
  optionsMessage?: string;
  productSelection?: ProductSelection;
}>();

const emit = defineEmits<{
  close: [];
  select: [option: MasterOption];
}>();

const rows = ref<SelectorRow[]>([]);
const total = ref(0);
const page = ref(1);
const pageSize = ref(100);
const loading = ref(false);
const busy = computed(() => loading.value || !!props.optionsLoading);
const message = ref("");
const draftKeyword = ref(props.keyword);
const terms = ref<string[]>([]);
const selectedCode = ref("");
const columnFilters = ref<Record<string, { operator: string; value: string }>>({});
const candidateRead = createCandidateRead(loading);

const selectorDefinition = computed(() => masterSelectorDefinition(props.type));
const usesInjectedOptions = computed(() => props.options !== undefined && !selectorDefinition.value);
const listKey = computed(() => selectorDefinition.value?.listKey ?? "");
const selectorColumns = computed<SourceSelectorColumn[]>(() => [
  { key: "selection", title: "", width: 48, visible: true, configurable: false, filterable: false, resizable: false },
  ...(selectorDefinition.value?.selectorColumns ?? (usesInjectedOptions.value ? [
    { field: "code", title: "编码", width: 180, visible: true, fixed: "" as const, align: "left" as const },
    { field: "name", title: "名称", width: 240, visible: true, fixed: "" as const, align: "left" as const }
  ] : []))
    .filter((column) => column.visible !== false)
    .map((column) => ({
      key: column.field,
      title: column.title,
      width: column.width,
      visible: true,
      fixed: column.fixed ?? "",
      align: column.align,
      filterable: true,
      resizable: true
    }))
]);
const selectedRows = computed(() => selectedCode.value ? { [selectedCode.value]: true } : {});

const catalog=useMaterialCatalog(()=>props.productSelection,()=>[props.open,props.type]);
const {accept,canCreate,created}=catalog;
watch(catalog.scope,()=>{ if (props.open && props.type==="product") void catalog.load(); },{immediate:true});
function pickProducts(selected:Material[]) {
  const [item]=catalog.resolve(selected);
  if (item && props.open && props.type==="product") emit("select",item);
}

function selectorRowKey(row: unknown) {
  return String((row as SelectorRow).code ?? "");
}

function formatSelectorCell(row: unknown, columnKey: string) {
  const value = (row as Record<string, unknown>)[columnKey];
  return value == null || value === "" ? "-" : String(value);
}

function handleQueryChange(query: SourceSelectorQueryChange) {
  draftKeyword.value = query.keyword;
  terms.value = query.terms ?? [];
  columnFilters.value = query.columnFilters;
  page.value = 1;
  void loadRows();
}

function changePage(nextPage: number) {
  page.value = nextPage;
  void loadRows();
}

function changePageSize(nextPageSize: number) {
  pageSize.value = nextPageSize;
  page.value = 1;
  void loadRows();
}

function selectRow(row: unknown) {
  if (busy.value) return;
  const option = row as SelectorRow;
  selectedCode.value = option.code;
  emit("select", option);
}

function confirmSelected() {
  if (busy.value) return;
  const row = rows.value.find((item) => item.code === selectedCode.value);
  if (row) {
    emit("select", row);
    return;
  }
  closeDialog();
}

function closeDialog() {
  candidateRead.cancel();
  emit("close");
}

async function loadRows() {
  candidateRead.cancel();
  if (props.type==="product") return;
  if (!props.open || !props.type) {
    return;
  }
  if (usesInjectedOptions.value) {
    message.value = "";
    const values = terms.value.length ? terms.value : [draftKeyword.value.trim()];
    const matchedRows = (props.options ?? []).filter(option =>
      matchesTerms(values, Object.values(option))
      && Object.entries(columnFilters.value).every(([key, filter]) =>
        matchesColumnFilter(String((option as Record<string, unknown>)[key] ?? ""), filter)));
    total.value = matchedRows.length;
    const start = (page.value - 1) * pageSize.value;
    rows.value = matchedRows.slice(start, start + pageSize.value).map((option) => ({ ...option }));
    return;
  }
  if (!selectorDefinition.value || !listKey.value) {
    rows.value = [];
    total.value = 0;
    message.value = "该资料选择器不可用。";
    return;
  }
  rows.value = [];
  selectedCode.value = "";
  message.value = "";
  const filters = { ...columnFilters.value };
  // A user filter may narrow mandatory eligibility, but cannot remove it.
  const required = buildApprovedEnabledFilters();
  if (Object.entries(required).some(([key, condition]) =>
    filters[key] && !matchesColumnFilter(condition.value, filters[key]))) {
    total.value = 0;
    message.value = "当前列筛选与可选资料范围没有交集。";
    return;
  }
  Object.assign(filters, required);
  const query = {
    keyword: draftKeyword.value,
    terms: terms.value,
    page: page.value,
    pageSize: pageSize.value,
    columnFilters: Object.keys(filters).length ? filters : undefined
  };
  total.value = 0;
  await candidateRead.run(signal => fetchMasterCandidates(listKey.value, query, signal), result => {
    if (!result.ok || !result.data) {
      message.value = result.message || "主数据列表加载失败。";
      return;
    }
    rows.value = result.data.rows.map(masterRowToOption);
    total.value = result.data.total;
  }, timedOut => {
    message.value = timedOut ? "主数据查询超时，请重新查询。" : "主数据列表加载失败。";
  });
}

function masterRowToOption(row: Record<string, unknown>): SelectorRow {
  const option: SelectorRow = { code: "", name: "" };
  Object.entries(row).forEach(([key, value]) => {
    option[key] = value == null ? "" : String(value);
  });
  option.id = row.id ? String(row.id) : undefined;
  option.code = String(row.code ?? "");
  option.name = String(row.name ?? "");
  option.spec = row.spec ? String(row.spec) : "";
  option.unit = row.unit ? String(row.unit) : "";
  option.category = row.category ? String(row.category) : "";
  option.netWeight = row.netWeight ? String(row.netWeight) : "";
  option.grossWeight = row.grossWeight ? String(row.grossWeight) : "";
  return option;
}

watch(() => props.open, (open) => {
  if (!open) {
    candidateRead.cancel();
    rows.value = [];
    return;
  }
  rows.value = [];
  total.value = 0;
  message.value = "";
  selectedCode.value = "";

  columnFilters.value = {};
  terms.value = [];
  draftKeyword.value = props.keyword;
  page.value = 1;

  void loadRows();
}, { immediate: true });

watch([() => props.open, () => props.type, () => props.keyword], ([open], [wasOpen]) => {
  if (open && wasOpen) {
    terms.value = [];
    draftKeyword.value = props.keyword;
    rows.value = [];
    total.value = 0;
    selectedCode.value = "";

    columnFilters.value = {};
    page.value = 1;

    void loadRows();
  }
});

watch(() => props.options, () => {
  if (props.open && usesInjectedOptions.value) {
    page.value = 1;
    void loadRows();
  }
}, { deep: true });

onBeforeUnmount(candidateRead.cancel);
</script>
