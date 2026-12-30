<template>
  <AppDialog v-if="open" class="dialog replenishment-dialog" size="full" custom-header title="退货补齐记录"
    data-testid="purchase-return-replenishment-dialog" :busy="submitting" :dirty="!!reason" @close="emit('close')" v-slot="{ close }">
      <h3 id="purchase-return-replenishment-title">{{ preview?.status === 'LEGACY_PENDING' ? '复核历史退货并恢复原单额度' : '查看原单补齐记录' }}</h3>
      <p>请逐行核对退货、来源入库与原采购订单。历史待复核退货尚未释放可继续入库额度。</p>
      <p v-if="busy" role="status" data-testid="purchase-return-replenishment-loading">{{ submitting ? '正在提交复核并刷新单据…' : '正在读取来源与恢复数量…' }}</p>
      <p v-if="notice" class="replenishment-notice" role="status" data-testid="purchase-return-replenishment-notice">{{ notice }}</p>
      <p v-if="error" class="replenishment-error" role="alert" data-testid="purchase-return-replenishment-error">{{ error }}</p>
      <template v-if="preview">
        <p data-testid="purchase-return-replenishment-preview-status"><strong>{{ replenishmentStatusLabel(preview.status) }}</strong><span v-if="preview.message"> · {{ preview.message }}</span></p>
        <TableCore
          test-id="purchase-return-replenishment-table"
          class="replenishment-grid"
          :columns="columns"
          :rows="preview.lines"
          :row-key="line => line.returnLineNo"
          :row-attrs="line => ({ 'data-testid': `purchase-return-replenishment-line-${line.returnLineNo}` })"
          :cell-attrs="cellAttrs"
          :cell-title="cellText"
          :filter-value="cellText"
        >
          <template #cell="{ row: line, column }">
            <AppButton size="xs" variant="link"
              v-if="column.key === 'sourceInNo' && line.sourceInNo"
              type="button"
              :disabled="submitting"
              :data-testid="`purchase-return-replenishment-source-in-${line.returnLineNo}`"
              @click="emit('openDocument', { type: 'purchaseIn', billNo: line.sourceInNo, sourceLineNo: line.sourceInLineNo })"
            >{{ line.sourceInNo }}</AppButton>
            <AppButton size="xs" variant="link"
              v-else-if="column.key === 'sourceOrderNo' && line.sourceOrderNo"
              type="button"
              :disabled="submitting"
              :data-testid="`purchase-return-replenishment-source-order-${line.returnLineNo}`"
              @click="emit('openDocument', { type: 'purchaseOrder', billNo: line.sourceOrderNo, sourceLineNo: line.sourceOrderLineNo })"
            >{{ line.sourceOrderNo }}</AppButton>
            <template v-else>{{ cellText(line, column) }}</template>
          </template>
          <template #body-extra="{ columns: visible }">
            <tr v-if="!preview?.lines.length"><td :colspan="visible.length">没有可复核的来源行。</td></tr>
          </template>
        </TableCore>
        <dl v-if="preview.reviewedAt || preview.reviewedBy || preview.reviewReason" class="replenishment-record" data-testid="purchase-return-replenishment-review-record">
          <dt>复核人</dt><dd>{{ preview.reviewedBy || '—' }}</dd><dt>复核时间</dt><dd>{{ formatDateTime(preview.reviewedAt) || '—' }}</dd>
          <dt>复核说明</dt><dd class="replenishment-record-reason">{{ preview.reviewReason || '—' }}</dd>
        </dl>
      </template>
      <label v-if="preview?.status === 'LEGACY_PENDING' || reason" class="replenishment-reason">
        <span>复核说明</span>
        <textarea :value="reason" rows="3" maxlength="1000" :disabled="submitting" placeholder="记录已核对的来源单据与恢复数量" data-testid="purchase-return-replenishment-reason" @input="emit('update:reason', ($event.target as HTMLTextAreaElement).value)" />
      </label>
      <p class="replenishment-help">确认复核将按整单恢复原订单的可入库额度，包含筛选隐藏的行。系统记录复核人、时间和说明，不重复变更库存和退货金额。继续入库仍按普通采购入库处理。</p>
      <div class="dialog-actions">
        <button type="button" :disabled="submitting" data-testid="purchase-return-replenishment-cancel" @click="close">关闭</button>
        <button v-if="needsPreview || error" type="button" :disabled="busy" data-testid="purchase-return-replenishment-refresh" @click="emit('refresh')">重新预览</button>
        <button v-if="preview?.status === 'LEGACY_PENDING'" type="button" class="primary-action" :disabled="!canConfirm || !reason.replace(/[\s\u001c-\u001f\u200b-\u200d]/gu, '')" data-testid="purchase-return-replenishment-confirm" @click="emit('confirm')">确认复核并恢复额度</button>
      </div>
  </AppDialog>
</template>

