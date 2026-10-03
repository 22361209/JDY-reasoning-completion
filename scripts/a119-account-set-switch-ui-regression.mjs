import { chromium } from "playwright";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { createIsolatedAdminSessionFixture } from "./helpers/regression-auth.mjs";

const rootDir = path.resolve(import.meta.dirname, "..");
const verificationDir = path.join(rootDir, "verification");
const screenshotDir = path.join(verificationDir, "playwright");
const runId = randomBytes(8).toString("hex");
const runResultPath = path.join(verificationDir, `a119-${runId}-result.json`);
const resultPath = path.join(verificationDir, "a119-account-set-switch-ui-regression.json");
const frontendUrl = "http://127.0.0.1:5173/";
const apiBase = "http://127.0.0.1:8080";
const container = process.env.JDY_POSTGRES_CONTAINER || "jdy-erp-postgres";
const database = process.env.JDY_DATABASE || "jdy_erp";
const databaseUser = process.env.JDY_DATABASE_USER || "jdy";
const secrets = new Set();
const result = { runId, ok: false, startedAt: new Date().toISOString(), cases: [] };
const defaults = {
  md_product_category: ["FINISHED", "PACK", "RAW", "SEMI"],
  md_unit: ["KGS", "PCS", "个", "条", "箱"],
  md_warehouse: ["CK-001", "CK-002", "CK-003", "CK-004", "CK-005", "CK-006", "CK-007", "CK-008"],
  md_production_department: ["AZ", "BZ", "CY", "HJ", "JG"]
};
function assert(value, message) { if (!value) throw new Error(message); }
function literal(value) { return "'" + String(value).replaceAll("'", "''") + "'"; }
function identifier(value) {
  assert(/^[a-z][a-z0-9_]*$/.test(value), "A119 invalid SQL identifier");
  return '"' + value + '"';
}
function sql(statement) {
  return execFileSync("docker", ["exec", container, "psql", "-U", databaseUser, "-d", database,
    "-X", "-v", "ON_ERROR_STOP=1", "-At", "-c", statement], { encoding: "utf8", maxBuffer: 12 * 1024 * 1024 }).trim();
}
function json(statement) { return JSON.parse(sql(statement)); }
function same(left, right) { return JSON.stringify(left) === JSON.stringify(right); }
function safeError(error) {
  let value = String(error?.stack || error?.message || error);
  for (const secret of [...secrets].sort((a, b) => b.length - a.length)) if (secret) value = value.replaceAll(secret, "[REDACTED]");
  return value.slice(0, 10000);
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
async function selectTargetFromUserMenu(page, code) {
  await page.getByTestId("session-account-menu").click();
  const select = page.getByTestId("account-menu-account-set");
  if (!(await select.isVisible())) await page.locator("details.user-menu").evaluate(element => element.setAttribute("open", ""));
  await select.waitFor({ state: "visible" });
  await select.selectOption(code);
}
// Only a digest leaves PostgreSQL; the parent runner separately verifies the
// full shared-admin session/Redis invariant with logical expiry handling.
function sharedAdminDatabaseDigest() {
  const digest = sql(`SELECT encode(public.digest(jsonb_build_object(
    'user',to_jsonb(u),
    'roles',(SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY role_id),'[]'::jsonb) FROM public.sys_user_role r WHERE user_id=u.id),
    'grants',(SELECT COALESCE(jsonb_agg(to_jsonb(g) ORDER BY id),'[]'::jsonb) FROM public.sys_user_account_set g WHERE user_id=u.id),
    'scopes',(SELECT COALESCE(jsonb_agg(to_jsonb(s) ORDER BY session_token),'[]'::jsonb) FROM public.sys_session_account_scope s WHERE user_id=u.id)
    )::text,'sha256'),'hex') FROM public.sys_user u WHERE username='admin'`);
  assert(/^[a-f0-9]{64}$/.test(digest), "A119 shared admin database digest unavailable");
  return digest;
}
function accountInventory() {
  return json("SELECT COALESCE(jsonb_agg(to_jsonb(a) ORDER BY id),'[]'::jsonb) FROM public.sys_account_set a");
}
function grantsSql(id) {
  return `SELECT COALESCE(jsonb_agg(to_jsonb(g) ORDER BY id),'[]'::jsonb) FROM public.sys_user_account_set g WHERE account_set_id=${literal(id)}::uuid`;
}
function summarySql(schema, table) {
  return `SELECT jsonb_build_object('count',count(*),'sha256',encode(public.digest(COALESCE(string_agg(to_jsonb(r)::text,E'\\n' ORDER BY to_jsonb(r)::text),''),'sha256'),'hex')) FROM ${identifier(schema)}.${identifier(table)} r`;
}
function resolveOwnership(plan, owner, responseId) {
  const accounts = json(`SELECT COALESCE(jsonb_agg(to_jsonb(a)),'[]'::jsonb) FROM public.sys_account_set a
    WHERE code=${literal(plan.code)} OR schema_name=${literal(plan.schemaName)}`);
  const schemaCount = Number(sql(`SELECT count(*) FROM pg_namespace WHERE nspname=${literal(plan.schemaName)}`));
  if (accounts.length === 0) {
    assert(!responseId && schemaCount === 0, "A119 ambiguous account creation; retain recovery manifest");
    return null;
  }
  const a = accounts[0];
  assert(accounts.length === 1 && (!responseId || a.id === responseId)
    && a.code === plan.code && a.name === plan.name && a.environment === plan.environment
    && a.schema_name === plan.schemaName && a.database_name === database
    && a.attachment_prefix === `account-sets/${plan.code}` && a.redis_key_prefix === plan.code
    && a.version === 0 && a.enabled === true && a.initialized === false && schemaCount === 1,
  "A119 account identity drift; refuse cleanup");
  const audit = Number(sql(`SELECT count(*) FROM public.sys_operation_log
    WHERE action_code='CREATE_ACCOUNT_SET' AND target_type='sys_account_set'
      AND target_id=${literal(a.id)}::uuid AND target_no=${literal(plan.code)} AND success=TRUE
      AND operated_by=${literal(owner.userId)}::uuid AND actor_username=${literal(owner.username)}`));
  assert(audit === 1, "A119 account creation audit does not prove this run owns the account");
  return a;
}
function captureOwnedState(account, owner) {
  const schema = account.schema_name;
  const tables = json(`SELECT jsonb_agg(tablename ORDER BY tablename) FROM pg_tables WHERE schemaname=${literal(schema)}`);
  assert(tables?.length === 92, "A119 unexpected owned schema table set");
  const data = {};
  for (const table of tables) {
    if (table === "sys_operation_log") {
      assert(sql(`SELECT count(*) FROM ${identifier(schema)}.sys_operation_log
        WHERE actor_username IS DISTINCT FROM ${literal(owner.username)} OR operated_by IS DISTINCT FROM ${literal(owner.userId)}::uuid`) === "0",
      "A119 foreign operation log in owned schema");
      continue;
    }
    data[table] = json(summarySql(schema, table));
    assert(data[table].count === (defaults[table]?.length || 0), `A119 unexpected business rows in ${table}`);
    if (defaults[table]) {
      const codes = json(`SELECT jsonb_agg(code) FROM ${identifier(schema)}.${identifier(table)}`);
      assert(same([...codes].sort(), [...defaults[table]].sort()), `A119 unknown default rows in ${table}`);
    }
  }
  return { namespaceOid: sql(`SELECT oid FROM pg_namespace WHERE nspname=${literal(schema)}`), tables, data, grants: json(grantsSql(account.id)) };
}
function removeOwnedAccount(account, state, ownerId) {
  const schema = account.schema_name;
  const expectedGrants = state.grants.filter(grant => grant.user_id !== ownerId);
  const zeroQueries = [
    `SELECT count(*) FROM public.sys_user WHERE default_account_set_id=${literal(account.id)}::uuid`,
    `SELECT count(*) FROM public.sys_session_account_scope WHERE account_set_id=${literal(account.id)}::uuid`,
    `SELECT count(*) FROM public.sys_account_set_backup WHERE account_set_id=${literal(account.id)}::uuid`,
    `SELECT count(*) FROM public.sys_operation_log WHERE target_id=${literal(account.id)}::uuid OR account_set_code=${literal(account.code)}`,
    `SELECT count(*) FROM ${identifier(schema)}.sys_operation_log`,
    `SELECT count(*) FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid JOIN pg_namespace n ON n.oid=t.relnamespace
      WHERE c.confrelid IN (SELECT cl.oid FROM pg_class cl JOIN pg_namespace ns ON ns.oid=cl.relnamespace WHERE ns.nspname=${literal(schema)}) AND n.nspname<>${literal(schema)}`,
    `SELECT count(*) FROM pg_depend d JOIN pg_rewrite r ON d.classid='pg_rewrite'::regclass AND d.objid=r.oid
      JOIN pg_class v ON v.oid=r.ev_class JOIN pg_namespace n ON n.oid=v.relnamespace
      WHERE d.refobjid IN (SELECT cl.oid FROM pg_class cl JOIN pg_namespace ns ON ns.oid=cl.relnamespace WHERE ns.nspname=${literal(schema)}) AND n.nspname<>${literal(schema)}`
  ];
  const checks = [
    `IF (SELECT to_jsonb(a) FROM public.sys_account_set a WHERE id=${literal(account.id)}::uuid) IS DISTINCT FROM ${literal(JSON.stringify(account))}::jsonb THEN RAISE EXCEPTION 'A119 account drift'; END IF;`,
    `IF (${grantsSql(account.id)}) IS DISTINCT FROM ${literal(JSON.stringify(expectedGrants))}::jsonb THEN RAISE EXCEPTION 'A119 grant drift'; END IF;`,
    `IF (SELECT oid::text FROM pg_namespace WHERE nspname=${literal(schema)}) IS DISTINCT FROM ${literal(state.namespaceOid)} THEN RAISE EXCEPTION 'A119 schema replaced'; END IF;`,
    `IF (SELECT jsonb_agg(tablename ORDER BY tablename) FROM pg_tables WHERE schemaname=${literal(schema)}) IS DISTINCT FROM ${literal(JSON.stringify(state.tables))}::jsonb THEN RAISE EXCEPTION 'A119 table set drift'; END IF;`,
    ...zeroQueries.map(query => `IF (${query})<>0 THEN RAISE EXCEPTION 'A119 live or unknown dependency'; END IF;`),
    ...Object.entries(state.data).map(([table, snapshot]) => `IF (${summarySql(schema, table)}) IS DISTINCT FROM ${literal(JSON.stringify(snapshot))}::jsonb THEN RAISE EXCEPTION 'A119 business data drift: ${table}'; END IF;`)
  ];
  // Parent row lock blocks concurrent default/grant/scope/backup FK insertion.
  sql(`BEGIN; SET LOCAL lock_timeout='5s';
    SELECT id FROM public.sys_account_set WHERE id=${literal(account.id)}::uuid FOR UPDATE;
    SELECT id FROM public.sys_user_account_set WHERE account_set_id=${literal(account.id)}::uuid ORDER BY id FOR UPDATE;
    ${state.tables.map(table => `LOCK TABLE ${identifier(schema)}.${identifier(table)} IN ACCESS EXCLUSIVE MODE;`).join('\n')}
    DO $owned$ BEGIN ${checks.join('\n')} END $owned$;
    DELETE FROM public.sys_user_account_set WHERE account_set_id=${literal(account.id)}::uuid;
    DROP TABLE ${state.tables.map(table => `${identifier(schema)}.${identifier(table)}`).join(', ')} RESTRICT;
    DROP SCHEMA ${identifier(schema)} RESTRICT;
    DELETE FROM public.sys_account_set WHERE id=${literal(account.id)}::uuid;
    COMMIT;`);
}
async function runCase(label, injectFault) {
  const caseId = `${runId}_${label}`;
  const plan = { code: `A119-${caseId.toUpperCase().replaceAll('_', '-')}`, schemaName: `tenant_a119_${caseId}`,
    name: `A119 隔离切换 ${caseId}`, environment: `A119 owned ${caseId}` };
  const evidence = { label, plan, ok: false, cleanup: {} };
  result.cases.push(evidence);
  const baseline = sharedAdminDatabaseDigest();
  const inventory = accountInventory();
  assert(sql(`SELECT (SELECT count(*) FROM public.sys_account_set WHERE code=${literal(plan.code)} OR schema_name=${literal(plan.schemaName)})
    +(SELECT count(*) FROM pg_namespace WHERE nspname=${literal(plan.schemaName)})`) === "0", "A119 planned identity already exists");
  let fixture, browser, account, state, responseId, attempted = false, failure = null;
  const expectedFault = new Error(`A119 controlled failure after create ${caseId}`);
  try {
    fixture = createIsolatedAdminSessionFixture(apiBase, { label: `a119_${label}`, accountSetCodes: ["BLD-TEST"] });
    fixture.sensitiveArtifactValues().forEach(value => secrets.add(value));
    const ownershipPath = path.join(verificationDir, `a119-${caseId}-ownership.json`);
    await writeFile(ownershipPath, JSON.stringify({ runId, plan, database, actorId: fixture.userId, actor: fixture.username }, null, 2) + "\n", { flag: "wx", mode: 0o600 });
    evidence.ownershipPath = path.relative(rootDir, ownershipPath);
    browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({ viewport: { width: 1366, height: 768 } });
    await fixture.installInBrowser(context);
    fixture.sensitiveArtifactValues().forEach(value => secrets.add(value));
    const page = await context.newPage();
    await page.goto(frontendUrl, { waitUntil: "networkidle" });
    attempted = true;
    const response = await browserFetch(page, "/api/system/account-sets", { method: "POST", body: {
      ...plan, accountingPeriod: "2026-10", businessPeriod: "2026-10"
    }});
    assert(response.status === 200, `A119 account create status=${response.status}`);
    responseId = JSON.parse(response.text).accountSet?.id;
    assert(typeof responseId === "string", "A119 create response lacks UUID");
    account = resolveOwnership(plan, fixture, responseId);
    state = captureOwnedState(account, fixture);
    evidence.createdAccountId = responseId;
    if (injectFault) throw expectedFault;
    await page.reload({ waitUntil: "networkidle" });
    await page.getByTestId("session-user-role").filter({ hasText: "系统管理员" }).waitFor({ state: "visible" });
    Object.assign(evidence, await verifySwitchUi(page, plan.code, caseId));
  } catch (error) {
    if (error === expectedFault) evidence.controlledAfterCreateFaultObserved = true;
    else { failure = error; evidence.error = safeError(error); }
  } finally {
    // Identity access must be revoked even if browser close, drain or ownership
    // proof fails. Destructive tenant cleanup still requires every proof.
    const cleanupErrors = [];
    const failed = error => { cleanupErrors.push(safeError(error)); failure ||= error; };
    try {
      if (browser) await browser.close();
      evidence.cleanup.clientsClosed = true;
    } catch (error) { failed(error); }
    if (fixture) {
      fixture.sensitiveArtifactValues().forEach(value => secrets.add(value));
      try {
        const drained = await fixture.closeAndDrainRequestFence();
        assert(drained.activeCount === 0 && (drained.state === "CLOSED" || (!attempted && drained.state === "UNMANAGED")), "A119 request fence did not drain");
        evidence.cleanup.requestFence = drained;
        evidence.cleanup.requestsDrained = true;
      } catch (error) { failed(error); }
      if (evidence.cleanup.clientsClosed && evidence.cleanup.requestsDrained) {
        try {
          if (attempted) {
            const resolved = resolveOwnership(plan, fixture, responseId);
            if (resolved) {
              assert(!account || same(account, resolved), "A119 account changed during UI");
              account = resolved;
              const observed = captureOwnedState(account, fixture);
              assert(!state || same(state, observed), "A119 schema/data/grants changed during UI");
              state ||= observed;
              const recovery = path.join(verificationDir, `a119-${caseId}-before-cleanup.json`);
              await writeFile(recovery, JSON.stringify({ runId, plan, account, state, actorId: fixture.userId,
                responseId, creationAuditVerified: true }, null, 2) + "\n", { flag: "wx", mode: 0o600 });
              evidence.cleanup.recoveryPath = path.relative(rootDir, recovery);
            }
          }
          evidence.cleanup.ownershipVerified = true;
        } catch (error) { failed(error); }
      }
      try {
        const closed = await fixture.cleanup({ allowForcedRedisRelease: true });
        assert(closed.closed === true, "A119 isolated identity not fully closed");
        evidence.cleanup.identityClosed = true;
      } catch (error) { failed(error); }
      if (account && evidence.cleanup.clientsClosed && evidence.cleanup.requestsDrained
          && evidence.cleanup.ownershipVerified && evidence.cleanup.identityClosed) {
        try { removeOwnedAccount(account, state, fixture.userId); } catch (error) { failed(error); }
      }
    }
    try {
      const remaining = Number(sql(`SELECT (SELECT count(*) FROM public.sys_account_set WHERE code=${literal(plan.code)} OR schema_name=${literal(plan.schemaName)})
        +(SELECT count(*) FROM pg_namespace WHERE nspname=${literal(plan.schemaName)})`));
      evidence.cleanup.remaining = remaining;
      assert(remaining === 0, "A119 owned account/schema residue; retain recovery evidence");
      assert(same(inventory, accountInventory()), "A119 other account inventory changed");
      assert(same(baseline, sharedAdminDatabaseDigest()), "A119 shared admin database invariant changed");
      evidence.cleanup = { ...evidence.cleanup, otherAccountsUnchanged: true, sharedAdminDatabaseUnchanged: true };
    } catch (error) { failed(error); }
    if (cleanupErrors.length) evidence.cleanup.errors = cleanupErrors;
  }
  if (failure) throw failure;
  assert(!injectFault || evidence.controlledAfterCreateFaultObserved, "A119 controlled fault not exercised");
  evidence.ok = true;
}
async function verifySwitchUi(page, targetAccountSetCode, batch) {
  let beforeScreenshot, afterScreenshot;
  await page.getByTestId("module-销售管理").hover();
  await page.getByTestId("entry-sales-order-form").click();
  await page.getByTestId("tab-sales-order-form").filter({ hasText: "销售订单" }).waitFor({ state: "visible" });
  beforeScreenshot = `a119-account-set-switch-dirty-${batch}.png`;
  await page.screenshot({ path: path.join(screenshotDir, beforeScreenshot), fullPage: true });

  await selectTargetFromUserMenu(page, targetAccountSetCode);
  let cancelDialogMessage = "";
  page.once("dialog", async (dialog) => {
    cancelDialogMessage = dialog.message();
    await dialog.dismiss();
  });
  await page.getByTestId("account-menu-switch-account-set").click();
  assert(cancelDialogMessage.includes("未保存页签"), `cancel dialog should mention dirty tabs, got: ${cancelDialogMessage}`);
  await page.getByTestId("tab-sales-order-form").waitFor({ state: "visible" });
  const cancelSessionResponse = await browserFetch(page, "/api/system/session");
  const cancelSession = JSON.parse(cancelSessionResponse.text);
  assert(cancelSession.tenant?.code === "BLD-TEST", `cancel should keep BLD-TEST session, got ${cancelSession.tenant?.code}`);

  await selectTargetFromUserMenu(page, targetAccountSetCode);
  let acceptDialogMessage = "";
  page.once("dialog", async (dialog) => {
    acceptDialogMessage = dialog.message();
    await dialog.accept();
  });
  await page.getByTestId("account-menu-switch-account-set").click();
  await page.waitForLoadState("networkidle");
  await page.getByTestId("home-account-set-summary").filter({ hasText: targetAccountSetCode }).waitFor({ state: "visible" });
  await page.getByTestId("tab-sales-order-form").waitFor({ state: "detached" });
  assert(acceptDialogMessage.includes("未保存页签"), `accept dialog should mention dirty tabs, got: ${acceptDialogMessage}`);
  afterScreenshot = `a119-account-set-switch-target-${batch}.png`;
  await page.screenshot({ path: path.join(screenshotDir, afterScreenshot), fullPage: true });


  return {
    cancelDialogMessage, acceptDialogMessage,
    assertions: {
      cancelKeepsDirtySalesOrderTab: true,
      cancelKeepsOriginalAccountSet: cancelSession.tenant?.code === "BLD-TEST",
      acceptRefreshesBusinessTabsToHome: true,
      homeShowsTargetAccountSet: true
    },
    screenshots: [`verification/playwright/${beforeScreenshot}`, `verification/playwright/${afterScreenshot}`]
  };
}
await mkdir(screenshotDir, { recursive: true });
try {
  await runCase("normal", false);
  await runCase("fault", true);
  result.ok = result.cases.length === 2 && result.cases.every(entry => entry.ok);
} catch (error) {
  result.error = safeError(error);
  process.exitCode = 1;
} finally {
  result.finishedAt = new Date().toISOString();
  await writeFile(runResultPath, JSON.stringify(result, null, 2) + "\n");
  await writeFile(resultPath, JSON.stringify(result, null, 2) + "\n");
  console.log(JSON.stringify({ ok: result.ok, resultPath: path.relative(rootDir, runResultPath), cases: result.cases }, null, 2));
}
