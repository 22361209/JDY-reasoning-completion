import { chromium } from "playwright";
import { execFileSync } from "node:child_process";
import { pbkdf2Sync, randomBytes, timingSafeEqual } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { loginAs, loginAsAdmin, logout, regressionAdminIdentity, logoutApiSession,
  captureRedisSessionForCookie, verifyRedisSessionReleased, captureUserSessionInvariant } from "./helpers/regression-auth.mjs";

const rootDir = path.resolve(import.meta.dirname, "..");
const runId = randomBytes(16).toString("hex");
const runDir = path.join(rootDir, "verification", `a62-${runId}`);
const resultPath = path.join(runDir, "result.json");
const frontendUrl = "http://127.0.0.1:5173/";
const apiBase = "http://127.0.0.1:8080";
const container = process.env.JDY_POSTGRES_CONTAINER || "jdy-erp-postgres";
const database = process.env.JDY_DATABASE || "jdy_erp";
const databaseUser = process.env.JDY_DATABASE_USER || "jdy";
const username = `a62_${runId}`;
const displayName = `A62 解锁员工 ${runId}`;
const password = `A62!${randomBytes(24).toString("base64url")}a1`;
const wrongPassword = `A62!${randomBytes(24).toString("base64url")}b2`;
const adminIdentity = regressionAdminIdentity();
const secrets = new Set([password, wrongPassword]);
const userCookies = new Set();
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const result = { runId, ok: false, startedAt: new Date().toISOString(),
  resultPath: path.relative(rootDir, resultPath), runnerIdentity: adminIdentity,
  username, failedLoginAttempts: [], screenshots: [], cleanup: {} };
let browser, adminPage, userPage, userContext, baseline;
let creationAttempted = false;
let createStatus = null;
let userId = "";
let failure = null;
const cleanupFailures = [];

