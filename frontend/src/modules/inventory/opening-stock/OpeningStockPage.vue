<template>
  <section class="role-permission-page settings-page opening-stock-page" data-testid="opening-stock-page">
    <header class="document-head opening-commands" aria-label="库存期初数">
        <details class="opening-stock-activation" role="status" data-testid="opening-stock-activation" :data-state="activation?.state || 'UNKNOWN'">
          <summary><strong>{{ activationStatus }}</strong> · {{ activation?.state === 'LOCKED' ? lockReason : activation?.state === 'OPEN' ? '正式启用后永久锁定' : '请刷新确认' }}</summary>
          <div class="activation-info">
          <p v-if="activation?.state === 'OPEN'">正式启用或首次正式库存操作成功后，期初将永久锁定。</p>
          <template v-else-if="activation?.state === 'LOCKED'">
            <p data-testid="opening-stock-lock-reason">{{ lockReason }}</p>
            <p>所有期初保存均已停用，包括仅修改备注。后续请通过正常库存单据调整库存。</p>
            <p v-if="activation.lockedAt">锁定时间：{{ activation.lockedAt }}</p>
          </template>
          <p v-else>确认当前账套的期初状态后才能编辑和保存，请等待加载或点击“刷新”重试。</p>
          </div>
        </details>
      <ActionBar document-mode desk :actions="openingStockActions" @action="handleAction" />
    </header>
    <div class="opening-stock-table">
      <TableCore whole-blank-rows fill-column="remark"
        ref="table"
        kind="entry"
        test-id="opening-stock-table-core"
        frame-class="entry-table opening-stock-entry-table"
        table-class="entry-native-table"
        :columns="openingStockColumns"
        :rows="rows"
        :row-key="openingStockRowKey"
        :cell-title="openingStockCellTitle"
      >
        <template v-if="canEdit && table?.activeCount" #tools>
          <span>保存时包含筛选隐藏的行</span>
        </template>
        <template #cell="{ row, column, rowIndex }">
          <span v-if="column.key === 'rowNo' && row.id" class="saved-index" :tabindex="canEdit ? 0 : undefined">
            <span>{{ rowIndex+1 }}</span>
            <button v-if="canEdit" type="button" class="reset-stock"
            :aria-label="'归零 ' + row.productCode + ' ' + row.warehouseCode" @click="updateAmount(row, 'qty', '0')">归零</button>
          </span>
          <EntryRowActions v-else-if="column.key === 'rowNo'" :index="rowIndex" :can-add="canEdit" :can-remove="canEdit"
            @add="addRow(row)" @remove="removeRow(row)" />
          <input
            v-else-if="column.key === 'productCode'"
            v-model.trim="row.productCode"
            @input="resolveProduct(row)"
            :disabled="!canEdit || !!row.id" class="stock-key"
            :data-testid="`opening-product-code-${rowIndex + 1}`"
          />
          <input
            v-else-if="column.key === 'warehouseCode'"
            v-model.trim="row.warehouseCode"
            @input="row.warehouseName=''"
            @blur="resolveWarehouse(row)"
            :disabled="!canEdit || !!row.id" class="stock-key"
            :data-testid="`opening-warehouse-code-${rowIndex + 1}`"
          />
          <input
            v-else-if="!canEdit && (column.key === 'qty' || column.key === 'unitCost')"
            :value="openingStockCellValue(row, column.key)" disabled
            :data-testid="column.key === 'qty' ? 'opening-qty-' + (rowIndex + 1) : 'opening-unit-cost-' + (rowIndex + 1)"
          />
          <input
            v-else-if="column.key === 'qty'"
            :value="row.qty"
            :disabled="!canEdit"
            type="text" inputmode="decimal"
            :data-testid="`opening-qty-${rowIndex + 1}`"
            @input="updateAmount(row, 'qty', ($event.target as HTMLInputElement).value)"
          />
          <input
            v-else-if="column.key === 'unitCost'"
            :value="row.unitCost"
            :disabled="!canEdit"
            type="text" inputmode="decimal"
            :data-testid="`opening-unit-cost-${rowIndex + 1}`"
            @input="updateAmount(row, 'unitCost', ($event.target as HTMLInputElement).value)"
          />
          <input
            v-else-if="column.key === 'remark'"
            v-model.trim="row.remark"
            :disabled="!canEdit"
            :data-testid="`opening-remark-${rowIndex + 1}`"
          />
          <span v-else class="entry-cell-value" :class="{ 'entry-cell-value--number': openingStockNumberColumns.has(column.key) }">
            {{ openingStockCellValue(row, column.key) }}
          </span>
        </template>
        <template #footer="{columns, cellStyle}">
          <tr v-for="group in totals" :key="group.unit">
            <td v-for="column in columns" :key="column.key" :style="cellStyle(column)" :class="[column.cellClass, 'col--align-' + column.align]">
              <template v-if="column.key === 'rowNo'">合计</template>
              <template v-else-if="column.key === 'unit'">{{ group.unit }}</template>
              <template v-else-if="column.key === 'qty'">{{ group.qty }}</template>
              <template v-else-if="column.key === 'amount'">{{ group.amount }}</template>
            </td>
          </tr>
        </template>
        <template #overlay>
          <div v-if="!rows.length" class="list-state-panel" data-testid="opening-stock-empty">
            {{ loading ? "正在加载期初库存…" : "暂无期初库存。" }}
          </div>
        </template>
      </TableCore>
    </div>
    <FeedbackToast :message="message" data-testid="opening-stock-message" />
  </section>
