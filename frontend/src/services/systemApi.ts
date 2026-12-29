export interface AnonymousSystemSession {
  authenticated: false;
}

export interface AuthenticatedSystemSession {
  authenticated: true;
  platformRoleCode?: string;
  isPlatformAdmin?: boolean;
  user: { name: string; department?: string; username?: string; role: string; roleCode?: string; permissionCodes?: string[] };
  tenant: SystemAccountSet;
  security?: { sessionTimeoutMinutes: number; sessionMaxInactiveSeconds: number; passwordPolicy?: PasswordPolicySettings };
}

export type SystemSession = AnonymousSystemSession | AuthenticatedSystemSession;

export interface PublicAccountSetChoice {
  code: string;
  name: string;
}

export interface SystemAccountSet extends PublicAccountSetChoice {
  version?: number;
  id?: string;
  environment: string;
  status?: string;
  enabled?: boolean;
  initialized?: boolean;
  openingState?: "OPEN" | "LOCKED";
  canInitialize?: boolean;
  cannotInitializeReason?: string;
  disabledReason?: string;
}

export interface SystemInventoryActivation {
  accountSetId: string;
  accountSetCode: string;
  state: "OPEN" | "LOCKED";
  lockedAt: string | null;
  lockReason: "MANUAL" | "FIRST_FORMAL_STOCK" | "EXISTING_FORMAL_STOCK" | null;
}

export interface SystemInventoryActivationResult {
  ok: boolean;
  status: number;
  message: string;
  activation: SystemInventoryActivation | null;
}

export const inventoryActivationReasonLabels = {
  MANUAL: "已手动正式启用",
  FIRST_FORMAL_STOCK: "首次正式库存操作已自动锁定期初",
  EXISTING_FORMAL_STOCK: "已有正式库存记录，期初已锁定"
} satisfies Record<NonNullable<SystemInventoryActivation["lockReason"]>, string>;

export interface AccountSetBackup {
  backupName: string;
  sizeBytes: number;
  sha256: string;
  createdAt: string;
  restoredAt?: string;
}

export interface AccountSetPayload {
  accountSets: SystemAccountSet[];
  current: SystemAccountSet;
}

export interface SystemUser {
  username: string;
  displayName: string;
  roleCode: string;
  roleName: string;
}

export interface ManagedUser extends SystemUser {
  id: string;
  enabled: boolean;
  accountSetCodes?: string;
  accountSetRoles?: { accountSetCode: string; roleId: string; roleCode: string; roleName: string }[];
  defaultAccountSetCode?: string;
  failedLoginCount?: number;
  locked?: boolean;
  lockedUntil?: string;
  lastLoginAt?: string;
  activeSession?: boolean;
  activeSessionStartedAt?: string;
  lastSessionReplacedAt?: string;
  pendingPasswordReset?: boolean;
  grantId?: string;
  grantVersion?: number;
  employeeLinkScopeToken?: string;
  employeeCode?: string;
  employeeName?: string;
  employeeEnabled?: boolean;
  employeeAuditStatus?: string;
}

export interface CurrentAccountEmployeeLink {
  grantId: string;
  username: string;
  grantVersion: number;
  scopeToken: string;
  employeeCode: string;
  employeeName: string;
  employeeEnabled: boolean;
  employeeAuditStatus: string;
}

export interface CurrentAccountEmployeeLinksResult {
  ok: boolean;
  status: number;
  message: string;
  data: CurrentAccountEmployeeLink[];
}

export interface ManagedRole {
  id: string;
  code: string;
  name: string;
  enabled: boolean;
}

export interface PasswordResetRequestItem {
  id: string;
  username: string;
  displayName: string;
  contactNote: string;
  status: string;
  requestedAt: string;
  handledAt: string;
  handledBy: string;
  handleNote: string;
}

export interface NotificationOutboxItem {
  id: string;
  channel: string;
  templateCode: string;
  recipientUsername: string;
  recipientContact: string;
  title: string;
  body: string;
  sourceType: string;
  sourceId: string;
  status: string;
  provider: string;
  retryCount?: number;
  lastAttemptAt?: string;
  failureReason?: string;
  providerReceiptStatus?: string;
  providerReceiptAt?: string;
  createdAt: string;
  sentAt: string;
}