function assert(condition, message) { if (!condition) throw new Error(message); }
function literal(value) { return "'" + String(value).replaceAll("'", "''") + "'"; }
function sql(statement) {
  return execFileSync("docker", ["exec", container, "psql", "-X", "-v", "ON_ERROR_STOP=1", "-qAt", "-U", databaseUser, "-d", database, "-c", statement],
    { encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] }).trim();
}
function json(statement) { return JSON.parse(sql(statement)); }
function safeError(error) {
  let message = String(error?.stack || error?.message || error);
  for (const secret of [...secrets].sort((left, right) => right.length - left.length)) {
    if (secret) message = message.replaceAll(secret, "[REDACTED]");
  }
  return message.slice(0, 10000);
}
async function browserFetch(page, pathname, options = {}) {
  return page.evaluate(async ({ pathname, options }) => {
    const response = await fetch(pathname, {
      method: options.method ?? "GET",
      headers: options.body ? { "Content-Type": "application/json" } : undefined,
      body: options.body ? JSON.stringify(options.body) : undefined
    });
    return { status: response.status, text: await response.text() };
  }, { pathname, options });
}
function ownedRows() {
  return json(`SELECT COALESCE(jsonb_agg(to_jsonb(u) ORDER BY id),'[]'::jsonb) FROM public.sys_user u
    WHERE username=${literal(username)} ${userId ? `OR id=${literal(userId)}::uuid` : ""}`);
}
function passwordMatches(encoded) {
  if (!/^\{pbkdf2-sha256-v1\}[0-9a-f]{96}$/.test(encoded)) return false;
  const bytes = Buffer.from(encoded.slice("{pbkdf2-sha256-v1}".length), "hex");
  return timingSafeEqual(pbkdf2Sync(password, bytes.subarray(0, 16), 600_000, 32, "sha256"), bytes.subarray(16));
}
function roleQuery(id) {
  return `SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY role_id),'[]'::jsonb) FROM public.sys_user_role r WHERE user_id=${literal(id)}::uuid`;
}
function grantQuery(id) {
  return `SELECT COALESCE(jsonb_agg(to_jsonb(g) ORDER BY id),'[]'::jsonb) FROM public.sys_user_account_set g WHERE user_id=${literal(id)}::uuid`;
}
function logPredicate(id) {
  return `(target_id=${literal(id)}::uuid OR operated_by=${literal(id)}::uuid
    OR actor_username=${literal(username)} OR target_no=${literal(username)})`;
}
function logQuery(id) {
  return `SELECT COALESCE(jsonb_agg(to_jsonb(l) ORDER BY id),'[]'::jsonb) FROM public.sys_operation_log l WHERE ${logPredicate(id)}`;
}
function same(left, right) { return JSON.stringify(left) === JSON.stringify(right); }
function stableUser(row) {
  return Object.fromEntries(["id", "username", "display_name", "password_hash", "enabled", "created_at",
    "created_by", "updated_by", "default_account_set_id"].map((key) => [key, row[key]]));
}
function resolveCleanupIdentity() {
  if (!creationAttempted || createStatus === 409) return null;
  const rows = ownedRows();
  if (rows.length === 0) {
    assert(!userId && createStatus !== 200, "A62 cleanup refuses disappearance of a successfully created user");
    return null;
  }
  assert(rows.length === 1, "A62 cleanup refuses ambiguous UUID/username ownership");
  const row = rows[0];
  for (const key of ["password_hash", "active_session_token"]) if (row[key]) secrets.add(String(row[key]));
  assert(uuidPattern.test(row.id) && row.username === username && row.display_name === displayName
    && (!userId || row.id === userId) && row.enabled === true
    && row.created_by === null && row.updated_by === null
    && Date.parse(row.created_at) >= Date.parse(result.startedAt), "A62 cleanup refuses identity provenance drift");
  assert(passwordMatches(row.password_hash), "A62 cleanup refuses a credential not created by this run");
  const roles = json(roleQuery(row.id));
  const grants = json(grantQuery(row.id));
  const route = json(`SELECT jsonb_build_object(
    'roleId',(SELECT id FROM public.sys_role WHERE code='WAREHOUSE' AND enabled=TRUE),
    'accountSetId',(SELECT id FROM public.sys_account_set WHERE code='BLD-TEST' AND schema_name='public' AND enabled=TRUE))`);
  assert(roles.length === 1 && roles[0].user_id === row.id && roles[0].role_id === route.roleId,
    "A62 cleanup requires this user's exact WAREHOUSE role");
  assert(grants.length === 1 && grants[0].user_id === row.id && grants[0].account_set_id === route.accountSetId
    && row.default_account_set_id === route.accountSetId && grants[0].role_code === "MEMBER"
    && grants[0].enabled === true && grants[0].is_default === true && grants[0].employee_code === null
    && grants[0].version === 0 && Date.parse(grants[0].created_at) >= Date.parse(result.startedAt),
  "A62 cleanup requires exactly this run's unchanged BLD-TEST grant");
  const logs = json(logQuery(row.id));
  const creationLogs = logs.filter((log) => log.action_code === "CREATE_USER" && log.target_type === "sys_user"
    && log.target_id === row.id && log.target_no === username && log.success === true && log.actor_type === "USER"
    && log.operated_by === adminIdentity.userId && log.actor_username === adminIdentity.username
    && Date.parse(log.operated_at) >= Date.parse(result.startedAt));
  assert(creationLogs.length === 1, "A62 cleanup requires one exact CREATE_USER audit by this run's administrator");
  if (baseline) {
    assert(same(stableUser(row), stableUser(baseline.row)) && same(roles, baseline.roles)
      && same(grants, baseline.grants) && same(creationLogs[0], baseline.creationLog),
    "A62 cleanup refuses changed identity, permission, or creation-audit snapshots");
  }
  for (const log of logs) {
    const exactTarget = log.target_id === row.id && log.target_type === "sys_user" && log.module_code === "SYSTEM"
      && Date.parse(log.operated_at) >= Date.parse(result.startedAt);
    const adminAction = log.actor_type === "USER" && log.operated_by === adminIdentity.userId
      && log.actor_username === adminIdentity.username && log.target_no === username && log.success === true
      && ["CREATE_USER", "UNLOCK_USER"].includes(log.action_code);
    const anonymousLogin = log.actor_type === "ANONYMOUS" && log.operated_by === null && log.success === false
      && ["LOGIN", "LOGIN_LOCKED"].includes(log.action_code);
    const ownLogin = log.actor_type === "USER" && log.operated_by === row.id && log.actor_username === username
      && log.success === true && ["LOGIN", "LOGIN_REPLACED"].includes(log.action_code);
    assert(exactTarget && (adminAction || anonymousLogin || ownLogin),
      "A62 cleanup refuses a log outside the exact owned create/login/unlock chain");
  }
  return { row, roles, grants, logs, creationLog: creationLogs[0] };
}
function cleanupUserSql(owned) {
  const id = owned.row.id;
  const scopeQuery = `SELECT count(*) FROM public.sys_session_account_scope WHERE user_id=${literal(id)}::uuid`;
  return `BEGIN; SET LOCAL lock_timeout='5s';
    DO $a62_cleanup$ BEGIN
      PERFORM id FROM public.sys_user WHERE id=${literal(id)}::uuid FOR UPDATE;
      PERFORM user_id FROM public.sys_user_role WHERE user_id=${literal(id)}::uuid ORDER BY role_id FOR UPDATE;
      PERFORM id FROM public.sys_user_account_set WHERE user_id=${literal(id)}::uuid ORDER BY id FOR UPDATE;
      LOCK TABLE public.sys_operation_log IN SHARE ROW EXCLUSIVE MODE;
      IF (SELECT to_jsonb(u) FROM public.sys_user u WHERE id=${literal(id)}::uuid)
          IS DISTINCT FROM ${literal(JSON.stringify(owned.row))}::jsonb
        OR (${roleQuery(id)}) IS DISTINCT FROM ${literal(JSON.stringify(owned.roles))}::jsonb
        OR (${grantQuery(id)}) IS DISTINCT FROM ${literal(JSON.stringify(owned.grants))}::jsonb
        OR (${logQuery(id)}) IS DISTINCT FROM ${literal(JSON.stringify(owned.logs))}::jsonb
        OR (${scopeQuery}) <> 0
        OR EXISTS (SELECT 1 FROM public.sys_user WHERE id=${literal(id)}::uuid
          AND (active_session_token IS NOT NULL OR active_session_started_at IS NOT NULL)) THEN
        RAISE EXCEPTION 'A62 cleanup ownership or session snapshot drift';
      END IF;
      DELETE FROM public.sys_user_account_set WHERE user_id=${literal(id)}::uuid;
      DELETE FROM public.sys_user_role WHERE user_id=${literal(id)}::uuid;
      DELETE FROM public.sys_operation_log WHERE id=ANY(ARRAY[${owned.logs.map((log) => `${literal(log.id)}::uuid`).join(",")}]);
      DELETE FROM public.sys_user WHERE id=${literal(id)}::uuid;
    END $a62_cleanup$; COMMIT;`;
}
async function rememberBrowserCookies() {
  if (!userContext) return;
  for (const cookie of await userContext.cookies()) if (cookie.name === "SESSION") {
    const value = `${cookie.name}=${cookie.value}`;
    userCookies.add(value); secrets.add(value); secrets.add(cookie.value);
  }
}
async function cleanupManagedUser() {
  if (!creationAttempted || createStatus === 409) {
    return { cleaned: true, created: false, conflictNotAdopted: createStatus === 409 };
  }
  const owned = resolveCleanupIdentity();
  if (!owned) return { cleaned: true, created: false };
  userId ||= owned.row.id;
  result.userId = userId;
  const session = captureUserSessionInvariant(username);
  assert(session.database.activeSessionTokenDigest === null && session.database.activeSessionStartedAtDigest === null
    && session.database.scopeCount === 0 && session.redis.primarySessions.length === 0
    && session.redis.relatedKeys.length === 0 && session.redis.expirationMembers.length === 0,
  "A62 cleanup requires zero employee database/Redis sessions before deleting identity");
  sql(cleanupUserSql(owned));
  const residue = json(`SELECT jsonb_build_object(
    'users',(SELECT count(*) FROM public.sys_user WHERE id=${literal(userId)}::uuid OR username=${literal(username)}),
    'roles',(SELECT count(*) FROM public.sys_user_role WHERE user_id=${literal(userId)}::uuid),
    'grants',(SELECT count(*) FROM public.sys_user_account_set WHERE user_id=${literal(userId)}::uuid),
    'scopes',(SELECT count(*) FROM public.sys_session_account_scope WHERE user_id=${literal(userId)}::uuid),
    'logs',(SELECT count(*) FROM public.sys_operation_log WHERE ${logPredicate(userId)}))`);
  assert(Object.values(residue).every((count) => count === 0), "A62 exact identity cleanup must leave zero residue");
  return { cleaned: true, principalDeleted: true, redisSessions: 0, residue };
}
function isThisUserLoginRequest(request) {
  if (request.method() !== "POST" || new URL(request.url()).pathname !== "/api/system/login") return false;
  try { return request.postDataJSON()?.username === username; } catch { return false; }
}
async function submitWrongPassword(page, attempt) {
  const [request] = await Promise.all([
    page.waitForRequest(isThisUserLoginRequest, { timeout: 10000 }),
    page.getByTestId("login-submit").click()
  ]);
  const body = request.postDataJSON();
  assert(body.username === username && body.password === wrongPassword && body.accountSetCode === "BLD-TEST",
    `A62 attempt ${attempt} must submit this username, wrong password, and BLD-TEST`);
  // Follow this Request object, not another response with the same URL.
  const response = await request.response();
  assert(response && !(await response.finished()), `A62 attempt ${attempt} did not receive a complete response`);
  const expectedStatus = attempt < 5 ? 401 : 423;
  result.failedLoginAttempts.push({ attempt, method: request.method(), pathname: new URL(request.url()).pathname,
    username, accountSetCode: body.accountSetCode, expectedStatus, status: response.status() });
  assert(response.status() === expectedStatus,
    `A62 wrong-login attempt ${attempt} expected ${expectedStatus}, got ${response.status()}`);
  // The form clears this message on each submit. Wait for its completed UI update
  // before the next click so the backend receives one attempt at a time.
  await page.getByTestId("login-message").filter({ hasText: attempt < 5 ? "密码" : "锁定" })
    .waitFor({ state: "visible", timeout: 10000 });
}

