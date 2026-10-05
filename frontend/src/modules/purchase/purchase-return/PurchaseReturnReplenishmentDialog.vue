<template>
  <div v-if="open" class="modal-mask" data-testid="purchase-return-replenishment-dialog">
    <section class="dialog replenishment-dialog" role="dialog" aria-modal="true" aria-labelledby="purchase-return-replenishment-title">
      <h3 id="purchase-return-replenishment-title">{{ preview?.status === 'LEGACY_PENDING' ? '复核历史退货并恢复原单额度' : '查看原单补齐记录' }}</h3>
      <p>请逐行核对退货、来源入库与原采购订单。历史待复核退货尚未释放可继续入库额度。</p>
      <p v-if="busy" role="status" data-testid="purchase-return-replenishment-loading">{{ submitting ? '正在提交复核并刷新单据…' : '正在读取来源与恢复数量…' }}</p>
      <p v-if="notice" class="replenishment-notice" role="status" data-testid="purchase-return-replenishment-notice">{{ notice }}</p>
      <p v-if="error" class="replenishment-error" role="alert" data-testid="purchase-return-replenishment-error">{{ error }}</p>
      <template v-if="preview">
        <p data-testid="purchase-return-replenishment-preview-status"><strong>{{ replenishmentStatusLabel(preview.status) }}</strong><span v-if="preview.message"> · {{ preview.message }}</span></p>
        <div class="replenishment-table-wrap">
          <table class="replenishment-table">
            <thead><tr><th>退货行 / 物料</th><th>来源入库 / 行</th><th>原采购订单 / 行</th><th>退货数量</th><th>恢复额度</th><th>当前可入</th><th v-if="preview.canConfirm">复核后可入</th><th>状态</th></tr></thead>
            <tbody>
              <tr v-for="line in preview.lines" :key="line.returnLineNo" :data-testid="`purchase-return-replenishment-line-${line.returnLineNo}`">
                <td>#{{ line.returnLineNo }} · {{ line.productCode }}<small>{{ line.productName }}</small></td>
                <td><button v-if="line.sourceInNo" type="button" class="source-line-link" :disabled="submitting" :data-testid="`purchase-return-replenishment-source-in-${line.returnLineNo}`" @click="emit('openDocument', { type: 'purchaseIn', billNo: line.sourceInNo, sourceLineNo: line.sourceInLineNo })">{{ line.sourceInNo }} / #{{ line.sourceInLineNo ?? '—' }}</button><span v-else>无来源入库</span></td>
                <td><button v-if="line.sourceOrderNo" type="button" class="source-line-link" :disabled="submitting" :data-testid="`purchase-return-replenishment-source-order-${line.returnLineNo}`" @click="emit('openDocument', { type: 'purchaseOrder', billNo: line.sourceOrderNo, sourceLineNo: line.sourceOrderLineNo })">{{ line.sourceOrderNo }} / #{{ line.sourceOrderLineNo ?? '—' }}</button><span v-else>无原订单来源</span></td>
                <td class="replenishment-quantity">{{ replenishmentQuantity(line.qty) }}</td>
                <td class="replenishment-quantity" :data-testid="`purchase-return-replenishment-credit-${line.returnLineNo}`">{{ replenishmentQuantity(line.creditQty) }}</td>
                <td class="replenishment-quantity" :data-testid="`purchase-return-replenishment-before-${line.returnLineNo}`">{{ replenishmentQuantity(line.remainingBefore) }}</td>
                <td v-if="preview.canConfirm" class="replenishment-quantity" :data-testid="`purchase-return-replenishment-after-${line.returnLineNo}`">{{ replenishmentQuantity(line.remainingAfter) }}</td>
                <td>{{ replenishmentStatusLabel(line.status) }}</td>
              </tr>
              <tr v-if="!preview.lines.length"><td :colspan="preview.canConfirm ? 8 : 7">没有可复核的来源行。</td></tr>
            </tbody>
          </table>
        </div>
        <dl v-if="preview.reviewedAt || preview.reviewedBy || preview.reviewReason" class="replenishment-record" data-testid="purchase-return-replenishment-review-record">
          <dt>复核人</dt><dd>{{ preview.reviewedBy || '—' }}</dd><dt>复核时间</dt><dd>{{ preview.reviewedAt || '—' }}</dd>
          <dt>复核说明</dt><dd class="replenishment-record-reason">{{ preview.reviewReason || '—' }}</dd>
        </dl>
      </template>
      <label v-if="preview?.status === 'LEGACY_PENDING' || reason" class="replenishment-reason">
        <span>复核说明</span>
        <textarea :value="reason" rows="3" maxlength="500" :disabled="submitting" placeholder="记录已核对的来源单据与恢复数量" data-testid="purchase-return-replenishment-reason" @input="emit('update:reason', ($event.target as HTMLTextAreaElement).value)" />
      </label>
      <p class="replenishment-help">确认后仅恢复所列原订单的可入库额度，并记录复核人、时间和说明；本次复核不重复变更库存和退货金额。继续入库仍按普通采购入库处理。</p>
      <div class="dialog-actions">
        <button type="button" :disabled="submitting" data-testid="purchase-return-replenishment-cancel" @click="emit('close')">关闭</button>
        <button v-if="needsPreview || error" type="button" :disabled="busy" data-testid="purchase-return-replenishment-refresh" @click="emit('refresh')">重新预览</button>
        <button v-if="preview?.status === 'LEGACY_PENDING'" type="button" class="primary-action" :disabled="!canConfirm || !reason.trim()" data-testid="purchase-return-replenishment-confirm" @click="emit('confirm')">确认复核并恢复额度</button>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { replenishmentQuantity, replenishmentStatusLabel, type PurchaseReturnReplenishmentPreview } from "../../../services/purchaseReturnReplenishmentApi";
defineProps<{
  open: boolean;
  preview: PurchaseReturnReplenishmentPreview | null;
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
</script>

<style scoped>
.replenishment-dialog { width: min(1120px, calc(100vw - 48px)); max-height: calc(100vh - 64px); overflow: auto; box-sizing: border-box; }
.replenishment-dialog > p { line-height: 1.55; }
.replenishment-table-wrap { max-height: 42vh; overflow: auto; border: 1px solid #d9e0e7; }
.replenishment-table { width: 100%; min-width: 940px; border-collapse: collapse; font-size: 13px; }
.replenishment-table th, .replenishment-table td { padding: 9px 10px; border-bottom: 1px solid #e4e8ed; text-align: left; vertical-align: top; }
.replenishment-table th { position: sticky; top: 0; background: #f4f6f8; white-space: nowrap; }
.replenishment-table td:first-child { white-space: normal; overflow-wrap: anywhere; }
.replenishment-table .replenishment-quantity { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
.replenishment-table small { display: block; margin-top: 4px; color: #657180; }
.replenishment-table .source-line-link { text-align: left; overflow-wrap: anywhere; }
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