export interface ManagedUsersPayload {
  users: ManagedUser[];
  roles: ManagedRole[];
  accountSets?: SystemAccountSet[];
  passwordResetRequests: PasswordResetRequestItem[];
  notificationOutbox?: NotificationOutboxItem[];
}

export interface ManagedUsersResult {
  ok: boolean;
  status: number;
  message: string;
  data: ManagedUsersPayload | null;
}

export interface PermissionCatalogItem {
  permissionCode: string;
  moduleName: string;
  permissionName: string;
  sortNo: number;
}

export interface RolePermissionRole {
  id: string;
  code: string;
  name: string;
  enabled: boolean;
  permissionCodes: string[];
}

export interface RolePermissionMatrix {
  permissions: PermissionCatalogItem[];
  roles: RolePermissionRole[];
}

export interface RolePermissionResult {
  ok: boolean;
  status: number;
  message: string;
  data: RolePermissionMatrix | null;
}

export interface RoleCreatePayload {
  code: string;
  name: string;
  permissionCodes: string[];
}

export type RepeatedLoginPolicy = "SINGLE_ACTIVE" | "ALLOW_CONCURRENT";

export interface PasswordPolicySettings {
  minLength: number;
  requireUppercase: boolean;
  requireLowercase: boolean;
  requireDigit: boolean;
  requireSymbol: boolean;
}

export interface SecuritySettings {
  repeatedLoginPolicy: RepeatedLoginPolicy;
  repeatedLoginPolicyLabel: string;
  sessionTimeoutMinutes: number;
  sessionTimeoutSeconds: number;
  passwordPolicy: PasswordPolicySettings;
}

export interface SecuritySettingsResult {
  ok: boolean;
  status: number;
  message: string;
  data: SecuritySettings | null;
}

export type NotificationProviderCode = "LOCAL" | "SIMULATED_HTTP" | "SIMULATED_SMTP";

export interface NotificationProviderSettings {
  providerCode: NotificationProviderCode;
  providerLabel: string;
  senderName: string;
  endpointUrl: string;
  webhookSecretConfigured: boolean;
  dryRun: boolean;
}

export interface NotificationProviderSettingsResult {
  ok: boolean;
  status: number;
  message: string;
  data: NotificationProviderSettings | null;
}

export interface WriteResult {
  ok: boolean;
  status: number;
  message: string;
}

export interface LoginResult {
  ok: boolean;
  status: number;
  message: string;
  session: AuthenticatedSystemSession | null;
}

export async function fetchSystemSession(signal?: AbortSignal): Promise<SystemSession | null> {
  try {
    const response = await fetch("/api/system/session", { signal: signal ?? AbortSignal.timeout(30000) });
    if (!response.ok) {
      return null;
    }
    return await response.json() as SystemSession;
  } catch {
    return null;
  }
}

export async function loginSystemUser(username: string, password: string, accountSetCode = ""): Promise<LoginResult> {
  try {
    const response = await fetch("/api/system/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password, accountSetCode })
    });
    if (!response.ok) {
      const text = await response.text();
      const parsedMessage = parseErrorMessage(text);
      const fallbackMessage = response.status === 423 ? "账号已锁定，请稍后再试" : "账号或密码不正确";
      const message = parsedMessage && !["Locked", "Unauthorized"].includes(parsedMessage) ? parsedMessage : fallbackMessage;
      return { ok: false, status: response.status, message, session: null };
    }
    return { ok: true, status: response.status, message: "", session: await response.json() as AuthenticatedSystemSession };
  } catch {
    return { ok: false, status: 0, message: "登录失败。", session: null };
  }
}

export async function fetchPublicAccountSetChoices(): Promise<PublicAccountSetChoice[]> {
  try {
    const response = await fetch("/api/system/account-sets");
    if (!response.ok) {
      return [];
    }
    const payload = await response.json() as { accountSets?: PublicAccountSetChoice[] };
    return (payload.accountSets ?? []).map((accountSet) => ({
      code: accountSet.code,
      name: accountSet.name
    }));
  } catch {
    return [];
  }
}

export async function fetchAccountSets(signal?: AbortSignal): Promise<AccountSetPayload> {
  try {
    const response = await fetch("/api/system/account-sets", { signal: signal ?? AbortSignal.timeout(30000) });
    if (!response.ok) {
      return { accountSets: [], current: defaultAccountSet() };
    }
    const payload = await response.json() as Partial<AccountSetPayload>;
    return {
      accountSets: payload.accountSets ?? [],
      current: payload.current ?? defaultAccountSet()
    };
  } catch {
    return { accountSets: [], current: defaultAccountSet() };
  }
}