await mkdir(runDir, { recursive: true });
try {
  assert(adminIdentity.mode === "run-scoped" && uuidPattern.test(adminIdentity.userId),
    "A62 requires the standard runner's isolated administrator");
  assert(ownedRows().length === 0, "A62 run-unique managed username must not already exist");
  browser = await chromium.launch({ headless: true });
  const adminContext = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  userContext = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  adminPage = await adminContext.newPage();
  userPage = await userContext.newPage();
  await adminPage.goto(frontendUrl, { waitUntil: "networkidle" });
  await loginAsAdmin(adminPage);
  creationAttempted = true;
  const createUser = await browserFetch(adminPage, "/api/system/managed-users", {
    method: "POST", body: { username, displayName, roleCode: "WAREHOUSE", password, enabled: true,
      accountSetCodes: ["BLD-TEST"], defaultAccountSetCode: "BLD-TEST" }
  });
  createStatus = createUser.status;
  result.createStatus = createStatus;
  assert(createStatus === 200, `admin should strictly create this A62 user, got ${createStatus}`);
  const createdUsers = (JSON.parse(createUser.text).users ?? []).filter((user) => user.username === username);
  assert(createdUsers.length === 1 && uuidPattern.test(createdUsers[0]?.id), "exactly one created A62 UUID should be returned");
  userId = createdUsers[0].id;
  result.userId = userId;
  baseline = resolveCleanupIdentity();
  assert(baseline, "A62 created identity must have exact creation provenance");

  await userPage.goto(frontendUrl, { waitUntil: "networkidle" });
  await userPage.getByTestId("login-username").fill(username);
  await userPage.getByTestId("login-password").fill(wrongPassword);
  await userPage.getByTestId("login-account-set").selectOption("BLD-TEST");
  await userPage.getByTestId("login-remember").uncheck();
  for (let attempt = 1; attempt <= 5; attempt += 1) await submitWrongPassword(userPage, attempt);
  await userPage.getByTestId("login-message").filter({ hasText: "锁定" }).waitFor({ state: "visible" });
  result.loginLockedMessageVisible = true;

  await adminPage.getByTestId("module-系统设置").hover();
  await adminPage.getByTestId("entry-user-role-list").click();
  await adminPage.getByTestId(`managed-user-${username}`).click();
  await adminPage.getByTestId("managed-user-lock-state").filter({ hasText: "已锁定" }).waitFor({ state: "visible" });
  const lockedScreenshot = path.join(runDir, "user-locked.png");
  await adminPage.screenshot({ path: lockedScreenshot, fullPage: true });
  result.screenshots.push(path.relative(rootDir, lockedScreenshot));
  result.administratorSawLocked = true;
  const unlockPath = `/api/system/managed-users/${encodeURIComponent(username)}/unlock`;
  const [unlockRequest] = await Promise.all([
    adminPage.waitForRequest((request) => request.method() === "PUT"
      && new URL(request.url()).pathname === unlockPath, { timeout: 10000 }),
    adminPage.getByTestId("managed-user-unlock").click()
  ]);
  const unlockResponse = await unlockRequest.response();
  assert(unlockResponse && !(await unlockResponse.finished()) && unlockResponse.status() === 200,
    "A62 administrator unlock must receive its own successful response");
  await adminPage.getByTestId("user-management-message").filter({ hasText: "账号锁定已解除" }).waitFor({ state: "visible" });
  await adminPage.getByTestId("managed-user-lock-state").filter({ hasText: "未锁定" }).waitFor({ state: "visible" });
  const unlockedScreenshot = path.join(runDir, "user-unlocked.png");
  await adminPage.screenshot({ path: unlockedScreenshot, fullPage: true });
  result.screenshots.push(path.relative(rootDir, unlockedScreenshot));
  result.administratorSawUnlocked = true;

  await loginAs(userPage, username, password, "仓库员", "BLD-TEST");
  await rememberBrowserCookies();
  result.correctPasswordWarehouseLogin = true;
  await logout(userPage);
  const logResponse = await browserFetch(adminPage,
    `/api/lists/operation-log-list?scope=platform&keyword=${encodeURIComponent(userId)}&page=1&pageSize=200`);
  assert(logResponse.status === 200, `operation log list should load, got ${logResponse.status}`);
  const unlockRows = (JSON.parse(logResponse.text).rows ?? []).filter((row) => row.action === "UNLOCK_USER" && row.status === "成功"
    && row.targetType === "sys_user" && row.targetId === userId && row.targetNo === username
    && row.actorUsername === adminIdentity.username);
  assert(unlockRows.length >= 1, `expected at least 1 exact A62 UNLOCK_USER row, got ${unlockRows.length}`);
  result.unlockRows = unlockRows.length;
  result.unlockLogIds = unlockRows.map((row) => row.id);
} catch (error) {
  failure = error;
} finally {
  async function attemptCleanup(action) {
    try { await action(); } catch (error) { cleanupFailures.push(error); }
  }
  await attemptCleanup(rememberBrowserCookies);
  if (adminPage) await attemptCleanup(async () => {
    if (await adminPage.getByTestId("content-area").isVisible()) await logout(adminPage);
    result.cleanup.administratorBrowserLogout = true;
  });
  if (browser) await attemptCleanup(async () => {
    await browser.close(); result.cleanup.browserClosed = true;
  });
  for (const cookie of userCookies) await attemptCleanup(async () => {
    let snapshot;
    try { snapshot = captureRedisSessionForCookie(cookie, username); }
    catch (error) { if (error.code !== "REGRESSION_REDIS_SESSION_NOT_FOUND") throw error; }
    await logoutApiSession(apiBase, cookie);
    if (snapshot) assert(verifyRedisSessionReleased(snapshot).total === 0, "A62 owned session must be released");
  });
  result.cleanup.employeeCookieCount = userCookies.size;
  await attemptCleanup(async () => { result.cleanup.managedUser = await cleanupManagedUser(); });
}
result.ok = !failure && cleanupFailures.length === 0 && result.cleanup.managedUser?.cleaned === true;
if (failure) result.error = safeError(failure);
if (cleanupFailures.length) result.cleanupErrors = cleanupFailures.map(safeError);
result.finishedAt = new Date().toISOString();
result.elapsedMilliseconds = Date.parse(result.finishedAt) - Date.parse(result.startedAt);
await writeFile(resultPath, JSON.stringify(result, null, 2) + "\n", { flag: "wx" });
console.log(JSON.stringify(result, null, 2));
if (!result.ok) process.exitCode = 1;
