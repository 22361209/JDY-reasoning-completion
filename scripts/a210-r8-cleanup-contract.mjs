#!/usr/bin/env node
// A210-R8 actual-source control-flow contract. This program never imports the
// live regression, its credential helper, Playwright, or a database driver.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import vm from "node:vm";

const source = await readFile(new URL("./a163-cash-transfer-regression.mjs", import.meta.url), "utf8");
const ownedSource = await readFile(new URL("./helpers/regression-owned-account-set-fixture.mjs", import.meta.url), "utf8");
const cases = [];
const models = [];
let activeCase = "";
const clone = value => JSON.parse(JSON.stringify(value));
const sha256 = value => createHash("sha256").update(value).digest("hex");

function extract(text, name, indent = "") {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const starts = [...text.matchAll(new RegExp(`^${indent}(?:export )?(?:async )?function ${escaped}\\(`, "gm"))];
  assert.equal(starts.length, 1, `unique actual function required: ${name}`);
  const tail = text.slice(starts[0].index).replace(/^(\s*)export /, "$1");
  let declaration = tail.split("\n", 1)[0];
  try { new vm.Script(declaration); }
  catch {
    const closing = new RegExp(`^${indent}\\}`, "m").exec(tail);
    assert(closing, `actual closing boundary required: ${name}`);
    declaration = tail.slice(0, closing.index + indent.length + 1);
  }
  new vm.Script(declaration, { filename: `actual-a163-${name}.vm` });
  return declaration;
}

function uniqueIndex(text, marker) {
  const position = text.indexOf(marker);
  assert(position >= 0 && text.indexOf(marker, position + marker.length) === -1,
    `unique actual source boundary required: ${marker.trim()}`);
  return position;
}

async function check(name, action) {
  activeCase = name;
  await action();
  cases.push(name);
}

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function eventBefore(events, earlier, later) {
  const first = events.findIndex(event => event.name === earlier);
  const second = events.findIndex(event => event.name === later);
  assert(first >= 0 && second > first, `expected ${earlier} before ${later}`);
}

const limits = [
  "Actual A163 initialization, request tracking, cleanup, SQL builders, log checks and top-level catch/finally execute in a VM; external I/O is an explicit memory model.",
  "The long cash-transfer/browser business scenario is modeled at its runBusiness boundary. The real two-viewport scenario belongs to the standard targeted runner.",
  "SQL text invariants and rejection propagation are checked. No PostgreSQL statement is executed; this does not prove row locks, transactions, foreign keys or real concurrent CAS behavior.",
  "The shared owned-account helper contract separately proves creation-response loss, source readback and namespace/registry ownership. Modeled controller responses here do not replace that proof.",
  "Faults must be reached and the run must fail. A retained recovery record or attempted cleanup is never reported as successful resource restoration."
];

const stateSource = source.slice(uniqueIndex(source, "const rootDir = "), uniqueIndex(source, "function safeError("))
  .replaceAll("import.meta.dirname", JSON.stringify(path.dirname(new URL(import.meta.url).pathname)));