</template>

<script setup lang="ts">
import FeedbackToast from "../../../components/FeedbackToast.vue";
import EntryRowActions from "../../../components/EntryRowActions.vue";
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import ActionBar from "../../../components/ActionBar.vue";
import { defineAction, type ActionBarItem } from "../../../components/actions/actionRegistry";
import TableCore, { type TableCoreColumn } from "../../../components/table/TableCore.vue";
import { fetchProductCandidates, fetchMasterCandidates } from "../../../services/masterCandidateApi";
import { useSessionStore } from "../../../stores/session";
import { fetchOpeningStockRows, saveOpeningStockRows, isOpeningStockLine, openingDecimal, type OpeningStockRow } from "../../../services/openingStockApi";
import { inventoryActivationReasonLabels, type SystemInventoryActivation } from "../../../services/systemApi";

import { displayField, formatQty, formatAmount } from "../../shell/formatters";
import { multiplyMoney, sumExact } from "../../../app/tradeMath";

const table = ref<InstanceType<typeof TableCore> | null>(null);
const rows = ref<OpeningStockRow[]>([]);
// Include filtered-out rows, but never assign a guessed unit to a draft.
function openingTotals(input: OpeningStockRow[]) {
  const groups = new Map<string, OpeningStockRow[]>();
  for (const row of input) {
    const unit = row.unit?.trim();
    if (!isOpeningStockLine(row) || !unit) continue;
    if (!groups.has(unit)) groups.set(unit, []);
    groups.get(unit)!.push(row);
  }
  return Array.from(groups, ([unit, lines]) => ({
    unit, qty: formatQty(sumExact(lines.map(line => line.qty), 4)),
    amount: lines.some(line => line.amount == null || line.amount === "") ? "—"
      : formatAmount(sumExact(lines.map(line => line.amount), 2))
  }));
}
const totals = computed(() => openingTotals(rows.value));
const session = useSessionStore();
const message = ref("");
const activation = ref<SystemInventoryActivation | null>(null);
const loading = ref(false);
const saving = ref(false);
let requestVersion = 0;
const rowsAccountSetId = ref("");
const canEdit = computed(() => activation.value?.state === "OPEN" && Boolean(rowsAccountSetId.value) && activation.value.accountSetId === rowsAccountSetId.value && !loading.value && !saving.value);
const activationStatus = computed(() => loading.value ? "正在加载期初状态…" : activation.value?.state === "LOCKED" ? "已正式启用 · 期初已锁定" : activation.value?.state === "OPEN" ? "期初开放" : "期初状态未确认");
const lockReason = computed(() => activation.value?.lockReason ? inventoryActivationReasonLabels[activation.value.lockReason] : "当前账套已正式启用，期初已锁定。");
const unsavedRowKeys = new WeakMap<object, string>();
let unsavedRowSequence = 0;
const openingStockNumberColumns = new Set(["qty", "unitCost", "amount"]);
const openingStockColumns: TableCoreColumn[] = [
  { key: "rowNo", title: "序号", width: 62, fixed: "left", auxiliary: true, align: "center" },
  { key: "productCode", title: "物料编码", width: 115, minWidth: 96 },
  { key: "productName", title: "物料名称", width: 152, minWidth: 96 },
  { key: "spec", title: "规格型号", width: 96, minWidth: 96 },
  { key: "unit", title: "单位", width: 66, minWidth: 64 },
  { key: "warehouseCode", title: "仓库编码", width: 102, minWidth: 96 },
  { key: "warehouseName", title: "仓库名称", width: 104, minWidth: 96 },
  { key: "qty", title: "期初数量", width: 112, minWidth: 90, align: "right", headerClass: "entry-number-cell", cellClass: "entry-number-cell" },
  { key: "unitCost", title: "单位成本", width: 112, minWidth: 90, align: "right", headerClass: "entry-number-cell", cellClass: "entry-number-cell" },
  { key: "amount", title: "期初金额", width: 112, minWidth: 90, align: "right", headerClass: "entry-number-cell", cellClass: "entry-number-cell" },
  { key: "remark", title: "备注", width: 145, minWidth: 120 },
];
const openingStockActions = computed<ActionBarItem[]>(() => [
  defineAction("create", { label: "新增一行", enabled: canEdit.value, testId: "opening-stock-add-row" }),
  defineAction("refresh", { enabled: !loading.value && !saving.value, testId: "opening-stock-refresh" }),
  defineAction("save", { label: saving.value ? "保存中…" : "保存", enabled: canEdit.value, testId: "opening-stock-save" })
]);

