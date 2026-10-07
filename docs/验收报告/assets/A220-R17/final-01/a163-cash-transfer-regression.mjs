#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { randomUUID, createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";
import {
  createIsolatedAdminSessionFixture,
  createIsolatedRoleSessionFixture
} from "./helpers/regression-auth.mjs";
import { createOwnedAccountSetFixture } from "./helpers/regression-owned-account-set-fixture.mjs";

const rootDir = path.resolve(import.meta.dirname, "..");
const apiBase = "http://127.0.0.1:8080";
const frontendUrl = "http://127.0.0.1:5173/";
const batch = `${new Date().toISOString().replace(/\D/g, "").slice(0, 14)}-${randomUUID().replaceAll("-", "").slice(0, 8)}`;
const resultPath = path.join(rootDir, "verification/a163-cash-transfer-regression.json");
const screenshotDir = path.join(rootDir, "verification/playwright");
const accountCodes = { cnySource: `A163-CNY-S-${batch}`, cnyTarget: `A163-CNY-T-${batch}`, usd: `A163-USD-${batch}` };
const snapshotCodes = Object.fromEntries(["A", "B", "C", "D"].map((suffix) => [suffix.toLowerCase(), `A184-SNAP-${batch}-${suffix}`]));
let tenantCode = "";
const tenantCodes = { source: `A163-T-S-${batch}`, target: `A163-T-T-${batch}` };
const transferOnlyFixture = { roleCode: `A163CT-${batch}`.toUpperCase(), roleId: randomUUID(), permissionId: randomUUID() };
const recoveryDirectory = path.join(rootDir, "verification", "a210-r8-recovery", batch, "business-recovery");
const actorFixtures = {}, actorCookies = new Map(), pendingRequests = new Set(), browserWrites = new Map(), browsers = new Set();
const publicOwnedAccountIds = new Map(), tenantOwnedAccountIds = new Map();
const transferIntents = [], disabledAccounts = [];
let creator = null, identity = null, ownedAccountSet = null, ownedAccount = null;
let warehouseCookie = "", transferOnlyCookie = "", adminCookie = "", tenantCookie = "", tenantSchema = "";
let globalActorOrphanBaseline = null, roleSnapshot = null, roleAttempted = false;
let requestOutcomeUncertain = false, clientClosureFailed = false, cleanupSqlUncertain = false;
let permissionEvidence = null, evidence = null, primaryError = null, businessComplete = false;
let recoveryIndex = 0, ownedNumberRecorded = false, tenantRestoreSnapshot = null;
let transferOnlyLogSnapshot = null;
const cleanupEvidence = { attempted: false, disabledAccounts, phaseErrors: [], requestsDrained: false, identitiesClosed: false,
  businessRestored: false, publicBusinessRetained: true, tenantBusinessRestored: false };

function safeError(error) {
  let text = error instanceof Error ? error.message : String(error);
  const secrets = new Set([...actorCookies.values()].flatMap(cookies => [...cookies]));
  for (const actor of Object.values(actorFixtures)) for (const value of actor.sensitiveArtifactValues()) secrets.add(value);
  for (const secret of [...secrets].filter(Boolean).sort((a, b) => b.length - a.length)) {
    text = text.replaceAll(secret, "[REDACTED]").replaceAll(JSON.stringify(secret).slice(1, -1), "[REDACTED]");
  }
  return text.slice(0, 2400);
}
function persistRecovery(stage) {
  mkdirSync(recoveryDirectory, { recursive: true, mode: 0o700 });
  const filename = path.join(recoveryDirectory, `${String(recoveryIndex++).padStart(4, "0")}-${stage}.json`);
  const data = { batch, stage, capturedAt: new Date().toISOString(), ownedAccount,
    ownedController: ownedAccountSet?.evidence() ?? null,
    actors: Object.fromEntries(Object.entries(actorFixtures).map(([key, actor]) => [key, { userId: actor.userId, username: actor.username,
      roleCode: actor.roleCode, generation: actor.requestFenceGeneration, registered: Boolean(ownedAccountSet?.hasActor(actor)) }])),
    transferOnlyFixture, roleAttempted, roleSnapshot, publicAccounts: [...publicOwnedAccountIds], tenantAccounts: [...tenantOwnedAccountIds],
    transferIntents, tenantRestoreSnapshot, transferOnlyLogSnapshot, ownedNumberRecorded, requestOutcomeUncertain, clientClosureFailed, cleanupSqlUncertain,
    cleanup: cleanupEvidence };
  writeFileSync(filename, `${JSON.stringify(data, null, 2)}\n`, { flag: "wx", mode: 0o600 });
  cleanupEvidence.recoveryPath = path.relative(rootDir, filename);
}
function trackOperation(operation, { businessWrite = false } = {}) {
  pendingRequests.add(operation);
  operation.then(() => pendingRequests.delete(operation), () => {
    if (businessWrite) requestOutcomeUncertain = true;
    pendingRequests.delete(operation);
  });
  return operation;
}
async function settlePendingRequests() {
  while (pendingRequests.size) await Promise.allSettled([...pendingRequests]);
}
function rememberActor(key, actor) {
  actorFixtures[key] = actor;
  actorCookies.set(actor, new Set());
  const login = actor.login;
  actor.login = async (...args) => {
    const cookie = await trackOperation(login(...args));
    actorCookies.get(actor).add(cookie);
    return cookie;
  };
  return actor;
}
function trackBrowserContext(context) {
  context.on("request", req => {
    const url = new URL(req.url());
    if (url.hostname !== "127.0.0.1" || !url.pathname.startsWith("/api/") || ["GET", "HEAD", "OPTIONS"].includes(req.method())) return;
    let resolve;
    const promise = new Promise(done => { resolve = done; });
    browserWrites.set(req, { promise, resolve });
  });
  context.on("response", response => {
    const req = response.request(), url = new URL(response.url());
    if (url.hostname !== "127.0.0.1" || !url.pathname.startsWith("/api/") || ["GET", "HEAD", "OPTIONS"].includes(req.method())) return;
    if (response.status() >= 500) requestOutcomeUncertain = true;
    if (req.method() === "POST" && url.pathname === "/api/cash-transfers/draft" && response.ok()) {
      const receipt = (async () => {
        const data = await response.json(), body = req.postDataJSON();
        assert(typeof data.id === "string" && typeof data.billNo === "string", "A163 browser transfer receipt must carry identity");
        transferIntents.push({ ...body, schema: "public", id: data.id, billNo: data.billNo });
        persistRecovery("browser-transfer-created");
      })();
      trackOperation(receipt, { businessWrite: true }).catch(() => {});
    }
  });
  const finish = (req, failed) => {
    const row = browserWrites.get(req);
    if (!row) return;
    if (failed) requestOutcomeUncertain = true;
    browserWrites.delete(req); row.resolve();
  };
  context.on("requestfinished", req => finish(req, false));
  context.on("requestfailed", req => finish(req, true));
  return context;
}
async function settleBrowserWrites() {
  let timer;
  try {
    await Promise.race([
      (async () => { while (browserWrites.size) await Promise.all([...browserWrites.values()].map(row => row.promise)); })(),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("A163 browser writes did not settle")), 30000); })
    ]);
  } catch (error) { requestOutcomeUncertain = true; throw error; }
  finally { clearTimeout(timer); }
}
async function closeBrowserClients() {
  const errors = [];
  try { await settleBrowserWrites(); } catch (error) { errors.push(error); }
  for (const browser of [...browsers]) {
    try { await browser.close(); assert(!browser.isConnected(), "A163 browser still connected"); browsers.delete(browser); }
    catch (error) { clientClosureFailed = true; errors.push(error); }
  }
  if (errors.length) throw new AggregateError(errors, "A163 browser closure failed");
}