const names = [...source.matchAll(/^(?:async )?function ([A-Za-z0-9_]+)\(/gm)]
  .map(match => match[1]).filter(name => name !== "runBusiness");
assert.equal(new Set(names).size, names.length, "actual top-level function names must be unique");
for (const name of ["initializeFixtures", "run", "cleanup", "request", "trackOperation", "rememberActor",
  "closeBrowserClients", "restoreOwnedBusiness", "captureTransferOnlyLogs", "verifyTransferOnlyLogs", "cleanupTransferRole",
  "captureGlobalActorOrphans", "actorOrphanDigest", "canonicalJson"]) {
  assert(names.includes(name), `required actual implementation function: ${name}`);
}
const stateAccess = `
  function contractState() {
    return { actorFixtures, actorCookies, pendingRequests, browserWrites, browsers,
      publicOwnedAccountIds, tenantOwnedAccountIds, transferIntents, disabledAccounts,
      creator, identity, ownedAccountSet, ownedAccount, tenantCode, tenantSchema,
      accountCodes, snapshotCodes, tenantCodes, transferOnlyFixture,
      roleSnapshot, roleAttempted, tenantRestoreSnapshot,
      requestOutcomeUncertain, clientClosureFailed, cleanupSqlUncertain,
      cleanupEvidence, evidence, primaryError, businessComplete, batch };
  }
  function contractSeedBusiness(value) {
    businessComplete = value.complete !== false;
    evidence = value.evidence ?? { ok: true, batch };
    if (value.tenantCookie) tenantCookie = value.tenantCookie;
    if (value.ownedNumberRecorded !== undefined) ownedNumberRecorded = value.ownedNumberRecorded;
    if (value.snapshot !== undefined) tenantRestoreSnapshot = value.snapshot;
  }
`;
const compiled = new vm.Script(stateSource + "\n" + names.map(name => extract(source, name)).join("\n")
  + stateAccess + "\n({" + [...names, "contractState", "contractSeedBusiness"].join(",") + "})",
{ filename: "actual-a163-r8-contract.vm" });
const sharedFunctions = ["registerActor", "drain", "cleanupIdentities", "evidence"];
const hasActorSource = /hasActor:\s*(actor\s*=>\s*actors\.get\(actor\.userId\)\s*===\s*actor)/.exec(ownedSource)?.[1];
assert(hasActorSource, "actual helper hasActor identity contract required");
const sharedCompiled = new vm.Script(extract(ownedSource, "sanitizeOwnedCleanupDiagnostic") + "\n"
  + sharedFunctions.map(name => extract(ownedSource, name, "  ")).join("\n")
  + `\n({${sharedFunctions.join(",")}, hasActor: ${hasActorSource}})`, { filename: "actual-owned-r8-contract.vm" });

function uuid(index) { return `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`; }

function makeController(owner, harness) {
  const actors = new Map([[owner.userId, owner]]), drained = new Map(), closed = new Map(), numbers = new Map();
  const facts = { attempted: false, ownershipVerified: false, clientsClosed: false,
    requestsDrained: false, identitiesClosed: false, removed: false, schemaOid: "314159" };
  const context = vm.createContext({ assert, Error, Number, Array, Object, Map, Set, JSON,
    actors, drained, closed, numbers, facts, cleanupStarted: false, lifecycleIntent: harness.options.lifecycleIntent ?? null,
    assertActor: actor => { assert(actor?.userId); assert.equal(typeof actor.cleanup, "function"); },
    proveCreation: () => { harness.event("controller.readback"); return harness.account; },
    journal: (stage, data) => {
      const actor = stage === "actor" ? harness.actors.find(item => item.userId === data.actor.userId) : null;
      harness.event(`journal:${stage}${actor ? ":" + actor.key : ""}`);
    }
  });
  const actual = sharedCompiled.runInContext(context);
  return {
    async create() {
      harness.event("controller.create");
      await owner.openRequestFence();
      await owner.login("BLD-TEST");
      facts.attempted = true;
      harness.accountExists = true;
      harness.event("controller.created");
      facts.ownershipVerified = true;
      return harness.account;
    },
    async registerActor(actor) {
      harness.event(`register.before:${actor.key}`);
      assert.equal(harness.methods.contractState().actorFixtures[actor.key], actor,
        "actor must be saved locally before its registration await");
      return actual.registerActor(actor);
    },
    hasActor: actual.hasActor,
    async drain(options) { harness.event("controller.drain"); return actual.drain(options); },
    async cleanupIdentities() { harness.event("controller.identities"); return actual.cleanupIdentities(); },
    async cleanup({ businessRestored }) {
      harness.event("controller.cleanup");
      assert.equal(facts.clientsClosed, true, "modeled account removal requires closed clients");
      assert.equal(facts.requestsDrained, true, "modeled account removal requires actual drain result");
      assert.equal(facts.identitiesClosed, true, "modeled account removal requires actual identity result");
      assert.equal(businessRestored, true, "modeled account removal requires actual caller restoration result");
      if (harness.accountExists) { harness.event("controller.drop"); facts.removed = true; }
      return actual.evidence();
    },
    evidence: actual.evidence,
    recordNumberedDocument(type, billNo) {
      assert.equal(type, "cashTransfer"); assert.equal(billNo, "ZJZZ000001");
      harness.event("controller.numbering");
      numbers.set(type, billNo);
    },
    model: { actors, drained, closed, facts }
  };
}

function fixture(options = {}) {
  const events = [], actors = [], statements = [], requests = [], recovery = [];
  const database = { roles: [], permissions: [], logs: [], orphanRows: clone(options.orphanRows ?? []),
    public: { accounts: [], transfers: [], facts: [] },
    tenant: { accounts: [], transfers: [], facts: [] } };
  const account = { id: uuid(90), code: "A163-CONTRACT-OWNED", name: "modeled owned account",
    schemaName: "tenant_a163_contract", enabled: true };
  let methods, controller, nextId = 1, injectionHit = false, activeLogouts = 0, maximumLogouts = 0;
  const harness = { events, actors, statements, requests, recovery, database, account, options,
    caseName: activeCase,
    event(name, details = {}) {
      events.push({ name, ...details });
      if (options.fail === name) {
        injectionHit = true;
        throw new Error(`modeled interruption: ${name}`);
      }
    },
    get methods() { return methods; },
    get controller() { return controller; },
    get injectionHit() { return injectionHit; },
    get maximumLogouts() { return maximumLogouts; }
  };
  const actorKey = { a163_create: "creator", a163_admin: "admin", a163_warehouse: "warehouse", a163_cash: "transferOnly" };
  function actorFactory(_base, configuration) {
    const key = actorKey[configuration.label];
    assert(key, `unexpected actual actor label: ${configuration.label}`);
    harness.event(`factory:${key}`);
    const actor = { key, userId: uuid(100 + actors.length), username: `r_a163_${key.toLowerCase()}_0123456789ab`,
      roleCode: configuration.roleCode ?? "ADMIN", requestFenceGeneration: 1, cleanupCalls: 0, loginCalls: 0,
      async openRequestFence() { harness.event(`open:${key}`); return { state: "OPEN", activeCount: 0 }; },
      async closeAndDrainRequestFence() {
        harness.event(`drain:${key}`);
        return { state: options.badFence === key ? "UNMANAGED" : "CLOSED", activeCount: options.activeFence === key ? 1 : 0 };
      },
      async login(code) {
        harness.event(`login:${key}`, { code });
        actor.loginCalls += 1;
        return `contract-cookie-${key}-${code}-${actor.loginCalls}`;
      },
      async logout(cookie) {
        activeLogouts += 1; maximumLogouts = Math.max(maximumLogouts, activeLogouts);
        try { harness.event(`logout:${key}`, { cookie }); await Promise.resolve(); }
        finally { activeLogouts -= 1; }
      },
      sensitiveArtifactValues() { return []; },
      async cleanup() {
        harness.event(`identity:${key}`);
        actor.cleanupCalls += 1;
        if (actor.cleanupCalls > 1) return { cleaned: true }; // No second closed receipt may be invented.
        if (options.identityDiagnostic?.actor === key) {
          const error = new Error(options.identityDiagnostic.rawError);
          error.cleanup = { closed: false, principalDeleted: false, errorCount: 1,
            diagnostics: [options.identityDiagnostic.value] };
          throw error;
        }
        if (key === "transferOnly" && !options.retainActorLogs) database.logs = [];
        if (key === "transferOnly" && options.logAfter) options.logAfter(database.logs, actor);
        actor.principalRemoved = true;
        return { closed: true, requestFenceClosed: true, principalDeleted: true };
      }
    };
    actors.push(actor);
    return actor;
  }
  function execute(sql) {
    statements.push(sql);
    return modelSql(harness, sql);
  }
  const fakeProcess = { env: {}, argv: ["node", "a163-cash-transfer-regression.mjs"], exitCode: 0 };
  const context = vm.createContext({ Error, AggregateError, Date, URL, URLSearchParams, Headers,
    AbortSignal: { timeout: milliseconds => ({ milliseconds }) }, Buffer, Map, Set, Object, Array, Number, String, JSON,
    Promise, path, createHash, randomUUID: () => uuid(nextId++),
    process: fakeProcess,
    console: { log: value => { events.push({ name: "console.report", value }); }, error: value => { events.push({ name: "console.error", value }); } },
    setTimeout: callback => { if (options.browserTimeout) queueMicrotask(callback); return 1; },
    clearTimeout: () => {},
    mkdir: async () => harness.event("mkdir:screenshots"),
    mkdirSync: () => {},
    writeFileSync: (filename, content, writeOptions) => {
      const data = JSON.parse(content);
      assert.equal(writeOptions.mode, 0o600); assert.equal(writeOptions.flag, "wx");
      harness.event(`persist:${data.stage}`);
      recovery.push({ filename, data });
    },
    writeFile: async (filename, content) => { harness.event("write:result"); harness.result = JSON.parse(content); },
    readFile: async () => { throw new Error("unexpected file read outside modeled business boundary"); },
    execFileSync: (program, arguments_) => {
      assert.equal(program, "docker"); assert.equal(arguments_.at(-2), "-c");
      return execute(arguments_.at(-1));
    },
    fetch: async (url, request) => {
      const entry = { url, method: request.method ?? "GET", body: request.body ? JSON.parse(request.body) : null,
        cookie: request.headers.get("Cookie") };
      requests.push(entry);
      harness.event("http:fetch", entry);
      return modelHttp(harness, entry);
    },
    createIsolatedAdminSessionFixture: actorFactory,
    createIsolatedRoleSessionFixture: actorFactory,
    createOwnedAccountSetFixture: configuration => {
      harness.event("controller.construct");
      controller = makeController(configuration.owner, harness);
      return controller;
    },
    chromium: { launch: async () => { throw new Error("browser launch belongs to modeled runBusiness"); } },
    runBusiness: async () => {
      harness.event("business:start");
      seedBusiness(harness);
      if (options.business) await options.business(harness);
      harness.event("business:complete");
    }
  });
  methods = compiled.runInContext(context);
  harness.context = context;
  harness.process = fakeProcess;
  harness.state = () => methods.contractState();
  harness.seed = () => seedBusiness(harness);
  harness.execute = execute;
  models.push(harness);
  return harness;
}

function seedBusiness(h) {
  const state = h.state(), stamp = "2026-10-04T00:00:00+00:00";
  const makeAccount = (code, index, schema) => ({ id: uuid(index), code, name: `modeled ${code}`,
    account_type: "CASH", currency: code === state.accountCodes.usd ? "USD" : "CNY", remark: `A163 ${state.batch}`,
    enabled: true, audit_status: "AUDITED", version: 1, created_at: stamp, updated_at: stamp });
  h.database.public.accounts = [...Object.values(state.accountCodes), ...Object.values(state.snapshotCodes)]
    .map((code, index) => makeAccount(code, 201 + index, "public"));
  h.database.tenant.accounts = Object.values(state.tenantCodes).map((code, index) => makeAccount(code, 301 + index, state.tenantSchema));
  for (const [rows, map, schema] of [[h.database.public.accounts, state.publicOwnedAccountIds, "public"],
    [h.database.tenant.accounts, state.tenantOwnedAccountIds, state.tenantSchema]]) {
    for (const row of rows) map.set(row.code, { id: row.id, code: row.code, name: row.name, currency: row.currency,
      accountType: "CASH", remark: row.remark, schema });
  }
  const transfer = { id: uuid(401), bill_no: "ZJZZ000001", bill_date: "2026-07-16",
    source_account_id: uuid(301), target_account_id: uuid(302), currency: "CNY", amount: "3.00",
    remark: `A163 tenant ${state.batch}`, status: "DRAFT", audited_at: stamp, reversed_at: stamp,
    version: 2, created_at: stamp, updated_at: stamp };
  h.database.tenant.transfers = [transfer];
  h.database.tenant.facts = [
    [uuid(301), "-3.00", "AUDIT", 1], [uuid(302), "3.00", "AUDIT", 1],
    [uuid(301), "3.00", "REVERSE", 2], [uuid(302), "-3.00", "REVERSE", 2]
  ].map(([account_id, amount_delta, posting_action, posting_version], index) => ({ id: uuid(501 + index),
    cash_transfer_id: transfer.id, account_id, currency: "CNY", amount_delta, posting_action, posting_version, created_at: stamp }));
  state.transferIntents.push({ schema: state.tenantSchema, id: transfer.id, billNo: transfer.bill_no,
    billDate: transfer.bill_date, sourceAccountId: transfer.source_account_id, targetAccountId: transfer.target_account_id,
    amount: 3, remark: transfer.remark });
  const publicTransfer = { ...transfer, id: uuid(410), bill_no: "ZJZZ009910", source_account_id: uuid(201),
    target_account_id: uuid(202), remark: `A163 public ${state.batch}` };
  h.database.public.transfers = [publicTransfer];
  h.database.public.facts = h.database.tenant.facts.map((row, index) => ({ ...row, id: uuid(510 + index),
    cash_transfer_id: publicTransfer.id, account_id: row.account_id === uuid(301) ? uuid(201) : uuid(202) }));
  state.transferIntents.push({ schema: "public", id: publicTransfer.id, billNo: publicTransfer.bill_no,
    billDate: publicTransfer.bill_date, sourceAccountId: publicTransfer.source_account_id,
    targetAccountId: publicTransfer.target_account_id, amount: 3, remark: publicTransfer.remark });
  const actor = state.actorFixtures.transferOnly;
  h.database.logs = Array.from({ length: 7 }, (_, index) => ({ id: uuid(601 + index), operated_by: actor.userId,
    actor_type: "USER", actor_username: actor.username, actor_display_name: "A163 资金转账最小权限用户",
    action_code: index < 4 ? ["CREATE", "UPDATE", "AUDIT", "UPDATE_STATUS"][index] : ["SAVE_DRAFT", "AUDIT", "REVERSE"][index - 4],
    target_type: index < 4 ? "md_financial_account" : "cash_transfer", success: index >= 4, created_at: stamp }));
  if (h.options.logBefore) h.options.logBefore(h.database.logs, actor);
  h.methods.contractSeedBusiness({ ownedNumberRecorded: true,
    tenantCookie: "contract-cookie-admin-" + state.tenantCode,
    evidence: { ok: true, batch: state.batch, cleanup: state.cleanupEvidence } });
  h.controller.recordNumberedDocument("cashTransfer", "ZJZZ000001");
  h.publicBefore = clone(h.database.public);
}

function jsonLiterals(sql) {
  return [...sql.matchAll(/IS DISTINCT FROM\s+'((?:[^']|'')*)'::jsonb/g)].map(match => {
    try { return JSON.parse(match[1].replaceAll("''", "'")); } catch { return undefined; }
  }).filter(value => value !== undefined);
}

