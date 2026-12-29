<script setup lang="ts">
import type { OrderForm, OrderLineForm } from "../../../app/documentModel";
import { scaled, sumExact } from "../../../app/tradeMath";

defineProps<{ form: OrderForm }>();
defineSlots<{ default(props: { line: OrderLineForm; index: number }): unknown; header?(): unknown }>();
const reserved = (line: OrderLineForm) => scaled(line.remainingQty, 4) === scaled(line.availableNoticeQty, 4)
  ? "0" : sumExact([line.remainingQty, "-" + (line.availableNoticeQty ?? 0)], 4);
</script>

<template>
  <section v-if="form.lines.length" class="fulfillment" aria-label="销售执行明细">
    <div v-if="$slots.header" class="summary"><slot name="header" /></div>
    <div class="facts">
      <div v-for="(line, index) in form.lines" :key="index" class="fact">
        <strong>#{{ line.lineNo ?? index + 1 }}　{{ line.productCode }}</strong>
        <template v-if="form.tradeType === 'salesOrder' && form.status === 'AUDITED'">
          <span>订单数 {{ line.qty }}</span><span>已出库 {{ line.executedQty }}</span>
          <span>预占 {{ reserved(line) }}</span><b>待排欠发 {{ line.availableNoticeQty }}</b>
          <span>关闭余量 {{ line.closedShortQty }}</span>
        </template>
        <template v-if="form.tradeType === 'deliveryNotice' || form.tradeType === 'salesOut'">
          <span>{{ line.sourceDeliveryNoticeNo || line.sourceOrderNo }}</span>
          <span>待拣打包中 {{ line.pickingQty ?? '—' }}</span><b>已打包待发 {{ line.packedQty ?? '—' }}</b>
          <template v-if="form.tradeType === 'deliveryNotice'">
            <span>释放 {{ line.releasedQty }}</span><span>{{ line.cartonCount }} 箱</span>
            <span>唛头 {{ line.shippingMark || '—' }}</span>
          </template>
        </template>
        <slot :line="line" :index="index" />
      </div>
    </div>
  </section>
</template>

<style scoped>
.fulfillment { background: #f4f9ff; border: 1px solid #d5e5f5; border-radius: 6px; color: #314c67; margin: 6px 12px; font-size: 13px; }
.summary, .fact { display: flex; align-items: center; gap: 16px; min-height: 34px; padding: 4px 12px; white-space: nowrap; }
.summary { background: #e7f1fe; }
.facts { max-height: 112px; overflow: auto; }
.fact { min-width: max-content; }
.fact + .fact { border-top: 1px solid #d5e5f5; }
.fact b, .summary :deep(b) { color: #095eaf; }
.fulfillment :deep(button) { color: #095eaf; padding: 4px 10px; background: white; border: 1px solid #bbd4f1; border-radius: 4px; cursor: pointer; }
.fulfillment :deep(button:disabled) { color: #576778; opacity: 1; cursor:not-allowed; }
.fulfillment :deep(label) { display: flex; align-items: center; gap: 6px; }
</style>
