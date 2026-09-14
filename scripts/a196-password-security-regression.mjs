#!/usr/bin/env node
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { pbkdf2Sync, randomBytes, timingSafeEqual } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { chromium } from "playwright";
import { createIsolatedAdminSessionFixture, loginAs, openPasswordChange,
  captureRedisSessionForCookie, verifyRedisSessionReleased } from "./helpers/regression-auth.mjs";
import { encodePassword } from "./helpers/password-hash.mjs";

const root = path.resolve(import.meta.dirname, "..");
const apiBase = process.env.JDY_API_BASE || "http://127.0.0.1:8080";
const frontend = process.env.JDY_FRONTEND_URL || "http://127.0.0.1:5173/";
const container = process.env.JDY_POSTGRES_CONTAINER || "jdy-erp-postgres";
const database = process.env.JDY_POSTGRES_DATABASE || "jdy_erp";
const user = process.env.JDY_DATABASE_USER || "jdy";
const token = randomBytes(8).toString("hex");
const username = `a196_${token}`;
const displayName = `A196 密码验收 ${token}`;
const oldPassword = ` A196!a${randomBytes(14).toString("hex")}中 `;
const changedPassword = ` A196!b${randomBytes(14).toString("hex")}文 `;
const resetPassword = ` A196!c${randomBytes(14).toString("hex")}新 `;
const secrets = new Set([oldPassword, changedPassword, resetPassword]);
const cookies = new Set();
const hashes = new Set();
const result = { ok: false, generatedAt: new Date().toISOString(), assertions: [], cleanup: false };
const screenshotDir = path.join(root, "verification/a196");
let admin, browser, context, userId;
let creationAttempted = false;
const nativeFetch = globalThis.fetch.bind(globalThis);
function check(value, message) { assert(value, message); result.assertions.push(message); }
function literal(value) { return `'${String(value).replaceAll("'", "''")}'`; }
function sql(statement) {
  return execFileSync("docker", ["exec", "-i", container, "psql", "-X", "-v", "ON_ERROR_STOP=1", "-qAt", "-U", user, "-d", database],
    { input: statement, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] }).trim();
}
async function request(endpoint, { cookie = "", method = "GET", body } = {}) {
  const response = await nativeFetch(`${apiBase}${endpoint}`, { method,
    headers: { ...(cookie ? { Cookie: cookie } : {}), ...(body ? { "Content-Type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(15000) });
  const text = await response.text();
  for (const secret of secrets) assert(!text.includes(secret), "API response contains a supplied credential");
  assert(!text.includes("{pbkdf2-sha256-v1}"), "API response contains a stored credential");
  return { status: response.status, text };
}
function ownedRow() {
  return JSON.parse(sql(`SELECT COALESCE((SELECT row_to_json(u) FROM (SELECT id::text, username, display_name, password_hash, session_generation FROM public.sys_user WHERE username=${literal(username)}) u), 'null'::json)`));
}
function passwordMatches(password, encoded) {
  if (!/^\{pbkdf2-sha256-v1\}[0-9a-f]{96}$/.test(encoded)) return false;
  const bytes = Buffer.from(encoded.slice("{pbkdf2-sha256-v1}".length), "hex");
  return timingSafeEqual(pbkdf2Sync(password, bytes.subarray(0, 16), 600_000, 32, "sha256"), bytes.subarray(16));
}
function resolveCleanupIdentity() {
  if (!creationAttempted) return null;
  const owned = ownedRow();
  if (!owned) {
    assert(!userId, "cleanup refuses disappearance of a previously verified user");
    return null;
  }
  assert(owned.username === username && owned.display_name === displayName
    && (!userId || owned.id === userId), "cleanup refuses identity drift");
  // A request may commit before its response is lost. Recover only this unique
  // account with one of the random credentials supplied by this exact run.
  assert(hashes.has(owned.password_hash)
    || [oldPassword, changedPassword, resetPassword].some(password => passwordMatches(password, owned.password_hash)),
  "cleanup refuses credential drift");
  secrets.add(owned.password_hash);
  return owned;
}
function cleanupUserSql(owned) {
  return `BEGIN;
    DO $a196_cleanup$
    BEGIN
      PERFORM id FROM public.sys_user WHERE id=${literal(owned.id)}::uuid FOR UPDATE;
      IF NOT EXISTS (SELECT 1 FROM public.sys_user WHERE id=${literal(owned.id)}::uuid
          AND username=${literal(username)} AND display_name=${literal(displayName)}
          AND password_hash=${literal(owned.password_hash)}) THEN
        RAISE EXCEPTION 'A196 cleanup ownership drift';
      END IF;
      DELETE FROM public.sys_session_account_scope WHERE user_id=${literal(owned.id)}::uuid;
      DELETE FROM public.sys_user_account_set WHERE user_id=${literal(owned.id)}::uuid;
      DELETE FROM public.sys_user_role WHERE user_id=${literal(owned.id)}::uuid;
      DELETE FROM public.sys_operation_log
        WHERE (operated_by=${literal(owned.id)}::uuid AND actor_username=${literal(username)})
          OR (target_id=${literal(owned.id)}::uuid AND actor_type='ANONYMOUS');
      DELETE FROM public.sys_user WHERE id=${literal(owned.id)}::uuid;
    END $a196_cleanup$;
    COMMIT;`;
}
function verifyStored(password, previous = "") {
  const row = ownedRow();
  check(row.id === userId && row.display_name === displayName, "API-created identity remains the exact owned user");
  check(/^\{pbkdf2-sha256-v1\}[0-9a-f]{96}$/.test(row.password_hash), "API stores only the versioned random-salt hash");
  check(row.password_hash !== previous, "credential change replaces the stored hash");
  hashes.add(row.password_hash); secrets.add(row.password_hash);
  const bytes = Buffer.from(row.password_hash.slice("{pbkdf2-sha256-v1}".length), "hex");
  check(timingSafeEqual(pbkdf2Sync(password, bytes.subarray(0, 16), 600_000, 32, "sha256"), bytes.subarray(16)), "Unicode and surrounding spaces retain their exact password meaning");
  return row;
}
async function rememberBrowserCookies() {
  for (const cookie of await context.cookies()) if (cookie.name === "SESSION") {
    const value = `${cookie.name}=${cookie.value}`; cookies.add(value); secrets.add(value); secrets.add(cookie.value);
  }
}
function sanitize(error) {
  let text = String(error?.message || error);
  for (const secret of secrets) text = text.replaceAll(secret, "[redacted]");
  return text;
}
try {
  await mkdir(screenshotDir, { recursive: true });
  admin = createIsolatedAdminSessionFixture(apiBase, { label: "a196_password", allowForcedRedisRelease: true });
  for (const secret of admin.sensitiveArtifactValues()) secrets.add(secret);
  const adminCookie = await admin.login(); secrets.add(adminCookie);
  assert.equal(ownedRow(), null, "run-unique account must not already exist");
  creationAttempted = true;
  const created = await request("/api/system/managed-users", { cookie: adminCookie, method: "POST", body: {
    username, displayName, password: oldPassword, roleCode: "WAREHOUSE", enabled: true,
    accountSetCodes: ["BLD-TEST"], defaultAccountSetCode: "BLD-TEST"
  } });
  if (process.argv.includes("--test-fault-after-create")) throw new Error("A196 injected client failure after committed create");
  check(created.status === 200, "ADMIN creates a normal account through the public API");
  check(resolveCleanupIdentity()?.username === username, "committed create can be recovered before its response identity is consumed");
  userId = ownedRow().id;
  const first = verifyStored(oldPassword);
  const grants = sql(`SELECT row_to_json(x) FROM (SELECT (SELECT jsonb_agg(r ORDER BY role_id) FROM public.sys_user_role r WHERE user_id=${literal(userId)}::uuid) roles, (SELECT jsonb_agg(g ORDER BY id) FROM public.sys_user_account_set g WHERE user_id=${literal(userId)}::uuid) grants) x`);
  browser = await chromium.launch({ headless: true });
  context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  await page.goto(frontend, { waitUntil: "networkidle" });
  await page.getByRole("checkbox", { name: "记住账号密码和账套" }).uncheck();
  await loginAs(page, username, oldPassword, "仓库员");
  await rememberBrowserCookies();
  const oldCookie = [...cookies].at(-1);
  await openPasswordChange(page);
  await page.getByTestId("password-current").fill(oldPassword);
  await page.getByTestId("password-new").fill("weak");
  await page.getByTestId("password-confirm").fill("weak");
  await page.getByTestId("password-submit").click();
  await page.getByTestId("password-message").filter({ hasText: "强度" }).waitFor();
  check(true, "real password dialog rejects weak new passwords");
  await page.getByTestId("password-new").fill(changedPassword);
  await page.getByTestId("password-confirm").fill(changedPassword);
  await page.screenshot({ path: path.join(screenshotDir, "password-change.png"), fullPage: true, mask: [page.locator('input[type="password"]')] });
  await page.getByTestId("password-submit").click();
  await page.getByTestId("login-message").filter({ hasText: "密码已修改" }).waitFor();
  const changed = verifyStored(changedPassword, first.password_hash);
  check(changed.session_generation === first.session_generation + 1, "own password change advances exactly one session generation");
  check((await request("/api/system/managed-users", { cookie: oldCookie })).status === 401, "own password change invalidates the previous browser session");
  const rejected = await request("/api/system/login", { method: "POST", body: { username, password: oldPassword, accountSetCode: "BLD-TEST" } });
  check(rejected.status === 401, "the old password cannot log in after a successful change");
  await loginAs(page, username, changedPassword, "仓库员");
  await rememberBrowserCookies();
  const changedCookie = [...cookies].at(-1);
  const reset = await request(`/api/system/managed-users/${username}/password`, { cookie: adminCookie, method: "PUT", body: { password: resetPassword } });
  check(reset.status === 200, "ADMIN resets the account through the same hashed credential path");
  const resetRow = verifyStored(resetPassword, changed.password_hash);
  check(resetRow.session_generation === changed.session_generation + 1, "ADMIN reset advances exactly one session generation");
  check((await request("/api/system/managed-users", { cookie: changedCookie })).status === 401, "ADMIN reset invalidates the existing browser session");
  await page.reload({ waitUntil: "networkidle" });
  await loginAs(page, username, resetPassword, "仓库员");
  await rememberBrowserCookies();
  await page.screenshot({ path: path.join(screenshotDir, "password-relogin.png"), fullPage: true, mask: [page.locator('input[type="password"]')] });
  check(true, "real browser logs in with the reset password and correct role/account set");
  check(sql(`SELECT row_to_json(x) FROM (SELECT (SELECT jsonb_agg(r ORDER BY role_id) FROM public.sys_user_role r WHERE user_id=${literal(userId)}::uuid) roles, (SELECT jsonb_agg(g ORDER BY id) FROM public.sys_user_account_set g WHERE user_id=${literal(userId)}::uuid) grants) x`) === grants, "password changes preserve exact role and account-set grants");
  const logs = sql(`SELECT COALESCE(jsonb_agg(l), '[]') FROM public.sys_operation_log l WHERE operated_by IN (${literal(userId)}::uuid,${literal(admin.userId)}::uuid) OR target_id=${literal(userId)}::uuid`);
  for (const secret of secrets) assert(!logs.includes(secret), "operation logs disclose a test credential");
  check(!logs.includes("{pbkdf2-sha256-v1}"), "operation logs contain neither passwords nor hashes");
  const cleanupCandidate = resolveCleanupIdentity();
  const rejectedCleanup = { ...cleanupCandidate, password_hash: encodePassword("A196!wrong-ownership-only") };
  assert.throws(() => sql(cleanupUserSql(rejectedCleanup)), /A196 cleanup ownership drift/);
  check(ownedRow().password_hash === cleanupCandidate.password_hash
    && sql(`SELECT row_to_json(x) FROM (SELECT (SELECT jsonb_agg(r ORDER BY role_id) FROM public.sys_user_role r WHERE user_id=${literal(userId)}::uuid) roles, (SELECT jsonb_agg(g ORDER BY id) FROM public.sys_user_account_set g WHERE user_id=${literal(userId)}::uuid) grants) x`) === grants,
  "cleanup checks ownership under the row lock before changing any account grants");
  // Measure the shared fixture implementation, not an estimate of backend request latency.
  const encodeMs = [], verifyMs = [];
  for (let index = 0; index < 33; index += 1) {
    let started = performance.now(); const encoded = encodePassword(resetPassword); const elapsed = performance.now() - started;
    const bytes = Buffer.from(encoded.slice("{pbkdf2-sha256-v1}".length), "hex");
    started = performance.now(); assert(timingSafeEqual(pbkdf2Sync(resetPassword, bytes.subarray(0, 16), 600_000, 32, "sha256"), bytes.subarray(16)));
    if (index >= 3) { encodeMs.push(elapsed); verifyMs.push(performance.now() - started); }
  }
  function metrics(values) { values.sort((a, b) => a - b); return { count: values.length, p50Ms: Math.round(values[14]), p95Ms: Math.round(values[28]) }; }
  result.performance = { runtime: `Node ${process.version} crypto PBKDF2-HMAC-SHA256 600000, 3 warmups`, encode: metrics(encodeMs), verify: metrics(verifyMs) };
  result.screenshots = ["verification/a196/password-change.png", "verification/a196/password-relogin.png"];
  result.ok = true;
} catch (error) {
  result.failure = sanitize(error); process.exitCode = 1;
} finally {
  const cleanupErrors = [];
  async function attemptCleanup(action) {
    try { await action(); } catch (error) { cleanupErrors.push(sanitize(error)); }
  }
  if (context) await attemptCleanup(rememberBrowserCookies);
  if (browser) await attemptCleanup(() => browser.close());
  for (const cookie of cookies) {
    await attemptCleanup(async () => {
      let snapshot;
      try { snapshot = captureRedisSessionForCookie(cookie, username); }
      catch (error) { if (error.code !== "REGRESSION_REDIS_SESSION_NOT_FOUND") throw error; }
      await request("/api/system/logout", { cookie, method: "POST" });
      if (snapshot) assert.equal(verifyRedisSessionReleased(snapshot).total, 0, "owned session must be released");
    });
  }
  await attemptCleanup(async () => {
    const owned = resolveCleanupIdentity();
    if (!owned) return;
    sql(cleanupUserSql(owned));
    assert.equal(sql(`SELECT count(*) FROM public.sys_user WHERE id=${literal(owned.id)}::uuid OR username=${literal(username)}`), "0", "owned account must be removed");
  });
  if (admin) await attemptCleanup(async () => {
    const closed = await admin.cleanup({ allowForcedRedisRelease: true }); assert(closed.closed, "ADMIN fixture must close");
  });
  result.cleanup = cleanupErrors.length === 0;
  if (!result.cleanup) { result.cleanupFailures = cleanupErrors; result.ok = false; process.exitCode = 1; }
  await mkdir(path.join(root, "verification"), { recursive: true });
  await writeFile(path.join(root, "verification/a196-password-security-regression.json"), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result));
}