function modelSql(h, sql) {
  const state = h.state(), db = h.database;
  if (sql.includes("LEFT JOIN public.sys_user u ON u.id=l.operated_by")) {
    assert(sql.includes("jsonb_agg(jsonb_build_object(") && sql.includes("'id', l.id, 'actorId', l.operated_by, 'rowText', to_jsonb(l)::text")
      && sql.includes("ORDER BY l.id") && sql.includes("FROM public.sys_operation_log l LEFT JOIN public.sys_user u ON u.id=l.operated_by")
      && sql.includes("WHERE l.operated_by IS NOT NULL AND u.id IS NULL"), "actual external snapshot SQL must preserve complete PG rows and reference classification");
    const read = h.orphanReads = (h.orphanReads ?? 0) + 1;
    h.event(`orphans:read:${read}`);
    if (h.options.orphanRead) return h.options.orphanRead(read, db);
    const ownedOrphans = db.logs.filter(log => h.actors.some(actor => actor.userId === log.operated_by && actor.principalRemoved))
      .map(log => ({ id: log.id, actorId: log.operated_by, rowText: JSON.stringify(log) }));
    return JSON.stringify([...db.orphanRows, ...ownedOrphans].sort((left, right) => left.id.localeCompare(right.id)));
  }
  if (sql.includes("INSERT INTO public.sys_role")) {
    h.event("sql:role-create");
    const role = state.transferOnlyFixture;
    db.roles = [{ id: role.roleId, code: role.roleCode, name: "A163 资金转账最小权限", enabled: true }];
    db.permissions = [{ id: role.permissionId, role_id: role.roleId, permission_code: "finance.cash_transfer.audit", enabled: true }];
    h.event("sql:role-created");
    return "";
  }
  if (sql.includes("DO $a163_restore$")) {
    h.event("sql:owned-restore");
    assertOwnedSql(h, sql);
    if (h.options.casMutation) h.options.casMutation(db.tenant);
    const snapshots = jsonLiterals(sql);
    assert.equal(snapshots.length, 4, "catalog plus three complete row arrays must be bound into actual restore SQL");
    if (h.options.dependencyFailure) {
      h.event("injected:dependency"); h.modelRefusalHit = true;
      throw new Error("modeled dependency CAS refusal");
    }
    const actual = [[], db.tenant.facts, db.tenant.transfers, db.tenant.accounts];
    if (JSON.stringify(actual) !== JSON.stringify(snapshots)) {
      h.modelRefusalHit = true;
      throw new Error("modeled complete-row CAS refusal");
    }
    db.tenant = { accounts: [], transfers: [], facts: [] };
    h.event("sql:owned-restored");
    return "";
  }
  if (sql.includes("DO $a163_role$")) {
    h.event("sql:role-cleanup");
    assertRoleSql(h, sql);
    if (h.options.roleMutation) h.options.roleMutation(db);
    const [expected] = jsonLiterals(sql);
    if (h.options.roleDependency || JSON.stringify({ roles: db.roles, permissions: db.permissions }) !== JSON.stringify(expected)) {
      h.modelRefusalHit = true;
      throw new Error("modeled role full-row or reference refusal");
    }
    db.roles = []; db.permissions = [];
    h.event("sql:role-removed");
    return "";
  }
  if (sql.includes("jsonb_build_object('roles'")) return JSON.stringify({ roles: db.roles, permissions: db.permissions });
  if (sql.includes("jsonb_build_object('ids'")) {
    h.event("logs:after");
    const ids = [...sql.matchAll(/'([0-9a-f-]{36})'::uuid/g)].map(match => match[1]);
    const actor = state.actorFixtures.transferOnly;
    return JSON.stringify({ ids: db.logs.filter(row => ids.includes(row.id)).length,
      actor: db.logs.filter(row => row.operated_by === actor.userId || row.actor_username === actor.username).length,
      user: actor.cleanupCalls === 1 ? 0 : 1 });
  }
  if (sql.includes("FROM public.sys_operation_log l")) {
    h.event("logs:before");
    return JSON.stringify(db.logs);
  }
  if (sql.includes("FROM pg_tables")) return JSON.stringify(["cash_transfer", "cash_transfer_fact", "md_financial_account",
    ...Array.from({ length: 89 }, (_, index) => `model_table_${String(index).padStart(2, "0")}`)].sort());
  if (sql.includes("FROM pg_constraint c")) return "[]";
  const storage = sql.includes(`"${h.account.schemaName}"`) ? db.tenant : db.public;
  if (sql.includes("jsonb_agg(to_jsonb(a)")) {
    const codes = [...sql.matchAll(/'((?:[^']|'')*)'/g)].map(match => match[1].replaceAll("''", "'"));
    return JSON.stringify(storage.accounts.filter(row => codes.includes(row.code)));
  }
  if (sql.includes("jsonb_agg(to_jsonb(t)")) return JSON.stringify(storage.transfers);
  if (sql.includes("jsonb_agg(to_jsonb(f)")) return JSON.stringify(storage.facts);
  if (sql.includes("jsonb_agg(to_jsonb(r)")) {
    const key = sql.includes('"cash_transfer_fact"') ? "facts" : sql.includes('"cash_transfer"') ? "transfers" : "accounts";
    return JSON.stringify(storage[key]);
  }
  throw new Error("unexpected SQL shape in actual-source memory model");
}