<script setup lang="ts">
import { formatDateTime } from "../../../shared/ui-constitution/dateFormat"
import AppDialog from "../../../components/ui/AppDialog.vue"
import { computed } from "vue";
import type { OrderLineForm } from "../../../app/documentModel";
import TableCore, { type TableCoreColumn } from "../../../components/table/TableCore.vue";
import { replenishmentQuantity, replenishmentStatusLabel, type PurchaseReturnReplenishmentLine, type PurchaseReturnReplenishmentPreview } from "../../../services/purchaseReturnReplenishmentApi";
const props = defineProps<{
  open: boolean;
  preview: PurchaseReturnReplenishmentPreview | null;
  documentLines?: OrderLineForm[];
  busy: boolean;
  submitting: boolean;
  canConfirm: boolean;
  needsPreview: boolean;
  error: string;
  notice: string;
  reason: string;
}>();
const emit = defineEmits<{
  close: []; refresh: []; confirm: []; "update:reason": [value: string];
  openDocument: [payload: { type: "purchaseIn" | "purchaseOrder"; billNo: string; sourceLineNo?: number | null }];
}>();

const columns = computed<TableCoreColumn[]>(() => {
  const result: TableCoreColumn[] = [
    { key: "returnLineNo", title: "退货行", width: 76, align: "center", fixed: "left", auxiliary: true },
    { key: "productCode", title: "物料编码", width: 136 },
    { key: "productName", title: "物料名称", width: 172 },
    { key: "spec", title: "规格型号", width: 144 },
    { key: "sourceInNo", title: "来源入库单", width: 180 },
    { key: "sourceInLineNo", title: "入库行", width: 96 },
    { key: "sourceOrderNo", title: "原采购订单", width: 180 },
    { key: "sourceOrderLineNo", title: "订单行", width: 96 },
    { key: "qty", title: "退货数量", width: 112, align: "right" },
    { key: "creditQty", title: "恢复额度", width: 112, align: "right" },
    { key: "remainingBefore", title: "当前可入", width: 112, align: "right" }
  ];
  if (props.preview?.canConfirm) result.push({ key: "remainingAfter", title: "复核后可入", width: 128, align: "right" });
  result.push({ key: "status", title: "状态", width: 172 });
  return result;
});

const documentLinesByNo = computed(() => new Map(props.documentLines?.map(line => [line.lineNo, line])));

function cellText(line: PurchaseReturnReplenishmentLine, column: TableCoreColumn) {
  switch (column.key) {
    case "returnLineNo": return `#${line.returnLineNo}`;
    case "productCode": return line.productCode;
    case "productName": return line.productName;
    case "spec": {
      const source = documentLinesByNo.value.get(line.returnLineNo);
      return source && source.productCode === line.productCode && source.spec ? source.spec : "—";
    }
    case "sourceInNo": return line.sourceInNo || "无来源入库";
    case "sourceOrderNo": return line.sourceOrderNo || "无原订单来源";
    case "sourceInLineNo":
    case "sourceOrderLineNo": return line[column.key] == null ? "—" : `#${line[column.key]}`;
    case "qty":
    case "creditQty":
    case "remainingBefore":
    case "remainingAfter": return replenishmentQuantity(line[column.key]);
    case "status": return replenishmentStatusLabel(line.status);
    default: return "";
  }
}

const quantityTestIds: Record<string, string> = { creditQty: "credit", remainingBefore: "before", remainingAfter: "after" };
function cellAttrs(line: PurchaseReturnReplenishmentLine, column: TableCoreColumn) {
  const key = quantityTestIds[column.key];
  return key ? { "data-testid": `purchase-return-replenishment-${key}-${line.returnLineNo}` } : {};
}
</script>

<style scoped>
.replenishment-dialog { max-height: calc(100vh - 64px); overflow: auto; box-sizing: border-box; }
.replenishment-dialog > p { line-height: 1.55; }
.replenishment-grid { max-height: 42vh; }
.replenishment-grid .app-button--link { text-align: left; overflow-wrap: anywhere; }
.replenishment-error { color: #b42318; background: #fff1f0; border: 1px solid #f5c2bd; border-radius: 4px; padding: 9px 12px; white-space: pre-wrap; }
.replenishment-notice { color: #176241; }
.replenishment-help { color: #586676; font-size: 13px; }
.replenishment-reason { display: grid; gap: 6px; margin-top: 16px; font-size: 13px; }
.replenishment-reason textarea { width: 100%; box-sizing: border-box; resize: vertical; min-height: 76px; padding: 9px 10px; border: 1px solid #bdc8d4; border-radius: 4px; font: inherit; }
.replenishment-record { display: grid; grid-template-columns: 76px 1fr 76px 1fr; gap: 8px; font-size: 13px; }
.replenishment-record dt { color: #657180; }
.replenishment-record dd { margin: 0; overflow-wrap: anywhere; }
.replenishment-record-reason { grid-column: span 3; white-space: pre-wrap; }
.dialog-actions { flex-wrap: wrap; gap: 8px; }
</style>