function assert(condition, message) { if (!condition) throw new Error(message); }
async function request(cookie, pathname, options = {}) {
  const method = options.method ?? "GET";
  return trackOperation((async () => {
    const headers = new Headers(options.body === undefined ? undefined : { "Content-Type": "application/json" });
    const sessionCookie = cookie || adminCookie;
    assert(sessionCookie, "A163 requires an explicit owned session");
    headers.set("Cookie", sessionCookie);
    const response = await fetch(`${apiBase}${pathname}`, { method, headers, body: options.body === undefined ? undefined : JSON.stringify(options.body), signal: AbortSignal.timeout(30000) });
    const text = await response.text();
    if (!["GET", "HEAD", "OPTIONS"].includes(method) && response.status >= 500) requestOutcomeUncertain = true;
    const data = text ? JSON.parse(text) : {};
    if (method === "POST" && pathname === "/api/cash-transfers/draft" && response.ok) {
      assert(typeof data.id === "string" && typeof data.billNo === "string", "A163 transfer save receipt must carry identity");
      const schema = sessionCookie === tenantCookie ? tenantSchema : "public";
      transferIntents.push({ ...options.body, schema, id: data.id, billNo: data.billNo });
      persistRecovery("transfer-created");
    }
    return { status: response.status, text, data };
  })(), { businessWrite: !["GET", "HEAD", "OPTIONS"].includes(method) });
}
async function admin(pathname, options = {}) { const response = await request("", pathname, options); assert(response.status >= 200 && response.status < 300, `${options.method ?? "GET"} ${pathname} failed ${response.status}: ${response.text}`); return response.data; }
function scalar(sql) { return execFileSync("docker", ["exec", "jdy-erp-postgres", "psql", "-X", "-v", "ON_ERROR_STOP=1", "-U", "jdy", "-d", "jdy_erp", "-qAt", "-c", sql], { encoding: "utf8" }).trim(); }
function sqlLiteral(value) { return `'${String(value).replaceAll("'", "''")}'`; }
function schemaIdentifier(schema) { assert(/^[a-z][a-z0-9_]{0,62}$/.test(schema), `unsafe tenant schema: ${schema}`); return `"${schema}"`; }
function tenantScalar(schema, sql) { return scalar(`SET search_path TO ${schemaIdentifier(schema)}, public; ${sql}`).split("\n").at(-1); }
async function requireOk(cookie, pathname, options = {}) {
  const response = await request(cookie, pathname, options);
  assert(response.status >= 200 && response.status < 300, `${options.method ?? "GET"} ${pathname} failed ${response.status}: ${response.text}`);
  return response.data;
}
async function createAuditedAccount(cookie, code, name, currency, ownership) {
  const remark = `A163 ${batch}`;
  const schema = cookie === tenantCookie && tenantCookie ? tenantSchema : "public";
  assert(Number(scalar(`SELECT count(*) FROM ${schemaIdentifier(schema)}.md_financial_account WHERE code=${sqlLiteral(code)}`)) === 0, "A163 account code must be unused");
  const intent = { id: "", remark, code, name, currency, accountType: "CASH", schema };
  ownership.set(code, intent); persistRecovery("account-create-intent");
  const created = await requireOk(cookie, "/api/master-data/financialAccount", { method: "POST", body: { code, name, accountType: "CASH", currency, remark } });
  const id = String(created.id ?? "");
  assert(/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id), `created financial account must return an owned UUID: ${code}`);
  ownership.set(code, { ...intent, id }); persistRecovery("account-created");
  await requireOk(cookie, `/api/master-data/financialAccount/${encodeURIComponent(code)}/audit`, { method: "POST" });
  return id;
}
async function lifecycleLog(cookie, billNo, action) {
  const response = await requireOk(cookie, `/api/lists/operation-log-list?${new URLSearchParams({ keyword: billNo, page: "1", pageSize: "100" })}`);
  assert((response.rows ?? []).some((row) => row.targetNo === billNo && row.targetType === "cash_transfer" && row.action === action && row.status === "成功"), `operation log missing ${action} for ${billNo}`);
}