function assertOwnedSql(h, sql) {
  const firstDelete = sql.indexOf("DELETE FROM");
  assert(firstDelete > sql.indexOf("DO $a163_restore$"));
  assert.equal((sql.slice(0, firstDelete).match(/LOCK TABLE /g) ?? []).length, 92);
  for (const table of ["cash_transfer_fact", "cash_transfer", "md_financial_account"]) {
    assert(sql.includes(`FROM "${h.account.schemaName}"."${table}" r`) && sql.includes(`A163 complete ${table} row set drift`));
    assert(sql.includes(`DELETE FROM "${h.account.schemaName}"."${table}" WHERE id IN (`));
  }
  const checks = sql.slice(0, firstDelete);
  assert.equal((checks.match(/IS DISTINCT FROM /g) ?? []).length, 5, "namespace identity, catalog and all three complete table sets precede deletion");
  assert(checks.includes("SELECT oid::text FROM pg_namespace") && checks.includes("IS DISTINCT FROM '314159'"));
  for (const term of ["pg_constraint", "pg_trigger", "pg_rewrite", "pg_inherits", "relrowsecurity", "relforcerowsecurity",
    "dependency.source_schema", "dependency.target_column", "reference_count<>0", "GET DIAGNOSTICS deleted_count=ROW_COUNT"])
    assert(sql.includes(term), `actual restore must retain ${term}`);
  assert(sql.indexOf('."cash_transfer_fact" WHERE id IN') < sql.indexOf('."cash_transfer" WHERE id IN'));
  assert(sql.indexOf('."cash_transfer" WHERE id IN') < sql.indexOf('."md_financial_account" WHERE id IN'));
  assert(!/DELETE FROM\s+(?:"?public"?\.)/i.test(sql));
  assert(!/DELETE FROM[^;]*WHERE\s+cash_transfer_id/i.test(sql), "never cascade-delete an unenumerated fact set by parent UUID");
  assert(!/DELETE FROM[^;]*document_number_sequence/i.test(sql), "numbering remains under the owned helper contract");
  assert(sql.trim().endsWith("COMMIT;"));
}

function assertRoleSql(h, sql) {
  assert(sql.indexOf("LOCK TABLE public.sys_role") < sql.indexOf("DELETE FROM"));
  assert(sql.includes("IS DISTINCT FROM") && sql.includes(JSON.stringify(h.state().roleSnapshot)));
  assert(sql.includes("public.sys_user_role WHERE role_id=") && sql.includes("public.sys_user_account_set WHERE role_code="));
  assert(sql.indexOf("DELETE FROM public.sys_permission WHERE id=") < sql.indexOf("DELETE FROM public.sys_role WHERE id="));
  assert(!sql.includes("DELETE FROM public.sys_user ") && !sql.includes("DELETE FROM public.sys_operation_log"));
}

function modelHttp(h, request) {
  const pathname = new URL(request.url).pathname;
  const storage = request.cookie.includes(h.account.code) ? h.database.tenant : h.database.public;
  let body = {};
  if (pathname.endsWith("/status")) {
    const code = decodeURIComponent(pathname.split("/").at(-2));
    const row = storage.accounts.find(account => account.code === code);
    assert(row, "modeled status mutation must target an exact owned account");
    row.enabled = false; row.version += 1;
  } else if (pathname.endsWith("/reverse")) {
    const billNo = decodeURIComponent(pathname.split("/").at(-2));
    const row = storage.transfers.find(transfer => transfer.bill_no === billNo);
    assert(row, "modeled reversal must target an exact owned transfer");
    row.status = "DRAFT"; row.version += 1;
  } else if (pathname.endsWith("/draft")) {
    body = { id: uuid(901), billNo: "ZJZZ999991" };
  } else if (pathname === "/api/system/session") {
    body = { authenticated: true };
  } else throw new Error("unexpected HTTP path in actual-source memory model");
  h.event("http:committed", { pathname });
  return { status: h.options.httpStatus ?? 200, ok: (h.options.httpStatus ?? 200) < 400,
    async text() { h.event("http:body", { pathname }); return h.options.badJson ? "invalid-json" : JSON.stringify(body); } };
}