onMounted(() => {
  void loadRows();
});

const warehouseRequests = new Map<OpeningStockRow, AbortController>();
async function resolveWarehouse(row: OpeningStockRow) {
  warehouseRequests.get(row)?.abort();
  const code = row.warehouseCode;
  if (!canEdit.value || row.id || !code || rowsAccountSetId.value !== session.accountSetId.value) return;
  const controller = new AbortController();
  warehouseRequests.set(row,controller);
  try {
    const result = await fetchMasterCandidates("warehouse-master-selector", {
      keyword:"", page:1, pageSize:2, columnFilters:{code:{operator:"等于",value:code}}
    },controller.signal);
    if (controller.signal.aborted || row.warehouseCode !== code || !rows.value.includes(row)) return;
    const match = result.ok && result.data?.total === 1 ? result.data.rows[0] : undefined;
    row.warehouseName = match?.code === code ? String(match.name ?? "") : "";
  } finally {
    if (warehouseRequests.get(row) === controller) warehouseRequests.delete(row);
  }
}
const productRequests = new Map<OpeningStockRow, AbortController>();
function cancelProductRequests() {
  for (const controller of productRequests.values()) controller.abort();
  productRequests.clear();
  for (const controller of warehouseRequests.values()) controller.abort();
  warehouseRequests.clear();
}
watch([rows, session.accountSetId, session.masterDataSessionKey], cancelProductRequests, { flush: "sync" });

onBeforeUnmount(() => {
  requestVersion += 1;
  cancelProductRequests();
});

async function resolveProduct(row: OpeningStockRow) {
  productRequests.get(row)?.abort();
  productRequests.delete(row);
  row.unit = row.productName = row.spec = "";
  const code = row.productCode;
  const account = rowsAccountSetId.value;
  if (!code || !canEdit.value || account !== session.accountSetId.value) return;

  const controller = new AbortController();
  productRequests.set(row, controller);
  try {
    const result = await fetchProductCandidates({
      keyword: "", page: 1, pageSize: 20, columnFilters: { code: { operator: "等于", value: code } }
    }, "inventory", controller.signal);
    if (controller.signal.aborted || row.productCode !== code || !rows.value.includes(row)
        || rowsAccountSetId.value !== account || session.accountSetId.value !== account) return;
    const match = result.ok && result.data?.total === 1 ? result.data.rows[0] : undefined;
    if (match?.code !== code) return;
    row.productName = String(match.name ?? "");
    row.spec = String(match.spec ?? "");
    row.unit = String(match.unit ?? "").trim();
  } finally {
    if (productRequests.get(row) === controller) productRequests.delete(row);
  }
}

