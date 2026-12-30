<template>
  <section class="login-page login-shell" data-testid="login-page">
    <header class="login-brand">
      <div class="login-identity">
        <ShellBrand static-logo />
        <span>ERP 工作台</span>
      </div>
      <img class="login-products" src="/login-control-arm.svg" width="1100" height="840" alt="博莱德控制臂">
      <span class="login-company">玉环博莱德机械有限公司</span>
    </header>
    <section class="login-form-area" aria-labelledby="login-title">
      <h1 id="login-title">账号登录</h1>
      <p v-if="auth.loginMessage.value" role="status" class="message" data-testid="login-message"
        :class="auth.resetSubmitted.value ? 'success' : 'error'">{{ auth.loginMessage.value }}</p>
      <form class="login-form" @submit.prevent="submitLogin">
        <label class="login-field">
          登录名
          <input v-model.trim="auth.loginForm.username" data-testid="login-username" autocomplete="username"
            placeholder="请输入登录名" autocapitalize="none" spellcheck="false" required />
        </label>
        <div class="login-password">
          <label for="login-password">密码</label>
          <input id="login-password" v-model="auth.loginForm.password" data-testid="login-password"
            :type="revealed ? 'text' : 'password'" autocomplete="current-password" placeholder="请输入密码" required />
          <button type="button" class="login-reveal" :aria-label="revealed ? '隐藏密码' : '显示密码'"
            :aria-pressed="revealed" aria-controls="login-password" @click="revealed = !revealed">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
              stroke-width="1.6" stroke-linecap="round" aria-hidden="true">
              <path d="M2 12Q6 5 12 5T22 12Q18 19 12 19T2 12Z" />
              <circle cx="12" cy="12" r="3" />
              <path v-if="revealed" d="M3 3L21 21" />
            </svg>
          </button>
        </div>
        <label class="login-field">
          账套
          <select v-model="auth.loginForm.accountSetCode" data-testid="login-account-set" required>
            <option v-for="accountSet in accountSets" :key="accountSet.code" :value="accountSet.code">
              [{{ accountSet.code }}] {{ accountSet.name }}
            </option>
          </select>
          <ShellIcon name="展开" :size="16" />
        </label>
        <div class="login-options">
          <label class="login-remember">
            <input v-model="auth.loginForm.rememberCredentials" type="checkbox" data-testid="login-remember" />
            记住账号和账套
          </label>
          <button class="text-action" type="button" data-testid="forgot-password-open" @click="auth.openPasswordResetRequestDialog">忘记密码</button>
        </div>
        <button class="linear-button" type="submit" :disabled="submitting" data-testid="login-submit">{{ submitting ? "登录中…" : "登录" }}</button>
      </form>
    </section>
    <AppDialog v-if="auth.passwordResetRequestDialogOpen.value" size="sm" class="dialog" title="找回密码" custom-header
      data-testid="password-reset-request-dialog" :busy="writing" :dirty="false" :close-on-backdrop="false" @close="auth.closePasswordResetRequestDialog">
      <form class="password-dialog" @submit.prevent="submitPasswordForm">
        <h3>找回密码</h3>
        <label>
          <span>账号</span>
          <input :disabled="writing" v-model="auth.passwordResetRequestForm.username" data-testid="password-reset-username" autocomplete="username" />
        </label>
        <label>
          <span>联系方式/说明</span>
          <input :disabled="writing" v-model="auth.passwordResetRequestForm.contactNote" data-testid="password-reset-contact" placeholder="手机号、班组或交接说明" />
        </label>
        <p v-if="auth.passwordResetRequestMessage.value" class="form-message" data-testid="password-reset-message">{{ auth.passwordResetRequestMessage.value }}</p>
        <div class="dialog-actions">
          <button :disabled="writing" type="button" data-testid="password-reset-cancel" @click="auth.closePasswordResetRequestDialog">取消</button>
          <button :disabled="writing" class="primary-action" type="submit" data-testid="password-reset-submit">提交申请</button>
        </div>
      </form>
    </AppDialog>
  </section>
</template>

<script setup lang="ts">
import AppDialog from "../../../components/ui/AppDialog.vue"
import { ref, watch } from "vue";
import ShellBrand from "../../shell/ShellBrand.vue";
import ShellIcon from "../../shell/ShellIcon.vue";
import type { AuthenticatedSystemSession } from "../../../services/systemApi";
import { useLoginPage, type LoginPageAccountSet } from "./useAuthForms";

const props = defineProps<{
  accountSets: LoginPageAccountSet[];
  message: string;
  completeLogin: (session: AuthenticatedSystemSession) => Promise<void>;
}>();

const auth = useLoginPage();
const revealed = ref(false);
watch(() => auth.loginForm.password, value => {
  if (!value) revealed.value = false;
});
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

const submitting = ref(false);
async function submitLogin() {
  if (submitting.value) return;
  submitting.value = true;
  revealed.value = false;
  try {
    const remoteSession = await auth.loginCurrentUser();
    if (remoteSession) await props.completeLogin(remoteSession);
  } finally {
    submitting.value = false;
  }
}

defineExpose({
  clearPassword: auth.clearPassword,
  setUsername: auth.setUsername,
  setAccountSet: auth.setAccountSet
});
const writing = ref(false);
async function submitPasswordForm() {
  if (writing.value) return;
  writing.value = true;
  try { await auth.submitPasswordResetRequest(); }
  finally { writing.value = false; }
}
</script>

<style scoped>
.login-shell {
  display: grid;
  grid-template-columns: minmax(0, 55fr) minmax(370px, 45fr);
  min-height: 100vh;
  min-height: 100svh;
  background: white;
  color: #1e2c3e;
  overflow: auto;
  -webkit-font-smoothing: antialiased;
}

