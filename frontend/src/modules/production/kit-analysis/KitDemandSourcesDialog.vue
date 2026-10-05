<template>
  <Teleport to="body">
    <div class="kit-source-mask" @click.self="emit('close')">
      <section
        ref="dialog"
        class="kit-source-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="kit-demand-sources-title"
        tabindex="-1"
        data-testid="kit-demand-sources-dialog"
        @keydown="handleKeydown"
      >
        <header>
          <div>
            <h3 id="kit-demand-sources-title">需求来源</h3>
            <p class="kit-source-context" data-testid="kit-demand-sources-context">{{ displayValue(source, 'materialCode') }} · {{ displayValue(source, 'materialName') }} · {{ displayValue(source, 'issueWarehouse') }} · 单位：{{ displayValue(source, 'unit') }}</p>
          </div>
          <button ref="closeButton" type="button" data-testid="kit-demand-sources-close" @click="emit('close')">关闭</button>
        </header>
        <p class="kit-source-note">按任务审核时的用料逐行列出。净已领已扣除已审核退料；下表不分配库存或缺料数量。</p>
        <div v-if="loading" class="kit-source-state" role="status" data-testid="kit-demand-sources-loading">正在加载需求来源…</div>
        <div v-else-if="message" class="kit-source-state kit-source-error" role="alert" data-testid="kit-demand-sources-error">
          <strong>{{ forbidden ? "无权查看需求来源" : "需求来源加载失败" }}</strong>
          <span>{{ message }}</span>
          <button v-if="!forbidden" type="button" data-testid="kit-demand-sources-retry" @click="loadSources">重试</button>
        </div>
        <div v-else-if="!rows.length" class="kit-source-state" data-testid="kit-demand-sources-empty">
          <strong>当前无符合条件的来源用料</strong>
          <span>任务或用料状态可能已变化，请关闭后刷新列表。</span>
        </div>
        <div v-else class="kit-source-table-scroll">
          <TableCore
            kind="list"
            test-id="kit-demand-sources-table"
            :columns="sourceColumns"
            :rows="rows"
            :min-width="830"
            :row-key="sourceRowKey"
            :row-attrs="sourceRowAttrs"
            :cell-title="sourceCellTitle"
          >
            <template #cell="{ row, column }">
              <div v-if="column.key === 'taskNo'" class="kit-source-task">
                <span>{{ displayValue(row, 'taskNo') }}</span>
                <small v-if="row.productCode || row.productName">{{ [row.productCode, row.productName].filter(Boolean).join(' · ') }}</small>
                <small v-if="row.bomCode">BOM：{{ row.bomCode }}<template v-if="row.bomVersionNo != null"> · 版本 {{ row.bomVersionNo }}</template></small>
              </div>
              <span v-else-if="column.key === 'planNo'">{{ row.planNo || '独立任务' }}</span>
              <span v-else-if="isQuantityColumn(column.key)" class="kit-source-number" :data-testid="`kit-source-quantity-${column.key}`">{{ displayValue(row, column.key) }}</span>
              <span v-else>{{ displayValue(row, column.key) }}</span>
            </template>
          </TableCore>
        </div>
        <footer>
          <span v-if="!loading && !message">共 {{ total }} 条用料分录</span>
          <label>
            每页
            <select v-model.number="pageSize" :disabled="loading" data-testid="kit-demand-sources-page-size" @change="changePageSize">
              <option :value="1">1条</option>
              <option :value="10">10条</option>
              <option :value="20">20条</option>
              <option :value="50">50条</option>
            </select>
          </label>
          <button type="button" :disabled="loading || page === 1 || Boolean(message)" data-testid="kit-demand-sources-prev" @click="goPage(page - 1)">上一页</button>
          <span data-testid="kit-demand-sources-page">第 {{ page }} / {{ Math.max(1, Math.ceil(total / pageSize)) }} 页</span>
          <button type="button" :disabled="loading || page * pageSize >= total || Boolean(message)" data-testid="kit-demand-sources-next" @click="goPage(page + 1)">下一页</button>
        </footer>
      </section>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import TableCore, { type TableCoreColumn } from "../../../components/table/TableCore.vue";
import { fetchListRows } from "../../../services/listApi";

const props = defineProps<{ source: Record<string, unknown>; contextKey: string }>();
const emit = defineEmits<{ close: [] }>();
const dialog = ref<HTMLElement | null>(null);
const closeButton = ref<HTMLButtonElement | null>(null);
const rows = ref<Record<string, unknown>[]>([]);
const page = ref(1);
const pageSize = ref(10);
const total = ref(0);
const loading = ref(false);
const message = ref("");
const forbidden = ref(false);
let requestSerial = 0;
let returnFocus: HTMLElement | null = null;

const sourceColumns: TableCoreColumn[] = [
  { key: "taskNo", title: "任务单号 / BOM", width: 240, filterable: false, resizable: false },
  { key: "planNo", title: "来源计划", width: 185, filterable: false, resizable: false },
  { key: "sourceLineNo", title: "用料行号", width: 90, align: "right", filterable: false, resizable: false },
  { key: "requiredQty", title: "任务总需", width: 105, align: "right", filterable: false, resizable: false },
  { key: "netIssuedQty", title: "净已领", width: 105, align: "right", filterable: false, resizable: false },
  { key: "unissuedQty", title: "净未领", width: 105, align: "right", filterable: false, resizable: false }
];

function displayValue(row: Record<string, unknown>, field: string): string {
  const value = row[field];
  // Quantities are exact decimal strings from the server; never round via Number.
  return value == null || value === "" ? "—" : String(value);
}