async function loadRows() {
  if (loading.value || saving.value) return;
  const version = ++requestVersion;
  loading.value = true;
  activation.value = null;
  try {
    const result = await fetchOpeningStockRows(session.accountSetId.value);
    if (version !== requestVersion) return;
    const accountSetId = result.activation?.accountSetId?.trim();
    if (accountSetId && rowsAccountSetId.value && accountSetId !== rowsAccountSetId.value) {
      message.value = "当前账套已切换，请刷新整个页面后重新打开库存期初。";
      return;
    }
    if (result.ok && accountSetId) {
      rows.value = result.rows;
      rowsAccountSetId.value = accountSetId;
      activation.value = result.activation;
    }
    message.value = result.message || (activation.value ? "" : "无法确认期初状态，请刷新后重试。");
  } finally {
    if (version === requestVersion) loading.value = false;
  }
}

function handleAction(actionKey: string) {
  if (actionKey === "create") {
    addRow();
    return;
  }
  if (actionKey === "refresh") {
    void loadRows();
    return;
  }
  if (actionKey === "save") {
    void saveRows();
  }
}

function openingStockRowKey(row: OpeningStockRow, index: number) {
  if (row.id) {
    return row.id;
  }
  const existingKey = unsavedRowKeys.get(row);
  if (existingKey) {
    return existingKey;
  }
  const key = `new-opening-stock-${++unsavedRowSequence}-${index}`;
  unsavedRowKeys.set(row, key);
  return key;
}

function openingStockCellTitle(row: OpeningStockRow, column: TableCoreColumn) {
  return openingStockCellValue(row, column.key);
}

function openingStockCellValue(row: OpeningStockRow, key: string) {
  if (key === "unit" && row.productCode && !row.unit?.trim()) return "待确认，暂不合计";
  const value = row[key as keyof OpeningStockRow];
  return displayField(key, value);
}

function addRow(after?: OpeningStockRow) {
  if (!canEdit.value) return;
  const row: OpeningStockRow = {
    productCode: "",
    warehouseCode: "",
    qty: 0,
    unitCost: "",
    amount: "",
    remark: ""
  };
  const anchor = after ? rows.value.indexOf(after) : -1;
  if (after && anchor < 0) return;
  if (table.value && !table.value.rowVisible(row, anchor + 1)) table.value.clearFilters();
  rows.value.splice(anchor + 1, 0, row);
}

function removeRow(row: OpeningStockRow) {
  if (!canEdit.value) return;
  if (row.id) return;
  const index = rows.value.indexOf(row);
  if (index >= 0) rows.value.splice(index, 1);
}

function updateAmount(row: OpeningStockRow, field: "qty" | "unitCost", value: string) {
  row[field] = value;
  if (field === "qty" && /^0+(?:[.]0*)?$/.test(String(row.qty))) {
    row.unitCost = "";
    row.amount = "";
    return;
  }
  row.amount = /^0+(?:[.]0*)?$/.test(String(row.qty)) ? ""
    : multiplyMoney(openingDecimal(row.qty || 0), openingDecimal(row.unitCost));
}

async function saveRows() {
  if (!canEdit.value) return;
  for (const [index, row] of rows.value.entries()) {
    const error = !isOpeningStockLine(row) ? "请选择物料和仓库"
      : !/^\d{1,14}(?:\.\d{1,4})?$/.test(String(row.qty)) ? "数量限 14 位整数、4 位小数"
      : row.unitCost != null && row.unitCost !== "" && !/^\d{1,12}(?:\.\d{1,6})?$/.test(String(row.unitCost))
        ? "单位成本限 12 位整数、6 位小数" : "";
    if (error) {
      message.value = `第 ${index + 1} 行（${row.productCode || "未选物料"}）${error}。`;
      return;
    }
  }
  const expectedAccountSetId = rowsAccountSetId.value;
  const version = ++requestVersion;
  saving.value = true;
  message.value = "";
  try {
    const result = await saveOpeningStockRows(rows.value, expectedAccountSetId);
    if (version !== requestVersion) return;
    if (result.accountConflict || (result.activation && result.activation.accountSetId !== expectedAccountSetId)) {
      activation.value = null;
      message.value = "当前账套已切换，请刷新整个页面后重新打开库存期初。";
      return;
    }
    if (result.ok) rows.value = result.rows;
    activation.value = result.activation;
    message.value = result.message;
    if (!result.activation) {
      const current = await fetchOpeningStockRows(session.accountSetId.value);
      if (version !== requestVersion) return;
      if (current.accountConflict || (current.activation && current.activation.accountSetId !== expectedAccountSetId)) {
        activation.value = null;
        message.value = "当前账套已切换，已停用当前页保存。请刷新整个页面后重新打开库存期初。";
        return;
      }
      activation.value = current.activation?.accountSetId ? current.activation : null;
      if (!current.activation) message.value += " 无法确认最新期初状态，请刷新后重试。";
    }
  } finally {
    if (version === requestVersion) saving.value = false;
  }
}
</script>

