<template>
  <section class="master-batch-result" data-testid="master-batch-result" :aria-busy="busy">
    <div class="master-batch-result__head">
      <div>
        <h3>本次{{ receipt.actionLabel }}结果</h3>
        <p data-testid="master-batch-summary" role="status">{{ summary }}</p>
      </div>
      <div class="master-batch-result__actions">
        <button type="button" data-testid="master-batch-retry" :disabled="busy || !canMaintain || hasUnknown || !hasFailed" @click="$emit('retry')">仅重试确定失败</button>
        <button type="button" data-testid="master-batch-continue" :disabled="busy || !canMaintain || hasUnknown || !hasPending" @click="$emit('continue')">继续未执行</button>
        <button type="button" data-testid="master-batch-verify" :disabled="busy || !canMaintain || !hasUnknown" @click="$emit('verify')">只读核实未确认项</button>
        <button type="button" data-testid="master-batch-dismiss" :disabled="busy || hasUnknown" @click="$emit('dismiss')">结束本次结果</button>
      </div>
    </div>
    <p class="master-batch-result__hint">列表刷新、筛选或进入详情修正后，本次结果仍保留。重试只处理下方确定失败项，与当前勾选无关；退出登录或刷新浏览器将结束本次记录。</p>
    <p v-if="hasUnknown" class="master-batch-result__warning" data-testid="master-batch-unknown-hint">有请求结果未确认，已暂停后续操作。核实到旧状态不能证明原请求未提交，请勿重复操作。</p>
    <div class="master-batch-result__table">
      <table>
        <thead><tr><th>编码 / 名称</th><th>结果</th><th>提交次数</th><th>说明</th></tr></thead>
        <tbody>
          <tr v-for="item in receipt.items" :key="item.id" :data-testid="`master-batch-item-${item.id}`" :data-state="item.state" :data-code="item.code">
            <td :title="`${item.code} · ${item.name}`"><strong>{{ item.code }}</strong><span>{{ item.name }}</span></td>
            <td data-testid="master-batch-state" :class="`master-batch-state--${item.state}`">{{ item.verified ? '核实达成' : stateLabels[item.state] }}</td>
            <td data-testid="master-batch-attempts">{{ item.attempts }}</td>
            <td data-testid="master-batch-reason">{{ item.reason }}</td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed } from "vue";
import type { MasterBatchReceipt, MasterBatchState } from "./useMasterDataMaintenance";
const props = defineProps<{ receipt: MasterBatchReceipt; busy: boolean; canMaintain: boolean }>();
defineEmits<{ retry: []; continue: []; verify: []; dismiss: [] }>();
const stateLabels: Record<MasterBatchState, string> = { pending: "待执行", running: "执行中", success: "成功", fail: "确定失败", unknown: "结果未确认" };
const count = (state: MasterBatchState) => props.receipt.items.filter((item) => item.state === state).length;
const hasFailed = computed(() => count("fail") > 0);
const hasPending = computed(() => count("pending") > 0);
const hasUnknown = computed(() => count("unknown") > 0);
const summary = computed(() => `共 ${props.receipt.items.length} 项 · 成功 ${count("success")} · 确定失败 ${count("fail")} · 未确认 ${count("unknown")} · 执行中 ${count("running")} · 待执行 ${count("pending")}`);
</script>
