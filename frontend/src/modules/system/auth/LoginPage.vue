<template>
  <section class="login-page" data-testid="login-page">
    <div class="login-workspace">
      <div class="login-art">
        <ShellBrand static-logo />
        <svg aria-hidden="true" viewBox="0 0 460 490" preserveAspectRatio="xMidYMid slice">
          <defs>
            <pattern id="drafting" width="84" height="48" patternUnits="userSpaceOnUse">
              <path d="M0 0l84 48M84 0 0 48" fill="none" stroke="#93c5fd" stroke-opacity=".12" stroke-width=".8" />
            </pattern>
            <linearGradient id="edge" x1="0" y1="0" x2="1" y2="1">
              <stop stop-color="#bfdbfe" /><stop offset="1" stop-color="#2563eb" />
            </linearGradient>
            <g id="plate" stroke-linejoin="round" stroke-width="1.2">
              <path d="M102 82l128 73v19l-128-73Z" fill="#224c89" />
              <path d="M230 155l128-73v19l-128 73Z" fill="#132d49" />
              <path fill-rule="evenodd" d="M230 9 358 82 230 155 102 82ZM230 49a57 33 0 1 0 .1 0Z" />
              <path d="M175 91a57 33 0 0 1 110 0M102 91l128 73 128-73" fill="none" />
              <g fill="#122644">
                <ellipse cx="230" cy="32" rx="7" ry="4" />
                <ellipse cx="230" cy="132" rx="7" ry="4" />
                <ellipse cx="140" cy="82" rx="7" ry="4" />
                <ellipse cx="320" cy="82" rx="7" ry="4" />
              </g>
            </g>
          </defs>
          <rect width="460" height="490" fill="url(#drafting)" />
          <g fill="none" stroke="#6099d9" stroke-width=".8">
            <path d="M-10 243 230 106 470 243M-10 277l240 137 240-137" />
            <ellipse cx="230" cy="322" rx="204" ry="117" />
            <ellipse cx="230" cy="322" rx="189" ry="108" stroke-dasharray="2 5" />
            <path d="M230 28v438M102 111v288M358 111v288M140 161v161M320 161v161" stroke-dasharray="7 6" />
          </g>
          <use href="#plate" y="240" fill="#183e73" stroke="#7db6fa" />
          <use href="#plate" y="164" fill="#3164ad" stroke="#a8d2ff" />
          <use href="#plate" y="88" fill="url(#edge)" stroke="#a8d2ff" />
          <path d="M230 53v318M78 170h304" stroke="#dbeafe" stroke-width=".8" stroke-dasharray="10 4 2 4" opacity=".72" />
        </svg>
      </div>
      <form class="login-panel" @submit.prevent="submitLogin">
        <h1>博莱德机械工作台</h1>
        <label>
          <span>账号</span>
          <span class="login-field">
            <ShellIcon name="账号" />
            <input v-model.trim="auth.loginForm.username" data-testid="login-username" autocomplete="username" placeholder="请输入账号" />
          </span>
        </label>
        <label>
          <span>密码</span>
          <span class="login-field">
            <ShellIcon name="密码" />
            <input v-model="auth.loginForm.password" data-testid="login-password" type="password" autocomplete="current-password" placeholder="请输入密码" />
          </span>
        </label>
        <label>
          <span>账套</span>
          <span class="login-field">
            <ShellIcon name="账套" />
            <select v-model="auth.loginForm.accountSetCode" data-testid="login-account-set">
              <option v-for="accountSet in accountSets" :key="accountSet.code" :value="accountSet.code">
                {{ accountSet.name }} / {{ accountSet.code }}
              </option>
            </select>
            <ShellIcon name="展开" :size="16" />
          </span>
        </label>
        <div class="login-options">
          <label class="login-remember">
            <input v-model="auth.loginForm.rememberCredentials" type="checkbox" data-testid="login-remember" />
            <span>记住账号和账套</span>
          </label>
          <button class="text-action" type="button" data-testid="forgot-password-open" @click="auth.openPasswordResetRequestDialog">忘记密码</button>
        </div>
        <button class="primary-action" type="submit" data-testid="login-submit">登录<ShellIcon name="查看" /></button>
        <p v-if="auth.loginMessage.value" role="status" class="login-message" data-testid="login-message">{{ auth.loginMessage.value }}</p>
      </form>
    </div>
    <div v-if="auth.passwordResetRequestDialogOpen.value" class="modal-mask" data-testid="password-reset-request-dialog">
      <form class="dialog password-dialog" @submit.prevent="auth.submitPasswordResetRequest">
        <h3>找回密码</h3>
        <label>
          <span>账号</span>
          <input v-model="auth.passwordResetRequestForm.username" data-testid="password-reset-username" autocomplete="username" />
        </label>
        <label>
          <span>联系方式/说明</span>
          <input v-model="auth.passwordResetRequestForm.contactNote" data-testid="password-reset-contact" placeholder="手机号、班组或交接说明" />
        </label>
        <p v-if="auth.passwordResetRequestMessage.value" class="form-message" data-testid="password-reset-message">{{ auth.passwordResetRequestMessage.value }}</p>
        <div class="dialog-actions">
          <button type="button" data-testid="password-reset-cancel" @click="auth.closePasswordResetRequestDialog">取消</button>
          <button class="primary-action" type="submit" data-testid="password-reset-submit">提交申请</button>
        </div>
      </form>
    </div>
  </section>