export async function switchCurrentAccountSet(accountSetCode: string): Promise<{ ok: boolean; status: number; message: string; current: SystemAccountSet | null }> {
  try {
    const response = await fetch("/api/system/account-sets/current", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ accountSetCode })
    });
    if (!response.ok) {
      const text = await response.text();
      return { ok: false, status: response.status, message: parseErrorMessage(text) || "账套切换失败。", current: null };
    }
    const payload = await response.json() as { current?: SystemAccountSet };
    return { ok: true, status: response.status, message: "", current: payload.current ?? null };
  } catch {
    return { ok: false, status: 0, message: "账套切换失败。", current: null };
  }
}

export interface AccountJob {
  jobId: string;
  accountSetId: string;
  jobType: string;
  phase: string;
  status: string;
  errorSummary?: string;
}

export async function accountJob(path: string, payload?: object): Promise<AccountJob> {
  const response = await fetch("/api/system/account-sets" + path, payload ? {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload), signal: AbortSignal.timeout(30000)
  } : { signal: AbortSignal.timeout(30000) });
  if ([403, 404].includes(response.status)) sessionStorage.removeItem("erp.account.job");
  if (!response.ok) {
    if (response.status === 401) throw new Error("请重新登录后打开账套管理查看结果。");
    if (response.status === 409) throw new Error("账套状态或任务冲突，请刷新后核对。");
    throw new Error("任务请求失败，请核对权限、账套状态及备份设置。");
  }
  return response.json();
}

export async function fetchManagedAccountSets(signal?: AbortSignal): Promise<AccountSetPayload> {
  try {
    const response = await fetch("/api/system/account-sets/manage", {signal});
    if (!response.ok) {
      return { accountSets: [], current: defaultAccountSet() };
    }
    const payload = await response.json() as Partial<AccountSetPayload>;
    return {
      accountSets: payload.accountSets ?? [],
      current: payload.current ?? defaultAccountSet()
    };
  } catch {
    return { accountSets: [], current: defaultAccountSet() };
  }
}

export async function renameAccountSet(row: SystemAccountSet, name: string) {
  try {
    const response = await fetch(`/api/system/account-sets/${encodeURIComponent(row.code)}/name`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, expectedAccountSetId: row.id, expectedVersion: row.version })
    });
    if (!response.ok) {
      const message = response.status === 409 ? "账套已变化或有维护任务，请取消并刷新后重试。"
        : response.status === 400 ? "请输入 1 至 200 字的账套名称。" : "修改失败，请确认账套权限。";
      return { ok: false, message, status: response.status };
    }
    return { ok: true, message: "账套名称已保存。", status: response.status, account: await response.json() as SystemAccountSet };
  } catch {
    return { ok: false, status: 0, message: "无法确认修改结果，请刷新核对。" };
  }
}

export async function setAccountSetEnabled(accountSetCode: string, enabled: boolean, reason = ""): Promise<{ ok: boolean; status: number; message: string; accountSets: SystemAccountSet[] }> {
  try {
    const response = await fetch(`/api/system/account-sets/${encodeURIComponent(accountSetCode)}/enabled`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled, reason })
    });
    if (!response.ok) {
      const text = await response.text();
      return { ok: false, status: response.status, message: parseErrorMessage(text) || "账套状态更新失败。", accountSets: [] };
    }
    const result = await response.json() as { message?: string; accountSets?: SystemAccountSet[] };
    return { ok: true, status: response.status, message: result.message || "账套状态已更新。", accountSets: result.accountSets ?? [] };
  } catch {
    return { ok: false, status: 0, message: "账套状态更新失败。", accountSets: [] };
  }
}

export async function repairLockedInitialization(expectedAccountSetId: string) {
  const fallback = "补齐初始化状态失败，请刷新核对。";
  try {
    const response = await fetch("/api/system/account-sets/current/repair-locked-initialization", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ expectedAccountSetId })
    });
    if (!response.ok) return { ok: false, message: parseErrorMessage(await response.text()) || fallback };
    return await response.json() as { ok: boolean; message: string };
  } catch {
    return { ok: false, message: fallback };
  }
}

