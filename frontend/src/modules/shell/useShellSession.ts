import { appFeedback } from "../../components/ui/useAppFeedback.ts";
import { watch, nextTick, onBeforeUnmount, onMounted, ref, type Ref } from "vue";
import {
  fetchAccountSets,
  fetchPublicAccountSetChoices,
  fetchSystemSession,
  logoutSystemUser,
  type AuthenticatedSystemSession,
  type PasswordPolicySettings,
  type PublicAccountSetChoice,
  type SystemAccountSet
} from "../../services/systemApi";
import { readWithin } from "../../services/readWithin";
import { useSessionStore } from "../../stores/session";
import { useTabStore } from "../../stores/tabs";

type LoginPageHandle = {
  setUsername: (username: string) => void;
  clearPassword: (message: string) => void;
};

type PasswordChangeDialogHandle = {
  resetPasswordForm: () => void;
};

const SESSION_EXPIRED_EVENT = "bld:session-expired";
const SESSION_INVALIDATION_STORAGE_KEY = "bld:session-invalidation";
type SessionInvalidationReason = "logout" | "password-changed" | "session-expired";
declare global {
  interface Window { __bldFetchWrapped?: boolean }
}
type SessionRuntimeWindow = Window & {
  __bldOriginalFetch?: typeof window.fetch;
  __bldSessionRequestContext?: object;
};
// Receipt lifetime follows the authenticated account, independently of the list component.
export async function runListWrite<T>(owner:import("../../stores/tabs").WorkTab, write:()=>Promise<T>, publish:(result:T)=>void) {
  const runtime=window as SessionRuntimeWindow;
  const session=useSessionStore();
  const context=runtime.__bldSessionRequestContext;
  const account=session.accountSetId.value;
  owner.pendingWrites=(owner.pendingWrites ?? 0)+1;
  try {
    const result=await write();
    if (context && context===runtime.__bldSessionRequestContext && account===session.accountSetId.value) publish(result);
    return result;
  } finally {
    owner.pendingWrites=Math.max(0,(owner.pendingWrites ?? 1)-1);
  }
}

const publicSessionRequests = new Set([
  "GET /api/system/health",
  "GET /api/system/session",
  "GET /api/system/account-sets",
  "POST /api/system/login",
  "POST /api/system/logout",
  "POST /api/system/password-reset-requests"
]);