<style scoped>
.opening-stock-page {
  grid-template-columns: minmax(0, 1fr);
  grid-template-rows: auto minmax(0, 1fr) auto;
}
.opening-stock-page .opening-commands { display:flex; flex-wrap:nowrap; align-items:center; gap:8px; }
.opening-commands :deep(.action-bar) { flex:none; flex-wrap:nowrap; margin-left:auto; }
.activation-info { position:absolute; top:100%; left:0; width:min(500px,90vw); z-index:10; background:inherit; box-shadow:var(--erp-shadow-popover); white-space:normal; }
.opening-stock-activation { position:relative; min-width:0; max-width:65%; color: #234569; background: var(--uc-source); }
.opening-stock-activation[data-state="LOCKED"] { background: var(--uc-total); color: #704200; }
.opening-stock-activation summary { line-height: 28px; height: 28px; padding-inline: 10px; cursor: pointer; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.opening-stock-activation p { margin: 0; padding: 3px 12px; }
.opening-stock-page, .opening-stock-table, .opening-stock-table :deep(.table-core-frame) {
  max-width: none; width: 100%; padding: 0; border: 0; border-radius: 0; box-shadow: none;
}
.opening-stock-table :deep(.table-core-footer-wrapper) { max-height: 25vh; overflow-y: auto; }
.opening-stock-table :deep(.table-core-footer-wrapper td.col--align-right) { text-align:right; padding-inline:7px; }
.opening-stock-table { display: flex; flex-direction: column; min-height: 0; min-width: 0; }
.opening-stock-table input {
  box-sizing: border-box; width: 100%; min-width: 0; height: 28px; padding-inline: 6px;
  border: 0; border-radius: 0; box-shadow: none; background: transparent; color: inherit; font: inherit;
}
.opening-stock-table input:focus { background: var(--uc-source); outline: none; }
.opening-stock-table input[inputmode="decimal"] { text-align:right; padding-inline:6px; appearance:textfield; }
.opening-stock-table input[inputmode="decimal"]::-webkit-inner-spin-button { appearance:none; }
</style>

<style scoped>
.opening-stock-activation summary { list-style:none; }
.opening-stock-activation summary::-webkit-details-marker { display:none; }
.opening-stock-activation summary::before { content:""; display:inline-block; background:currentColor; width:7px; height:7px; border-radius:50%; margin:0 7px 2px 0; }
.opening-stock-table :deep(.table-viewport.with-settings) { grid-template-columns:minmax(0,1fr); }
.opening-stock-table :deep(.table-core-inner),.opening-stock-table :deep(.gear-anchor) { grid-area:1/1; }
.opening-stock-table :deep(.gear-anchor) { justify-self:end; align-self:start; z-index:4; height:var(--erp-table-row-header); }
.opening-stock-table :deep(.gear-anchor > button[aria-haspopup="dialog"]) {
  box-sizing:border-box; flex:0 0 100%; height:100%; display:flex; align-items:center; justify-content:center;
  background:#f4f7fa; border-bottom:1px solid #d2dee6; padding:0;
}
.opening-stock-table :deep(.gear-footer) { display:none; }
.opening-stock-table .entry-cell-value { display:block; max-width:100%; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.opening-stock-table :deep(th:last-child) { padding-right:34px; }
.opening-stock-table :deep(td:has(.stock-key:disabled)) { background:#edf2f6; }
.saved-index { display:grid; place-items:center; }
.saved-index>* { grid-area:1/1; }
.saved-index .reset-stock { opacity:0; pointer-events:none; }
.opening-stock-table :deep(tr:is(:hover,:focus-within)) .reset-stock { opacity:1; pointer-events:auto; }
.opening-stock-table :deep(tr:is(:hover,:focus-within)) .saved-index>span:has(+button) { visibility:hidden; }
.reset-stock { color:#923420; background:#fff; border:1px solid #c3998b; border-radius:4px; padding:2px 6px; cursor:pointer; }
.stock-key:disabled { color:#334b62; -webkit-text-fill-color:#334b62; background:transparent; opacity:1; }
</style>