function jsonSql(statement) { return JSON.parse(scalar(statement)); }
function tableRowsSql(schema, table) { return `SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY id), '[]'::jsonb) FROM ${schemaIdentifier(schema)}.${schemaIdentifier(table)} r`; }
function roleStateSql() {
  return `SELECT jsonb_build_object('roles',(SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY id),'[]'::jsonb) FROM public.sys_role r WHERE id=${sqlLiteral(transferOnlyFixture.roleId)}::uuid OR code=${sqlLiteral(transferOnlyFixture.roleCode)}),
    'permissions',(SELECT COALESCE(jsonb_agg(to_jsonb(p) ORDER BY id),'[]'::jsonb) FROM public.sys_permission p WHERE role_id=${sqlLiteral(transferOnlyFixture.roleId)}::uuid OR id=${sqlLiteral(transferOnlyFixture.permissionId)}::uuid))`;
}
function createTransferRole() {
  assert(Object.values(jsonSql(roleStateSql())).every(rows => rows.length === 0), "A163 role UUID/code must be unused");
  roleAttempted = true; persistRecovery("role-intent");
  scalar(`BEGIN;
    INSERT INTO public.sys_role (id,code,name,enabled) VALUES (${sqlLiteral(transferOnlyFixture.roleId)}::uuid,${sqlLiteral(transferOnlyFixture.roleCode)},'A163 资金转账最小权限',TRUE);
    INSERT INTO public.sys_permission (id,role_id,permission_code,enabled) VALUES (${sqlLiteral(transferOnlyFixture.permissionId)}::uuid,${sqlLiteral(transferOnlyFixture.roleId)}::uuid,'finance.cash_transfer.audit',TRUE);
    COMMIT;`);
  roleSnapshot = jsonSql(roleStateSql());
  assert(sameJson(roleSnapshot, { roles: [{ id: transferOnlyFixture.roleId, code: transferOnlyFixture.roleCode,
    name: "A163 资金转账最小权限", enabled: true }], permissions: [{ id: transferOnlyFixture.permissionId,
    role_id: transferOnlyFixture.roleId, permission_code: "finance.cash_transfer.audit", enabled: true }] }),
  "A163 exact planned role and permission creation failed");
  persistRecovery("role-created");
}
function captureGlobalActorOrphans() {
  try {
    // Keep the complete PostgreSQL row text lossless, including JSONB numbers.
    // Existing external anomalies are protected state, never cleanup targets.
    const rows = jsonSql(`SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'id', l.id, 'actorId', l.operated_by, 'rowText', to_jsonb(l)::text
    ) ORDER BY l.id), '[]'::jsonb)
    FROM public.sys_operation_log l LEFT JOIN public.sys_user u ON u.id=l.operated_by
    WHERE l.operated_by IS NOT NULL AND u.id IS NULL`);
    const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
    assert(Array.isArray(rows), "Invalid external actor-log envelope");
    assert(rows.every((row, index) => row && typeof row === "object" && !Array.isArray(row)
      && Object.keys(row).sort().join(",") === "actorId,id,rowText"
      && typeof row.id === "string" && uuid.test(row.id)
      && typeof row.actorId === "string" && uuid.test(row.actorId)
      && typeof row.rowText === "string" && row.rowText.startsWith("{") && row.rowText.endsWith("}")
      && row.rowText.includes('"id":') && row.rowText.includes('"operated_by":')
      && (index === 0 || rows[index - 1].id < row.id)), "Invalid external actor-log rows");
    return rows;
  } catch {
    // Database/JSON errors may contain an external row or credential. Do not
    // expose their message, cause or command output through public recovery.
    throw new Error("A163 external actor-log snapshot read failed");
  }
}
function actorOrphanDigest(rows) {
  return createHash("sha256").update(JSON.stringify(canonicalJson(rows))).digest("hex");
}
async function initializeFixtures() {
  globalActorOrphanBaseline = captureGlobalActorOrphans();
  cleanupEvidence.globalActorOrphans = { baseline: globalActorOrphanBaseline.length, final: null,
    baselineSha256: actorOrphanDigest(globalActorOrphanBaseline), finalSha256: null, originalRowsPreserved: null };
  await mkdir(screenshotDir, { recursive: true });
  creator = rememberActor("creator", createIsolatedAdminSessionFixture(apiBase, { label: "a163_create", autoManageRequestFence: true, allowForcedRedisRelease: true }));
  ownedAccountSet = createOwnedAccountSetFixture({ rootDir, apiBase, runId: batch, label: "a163_main", sql: scalar, owner: creator });
  persistRecovery("before-account-create");
  ownedAccount = await ownedAccountSet.create();
  tenantCode = ownedAccount.code; tenantSchema = ownedAccount.schemaName;
  assert(ownedAccount.enabled && tenantSchema !== "public", "A163 requires the current run owned tenant");
  createTransferRole();
  identity = rememberActor("admin", createIsolatedAdminSessionFixture(apiBase, { label: "a163_admin", accountSetCodes: ["BLD-TEST", tenantCode], defaultAccountSetCode: "BLD-TEST", autoManageRequestFence: true, allowForcedRedisRelease: true }));
  await ownedAccountSet.registerActor(identity);
  const warehouse = rememberActor("warehouse", createIsolatedRoleSessionFixture(apiBase, { label: "a163_warehouse", roleCode: "WAREHOUSE", expectedRole: "仓库员", accountSetCodes: ["BLD-TEST"], autoManageRequestFence: true, allowForcedRedisRelease: true }));
  await ownedAccountSet.registerActor(warehouse);
  const transferOnly = rememberActor("transferOnly", createIsolatedRoleSessionFixture(apiBase, { label: "a163_cash", roleCode: transferOnlyFixture.roleCode, expectedRole: "A163 资金转账最小权限", accountSetCodes: ["BLD-TEST"], autoManageRequestFence: true, allowForcedRedisRelease: true }));
  await ownedAccountSet.registerActor(transferOnly);
  adminCookie = await identity.login("BLD-TEST");
  warehouseCookie = await warehouse.login("BLD-TEST");
  transferOnlyCookie = await transferOnly.login("BLD-TEST");
  persistRecovery("initialized");
}
async function runBusiness() {
const controller = await readFile(path.join(rootDir, "backend/src/main/java/com/jdy/erp/finance/api/CashTransferController.java"), "utf8");
for (const action of ["detail", "saveDraft", "audit", "reverse"]) assert(new RegExp(`@RequirePermission\\(\\"finance\\.cash_transfer\\.audit\\"\\)[\\s\\S]{0,260}?\\b${action}\\s*\\(`).test(controller), `${action} must require finance.cash_transfer.audit`);
const cashTransferService = await readFile(path.join(rootDir, "backend/src/main/java/com/jdy/erp/finance/application/CashTransferAppService.java"), "utf8");
const cashTransferForm = await readFile(path.join(rootDir, "frontend/src/modules/finance/CashTransferForm.vue"), "utf8");
assert(cashTransferService.includes("catch (DataIntegrityViolationException exception)") && cashTransferService.includes("资金转账事实已发生变化"), "cash-transfer fact conflicts must become a safe business 409");
assert(/response\.status >= 500[\s\S]{0,180}?资金转账处理失败，请刷新单据后重试。/.test(cashTransferForm), "cash-transfer UI must not render unknown 5xx database details");

const deniedDraft = await request(warehouseCookie, "/api/cash-transfers/draft", { method: "POST", body: {} });
const deniedAudit = await request(warehouseCookie, `/api/cash-transfers/A163-${batch}/audit`, { method: "POST" });
const deniedDetail = await request(warehouseCookie, `/api/cash-transfers/A163-${batch}`);
for (const denied of [deniedDraft, deniedAudit, deniedDetail]) assert(denied.status === 403 && denied.text.includes("finance.cash_transfer.audit"), `cash-transfer permission must fail closed: ${denied.status} ${denied.text}`);
const warehouseSelector = await request(warehouseCookie, "/api/lists/financial-account-settlement-selector?keyword=&page=1&pageSize=200&view=header");
assert(warehouseSelector.status === 403, `role without settle/transfer permission must not read account candidates: ${warehouseSelector.status}`);

const sourceId = await createAuditedAccount("", accountCodes.cnySource, "A163 CNY 转出", "CNY", publicOwnedAccountIds);
const targetId = await createAuditedAccount("", accountCodes.cnyTarget, "A163 CNY 转入", "CNY", publicOwnedAccountIds);
const usdId = await createAuditedAccount("", accountCodes.usd, "A163 USD 账户", "USD", publicOwnedAccountIds);
const snapshotIds = {};
for (const suffix of ["a", "b", "c"]) {
  snapshotIds[suffix] = await createAuditedAccount("", snapshotCodes[suffix], `A184 快照账户 ${suffix.toUpperCase()}`, "CNY", publicOwnedAccountIds);
}
const snapshotQuery = (page, snapshotToken = "") => `/api/lists/financial-account-settlement-selector?${new URLSearchParams({
  keyword: `A184-SNAP-${batch}`,
  page: String(page),
  pageSize: "2",
  view: "header",
  ...(snapshotToken ? { snapshotToken } : {})
})}`;
const snapshotFirst = await request(transferOnlyCookie, snapshotQuery(1));
assert(snapshotFirst.status === 200 && snapshotFirst.data?.total === 3 && snapshotFirst.data?.rows?.length === 2 && typeof snapshotFirst.data?.snapshotToken === "string" && snapshotFirst.data.snapshotToken.length > 20, "snapshot selector first page must return 2/3 rows and an opaque token");
const snapshotMissingToken = await request(transferOnlyCookie, snapshotQuery(2));
assert(snapshotMissingToken.status === 409 && snapshotMissingToken.text.includes("快照标识"), "snapshot selector continuation without a token must fail closed");
const snapshotPermissionFirst = await request(warehouseCookie, snapshotQuery(2, "forged-token"));
assert(snapshotPermissionFirst.status === 403, "selector permission must be checked before a forged snapshot token");
await admin(`/api/master-data/financialAccount/${encodeURIComponent(snapshotCodes.a)}/status`, { method: "PATCH", body: { status: "禁用" } });
snapshotIds.d = await createAuditedAccount("", snapshotCodes.d, "A184 快照账户 D", "CNY", publicOwnedAccountIds);
const snapshotStale = await request(transferOnlyCookie, snapshotQuery(2, snapshotFirst.data.snapshotToken));
assert(snapshotStale.status === 409 && snapshotStale.text.includes("数据已变化"), "equal-count account replacement must invalidate the old snapshot token");
const snapshotFreshFirst = await request(transferOnlyCookie, snapshotQuery(1));
const snapshotFreshSecond = await request(transferOnlyCookie, snapshotQuery(2, snapshotFreshFirst.data?.snapshotToken));
const snapshotFreshRows = [...(snapshotFreshFirst.data?.rows ?? []), ...(snapshotFreshSecond.data?.rows ?? [])];
assert(snapshotFreshFirst.status === 200 && snapshotFreshSecond.status === 200 && snapshotFreshFirst.data?.total === 3 && snapshotFreshSecond.data?.total === 3, "fresh snapshot traversal must preserve the equal replacement total");
assert(snapshotFreshFirst.data.snapshotToken === snapshotFreshSecond.data.snapshotToken && snapshotFreshFirst.data.snapshotToken !== snapshotFirst.data.snapshotToken, "fresh traversal must use one new stable token");
assert(JSON.stringify(snapshotFreshRows.map((row) => row.code)) === JSON.stringify([snapshotCodes.b, snapshotCodes.c, snapshotCodes.d]), "fresh snapshot traversal must return B/C/D without stale A");
assert(new Set(snapshotFreshRows.map((row) => row.id)).size === 3, "fresh snapshot traversal must not duplicate or omit account UUIDs");
await admin(`/api/master-data/financialAccount/${encodeURIComponent(snapshotCodes.a)}/status`, { method: "PATCH", body: { status: "启用" } });
const snapshotPagingEvidence = {
  initialTotal: snapshotFirst.data.total,
  missingToken: snapshotMissingToken.status,
  permissionBeforeToken: snapshotPermissionFirst.status,
  equalReplacement: snapshotStale.status,
  freshTotal: snapshotFreshFirst.data.total,
  freshCodes: snapshotFreshRows.map((row) => row.code),
  tokenChanged: snapshotFreshFirst.data.snapshotToken !== snapshotFirst.data.snapshotToken
};
const transferSelectors = [];
for (const [code, id] of [[accountCodes.cnySource, sourceId], [accountCodes.cnyTarget, targetId]]) {
  const selector = await request(transferOnlyCookie, `/api/lists/financial-account-settlement-selector?${new URLSearchParams({ keyword: code, page: "1", pageSize: "20", view: "header" })}`);
  assert(selector.status === 200 && Array.isArray(selector.data?.rows), `transfer-only role must read the minimal account selector for ${code}: ${selector.status}`);
  assert(selector.data.rows.some((row) => String(row.id) === id && String(row.code) === code), `transfer-only selector must return exact owned account ${code}`);
  transferSelectors.push({ code, status: selector.status, rowCount: selector.data.rows.length });
}
const deniedMasterList = await request(transferOnlyCookie, "/api/lists/financial-account-master-list?keyword=&page=1&pageSize=200&view=header");
const deniedMasterSelector = await request(transferOnlyCookie, "/api/lists/financial-account-master-selector?keyword=&page=1&pageSize=200&view=header");
const deniedAccountCode = `A183-DENIED-${batch}`;
const deniedAccountCreate = await request(transferOnlyCookie, "/api/master-data/financialAccount", { method: "POST", body: { code: deniedAccountCode, name: "A183 不得创建", accountType: "CASH", currency: "CNY" } });
const deniedAccountPatch = await request(transferOnlyCookie, `/api/master-data/financialAccount/${encodeURIComponent(accountCodes.cnySource)}`, { method: "PATCH", body: { version: 0, changes: { remark: "A183 denied patch" } } });
const deniedAccountAudit = await request(transferOnlyCookie, `/api/master-data/financialAccount/${encodeURIComponent(accountCodes.cnySource)}/audit`, { method: "POST" });
const deniedAccountStatus = await request(transferOnlyCookie, `/api/master-data/financialAccount/${encodeURIComponent(accountCodes.cnySource)}/status`, { method: "PATCH", body: { status: "禁用" } });
for (const denied of [deniedMasterList, deniedMasterSelector, deniedAccountCreate, deniedAccountPatch, deniedAccountAudit, deniedAccountStatus]) {
  assert(denied.status === 403, `transfer-only role must not gain account maintenance access: ${denied.status} ${denied.text}`);
}
assert(scalar(`SELECT count(*) FROM public.md_financial_account WHERE code=${sqlLiteral(deniedAccountCode)}`) === "0", "denied account create must leave no row");
const transferOnlyDraft = await requireOk(transferOnlyCookie, "/api/cash-transfers/draft", { method: "POST", body: { billDate: "2026-07-16", sourceAccountId: sourceId, targetAccountId: targetId, amount: 2.5, remark: `A183 transfer-only ${batch}` } });
const transferOnlyBillNo = String(transferOnlyDraft.billNo);
await requireOk(transferOnlyCookie, `/api/cash-transfers/${encodeURIComponent(transferOnlyBillNo)}/audit`, { method: "POST" });
const transferOnlyDetail = await request(transferOnlyCookie, `/api/cash-transfers/${encodeURIComponent(transferOnlyBillNo)}`);
assert(transferOnlyDetail.status === 200 && transferOnlyDetail.data?.document?.billNo === transferOnlyBillNo, "transfer-only role must retain its own document lifecycle detail");
const deniedExistingDetail = await request(warehouseCookie, `/api/cash-transfers/${encodeURIComponent(transferOnlyBillNo)}`);
assert(deniedExistingDetail.status === 403 && deniedExistingDetail.text.includes("finance.cash_transfer.audit"), "role without cash-transfer permission must not read an existing same-tenant transfer");
const authorizedMissingDetail = await request(transferOnlyCookie, `/api/cash-transfers/A184-MISSING-${encodeURIComponent(batch)}`);
assert(authorizedMissingDetail.status === 404 && authorizedMissingDetail.text.includes("资金转账单不存在"), "authorized detail lookup must preserve the not-found contract");
await requireOk(transferOnlyCookie, `/api/cash-transfers/${encodeURIComponent(transferOnlyBillNo)}/reverse`, { method: "POST" });
assert(scalar(`SELECT coalesce(sum(amount_delta), 0)::text FROM public.cash_transfer_fact f JOIN public.cash_transfer t ON t.id=f.cash_transfer_id WHERE t.bill_no=${sqlLiteral(transferOnlyBillNo)}`) === "0.00", "transfer-only lifecycle must reverse to exact zero");
permissionEvidence = {
  roleCode: transferOnlyFixture.roleCode,
  selectors: transferSelectors,
  masterList: deniedMasterList.status,
  masterSelector: deniedMasterSelector.status,
  masterWrites: [deniedAccountCreate.status, deniedAccountPatch.status, deniedAccountAudit.status, deniedAccountStatus.status],
  neitherSelector: warehouseSelector.status,
  neitherDetail: deniedExistingDetail.status,
  authorizedMissingDetail: authorizedMissingDetail.status,
  lifecycleBillNo: transferOnlyBillNo
};
const zeroDraft = await admin("/api/cash-transfers/draft", { method: "POST", body: { billDate: "2026-07-16", sourceAccountId: sourceId, targetAccountId: targetId, amount: 0, remark: `A163 zero ${batch}` } });
const zeroNo = String(zeroDraft.billNo);
assert(scalar(`SELECT count(*) FROM public.cash_transfer_fact f JOIN public.cash_transfer t ON t.id=f.cash_transfer_id WHERE t.bill_no='${zeroNo}'`) === "0", "draft must not create cash facts");
const zeroAudit = await request("", `/api/cash-transfers/${encodeURIComponent(zeroNo)}/audit`, { method: "POST" });
assert(zeroAudit.status === 400 && zeroAudit.text.includes("必须大于 0"), `zero draft audit must be rejected: ${zeroAudit.text}`);
const crossCurrency = await request("", "/api/cash-transfers/draft", { method: "POST", body: { billDate: "2026-07-16", sourceAccountId: sourceId, targetAccountId: usdId, amount: 1 } });
assert(crossCurrency.status === 409 && crossCurrency.text.includes("同币种"), `cross-currency transfer must be rejected: ${crossCurrency.text}`);
const transfer = await admin("/api/cash-transfers/draft", { method: "POST", body: { billDate: "2026-07-16", sourceAccountId: sourceId, targetAccountId: targetId, amount: 12.5, remark: `A163 transfer ${batch}` } });
const billNo = String(transfer.billNo);
await admin(`/api/cash-transfers/${encodeURIComponent(billNo)}/audit`, { method: "POST" });
assert(scalar(`SELECT string_agg(amount_delta::text, ',' ORDER BY amount_delta) FROM public.cash_transfer_fact f JOIN public.cash_transfer t ON t.id=f.cash_transfer_id WHERE t.bill_no='${billNo}' AND posting_action='AUDIT'`) === "-12.50,12.50", "audit must create exact opposite same-currency facts");
const repeatAudit = await request("", `/api/cash-transfers/${encodeURIComponent(billNo)}/audit`, { method: "POST" });
assert(repeatAudit.status === 409, "repeated audit must be rejected");
await admin(`/api/cash-transfers/${encodeURIComponent(billNo)}/reverse`, { method: "POST" });
assert(scalar(`SELECT coalesce(sum(amount_delta), 0)::text FROM public.cash_transfer_fact f JOIN public.cash_transfer t ON t.id=f.cash_transfer_id WHERE t.bill_no='${billNo}'`) === "0.00", "reverse must restore the exact two-account net facts");
await admin(`/api/cash-transfers/${encodeURIComponent(billNo)}/audit`, { method: "POST" });
assert(scalar(`SELECT string_agg(DISTINCT posting_action || ':' || posting_version::text, ',' ORDER BY posting_action || ':' || posting_version::text) FROM public.cash_transfer_fact f JOIN public.cash_transfer t ON t.id=f.cash_transfer_id WHERE t.bill_no='${billNo}'`) === "AUDIT:1,AUDIT:3,REVERSE:2", "reaudit must append lifecycle-versioned facts");
assert(scalar(`SELECT coalesce(sum(amount_delta), 0)::text FROM public.cash_transfer_fact f JOIN public.cash_transfer t ON t.id=f.cash_transfer_id WHERE t.bill_no='${billNo}' AND f.account_id='${sourceId}'::uuid`) === "-12.50", "reaudit must restore the source account delta exactly once");
assert(scalar(`SELECT coalesce(sum(amount_delta), 0)::text FROM public.cash_transfer_fact f JOIN public.cash_transfer t ON t.id=f.cash_transfer_id WHERE t.bill_no='${billNo}' AND f.account_id='${targetId}'::uuid`) === "12.50", "reaudit must restore the target account delta exactly once");
await admin(`/api/cash-transfers/${encodeURIComponent(billNo)}/reverse`, { method: "POST" });
assert(scalar(`SELECT string_agg(DISTINCT posting_action || ':' || posting_version::text, ',' ORDER BY posting_action || ':' || posting_version::text) FROM public.cash_transfer_fact f JOIN public.cash_transfer t ON t.id=f.cash_transfer_id WHERE t.bill_no='${billNo}'`) === "AUDIT:1,AUDIT:3,REVERSE:2,REVERSE:4", "second reverse must append lifecycle version 4");
assert(scalar(`SELECT coalesce(sum(amount_delta), 0)::text FROM public.cash_transfer_fact f JOIN public.cash_transfer t ON t.id=f.cash_transfer_id WHERE t.bill_no='${billNo}'`) === "0.00", "second reverse must return both accounts to net zero");
await lifecycleLog("", billNo, "AUDIT"); await lifecycleLog("", billNo, "REVERSE");

const concurrent = await admin("/api/cash-transfers/draft", { method: "POST", body: { billDate: "2026-07-16", sourceAccountId: sourceId, targetAccountId: targetId, amount: 7, remark: `A163 concurrent ${batch}` } });
const concurrentBillNo = String(concurrent.billNo);
const concurrentAudits = await Promise.all([
  request("", `/api/cash-transfers/${encodeURIComponent(concurrentBillNo)}/audit`, { method: "POST" }),
  request("", `/api/cash-transfers/${encodeURIComponent(concurrentBillNo)}/audit`, { method: "POST" })
]);
assert(concurrentAudits.map((response) => response.status).sort((left, right) => left - right).join(",") === "200,409", `concurrent audit must admit exactly one write: ${concurrentAudits.map((response) => response.status)}`);
assert(scalar(`SELECT count(*) FROM public.cash_transfer_fact f JOIN public.cash_transfer t ON t.id=f.cash_transfer_id WHERE t.bill_no='${concurrentBillNo}' AND posting_action='AUDIT'`) === "2", "concurrent audit must write exactly two facts once");
await admin(`/api/cash-transfers/${encodeURIComponent(concurrentBillNo)}/reverse`, { method: "POST" });

tenantCookie = await identity.login(tenantCode);
const tenantSession = await requireOk(tenantCookie, "/api/system/session");
assert(tenantSession.tenant?.schemaName === tenantSchema && tenantSession.tenant?.code === tenantCode,
  "A163 tenant session must match the current run owned account");
const tenantSourceId = await createAuditedAccount(tenantCookie, tenantCodes.source, "A163 tenant CNY 转出", "CNY", tenantOwnedAccountIds);
const tenantTargetId = await createAuditedAccount(tenantCookie, tenantCodes.target, "A163 tenant CNY 转入", "CNY", tenantOwnedAccountIds);
const tenantTransfer = await requireOk(tenantCookie, "/api/cash-transfers/draft", { method: "POST", body: { billDate: "2026-07-16", sourceAccountId: tenantSourceId, targetAccountId: tenantTargetId, amount: 3, remark: `A163 tenant ${batch}` } });
const tenantBillNo = String(tenantTransfer.billNo);
ownedAccountSet.recordNumberedDocument("cashTransfer", tenantBillNo); ownedNumberRecorded = true;
persistRecovery("tenant-number-recorded");
await requireOk(tenantCookie, `/api/cash-transfers/${encodeURIComponent(tenantBillNo)}/audit`, { method: "POST" });
assert(tenantScalar(tenantSchema, `SELECT count(*) FROM cash_transfer_fact f JOIN cash_transfer t ON t.id=f.cash_transfer_id WHERE t.bill_no='${tenantBillNo}' AND posting_action='AUDIT'`) === "2", "tenant transfer must write its two facts inside the routed tenant");
assert(scalar(`SELECT count(*) FROM public.cash_transfer WHERE id='${String(tenantTransfer.id)}'::uuid`) === "0", "tenant transfer must not leak into public schema");
await requireOk(tenantCookie, `/api/cash-transfers/${encodeURIComponent(tenantBillNo)}/reverse`, { method: "POST" });

const browserEvidence = [];
let browserLifecycleBillNo = "";
for (const viewport of [{ width: 1440, height: 900, name: "wide" }, { width: 390, height: 844, name: "narrow" }]) {
  let browser = null, context = null;
  let browserCookie = "";
  let browserPrimaryError = null;
  try {
    try { browser = await chromium.launch({ headless: true }); }
    catch (error) { clientClosureFailed = true; throw error; }
    browsers.add(browser);
    context = trackBrowserContext(await browser.newContext({ viewport: { width: viewport.width, height: viewport.height } }));
    browserCookie = await trackOperation(identity.installInBrowser(context, "BLD-TEST"));
    actorCookies.get(identity).add(browserCookie);
    const page = await context.newPage();
    await page.goto(frontendUrl, { waitUntil: "networkidle" });
    const browserSession = await page.evaluate(async () => {
      const response = await fetch("/api/system/session");
      return { status: response.status, body: await response.json() };
    });
    assert(
      browserSession.status === 200
        && browserSession.body?.authenticated === true
        && browserSession.body?.user?.username === identity.username
        && browserSession.body?.user?.roleCode === "ADMIN"
        && browserSession.body?.tenant?.code === "BLD-TEST"
        && browserSession.body?.tenant?.schemaName === "public",
      `cash-transfer browser session mismatch: ${JSON.stringify(browserSession)}`
    );
    let selectorAttempts = 0;
    let selectorInjection = "pass";
    const selectorPattern = /\/api\/lists\/financial-account-settlement-selector\?/;
    if (viewport.name === "wide") {
      await page.route(selectorPattern, async (route) => {
        selectorAttempts += 1;
        if (selectorInjection === "failure") {
          selectorInjection = "pass";
          await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ message: "A183 simulated selector outage" }) });
          return;
        }
        if (selectorInjection === "empty") {
          selectorInjection = "pass";
          await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ page: 1, pageSize: 200, total: 0, snapshotToken: "a163-empty-snapshot-v1", rows: [] }) });
          return;
        }
        await route.continue();
      });
    }
    const initialSelectorResponsePromise = page.waitForResponse((response) => response.url().includes("/api/lists/financial-account-settlement-selector?"));
    await page.getByTestId("module-应收应付").hover().catch(() => page.getByTestId("module-应收应付").click());
    await page.getByTestId("entry-cash-transfer-form").click();
    const initialSelectorResponse = await initialSelectorResponsePromise;
    const initialSelectorPayload = await initialSelectorResponse.json();
    assert(initialSelectorResponse.status() === 200, `initial account selector request must succeed, got ${initialSelectorResponse.status()}`);
    assert(Array.isArray(initialSelectorPayload.rows) && Number(initialSelectorPayload.total) >= initialSelectorPayload.rows.length && typeof initialSelectorPayload.snapshotToken === "string" && initialSelectorPayload.snapshotToken.length > 20, "initial selector response must expose rows/total and an opaque snapshot token");
    const selectorHttp = {
      initial: { status: initialSelectorResponse.status(), rowCount: initialSelectorPayload.rows.length, total: Number(initialSelectorPayload.total) }
    };
    await page.getByTestId("cash-transfer-form").waitFor({ state: "visible" });
    const sourceSelect = page.getByTestId("cash-transfer-source-account");
    const targetSelect = page.getByTestId("cash-transfer-target-account");
    const waitForRunAccounts = () => page.waitForFunction(({ sourceAccountId, targetAccountId }) => {
      const source = document.querySelector('[data-testid="cash-transfer-source-account"]');
      const target = document.querySelector('[data-testid="cash-transfer-target-account"]');
      return source instanceof HTMLSelectElement
        && target instanceof HTMLSelectElement
        && Array.from(source.options).some((option) => option.value === sourceAccountId)
        && Array.from(target.options).some((option) => option.value === targetAccountId);
    }, { sourceAccountId: sourceId, targetAccountId: targetId });
    await waitForRunAccounts();
    if (viewport.name === "wide") {
      const initialSelectorAttempts = selectorAttempts;
      const expectedInitialPages = Math.max(1, Math.ceil(Number(initialSelectorPayload.total) / Number(initialSelectorPayload.pageSize || 200)));
      selectorHttp.initial.observedPages = initialSelectorAttempts;
      assert(initialSelectorAttempts === expectedInitialPages, `initial account load must issue one request per page without a duplicate mount reload: expected ${expectedInitialPages}, got ${initialSelectorAttempts}`);
      await sourceSelect.selectOption(sourceId);
      assert(!await targetSelect.locator(`option[value="${usdId}"]`).count(), "selecting a CNY source must remove the USD account from target candidates");
      await targetSelect.selectOption(sourceId);
      await page.getByTestId("save-sales-order").click();
      await page.getByTestId("form-message").filter({ hasText: "转出账户和转入账户不能相同" }).waitFor({ state: "visible" });
      await targetSelect.selectOption(targetId);
      assert(await page.getByTestId("cash-transfer-currency").inputValue() === "CNY", "initial successful selector load must support same-currency selection");
      selectorInjection = "failure";
      await page.getByTestId("new-document").click();
      const failedReloadResponsePromise = page.waitForResponse((response) => response.url().includes("/api/lists/financial-account-settlement-selector?"));
      await page.getByTestId("new-document-unsaved-confirm").click();
      const failedReloadResponse = await failedReloadResponsePromise;
      selectorHttp.reloadFailure = { status: failedReloadResponse.status(), rowCount: 0, total: 0 };
      assert(failedReloadResponse.status() === 503, `simulated account reload must return 503, got ${failedReloadResponse.status()}`);
      await page.getByTestId("cash-transfer-account-error").waitFor({ state: "visible" });
      assert(selectorAttempts === initialSelectorAttempts + 1, `new-document reload should add one failed request, got ${selectorAttempts - initialSelectorAttempts}`);
      assert(await sourceSelect.locator("option").count() === 1 && await targetSelect.locator("option").count() === 1, "failed account reload must clear all stale candidates");
      assert(await sourceSelect.inputValue() === "" && await targetSelect.inputValue() === "", "failed account reload must clear stale selections");
      assert(await page.getByTestId("cash-transfer-currency").inputValue() === "随账户确定", "failed account reload must clear the derived currency");
      selectorInjection = "empty";
      const emptyResponsePromise = page.waitForResponse((response) => response.url().includes("/api/lists/financial-account-settlement-selector?") && response.status() === 200);
      await page.getByTestId("cash-transfer-account-retry").click();
      const emptyResponse = await emptyResponsePromise;
      const emptyPayload = await emptyResponse.json();
      selectorHttp.empty = { status: emptyResponse.status(), rowCount: emptyPayload.rows?.length ?? -1, total: Number(emptyPayload.total) };
      assert(Array.isArray(emptyPayload.rows) && emptyPayload.rows.length === 0 && Number(emptyPayload.total) === 0, "successful empty selector response must use an exact zero rows/total contract");
      await page.getByTestId("cash-transfer-account-error").waitFor({ state: "hidden" });
      await page.getByTestId("cash-transfer-account-empty").waitFor({ state: "visible" });
      assert(await sourceSelect.locator("option").count() === 1 && await targetSelect.locator("option").count() === 1, "empty account result must render only placeholders");

      const recoveryResponsePromise = page.waitForResponse((response) => response.url().includes("/api/lists/financial-account-settlement-selector?") && response.status() === 200);
      await page.getByTestId("cash-transfer-account-retry").click();
      const recoveryResponse = await recoveryResponsePromise;
      const recoveryPayload = await recoveryResponse.json();
      selectorHttp.recovery = { status: recoveryResponse.status(), rowCount: recoveryPayload.rows?.length ?? -1, total: Number(recoveryPayload.total) };
      await page.getByTestId("cash-transfer-account-empty").waitFor({ state: "hidden" });
      await waitForRunAccounts();
      const expectedRecoveryPages = Math.max(1, Math.ceil(Number(recoveryPayload.total) / Number(recoveryPayload.pageSize || 200)));
      selectorHttp.recovery.observedPages = selectorAttempts - initialSelectorAttempts - 2;
      assert(selectorAttempts === initialSelectorAttempts + 2 + expectedRecoveryPages, `failure, empty and recovery path must add two injected responses plus ${expectedRecoveryPages} real pages, got ${selectorAttempts - initialSelectorAttempts}`);
    }
    const sourceOptionCount = await sourceSelect.locator("option").count();
    const targetOptionCount = await targetSelect.locator("option").count();
    assert(sourceOptionCount >= 3 && targetOptionCount >= 3, `cash-transfer selectors must render real candidates, got ${sourceOptionCount}/${targetOptionCount}`);

    if (viewport.name === "wide") {
      await sourceSelect.selectOption(sourceId);
      await targetSelect.selectOption(targetId);
      assert(await page.getByTestId("cash-transfer-currency").inputValue() === "CNY", "selecting same-currency accounts must set CNY");
      await page.getByTestId("cash-transfer-amount").fill("12.50");
      await page.getByTestId("cash-transfer-remark").fill(`A163 browser lifecycle ${batch}`);
      await page.getByTestId("save-sales-order").click();
      await page.getByTestId("form-message").filter({ hasText: "草稿已保存" }).waitFor({ state: "visible" });
      browserLifecycleBillNo = await page.getByTestId("cash-transfer-bill-no").inputValue();
      assert(/^ZJZZ\d{6}$/.test(browserLifecycleBillNo), `browser transfer bill no should match ZJZZ######, got ${JSON.stringify(browserLifecycleBillNo)}`);
      await page.getByTestId("audit-sales-order").click();
      await page.getByTestId("form-message").filter({ hasText: "审核成功" }).waitFor({ state: "visible" });
      await page.getByRole("button", { name: "反审核", exact: true }).click();
      await page.getByTestId("form-message").filter({ hasText: "反审核成功" }).waitFor({ state: "visible" });
      await page.getByTestId("audit-sales-order").click();
      await page.getByTestId("form-message").filter({ hasText: "审核成功" }).waitFor({ state: "visible" });
      await page.getByRole("button", { name: "反审核", exact: true }).click();
      await page.getByTestId("form-message").filter({ hasText: "反审核成功" }).waitFor({ state: "visible" });
    }
    const screenshot = `a163-${viewport.name}-cash-transfer-${batch}.png`;
    await page.screenshot({ path: path.join(screenshotDir, screenshot) });
    browserEvidence.push({
      viewport: `${viewport.width}x${viewport.height}`,
      session: {
        username: browserSession.body.user.username,
        roleCode: browserSession.body.user.roleCode,
        accountSetCode: browserSession.body.tenant.code,
        schemaName: browserSession.body.tenant.schemaName
      },
      selectorAttempts,
      selectorHttp,
      sourceOptionCount,
      targetOptionCount,
      lifecycleBillNo: viewport.name === "wide" ? browserLifecycleBillNo : "",
      screenshot: `verification/playwright/${screenshot}`
    });
  } catch (error) {
    browserPrimaryError = error;
  }
  const browserCleanupErrors = [];
  try {
    await settleBrowserWrites(); await settlePendingRequests();
    if (browser) { await browser.close(); assert(!browser.isConnected(), "A163 browser must close"); browsers.delete(browser); }
  } catch (error) { clientClosureFailed = true; browserCleanupErrors.push(safeError(error)); }
  if (browserCookie) {
    try { await trackOperation(identity.logout(browserCookie)); }
    catch (error) { browserCleanupErrors.push(safeError(error)); }
  }
  if (browserPrimaryError) {
    if (browserCleanupErrors.length > 0) {
      throw new AggregateError(
        [browserPrimaryError, ...browserCleanupErrors.map((message) => new Error(message))],
        `A163 browser regression failed: ${browserPrimaryError instanceof Error ? browserPrimaryError.message : String(browserPrimaryError)}; cleanup failed: ${browserCleanupErrors.join("; ")}`
      );
    }
    throw browserPrimaryError;
  }
  if (browserCleanupErrors.length > 0) throw new Error(`A163 browser session cleanup failed: ${browserCleanupErrors.join("; ")}`);
}