export async function initializeCurrentAccountSet(payload: { clearBusinessData: boolean; expectedAccountSetId: string }): Promise<{ ok: boolean; status: number; message: string; accountSet: SystemAccountSet | null }> {
  if (!payload.expectedAccountSetId.trim()) {
    return { ok: false, status: 0, message: "无法确认当前账套，请刷新页面后重试。", accountSet: null };
  }
  try {
    const response = await fetch("/api/system/account-sets/current/initialize", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    if (!response.ok) {
      const text = await response.text();
      return { ok: false, status: response.status, message: parseErrorMessage(text) || "账套重置失败。", accountSet: null };
    }
    const result = await response.json() as { message?: string; accountSet?: SystemAccountSet };
    return { ok: true, status: response.status, message: result.message || "账套已重置。", accountSet: result.accountSet ?? null };
  } catch {
    return { ok: false, status: 0, message: "账套重置失败。", accountSet: null };
  }
}

export function fetchCurrentInventoryActivation(signal?: AbortSignal): Promise<SystemInventoryActivationResult> {
  return requestCurrentInventoryActivation("GET", undefined, signal);
}

export function activateCurrentInventory(expectedAccountSetId: string): Promise<SystemInventoryActivationResult> {
  return requestCurrentInventoryActivation("POST", expectedAccountSetId);
}

async function requestCurrentInventoryActivation(method: "GET" | "POST", expectedAccountSetId?: string, signal?: AbortSignal): Promise<SystemInventoryActivationResult> {
  const fallback = method === "GET" ? "库存启用状态加载失败。" : "当前账套正式启用失败。";
  if (method === "POST" && !expectedAccountSetId?.trim()) {
    return { ok: false, status: 0, message: "无法确认当前账套，请刷新页面后重试。", activation: null };
  }
  try {
    const response = await fetch("/api/system/account-sets/current/inventory-activation", method === "GET" ? {signal} : {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ expectedAccountSetId })
    });
    if (!response.ok) {
      return { ok: false, status: response.status, message: parseErrorMessage(await response.text()) || fallback, activation: null };
    }
    const activation = await response.json() as SystemInventoryActivation;
    return {
      ok: true,
      status: response.status,
      message: method === "POST" ? "当前账套已正式启用，期初库存已锁定。" : "",
      activation
    };
  } catch {
    return { ok: false, status: 0, message: fallback, activation: null };
  }
}

export async function backupLocationSettings(directory?: string): Promise<{ ok: boolean; directory: string; message: string }> {
  try {
    const response = await fetch("/api/system/backup-location", directory === undefined ? {signal: AbortSignal.timeout(15000)} : {
      method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ directory })
    });
    if (!response.ok) return { ok: false, directory: "", message: parseErrorMessage(await response.text()) || "备份默认位置操作失败。" };
    const result = await response.json() as { directory: string; message?: string };
    return { ok: true, directory: result.directory, message: result.message || "" };
  } catch {
    return { ok: false, directory: "", message: "无法连接服务器，请重试。" };
  }
}

export async function fetchCurrentAccountSetBackups(signal?: AbortSignal): Promise<{ ok: boolean; status: number; message: string; backups: AccountSetBackup[] }> {
  try {
    const response = await fetch("/api/system/account-sets/current/backups", {signal});
    if (!response.ok) {
      const text = await response.text();
      return { ok: false, status: response.status, message: parseErrorMessage(text) || "账套备份加载失败。", backups: [] };
    }
    const result = await response.json() as { backups?: AccountSetBackup[] };
    return { ok: true, status: response.status, message: "", backups: result.backups ?? [] };
  } catch {
    return { ok: false, status: 0, message: "账套备份加载失败。", backups: [] };
  }
}

export async function logoutSystemUser(): Promise<boolean> {
  try {
    const response = await fetch("/api/system/logout", { method: "POST" });
    await response.text();
    return response.ok;
  } catch {
    return false;
  }
}

