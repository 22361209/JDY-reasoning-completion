<script setup lang="ts">
import { computed, defineAsyncComponent, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import LoginPage from "../modules/system/auth/LoginPage.vue";
import { useShellSession } from "../modules/shell/useShellSession";
import { observeDocumentWrite } from "../modules/workspace/workspaceEvents";
import { useSessionStore } from "../stores/session";
import { fitmentBookmark, initialWorkspace, rememberWorkspace, type MobilePage } from "../modules/mobile/mobileModel";
import { clearOperatorDrafts } from "../modules/quality/mobileDraftStore";

const session = useSessionStore();
const failed = ref(false);
const mobile = ref(false);
const desktopVisited = ref(false);
const initial = ref<MobilePage>("home");
function loadFailed(_error: Error, retry: () => void, fail: () => void, attempts: number) {
  if (attempts === 1) return retry();
  failed.value = true;
  fail();
}
const MobileWorkspace = defineAsyncComponent({
  loader: () => import("../modules/mobile/MobileWorkspace.vue"), onError: loadFailed
});
const Workspace = defineAsyncComponent({ loader: () => import("./App.vue"), onError: loadFailed });
const workspace = ref<InstanceType<typeof Workspace>>();
const loginPageRef = ref<InstanceType<typeof LoginPage> | null>(null);
// One interceptor and one session owner survive workspace loads and logout.
const shell = useShellSession({
  loginPageRef, observeDocumentWrite,
  passwordChangeDialogRef: computed(() => workspace.value?.passwordChangeDialogRef ?? null)
});
watch([shell.isAuthenticated, session.authenticatedUsername], ([authenticated, user]) => {
  if (!authenticated) {
    failed.value = false;
    desktopVisited.value = mobile.value = false;
    return;
  }
  const mode = initialWorkspace(user, window.innerWidth, location);
  initial.value = mode.page;
  mobile.value = mode.mobile && !!session.masterDataSessionKey.value && !!session.accountSetId.value
    && !fitmentBookmark(new URL(location.href));
  desktopVisited.value = !mobile.value;
});

function switchWorkspace(handheld: boolean, page: MobilePage = "home") {
  initial.value = page;
  mobile.value = handheld;
  if (!handheld) desktopVisited.value = true;
  rememberWorkspace(session.authenticatedUsername.value, handheld);
  history.replaceState(history.state, "", "/");
}

// Quality drafts belong to the authenticated operator, even on a phone-only visit.
const quality = shallowRef(new AbortController());
const record = computed(() => session.hasPermission("quality.inspection.record"));
watch([session.accountSetId, session.authenticatedUsername, session.loginEpoch, shell.isAuthenticated, record],
  ([account,user,epoch,authenticated,canRecord], [oldAccount,oldUser,oldEpoch,wasAuthenticated,couldRecord]) => {
    if (!wasAuthenticated || (authenticated && account === oldAccount && user === oldUser &&
      epoch === oldEpoch && !(couldRecord && !canRecord))) return;
    quality.value.abort();
    clearOperatorDrafts(oldAccount, oldUser);
    quality.value = new AbortController();
  }, {flush:"sync"});
onBeforeUnmount(() => quality.value.abort());

function reload() { window.location.reload(); }
</script>

<template>
  <p v-if="shell.endingSession.value" role="status">正在退出登录…</p>
  <LoginPage v-else-if="!shell.isAuthenticated.value" ref="loginPageRef" :account-sets="shell.loginAccountSets.value"
    :message="shell.loginPageMessage.value" :complete-login="shell.handleLoginSuccess" />
  <p v-else-if="failed" role="alert">工作台加载失败，请检查网络后重试。<button @click="reload">刷新</button></p>
  <template v-else>
    <Workspace v-if="desktopVisited" ref="workspace" :shell-session="shell" :active="!mobile"
      :quality-signal="quality.signal" @mobile="switchWorkspace(true, $event)" />
    <MobileWorkspace v-if="mobile && session.masterDataSessionKey.value && session.accountSetId.value"
      :key="session.masterDataSessionKey.value + session.accountSetId.value" :signal="quality.signal"
      :initial="initial" @desktop="switchWorkspace(false)" @logout="shell.logoutCurrentUser" />
  </template>
</template>

<style>
.login-page { width: 100%; height: 100vh; height: 100dvh; }
</style>
