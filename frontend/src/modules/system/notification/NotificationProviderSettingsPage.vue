<template>
  <div class="role-permission-page policy-form">
    <DocumentCommandHeader
      title="通知供应商"
      status-label="设置"
      status-class="draft"
    >
      <template #actions>
        <button type="button" popovertarget="NotificationProviderSettingsPage-help">说明</button>
        <div popover id="NotificationProviderSettingsPage-help" class="inline-help">本地通知只写发件箱与审计。模拟 HTTP 和 SMTP 只保存参数，不向外部发送。</div>
        <ActionBar :actions="notificationActions" @action="handleAction" />
      </template>
    </DocumentCommandHeader>
    <section>
      <form class="user-management-form" @submit.prevent="page.saveNotificationProviderSettingsAction">
        <div class="role-permission-summary" data-testid="notification-provider-summary">
          <strong>{{ page.notificationProviderSettings.value?.providerLabel || notificationProviderLabel(page.notificationProviderForm.providerCode) }}</strong>
          <span>{{ page.notificationProviderForm.providerCode }}</span>
          <em>{{ page.notificationProviderForm.dryRun ? "Dry-run" : "待接真实供应商" }}</em>
        </div>
        <label>
          <span>供应商类型</span>
          <select v-model="page.notificationProviderForm.providerCode" data-testid="notification-provider-code">
            <option value="LOCAL">本地通知</option>
            <option value="SIMULATED_HTTP">模拟 HTTP 供应商</option>
            <option value="SIMULATED_SMTP">模拟 SMTP 供应商</option>
          </select>
        </label>
        <label>
          <span>发送方名称</span>
          <input v-model="page.notificationProviderForm.senderName" data-testid="notification-provider-sender-name" />
        </label>
        <label>
          <span>接口地址</span>
          <input v-model="page.notificationProviderForm.endpointUrl" data-testid="notification-provider-endpoint-url" placeholder="https://provider.example/send" />
        </label>
        <label>
          <span>回调密钥</span>
          <input v-model="page.notificationProviderForm.webhookSecret" data-testid="notification-provider-webhook-secret" type="password" placeholder="留空则保持现有密钥" />
        </label>
        <div class="security-toggle-grid" data-testid="notification-provider-toggles">
          <label>
            <input v-model="page.notificationProviderForm.dryRun" type="checkbox" data-testid="notification-provider-dry-run" />
            <span>Dry-run</span>
          </label>
        </div>
        <label>
          <span>当前管理员密码</span>
          <input
            v-model="page.notificationProviderForm.currentPassword"
            data-testid="notification-provider-current-password"
            type="password"
            autocomplete="current-password"
          />
        </label>
        <dl class="user-security-summary">
          <div>
            <dt>当前供应商</dt>
            <dd data-testid="notification-provider-current-code">{{ page.notificationProviderSettings.value?.providerCode || "-" }}</dd>
          </div>
          <div>
            <dt>发送方</dt>
            <dd data-testid="notification-provider-current-sender">{{ page.notificationProviderSettings.value?.senderName || "-" }}</dd>
          </div>
          <div>
            <dt>接口地址</dt>
            <dd data-testid="notification-provider-current-endpoint">{{ page.notificationProviderSettings.value?.endpointUrl || "-" }}</dd>
          </div>
          <div>
            <dt>密钥状态</dt>
            <dd data-testid="notification-provider-secret-state">{{ page.notificationProviderSettings.value?.webhookSecretConfigured ? "已配置" : "未配置" }}</dd>
          </div>
        </dl>
        <FeedbackToast :message="page.notificationProviderMessage.value" data-testid="notification-provider-message" />
      </form>
    </section>
  </div>
</template>

<script setup lang="ts">
import FeedbackToast from "../../../components/FeedbackToast.vue";
import { computed } from "vue";
import ActionBar from "../../../components/ActionBar.vue";
import { defineAction, type ActionBarItem } from "../../../components/actions/actionRegistry";
import DocumentCommandHeader from "../../../components/DocumentCommandHeader.vue";
import { notificationProviderLabel, useNotificationProviderSettingsPage } from "./useNotificationProviderSettingsPage";

const props = defineProps<{
  canManage: boolean;
}>();

const page = useNotificationProviderSettingsPage({
  canManage: () => props.canManage
});

const notificationActions = computed<ActionBarItem[]>(() => [
  defineAction("refresh", { enabled: true, testId: "notification-provider-refresh" }),
  defineAction("save", { enabled: props.canManage, testId: "notification-provider-save" })
]);

function handleAction(key: string) {
  const handlers: Record<string, () => void> = {
    refresh: () => { void page.loadNotificationProviderSettings(); },
    save: () => { void page.saveNotificationProviderSettingsAction(); }
  };
  handlers[key]?.();
}
</script>