assert(/^ZJZZ\d{6}$/.test(browserLifecycleBillNo), "wide browser run must complete the cash-transfer lifecycle");
assert(scalar(`SELECT string_agg(DISTINCT posting_action || ':' || posting_version::text, ',' ORDER BY posting_action || ':' || posting_version::text) FROM public.cash_transfer_fact f JOIN public.cash_transfer t ON t.id=f.cash_transfer_id WHERE t.bill_no='${browserLifecycleBillNo}'`) === "AUDIT:1,AUDIT:3,REVERSE:2,REVERSE:4", "browser lifecycle must append four versioned posting legs");
assert(scalar(`SELECT coalesce(sum(amount_delta), 0)::text FROM public.cash_transfer_fact f JOIN public.cash_transfer t ON t.id=f.cash_transfer_id WHERE t.bill_no='${browserLifecycleBillNo}'`) === "0.00", "browser lifecycle cleanup reverse must return both accounts to net zero");

evidence = { ok: true, batch, billNo, accounts: { ...accountCodes, snapshot: snapshotCodes }, snapshotPaging: snapshotPagingEvidence, deniedWrites: [deniedDraft.status, deniedAudit.status], permissions: permissionEvidence, facts: { audit: "-12.50,12.50", lifecycleVersions: [1, 2, 3, 4], netAfterSecondReverse: "0.00", concurrentAuditStatuses: concurrentAudits.map((response) => response.status).sort((left, right) => left - right) }, tenant: { code: tenantCode, billNo: tenantBillNo, schema: tenantSchema }, browserLifecycleBillNo, browser: browserEvidence, cleanup: cleanupEvidence };
businessComplete = true;
}