export function useShellSession(handles: {
  observeDocumentWrite?: typeof import("../workspace/workspaceEvents").observeDocumentWrite;
  loginPageRef: Ref<LoginPageHandle | null>;
  passwordChangeDialogRef: Ref<PasswordChangeDialogHandle | null>;
}) {
  const session = useSessionStore();
  const tabs = useTabStore();
  const activePasswordPolicy = ref<PasswordPolicySettings>({
    minLength: 8,
    requireUppercase: true,
    requireLowercase: true,
    requireDigit: true,
    requireSymbol: true
  });
  const loginAccountSets = ref<PublicAccountSetChoice[]>([]);
  const accountSets = ref<SystemAccountSet[]>([]);
  const isAuthenticated = ref(false);
  const loginPageMessage = ref("");
  let sessionRequestContext = {};
  let sessionVerificationRequest = 0;
  let accountRefreshEpoch = 0;
  const endingSession = ref(false);
  let sessionTransitionPending = false;
  let loginRefresh: AbortController | undefined;
  let disposed = false;

  onMounted(async () => {
    const context = advanceSessionRequestContext();
    installSessionExpiryInterceptor();
    window.addEventListener(SESSION_EXPIRED_EVENT, handleSessionExpired);
    window.addEventListener("storage", handleSessionStorageEvent);
    window.addEventListener("focus", verifyActiveSession);
    window.addEventListener("partner-permission-refresh", refreshPermissions);
    const remoteSession = await fetchSystemSession();
    if (!isCurrentSessionRequest(context)) return;
    if (remoteSession?.authenticated) {
      await refreshAuthorizedAccountSets(context);
      if (!isCurrentSessionRequest(context)) return;
      applySystemSession(remoteSession);
      return;
    }
    await refreshPublicAccountSets(context);
  });

  onBeforeUnmount(() => {
    disposed = true;
    resetPermissionRefresh();
    loginRefresh?.abort();
    const runtimeWindow = window as SessionRuntimeWindow;
    if (runtimeWindow.__bldSessionRequestContext === sessionRequestContext) {
      delete runtimeWindow.__bldSessionRequestContext;
    }
    window.removeEventListener(SESSION_EXPIRED_EVENT, handleSessionExpired);
    window.removeEventListener("storage", handleSessionStorageEvent);
    window.removeEventListener("focus", verifyActiveSession);
    window.removeEventListener("partner-permission-refresh", refreshPermissions);
  });

  function advanceSessionRequestContext() {
    loginRefresh?.abort();
    loginRefresh = undefined;
    sessionRequestContext = {};
    (window as SessionRuntimeWindow).__bldSessionRequestContext = sessionRequestContext;
    return sessionRequestContext;
  }

  function isCurrentSessionRequest(context: object) {
    return !disposed && context === sessionRequestContext;
  }

  function applySystemSession(remoteSession: AuthenticatedSystemSession, newLogin = false) {
    const username = remoteSession.user.username || "";
    if (newLogin || username !== session.authenticatedUsername.value) {
      advanceSessionRequestContext();
      session.accountSetId.value = "";
      session.loginEpoch.value += 1;
    }
    session.authenticatedUsername.value = username;
    session.userName.value = remoteSession.user.name;
    session.userDepartment.value = remoteSession.user.department ?? "";
    session.userRole.value = remoteSession.user.role;
    session.isPlatformAdmin.value = remoteSession.isPlatformAdmin === true;
    session.platformRoleCode.value = remoteSession.platformRoleCode || "";
    session.userRoleCode.value = remoteSession.user.roleCode || "";
    const permissions=[...new Set(remoteSession.user.permissionCodes ?? [])].sort();
    if (permissions.join("|")!==session.permissionCodes.value.join("|")) session.permissionCodes.value=permissions;
    session.tenantName.value = remoteSession.tenant.name;
    session.accountSetCode.value = remoteSession.tenant.code || "";
    session.accountSetId.value = remoteSession.tenant.id || "";
    session.accountSetEnvironment.value = remoteSession.tenant.environment || "";
    session.accountSetInitialized.value = Boolean(remoteSession.tenant.initialized);
    if (remoteSession.security?.passwordPolicy) {
      activePasswordPolicy.value = remoteSession.security.passwordPolicy;
    }
    handles.loginPageRef.value?.setUsername(remoteSession.user.username || "");
    isAuthenticated.value = true;
    loginPageMessage.value = "";
    sessionTransitionPending = false;
  }

  async function handleLoginSuccess(remoteSession: AuthenticatedSystemSession) {
    if (disposed) return;
    const context = advanceSessionRequestContext();
    sessionTransitionPending = true;
    const request = new AbortController();
    loginRefresh = request;
    try {
      // Bound both body reads together. Recheck the cookie after reading the authorized accounts.
      const { access, current } = await readWithin(async signal => {
        const access = await fetchAccountSets(signal);
        signal.throwIfAborted();
        const current = await fetchSystemSession(signal);
        return { access, current };
      }, request.signal);
      if (!isCurrentSessionRequest(context)) return;
      const id = remoteSession.tenant.id;
      const ready = access.accountSets.filter(row => row.status === "READY");
      if (!current?.authenticated || !remoteSession.user.username || current.user.username !== remoteSession.user.username
          || !id || current.tenant.id !== id || access.current.id !== id || !ready.some(row => row.id === id)) {
        loginPageMessage.value = "登录状态或账套授权已变化，请重新登录。";
        handles.loginPageRef.value?.clearPassword(loginPageMessage.value);
        return;
      }
      accountSets.value = ready;
      applySystemSession(current, true);
    } catch {
      if (!isCurrentSessionRequest(context)) return;
      loginPageMessage.value = "登录后读取账套授权超时或中断，请检查网络后重新登录。";
      handles.loginPageRef.value?.clearPassword(loginPageMessage.value);
    } finally {
      if (loginRefresh === request) {
        loginRefresh = undefined;
        sessionTransitionPending = false;
      }
    }
  }

  async function refreshAuthorizedAccountSets(context: object) {
    const result = await fetchAccountSets();
    if (isCurrentSessionRequest(context)) accountSets.value = result.accountSets.filter(row => row.status === "READY");
  }

  async function refreshPublicAccountSets(context: object) {
    const choices = await fetchPublicAccountSetChoices();
    if (isCurrentSessionRequest(context)) loginAccountSets.value = choices;
  }

  async function logoutCurrentUser() {
    if (disposed) return;
    const context = advanceSessionRequestContext();
    sessionTransitionPending = true;
    // Stop any old master-data queue before the server changes this session.
    endingSession.value = true;
    session.accountSetId.value = "";
    session.authenticatedUsername.value = "";
    session.loginEpoch.value += 1;
    await logoutSystemUser();
    if (!isCurrentSessionRequest(context)) return;
    clearLocalSession("已退出登录。", "logout");
  }

  async function handlePasswordChanged() {
    if (disposed) return;
    const context = advanceSessionRequestContext();
    sessionTransitionPending = true;
    endingSession.value = true;
    session.accountSetId.value = "";
    session.authenticatedUsername.value = "";
    session.loginEpoch.value += 1;
    await logoutSystemUser();
    if (!isCurrentSessionRequest(context)) return;
    clearLocalSession("密码已修改，请使用新密码重新登录。", "password-changed");
  }

  function handleSessionExpired(event: Event) {
    void verifyActiveSession(event);
  }

  function clearLocalSession(message: string, reason: SessionInvalidationReason = "session-expired", broadcast = true) {
    if (disposed) return;
    const context = advanceSessionRequestContext();
    sessionTransitionPending = false;
    endingSession.value = false;
    isAuthenticated.value = false;
    session.accountSetId.value = "";
    session.authenticatedUsername.value = "";
    session.loginEpoch.value += 1;
    session.userName.value = "";
    session.userDepartment.value = "";
    session.userRole.value = "";
    session.userRoleCode.value = "";
    session.isPlatformAdmin.value = false;
    session.platformRoleCode.value = "";
    session.permissionCodes.value = [];
    session.accountSetCode.value = "";
    session.accountSetId.value = "";
    session.accountSetInitialized.value = false;
    accountSets.value = [];
    loginPageMessage.value = message;
    handles.loginPageRef.value?.clearPassword(message);
    handles.passwordChangeDialogRef.value?.resetPasswordForm();
    resetWorkspace();
    void refreshPublicAccountSets(context);
    if (broadcast) {
      broadcastSessionInvalidation(reason, message);
    }
  }

  function broadcastSessionInvalidation(reason: SessionInvalidationReason, message: string) {
    try {
      localStorage.setItem(SESSION_INVALIDATION_STORAGE_KEY, JSON.stringify({
        reason,
        message,
        timestamp: Date.now()
      }));
    } catch {
      // localStorage can be unavailable in private contexts; local page cleanup still succeeded.
    }
  }

  function resetWorkspace() {
    tabs.resetTabsSilently();
    try { sessionStorage.removeItem("erp.account.job"); } catch { /* storage unavailable */ }
  }

  function reloadAccount() {
    advanceSessionRequestContext();
    session.accountSetId.value = "";
    session.authenticatedUsername.value = "";
    session.loginEpoch.value++;
    resetWorkspace();
    window.location.reload();
  }

  function handleSessionStorageEvent(event: StorageEvent) {
    if (event.key === "erp.account.changed" && loginRefresh) loginRefresh.abort();
    if (event.key === "erp.account.changed" && isAuthenticated.value) return reloadAccount();
    if (event.key !== SESSION_INVALIDATION_STORAGE_KEY || !event.newValue) {
      return;
    }
    try {
      const payload = JSON.parse(event.newValue) as { reason?: SessionInvalidationReason; message?: string };
      const message = payload.message || sessionInvalidationMessage(payload.reason);
      clearLocalSession(message, payload.reason ?? "session-expired", false);
    } catch {
      clearLocalSession("登录状态已变化，请重新登录。", "session-expired", false);
    }
  }

  // Role changes rotate the request context, but must not release a refresh in progress.
  let refreshing: object | undefined;
  let nextRefreshAt = 0;
  function resetPermissionRefresh() {
    refreshing = undefined;
    nextRefreshAt = 0;
    sessionVerificationRequest++;
  }
  watch([session.workspaceSwitching, session.loginEpoch, session.accountSetId], resetPermissionRefresh, { flush: "sync" });
  async function refreshPermissions(event: Event) {
    if (refreshing || Date.now() < nextRefreshAt || session.workspaceSwitching.value ||
        !session.accountSetId.value || !isAuthenticated.value || sessionTransitionPending || disposed) return;
    const owner = refreshing = {};
    try { await verifyActiveSession(event); }
    finally {
      if (refreshing === owner) {
        refreshing = undefined;
        nextRefreshAt = Date.now() + 1800;
      }
    }
  }

  async function verifyActiveSession(event?: Event) {
    if (disposed || !isAuthenticated.value || sessionTransitionPending || session.workspaceSwitching.value) {
      return;
    }
    const context = sessionRequestContext;
    const request = ++sessionVerificationRequest;
    const epoch = accountRefreshEpoch;
    const remoteSession = await fetchSystemSession();
    if (!isCurrentSessionRequest(context) || request !== sessionVerificationRequest || session.workspaceSwitching.value) return;
    if (!remoteSession) return;
    if (!remoteSession.authenticated) {
      clearLocalSession("登录状态已失效，请重新登录。", "session-expired", event?.type === SESSION_EXPIRED_EVENT);
      return;
    }
    if (remoteSession.tenant.id !== session.accountSetId.value || remoteSession.user.username !== session.authenticatedUsername.value) return reloadAccount();
    if (epoch !== accountRefreshEpoch) return;
    // A different role can carry exactly the same permission list.
    if ((remoteSession.user.roleCode || "") !== session.userRoleCode.value
        || (remoteSession.platformRoleCode || "") !== session.platformRoleCode.value) {
      advanceSessionRequestContext();
    }
    const verified = sessionRequestContext;
    applySystemSession(remoteSession);
    if (event?.type === "partner-permission-refresh") appFeedback.warn("权限已变更或无权执行该操作，已同步最新权限");
    const result = await fetchAccountSets();
    if (isCurrentSessionRequest(verified) && request === sessionVerificationRequest && epoch === accountRefreshEpoch && result.accountSets.length) {
      accountSets.value = result.accountSets.filter(row => row.status === "READY");
      const current = accountSets.value.find(row => row.id === session.accountSetId.value);
      if (current) session.tenantName.value = current.name;
    }
  }

  function sessionInvalidationMessage(reason?: SessionInvalidationReason) {
    if (reason === "logout") {
      return "其他标签页已退出登录。";
    }
    if (reason === "password-changed") {
      return "密码已在其他标签页修改，请重新登录。";
    }
    return "登录状态已变化，请重新登录。";
  }

  function installSessionExpiryInterceptor() {
    const runtimeWindow = window as SessionRuntimeWindow;
    if (runtimeWindow.__bldFetchWrapped) {
      return;
    }
    runtimeWindow.__bldFetchWrapped = true;
    runtimeWindow.__bldOriginalFetch = window.fetch.bind(window);
    window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      // The wrapper survives shell remounts; compare the request's owner, not a captured component.
      const context = runtimeWindow.__bldSessionRequestContext;
      const rawUrl = typeof input === "string" || input instanceof URL ? String(input) : input.url;
      const url = new URL(rawUrl, window.location.origin);
      const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
      const privateApi = url.origin === window.location.origin && url.pathname.startsWith("/api/")
        && !publicSessionRequests.has(`${method} ${url.pathname}`);
      if (privateApi && session.accountSetId.value) {
        const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
        if (!headers.has("X-Account-Set-Id")) headers.set("X-Account-Set-Id", session.accountSetId.value);
        init = { ...init, headers };
      }
      // Quality tracks writes on the owning report tab. Read-only projections need no write slot.
      const projection = url.pathname.startsWith("/api/quality/") || url.pathname.startsWith("/api/workbench/") ||
        url.pathname.startsWith("/api/collaboration/") || url.pathname.endsWith("/watch") ||
        method === "POST" && (url.pathname.startsWith("/api/stock-preview/") ||
          ["/api/master-data/tube-sheet-costing/lookup", "/api/master-data/tube-sheet-costing/benchmarks"].includes(url.pathname));
      const owner = privateApi && !projection && ["POST","PUT","DELETE"].includes(method) ? tabs.activeTab.value : undefined;
      const account=session.accountSetId.value;
      const switching = session.workspaceSwitching.value;
      if (owner?.documentType && (owner.externalConflict || owner.loadFailed || owner.loadingDetail)
          && !url.pathname.startsWith("/api/document-locks/") && !url.pathname.startsWith("/api/system/")) {
        return new Response(null,{status:409});
      }
      if (owner?.documentType) owner.pendingWrites=(owner.pendingWrites ?? 0)+1;
      let response: Response;
      try {
        response = await runtimeWindow.__bldOriginalFetch!(input, init);
        if (response.ok && owner?.documentType && handles.observeDocumentWrite) {
          await handles.observeDocumentWrite(owner,account,url.pathname,response,()=>context===runtimeWindow.__bldSessionRequestContext
            && account===session.accountSetId.value,method).catch(()=>{});
        }
      } finally {
        if (owner?.documentType) owner.pendingWrites=Math.max(0,(owner.pendingWrites ?? 1)-1);
      }
      // Refresh can remount KitDesk and abort its scope before a slow 403 body finishes.
      // Drain a copy first, preserving the original response and rechecking ownership below.
      if (privateApi && response.status === 403 && url.pathname.startsWith("/api/sales/kits/") && response.body) {
        await response.clone().arrayBuffer().catch(() => {});
      }
      if (privateApi && response.status === 403 && context && context === runtimeWindow.__bldSessionRequestContext
          && Boolean(account) && !switching && !session.workspaceSwitching.value
          && account === session.accountSetId.value && !init?.signal?.aborted) {
        window.dispatchEvent(new Event("partner-permission-refresh"));
      }
      if (privateApi && response.status === 409 && response.headers?.get?.("X-Account-Conflict") === "true"
          && context === runtimeWindow.__bldSessionRequestContext) {
        // Reload immediately to invalidate the old workspace. Carry only a
        // timestamp across the reload so the user can still see the notice.
        try { sessionStorage.setItem("erp.feedback.accountConflict", String(Date.now())); }
        catch { appFeedback.error("账套已切换，请刷新后重试。"); }
        reloadAccount();
      }
      if (privateApi && context && context === runtimeWindow.__bldSessionRequestContext && response.status === 401) {
        window.dispatchEvent(new CustomEvent(SESSION_EXPIRED_EVENT));
      }
      return response;
    };
  }

  return {
    invalidateAccountRefresh() { accountRefreshEpoch++; },
    activePasswordPolicy,
    loginAccountSets,
    accountSets,
    isAuthenticated,
    endingSession,
    loginPageMessage,
    handleLoginSuccess,
    logoutCurrentUser,
    async accountChanged(username:string) {
      clearLocalSession("账户信息已变更，请重新登录。", "logout");
      await nextTick();
      handles.loginPageRef.value?.setUsername(username);
    },
    handlePasswordChanged
  };
}
