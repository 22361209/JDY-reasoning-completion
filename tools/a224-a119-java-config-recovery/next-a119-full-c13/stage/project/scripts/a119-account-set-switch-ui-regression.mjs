import {cCheck,projectCIdentity,createCMutationWindow,assertCNativeProof,assertCBody} from './helpers/a119-c-proof.mjs';
import { prepareA119LateRead } from "./helpers/a119-late-read.mjs";
import { createManualApiSessions } from "./helpers/manual-api-sessions.mjs";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { captureA119OwnedAccountState, assertA119OwnedAccountStateUnchanged } from "./helpers/a119-owned-account-snapshot.mjs";

export async function runPreparedA119(owner) {
  if (!owner || owner.task !== "A119_UI" || typeof owner.assertScope !== "function") throw new Error("A119_NATIVE_OWNER_REQUIRED");
  await owner.assertScope();
  assertMode(owner.mode,owner.caseLabels);
  const { manual } = owner;
  const regressionTarget = () => owner.target;
  const rootDir = owner.evidenceRoot;
const verificationDir = path.join(rootDir, "verification");
const screenshotDir = path.join(verificationDir, "playwright");
const runId = owner.runId;
const runResultPath = path.join(verificationDir, `a119-${runId}-result.json`);
const resultPath = path.join(verificationDir, "a119-account-set-switch-ui-regression.json");
const frontendUrl = regressionTarget().frontendOrigin + "/";
const apiBase = regressionTarget().apiOrigin;
const container = regressionTarget().postgres.containerName;
const database = regressionTarget().postgres.database;
const databaseUser = regressionTarget().postgres.user;
const mode=owner.mode;
function assertMode(value,labels){if(!['short','full'].includes(value)||JSON.stringify(labels)!==JSON.stringify(value==='short'?['normal']:['normal','fault']))throw Error('A119_MODE_REQUIRED');}
const result = { runId, mode, firstFailure:null, ok: false, startedAt: new Date().toISOString(), snapshotPsqlCalls: 0, cases: [] };
function assert(value, message) { if (!value) throw new Error(message); }
function literal(value) { return "'" + String(value).replaceAll("'", "''") + "'"; }
function identifier(value) {
  assert(/^[a-z][a-z0-9_]*$/.test(value), "A119 invalid SQL identifier");
  return '"' + value + '"';
}
function sql(statement) {
  return owner.sqlSync(statement).trim();
}
function json(statement) { return JSON.parse(sql(statement)); }
function same(left, right) { return JSON.stringify(left) === JSON.stringify(right); }
const publicFailureCodes=new Set(['A119_C_PROOF_INVALID','A119_C_IDENTITY_CHANGED','A119_C_PAGE_LOST','A119_C_WINDOW_OVERFLOW','A119_C_UNEXPECTED_WRITE','A119_C_WINDOW_UNKNOWN','A119_C_WINDOW_WITNESS_MISSING','A119_ABSENCE_ID', 'A119_ABSENCE_KIND', 'A119_ABSENCE_UNKNOWN', 'A119_ACTIVE_CASE_REQUIRED', 'A119_ACTOR_CHANGED', 'A119_ACTOR_LINK_CAS', 'A119_CASE_ACTOR_NAMESPACE', 'A119_CASE_CLOSURE_REQUIRED', 'A119_CASE_SINGLE_USE', 'A119_CLIENT', 'A119_CLIENT_CLOSE_UNKNOWN', 'A119_CONTEXT_TRACK', 'A119_CONTROLLED_OPERATION_FAILED', 'A119_ENTRY_OPERATION_FAILED', 'A119_EXTRA_GRANTS', 'A119_FENCE_REQUIRED', 'A119_FIRST_FIXTURE_CLEANUP_REFUSED', 'A119_FIXED_PORT_BUSY', 'A119_FIXTURE_CLEANUP', 'A119_FOREIGN_OR_LIVE_ACTOR_DEPENDENCY', 'A119_GATE_BIND_ONCE', 'A119_GATE_BODY_LIMIT', 'A119_GATE_BODY_TYPE', 'A119_GATE_CANCELLED', 'A119_GATE_CLIENT_CLOSED_EARLY', 'A119_GATE_CLOSED', 'A119_GATE_CLOSED_BEFORE_RELEASE', 'A119_GATE_DESTROY_UNKNOWN', 'A119_GATE_DRAIN_FAILED', 'A119_GATE_DRAIN_TIMEOUT', 'A119_GATE_DRAIN_UNKNOWN', 'A119_GATE_HANDLE_ONCE', 'A119_GATE_JSON', 'A119_GATE_OPEN_ONCE', 'A119_GATE_ORDINARY_ASSOCIATION', 'A119_GATE_ORIGIN', 'A119_GATE_OWNED_BILL', 'A119_GATE_OWNED_ROWS', 'A119_GATE_PROXY_MISMATCH', 'A119_GATE_RELEASE_ORDER', 'A119_GATE_RELEASE_UNKNOWN', 'A119_GATE_REQUEST_INVALID', 'A119_GATE_REQUEST_MISMATCH', 'A119_GATE_REQUEST_SCOPE', 'A119_GATE_REQUEST_URL', 'A119_GATE_RESPONSE_ERROR', 'A119_GATE_RESPONSE_STATE', 'A119_GATE_RESPONSE_TERMINAL', 'A119_GATE_SOCKET_UNKNOWN', 'A119_GATE_STREAM', 'A119_GATE_TIMEOUT', 'A119_GATE_TRANSPORT', 'A119_GATE_TRANSPORT_UNKNOWN', 'A119_GATE_UNEXPECTED_FINISH', 'A119_GATE_UPSTREAM_ABORTED', 'A119_GATE_UPSTREAM_ERROR', 'A119_GATE_UPSTREAM_INCOMPLETE', 'A119_GATE_UPSTREAM_STATUS', 'A119_HANDLE_FOREIGN', 'A119_HTTP', 'A119_HTTP_BUDGET', 'A119_HTTP_PENDING', 'A119_LATE_DIAGNOSTIC_DRAIN_FAILED', 'A119_LATE_DIAGNOSTIC_UNPROVEN', 'A119_LATE_HANDLER_NOT_DRAINED', 'A119_LATE_READ', 'A119_LATE_READ_CLOSED', 'A119_LATE_READ_INCOMPLETE', 'A119_LATE_READ_NOT_CAPTURED', 'A119_LATE_READ_NOT_FROM_OWNED_CREATE', 'A119_LATE_READ_NO_OUTCOME', 'A119_LATE_READ_ORDINARY_ASSOCIATION', 'A119_LATE_READ_PAGE_SCOPE', 'A119_LATE_READ_PROXY_RELEASE_INVALID', 'A119_LATE_READ_REDIRECT', 'A119_LATE_READ_REQUEST_SCOPE', 'A119_LATE_READ_REQUEST_TYPE', 'A119_LATE_READ_SINGLE_REQUEST', 'A119_LATE_READ_SWITCH_ORDER_INVALID', 'A119_LATE_READ_TERMINAL_DUPLICATE', 'A119_LATE_READ_TERMINAL_INVALID', 'A119_LATE_READ_TIMEOUT', 'A119_LATE_READ_UPSTREAM_INVALID', 'A119_LATE_READ_URL_CHANGED', 'A119_LATE_TRANSPORT_CLOSE_FAILED', 'A119_LATE_TRANSPORT_UNPROVEN', 'A119_LOGIN_DOM', 'A119_LOGIN_OWNER_PROOF', 'A119_LOGOUT_CONTEXT_CLOSED_REQUIRED', 'A119_MANDATORY_LATE_READ_AND_FAULT_CLEANUP_INCOMPLETE', 'A119_METHOD_GETTER', 'A119_MODE_REQUIRED', 'A119_NATIVE_OWNER_REQUIRED', 'A119_NEW_RUN_PATH_EXISTS', 'A119_NODE_EXECUTABLE_PIN', 'A119_NORMAL_LOGOUT_REQUIRED', 'A119_NORMAL_OLD_ORDER_ONLY', 'A119_OBSERVED_LOGIN_REQUIRED', 'A119_OLD_ORDER_CAS', 'A119_OLD_ORDER_CREATE_FAILED_OR_UNKNOWN', 'A119_OLD_ORDER_CREATE_ID', 'A119_OLD_ORDER_CREATE_INTENT', 'A119_OLD_ORDER_EXACT_SEED', 'A119_OLD_ORDER_FOREIGN_LOG', 'A119_OLD_ORDER_FRESH_BASELINE', 'A119_OLD_ORDER_FULL_ROW_CHANGED', 'A119_OLD_ORDER_HTTP_SOURCE', 'A119_OLD_ORDER_LIVE_OR_DOWNSTREAM', 'A119_OLD_ORDER_LOG_CHANGED', 'A119_OLD_ORDER_LOG_RESIDUE', 'A119_OLD_ORDER_PREVIOUS_LOG_CHANGED', 'A119_OLD_ORDER_READ_FAILED', 'A119_OLD_ORDER_RESIDUE', 'A119_OLD_ORDER_SALE_PRODUCT', 'A119_OLD_ORDER_SEED_CHANGED', 'A119_OLD_ORDER_SQL_SOURCE', 'A119_OLD_ORDER_UNKNOWN_RETAIN', 'A119_OPAQUE_OPERATION', 'A119_ORDER_BODY_UNKNOWN', 'A119_OUTCOME_RETAIN', 'A119_OWNED_GRANT_ACCOUNT', 'A119_OWNED_OLD_BILL_REQUIRED', 'A119_OWNED_OLD_ORDER', 'A119_OWNED_SALE_PRODUCT', 'A119_OWNER_NOT_CREATED', 'A119_PORT_REMAINS', 'A119_PRIVATE_RECEIPT_UNKNOWN', 'A119_PRODUCT_ACCOUNT', 'A119_PRODUCT_AUDIT_ACTIONS', 'A119_PRODUCT_AUDIT_AFTER_STATE', 'A119_PRODUCT_AUDIT_BEFORE_STATE', 'A119_PRODUCT_AUDIT_COUNT', 'A119_PRODUCT_AUDIT_EXISTS', 'A119_PRODUCT_AUDIT_FAILED_OR_UNKNOWN', 'A119_PRODUCT_AUDIT_OWNERSHIP', 'A119_PRODUCT_AUDIT_RESIDUE', 'A119_PRODUCT_AUDIT_RESPONSE', 'A119_PRODUCT_AUDIT_ROW_DRIFT', 'A119_PRODUCT_CAS', 'A119_PRODUCT_CLEANUP_DEPENDENCY_DRIFT', 'A119_PRODUCT_CLEANUP_LOG_DRIFT', 'A119_PRODUCT_CLEANUP_REFERENCE_DRIFT', 'A119_PRODUCT_CLEANUP_ROW_DRIFT', 'A119_PRODUCT_CLEANUP_SNAPSHOT_CATALOG_DRIFT', 'A119_PRODUCT_CODE_EXISTS', 'A119_PRODUCT_CREATE_AUDIT_DRIFT', 'A119_PRODUCT_CREATE_FAILED_OR_UNKNOWN', 'A119_PRODUCT_CREATE_ID', 'A119_PRODUCT_DEPENDENCY_DRIFT', 'A119_PRODUCT_EXACT_READ', 'A119_PRODUCT_EXACT_REFERENCE', 'A119_PRODUCT_FULL_ROW', 'A119_PRODUCT_LIVE_OR_ORDER', 'A119_PRODUCT_ORIGINAL_ROWS_CHANGED', 'A119_PRODUCT_OUTCOME_UNSAFE', 'A119_PRODUCT_OWNER', 'A119_PRODUCT_PREPARE_ONCE', 'A119_PRODUCT_READ_BINDING', 'A119_PRODUCT_READ_DRIFT', 'A119_PRODUCT_READ_SET', 'A119_PRODUCT_READ_UNKNOWN', 'A119_PRODUCT_REFERENCED', 'A119_PRODUCT_REFERENCES_UNKNOWN', 'A119_PRODUCT_REFERENCE_DRIFT', 'A119_PRODUCT_REFERENCE_ID', 'A119_PRODUCT_REFERENCE_IDENTIFIER', 'A119_PRODUCT_REFERENCE_NOT_READY', 'A119_PRODUCT_REFERENCE_RESIDUE', 'A119_PRODUCT_RESIDUE', 'A119_PRODUCT_ROW_SET', 'A119_PRODUCT_SESSION_BINDING', 'A119_PRODUCT_SESSION_UNKNOWN', 'A119_PRODUCT_SNAPSHOT_CATALOG_DRIFT', 'A119_PRODUCT_TENANT', 'A119_PRODUCT_TEXT_REFERENCED', 'A119_PRODUCT_TEXT_REFERENCE_CAS', 'A119_PRODUCT_UNKNOWN_RETAIN', 'A119_PROXY_CLOSE_FAILED', 'A119_PROXY_DRAIN_FAILED', 'A119_PUBLIC_RECEIPT_FAILED', 'A119_PUBLIC_RECEIPT_FIELDS', 'A119_PUBLIC_RECEIPT_UNKNOWN', 'A119_RESOURCE_REMAINS', 'A119_RUN_NAMESPACE', 'A119_SALE_PRODUCT_AUDIT_INTENT', 'A119_SALE_PRODUCT_CREATE_INTENT', 'A119_SALE_PRODUCT_CREATE_PROVEN', 'A119_SERVER_REDIS_SESSION_REMAINS', 'A119_SHARED_OUTCOME_REQUIRED', 'A119_SINGLE_CASE_HANDLE', 'A119_SINGLE_CASE_PAGE', 'A119_SQL_OUTCOME_UNKNOWN', 'A119_SUBSTRATE_RETAINED', 'A119_UI', 'A119_UI_EXECUTION_FAILED', 'A119_WAIT_UNKNOWN', 'A119_WRITE_SCOPE', 'AGENT_LOGIN_ACTOR', 'AGENT_LOGIN_ACTOR_BINDING', 'AGENT_LOGIN_ADMISSION', 'AGENT_LOGIN_ARGUMENTS', 'AGENT_LOGIN_ARGUMENT_CHANGED', 'AGENT_LOGIN_AUTHORIZATION', 'AGENT_LOGIN_CANCELLED', 'AGENT_LOGIN_CASES', 'AGENT_LOGIN_CASE_ACTOR', 'AGENT_LOGIN_CASE_CHANGED', 'AGENT_LOGIN_CASE_IDENTITY', 'AGENT_LOGIN_CASE_SINGLE_ATTEMPT', 'AGENT_LOGIN_CREDENTIAL_FORMAT', 'AGENT_LOGIN_DIRECTORY_CHANGED', 'AGENT_LOGIN_DIRECTORY_REALPATH', 'AGENT_LOGIN_DOM_BINDING', 'AGENT_LOGIN_DOM_DIAGNOSTIC', 'AGENT_LOGIN_FILE_CHANGED', 'AGENT_LOGIN_FILE_REALPATH', 'AGENT_LOGIN_FILE_SIZE_CHANGED', 'AGENT_LOGIN_HOOK_REQUIRED', 'AGENT_LOGIN_MODE', 'AGENT_LOGIN_OPERATION_FAILED', 'AGENT_LOGIN_ORIGIN', 'AGENT_LOGIN_OUTCOME_REQUIRED', 'AGENT_LOGIN_OWNER_REQUIRED', 'AGENT_LOGIN_PAGE_ORIGIN', 'AGENT_LOGIN_PAGE_REQUIRED', 'AGENT_LOGIN_PLAN_CHANGED', 'AGENT_LOGIN_PLATFORM_OR_TIMEOUT', 'AGENT_LOGIN_PRIVATE_DIRECTORY', 'AGENT_LOGIN_PRIVATE_FILE', 'AGENT_LOGIN_RECEIPT_FAILED', 'AGENT_LOGIN_RECEIPT_REQUIRED', 'AGENT_LOGIN_RETAIN_REQUIRED', 'AGENT_LOGIN_RUN_BINDING', 'AGENT_LOGIN_SCOPE', 'AGENT_LOGIN_SINGLE_ATTEMPT', 'AGENT_LOGIN_TIMEOUT', 'AGENT_LOGIN_WAIT_BINDING', 'ERR_ASSERTION', 'LOGIN_OPERATOR_REQUIRED', 'MANUAL_ACCOUNT_SET_ID_MISMATCH', 'MANUAL_ACCOUNT_SET_REQUIRED', 'MANUAL_ACTOR_NOT_UNIQUE', 'MANUAL_ALLOWANCE_SCOPE_REQUIRED', 'MANUAL_ASYNC_HOOK_REQUIRED', 'MANUAL_BROWSER_CLOSURE_UNPROVEN', 'MANUAL_CANCELLED', 'MANUAL_CLIENT_CLOSURE_UNPROVEN', 'MANUAL_CLIENT_OPERATION_FAILED', 'MANUAL_CLOSE_FAILED', 'MANUAL_COMPLETED_CREATE_RECEIPT_REQUIRED', 'MANUAL_CONTEXT_FOREIGN', 'MANUAL_ENDPOINT_NOT_ALLOWLISTED', 'MANUAL_ENDPOINT_REFUSED', 'MANUAL_FOUR_CONTEXT_LIMIT', 'MANUAL_HANDLE_FOREIGN', 'MANUAL_HOOK_SCOPE_REQUIRED', 'MANUAL_IDENTITY_MISMATCH', 'MANUAL_LOGIN', 'MANUAL_LOGIN_RESPONSE_INCOMPLETE', 'MANUAL_LOGIN_WAIT_LIMIT', 'MANUAL_LOGOUT_SESSION_ALIVE', 'MANUAL_LOGOUT_STATUS_REFUSED', 'MANUAL_OPAQUE_SESSION_REQUIRED', 'MANUAL_OPERATION_REFUSED', 'MANUAL_OPTIONS_GETTER_REFUSED', 'MANUAL_OWNED_CONTEXT_REQUIRED', 'MANUAL_OWNED_SESSION_REQUIRED', 'MANUAL_PUBLIC_IDENTITY_REQUIRED', 'MANUAL_PUBLIC_SESSION_REQUIRED', 'MANUAL_RESPONSE_DISPOSE_REQUIRED', 'MANUAL_RUNTIME_CLOSE_ERRORS', 'MANUAL_SENSITIVE_BODY_REFUSED', 'MANUAL_SENSITIVE_REQUEST_REFUSED', 'MANUAL_SESSION_CHANGED', 'MANUAL_SESSION_CLOSING', 'MANUAL_SESSION_SCOPE_MISMATCH', 'MANUAL_SESSION_STATUS', 'MANUAL_TENANT_SQL_PIN_REQUIRED', 'MANUAL_WAIT_HOOK_SCOPE_REQUIRED', 'OBSERVED_AUTHENTICATED_LOGIN_REQUIRED']);
function safeError(error) {
  let code;try{code=error&&Object.getOwnPropertyDescriptor(error,"code")?.value;}catch{}
  return publicFailureCodes.has(code)?code:"A119_CONTROLLED_OPERATION_FAILED";
}

const lateCleanupPairs=Object.freeze({TRANSPORT_CLOSE:'A119_LATE_TRANSPORT_CLOSE_FAILED',BINDING_DRAIN:'A119_LATE_HANDLER_NOT_DRAINED',DIAGNOSTIC_DRAIN:'A119_LATE_DIAGNOSTIC_DRAIN_FAILED',PROXY_CLOSE:'A119_PROXY_CLOSE_FAILED',PROXY_DRAIN:'A119_PROXY_DRAIN_FAILED',GATE_DRAIN:'A119_GATE_DRAIN_FAILED'});
function collectLateErrors(error,rows=[]){
  const descriptor=error&&Object.getOwnPropertyDescriptor(error,'a119CleanupFailures');const values=descriptor&&Object.hasOwn(descriptor,'value')?descriptor.value:rows;
  if(!Array.isArray(values)||values.length>6)return [{stage:'DIAGNOSTIC_DRAIN',code:'A119_LATE_DIAGNOSTIC_DRAIN_FAILED'}];
  return values.map(row=>{const ds=row&&Object.getOwnPropertyDescriptors(row);if(!ds||Reflect.ownKeys(ds).length!==2||!Object.hasOwn(ds.stage??{},'value')||!Object.hasOwn(ds.code??{},'value')||lateCleanupPairs[ds.stage.value]!==ds.code.value)return {stage:'DIAGNOSTIC_DRAIN',code:'A119_LATE_DIAGNOSTIC_DRAIN_FAILED'};return {stage:ds.stage.value,code:ds.code.value};});
}
function firstRow(error,stage){return {stage,code:safeError(error)};}
function latchFirst(evidence,error,stage){const row=firstRow(error,stage);evidence.firstFailure??=row;result.firstFailure??=row;}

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
  return captureA119OwnedAccountState({ account, owner, queryJson(statement) {
    result.snapshotPsqlCalls += 1;
    return json(statement);
  } });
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
  const caseId = `${runId.slice(0,16)}_${label}`; // Native fence requires 32 hex; original schema grammar remains exactly 16.
  const plan = { code: `A119-${caseId.toUpperCase().replaceAll('_', '-')}`, schemaName: `tenant_a119_${caseId}`,
    name: `A119 隔离切换 ${caseId}`, environment: `A119 owned ${caseId}` };
  const evidence = { label, plan, ok: false, firstFailure:null, cleanup: {} };
  result.cases.push(evidence);
  const baseline = sharedAdminDatabaseDigest();
  const inventory = accountInventory();
  assert(sql(`SELECT (SELECT count(*) FROM public.sys_account_set WHERE code=${literal(plan.code)} OR schema_name=${literal(plan.schemaName)})
    +(SELECT count(*) FROM pg_namespace WHERE nspname=${literal(plan.schemaName)})`) === "0", "A119 planned identity already exists");
  let fixture, account, state, responseId, attempted = false, failure = null;
  const manualSessions = createManualApiSessions({ manual, baseUrl: apiBase });
  const expectedFault = new Error(`A119 controlled failure after create ${caseId}`);
  try {
    fixture = await owner.openCaseFixture({ label, accountPlan: plan });
    const ownershipPath = path.join(verificationDir, `a119-${caseId}-ownership.json`);
    await writeFile(ownershipPath, JSON.stringify({ runId, plan, database, actorId: fixture.userId, actor: fixture.username }, null, 2) + "\n", { flag: "wx", mode: 0o600 });
    evidence.ownershipPath = path.relative(rootDir, ownershipPath);
    await fixture.openRequestFence();
    await manualSessions.open("admin", fixture, "BLD-TEST");
    const page = manualSessions.record("admin").page;
    if(!injectFault)evidence.oldOrder=await fixture.prepareOldOrder((pathname,options)=>manualSessions.request(manualSessions.handle("admin"),pathname,options));
    await page.setViewportSize({ width: 1366, height: 768 });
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
    Object.assign(evidence, await verifySwitchUi(page, plan.code, caseId, evidence.oldOrder,evidence,{username:fixture.username,targetId:account.id}));
  } catch (error) {
    if (error === expectedFault) evidence.controlledAfterCreateFaultObserved = true;
    else { failure = error; evidence.error = safeError(error); latchFirst(evidence,error,'CASE_BODY');evidence.cleanup.lateErrors=collectLateErrors(error,evidence.cleanup.lateErrors??[]); }
  } finally {
    // Identity access must be revoked even if browser close, drain or ownership
    // proof fails. Destructive tenant cleanup still requires every proof.
    const cleanupErrors = [];
    const failed = error => { cleanupErrors.push(safeError(error)); latchFirst(evidence,error,'CASE_CLEANUP');failure ||= error; };
    try {
      const closure = await manualSessions.closeAll();
      evidence.cleanup.manualClients = closure;
      evidence.cleanup.clientsClosed = closure.clientsClosed;
      assert(closure.clientsClosed && closure.errors.length === 0, "A119 manual client closure failed");
    } catch (error) { failed(error); }
    if (fixture) {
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
              if (state) assertA119OwnedAccountStateUnchanged(state, observed);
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
  if(label==='normal')assertCNativeProof(evidence.cNativeProof);
  evidence.ok = true;
}
async function verifySwitchUi(page, targetAccountSetCode, batch, oldOrder,evidence,expected) {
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

  assert(oldOrder?.createdByThisRun===true&&oldOrder.accountSetCode==="BLD-TEST", "A119 owned old order required");
  const originalIdentity=projectCIdentity(cancelSession);
  cCheck(originalIdentity.username===expected.username&&originalIdentity.tenantCode==="BLD-TEST","A119_C_IDENTITY_CHANGED");
  const mutationWindow=createCMutationWindow(page);
  let late,identityBefore,cNativeProof;
  let lateRead,primary=null,stage='LATE_PREPARE';
  let acceptDialogMessage = "";
  try {
    late=await prepareA119LateRead(page,{expectedBillNumbers:[oldOrder.billNo]});stage='LATE_READY';
    await page.getByTestId("module-销售管理").hover();
    await page.getByTestId("query-sales-order-form").click();
    await page.getByTestId("tab-sales-order-form-list").waitFor({ state: "visible" });
    await late.ready();
    await selectTargetFromUserMenu(page, targetAccountSetCode);
    page.once("dialog", async dialog => { acceptDialogMessage = dialog.message(); await dialog.accept(); });
    stage='SWITCH_CONFIRM';late.markSwitchStarted();
    await page.getByTestId("account-menu-switch-account-set").click();
    await page.getByTestId("home-account-set-summary").filter({ hasText: targetAccountSetCode }).waitFor({ state: "visible" });
    const switched = await browserFetch(page, "/api/system/session");
    const switchedSession = JSON.parse(switched.text);
    assert(switched.status === 200 && switchedSession.authenticated === true && switchedSession.tenant?.code === targetAccountSetCode, "A119 target session must be proven before releasing old GET");
    identityBefore=projectCIdentity(switchedSession);
    cCheck(identityBefore.username===expected.username&&identityBefore.tenantId===expected.targetId&&identityBefore.tenantCode===targetAccountSetCode&&identityBefore.permissionsSha256===originalIdentity.permissionsSha256,"A119_C_IDENTITY_CHANGED");
    mutationWindow.arm();
    stage='LATE_RELEASE';lateRead = await late.releaseAfterSwitch();
    await page.waitForLoadState("networkidle");
    await page.getByTestId("tab-sales-order-form").waitFor({ state: "detached" });
    assert(acceptDialogMessage.includes("未保存页签"), `accept dialog should mention dirty tabs, got: ${acceptDialogMessage}`);
    afterScreenshot = `a119-account-set-switch-target-${batch}.png`;
    await page.screenshot({ path: path.join(screenshotDir, afterScreenshot), fullPage: true });
    stage='TARGET_EMPTY';const [targetResponse] = await Promise.all([
      page.waitForResponse(response => {
        const url = new URL(response.url());
        return response.request().method() === "GET" && url.pathname === "/api/lists/sales-order-form-list" && url.searchParams.get("view") === "header";
      }),
      (async () => { await page.getByTestId("module-销售管理").hover(); await page.getByTestId("query-sales-order-form").click(); })()
    ]);
    const targetRows = await targetResponse.json();
    assert(targetResponse.status() === 200 && targetRows.total === 0 && Array.isArray(targetRows.rows) && targetRows.rows.length === 0, "A119 new account sales order list must be genuinely empty");
    const list = page.getByTestId("list-page-sales-order-form-list");
    await list.getByTestId("list-empty-state").waitFor({ state: "visible" });
    assert((await list.getByTestId("list-result-count").textContent())?.trim() === "筛选结果共 0 条，本页 0 条", "A119 target list DOM count must be zero");
    const text = await list.innerText();
    assert(late.oldBillNumbers().every(bill => !text.includes(bill)), "A119 old bill number leaked into target list");
    const targetSession = await browserFetch(page, "/api/system/session");
    assert(targetSession.status === 200 && JSON.parse(targetSession.text).tenant?.code === targetAccountSetCode, "A119 target session regressed after old read");
    lateRead.leakOracle = lateRead.status === "OLD_UPSTREAM_OWNED" ? "TARGET_EMPTY_AND_OLD_BILLS_ABSENT" : null;
    const identityAfter=projectCIdentity(JSON.parse(targetSession.text));
    cNativeProof={version:'A119_C_NATIVE_V1',transport:'UNKNOWN',contextDestruction:'UNKNOWN',realBrowserConsumption:'UNKNOWN',ownedOldBillCount:lateRead.oldBillCount,bindingFrozen:lateRead.bindingFrozen,browserBindingCount:lateRead.browserBindingCount,proxyBindingCount:lateRead.proxyBindingCount,upstreamStatus:200,proxy:lateRead.proxy,identityBefore,identityAfter,target:{status:targetResponse.status(),total:targetRows.total,rowCount:targetRows.rows.length,domZero:true,oldBillAbsent:true,dirtyClosed:true},mutationWindow:mutationWindow.finish()};
    assertCNativeProof(cNativeProof);
  } catch(error){primary=error;latchFirst(evidence,error,stage);throw error;
  } finally {
    mutationWindow.close();
    let closeError;try{await late?.close();}catch(error){closeError=error;}
    const lateErrors=collectLateErrors(closeError,late?.cleanupFailures()??[]);if(lateErrors.length)evidence.cleanup.lateErrors=lateErrors;
    if(closeError&&!primary){latchFirst(evidence,closeError,'LATE_CLOSE');throw closeError;}
  }


  return {
    cancelDialogMessage, acceptDialogMessage, lateRead, cNativeProof,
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
  if(mode==='full')await runCase("fault", true);
  assert(result.snapshotPsqlCalls === (mode==='full'?8:4), "A119 four independent snapshots must use exactly eight psql calls");
  manual.assertOriginalCoverage();
  const normalCase = result.cases.find(entry => entry.label === "normal");
  const faultCase = result.cases.find(entry => entry.label === "fault");
  result.lateReadComplete = normalCase?.ok === true
    && normalCase.lateRead?.status === "OLD_UPSTREAM_OWNED"
    && normalCase.lateRead.oldBillCount > 0
    && normalCase.lateRead.leakOracle === "TARGET_EMPTY_AND_OLD_BILLS_ABSENT";
  result.frontendConsumptionProven = false; // No frontend-consumption proof is inferred from transport completion.
  if(mode==='full'){
  result.ok = result.cases.length === 2 && result.cases.every(entry => entry.ok === true)
    && faultCase?.controlledAfterCreateFaultObserved === true && result.lateReadComplete === true;
  }else result.ok=result.cases.length===1&&normalCase?.ok===true&&result.lateReadComplete===true;
  result.cEvidenceMethod="A119_C_COMBINED_V1";
  assert(result.ok, "A119_MANDATORY_LATE_READ_AND_FAULT_CLEANUP_INCOMPLETE");
  assertCBody(result);
} catch (error) {
  result.ok = false;
  result.error = safeError(error);result.firstFailure??=firstRow(error,'LEAF_COVERAGE');
  process.exitCode = 1;
} finally {
  result.finishedAt = new Date().toISOString();
  for(const file of [runResultPath,resultPath])try{await writeFile(file,JSON.stringify(result,null,2)+'\n');}catch(error){result.firstFailure??=firstRow(error,'LEAF_RESULT_PERSIST');result.persistenceErrors??=[];result.persistenceErrors.push({stage:'LEAF_RESULT_PERSIST',code:safeError(error)});result.ok=false;process.exitCode=1;}
  console.log(JSON.stringify({ ok: result.ok, resultPath: path.relative(rootDir, runResultPath), snapshotPsqlCalls: result.snapshotPsqlCalls, cases: result.cases }, null, 2));
}

return result;
}
