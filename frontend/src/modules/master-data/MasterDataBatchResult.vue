<template>
  <section class="master-batch-result" data-testid="master-batch-result" :aria-busy="busy">
    <div class="master-batch-result__head">
      <div>
        <h3>本次{{ receipt.actionLabel }}结果</h3>
        <p data-testid="master-batch-summary" role="status">{{ summary }}</p>
      </div>
      <div class="master-batch-result__actions">
        <button type="button" data-testid="master-batch-retry"  :title="!canMaintain ? permissionReason(receipt.listKey === 'product-master-list' ? PERMISSIONS.MASTER_PRODUCT_WRITE : PERMISSIONS.MASTER_DATA_MANAGE) : undefined" :disabled="busy || !canMaintain || hasUnknown || !hasFailed" @click="$emit('retry')">仅重试确定失败</button>
        <button type="button" data-testid="master-batch-continue"  :title="!canMaintain ? permissionReason(receipt.listKey === 'product-master-list' ? PERMISSIONS.MASTER_PRODUCT_WRITE : PERMISSIONS.MASTER_DATA_MANAGE) : undefined" :disabled="busy || !canMaintain || hasUnknown || !hasPending" @click="$emit('continue')">继续未执行</button>
        <button type="button" data-testid="master-batch-verify"  :title="!canMaintain ? permissionReason(receipt.listKey === 'product-master-list' ? PERMISSIONS.MASTER_PRODUCT_WRITE : PERMISSIONS.MASTER_DATA_MANAGE) : undefined" :disabled="busy || !canMaintain || !hasUnknown" @click="$emit('verify')">只读核实未确认项</button>
        <button type="button" data-testid="master-batch-dismiss" :disabled="busy || hasUnknown" @click="$emit('dismiss')">结束本次结果</button>
      </div>
    </div>
    <p class="master-batch-result__hint">列表刷新、筛选或进入详情修正后，本次结果仍保留。重试处理本次全部确定失败项，不受筛选和勾选影响。退出登录或刷新浏览器将结束本次记录。</p>
    <p v-if="hasUnknown" class="master-batch-result__warning" data-testid="master-batch-unknown-hint">有请求结果未确认，已暂停后续操作。核实到旧状态不能证明原请求未提交，请勿重复操作。</p>
    <TableCore
      test-id="master-batch-result-table"
      class="master-batch-grid"
      :layout-key="`master-batch-result/${receipt.listKey}`"
      :columns="columns"
      :rows="receipt.items"
      :row-key="item => item.id"
      :row-attrs="item => ({ 'data-testid': `master-batch-item-${item.id}`, 'data-state': item.state, 'data-code': item.code })"
      :cell-attrs="cellAttrs"
      :cell-title="cellText"
      :filter-value="cellText"
    >
      <template #cell="{ row, column }">
        <strong v-if="column.key === 'code'">{{ row.code }}</strong>
        <StatusBadge v-else-if="column.key === 'state'" domain="job" appearance="text" :status="cellText(row, column)" />
        <template v-else>{{ cellText(row, column) }}</template>
      </template>
    </TableCore>
  </section>
</template>

<script setup lang="ts">
import { permissionReason } from "../../shared/standards/permissions/permissionReason.ts"
import { PERMISSIONS } from "../../shared/standards/permissions/permissionCatalog.generated.ts"
import StatusBadge from "../../components/ui/StatusBadge.vue"
import { computed } from "vue";
import TableCore, { type TableCoreColumn } from "../../components/table/TableCore.vue";
import type { MasterBatchItem, MasterBatchReceipt, MasterBatchState } from "./useMasterDataMaintenance";
const props = defineProps<{ receipt: MasterBatchReceipt; busy: boolean; canMaintain: boolean }>();
defineEmits<{ retry: []; continue: []; verify: []; dismiss: [] }>();
const stateLabels: Record<MasterBatchState, string> = { pending: "待执行", running: "执行中", success: "成功", fail: "确定失败", unknown: "结果未确认" };
const columns: TableCoreColumn[] = [
  { key: "code", title: "编码", width: 146 },
  { key: "name", title: "名称", width: 196 },
  { key: "state", title: "结果", width: 128 },
  { key: "attempts", title: "提交次数", width: 112, align: "right" },
  { key: "reason", title: "说明", width: 340, cellClass: "master-batch-reason" }
];

function cellText(item: MasterBatchItem, column: TableCoreColumn) {
  if (column.key === "state") return item.verified ? "核实达成" : stateLabels[item.state];
  return String(item[column.key as keyof MasterBatchItem] ?? "");
}

function cellAttrs(item: MasterBatchItem, column: TableCoreColumn) {
  if (column.key === "state") return { "data-testid": "master-batch-state" };
  if (column.key === "attempts" || column.key === "reason") return { "data-testid": `master-batch-${column.key}` };
  return {};
}

const count = (state: MasterBatchState) => props.receipt.items.filter((item) => item.state === state).length;
const hasFailed = computed(() => count("fail") > 0);
const hasPending = computed(() => count("pending") > 0);
const hasUnknown = computed(() => count("unknown") > 0);
const summary = computed(() => `共 ${props.receipt.items.length} 项 · 成功 ${count("success")} · 确定失败 ${count("fail")} · 未确认 ${count("unknown")} · 执行中 ${count("running")} · 待执行 ${count("pending")}`);
</script>

<style scoped>
.master-batch-grid { max-height: 280px; margin-top: 8px; }
.master-batch-grid :deep(.master-batch-reason) { white-space: normal; overflow-wrap: anywhere; }
</style>