export async function changeSystemPassword(payload: { currentPassword: string; newPassword: string }): Promise<WriteResult> {
  try {
    const response = await fetch("/api/system/password", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    if (!response.ok) {
      const text = await response.text();
      return { ok: false, status: response.status, message: parseErrorMessage(text) || "密码修改失败。" };
    }
    await response.text();
    return { ok: true, status: response.status, message: "" };
  } catch {
    return { ok: false, status: 0, message: "密码修改失败。" };
  }
}

export async function requestPasswordReset(payload: { username: string; contactNote: string }): Promise<WriteResult> {
  try {
    const response = await fetch("/api/system/password-reset-requests", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    if (!response.ok) {
      const text = await response.text();
      return { ok: false, status: response.status, message: text || "找回申请提交失败。" };
    }
    const result = await response.json() as { message?: string };
    return { ok: true, status: response.status, message: result.message || "已提交找回申请。" };
  } catch {
    return { ok: false, status: 0, message: "找回申请提交失败。" };
  }
}

export async function fetchManagedUsers(): Promise<ManagedUsersResult> {
  try {
    const response = await fetch("/api/system/managed-users");
    if (!response.ok) {
      return { ok: false, status: response.status, message: response.status === 403 ? "当前角色无权维护用户。" : "用户列表加载失败。", data: null };
    }
    return { ok: true, status: response.status, message: "", data: await response.json() as ManagedUsersPayload };
  } catch {
    return { ok: false, status: 0, message: "用户列表加载失败。", data: null };
  }
}

export async function fetchCurrentAccountEmployeeLinks(): Promise<CurrentAccountEmployeeLinksResult> {
  try {
    const response = await fetch("/api/system/current-account-employee-links");
    if (!response.ok) {
      const text = await response.text();
      return {
        ok: false,
        status: response.status,
        message: parseErrorMessage(text) || (response.status === 403 ? "当前角色无权查看员工关联。" : "员工关联加载失败。"),
        data: []
      };
    }
    const payload = await response.json() as { employeeLinks?: CurrentAccountEmployeeLink[] };
    return { ok: true, status: response.status, message: "", data: payload.employeeLinks ?? [] };
  } catch {
    return { ok: false, status: 0, message: "员工关联加载失败。", data: [] };
  }
}

export async function setCurrentAccountEmployeeLink(
  username: string,
  payload: { employeeCode: string | null; version: number; scopeToken: string }
): Promise<CurrentAccountEmployeeLinksResult> {
  try {
    const response = await fetch(`/api/system/current-account-employee-links/${encodeURIComponent(username)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ employeeCode: payload.employeeCode, version: payload.version, scopeToken: payload.scopeToken })
    });
    if (!response.ok) {
      const text = await response.text();
      return {
        ok: false,
        status: response.status,
        message: parseErrorMessage(text) || (response.status === 409 ? "员工已被其他用户关联，或授权版本已变更，请刷新后重试。" : "员工关联更新失败。"),
        data: []
      };
    }
    const result = await response.json() as { employeeLinks?: CurrentAccountEmployeeLink[] };
    return { ok: true, status: response.status, message: "", data: result.employeeLinks ?? [] };
  } catch {
    return { ok: false, status: 0, message: "员工关联更新失败。", data: [] };
  }
}

export async function createManagedUser(payload: {
  username: string;
  displayName: string;
  roleCode: string;
  password: string;
  enabled: boolean;
  accountSetCodes: string[];
  accountSetRoleIds: Record<string, string>;
  defaultAccountSetCode: string;
}): Promise<ManagedUsersResult> {
  return writeManagedUser("/api/system/managed-users", "POST", payload);
}

export async function updateManagedUser(username: string, payload: {
  displayName: string;
  roleCode: string;
  enabled: boolean;
  accountSetCodes: string[];
  accountSetRoleIds: Record<string, string>;
  defaultAccountSetCode: string;
}): Promise<ManagedUsersResult> {
  return writeManagedUser(`/api/system/managed-users/${encodeURIComponent(username)}`, "PUT", payload);
}

export async function resetManagedUserPassword(username: string, password: string): Promise<WriteResult> {
  try {
    const response = await fetch(`/api/system/managed-users/${encodeURIComponent(username)}/password`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password })
    });
    if (!response.ok) {
      const text = await response.text();
      return { ok: false, status: response.status, message: parseErrorMessage(text) || "密码重置失败。" };
    }
    await response.text();
    return { ok: true, status: response.status, message: "" };
  } catch {
    return { ok: false, status: 0, message: "密码重置失败。" };
  }
}

export async function unlockManagedUser(username: string): Promise<ManagedUsersResult> {
  return writeManagedUser(`/api/system/managed-users/${encodeURIComponent(username)}/unlock`, "PUT", {});
}

export async function handlePasswordResetRequest(requestId: string, status: "DONE" | "REJECTED", note: string): Promise<ManagedUsersResult> {
  return writeManagedUser(`/api/system/password-reset-requests/${encodeURIComponent(requestId)}`, "PUT", { status, note });
}

export async function fetchNotificationOutbox(status = ""): Promise<{ ok: boolean; status: number; message: string; data: NotificationOutboxItem[] }> {
  try {
    const query = status ? `?status=${encodeURIComponent(status)}` : "";
    const response = await fetch(`/api/system/notification-outbox${query}`);
    if (!response.ok) {
      const text = await response.text();
      return { ok: false, status: response.status, message: text || "通知列表加载失败。", data: [] };
    }
    const payload = await response.json() as { notificationOutbox?: NotificationOutboxItem[] };
    return { ok: true, status: response.status, message: "", data: payload.notificationOutbox ?? [] };
  } catch {
    return { ok: false, status: 0, message: "通知列表加载失败。", data: [] };
  }
}

export async function resendNotification(notificationId: string): Promise<{ ok: boolean; status: number; message: string; data: NotificationOutboxItem[] }> {
  try {
    const response = await fetch(`/api/system/notification-outbox/${encodeURIComponent(notificationId)}/resend`, { method: "PUT" });
    if (!response.ok) {
      const text = await response.text();
      return { ok: false, status: response.status, message: text || "通知重发失败。", data: [] };
    }
    const payload = await response.json() as { notificationOutbox?: NotificationOutboxItem[] };
    return { ok: true, status: response.status, message: "", data: payload.notificationOutbox ?? [] };
  } catch {
    return { ok: false, status: 0, message: "通知重发失败。", data: [] };
  }
}

export async function syncNotificationReceipt(notificationId: string, payload: { providerReceiptStatus: "DELIVERED" | "FAILED" | "BOUNCED"; providerMessageId?: string; failureReason?: string }): Promise<{ ok: boolean; status: number; message: string; data: NotificationOutboxItem[] }> {
  try {
    const response = await fetch(`/api/system/notification-outbox/${encodeURIComponent(notificationId)}/receipt`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    if (!response.ok) {
      const text = await response.text();
      return { ok: false, status: response.status, message: text || "通知回执同步失败。", data: [] };
    }
    const result = await response.json() as { notificationOutbox?: NotificationOutboxItem[] };
    return { ok: true, status: response.status, message: "", data: result.notificationOutbox ?? [] };
  } catch {
    return { ok: false, status: 0, message: "通知回执同步失败。", data: [] };
  }
}

async function writeManagedUser(pathname: string, method: "POST" | "PUT", payload: Record<string, unknown>): Promise<ManagedUsersResult> {
  try {
    const response = await fetch(pathname, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    if (!response.ok) {
      const text = await response.text();
      return { ok: false, status: response.status, message: parseErrorMessage(text) || "用户保存失败。", data: null };
    }
    return { ok: true, status: response.status, message: "", data: await response.json() as ManagedUsersPayload };
  } catch {
    return { ok: false, status: 0, message: "用户保存失败。", data: null };
  }
}

function parseErrorMessage(text: string) {
  if (!text) {
    return "";
  }
  try {
    const payload = JSON.parse(text) as { message?: string; detail?: string; reason?: string; error?: string };
    return payload.message || payload.detail || payload.reason || payload.error || text;
  } catch {
    return text;
  }
}

function defaultAccountSet(): SystemAccountSet {
  return {
    code: "",
    name: "",
    environment: "",
    initialized: false
  };
}

export async function fetchRolePermissions(): Promise<RolePermissionResult> {
  try {
    const response = await fetch("/api/system/role-permissions");
    if (!response.ok) {
      return { ok: false, status: response.status, message: "权限矩阵加载失败。", data: null };
    }
    return { ok: true, status: response.status, message: "", data: await response.json() as RolePermissionMatrix };
  } catch {
    return { ok: false, status: 0, message: "权限矩阵加载失败。", data: null };
  }
}

export async function saveRolePermissions(roleCode: string, permissionCodes: string[], expectedRoleId: string, expectedVersion: number): Promise<RolePermissionResult> {
  try {
    const response = await fetch(`/api/system/roles/${encodeURIComponent(roleCode)}/permissions`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ permissionCodes, expectedRoleId, expectedVersion })
    });
    if (!response.ok) {
      const text = await response.text();
      return { ok: false, status: response.status, message: text || "权限保存失败。", data: null };
    }
    return { ok: true, status: response.status, message: "", data: await response.json() as RolePermissionMatrix };
  } catch {
    return { ok: false, status: 0, message: "权限保存失败。", data: null };
  }
}

export async function createRole(payload: RoleCreatePayload): Promise<RolePermissionResult> {
  try {
    const response = await fetch("/api/system/roles", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    if (!response.ok) {
      const text = await response.text();
      return { ok: false, status: response.status, message: parseErrorMessage(text) || "角色创建失败。", data: null };
    }
    return { ok: true, status: response.status, message: "", data: await response.json() as RolePermissionMatrix };
  } catch {
    return { ok: false, status: 0, message: "角色创建失败。", data: null };
  }
}

export async function fetchSecuritySettings(): Promise<SecuritySettingsResult> {
  try {
    const response = await fetch("/api/system/security-settings");
    if (!response.ok) {
      return { ok: false, status: response.status, message: response.status === 403 ? "当前角色无权维护安全设置。" : "安全设置加载失败。", data: null };
    }
    return { ok: true, status: response.status, message: "", data: await response.json() as SecuritySettings };
  } catch {
    return { ok: false, status: 0, message: "安全设置加载失败。", data: null };
  }
}

export async function saveSecuritySettings(payload: {
  currentPassword: string;
  repeatedLoginPolicy: RepeatedLoginPolicy;
  sessionTimeoutMinutes: number;
  passwordMinLength: number;
  passwordRequireUppercase: boolean;
  passwordRequireLowercase: boolean;
  passwordRequireDigit: boolean;
  passwordRequireSymbol: boolean;
}): Promise<SecuritySettingsResult> {
  try {
    const response = await fetch("/api/system/security-settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    if (!response.ok) {
      const text = await response.text();
      return { ok: false, status: response.status, message: parseApiErrorMessage(text, "安全设置保存失败。"), data: null };
    }
    return { ok: true, status: response.status, message: "", data: await response.json() as SecuritySettings };
  } catch {
    return { ok: false, status: 0, message: "安全设置保存失败。", data: null };
  }
}

export async function fetchNotificationProviderSettings(): Promise<NotificationProviderSettingsResult> {
  try {
    const response = await fetch("/api/system/notification-provider-settings");
    if (!response.ok) {
      return { ok: false, status: response.status, message: response.status === 403 ? "当前角色无权维护通知渠道。" : "通知渠道设置加载失败。", data: null };
    }
    return { ok: true, status: response.status, message: "", data: await response.json() as NotificationProviderSettings };
  } catch {
    return { ok: false, status: 0, message: "通知渠道设置加载失败。", data: null };
  }
}

export async function saveNotificationProviderSettings(payload: {
  currentPassword: string;
  providerCode: NotificationProviderCode;
  senderName: string;
  endpointUrl: string;
  webhookSecret: string;
  dryRun: boolean;
}): Promise<NotificationProviderSettingsResult> {
  try {
    const response = await fetch("/api/system/notification-provider-settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    if (!response.ok) {
      const text = await response.text();
      return { ok: false, status: response.status, message: parseApiErrorMessage(text, "通知渠道设置保存失败。"), data: null };
    }
    return { ok: true, status: response.status, message: "", data: await response.json() as NotificationProviderSettings };
  } catch {
    return { ok: false, status: 0, message: "通知渠道设置保存失败。", data: null };
  }
}

function parseApiErrorMessage(text: string, fallback: string) {
  if (!text) {
    return fallback;
  }
  try {
    const payload = JSON.parse(text) as { message?: string; error?: string };
    return payload.message || payload.error || fallback;
  } catch {
    return text;
  }
}

export async function organizationRequest<T>(path: string, method = "GET", body?: unknown,signal?:AbortSignal): Promise<T> {
  const response = await fetch("/api/system/" + path, {
    signal,method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body)
  });
  const result = await response.json().catch(()=>null);
  signal?.throwIfAborted();
  if (!response.ok || !result) throw Object.assign(new Error(result?.message || "操作失败，请刷新后重试"), {status: response.status});
  return result;
}