function canonicalJson(value) {
  return Array.isArray(value) ? value.map(canonicalJson) : value && typeof value === "object"
    ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonicalJson(value[key])])) : value;
}
function sameJson(left, right) {
  return JSON.stringify(canonicalJson(left)) === JSON.stringify(canonicalJson(right));
}
function idsSql(rows) {
  assert(rows.every(row => /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(row.id)), "A163 invalid owned UUID");
  return rows.length ? rows.map(row => `${sqlLiteral(row.id)}::uuid`).join(",") : "NULL::uuid";
}
function accountRows(schema, ownership) {
  const rows = jsonSql(`SELECT COALESCE(jsonb_agg(to_jsonb(a) ORDER BY id),'[]'::jsonb) FROM ${schemaIdentifier(schema)}.md_financial_account a
    WHERE code IN (${[...ownership.keys()].map(sqlLiteral).join(",") || "NULL"})`);
  for (const [code, intent] of ownership) {
    const matches = rows.filter(row => row.code === code);
    if (!matches.length && !intent.id) continue;
    assert(matches.length === 1, "A163 account source disappeared or duplicated");
    const row = matches[0];
    assert((!intent.id || row.id === intent.id) && row.remark === intent.remark && row.name === intent.name
      && row.account_type === intent.accountType && row.currency === intent.currency,
    "A163 account exact source readback mismatch");
    // Readback identifies a source whose response could be lost. It never clears
    // requestOutcomeUncertain or grants deletion authority after an unknown write.
    if (!intent.id) { intent.id = row.id; persistRecovery("account-source-readback"); }
  }
  return rows;
}
function transferState(schema, accounts) {
  const expected = transferIntents.filter(row => row.schema === schema);
  const table = `${schemaIdentifier(schema)}.cash_transfer`;
  const transfers = jsonSql(`SELECT COALESCE(jsonb_agg(to_jsonb(t) ORDER BY id),'[]'::jsonb) FROM ${table} t
    WHERE source_account_id IN (${idsSql(accounts)}) OR target_account_id IN (${idsSql(accounts)})
       OR id IN (${idsSql(expected)})`);
  assert(transfers.length === expected.length, "A163 transfer source set changed");
  for (const transfer of transfers) {
    const intent = expected.find(row => row.id === transfer.id);
    assert(intent && transfer.bill_no === intent.billNo && transfer.source_account_id === intent.sourceAccountId
      && transfer.target_account_id === intent.targetAccountId && Number(transfer.amount) === Number(intent.amount)
      && transfer.bill_date === intent.billDate && transfer.remark === intent.remark && transfer.currency === "CNY",
    "A163 transfer immutable source fields changed");
    assert(["DRAFT", "AUDITED"].includes(transfer.status) && Number.isSafeInteger(transfer.version)
      && transfer.version >= 0 && transfer.version <= 4 && (transfer.status === "AUDITED") === (transfer.version % 2 === 1),
    "A163 unexpected transfer lifecycle version");
  }
  const facts = jsonSql(`SELECT COALESCE(jsonb_agg(to_jsonb(f) ORDER BY id),'[]'::jsonb) FROM ${schemaIdentifier(schema)}.cash_transfer_fact f
    WHERE cash_transfer_id IN (${idsSql(transfers)}) OR account_id IN (${idsSql(accounts)})`);
  const expectedLegs = [];
  for (const transfer of transfers) for (let version = 1; version <= transfer.version; version++) {
    const action = version % 2 ? "AUDIT" : "REVERSE";
    expectedLegs.push({ transferId: transfer.id, accountId: transfer.source_account_id, version, action,
      amount: Number(transfer.amount) * (action === "AUDIT" ? -1 : 1) });
    expectedLegs.push({ transferId: transfer.id, accountId: transfer.target_account_id, version, action,
      amount: Number(transfer.amount) * (action === "AUDIT" ? 1 : -1) });
  }
  assert(facts.length === expectedLegs.length, "A163 complete fact set changed");
  for (const leg of expectedLegs) assert(facts.filter(fact => fact.cash_transfer_id === leg.transferId
    && fact.account_id === leg.accountId && fact.posting_version === leg.version && fact.posting_action === leg.action
    && fact.currency === "CNY" && Number(fact.amount_delta) === leg.amount).length === 1, "A163 exact fact leg missing or changed");
  return { transfers, facts };
}
async function normalizeBusiness() {
  assert(!requestOutcomeUncertain && !clientClosureFailed && browsers.size === 0 && browserWrites.size === 0,
    "A163 uncertain requests or clients prohibit business recovery");
  for (const [schema, ownership] of [["public", publicOwnedAccountIds], [tenantSchema, tenantOwnedAccountIds]]) {
    if (!schema || (!ownership.size && !transferIntents.some(row => row.schema === schema))) continue;
    assert(identity, "A163 business recovery requires the original owned actor");
    // Later tenant/browser login may have invalidated an earlier session. Obtain
    // one proven route at a time; this does not retry an uncertain business write.
    const cookie = await identity.login(schema === "public" ? "BLD-TEST" : tenantCode);
    let accounts = accountRows(schema, ownership);
    const before = transferState(schema, accounts);
    persistRecovery("before-business-normalization");
    for (const transfer of before.transfers) if (transfer.status === "AUDITED") {
      await requireOk(cookie, `/api/cash-transfers/${encodeURIComponent(transfer.bill_no)}/reverse`, { method: "POST" });
    }
    const finalTransfers = transferState(schema, accounts);
    assert(finalTransfers.transfers.every(row => row.status === "DRAFT"), "A163 retained transfers must be drafts");
    for (const account of accounts) {
      const net = finalTransfers.facts.filter(row => row.account_id === account.id).reduce((sum, row) => sum + Number(row.amount_delta), 0);
      assert(Math.abs(net) < 0.000001, "A163 account facts must return to net zero");
      if (account.enabled) await requireOk(cookie, `/api/master-data/financialAccount/${encodeURIComponent(account.code)}/status`, { method: "PATCH", body: { status: "禁用" } });
    }
    accounts = accountRows(schema, ownership);
    assert(accounts.every(row => row.enabled === false), "A163 owned accounts must be disabled");
    for (const account of accounts) if (!disabledAccounts.includes(account.code)) disabledAccounts.push(account.code);
    if (schema !== "public") {
      if (!ownedNumberRecorded && finalTransfers.transfers.length) {
        assert(finalTransfers.transfers.length === 1, "A163 only one owned tenant transfer is permitted");
        ownedAccountSet.recordNumberedDocument("cashTransfer", finalTransfers.transfers[0].bill_no);
        ownedNumberRecorded = true;
      }
      tenantRestoreSnapshot = { schema, accounts, ...finalTransfers };
    }
  }
  if (businessComplete) {
    assert(publicOwnedAccountIds.size === 7 && tenantOwnedAccountIds.size === 2, "A163 successful fixture account counts changed");
    assert(disabledAccounts.length === 9, "A163 must disable 7 public and 2 owned tenant accounts");
    assert(tenantRestoreSnapshot?.transfers.length === 1 && tenantRestoreSnapshot.facts.length === 4,
      "A163 owned tenant must end with one draft and four exact versioned facts");
  }
  persistRecovery("business-normalized");
}
async function logoutSessions() {
  cleanupEvidence.sessionsLoggedOut = false;
  const errors = [];
  // Serial logout consumes its response and closes the dedicated client before
  // the next actor's synchronous Redis snapshot can begin.
  for (const actor of Object.values(actorFixtures)) for (const cookie of actorCookies.get(actor) ?? []) {
    try { await trackOperation(actor.logout(cookie)); }
    catch (error) { errors.push(error); }
  }
  if (errors.length) throw new AggregateError(errors, "A163 owned session logout failed");
  cleanupEvidence.sessionsLoggedOut = true;
}
function captureTransferOnlyLogs() {
  const actor = actorFixtures.transferOnly;
  if (!actor) return [];
  const rows = jsonSql(`SELECT COALESCE(jsonb_agg(to_jsonb(l) ORDER BY id),'[]'::jsonb) FROM public.sys_operation_log l
    WHERE operated_by=${sqlLiteral(actor.userId)}::uuid OR actor_username=${sqlLiteral(actor.username)}`);
  transferOnlyLogSnapshot = rows;
  persistRecovery("operation-logs-before-identity-cleanup");
  assert(rows.every(row => row.actor_type === "USER" && row.operated_by === actor.userId && row.actor_username === actor.username),
    "A163 transfer-only operation log attribution changed");
  if (businessComplete) assert(rows.length === 7, "A163 transfer-only actor must have exactly seven operation logs after logout");
  const ids = rows.map(row => row.id);
  idsSql(rows); assert(new Set(ids).size === ids.length, "A163 duplicate operation log IDs");
  cleanupEvidence.transferOnlyOperationLogs = { capturedIds: ids, capturedCount: ids.length,
    capturedAfterLogout: cleanupEvidence.sessionsLoggedOut === true, capturedAfterDrain: cleanupEvidence.requestsDrained === true,
    exactIdsAbsent: false, actorRowsAbsent: false };
  persistRecovery("operation-log-ids");
  return ids;
}
function verifyTransferOnlyLogs(ids) {
  const actor = actorFixtures.transferOnly;
  if (!actor) return;
  const counts = jsonSql(`SELECT jsonb_build_object('ids',(SELECT count(*) FROM public.sys_operation_log WHERE id IN (${idsSql(ids.map(id => ({ id })))})),
    'actor',(SELECT count(*) FROM public.sys_operation_log WHERE operated_by=${sqlLiteral(actor.userId)}::uuid OR actor_username=${sqlLiteral(actor.username)}),
    'user',(SELECT count(*) FROM public.sys_user WHERE id=${sqlLiteral(actor.userId)}::uuid OR username=${sqlLiteral(actor.username)}))`);
  assert(Object.values(counts).every(count => count === 0), "A163 transfer-only identity/log residue remains");
  assert(cleanupEvidence.transferOnlyOperationLogs, "A163 operation log IDs were not captured");
  Object.assign(cleanupEvidence.transferOnlyOperationLogs, { exactIdsAbsent: true, actorRowsAbsent: true,
    removedCapturedCount: ids.length, removalEvidence: "captured exact ID set and actor rows absent after auth fixture cleanup" });
}
function restoreOwnedBusiness() {
  if (!ownedAccount) return;
  assert(cleanupEvidence.requestsDrained && cleanupEvidence.sessionsLoggedOut && !requestOutcomeUncertain && !clientClosureFailed && !cleanupSqlUncertain,
    "A163 owned deletion requires proven clients and request fences");
  const schema = ownedAccount.schemaName;
  const snapshot = tenantRestoreSnapshot ?? { schema, accounts: [], transfers: [], facts: [] };
  assert(snapshot.schema === schema, "A163 owned schema mismatch");
  const objects = { cash_transfer_fact: snapshot.facts, cash_transfer: snapshot.transfers, md_financial_account: snapshot.accounts };
  const tables = jsonSql(`SELECT COALESCE(jsonb_agg(tablename ORDER BY tablename),'[]'::jsonb) FROM pg_tables WHERE schemaname=${sqlLiteral(schema)}`);
  assert(tables.length === 92, "A163 tenant table set changed");
  const catalogSql = `SELECT COALESCE(jsonb_agg(jsonb_build_object('id',c.oid,'definition',pg_get_constraintdef(c.oid),'from',c.conrelid::text,'to',c.confrelid::text) ORDER BY c.oid),'[]'::jsonb)
    FROM pg_constraint c WHERE c.contype='f' AND c.confrelid IN (${Object.keys(objects).map(table => `${sqlLiteral(`${schema}.${table}`)}::regclass`).join(",")})`;
  const catalog = jsonSql(catalogSql);
  const schemaOid = ownedAccountSet.evidence().schemaOid;
  assert(/^[0-9]+$/.test(String(schemaOid)), "A163 owned namespace identity is missing");
  const checks = Object.entries(objects).map(([table, rows]) => `IF (${tableRowsSql(schema, table)}) IS DISTINCT FROM ${sqlLiteral(JSON.stringify(rows))}::jsonb THEN RAISE EXCEPTION 'A163 complete ${table} row set drift'; END IF;`).join("\n");
  const deletions = Object.entries(objects).map(([table, rows]) => `
    -- Every inbound reference is checked before the individual table is deleted,
    -- including unknown cascading references. No ON DELETE CASCADE is trusted.
    FOR dependency IN SELECT c.*,n.nspname AS source_schema,r.relname AS source_table,
      a.attname AS source_column,b.attname AS target_column
      FROM pg_constraint c JOIN pg_class r ON r.oid=c.conrelid JOIN pg_namespace n ON n.oid=r.relnamespace
      LEFT JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=c.conkey[1]
      LEFT JOIN pg_attribute b ON b.attrelid=c.confrelid AND b.attnum=c.confkey[1]
      WHERE c.contype='f' AND c.confrelid=${sqlLiteral(`${schema}.${table}`)}::regclass
    LOOP
      IF array_length(dependency.conkey,1)<>1 OR array_length(dependency.confkey,1)<>1 OR dependency.target_column<>'id'
        OR dependency.source_schema<>${sqlLiteral(schema)} THEN RAISE EXCEPTION 'A163 unknown external/composite dependency'; END IF;
      EXECUTE format('SELECT count(*) FROM %I.%I WHERE %I IN (${idsSql(rows).replaceAll("'", "''")})',dependency.source_schema,dependency.source_table,dependency.source_column) INTO reference_count;
      IF reference_count<>0 THEN RAISE EXCEPTION 'A163 live dependency blocks exact row deletion'; END IF;
    END LOOP;
    DELETE FROM ${schemaIdentifier(schema)}.${schemaIdentifier(table)} WHERE id IN (${idsSql(rows)});
    GET DIAGNOSTICS deleted_count=ROW_COUNT;
    IF deleted_count<>${rows.length} THEN RAISE EXCEPTION 'A163 exact UUID deletion count mismatch'; END IF;
    IF EXISTS(SELECT 1 FROM ${schemaIdentifier(schema)}.${schemaIdentifier(table)}) THEN RAISE EXCEPTION 'A163 unexpected rows remain'; END IF;
  `).join("\n");
  persistRecovery("before-owned-restore");
  try {
    scalar(`BEGIN; SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='30s';
      ${tables.map(table => `LOCK TABLE ${schemaIdentifier(schema)}.${schemaIdentifier(table)} IN ACCESS EXCLUSIVE MODE;`).join("\n")}
      DO $a163_restore$ DECLARE dependency record; reference_count bigint; deleted_count bigint; BEGIN
        IF (SELECT oid::text FROM pg_namespace WHERE nspname=${sqlLiteral(schema)}) IS DISTINCT FROM ${sqlLiteral(schemaOid)} THEN RAISE EXCEPTION 'A163 owned namespace replaced'; END IF;
        IF (${catalogSql}) IS DISTINCT FROM ${sqlLiteral(JSON.stringify(catalog))}::jsonb THEN RAISE EXCEPTION 'A163 dependency catalog changed'; END IF;
        IF EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=${sqlLiteral(schema)} AND c.relname IN ('cash_transfer_fact','cash_transfer','md_financial_account')
          AND (c.relrowsecurity OR c.relforcerowsecurity OR EXISTS(SELECT 1 FROM pg_trigger t WHERE t.tgrelid=c.oid AND NOT t.tgisinternal)
          OR EXISTS(SELECT 1 FROM pg_rewrite w WHERE w.ev_class=c.oid) OR EXISTS(SELECT 1 FROM pg_inherits i WHERE i.inhrelid=c.oid OR i.inhparent=c.oid)))
          THEN RAISE EXCEPTION 'A163 unsupported deletion side effect'; END IF;
        ${checks}
        ${deletions}
      END $a163_restore$; COMMIT;`);
  } catch (error) { cleanupSqlUncertain = true; persistRecovery("owned-restore-unknown"); throw error; }
  for (const table of Object.keys(objects)) assert(jsonSql(tableRowsSql(schema, table)).length === 0, "A163 owned restore independent readback failed");
  cleanupEvidence.tenantBusinessRestored = true;
  cleanupEvidence.ownedExactRestore = { tables: Object.fromEntries(Object.entries(objects).map(([table, rows]) => [table, { count: rows.length,
    ids: rows.map(row => row.id), sha256: createHash("sha256").update(JSON.stringify(rows)).digest("hex") }])), fullRowsComparedUnderLock: true,
    exactFactSetCompared: true, deletionOrder: Object.keys(objects), unknownDependenciesRejected: true, independentReadbackEmpty: true,
    numberingRetainedForController: ownedNumberRecorded };
  persistRecovery("owned-business-restored");
}
function cleanupTransferRole() {
  if (!roleAttempted) return;
  const expected = roleSnapshot ?? { roles: [{ id: transferOnlyFixture.roleId, code: transferOnlyFixture.roleCode, name: "A163 资金转账最小权限", enabled: true }],
    permissions: [{ id: transferOnlyFixture.permissionId, role_id: transferOnlyFixture.roleId, permission_code: "finance.cash_transfer.audit", enabled: true }] };
  const current = jsonSql(roleStateSql());
  if (!current.roles.length && !current.permissions.length) { cleanupEvidence.roleRemoved = true; return; }
  assert(sameJson(current, expected), "A163 planned role UUID/full-row source readback mismatch");
  if (!roleSnapshot) { roleSnapshot = current; persistRecovery("role-source-readback"); }
  persistRecovery("before-role-cleanup");
  scalar(`BEGIN; SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='30s';
    LOCK TABLE public.sys_role, public.sys_permission, public.sys_user_role, public.sys_user_account_set IN SHARE ROW EXCLUSIVE MODE;
    DO $a163_role$ DECLARE deleted_count bigint; BEGIN
      IF (${roleStateSql()}) IS DISTINCT FROM ${sqlLiteral(JSON.stringify(roleSnapshot))}::jsonb THEN RAISE EXCEPTION 'A163 role whole-row CAS changed'; END IF;
      IF EXISTS(SELECT 1 FROM pg_constraint c WHERE c.contype='f' AND c.confrelid IN ('public.sys_role'::regclass,'public.sys_permission'::regclass)
        AND NOT (c.confrelid='public.sys_role'::regclass AND c.conrelid IN ('public.sys_user_role'::regclass,'public.sys_permission'::regclass)
          AND c.conkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid=c.conrelid AND attname='role_id')]::smallint[]
          AND c.confkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid=c.confrelid AND attname='id')]::smallint[]))
        THEN RAISE EXCEPTION 'A163 unknown role deletion dependency'; END IF;
      IF EXISTS(SELECT 1 FROM pg_class c WHERE c.oid IN ('public.sys_role'::regclass,'public.sys_permission'::regclass)
        AND (c.relrowsecurity OR c.relforcerowsecurity OR EXISTS(SELECT 1 FROM pg_trigger t WHERE t.tgrelid=c.oid AND NOT t.tgisinternal)
          OR EXISTS(SELECT 1 FROM pg_rewrite w WHERE w.ev_class=c.oid) OR EXISTS(SELECT 1 FROM pg_inherits i WHERE i.inhrelid=c.oid OR i.inhparent=c.oid)))
        THEN RAISE EXCEPTION 'A163 unsupported role deletion side effect'; END IF;
      IF EXISTS(SELECT 1 FROM public.sys_user_role WHERE role_id=${sqlLiteral(transferOnlyFixture.roleId)}::uuid)
        OR EXISTS(SELECT 1 FROM public.sys_user_account_set WHERE role_code=${sqlLiteral(transferOnlyFixture.roleCode)})
        THEN RAISE EXCEPTION 'A163 role still referenced'; END IF;
      DELETE FROM public.sys_permission WHERE id=${sqlLiteral(transferOnlyFixture.permissionId)}::uuid;
      GET DIAGNOSTICS deleted_count=ROW_COUNT; IF deleted_count<>1 THEN RAISE EXCEPTION 'A163 permission deletion mismatch'; END IF;
      DELETE FROM public.sys_role WHERE id=${sqlLiteral(transferOnlyFixture.roleId)}::uuid;
      GET DIAGNOSTICS deleted_count=ROW_COUNT; IF deleted_count<>1 THEN RAISE EXCEPTION 'A163 role deletion mismatch'; END IF;
    END $a163_role$; COMMIT;`);
  assert(Object.values(jsonSql(roleStateSql())).every(rows => rows.length === 0), "A163 role residue remains");
  cleanupEvidence.roleRemoved = true;
}
async function cleanup() {
  cleanupEvidence.attempted = true;
  const errors = cleanupEvidence.phaseErrors;
  const recordError = (phase, error) => errors.push({ phase, message: safeError(error),
    ...(error instanceof AggregateError ? { causes: error.errors.map(safeError) } : {}) });
  let normalized = false, recoverySaved = false, logIds = null;
  try { await closeBrowserClients(); } catch (error) { recordError("browser closure", error); }
  await settlePendingRequests();
  try { persistRecovery("before-cleanup"); recoverySaved = true; } catch (error) { recordError("durable recovery", error); }
  if (!requestOutcomeUncertain && !clientClosureFailed && !browsers.size && recoverySaved) {
    try { await normalizeBusiness(); normalized = true; } catch (error) { recordError("business normalization", error); }
  } else recordError("business normalization", new Error("Unknown business writes or client/recovery state; retain fixtures"));
  try { await logoutSessions(); } catch (error) { recordError("logout", error); }
  await settlePendingRequests();
  if (ownedAccountSet) {
    try {
      await ownedAccountSet.drain({ clientsClosed: !clientClosureFailed && browsers.size === 0 && browserWrites.size === 0 && pendingRequests.size === 0 });
      cleanupEvidence.requestsDrained = true;
    } catch (error) { recordError("owned actor drain and creation readback", error); }
  }
  if (cleanupEvidence.requestsDrained && cleanupEvidence.sessionsLoggedOut && normalized && !requestOutcomeUncertain && recoverySaved) {
    try { restoreOwnedBusiness(); } catch (error) { recordError("owned full-row restore", error); }
  }
  try { logIds = captureTransferOnlyLogs(); } catch (error) { recordError("capture exact operation logs", error); }
  let registeredClosed = !ownedAccountSet;
  try { if (ownedAccountSet) await ownedAccountSet.cleanupIdentities(); registeredClosed = true; }
  catch (error) { recordError("registered identity cleanup", error); }
  let unregisteredClosed = true;
  for (const actor of Object.values(actorFixtures)) if (!ownedAccountSet?.hasActor(actor)) {
    try { const result = await actor.cleanup({ allowForcedRedisRelease: true }); assert(result.closed === true, "A163 unregistered identity not closed"); }
    catch (error) { unregisteredClosed = false; recordError("unregistered identity cleanup", error); }
  }
  cleanupEvidence.identitiesClosed = registeredClosed && unregisteredClosed;
  if (logIds !== null) try { verifyTransferOnlyLogs(logIds); } catch (error) { recordError("operation log removal verification", error); }
  if (cleanupEvidence.identitiesClosed) try { cleanupTransferRole(); } catch (error) { recordError("exact role cleanup", error); }
  cleanupEvidence.requestOutcomeUncertain = requestOutcomeUncertain;
  cleanupEvidence.pendingRequests = pendingRequests.size;
  cleanupEvidence.pendingBrowserWrites = browserWrites.size;
  cleanupEvidence.clientsClosed = !clientClosureFailed && browsers.size === 0;
  cleanupEvidence.businessRestored = normalized && cleanupEvidence.sessionsLoggedOut && !requestOutcomeUncertain && !cleanupSqlUncertain && recoverySaved
    && (!ownedAccount || cleanupEvidence.tenantBusinessRestored) && (!roleAttempted || cleanupEvidence.roleRemoved === true);
  if (ownedAccountSet) {
    try { await ownedAccountSet.cleanup({ businessRestored: cleanupEvidence.businessRestored }); }
    catch (error) { recordError("owned account RESTRICT closure", error); }
    cleanupEvidence.ownedAccountSet = ownedAccountSet.evidence();
  }
  if (globalActorOrphanBaseline !== null) try {
    const final = captureGlobalActorOrphans();
    const originalRowsPreserved = sameJson(final, globalActorOrphanBaseline);
    cleanupEvidence.globalActorOrphans = { baseline: globalActorOrphanBaseline.length, final: final.length,
      baselineSha256: actorOrphanDigest(globalActorOrphanBaseline), finalSha256: actorOrphanDigest(final), originalRowsPreserved };
    assert(originalRowsPreserved, "A163 external actor-log rows or reference state changed");
  } catch (error) { recordError("actor orphan verification", error); }
  try { persistRecovery("final"); } catch (error) { recordError("final recovery persistence", error); }
  if (errors.length) throw new Error(`A163 cleanup incomplete (${errors.length} phases); see structured evidence`);
}
async function run() {
  await initializeFixtures();
  await runBusiness();
}
try {
  await run();
} catch (error) {
  primaryError = error;
} finally {
  try { await cleanup(); } catch (error) { if (!primaryError) primaryError = error; }
}
evidence = { ...(evidence ?? { batch, browser: [], permissions: permissionEvidence }), generatedAt: new Date().toISOString(),
  ok: !primaryError && cleanupEvidence.phaseErrors.length === 0, cleanup: cleanupEvidence,
  ownedAccountSet: ownedAccountSet?.evidence() ?? null, failure: primaryError ? safeError(primaryError) : null };
await writeFile(resultPath, `${JSON.stringify(evidence, null, 2)}\n`);
console.log(JSON.stringify(evidence, null, 2));
if (!evidence.ok) process.exitCode = 1;