const driver = source.slice(uniqueIndex(source, "try {\n  await run();\n} catch (error) {"));
assert(driver.includes("} finally {") && driver.includes("await cleanup()") && driver.includes("process.exitCode = 1"),
  "actual module driver must include initialization failure handling, finally and terminal FAIL");
const driverScript = new vm.Script(`(async () => {\n${driver}\n})()`, { filename: "actual-a163-top-level-r8.vm" });
async function runTop(h) {
  let timer;
  try {
    await Promise.race([
      driverScript.runInContext(h.context),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("actual control flow did not terminate in the bounded memory model")), 2500); })
    ]);
  } finally { clearTimeout(timer); }
  return h.result;
}
function failed(h) {
  assert.equal(h.result?.ok, false, "actual top-level result must remain FAIL");
  assert.equal(h.process.exitCode, 1);
}
function noBusinessDeletion(h) {
  assert(!h.events.some(event => event.name === "sql:owned-restored" || event.name === "controller.drop"),
    "no modeled business deletion or account removal may follow an unproved boundary");
  assert.notEqual(h.state().cleanupEvidence.tenantBusinessRestored, true);
}
function identitiesOnce(h) {
  for (const actor of h.actors) assert.equal(actor.cleanupCalls, 1, `exactly one cleanup owner for ${actor.key}`);
}

await check("actual module driver closes the normal initialized run and retains public business", async () => {
  const h = fixture();
  await runTop(h);
  assert.equal(h.result.ok, true); assert.equal(h.process.exitCode, 0);
  identitiesOnce(h);
  assert.equal(h.maximumLogouts, 1);
  assert.equal(h.database.public.accounts.length, 7);
  assert(h.database.public.accounts.every(row => row.enabled === false));
  assert.deepEqual(h.database.public.transfers, h.publicBefore.transfers);
  assert.deepEqual(h.database.public.facts, h.publicBefore.facts);
  for (const account of h.database.public.accounts) assert.equal(
    h.database.public.facts.filter(row => row.account_id === account.id).reduce((sum, row) => sum + Number(row.amount_delta), 0), 0);
  assert.deepEqual(h.database.tenant, { accounts: [], transfers: [], facts: [] });
  assert.equal(h.database.roles.length, 0); assert.equal(h.database.permissions.length, 0);
  assert.equal(h.state().cleanupEvidence.publicBusinessRetained, true);
  eventBefore(h.events, "logout:transferOnly", "logs:before");
  eventBefore(h.events, "journal:drained", "logs:before");
  eventBefore(h.events, "logs:before", "controller.identities");
  eventBefore(h.events, "identity:transferOnly", "logs:after");
  eventBefore(h.events, "sql:owned-restored", "controller.drop");
  assert.deepEqual(clone(h.state().cleanupEvidence.ownedExactRestore.deletionOrder),
    ["cash_transfer_fact", "cash_transfer", "md_financial_account"]);
  const logs = h.state().cleanupEvidence.transferOnlyOperationLogs;
  assert.equal(logs.capturedCount, 7); assert.equal(new Set(logs.capturedIds).size, 7);
  assert.equal(logs.exactIdsAbsent, true); assert.equal(logs.actorRowsAbsent, true);
  assert.equal(logs.capturedAfterLogout, true); assert.equal(logs.capturedAfterDrain, true);
  assert.equal(logs.removedCapturedCount, 7);
});

const initializationFaults = [
  "mkdir:screenshots", "factory:creator", "controller.construct", "persist:before-account-create",
  "controller.create", "open:creator", "login:creator", "controller.created", "sql:role-create", "sql:role-created",
  "persist:role-intent", "persist:role-created", "factory:admin", "factory:warehouse", "factory:transferOnly",
  ...["admin", "warehouse", "transferOnly"].flatMap(key => [`register.before:${key}`, `journal:actor:${key}`, `open:${key}`, `login:${key}`]),
  "persist:initialized"
];
for (const point of initializationFaults) {
  await check(`actual initialization interruption at ${point} reaches finally and never starts business`, async () => {
    const h = fixture({ fail: point });
    await runTop(h);
    assert.equal(h.injectionHit, true, "declared fault must be reached");
    failed(h);
    assert(!h.events.some(event => event.name === "business:start"));
    assert.equal(h.state().cleanupEvidence.attempted, true);
    identitiesOnce(h);
    assert(h.events.some(event => event.name === "persist:final"), "safe final recovery attempt remains observable");
  });
}

for (const point of ["http:fetch", "http:committed", "http:body"]) {
  await check(`${point} write outcome stays unknown after successful logout and is not retried`, async () => {
    const h = fixture({ fail: point, business: async state => {
      await state.methods.request("", "/api/cash-transfers/draft", { method: "POST", body: { amount: 3 } });
    } });
    await runTop(h);
    assert.equal(h.injectionHit, true); failed(h); noBusinessDeletion(h); identitiesOnce(h);
    assert.equal(h.state().requestOutcomeUncertain, true);
    assert.equal(h.requests.length, 1, "a lost business write may not be retried during cleanup");
    assert(!h.events.some(event => event.name === "business:complete"));
  });
}
for (const [name, options] of [["HTTP 503", { httpStatus: 503 }], ["invalid response JSON", { badJson: true }]]) {
  await check(`actual API write ${name} remains unknown and cannot authorize recovery`, async () => {
    const h = fixture({ ...options, business: async state => {
      await state.methods.request("", "/api/cash-transfers/draft", { method: "POST", body: { amount: 3 } });
    } });
    await runTop(h); failed(h); noBusinessDeletion(h);
    assert.equal(h.requests.length, 1); assert.equal(h.state().requestOutcomeUncertain, true);
    assert(h.events.some(event => event.name === "http:body"));
  });
}

for (const [name, options] of [
  ["browser close failure", { fail: "browser:close", business: async h => {
    h.state().browsers.add({ async close() { h.event("browser:close"); }, isConnected() { return true; } });
  } }],
  ["durable recovery failure", { fail: "persist:before-cleanup" }],
  ["fence drain rejection", { fail: "drain:admin" }],
  ["UNMANAGED fence", { badFence: "admin" }],
  ["nonzero active fence", { activeFence: "admin" }],
  ["logout transport failure", { fail: "logout:creator" }]
]) {
  await check(`${name} remains FAIL and never authorizes owned business deletion`, async () => {
    const h = fixture(options); await runTop(h);
    if (options.fail) assert.equal(h.injectionHit, true);
    failed(h); noBusinessDeletion(h); identitiesOnce(h);
    assert(h.events.some(event => event.name === "identity:transferOnly"));
    if (options.fail === "logout:creator") {
      assert(h.events.some(event => event.name === "logout:transferOnly"), "later actor logout still attempted");
      assert.equal(h.maximumLogouts, 1);
    }
  });
}

await check("one identity cleanup failure still attempts the other identities and never invents closed", async () => {
  const h = fixture({ fail: "identity:transferOnly" }); await runTop(h);
  assert.equal(h.injectionHit, true); failed(h);
  assert.equal(h.state().cleanupEvidence.identitiesClosed, false);
  for (const key of ["creator", "admin", "warehouse"]) assert.equal(h.actors.find(actor => actor.key === key).cleanupCalls, 1);
  assert(!h.events.some(event => event.name === "controller.drop"));
  assert.notEqual(h.state().cleanupEvidence.roleRemoved, true);
});

