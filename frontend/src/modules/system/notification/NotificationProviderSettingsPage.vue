<template>
  <AppNoPermission v-if="!canManage" :code="PERMISSIONS.SYSTEM_NOTIFICATION_PROVIDER_MANAGE" />
  <SettingsShell v-else>
    <DocumentCommandHeader class="settings-command" title="通知渠道设置">
      <template #actions>
        <span class="settings-caption">系统通知通道 · 用于找回密码等系统消息</span>
        <AppButton variant="secondary" type="button" popovertarget="NotificationProviderSettingsPage-help">说明</AppButton>
        <div popover id="NotificationProviderSettingsPage-help" class="inline-help">本地通知只写发件箱与审计。模拟接口和模拟邮件只保存参数，不向外部发送。</div>
        <ActionBar size="compact" :actions="notificationActions" @action="handleAction" />
      </template>
    </DocumentCommandHeader>
    <section class="settings-scroll">
      <form class="settings-compare" @submit.prevent="page.saveNotificationProviderSettingsAction">
        <fieldset class="erp-settings-fields" :disabled="!canManage || page.busy.value">
          <h3 data-testid="notification-provider-summary">待保存 · {{ notificationProviderLabel(page.notificationProviderForm.providerCode) }}</h3>
          <label>
            <span>通知渠道</span>
            <select v-model="page.notificationProviderForm.providerCode" data-testid="notification-provider-code">
              <option value="LOCAL">本地通知</option>
              <option value="SIMULATED_HTTP">模拟接口通知</option>
              <option value="SIMULATED_SMTP">模拟邮件通知</option>
            </select>
          </label>
          <label>
            <span>发送方名称</span>
            <input v-model="page.notificationProviderForm.senderName" data-testid="notification-provider-sender-name" />
          </label>
          <label>
            <span>接口地址</span>
            <input v-model="page.notificationProviderForm.endpointUrl" data-testid="notification-provider-endpoint-url" placeholder="请输入通知服务的接口地址" />
          </label>
          <label>
            <span>回调密钥</span>
            <input v-model="page.notificationProviderForm.webhookSecret" data-testid="notification-provider-webhook-secret" type="password" autocomplete="new-password" placeholder="留空则保持现有密钥" />
          </label>
          <div class="settings-toggles" data-testid="notification-provider-toggles">
            <label>
              <input v-model="page.notificationProviderForm.dryRun" type="checkbox" data-testid="notification-provider-dry-run" />
              <span>模拟运行（不实际发送）</span>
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
        </fieldset>
        <dl>
          <h3>当前生效</h3>
          <div>
            <dt>通知渠道</dt>
            <dd data-testid="notification-provider-current-code">{{ currentLabel }}</dd>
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
            <dd data-testid="notification-provider-secret-state">{{ page.notificationProviderSettings.value ? (page.notificationProviderSettings.value.webhookSecretConfigured ? "已配置" : "未配置") : "等待加载" }}</dd>
          </div>
          <div><dt>模拟运行</dt><dd>{{ page.notificationProviderSettings.value ? (page.notificationProviderSettings.value.dryRun ? "已开启" : "已关闭") : "等待加载" }}</dd></div>
        </dl>
        <FeedbackToast :message="page.notificationProviderMessage.value" data-testid="notification-provider-message" />
      </form>
    </section>
  </SettingsShell>
</template>

<script setup lang="ts">
import { permissionReason } from "../../../shared/standards/permissions/permissionReason.ts"
import { PERMISSIONS } from "../../../shared/standards/permissions/permissionCatalog.generated.ts"
import AppNoPermission from "../../../components/ui/AppNoPermission.vue";
import { usePermission } from "../../../shared/standards/permissions/usePermission";
import SettingsShell from "../../../components/SettingsShell.vue";
import FeedbackToast from "../../../components/FeedbackToast.vue";
import { computed } from "vue";
import ActionBar from "../../../components/ActionBar.vue";
import { defineAction, type ActionBarItem } from "../../../components/actions/actionRegistry";
import DocumentCommandHeader from "../../../components/DocumentCommandHeader.vue";
import { notificationProviderLabel, useNotificationProviderSettingsPage } from "./useNotificationProviderSettingsPage";

const props = defineProps<{
  canManage: boolean;
}>();

const granted = usePermission().canPlatform(PERMISSIONS.SYSTEM_NOTIFICATION_PROVIDER_MANAGE);
const canManage = computed(() => props.canManage && granted.value);
const page = useNotificationProviderSettingsPage({
  canManage: () => canManage.value
});

const notificationActions = computed<ActionBarItem[]>(() => [
  defineAction("refresh", { enabled: !page.busy.value, testId: "notification-provider-refresh" }),
  defineAction("save", { title: canManage.value ? undefined : permissionReason(PERMISSIONS.SYSTEM_NOTIFICATION_PROVIDER_MANAGE), enabled: canManage.value && !page.busy.value, testId: "notification-provider-save" })
]);

const currentLabel = computed(() => {
  const current = page.notificationProviderSettings.value;
  return current ? notificationProviderLabel(current.providerCode) : "等待加载";
});

function handleAction(key: string) {
  const handlers: Record<string, () => void> = {
    refresh: () => { void page.loadNotificationProviderSettings(); },
    save: () => { void page.saveNotificationProviderSettingsAction(); }
  };
  handlers[key]?.();
}
</script>
