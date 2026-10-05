import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

// Keep this controller free of auth module initialization and credential access.
// Re-project every field even when the actor supplied a pre-sanitized closure.
function sanitizeOwnedCleanupDiagnostic(value) {
  const field = key => { try { return Object.getOwnPropertyDescriptor(value, key)?.value; } catch { return undefined; } };
  const pick = (key, values) => values.includes(field(key)) ? field(key) : "UNKNOWN";
  const integer = (key, maximum) => Number.isSafeInteger(field(key)) && field(key) >= 0 && field(key) <= maximum ? field(key) : null;
  return {
    stage: pick("stage", ["COMMAND", "QUARANTINE", "REDIS", "OPERATION_LOG", "IDENTITY_DELETE", "RETAINED_IDENTITY", "REQUEST_FENCE", "HARD_DISABLE", "LOGOUT", "INITIAL", "CLOSURE", "UNKNOWN"]),
    tool: pick("tool", ["PSQL", "REDIS", "HTTP", "UNKNOWN"]),
    category: pick("category", ["GUARD_REJECTED", "INTENT_LIMIT", "SUBPROCESS_EXIT", "PROCESS_START", "TRANSPORT", "REQUEST_FENCE", "LOGOUT", "UNKNOWN"]),
    code: pick("code", ["REGRESSION_CHILD_PROCESS_GUARD_REJECTED", "REGRESSION_DOCKER_INTENT_LIMIT_REACHED", "REGRESSION_REQUEST_FENCE_HTTP_ERROR", "REGRESSION_REQUEST_FENCE_GENERATION_RECOVERY_FAILED", "REGRESSION_LOGOUT_FAILED", "REGRESSION_REDIS_SESSION_NOT_FOUND", "REGRESSION_REDIS_SESSION_AMBIGUOUS", "REGRESSION_REDIS_INVARIANT_CAPTURE_RACE", "ENOENT", "EACCES", "EPERM", "EAGAIN", "ECONNRESET", "ECONNREFUSED", "ETIMEDOUT", "EPIPE", "ENOTFOUND", "EAI_AGAIN", "ABORT_ERR", "ERR_STREAM_PREMATURE_CLOSE", "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT", "UND_ERR_SOCKET", "UND_ERR_ABORTED", "UNKNOWN"]),
    signal: ["SIGTERM", "SIGKILL", "SIGINT", "SIGABRT", "SIGPIPE", "SIGHUP", "SIGSEGV"].includes(field("signal")) ? field("signal") : null,
    status: integer("status", 599), elapsedMs: integer("elapsedMs", 86_400_000),
    admittedCount: integer("admittedCount", 4096), limit: field("limit") === 1024 ? 1024 : null
  };
}