for (const [name, mutate] of [
  ["missing versioned leg", tables => tables.facts.pop()],
  ["extra same-parent fact", tables => tables.facts.push({ ...tables.facts[0], id: uuid(995) })],
  ["changed posting version", tables => { tables.facts[0].posting_version = 9; }],
  ["net-zero but wrong opposing legs", tables => { tables.facts[0].amount_delta = "-4.00"; tables.facts[1].amount_delta = "4.00"; }],
  ["changed source account", tables => { tables.transfers[0].source_account_id = uuid(998); }]
]) {
  await check(`actual source-set validation rejects ${name} before modeled CAS`, async () => {
    const h = fixture({ business: async state => { mutate(state.database.tenant); state.validationMutationApplied = true; } });
    await runTop(h); failed(h); noBusinessDeletion(h);
    assert.equal(h.validationMutationApplied, true);
    assert(!h.events.some(event => event.name === "sql:owned-restore"));
    assert(h.state().cleanupEvidence.phaseErrors.some(error => error.phase === "business normalization"));
  });
}

await check("actual pending-operation drain prevents restoration until the request settles", async () => {
  const pending = deferred(), entered = deferred();
  const h = fixture({ business: async state => {
    state.methods.trackOperation(pending.promise, { businessWrite: true });
    entered.resolve();
  } });
  const run = runTop(h);
  await entered.promise;
  await Promise.resolve(); await Promise.resolve();
  assert.equal(h.state().pendingRequests.size, 1);
  noBusinessDeletion(h);
  pending.reject(new Error("modeled late unknown write"));
  await run;
  failed(h); noBusinessDeletion(h); identitiesOnce(h);
  assert.equal(h.state().requestOutcomeUncertain, true);
  assert.equal(h.state().pendingRequests.size, 0);
});

function browserContext() {
  const handlers = new Map();
  return {
    on(name, handler) { handlers.set(name, handler); },
    emit(name, value) { assert(handlers.has(name)); return handlers.get(name)(value); }
  };
}
await check("actual browser write tracking retains a failed in-flight write", async () => {
  const h = fixture({ business: async state => {
    const context = browserContext(); state.methods.trackBrowserContext(context);
    const request = { url: () => "http://127.0.0.1:8080/api/cash-transfers/draft", method: () => "POST" };
    context.emit("request", request);
    assert.equal(state.state().browserWrites.size, 1);
    context.emit("requestfailed", request);
  } });
  await runTop(h);
  failed(h); noBusinessDeletion(h);
  assert.equal(h.state().requestOutcomeUncertain, true);
  assert.equal(h.state().browserWrites.size, 0);
});
for (const kind of ["response-body-loss", "server-503"]) {
  await check(`actual browser ${kind} tracking stays uncertain after requestfinished`, async () => {
    const h = fixture({ fail: kind === "response-body-loss" ? "browser:body" : undefined,
      business: async state => {
        const context = browserContext(); state.methods.trackBrowserContext(context);
        const request = { url: () => "http://127.0.0.1:8080/api/cash-transfers/draft", method: () => "POST",
          postDataJSON: () => ({ amount: 3 }) };
        context.emit("request", request);
        context.emit("response", { request: () => request, url: request.url, status: () => kind === "server-503" ? 503 : 200,
          ok: () => kind !== "server-503", json: async () => { state.event("browser:body"); return { id: uuid(911), billNo: "ZJZZ009911" }; } });
        context.emit("requestfinished", request);
        await state.methods.settlePendingRequests();
      } });
    await runTop(h); failed(h); noBusinessDeletion(h);
    if (kind === "response-body-loss") assert.equal(h.injectionHit, true);
    assert.equal(h.state().requestOutcomeUncertain, true); assert.equal(h.state().browserWrites.size, 0);
  });
}

await check("browser write timeout is an actual cleanup failure, not a successful drain", async () => {
  const h = fixture({ browserTimeout: true, business: async state => {
    const context = browserContext(); state.methods.trackBrowserContext(context);
    context.emit("request", { url: () => "http://127.0.0.1:8080/api/cash-transfers/draft", method: () => "POST" });
  } });
  await runTop(h);
  failed(h); noBusinessDeletion(h);
  assert.equal(h.state().requestOutcomeUncertain, true);
  assert.equal(h.state().browserWrites.size, 1, "unfinished browser request is retained in recovery evidence");
});

const driftFields = {
  accounts: ["id", "code", "name", "currency", "remark", "enabled", "audit_status", "version", "created_at", "updated_at"],
  transfers: ["id", "bill_no", "source_account_id", "target_account_id", "currency", "amount", "remark", "status", "version", "created_at"],
  facts: ["id", "cash_transfer_id", "account_id", "currency", "amount_delta", "posting_action", "posting_version", "created_at"]
};
for (const [table, fields] of Object.entries(driftFields)) for (const field of fields) {
  await check(`actual whole-row SQL binds ${table}.${field}; modeled drift propagates and retains tenant`, async () => {
    const h = fixture({ casMutation: tables => {
      const row = tables[table][0];
      row[field] = typeof row[field] === "boolean" ? !row[field] : typeof row[field] === "number" ? row[field] + 1 : `${row[field]}-drift`;
    } });
    await runTop(h);
    assert.equal(h.modelRefusalHit, true, "modeled row drift must reach the actual SQL boundary");
    failed(h); noBusinessDeletion(h); identitiesOnce(h);
    assert.equal(h.state().cleanupSqlUncertain, true);
  });
}
for (const [name, options] of [
  ["same-parent new fact", { casMutation: tables => tables.facts.push({ ...tables.facts[0], id: uuid(990) }) }],
  ["same-count replacement fact", { casMutation: tables => { tables.facts[0] = { ...tables.facts[0], id: uuid(990) }; } }],
  ["unknown tenant account", { casMutation: tables => tables.accounts.push({ ...tables.accounts[0], id: uuid(990), code: "FOREIGN" }) }],
  ["unknown tenant transfer", { casMutation: tables => tables.transfers.push({ ...tables.transfers[0], id: uuid(990), bill_no: "FOREIGN" }) }],
  ["unknown inbound reference", { dependencyFailure: true }]
]) {
  await check(`${name} is not swallowed by parent-id or net-zero deletion`, async () => {
    const h = fixture(options); await runTop(h);
    assert.equal(h.modelRefusalHit, true); failed(h); noBusinessDeletion(h);
    assert(h.recovery.some(row => row.data.stage === "owned-restore-unknown"));
  });
}
for (const [name, options] of [
  ["role whole-row drift", { roleMutation: database => { database.roles[0].name = "foreign change"; } }],
  ["permission same-ID field drift", { roleMutation: database => { database.permissions[0].enabled = false; } }],
  ["extra permission", { roleMutation: database => { database.permissions.push({ ...database.permissions[0], id: uuid(991) }); } }],
  ["role remains referenced", { roleDependency: true }]
]) {
  await check(`${name} is refused by the actual role cleanup boundary`, async () => {
    const h = fixture(options); await runTop(h);
    assert.equal(h.modelRefusalHit, true); failed(h);
    assert.notEqual(h.state().cleanupEvidence.roleRemoved, true);
    assert(!h.events.some(event => event.name === "controller.drop"));
  });
}