function isQuantityColumn(field: string) {
  return ["requiredQty", "netIssuedQty", "unissuedQty"].includes(field);
}

function sourceRowKey(row: Record<string, unknown>) { return String(row.id); }
function sourceRowAttrs(row: Record<string, unknown>) { return { "data-source-id": String(row.id) }; }
function sourceCellTitle(row: Record<string, unknown>, column: TableCoreColumn) { return displayValue(row, column.key); }

async function loadSources() {
  const serial = ++requestSerial;
  const context = props.contextKey;
  const groupId = String(props.source.groupId);
  loading.value = true;
  message.value = "";
  forbidden.value = false;
  rows.value = [];
  total.value = 0;
  const response = await fetchListRows("kit-analysis-list", {
    keyword: "",
    page: page.value,
    pageSize: pageSize.value,
    view: "detail",
    analysisMode: "TASK",
    columnFilters: { groupId: { operator: "等于", value: groupId } }
  });
  if (serial !== requestSerial || context !== props.contextKey || groupId !== String(props.source.groupId)) return;
  if (response.ok && response.data) {
    rows.value = response.data.rows;
    total.value = response.data.total;
  } else {
    forbidden.value = response.forbidden;
    message.value = response.message;
  }
  loading.value = false;
}

function goPage(nextPage: number) {
  if (loading.value || nextPage < 1 || nextPage === page.value) return;
  page.value = nextPage;
  void loadSources();
}

function changePageSize() {
  page.value = 1;
  void loadSources();
}

function handleKeydown(event: KeyboardEvent) {
  if (event.key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    emit("close");
    return;
  }
  if (event.key !== "Tab") return;
  const controls = Array.from(dialog.value?.querySelectorAll<HTMLElement>('button:not(:disabled), select:not(:disabled), [tabindex="0"]') ?? []);
  const first = controls[0], last = controls.at(-1);
  if (!first || !last) return;
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault(); last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault(); first.focus();
  }
}

watch(() => [props.source.groupId, props.contextKey], () => {
  page.value = 1;
  void loadSources();
}, { immediate: true });

onMounted(() => {
  returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  void nextTick(() => closeButton.value?.focus());
});
onBeforeUnmount(() => {
  requestSerial += 1;
  if (returnFocus?.isConnected) returnFocus.focus();
});
</script>

<style scoped>
.kit-source-mask { position: fixed; inset: 0; z-index: 1200; display: flex; justify-content: center; align-items: center; padding: 24px; background: rgb(15 23 42 / 28%); }
.kit-source-dialog { display: flex; flex-direction: column; width: min(1040px, 100%); max-height: min(820px, calc(100vh - 48px)); overflow: hidden; box-sizing: border-box; padding: 22px; border: 1px solid #d8e1eb; border-radius: 8px; background: #fff; box-shadow: 0 20px 60px rgb(15 23 42 / 20%); color: #24364c; }
.kit-source-dialog header { display: flex; flex: 0 0 auto; align-items: flex-start; justify-content: space-between; gap: 20px; }
.kit-source-dialog header > div { min-width: 0; }
.kit-source-dialog h3 { margin: 0 0 7px; font-size: 18px; }
.kit-source-context { margin: 0; font-size: 13px; line-height: 1.6; overflow-wrap: anywhere; }
.kit-source-note { margin: 14px 0; color: #64748b; font-size: 12px; line-height: 1.65; }
.kit-source-table-scroll { min-height: 0; overflow: auto; border: 1px solid #e2e8f0; }
.kit-source-task { display: flex; flex-direction: column; gap: 3px; padding: 6px 0; white-space: normal; overflow-wrap: anywhere; }
.kit-source-task small { color: #64748b; line-height: 1.5; font-size: 11px; }
.kit-source-number { display: block; overflow: hidden; text-overflow: ellipsis; font-variant-numeric: tabular-nums; }
.kit-source-state { display: flex; flex-direction: column; align-items: flex-start; gap: 10px; padding: 30px 10px; font-size: 13px; }
.kit-source-error { color: #b42318; }
.kit-source-dialog footer { display: flex; flex: 0 0 auto; align-items: center; justify-content: flex-end; flex-wrap: wrap; gap: 10px; padding-top: 16px; font-size: 12px; }
.kit-source-dialog footer > span:first-child { margin-right: auto; }
.kit-source-dialog footer label { display: inline-flex; align-items: center; gap: 6px; }
.kit-source-dialog button, .kit-source-dialog select { min-height: 30px; flex-shrink: 0; padding: 5px 10px; border: 1px solid #cbd5e1; border-radius: 4px; background: #fff; color: #334155; font: inherit; cursor: pointer; }
.kit-source-dialog button:disabled, .kit-source-dialog select:disabled { cursor: default; color: #94a3b8; background: #f8fafc; }
.kit-source-dialog button:focus-visible, .kit-source-dialog select:focus-visible { outline: 2px solid #1767b6; outline-offset: 2px; }
.kit-source-dialog :deep(.table-core-header-wrapper th) { background: #f6f8fb; color: #53657b; font-size: 12px; }
.kit-source-dialog :deep(.table-core-body-wrapper td) { padding: 6px 10px; overflow: hidden; text-overflow: ellipsis; font-size: 12px; border-bottom: 1px solid #edf1f5; }
.kit-source-dialog :deep(.col--align-right), .kit-source-dialog :deep(.col--align-right .column-header-title) { text-align: right; }
.kit-source-dialog :deep(.table-core-header-cell) { cursor: default; }
@media (max-width: 640px) { .kit-source-mask { padding: 12px; } .kit-source-dialog { max-height: calc(100vh - 24px); padding: 14px; } .kit-source-dialog footer { gap: 8px; } }
</style>