const defaults = Object.freeze({
  md_product_category: ["FINISHED", "PACK", "RAW", "SEMI"],
  md_unit: ["KGS", "PCS", "个", "条", "箱"],
  md_warehouse: ["CK-001", "CK-002", "CK-003", "CK-004", "CK-005", "CK-006", "CK-007", "CK-008"],
  md_production_department: ["AZ", "BZ", "CY", "HJ", "JG"]
});
const literal = value => `'${String(value).replaceAll("'", "''")}'`;
function identifier(value) {
  assert.match(value, /^[a-z][a-z0-9_]{0,62}$/);
  return `"${value}"`;
}
const equal = (left, right) => assert.deepEqual(left, right);
const uuid = value => assert.match(value, /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i);
function numberingScope(database, schema) {
  const bytes = createHash("md5").update(`numbering:${database}:${schema}`, "utf8").digest();
  bytes[6] = (bytes[6] & 0x0f) | 0x30;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
function assertActor(actor) {
  uuid(actor.userId);
  assert.match(actor.username, /^r_[a-z0-9_]+_[0-9a-f]{12,32}$/);
  for (const key of ["login", "openRequestFence", "closeAndDrainRequestFence", "cleanup"]) assert.equal(typeof actor[key], "function");
}

/** A214's rejected writes still append the project's existing HTTP failure audit.
 * This proves the complete old set and exactly one narrowly bound new row; it
 * never permits an audit-table exemption or an unconfirmed request outcome. */
export function assertA214RejectedWriteLogAppend({ before, after, receipt, actor, account, startedAt, finishedAt }) {
  assert(Array.isArray(before) && Array.isArray(after));
  assert.equal(receipt?.actorId, actor.userId); uuid(actor.userId); uuid(account.id);
  assert([400, 403, 409].includes(receipt.status));
  const routes = new Map([
    ["/api/system/account-sets/current/initialize", "POST"],
    ["/api/system/account-sets/current/inventory-activation", "POST"],
    ["/api/inventory/opening-stock", "PUT"]
  ]);
  assert.equal(routes.get(receipt.pathname), receipt.method, "A214 unplanned rejected-write route");
  assert.equal(receipt.data?.status, receipt.status);
  assert.equal(typeof receipt.data?.reason, "string"); assert(receipt.data.reason.trim().length > 0);
  assert.equal(receipt.data.message, receipt.data.reason);
  const old = new Map(before.map(row => [row.id, row])), current = new Map(after.map(row => [row.id, row]));
  assert.equal(old.size, before.length); assert.equal(current.size, after.length);
  assert.equal(after.length, before.length + 1, "A214 rejection must append exactly one failure audit");
  for (const [id, row] of old) equal(current.get(id), row);
  const added = after.filter(row => !old.has(row.id)); assert.equal(added.length, 1);
  const row = added[0]; uuid(row.id);
  const fields = { module_code: "SECURITY", action_code: receipt.status === 403 ? "WRITE_DENIED" : "WRITE_FAILED",
    target_type: "http_endpoint", target_id: null, target_no: `${receipt.method} ${receipt.pathname}`,
    before_state: null, after_state: null, success: false, failure_reason: receipt.data.reason.trim().slice(0, 1000),
    operated_by: actor.userId, actor_type: "USER", actor_username: actor.username, actor_display_name: actor.displayName,
    account_set_id: account.id, account_set_code: account.code, account_set_name: account.name };
  equal(Object.keys(row).sort(), [...Object.keys(fields), "id", "operated_at"].sort());
  for (const [key, value] of Object.entries(fields)) equal(row[key], value);
  const start = Date.parse(startedAt), finish = Date.parse(finishedAt), recorded = Date.parse(row.operated_at);
  assert(Number.isFinite(start) && Number.isFinite(finish) && Number.isFinite(recorded) && start <= finish);
  assert(recorded >= start && recorded <= finish, "A214 failure audit falls outside the observed server-clock interval");
  return structuredClone(row);
}

/** The caller owns the business rollback. This controller owns only its newly
 * created tenant and the actual closure results of its registered identities. */
export function createOwnedAccountSetFixture({ rootDir, apiBase, runId, label, sql, owner }) {
  assert.equal(apiBase, "http://127.0.0.1:8080");
  assert.match(label, /^(?:(?:a141|a142|a163)_(?:main|fault)|a214_(?:main|isolation)|a215_main|a216_main|a217_main|a218_main|a219_main|a220_main)$/);
  assert.match(runId, /^[a-zA-Z0-9_-]{8,80}$/);
  assert.equal(typeof sql, "function");
  assertActor(owner);
  const openingActivationFixture = label.startsWith("a214_");
  const countBaselineFixture = label === "a215_main";
  const selectiveIssueFixture = label === "a216_main";
  const partialReturnFixture = label === "a217_main";
  const taskDemandFixture = label === "a218_main";
  const replenishmentFixture = label === "a219_main";
  const permissionRolesFixture = label === "a220_main";
  const manualActivationFixture = countBaselineFixture || selectiveIssueFixture || partialReturnFixture || taskDemandFixture || replenishmentFixture || permissionRolesFixture;
  const accountLifecycleFixture = openingActivationFixture || manualActivationFixture;
  const suffix = randomBytes(8).toString("hex");
  const plan = {
    code: `${permissionRolesFixture ? "A220" : replenishmentFixture ? "A219" : taskDemandFixture ? "A218" : partialReturnFixture ? "A217" : selectiveIssueFixture ? "A216" : countBaselineFixture ? "A215" : openingActivationFixture ? "A214" : "A209R6"}-${label.toUpperCase()}-${suffix.toUpperCase()}`,
    schemaName: `tenant_${permissionRolesFixture ? "a220" : replenishmentFixture ? "a219" : taskDemandFixture ? "a218" : partialReturnFixture ? "a217" : selectiveIssueFixture ? "a216" : countBaselineFixture ? "a215" : openingActivationFixture ? "a214" : "r6"}_${label}_${suffix}`,
    name: `${permissionRolesFixture ? "A220" : replenishmentFixture ? "A219" : taskDemandFixture ? "A218" : partialReturnFixture ? "A217" : selectiveIssueFixture ? "A216" : countBaselineFixture ? "A215" : openingActivationFixture ? "A214" : "R6"} ${label} ${suffix}`,
    environment: `${permissionRolesFixture ? "A220" : replenishmentFixture ? "A219" : taskDemandFixture ? "A218" : partialReturnFixture ? "A217" : selectiveIssueFixture ? "A216" : countBaselineFixture ? "A215" : openingActivationFixture ? "A214" : "R6"} owned ${runId}`,
    accountingPeriod: "2026-10", businessPeriod: "2026-10"
  };
  const directory = path.join(rootDir, "verification", permissionRolesFixture ? "a220-owned" : replenishmentFixture ? "a219-owned" : taskDemandFixture ? "a218-owned" : partialReturnFixture ? "a217-owned" : selectiveIssueFixture ? "a216-owned" : countBaselineFixture ? "a215-owned" : openingActivationFixture ? "a214-owned" : "a209-r6");
  mkdirSync(directory, { recursive: true });
  const prefix = path.join(directory, `${label}-${suffix}`);
  const actors = new Map([[owner.userId, owner]]);
  const drained = new Map(), closed = new Map(), numbers = new Map();
  const facts = { label, plan, attempted: false, ownershipVerified: false,
    clientsClosed: false, requestsDrained: false, identitiesClosed: false, removed: false };
  let account = null, initial = null, initialGrants = null, baseline = null;
  let creationStarted = false, cleanupStarted = false, recordCounter = 0;
  let lifecycleIntent = null, initializedRecorded = false, activationRecorded = false;
  const read = statement => JSON.parse(sql(statement));
  const query = (tag, statement) => read(`/* R6:${tag} */ ${statement}`);
  const scalar = (tag, statement) => sql(`/* R6:${tag} */ ${statement}`);
  function journal(stage, data) {
    const filename = `${prefix}-${String(recordCounter++).padStart(3, "0")}-${stage}.json`;
    writeFileSync(filename, `${JSON.stringify({ runId, plan, owner: { userId: owner.userId, username: owner.username }, ...data }, null, 2)}\n`, { flag: "wx", mode: 0o600 });
    facts.lastRecoveryPath = path.relative(rootDir, filename);
  }
  const inventory = () => query("inventory", "SELECT COALESCE(jsonb_agg(to_jsonb(a) ORDER BY id),'[]'::jsonb) FROM public.sys_account_set a");
  const databaseIdentity = () => query("database", `SELECT jsonb_build_object('database',current_database(),
    'startedAt',pg_postmaster_start_time(),'databaseOid',(SELECT oid FROM pg_database WHERE datname=current_database()))`);
  const adminDigest = () => scalar("admin", `SELECT encode(public.digest(jsonb_build_object(
    'user',to_jsonb(u),'roles',(SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY role_id),'[]'::jsonb) FROM public.sys_user_role r WHERE user_id=u.id),
    'grants',(SELECT COALESCE(jsonb_agg(to_jsonb(g) ORDER BY id),'[]'::jsonb) FROM public.sys_user_account_set g WHERE user_id=u.id),
    'scopes',(SELECT COALESCE(jsonb_agg(to_jsonb(s) ORDER BY session_token),'[]'::jsonb) FROM public.sys_session_account_scope s WHERE user_id=u.id)
    )::text,'sha256'),'hex') FROM public.sys_user u WHERE username='admin'`);
  const tableNames = schema => query("tables", `SELECT COALESCE(jsonb_agg(tablename ORDER BY tablename),'[]'::jsonb) FROM pg_tables WHERE schemaname=${literal(schema)}`);
  const summarySql = (schema, table) => `SELECT jsonb_build_object('count',count(*),'sha256',encode(public.digest(
    COALESCE(string_agg(to_jsonb(r)::text,E'\\n' ORDER BY to_jsonb(r)::text),''),'sha256'),'hex')) FROM ${identifier(schema)}.${identifier(table)} r`;
  function dataSnapshot(schema, tables) {
    assert(tables.length > 0);
    return query("data", `SELECT jsonb_object_agg(name,state) FROM (VALUES ${tables.map(table =>
      `(${literal(table)},(${summarySql(schema, table)}))`).join(",")}) AS snapshots(name,state)`);
  }
  function metadataSql(schema) {
    return `SELECT jsonb_build_object('oid',snapshot->>'oid','sha256',
      encode(public.digest(snapshot::text,'sha256'),'hex')) FROM (
      SELECT jsonb_build_object('oid',n.oid::text,'namespace',jsonb_build_object('owner',n.nspowner,'acl',n.nspacl),
      'objects',(SELECT COALESCE(jsonb_agg(jsonb_build_object('oid',c.oid::text,'name',c.relname,'kind',c.relkind,
        'owner',c.relowner,'acl',c.relacl,'persistence',c.relpersistence,'tablespace',c.reltablespace,'accessMethod',c.relam,
        'options',c.reloptions,'rowSecurity',c.relrowsecurity,'forceRowSecurity',c.relforcerowsecurity,
        'definition',CASE WHEN c.relkind='i' THEN pg_get_indexdef(c.oid) ELSE NULL END) ORDER BY c.oid),'[]'::jsonb) FROM pg_class c WHERE c.relnamespace=n.oid),
      'columns',(SELECT COALESCE(jsonb_agg(to_jsonb(a) ORDER BY a.attrelid,a.attnum),'[]'::jsonb) FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid WHERE c.relnamespace=n.oid AND a.attnum>0),
      'defaults',(SELECT COALESCE(jsonb_agg(jsonb_build_object('oid',ad.oid,'definition',pg_get_expr(ad.adbin,ad.adrelid)) ORDER BY ad.oid),'[]'::jsonb) FROM pg_attrdef ad JOIN pg_class c ON c.oid=ad.adrelid WHERE c.relnamespace=n.oid),
      'triggers',(SELECT COALESCE(jsonb_agg(to_jsonb(tr)||jsonb_build_object('definition',pg_get_triggerdef(tr.oid)) ORDER BY tr.oid),'[]'::jsonb) FROM pg_trigger tr JOIN pg_class c ON c.oid=tr.tgrelid WHERE c.relnamespace=n.oid),
      'rules',(SELECT COALESCE(jsonb_agg(to_jsonb(rw) ORDER BY rw.oid),'[]'::jsonb) FROM pg_rewrite rw JOIN pg_class c ON c.oid=rw.ev_class WHERE c.relnamespace=n.oid),
      'policies',(SELECT COALESCE(jsonb_agg(to_jsonb(po) ORDER BY po.oid),'[]'::jsonb) FROM pg_policy po JOIN pg_class c ON c.oid=po.polrelid WHERE c.relnamespace=n.oid),
      'constraints',(SELECT COALESCE(jsonb_agg(to_jsonb(co)||jsonb_build_object('definition',pg_get_constraintdef(co.oid)) ORDER BY co.oid),'[]'::jsonb) FROM pg_constraint co WHERE co.connamespace=n.oid))
      AS snapshot FROM pg_namespace n WHERE n.nspname=${literal(schema)}) metadata_snapshot`;
  }
  const metadata = schema => query("metadata", metadataSql(schema));
  function otherTenantSnapshots(accounts) {
    return Object.fromEntries(accounts.filter(a => a.schema_name !== "public").map(a => {
      const tables = tableNames(a.schema_name);
      return [a.schema_name, { tables, metadata: metadata(a.schema_name), data: dataSnapshot(a.schema_name, tables) }];
    }));
  }
  const grantsSql = id => `SELECT COALESCE(jsonb_agg(to_jsonb(g) ORDER BY id),'[]'::jsonb) FROM public.sys_user_account_set g WHERE account_set_id=${literal(id)}::uuid`;
  function candidates() {
    return query("candidates", `SELECT COALESCE(jsonb_agg(to_jsonb(a) ORDER BY id),'[]'::jsonb) FROM public.sys_account_set a
      WHERE code=${literal(plan.code)} OR schema_name=${literal(plan.schemaName)}`);
  }
  function proveCreation(responseId) {
    equal(databaseIdentity(), baseline.database);
    const rows = candidates();
    const namespaceCount = Number(scalar("namespace-count", `SELECT count(*) FROM pg_namespace WHERE nspname=${literal(plan.schemaName)}`));
    if (!rows.length) {
      assert(!responseId && namespaceCount === 0, "R6 ambiguous creation: retain recovery records");
      return null;
    }
    assert.equal(rows.length, 1, "R6 ambiguous account identity");
    const a = rows[0]; uuid(a.id);
    assert(!responseId || a.id === responseId, "R6 response UUID mismatch");
    for (const [key, value] of Object.entries({ code: plan.code, name: plan.name, environment: plan.environment,
      schema_name: plan.schemaName, database_name: baseline.database.database, attachment_prefix: `account-sets/${plan.code}`,
      redis_key_prefix: plan.code, ...(!accountLifecycleFixture || !account ? { version: 0, initialized: false } : {}), enabled: true })) equal(a[key], value);
    assert.equal(namespaceCount, 1);
    const audit = query("creation-audit", `SELECT COALESCE(jsonb_agg(to_jsonb(l) ORDER BY id),'[]'::jsonb) FROM public.sys_operation_log l
      WHERE action_code='CREATE_ACCOUNT_SET' AND target_type='sys_account_set' AND target_id=${literal(a.id)}::uuid
      AND target_no=${literal(plan.code)} AND success=TRUE AND operated_by=${literal(owner.userId)}::uuid AND actor_username=${literal(owner.username)}`);
    assert.equal(audit.length, 1, "R6 creation audit does not prove ownership");
    if (account) { equal(a, account); equal(metadata(plan.schemaName), initial.metadata); return account; }
    if (accountLifecycleFixture) {
      equal(a.inventory_opening_locked, false);
      equal(a.inventory_opening_locked_at, null);
      equal(a.inventory_opening_lock_reason, null);
    }
    const tables = tableNames(plan.schemaName);
    assert.equal(tables.length, 92, "R6 unexpected current tenant table set");
    const data = dataSnapshot(plan.schemaName, tables);
    for (const table of tables) {
      assert.equal(data[table].count, defaults[table]?.length || 0, `R6 non-default initial data in ${table}`);
      if (defaults[table]) {
        const codes = query("default-codes", `SELECT jsonb_agg(code ORDER BY code) FROM ${identifier(plan.schemaName)}.${identifier(table)}`);
        equal([...codes].sort(), [...defaults[table]].sort());
      }
    }
    const meta = metadata(plan.schemaName);
    assert(meta && /^[0-9]+$/.test(meta.oid));
    const grants = query("initial-grants", grantsSql(a.id));
    assert(grants.length > 0 && grants.some(g => g.user_id === owner.userId));
    journal("owned", { account: a, audit, initial: { tables, metadata: meta, data }, grants, baseline });
    account = a; initial = { tables, metadata: meta, data }; initialGrants = grants;
    facts.ownershipVerified = true; facts.accountId = a.id; facts.schemaOid = meta.oid;
    return account;
  }
  async function create() {
    assert(!creationStarted, "R6 create may only be attempted once"); creationStarted = true;
    baseline = { accounts: inventory(), database: databaseIdentity(), adminDigest: adminDigest() };
    assert.match(baseline.adminDigest, /^[a-f0-9]{64}$/);
    baseline.otherTenants = otherTenantSnapshots(baseline.accounts);
    journal("intent", { baseline });
    assert.equal(candidates().length, 0, "R6 account collision: no deletion authority");
    assert.equal(Number(scalar("namespace-count", `SELECT count(*) FROM pg_namespace WHERE nspname=${literal(plan.schemaName)}`)), 0, "R6 namespace collision: no deletion authority");
    const opened = await owner.openRequestFence();
    assert.equal(opened.state, "OPEN");
    const cookie = await owner.login("BLD-TEST");
    facts.attempted = true;
    const response = await fetch("http://127.0.0.1:8080/api/system/account-sets", {
      method: "POST", headers: { "Content-Type": "application/json", Cookie: cookie }, body: JSON.stringify(plan),
      signal: AbortSignal.timeout(30000)
    });
    const text = await response.text();
    assert.equal(response.status, 200, `R6 account creation failed status=${response.status}`);
    let result; try { result = JSON.parse(text); } catch { throw new Error("R6 account creation returned invalid JSON"); }
    const id = result?.accountSet?.id; uuid(id);
    const a = proveCreation(id);
    return { id: a.id, code: a.code, name: a.name, schemaName: a.schema_name, enabled: a.enabled };
  }
  async function registerActor(actor) {
    assert(!cleanupStarted, "R6 cannot register actors during cleanup"); assertActor(actor);
    assert(!actors.has(actor.userId), "R6 duplicate actor registration");
    actors.set(actor.userId, actor);
    journal("actor", { actor: { userId: actor.userId, username: actor.username } });
    const opened = await actor.openRequestFence();
    assert.equal(opened.state, "OPEN");
  }
  // A214 has exactly two authorized registry transitions. A successful response
  // alone is not a wildcard to accept the current registry row: retain the full
  // before row, bind the actor/route/result, and prove the fixed field delta plus
  // the transaction's audit record and server timestamps before advancing CAS.
  function beginAccountLifecycle(operation, actor, document = null) {
    assert(accountLifecycleFixture, "R6 account lifecycle is exclusive to A214, A215, A216, A217 and A218 main");
    assert(account && !cleanupStarted && !lifecycleIntent, "A214 lifecycle is already pending or closing");
    assert(actors.get(actor.userId) === actor, "A214 lifecycle actor is not registered");
    assert(["initialize", "manual", "first-formal"].includes(operation));
    assert(!manualActivationFixture || operation !== "first-formal", "A215/A216/A217/A218 fixture uses explicit manual activation only");
    assert.equal(account.inventory_opening_locked, false);
    if (operation === "initialize") assert(!initializedRecorded && account.initialized === false);
    else assert(initializedRecorded && !activationRecorded);
    if (operation === "first-formal") {
      uuid(document?.id); assert.equal(document?.billNo, "QTCK000001");
      assert.equal(numbers.size, 1, "A214 posting needs the proven draft number first");
    } else assert.equal(document, null);
    equal(candidates(), [account]);
    const startedAt = query("lifecycle-clock", "SELECT to_jsonb(clock_timestamp()::text)");
    assert(Number.isFinite(Date.parse(startedAt)));
    const intent = { id: randomBytes(16).toString("hex"), operation, startedAt,
      actor: { userId: actor.userId, username: actor.username }, document, before: account };
    journal("lifecycle-intent", { intent });
    lifecycleIntent = intent;
    return intent.id;
  }
  function recordAccountLifecycle(intentId, receipt, activation = null) {
    assert(accountLifecycleFixture && lifecycleIntent?.id === intentId && !cleanupStarted,
      "A214 lifecycle lacks the exact pending intent");
    const intent = lifecycleIntent, operation = intent.operation;
    assert.equal(receipt?.status, 200); assert.equal(receipt?.method, "POST");
    const pathname = operation === "initialize" ? "/api/system/account-sets/current/initialize"
      : operation === "manual" ? "/api/system/account-sets/current/inventory-activation"
      : `/api/other-stock-outs/${intent.document.billNo}/audit`;
    assert.equal(receipt?.pathname, pathname);
    assert.equal(receipt?.actorId, intent.actor.userId);
    if (operation !== "first-formal") assert.equal(receipt.body?.expectedAccountSetId, account.id);
    if (operation === "initialize") {
      assert.equal(typeof receipt.body?.clearBusinessData, "boolean");
      assert.equal(receipt.data?.ok, true); assert.equal(receipt.data?.accountSet?.id, account.id);
      assert.equal(receipt.data?.accountSet?.code, account.code);
      assert.equal(receipt.data?.accountSet?.schemaName, plan.schemaName);
      assert.equal(receipt.data?.accountSet?.initialized, true);
      assert.equal(activation, null);
    } else {
      if (operation === "manual") activation = receipt.data;
      else {
        assert.equal(receipt.data?.id, intent.document.id);
        assert.equal(receipt.data?.billNo, intent.document.billNo);
        assert.equal(receipt.data?.status, "AUDITED");
      }
      assert.equal(activation?.accountSetId, account.id); assert.equal(activation?.accountSetCode, account.code);
      assert.equal(activation?.state, "LOCKED");
      assert.equal(activation?.lockReason, operation === "manual" ? "MANUAL" : "FIRST_FORMAL_STOCK");
      assert(Number.isFinite(Date.parse(activation?.lockedAt)));
    }
    const observed = candidates(); assert.equal(observed.length, 1);
    const next = observed[0];
    const changed = operation === "initialize"
      ? ["initialized", "initialized_at", "updated_at", "version"]
      : ["inventory_opening_locked", "inventory_opening_locked_at", "inventory_opening_lock_reason", "updated_at", "version"];
    const fixed = value => Object.fromEntries(Object.entries(value).filter(([key]) => !changed.includes(key)));
    equal(fixed(next), fixed(intent.before));
    assert.equal(next.version, intent.before.version + 1);
    if (operation === "initialize") {
      assert.equal(next.initialized, true); assert.equal(next.initialized_at, next.updated_at);
    } else {
      assert.equal(next.inventory_opening_locked, true);
      assert.equal(next.inventory_opening_lock_reason, activation.lockReason);
    }
    const action = operation === "initialize" ? "INITIALIZE_ACCOUNT_SET" : "ACTIVATE_INVENTORY";
    const proof = query("lifecycle-proof", `SELECT jsonb_build_object(
      'timestamps', ${literal(next.updated_at)}::timestamptz >= ${literal(intent.startedAt)}::timestamptz
        AND ${literal(next.updated_at)}::timestamptz <= clock_timestamp()
        ${operation === "initialize" ? "" : `AND ${literal(next.inventory_opening_locked_at)}::timestamptz = ${literal(activation.lockedAt)}::timestamptz
          AND ${literal(next.inventory_opening_locked_at)}::timestamptz >= ${literal(next.updated_at)}::timestamptz
          AND ${literal(next.inventory_opening_locked_at)}::timestamptz <= clock_timestamp()`},
      'logs', (SELECT COALESCE(jsonb_agg(to_jsonb(l) ORDER BY id),'[]'::jsonb)
        FROM ${identifier(plan.schemaName)}.sys_operation_log l WHERE action_code=${literal(action)}
          AND target_type='sys_account_set' AND target_id=${literal(account.id)}::uuid
          AND target_no=${literal(account.code)} AND success=TRUE))`);
    assert.equal(proof.timestamps, true, "A214 lifecycle timestamps lack a server-clock bound");
    assert.equal(proof.logs.length, 1, "A214 lifecycle audit must be unique");
    const log = proof.logs[0]; uuid(log.id);
    if (operation === "initialize") {
      equal(log.before_state, { initialized: false });
      equal(log.after_state, { initialized: true, clearedBusinessData: receipt.body.clearBusinessData });
      assert.equal(log.failure_reason, null);
    } else {
      equal(log.before_state, { locked: false }); equal(log.after_state, { locked: true });
      assert.equal(log.failure_reason, activation.lockReason);
    }
    if (operation === "first-formal") {
      assert.equal(log.operated_by, null); assert.equal(log.actor_username, null); assert.equal(log.actor_type, "SYSTEM");
    } else {
      assert.equal(log.operated_by, intent.actor.userId); assert.equal(log.actor_username, intent.actor.username); assert.equal(log.actor_type, "USER");
    }
    journal("lifecycle-confirmed", { intent, receipt, activation, next, proof });
    account = next; lifecycleIntent = null;
    if (operation === "initialize") initializedRecorded = true; else activationRecorded = true;
    facts.lifecycleTransitions = Number(initializedRecorded) + Number(activationRecorded);
  }
  function recordNumberedDocument(documentType, billNo) {
    assert(!manualActivationFixture, "A215/A216/A217/A218/A219/A220 must restore all owned numbering rows to its initial empty state");
    assert(account && !cleanupStarted);
    // A163 owns a transfer-only numbering contract. Existing receipt fixtures
    // cannot authorize a transfer row, nor can A163 authorize receipt numbering.
    const expected = openingActivationFixture
      ? { type: "otherStockOut", prefix: "QTCK", description: "其他出库单" }
      : label.startsWith("a163_")
      ? { type: "cashTransfer", prefix: "ZJZZ", description: "资金转账单" }
      : { type: "arReceipt", prefix: "SKD", description: "收款单" };
    assert.equal(documentType, expected.type);
    assert.equal(numbers.size, 0, "R6 only one known document may allocate a number");
    assert.equal(billNo, `${expected.prefix}000001`, "R6 owned numbering must begin at one");
    const row = query("numbering", `SELECT to_jsonb(s) FROM ${identifier(plan.schemaName)}.document_number_sequence s WHERE document_type=${literal(expected.type)}`);
    assert(row && row.account_set_id === numberingScope(baseline.database.database, plan.schemaName)
      && row.document_type === expected.type && row.prefix === expected.prefix && row.description === expected.description
      && row.last_number === 1 && row.version === 1 && row.width === 6 && row.enabled === true,
    "R6 unexpected owned numbering row");
    uuid(row.id);
    numbers.set(documentType, row); journal("numbering", { documentType, billNo, row });
  }
  async function drain({ clientsClosed }) {
    cleanupStarted = true; facts.clientsClosed = clientsClosed === true;
    const errors = [];
    for (const actor of actors.values()) {
      try {
        const result = await actor.closeAndDrainRequestFence();
        assert.equal(result.activeCount, 0);
        assert.equal(result.state, "CLOSED", "R6 requires an observed CLOSED server fence for every actor");
        drained.set(actor.userId, result);
      } catch { errors.push(`R6 actor request drain failed: ${actor.username}`); }
    }
    facts.requestsDrained = drained.size === actors.size;
    if (facts.attempted && facts.clientsClosed && facts.requestsDrained) {
      try {
        assert(!lifecycleIntent, "A214 unresolved lifecycle intent must be retained");
        proveCreation(); facts.ownershipRecheckPassed = true;
      } catch { errors.push("R6 creation ownership recheck failed; retain recovery records"); }
    }
    journal("drained", { facts, actors: [...actors.values()].map(a => ({ userId: a.userId, username: a.username,
      drain: drained.get(a.userId) ?? null })), errors });
    if (!facts.clientsClosed) errors.push("R6 clients did not close");
    if (errors.length) throw new Error(errors.join("; "));
    return { ok: true, requestsDrained: facts.requestsDrained };
  }
  async function cleanupIdentities() {
    const errors = [], diagnostics = [];
    for (const actor of [...actors.values()].reverse()) {
      let result;
      try {
        result = await actor.cleanup({ allowForcedRedisRelease: true });
        assert.equal(result.closed, true); closed.set(actor.userId, result);
      } catch (error) {
        errors.push(`R6 identity cleanup failed: ${actor.username}`);
        const closure = result ?? error?.cleanup ?? {};
        const state = {};
        for (const key of ["cleaned", "runtimeAccessCleaned", "closed", "principalDeleted", "retainedDisabled",
          "hardDisabled", "reusableTombstone", "requestFenceClosed"]) {
          if (typeof closure[key] === "boolean") state[key] = closure[key];
        }
        for (const key of ["forcedRedisSessionCount", "operationLogSchemaCount"]) {
          if (Number.isSafeInteger(closure[key]) && closure[key] >= 0) state[key] = closure[key];
        }
        // Keep closure facts without propagating arbitrary SQL/auth error text.
        diagnostics.push({ userId: actor.userId, username: actor.username, state,
          reportedErrorCount: Number.isSafeInteger(closure.errorCount) && closure.errorCount >= 0 && closure.errorCount <= 4096 ? closure.errorCount : null,
          stages: Array.isArray(closure.diagnostics) ? closure.diagnostics.slice(0, 4096).map(sanitizeOwnedCleanupDiagnostic) : [] });
      }
    }
    facts.identitiesClosed = closed.size === actors.size;
    journal("identities", { facts, closed: [...closed.keys()], errors, diagnostics });
    if (errors.length) throw new Error(`${errors.join("; ")}; closure diagnostics=${JSON.stringify(diagnostics)}`);
    return { ok: true, count: closed.size };
  }
  function assertFinalState() {
    equal(databaseIdentity(), baseline.database);
    equal(candidates(), [account]); equal(metadata(plan.schemaName), initial.metadata);
    equal(tableNames(plan.schemaName), initial.tables);
    const current = dataSnapshot(plan.schemaName, initial.tables);
    for (const table of initial.tables) {
      if (table === "document_number_sequence" && numbers.size) {
        const rows = query("numbering-final", `SELECT COALESCE(jsonb_agg(to_jsonb(s) ORDER BY document_type),'[]'::jsonb) FROM ${identifier(plan.schemaName)}.document_number_sequence s`);
        equal(rows, [...numbers.values()]);
      } else equal(current[table], initial.data[table]);
    }
    const expectedGrants = initialGrants.filter(g => !actors.has(g.user_id));
    equal(query("final-grants", grantsSql(account.id)), expectedGrants);
    return { current, expectedGrants };
  }
  async function cleanup({ businessRestored }) {
    assert(facts.clientsClosed && facts.requestsDrained && facts.identitiesClosed,
      "R6 client/fence/identity closure is incomplete; preserve tenant");
    assert(businessRestored === true, "R6 business rollback incomplete; preserve tenant");
    if (facts.attempted && !account) {
      assert.equal(candidates().length, 0, "R6 unproven created account must be retained");
      assert.equal(Number(scalar("namespace-count", `SELECT count(*) FROM pg_namespace WHERE nspname=${literal(plan.schemaName)}`)), 0);
    }
    if (account) {
      assert(facts.ownershipVerified && facts.ownershipRecheckPassed, "R6 creation ownership recheck is incomplete");
      const final = assertFinalState();
      journal("before-drop", { account, initial, final, facts, numbers: [...numbers.values()] });
      const dependencyQueries = [
        `SELECT count(*) FROM public.sys_user WHERE default_account_set_id=${literal(account.id)}::uuid`,
        `SELECT count(*) FROM public.sys_session_account_scope WHERE account_set_id=${literal(account.id)}::uuid`,
        `SELECT count(*) FROM public.sys_account_set_backup WHERE account_set_id=${literal(account.id)}::uuid`,
        `SELECT count(*) FROM public.sys_operation_log WHERE target_id=${literal(account.id)}::uuid OR account_set_code=${literal(account.code)}`,
        ...["document_number_sequence", "inv_stock_balance", "inv_stock_opening", "inv_stock_txn"].map(t =>
          `SELECT count(*) FROM public.${t} WHERE account_set_id=${literal(account.id)}::uuid`),
        `SELECT count(*) FROM pg_trigger WHERE tgrelid IN ('public.sys_account_set'::regclass,'public.sys_user_account_set'::regclass) AND NOT tgisinternal`,
        `SELECT count(*) FROM pg_rewrite WHERE ev_class IN ('public.sys_account_set'::regclass,'public.sys_user_account_set'::regclass)`,
        `SELECT count(*) FROM pg_class WHERE oid IN ('public.sys_account_set'::regclass,'public.sys_user_account_set'::regclass) AND (relrowsecurity OR relforcerowsecurity)`
      ];
      // RESTRICT protects the tenant DROP, not ON DELETE actions on platform
      // registry rows. Freeze the known incoming FK topology and reject user
      // triggers/rules before either registry/grant DELETE can have side effects.
      const registryForeignKeysSql = `SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'schema',n.nspname,'table',t.relname,'target',p.relname,
        'columns',(SELECT jsonb_agg(a.attname ORDER BY k.ordinality) FROM unnest(c.conkey) WITH ORDINALITY k(num,ordinality) JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num),
        'targetColumns',(SELECT jsonb_agg(a.attname ORDER BY k.ordinality) FROM unnest(c.confkey) WITH ORDINALITY k(num,ordinality) JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num),
        'delete',c.confdeltype,'update',c.confupdtype) ORDER BY n.nspname,t.relname,c.conname),'[]'::jsonb)
        FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid JOIN pg_namespace n ON n.oid=t.relnamespace JOIN pg_class p ON p.oid=c.confrelid
        WHERE c.contype='f' AND c.confrelid IN ('public.sys_account_set'::regclass,'public.sys_user_account_set'::regclass)`;
      const expectedForeignKeys = ["document_number_sequence", "inv_stock_balance", "inv_stock_opening", "inv_stock_txn",
        "sys_account_set_backup", "sys_session_account_scope", "sys_user", "sys_user_account_set"].map(table => ({
        schema: "public", table, target: "sys_account_set", columns: [table === "sys_user" ? "default_account_set_id" : "account_set_id"],
        targetColumns: ["id"], delete: ["sys_account_set_backup", "sys_session_account_scope", "sys_user_account_set"].includes(table) ? "c" : "a", update: "a"
      }));
      const checks = [
        `IF (${registryForeignKeysSql}) IS DISTINCT FROM ${literal(JSON.stringify(expectedForeignKeys))}::jsonb THEN RAISE EXCEPTION 'R6 unknown registry foreign-key topology'; END IF;`,
        `IF (SELECT to_jsonb(a) FROM public.sys_account_set a WHERE id=${literal(account.id)}::uuid) IS DISTINCT FROM ${literal(JSON.stringify(account))}::jsonb THEN RAISE EXCEPTION 'R6 account drift'; END IF;`,
        `IF (SELECT oid::text FROM pg_namespace WHERE nspname=${literal(plan.schemaName)}) IS DISTINCT FROM ${literal(initial.metadata.oid)} THEN RAISE EXCEPTION 'R6 namespace replaced'; END IF;`,
        `IF (${metadataSql(plan.schemaName)}) IS DISTINCT FROM ${literal(JSON.stringify(initial.metadata))}::jsonb THEN RAISE EXCEPTION 'R6 schema metadata drift'; END IF;`,
        `IF (${grantsSql(account.id)}) IS DISTINCT FROM ${literal(JSON.stringify(final.expectedGrants))}::jsonb THEN RAISE EXCEPTION 'R6 grant drift'; END IF;`,
        `IF (SELECT jsonb_agg(tablename ORDER BY tablename) FROM pg_tables WHERE schemaname=${literal(plan.schemaName)}) IS DISTINCT FROM ${literal(JSON.stringify(initial.tables))}::jsonb THEN RAISE EXCEPTION 'R6 tables changed'; END IF;`,
        ...dependencyQueries.map(q => `IF (${q})<>0 THEN RAISE EXCEPTION 'R6 live or unknown dependency'; END IF;`),
        ...Object.entries(final.current).map(([table, state]) => `IF (${summarySql(plan.schemaName, table)}) IS DISTINCT FROM ${literal(JSON.stringify(state))}::jsonb THEN RAISE EXCEPTION 'R6 data changed: ${table}'; END IF;`)
      ];
      scalar("drop", `BEGIN; SET LOCAL lock_timeout='5s';
        LOCK TABLE public.sys_account_set, public.sys_user_account_set IN SHARE ROW EXCLUSIVE MODE;
        SELECT id FROM public.sys_account_set WHERE id=${literal(account.id)}::uuid FOR UPDATE;
        SELECT id FROM public.sys_user_account_set WHERE account_set_id=${literal(account.id)}::uuid ORDER BY id FOR UPDATE;
        ${initial.tables.map(t => `LOCK TABLE ${identifier(plan.schemaName)}.${identifier(t)} IN ACCESS EXCLUSIVE MODE;`).join("\n")}
        DO $owned$ BEGIN ${checks.join("\n")} END $owned$;
        DELETE FROM public.sys_user_account_set WHERE account_set_id=${literal(account.id)}::uuid;
        DROP TABLE ${initial.tables.map(t => `${identifier(plan.schemaName)}.${identifier(t)}`).join(",")} RESTRICT;
        DROP SCHEMA ${identifier(plan.schemaName)} RESTRICT;
        DELETE FROM public.sys_account_set WHERE id=${literal(account.id)}::uuid; COMMIT;`);
      assert.equal(candidates().length, 0);
      assert.equal(Number(scalar("namespace-count", `SELECT count(*) FROM pg_namespace WHERE nspname=${literal(plan.schemaName)}`)), 0);
      facts.removed = true;
    }
    if (baseline) {
      equal(inventory(), baseline.accounts); equal(adminDigest(), baseline.adminDigest);
      equal(otherTenantSnapshots(baseline.accounts), baseline.otherTenants);
      facts.otherAccountsUnchanged = true; facts.sharedAdminUnchanged = true;
    }
    facts.ok = true; journal("closed", { facts });
    return evidence();
  }
  function evidence() {
    return JSON.parse(JSON.stringify({ ...facts, registeredActors: actors.size, drainedActors: drained.size,
      closedActors: closed.size, numberedDocuments: numbers.size }));
  }
  return { create, registerActor, hasActor: actor => actors.get(actor.userId) === actor,
    beginAccountLifecycle, recordAccountLifecycle,
    recordNumberedDocument, drain, cleanupIdentities, cleanup, evidence };
}