for (const [name, mutate] of [
  ["six logs", rows => rows.pop()],
  ["eight logs", rows => rows.push({ ...rows[0], id: uuid(699) })],
  ["duplicate log UUID", rows => { rows[1].id = rows[0].id; }],
  ["wrong actor UUID", rows => { rows[0].operated_by = uuid(999); }],
  ["wrong actor username", rows => { rows[0].actor_username = "foreign"; }],
  ["non-USER actor", rows => { rows[0].actor_type = "SYSTEM"; }]
]) {
  await check(`actual seven-log capture rejects ${name}`, async () => {
    const h = fixture({ logBefore: mutate }); await runTop(h);
    failed(h);
    assert(h.events.some(event => event.name === "logs:before"));
    assert.notEqual(h.state().cleanupEvidence.transferOnlyOperationLogs?.exactIdsAbsent, true);
  });
}
for (const [name, options] of [
  ["same captured ID with changed attribution", { logAfter: rows => rows.push({ id: uuid(601), operated_by: uuid(999), actor_username: "foreign", actor_type: "USER" }) }],
  ["new ID with original actor UUID", { logAfter: (rows, actor) => rows.push({ id: uuid(699), operated_by: actor.userId, actor_username: "foreign", actor_type: "USER" }) }],
  ["new ID with original actor username", { logAfter: (rows, actor) => rows.push({ id: uuid(699), operated_by: uuid(999), actor_username: actor.username, actor_type: "USER" }) }],
  ["helper closed receipt with remaining logs", { retainActorLogs: true }],
  ["post-cleanup query failure", { fail: "logs:after" }]
]) {
  await check(`actual post-cleanup ID-and-actor proof rejects ${name}`, async () => {
    const h = fixture(options); await runTop(h);
    if (options.fail) assert.equal(h.injectionHit, true);
    failed(h);
    const proof = h.state().cleanupEvidence.transferOnlyOperationLogs;
    assert.equal(proof.capturedCount, 7); assert.equal(proof.exactIdsAbsent, false); assert.equal(proof.actorRowsAbsent, false);
    assert.equal(proof.removedCapturedCount, undefined, "no invented helper deletion count may be published");
  });
}
await check("before-cleanup log query failure cannot manufacture exact removal evidence", async () => {
  const h = fixture({ fail: "logs:before" }); await runTop(h);
  assert.equal(h.injectionHit, true); failed(h);
  assert.equal(h.state().cleanupEvidence.transferOnlyOperationLogs, undefined);
});
await check("interrupted business preserves the actual captured set without fabricating seven logs", async () => {
  const h = fixture({ business: async state => {
    state.database.logs.length = 2;
    state.methods.contractSeedBusiness({ complete: false });
    throw new Error("modeled business interrupted before all seven actions");
  } });
  await runTop(h); failed(h);
  const proof = h.state().cleanupEvidence.transferOnlyOperationLogs;
  assert.equal(proof.capturedCount, 2); assert.equal(proof.removedCapturedCount, 2);
  assert.equal(proof.exactIdsAbsent, true); assert.equal(proof.actorRowsAbsent, true);
});

