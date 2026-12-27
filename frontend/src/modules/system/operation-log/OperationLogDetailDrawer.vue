<template>
  <SettingsDialog v-if="open" class="audit-drawer" label="操作日志详情" @close="$emit('close')" data-testid="operation-log-detail-drawer">
    <aside class="operation-log-detail-drawer">
      <header>
        <div>
          <span class="eyebrow">操作日志详情</span>
          <h3 v-if="detail">{{ auditLabel("module",detail?.module) }} / {{ auditLabel("action",detail?.action) }}</h3>
        </div>
        <button class="erp-settings-button" type="button" data-testid="operation-log-detail-close" @click="$emit('close')">关闭</button>
      </header>

      <p v-if="loading" class="detail-message">正在加载日志详情…</p>
      <p v-else-if="message" class="detail-message error">{{ message }}</p>
      <template v-else-if="detail">
        <dl class="detail-grid">
          <div><dt>操作时间</dt><dd>{{ displayTime(detail.operatedAt) }}</dd></div>
          <div data-testid="operation-log-detail-actor"><dt>操作主体</dt><dd>{{ detail.operator }} · {{ auditLabel("actorType",detail.actorType) }}</dd></div>
          <div data-testid="operation-log-detail-actor-username"><dt>操作人账号</dt><dd>{{ detail.actorUsername || "-" }}</dd></div>
          <div data-testid="operation-log-detail-actor-display-name"><dt>操作时姓名</dt><dd>{{ detail.actorDisplayName || "-" }}</dd></div>
          <div data-testid="operation-log-detail-account-set"><dt>账套</dt><dd>{{ accountSetLabel }}</dd></div>
          <div data-testid="operation-log-detail-target"><dt>对象</dt><dd>{{ targetLabel }}</dd></div>
          <div><dt>结果</dt><dd :class="detail.success ? 'success' : 'failure'">{{ detail.success===true ? "成功" : detail.success===false ? "失败" : "未知状态待核对" }}</dd></div>
          <div class="wide" data-testid="operation-log-detail-reason"><dt>失败原因</dt><dd>{{ detail.reason || "-" }}</dd></div>
        </dl>
        <details class="erp-settings-section" :key="detail.id">
          <summary>技术审计原文</summary>
          <pre>{{ stateText({ id:detail.id, module:detail.module, action:detail.action, actorType:detail.actorType,
            targetType:detail.targetType, targetId:detail.targetId, operatedAt:detail.operatedAt }) }}</pre>
          <section class="state-section" data-testid="operation-log-detail-before-state">
            <h4>操作前状态</h4>
            <pre>{{ stateText(detail.beforeState) }}</pre>
          </section>
          <section class="state-section" data-testid="operation-log-detail-after-state">
            <h4>操作后状态</h4>
            <pre>{{ stateText(detail.afterState) }}</pre>
          </section>
        </details>
      </template>
    </aside>
  </SettingsDialog>
</template>

<script setup lang="ts">
import SettingsDialog from "../../../components/SettingsDialog.vue";
import { auditLabel, displayTime } from "../../../components/list/displayLabels";
import { computed } from "vue";
import type { OperationLogDetail } from "../../../services/listApi";

const props = defineProps<{
  open: boolean;
  loading: boolean;
  message: string;
  scope: "current" | "platform" | "historical";
  detail: OperationLogDetail | null;
}>();

defineEmits<{ close: [] }>();

const accountSetLabel = computed(() => {
  if (props.scope === "historical" && !props.detail?.accountSetCode && !props.detail?.accountSetName) {
    return "历史未归属";
  }
  const name = props.detail?.accountSetName || "";
  const code = props.detail?.accountSetCode || "";
  if (name && code) {
    return `${name}（${code}）`;
  }
  return name || code || "-";
});

const targetLabel = computed(() => {
  if (!props.detail) {
    return "-";
  }
  return [auditLabel("targetType",props.detail.targetType), props.detail.targetNo].filter(Boolean).join(" / ") || "-";
});

function stateText(state: Record<string, unknown> | null) {
  return state ? JSON.stringify(state, null, 2) : "无状态快照";
}
</script>

<style scoped>
:global(.erp-settings-dialog.audit-drawer) { width:min(580px,92vw); margin:0 0 0 auto; height:100dvh; max-height:100dvh; border-radius:0; }
.operation-log-detail-drawer { padding:14px; overflow:auto; }
header { display: flex; align-items: flex-start; justify-content: space-between; gap: 20px; margin-bottom: 24px; }
h3, h4 { margin: 4px 0 0; }
.eyebrow, dt { color: #526579; font-size: 12px; }
.detail-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; }
.detail-grid > div, .state-section { padding: 6px 0; border-bottom: 1px solid #e2e8f0; }
.detail-grid .wide { grid-column: 1 / -1; }
dd { margin: 5px 0 0; overflow-wrap: anywhere; }
.success { color: #15803d; }
.failure, .error { color: #b91c1c; }
.state-section { margin-top: 14px; }
pre { margin: 10px 0 0; white-space: pre-wrap; overflow-wrap: anywhere; font: inherit; }
.detail-message { padding: 20px 0; }
@media (max-width: 640px) { .detail-grid { grid-template-columns: 1fr; } .detail-grid .wide { grid-column: auto; } }
</style>