</template>

<script setup lang="ts">
import { watch } from "vue";
import ShellBrand from "../../shell/ShellBrand.vue";
import ShellIcon from "../../shell/ShellIcon.vue";
import type { AuthenticatedSystemSession } from "../../../services/systemApi";
import { useLoginPage, type LoginPageAccountSet } from "./useAuthForms";

const props = defineProps<{
  accountSets: LoginPageAccountSet[];
  message: string;
}>();

const emit = defineEmits<{
  loginSuccess: [session: AuthenticatedSystemSession];
}>();

const auth = useLoginPage();
const rememberedCode = auth.loginForm.accountSetCode;

watch(
  () => props.message,
  (message) => {
    if (message) {
      auth.clearPassword(message);
    }
  },
  { immediate: true }
);

watch(
  () => props.accountSets,
  (accountSets) => {
    const preferred = auth.loginForm.accountSetCode || rememberedCode;
    if (!auth.loginForm.accountSetCode || !accountSets.some(item => item.code === preferred)) {
      auth.setAccountSet(accountSets.find(item => item.code === preferred)?.code ?? accountSets[0]?.code ?? "");
    }
  },
  { immediate: true }
);

async function submitLogin() {
  const remoteSession = await auth.loginCurrentUser();
  if (remoteSession) {
    emit("loginSuccess", remoteSession);
  }
}

defineExpose({
  clearPassword: auth.clearPassword,
  setUsername: auth.setUsername,
  setAccountSet: auth.setAccountSet
});
</script>

<style scoped>
.login-page {
  display: grid;
  place-items: center;
  padding: 32px;
  overflow: auto;
  background: var(--erp-color-workspace);
}
.login-workspace {
  display: grid;
  grid-template-columns: minmax(0, .96fr) minmax(390px, 1fr);
  width: min(956px, 100%);
  min-height: min(570px, calc(100dvh - 64px));
  border-radius: 16px;
  background: var(--erp-color-surface);
  box-shadow: 0 24px 70px #14283b18, 0 1px 3px #14283b15;
  overflow: hidden;
}
.login-art {
  position: relative;
  overflow: hidden;
  background: radial-gradient(ellipse at 60% 70%, #1e40af, transparent 66%), #14283b;
}
.login-art .shell-brand { margin: 14px 24px; }
.login-art > svg {
  position: absolute;
  inset: 72px 0 0;
  width: 100%;
  height: calc(100% - 72px);
  mask-image: linear-gradient(transparent, black 22%, black 90%, #0007);
}
.login-panel {
  min-width: 0;
  display: grid;
  gap: 18px;
  align-content: center;
  padding: 46px clamp(36px, 5vw, 68px);
  font-size: 13px;
}
.login-panel h1 {
  font-size: 24px;
  font-weight: 600;
  margin: 0 0 12px;
}
.login-panel label {
  min-width: 0;
  display: grid;
  gap: 7px;
  color: var(--erp-color-text-secondary);
}
.login-field {
  position: relative;
  display: flex;
  align-items: center;
  min-width: 0;
}
.login-field > svg {
  position: absolute;
  left: 13px;
  color: var(--erp-color-text-muted);
  pointer-events: none;
}
.login-field > svg:last-child { left: auto; right: 12px; }
.login-field input, .login-field select {
  width: 100%;
  min-width: 0;
  height: 42px;
  font-size: 14px;
  padding: 0 12px 0 40px;
  border: 1px solid #d6e0e7;
  border-radius: var(--erp-radius-md);
  color: var(--erp-color-text);
  background: var(--erp-color-surface);
}
.login-field select {
  appearance: none;
  padding-right: 34px;
  cursor: pointer;
  text-overflow: ellipsis;
}
.login-field :is(input, select):focus {
  border-color: var(--erp-color-primary);
  box-shadow: 0 0 0 3px var(--erp-color-focus-ring);
  outline: none;
}
.login-options, .login-panel .login-remember {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
}
.login-remember, .login-remember input { cursor: pointer; }
.login-remember input {
  width: 15px;
  height: 15px;
  margin: 0;
  accent-color: var(--erp-color-primary);
}
.login-options .text-action {
  padding: 0;
  border: 0;
  color: var(--erp-color-primary);
  background: transparent;
}
.login-options .text-action:hover { text-decoration: underline; }
.login-panel .primary-action {
  height: 42px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 12px;
  font-size: 15px;
  border-radius: var(--erp-radius-md);
  font-weight: 600;
}
.login-panel .login-message { margin: 0; color: var(--erp-color-danger); }
@media (max-width: 780px) {
  .login-page { padding: 16px; }
  .login-workspace { grid-template-columns: minmax(0, 1fr); width: min(440px, 100%); min-height: 0; }
  .login-art > svg { display: none; }
  .login-art .shell-brand { margin: 0 14px; }
  .login-panel { padding: 28px 24px; }
  .login-panel h1 { font-size: 20px; }
}
</style>
