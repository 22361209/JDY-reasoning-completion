<template>
  <AppDialog v-if="dialog.passwordDialogOpen.value" size="sm" class="dialog" title="修改密码" custom-header
    data-testid="password-change-dialog" :busy="writing" :dirty="Object.values(dialog.passwordForm).some(Boolean)" :close-on-backdrop="false" @close="dialog.closePasswordDialog">
    <form class="password-dialog" @submit.prevent="submitPasswordForm">
      <h3>修改密码</h3>
      <label>
        <span>当前密码</span>
        <input :disabled="writing" v-model="dialog.passwordForm.currentPassword" type="password" data-testid="password-current" autocomplete="current-password" />
      </label>
      <label>
        <span>新密码</span>
        <input :disabled="writing" v-model="dialog.passwordForm.newPassword" type="password" data-testid="password-new" autocomplete="new-password" />
      </label>
      <label>
        <span>确认新密码</span>
        <input :disabled="writing" v-model="dialog.passwordForm.confirmPassword" type="password" data-testid="password-confirm" autocomplete="new-password" />
      </label>
      <div class="password-rules" data-testid="password-rules">
        <span v-for="rule in dialog.passwordStrengthRules.value" :key="rule.label" :class="{ passed: rule.ok }">{{ rule.label }}</span>
      </div>
      <p v-if="dialog.passwordMessage.value" class="form-message" data-testid="password-message">{{ dialog.passwordMessage.value }}</p>
      <div class="dialog-actions">
        <button :disabled="writing" type="button" data-testid="password-cancel" @click="dialog.closePasswordDialog">取消</button>
        <button :disabled="writing" class="primary-action" type="submit" data-testid="password-submit">保存</button>
      </div>
    </form>
  </AppDialog>
</template>

<script setup lang="ts">
import AppDialog from "../../../components/ui/AppDialog.vue"
import { ref } from "vue";
import type { PasswordPolicySettings } from "../../../services/systemApi";
import { usePasswordChangeDialog } from "./useAuthForms";

const props = defineProps<{
  passwordPolicy: PasswordPolicySettings;
}>();

const emit = defineEmits<{
  changed: [];
}>();

const dialog = usePasswordChangeDialog({
  passwordPolicy: () => props.passwordPolicy,
  onChanged: () => emit("changed")
});

defineExpose({
  openPasswordDialog: dialog.openPasswordDialog,
  resetPasswordForm: dialog.resetPasswordForm
});
const writing = ref(false);
async function submitPasswordForm() {
  if (writing.value) return;
  writing.value = true;
  try { await dialog.submitPasswordChange(); }
  finally { writing.value = false; }
}
</script>