.login-brand {
  --login-gutter: clamp(28px, 4vw, 64px);
  position: relative;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  padding: min(var(--login-gutter), 6svh) var(--login-gutter);
  overflow: hidden;
  background: radial-gradient(ellipse at 45% 32%, #f9fafb, #edf0f2 70%, #e5e9ed);
}

.login-identity {
  display: flex;
  align-items: center;
  gap: 16px;
  color: #1b2737;
  font-size: clamp(14px, 1.58vw, 17px);
  font-weight: 550;
  letter-spacing: .05em;
}

.login-identity :deep(img) {
  width: clamp(66px, 7.6vw, 90px);
  height: auto;
}

.login-identity span {
  border-left: 1px solid #afb9c4;
  padding-left: 16px;
  line-height: 1.15;
}

.login-products {
  position: absolute;
  inset: 0;
  margin: auto;
  width: min(92%, 1120px);
  height: 78%;
  object-fit: contain;
  filter: drop-shadow(3px 17px 11px rgb(20 32 44 / 20%));
}

.login-company {
  color: #526479;
  font-size: 13px;
  letter-spacing: .08em;
}

.login-form-area {
  place-self: center;
  width: min(68%, 360px);
  padding: 48px 0;
  overflow-wrap: anywhere;
}

.login-form-area h1 {
  margin: 0 0 32px;
  font-size: clamp(24px, 2.6vw, 28px);
  line-height: 1.2;
  font-weight: 650;
  color: #1e2c3e;
}

.login-form {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 20px;
}

.login-form label {
  min-width: 0;
  color: #5b6d82;
  font-size: 14px;
  font-weight: 500;
}

.login-form input:not([type="checkbox"]), .login-form select {
  min-width: 0;
  min-height: 44px;
  padding-inline: 12px;
  font-size: 14px;
  font-weight: 400;
}

.login-form input::placeholder {
  color: #64748b;
}

.login-password {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 8px;
}

.login-password input:not([type="checkbox"]) {
  grid-area: 2 / 1;
  padding-right: 44px;
}

.login-password input::-ms-reveal { display: none; }

.login-reveal {
  grid-area: 2 / 1;
  place-self: center end;
  position: relative;
  width: 42px;
  height: 42px;
  margin-right: 1px;
  padding: 0;
  background: transparent;
  color: #5b6d82;
}

.login-reveal:hover,
.login-reveal:focus-visible {
  color: #175ecc;
}

.login-field {
  position: relative;
  display: grid;
  gap: 8px;
}

.login-field select {
  appearance: none;
  padding-right: 40px;
  text-overflow: ellipsis;
  cursor: pointer;
}

.login-field .shell-icon {
  position: absolute;
  right: 12px;
  bottom: 14px;
  pointer-events: none;
}

.login-form :is(input:not([type="checkbox"]), select) {
  width: 100%;
  height: 44px;
  border: 1px solid #becbd9;
  border-radius: 4px;
  background: #fff;
  color: #1e2c3e;
}

.login-form :is(input:not([type="checkbox"]), select):focus {
  outline: none;
  border-color: #175ecc;
  box-shadow: 0 0 0 3px rgb(23 94 204 / 16%);
}

.login-options, .login-remember {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.login-options { justify-content: space-between; }
.login-options :is(.login-remember,.text-action) { min-height:44px; }
.login-remember { cursor: pointer; }
.login-remember input { margin: 0; width: 16px; height: 16px; accent-color: #175ecc; }
.login-form button { border: 0; }
.login-form button:not(:disabled) { cursor: pointer; }
.login-form button:disabled { cursor: wait; }
.login-reveal { display: grid; place-items: center; }
.login-options .text-action { color: #175ecc; padding: 0; background: transparent; font-size: 14px; }
.login-options .text-action:hover { text-decoration: underline; }
.login-form .linear-button:not(:disabled):hover { background: #104eac; }
.message { padding: 12px; margin: 0 0 16px; border-radius: 4px; }
.message.error { background: #fff0f0; color: #9a2727; }
.message.success { background: #e9f8ef; color: #176238; }

.login-form .linear-button {
  min-height: 44px;
  margin-top: 8px;
  border-radius: 4px;
  background: #175ecc;
  color: #fff;
  font-weight: 600;
  font-size: 15px;
  letter-spacing: .12em;
  text-indent: .12em;
}

@media (max-width: 760px) {
  .login-shell {
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: auto 1fr;
  }

  .login-brand {
    height: min(36svh, 350px);
    padding: 20px min(7vw, 40px);
  }

  .login-products {
    top: 36px;
    width: 86%;
    height: calc(100% - 56px);
    filter: drop-shadow(2px 9px 6px rgb(20 32 44 / 19%));
  }

  .login-company { display: none; }

  .login-form-area {
    align-self: start;
    width: min(100% - 48px, 360px);
    padding: clamp(28px, 5svh, 56px) 0 36px;
  }

  .login-form-area h1 {
    margin-bottom: 28px;
    font-size: 24px;
  }

  .login-form input:not([type="checkbox"]), .login-form select { font-size: 16px; }
}

@media (max-width: 760px) and (max-height: 550px) {
  .login-brand {
    height: clamp(54px, 16svh, 100px);
    justify-content: center;
    padding: 10px 20px;
  }

  .login-products {
    inset: 0 4% 0 auto;
    width: min(32%, max(0px, 100% - 224px));
    height: 90%;
    filter: drop-shadow(1px 4px 3px rgb(20 32 44 / 18%));
  }
}

@media (max-height: 450px) {
  .login-form-area { padding-block: 10px; }
  .login-form-area h1 { margin-bottom: 12px; }
  .login-form { gap: 12px; }
  .login-form .linear-button { margin-top: 0; }
}
</style>