const externalSentinel = "EXTERNAL_AUDIT_PAYLOAD_MUST_STAY_PRIVATE_7d0953";
function externalRow(index = 801) {
  const id = uuid(index), actorId = uuid(901);
  return { id, actorId, rowText: JSON.stringify({ id, operated_by: actorId, module_code: "SYSTEM",
    action_code: "LOGIN", actor_type: "USER", actor_username: "old_external_actor",
    before_state: { payload: externalSentinel, amounts: ["1", "2"] }, after_state: null }) };
}
function noExternalPayload(h) {
  const publicOutput = JSON.stringify({ result: h.result, recovery: h.recovery,
    console: h.events.filter(event => event.name.startsWith("console.")) });
  assert(!publicOutput.includes(externalSentinel), "external payload must not enter result, recovery or console");
  assert(!publicOutput.includes("old_external_actor"), "external rows must remain memory-only");
}
await check("nonzero external orphan baseline is preserved without declaring it valid or deleting it", async () => {
  const before = [externalRow()]; const h = fixture({ orphanRows: before }); await runTop(h);
  assert.equal(h.result.ok, true); identitiesOnce(h); assert.deepEqual(h.database.orphanRows, before);
  const proof = h.result.cleanup.globalActorOrphans;
  assert.equal(proof.baseline, 1); assert.equal(proof.final, 1); assert.equal(proof.originalRowsPreserved, true);
  assert.equal(proof.baselineSha256, proof.finalSha256); assert.match(proof.baselineSha256, /^[0-9a-f]{64}$/);
  assert(h.result.cleanup.transferOnlyOperationLogs.actorRowsAbsent); noExternalPayload(h);
});
await check("external envelope key order changes preserve the canonical digest and lossless row text", async () => {
  const row = externalRow(); const h = fixture({ orphanRead: read => JSON.stringify(read === 1 ? [row]
    : [{ rowText: row.rowText, actorId: row.actorId, id: row.id }]) }); await runTop(h);
  assert.equal(h.result.ok, true); const proof = h.result.cleanup.globalActorOrphans;
  assert.equal(proof.originalRowsPreserved, true); assert.equal(proof.baselineSha256, proof.finalSha256); noExternalPayload(h);
});
const externalMutations = [
  ["same count different row ID", rows => { rows[0] = externalRow(802); }],
  ["changed actor reference", rows => { rows[0].actorId = uuid(902); rows[0].rowText = rows[0].rowText.replaceAll(uuid(901), uuid(902)); }],
  ["changed arbitrary complete row column", rows => { rows[0].rowText = rows[0].rowText.replace('"SYSTEM"', '"PURCHASE"'); }],
  ["changed nested JSON content", rows => { rows[0].rowText = rows[0].rowText.replace(externalSentinel, externalSentinel + "_CHANGED"); }],
  ["changed nested array order", rows => { rows[0].rowText = rows[0].rowText.replace('["1","2"]', '["2","1"]'); }],
  ["new external orphan", rows => { rows.push(externalRow(802)); }],
  ["old orphan removed or its user reference recreated", rows => { rows.length = 0; }]
];
for (const [name, mutate] of externalMutations) await check(`external complete-row proof rejects ${name}`, async () => {
  let changed;
  const h = fixture({ orphanRows: [externalRow()], business: async state => {
    mutate(state.database.orphanRows); changed = clone(state.database.orphanRows);
  } }); await runTop(h); failed(h); identitiesOnce(h);
  const proof = h.result.cleanup.globalActorOrphans;
  assert.equal(proof.originalRowsPreserved, false); assert.notEqual(proof.baselineSha256, proof.finalSha256);
  assert(h.result.cleanup.phaseErrors.some(error => error.phase === "actor orphan verification"));
  assert.deepEqual(h.database.orphanRows, changed, "cleanup must not repair or delete external rows"); noExternalPayload(h);
});
for (const [name, original, changed] of [
  ["integer outside JS precision", "9007199254740992", "9007199254740993"],
  ["high precision decimal", "1.00000000000000001", "1.00000000000000002"]
]) await check(`lossless PG row text rejects ${name} even when JS Numbers are equal`, async () => {
  assert.equal(Number(original), Number(changed));
  const row = externalRow(); row.rowText = row.rowText.replace('"after_state":null', `"after_state":{"value":${original}}`);
  const h = fixture({ orphanRows: [row], business: async state => {
    state.database.orphanRows[0].rowText = state.database.orphanRows[0].rowText.replace(original, changed);
  } }); await runTop(h); failed(h); assert.equal(h.result.cleanup.globalActorOrphans.originalRowsPreserved, false); noExternalPayload(h);
});
const malformedOrphanResponses = [
  ["SQL error", () => { throw new Error(externalSentinel); }],
  ["invalid JSON", () => "[" + externalSentinel],
  ["null collection", () => "null"],
  ["non-array collection", () => "{}"],
  ["null row", () => "[null]"],
  ["non-object row", () => '["' + externalSentinel + '"]'],
  ["invalid ID", () => JSON.stringify([{ ...externalRow(), id: externalSentinel }])],
  ["missing actor reference", () => JSON.stringify([{ ...externalRow(), actorId: null }])],
  ["duplicate IDs", () => JSON.stringify([externalRow(), externalRow()])],
  ["wrong row order", () => JSON.stringify([externalRow(802), externalRow(801)])],
  ["missing complete row text", () => JSON.stringify([{ id: uuid(801), actorId: uuid(901) }])],
  ["empty or partial row text", () => JSON.stringify([{ ...externalRow(), rowText: "{}" }])],
  ["unexpected envelope payload", () => JSON.stringify([{ ...externalRow(), extra: externalSentinel }])]
];
for (const stage of [1, 2]) for (const [name, response] of malformedOrphanResponses) {
  await check(`external snapshot ${stage === 1 ? "initial" : "final"} read safely rejects ${name}`, async () => {
    let hit = false;
    const h = fixture({ orphanRows: [externalRow()], orphanRead: read => {
      if (read === stage) { hit = true; return response(); }
      return JSON.stringify([externalRow()]);
    } }); await runTop(h); assert(hit); failed(h); noExternalPayload(h);
    if (stage === 1) {
      assert.equal(h.actors.length, 0); assert.equal(h.requests.length, 0);
      assert(!h.events.some(event => event.name === "business:start" || event.name === "controller.construct"));
      assert(h.statements.every(sql => sql.includes("LEFT JOIN public.sys_user u ON u.id=l.operated_by")));
      assert.equal(h.result.failure, "A163 external actor-log snapshot read failed");
    } else {
      identitiesOnce(h); assert.equal(h.result.cleanup.globalActorOrphans.originalRowsPreserved, null);
      assert.equal(h.result.cleanup.globalActorOrphans.final, null);
      assert(h.result.cleanup.phaseErrors.some(error => error.phase === "actor orphan verification"
        && error.message === "A163 external actor-log snapshot read failed"));
    }
  });
}
await check("nonzero external baseline cannot hide newly orphaned own actor logs", async () => {
  const before = [externalRow()]; const h = fixture({ orphanRows: before, retainActorLogs: true }); await runTop(h); failed(h);
  assert.deepEqual(h.database.orphanRows, before); const proof = h.result.cleanup.globalActorOrphans;
  assert.equal(proof.baseline, 1); assert.equal(proof.final, 8); assert.equal(proof.originalRowsPreserved, false);
  assert.equal(h.result.cleanup.transferOnlyOperationLogs.actorRowsAbsent, false); noExternalPayload(h);
});
await check("nonzero external baseline cannot bypass the existing unknown-write boundary", async () => {
  const h = fixture({ orphanRows: [externalRow()], business: async state => {
    await state.methods.trackOperation(Promise.reject(new Error("unknown original write")), { businessWrite: true }).catch(() => {});
  } }); await runTop(h); failed(h); noBusinessDeletion(h);
  assert.equal(h.state().requestOutcomeUncertain, true); noExternalPayload(h);
});

await check("actual shared drain rejects a modeled pending lifecycle intent before ownership readback", async () => {
  const h = fixture({ lifecycleIntent: { action: "CLOSE", resolved: false } }); await runTop(h); failed(h);
  assert(!h.events.some(event => event.name === "controller.readback")); noBusinessDeletion(h);
  assert.equal(h.controller.model.facts.ownershipRecheckPassed, undefined);
  assert(h.result.cleanup.phaseErrors.some(error => error.phase === "owned actor drain and creation readback"));
});
await check("actual shared identity diagnostics use the original sanitizer and preserve FAIL without getters or raw payload", async () => {
  const sentinel = "PRIVATE_DIAGNOSTIC_PAYLOAD_805bbc"; let getterReads = 0;
  const value = { tool: "PSQL", category: "SUBPROCESS_EXIT", code: "UNKNOWN", status: 3, message: sentinel };
  Object.defineProperty(value, "stage", { get() { getterReads++; throw new Error(sentinel); } });
  const h = fixture({ identityDiagnostic: { actor: "transferOnly", rawError: sentinel, value } }); await runTop(h); failed(h);
  assert.equal(getterReads, 0); assert.equal(h.result.cleanup.identitiesClosed, false);
  assert(!h.events.some(event => event.name === "controller.drop")); identitiesOnce(h);
  const error = h.result.cleanup.phaseErrors.find(error => error.phase === "registered identity cleanup");
  assert(error && error.message.includes('"stage":"UNKNOWN"') && error.message.includes('"tool":"PSQL"')
    && error.message.includes('"status":3'), "actual pure sanitizer must produce safe structured diagnostics");
  assert(!JSON.stringify({ result: h.result, recovery: h.recovery,
    console: h.events.filter(event => event.name.startsWith("console.")) }).includes(sentinel));
});

console.log(JSON.stringify({ ok: true, contract: "A210-R8 actual-source cleanup with A220-R16 external baseline protection", count: cases.length, cases,
  sourceDigests: { "scripts/a163-cash-transfer-regression.mjs": sha256(source),
    "scripts/helpers/regression-owned-account-set-fixture.mjs": sha256(ownedSource) },
  actualFunctions: names, actualSharedFunctions: [...sharedFunctions, "sanitizeOwnedCleanupDiagnostic"],
  modes: models.map(h => ({ case: h.caseName, injectedAt: h.options.fail ?? null, injectionHit: h.injectionHit,
    modeledCasRefusalHit: Boolean(h.modelRefusalHit), actualResultOk: h.result?.ok ?? null,
    businessStarted: h.events.some(event => event.name === "business:start"),
    actors: h.actors.map(actor => ({ key: actor.key, cleanupCalls: actor.cleanupCalls })),
    ownedRestoreAccepted: h.events.some(event => event.name === "sql:owned-restored"),
    modeledAccountRemoved: h.events.some(event => event.name === "controller.drop"),
    maximumConcurrentLogouts: h.maximumLogouts, recoveryStages: h.recovery.map(item => item.data.stage) })),
  limits }, null, 2));
