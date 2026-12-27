<template>
  <SettingsShell>
    <DocumentCommandHeader class="settings-command" title="安全设置">
      <template #actions>
        <span class="settings-caption">登录与密码策略</span>
        <button class="erp-settings-button" type="button" popovertarget="SecuritySettingsPage-help">说明</button>
        <div popover id="SecuritySettingsPage-help" class="inline-help">后登录踢下线只保留一个活动会话。允许多端时，改密仍会使旧会话全部失效。</div>
        <ActionBar size="compact" :actions="securityActions" @action="handleAction" />
      </template>
    </DocumentCommandHeader>
    <section class="settings-scroll">
      <form class="settings-compare" @submit.prevent="page.saveSecuritySettingsAction">
        <fieldset class="erp-settings-fields" :disabled="!canManage || page.savingSettings.value">
          <h3 data-testid="security-settings-summary">待保存 · {{ securityPolicyLabel(page.securitySettingsForm.repeatedLoginPolicy) }}</h3>
          <label>
            <span>重复登录策略</span>
            <select v-model="page.securitySettingsForm.repeatedLoginPolicy" data-testid="security-repeated-login-policy">
              <option value="SINGLE_ACTIVE">后登录踢下线旧会话</option>
              <option value="ALLOW_CONCURRENT">允许同账号多端同时在线</option>
            </select>
          </label>
          <label>
            <span>会话超时（分钟）</span>
            <input
              :ref="page.setSecuritySessionTimeoutInput"
              v-model.number="page.securitySettingsForm.sessionTimeoutMinutes"
              data-testid="security-session-timeout-minutes"
              type="number"
              min="5"
              max="480"
              step="1"
              @change="page.updateSecuritySessionTimeout"
            />
          </label>
          <label>
            <span>密码最小长度</span>
            <input
              :ref="page.setSecurityPasswordMinLengthInput"
              v-model.number="page.securitySettingsForm.passwordMinLength"
              data-testid="security-password-min-length"
              type="number"
              min="6"
              max="64"
              step="1"
              @change="page.updateSecurityPasswordMinLength"
            />
          </label>
          <div class="settings-toggles" data-testid="security-password-policy-toggles">
            <label>
              <input v-model="page.securitySettingsForm.passwordRequireUppercase" type="checkbox" data-testid="security-password-require-uppercase" />
              <span>大写字母</span>
            </label>
            <label>
              <input v-model="page.securitySettingsForm.passwordRequireLowercase" type="checkbox" data-testid="security-password-require-lowercase" />
              <span>小写字母</span>
            </label>
            <label>
              <input v-model="page.securitySettingsForm.passwordRequireDigit" type="checkbox" data-testid="security-password-require-digit" />
              <span>数字</span>
            </label>
            <label>
              <input v-model="page.securitySettingsForm.passwordRequireSymbol" type="checkbox" data-testid="security-password-require-symbol" />
              <span>符号</span>
            </label>
          </div>
          <label>
            <span>当前管理员密码</span>
            <input
              v-model="page.securitySettingsForm.currentPassword"
              data-testid="security-current-password"
              type="password"
              autocomplete="current-password"
            />
          </label>
        </fieldset>
        <dl>
          <h3>当前生效</h3>
          <div>
            <dt>重复登录策略</dt>
            <dd data-testid="security-current-policy">{{ currentLabel }}</dd>
          </div>
          <div>
            <dt>会话超时</dt>
            <dd data-testid="security-current-timeout">{{ page.securitySettings.value ? `${page.securitySettings.value.sessionTimeoutMinutes} 分钟` : "-" }}</dd>
          </div>
          <div>
            <dt>密码策略</dt>
            <dd data-testid="security-current-password-policy">{{ page.securitySettings.value ? passwordPolicySummary(page.securitySettings.value.passwordPolicy) : "-" }}</dd>
          </div>
          <div>
            <dt>改密处理</dt>
            <dd>无论策略如何，改密后旧会话全部失效</dd>
          </div>
        </dl>
        <FeedbackToast :message="page.securitySettingsMessage.value" data-testid="security-settings-message" />
      </form>
    </section>
  </SettingsShell>
</template>

<script setup lang="ts">
import SettingsShell from "../../../components/SettingsShell.vue";
import FeedbackToast from "../../../components/FeedbackToast.vue";
import { computed } from "vue";
import ActionBar from "../../../components/ActionBar.vue";
import { defineAction, type ActionBarItem } from "../../../components/actions/actionRegistry";
import DocumentCommandHeader from "../../../components/DocumentCommandHeader.vue";
import type { PasswordPolicySettings } from "../../../services/systemApi";
import { passwordPolicySummary, securityPolicyLabel, useSecuritySettingsPage } from "./useSecuritySettingsPage";

const props = defineProps<{
  canManage: boolean;
}>();

const emit = defineEmits<{
  passwordPolicyUpdated: [policy: PasswordPolicySettings];
}>();

const page = useSecuritySettingsPage({
  canManage: () => props.canManage,
  onPasswordPolicyUpdated: (policy) => emit("passwordPolicyUpdated", policy)
});

const securityActions = computed<ActionBarItem[]>(() => [
  defineAction("refresh", { enabled: !page.savingSettings.value, testId: "security-settings-refresh" }),
  defineAction("save", { enabled: props.canManage && !page.savingSettings.value, testId: "security-settings-save" })
]);

const currentLabel = computed(() => {
  const current = page.securitySettings.value;
  if (!current) return "等待加载";
  const label = current.repeatedLoginPolicyLabel;
  if(!["ALLOW_CONCURRENT","SINGLE_ACTIVE"].includes(current.repeatedLoginPolicy)) return "未知策略待核对";
  return /[一-龥]/.test(label) && !/[A-Z_]{2,}/.test(label) ? label : securityPolicyLabel(current.repeatedLoginPolicy);
});

function handleAction(key: string) {
  const handlers: Record<string, () => void> = {
    refresh: () => { void page.loadSecuritySettings(); },
    save: () => { void page.saveSecuritySettingsAction(); }
  };
  handlers[key]?.();
}
</script>
