import assert from "node:assert/strict";
import childProcess from "node:child_process";
import { randomUUID } from "node:crypto";
import { syncBuiltinESMExports } from "node:module";
import path from "node:path";
import test from "node:test";
import { A208_SQL_BATCH_MAX_BYTES, assertA208FixtureRequest, batchA208SqlStatements, buildA208Oracle, materializeA208Facts, parseA208NumberingRegistry, planA208Facts, prepareA208Fixture } from "../helpers/a208-current-fixture.mjs";

const rootDir = path.resolve(import.meta.dirname, "../..");
const identity = { gitHead: "1".repeat(40), sourceSha256: "2".repeat(64), sourceFileCount: 1, backendFingerprint: "3".repeat(64), runnerSha256: "4".repeat(64) };
const runId = "a208-contract-fixture-0001";

function fakeMaterializedPlan(phase = "formal") {
  const plan = planA208Facts({ runId, phase, date: "2026-10-03" });
  for (const scope of Object.values(plan.scopes)) {
    scope.warehouse.id = randomUUID();
    scope.workshop.id = randomUUID();
    scope.finishedProduct.id = randomUUID();
    for (const item of scope.parties) {
      for (const entity of [item.customer, item.supplier, item.product]) entity.id = randomUUID();
      item.product.unit = `A208${plan.tag.slice(0, 6)}`;
      item.documents = Object.fromEntries(["CNY", "USD"].map(currency => {
        const label = `${item.product.code}-${currency}`;
        return [currency, {
          order: randomUUID(), orderLine: randomUUID(), orderNo: `${label}-SO`,
          out: randomUUID(), outLine: randomUUID(), outNo: `${label}-OUT`,
          receivable: randomUUID(), receivableNo: `${label}-AR`,
          payable: randomUUID(), payableNo: `${label}-AP`,
          purchase: randomUUID(), purchaseLine: randomUUID(), purchaseNo: `${label}-IN`, outTxn: randomUUID()
        }];
      }));
    }
  }
  return plan;
}

function mockIo(t, options = {}) {
  const state = { identity: options.existing ? { oid: "991", name: "preexisting", owner: "jdy", comment: null } : null, identityReads: 0, commands: [], statements: [], transactionCalls: 0, committedTransactions: [], keys: [], connections: 0, sessions: 0, sessionTablePresent: true, authenticated: true, requests: [], masterRows: [], drops: 0, scrapStatus: "DRAFT", unit: null, failRedisDelete: false };
  t.mock.method(childProcess, "execFileSync", (command, args) => {
    assert.equal(command, "docker", "only the mock Docker transport can be called");
    state.commands.push(args);
    const tool = args[2];
    if (tool === "createdb") {
      assert.equal(state.identity, null);
      state.identity = { oid: "208001", name: args.at(-1), owner: "jdy", comment: null };
      return "";
    }
    if (tool === "dropdb") {
      assert.equal(args.at(-1), state.identity.name);
      if (options.failDrop) throw new Error("mock database deletion failed");
      state.identity = null;
      state.drops++;
      return "";
    }
    if (tool === "redis-cli") {
      if (args.includes("--scan")) return state.keys.join("\n");
      assert(args.includes("DEL"));
      if (state.failRedisDelete) throw new Error("mock Redis deletion failed");
      state.keys = state.keys.filter(key => key !== args.at(-1));
      return "1";
    }
    assert.equal(tool, "psql");
    const statement = args.at(-1);
    state.statements.push(statement);
    assert(Buffer.byteLength(statement, "utf8") <= A208_SQL_BATCH_MAX_BYTES, "all actual psql arguments must stay within the fixed byte budget");
    if (statement.includes("row_to_json(d)")) {
      state.identityReads++;
      if (options.failIdentityCapture && state.identityReads === 2) throw new Error("mock identity capture failed");
      return state.identity ? JSON.stringify(state.identity) : "";
    }
    if (statement.startsWith("COMMENT ON DATABASE")) {
      if (options.failComment === "before") throw new Error("mock comment failed before write");
      state.identity.comment = statement.match(/ IS '([^']+)'$/)[1];
      if (options.failComment === "replacement") state.identity.oid = "999999";
      if (options.failComment) throw new Error("mock comment failed after write");
      return "";
    }
    if (statement.includes("FROM pg_stat_activity")) return String(state.connections);
    if (statement.startsWith("SELECT to_regclass")) return state.sessionTablePresent ? "t" : "f";
    if (statement.includes("active_session_token IS NOT NULL")) return String(state.sessions);
    if (statement.startsWith("SELECT count(*)") && statement.includes(".inv_stock_txn")) return "0";
    if (statement.includes("row_to_json(a)")) return JSON.stringify({ id: "00000000-0000-0000-0000-000000000001", code: "BLD-TEST", schema: "public", database: state.identity.name });
    assert(statement.startsWith("BEGIN;"), `unmocked SQL operation: ${statement.slice(0, 35)}`);
    state.transactionCalls++;
    if (state.transactionCalls === options.failTransactionAt) throw Object.assign(new Error("mock SQL transport failure: SECRET_SQL_INPUT"), {
      code: options.failureCode,
      status: options.failureStatus,
      stderr: Buffer.from(options.failureStderr ?? "SECRET_STDERR")
    });
    state.committedTransactions.push(statement);
    return "";
  });
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  t.mock.method(globalThis, "fetch", async (url, options = {}) => {
    state.requests.push({ url, method: options.method ?? "GET" });
    const pathname = new URL(url).pathname;
    const input = options.body ? JSON.parse(options.body) : null;
    let body;
    if (pathname === "/api/system/health" && state.failHealth) throw new Error("mock original seed failure");
    if (pathname === "/api/system/logout" && state.failLogout) throw new Error("mock bootstrap logout failure");
    if (pathname === "/api/system/health") body = { status: "UP", testInventoryAdjustmentApi: false, devBuildFingerprint: identity.backendFingerprint };
    else if (pathname === "/api/system/session") body = state.authenticated ? { authenticated: true, user: { username: "admin" }, tenant: { code: "BLD-TEST", schemaName: "public", databaseName: state.identity.name } } : { authenticated: false };
    else if (pathname === "/api/system/logout") { state.authenticated = false; body = { ok: true }; }
    else if (pathname === "/api/system/account-sets") body = { accountSet: { id: randomUUID(), code: input.code, schemaName: input.schemaName, databaseName: state.identity.name } };
    else if (pathname === "/api/system/account-sets/current" || pathname === "/api/system/account-sets/current/initialize") body = { ok: true };
    else if (pathname.startsWith("/api/master-data/")) {
      body = pathname.endsWith("/audit") ? { ok: true } : { id: randomUUID(), code: input.code, name: input.name };
      if (!pathname.endsWith("/audit")) state.masterRows.push({ ...input, id: body.id });
      if (pathname === "/api/master-data/unit") state.unit = input.code;
    } else if (pathname === "/api/system/roles") body = { roles: [{ id: randomUUID(), code: "ADMIN", permissionCodes: ["master.data.manage"] }, { id: randomUUID(), code: input.code, permissionCodes: [] }] };
    else if (pathname === "/api/production/material-scraps/draft") { state.scrapStatus = "DRAFT"; body = { id: randomUUID(), billNo: "CLBF000001", status: "DRAFT" }; }
    else if (/^\/api\/production\/material-scraps\/CLBF000001\/(audit|reverse)$/.test(pathname)) { state.scrapStatus = pathname.endsWith("/audit") ? "AUDITED" : "DRAFT"; body = { status: state.scrapStatus }; }
    else if (pathname === "/api/reports/material-scrap-summary") body = state.scrapStatus === "AUDITED" ? { total: 21, rows: Array.from({ length: 20 }, () => ({})), totals: [{ unit: state.unit, scrapQty: "21.0000" }] } : { total: 0, rows: [], totals: [] };
    else throw new Error(`unexpected mocked API path ${pathname}`);
    return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
  });
  return state;
}

test("input oracle has 21 independent groups for each report/currency/scope and exact decimal totals", () => {
  const plan = fakeMaterializedPlan();
  const oracle = buildA208Oracle(plan);
  for (const scope of ["public", "tenant"]) {
    assert.equal(Object.keys(oracle[scope]).length, 7);
    for (const report of Object.values(oracle[scope])) for (const currency of ["CNY", "USD"]) {
      assert.equal(report[currency].total, 21);
      assert.equal(report[currency].rows.length, 21);
      assert(report[currency].rows.every(row => row.currency === currency));
      assert(report[currency].csvColumns.every(({ key, title }) => key && title && Object.hasOwn(report[currency].rows[0], key)));
    }
  }
  assert.deepEqual(oracle.public["sales-detail"].CNY.totals, [{ currency: "CNY", amount: "2331.00", taxAmount: "303.03", priceTaxTotal: "2634.03" }]);
  assert.equal(oracle.tenant["sales-detail"].CNY.totals[0].amount, "14931.00");
  assert.equal(oracle.public["payable-summary"].USD.totals[0].closingBalance, "7161.00");
  assert.deepEqual(oracle.public["sales-order-tracking"].CNY.totals, []);
  assert.notDeepEqual(oracle.public["sales-detail"].CNY.rows, oracle.tenant["sales-detail"].CNY.rows);
});

test("fault and formal input namespaces differ; invalid input and registry drift fail closed", () => {
  assert.notEqual(planA208Facts({ runId, phase: "fault" }).prefix, planA208Facts({ runId, phase: "formal" }).prefix);
  assert.throws(() => planA208Facts({ runId: "../unsafe", phase: "formal" }));
  assert.throws(() => planA208Facts({ runId, phase: "replay" }));
  const registry = 'RULE_REGISTRY = List.of(\n new NumberingRule("salesOrder", "XSDD", "sales_order", "销售订单")\n    );';
  assert.deepEqual(parseA208NumberingRegistry(registry), [{ documentType: "salesOrder", prefix: "XSDD", table: "sales_order", label: "销售订单" }]);
  assert.throws(() => parseA208NumberingRegistry(registry.replace('"XSDD"', "computedPrefix")));
});

test("materialized report facts preserve exact source references and inventory double entries", () => {
  const plan = fakeMaterializedPlan();
  const account = { id: randomUUID(), schema: "public", inventoryScopeId: randomUUID() };
  const result = materializeA208Facts(plan, "public", account);
  assert.equal(result.targets.inventory.rows.length, 42);
  assert.equal(result.targets.inventory.totals.length, 21);
  assert.equal(result.targets.scrap.rows.length, 21);
  assert(result.targets.inventory.rows.every(row => row.sourceTarget === "salesOut" && row.traceQuality === "EXACT"));
  const statements = result.statements.join("\n");
  assert.equal(result.statements.filter(sql => sql.includes('."inv_stock_balance"')).length, 21);
  assert.equal(result.statements.filter(sql => sql.includes('."inv_stock_txn"')).length, 126);
  assert.equal(result.statements.filter(sql => sql.includes('."production_material_scrap_line"')).length, 0);
  assert.equal(result.scrapDraft.lines.length, 21);
  assert(result.statements.find(sql => sql.includes('."prod_bom"')).includes(plan.scopes.public.finishedProduct.id));
  assert(result.statements.find(sql => sql.includes('."production_task"')).includes(plan.scopes.public.finishedProduct.id));
  assert(result.statements.filter(sql => sql.includes('."prod_bom_line"')).every(sql => !sql.includes(plan.scopes.public.finishedProduct.id)));
  assert(!statements.includes("jdy_erp"));
  assert(!statements.includes("ON CONFLICT"));
  plan.scopes.public.finishedProduct.id = plan.scopes.public.parties[0].product.id;
  assert.throws(() => materializeA208Facts(plan, "public", account), /finished product must differ/);
});

test("real-length report SQL exceeds the container single-argument limit but batches preserve ordered complete statements below 24 KiB", () => {
  const plan = fakeMaterializedPlan();
  for (const scope of ["public", "tenant"]) {
    const account = { id: randomUUID(), schema: scope === "public" ? "public" : "tenant_a208_0123456789ab", inventoryScopeId: randomUUID() };
    const { statements } = materializeA208Facts(plan, scope, account);
    const original = `BEGIN;\n${statements.join("\n")}\nCOMMIT;`;
    assert.equal(statements.length, 549);
    assert(Buffer.byteLength(original, "utf8") > 32 * 4096, "original one-argument SQL exceeds Linux MAX_ARG_STRLEN at the confirmed 4096-byte container page size");
    const batches = batchA208SqlStatements(statements);
    assert(batches.length > 1);
    for (const batch of batches) {
      assert(batch.startsWith("BEGIN;\n") && batch.endsWith("\nCOMMIT;"));
      assert(Buffer.byteLength(batch, "utf8") <= A208_SQL_BATCH_MAX_BYTES);
      assert(Buffer.byteLength(Buffer.from(batch).toString("base64")) <= 32 * 1024, "even hypothetical base64 wrapping retains generous argv headroom");
    }
    assert.equal(batches.map(batch => batch.slice("BEGIN;\n".length, -"\nCOMMIT;".length)).join("\n"), statements.join("\n"), "no statement or order may be changed across transaction boundaries");
  }
});

test("SQL batching counts UTF8 bytes including wrappers and rejects a single oversized statement before producing batches", () => {
  const statements = ["SELECT '材料';", "SELECT '🧾';", "SELECT 'ASCII';"];
  const exactLimit = Math.max(...statements.map(statement => Buffer.byteLength(`BEGIN;\n${statement}\nCOMMIT;`, "utf8")));
  const batches = batchA208SqlStatements(statements, exactLimit);
  assert.equal(batches.length, 3);
  assert.deepEqual(batches, statements.map(statement => `BEGIN;\n${statement}\nCOMMIT;`));
  assert(batches.every(batch => Buffer.byteLength(batch, "utf8") <= exactLimit));
  assert.throws(() => batchA208SqlStatements(["SELECT 1;", `SELECT '${"材".repeat(A208_SQL_BATCH_MAX_BYTES)}';`]), /statement exceeds batch limit/);
  assert.throws(() => batchA208SqlStatements(["SELECT 1"]), /complete statements/);
  assert.throws(() => batchA208SqlStatements(["SELECT 1;"], A208_SQL_BATCH_MAX_BYTES + 1), /fixed boundary/);
  assert.deepEqual(batchA208SqlStatements([]), []);
});

test("partial seed batch failure preserves only safe process metadata and still cleans the whole owned database", async t => {
  for (const options of [
    { failureCode: "E2BIG", failureStatus: null, argvLimitHit: true },
    { failureCode: null, failureStatus: 126, failureStderr: "exec /usr/bin/sh: argument list too long SECRET_STDERR", argvLimitHit: true },
    { failureCode: "unsafe SECRET_CODE", failureStatus: 1, argvLimitHit: false }
  ]) await t.test(`code=${options.failureCode} status=${options.failureStatus}`, async child => {
    const state = mockIo(child, { ...options, failTransactionAt: 3 });
    const resource = await prepareA208Fixture({ rootDir, runId, phase: "fault", sourceIdentity: identity });
    await assert.rejects(resource.seed({ baseUrl: "http://127.0.0.1:32199", adminCookie: "JSESSIONID=mock-fixture-cookie" }), error => {
      const metadata = error.a208PostgresFailure;
      assert.deepEqual(Object.keys(metadata), ["code", "status", "sqlBytes", "argvLimitHit"]);
      assert.equal(metadata.code, options.failureCode === "E2BIG" ? "E2BIG" : null);
      assert.equal(metadata.status, options.failureStatus);
      assert.equal(metadata.argvLimitHit, options.argvLimitHit);
      const failedSql = state.statements.filter(statement => statement.startsWith("BEGIN;"))[2];
      assert.equal(metadata.sqlBytes, Buffer.byteLength(failedSql, "utf8"));
      assert(metadata.sqlBytes <= A208_SQL_BATCH_MAX_BYTES);
      assert(!error.message.includes("SECRET") && !JSON.stringify(error).includes("SECRET"));
      assert(!error.message.includes("INSERT INTO") && !error.message.includes("mock-fixture-cookie"));
      return true;
    });
    assert.equal(state.transactionCalls, 3, "stop immediately instead of executing later fixture batches");
    assert.equal(state.committedTransactions.length, 2, "earlier transactions were committed before the injected failure");
    assert(state.committedTransactions[1].includes('."prod_bom"'));
    assert.equal(state.authenticated, false);
    assert(!state.requests.some(request => request.url.endsWith("/api/production/material-scraps/draft")));
    state.keys = [`${resource.ownership.redisPrefix}session:owned-key`];
    const cleanup = await resource.cleanup({ backendStopped: true });
    assert.equal(cleanup.residue, 0);
    assert.equal(state.drops, 1);
    assert.equal(state.identity, null);
    assert.deepEqual(state.keys, []);
  });
});

test("mock complete seed binds its new database, closes bootstrap, exposes only sanitized evidence and cleans owned resources", async t => {
  const state = mockIo(t);
  const resource = await prepareA208Fixture({ rootDir, runId, phase: "formal", sourceIdentity: identity });
  assert.match(resource.database, /^jdy_a208_fresh_[a-f0-9]{12}$/);
  assert.equal(resource.backendEnv.JDY_TEST_INVENTORY_ADJUSTMENT_API_ENABLED, "false");
  const fixture = await resource.seed({ baseUrl: "http://127.0.0.1:32199", adminCookie: "JSESSIONID=mock-fixture-cookie" });
  assert.equal(state.authenticated, false);
  for (const scope of Object.values(fixture.inputFacts.scopes)) {
    assert(state.masterRows.some(row => row.id === scope.finishedProduct.id && row.code === scope.finishedProduct.code));
    assert(state.requests.some(request => request.method === "POST" && request.url.endsWith(`/api/master-data/product/${scope.finishedProduct.code}/audit`)));
    assert(scope.parties.every(item => item.product.id !== scope.finishedProduct.id));
  }
  assert.equal(fixture.oracle.public["sales-summary"].CNY.total, 21);
  assert.notEqual(fixture.accounts.tenant.inventoryScopeId, fixture.accounts.tenant.id);
  assert.notEqual(fixture.accounts.tenant.numberingScopeId, fixture.accounts.tenant.inventoryScopeId);
  assert.equal(fixture.targets.numbering.expectedRules.length, new Set(fixture.targets.numbering.expectedRules.map(rule => rule.documentType)).size);
  assert.equal(fixture.targets.numbering.mutation.before.lastNumber, fixture.targets.numbering.mutation.after.lastNumber);
  assert.deepEqual([fixture.targets.scrap.lifecycle.draftRows, fixture.targets.scrap.lifecycle.auditedRows, fixture.targets.scrap.lifecycle.reversedRows, fixture.targets.scrap.lifecycle.reauditedRows], [0, 21, 0, 21]);
  assert(state.requests.every(request => request.url.startsWith("http://127.0.0.1:32199/api/")));
  assert(state.requests.every(request => !request.url.includes("inventory/adjust")));
  for (const credential of Object.values(fixture.credentials)) assert(!JSON.stringify(fixture.evidence).includes(credential.password));
  assert(!JSON.stringify(resource.evidence()).includes("mock-fixture-cookie"));
  await assert.rejects(resource.seed({ baseUrl: "http://127.0.0.1:32199", adminCookie: "JSESSIONID=another" }), /single-use/);
  assert(state.commands.filter(args => args[2] === "psql").every(args => args[args.indexOf("-d") + 1] !== "jdy_erp"));
  state.keys = [`${resource.ownership.redisPrefix}session:owned-key`];
  const cleanup = await resource.cleanup({ backendStopped: true });
  assert.equal(cleanup.residue, 0);
  assert.equal(cleanup.ok, true);
  assert.equal(cleanup.explicitSessionClosureVerified, true);
  assert.equal(state.drops, 1);
  assert.equal(state.identity, null);
  assert.deepEqual(state.keys, []);
  assert.equal((await resource.cleanup({ backendStopped: true })).residue, 0);
  assert.equal(state.drops, 1);
});

test("cleanup rejects identity replacement and live processes before any resource deletion", async t => {
  const state = mockIo(t);
  const resource = await prepareA208Fixture({ rootDir, runId, phase: "fault", sourceIdentity: identity });
  await assert.rejects(resource.cleanup({ backendStopped: false }), /process termination/);
  const original = { ...state.identity };
  state.identity = { ...state.identity, oid: "999999" };
  await assert.rejects(resource.cleanup({ backendStopped: true }), /identity drift/);
  state.identity = original;
  state.connections = 1;
  await assert.rejects(resource.cleanup({ backendStopped: true }), /holds database connections/);
  state.connections = 0;
  assert.equal(state.drops, 0);
  await resource.cleanup({ backendStopped: true });
  assert.equal(state.drops, 1);
});

test("unclosed sessions fail acceptance while owned database and Redis are still released", async t => {
  const state = mockIo(t);
  const resource = await prepareA208Fixture({ rootDir, runId, phase: "fault", sourceIdentity: identity });
  state.sessions = 2;
  state.keys = [`${resource.ownership.redisPrefix}session:owned-key`];
  let failure;
  await assert.rejects(resource.cleanup({ backendStopped: true }), error => {
    failure = error;
    assert.match(error.message, /sessions were not explicitly closed/);
    const evidence = error.a208FixtureEvidence;
    assert.equal(evidence.stage, "cleanup");
    assert.equal(evidence.cleanup.sessionsBeforeCleanup, 2);
    assert.equal(evidence.cleanup.explicitSessionClosureVerified, false);
    assert.equal(evidence.cleanup.ok, false);
    assert.equal(evidence.cleanup.residue, 0);
    assert.equal(evidence.cleanup.sessions, 0);
    return true;
  });
  assert.equal(state.drops, 1);
  assert.equal(state.identity, null);
  assert.deepEqual(state.keys, []);
  assert.equal(resource.evidence().closed, true);
  await assert.rejects(resource.cleanup({ backendStopped: true }), error => error === failure);
  assert.equal(state.drops, 1, "a second call must not repeat deletion or convert failed logout to success");
});

test("backend migration failure before session tables exist still permits owned resource cleanup", async t => {
  const state = mockIo(t);
  const resource = await prepareA208Fixture({ rootDir, runId, phase: "fault", sourceIdentity: identity });
  state.sessionTablePresent = false;
  const cleanup = await resource.cleanup({ backendStopped: true });
  assert.equal(cleanup.residue, 0);
  assert.equal(cleanup.sessionsBeforeCleanup, 0);
  assert.equal(cleanup.explicitSessionClosureVerified, true);
  assert.equal(state.drops, 1);
  assert(!state.statements.some(statement => statement.includes("active_session_token IS NOT NULL")));
});

test("a foreign Redis scan entry is never deleted and cannot prevent owned database release", async t => {
  const state = mockIo(t);
  const resource = await prepareA208Fixture({ rootDir, runId, phase: "fault", sourceIdentity: identity });
  state.keys = ["foreign-session"];
  await assert.rejects(resource.cleanup({ backendStopped: true }), error => {
    assert(error.a208FixtureEvidence.failures.some(failure => /escaped exact/.test(failure.message)));
    assert.equal(error.a208FixtureEvidence.cleanup.database, 0);
    assert.equal(error.a208FixtureEvidence.cleanup.redis, null);
    assert.equal(error.a208FixtureEvidence.cleanup.residue, null);
    return true;
  });
  assert.equal(state.drops, 1);
  assert.deepEqual(state.keys, ["foreign-session"]);
  assert(!state.commands.some(args => args[2] === "redis-cli" && args.includes("DEL")));
});

test("Redis deletion errors preserve their residue and do not prevent database release", async t => {
  const state = mockIo(t);
  const resource = await prepareA208Fixture({ rootDir, runId, phase: "fault", sourceIdentity: identity });
  state.keys = [`${resource.ownership.redisPrefix}session:owned-key`];
  state.failRedisDelete = true;
  await assert.rejects(resource.cleanup({ backendStopped: true }), error => {
    assert.equal(error.a208FixtureEvidence.cleanup.database, 0);
    assert.equal(error.a208FixtureEvidence.cleanup.redis, 1);
    assert.equal(error.a208FixtureEvidence.cleanup.residue, 1);
    assert(error.a208FixtureEvidence.failures.some(failure => /Redis operation failed/.test(failure.message)));
    return true;
  });
  assert.equal(state.drops, 1);
});

test("creation failures after captured identity clean up both pre-write and committed ownership markers", async t => {
  for (const failComment of ["before", "after"]) await t.test(failComment, async child => {
    const state = mockIo(child, { failComment });
    await assert.rejects(prepareA208Fixture({ rootDir, runId, phase: "fault", sourceIdentity: identity }), error => {
      const evidence = error.a208FixtureEvidence;
      assert.equal(evidence.stage, "prepare");
      assert.equal(evidence.databaseOid, "208001");
      assert.equal(evidence.cleanup.ownershipProven, true);
      assert.equal(evidence.cleanup.databaseDeletionAttempted, true);
      assert.equal(evidence.cleanup.residue, 0);
      assert.match(evidence.failures[0].message, /owned database operation failed/);
      return true;
    });
    assert.equal(state.drops, 1);
    assert.equal(state.identity, null);
  });
});

test("creation recovery does not adopt a later identity or delete an OID replacement", async t => {
  for (const options of [{ failIdentityCapture: true }, { failComment: "replacement" }]) await t.test(JSON.stringify(options), async child => {
    const state = mockIo(child, options);
    await assert.rejects(prepareA208Fixture({ rootDir, runId, phase: "fault", sourceIdentity: identity }), error => {
      const evidence = error.a208FixtureEvidence;
      assert.equal(evidence.cleanup.ownershipProven, false);
      assert.equal(evidence.cleanup.databaseDeletionAttempted, false);
      assert.equal(evidence.cleanup.database, 1);
      assert.equal(evidence.cleanup.residue, 1);
      assert.equal(evidence.cleanup.observedDatabaseIdentity.oid, state.identity.oid);
      assert(evidence.failures.some(failure => /without deletion authority|identity drift/.test(failure.message)));
      return true;
    });
    assert.equal(state.drops, 0);
    assert(state.identity);
  });
});

test("creation rollback preserves original failure and database deletion failure together", async t => {
  const state = mockIo(t, { failComment: "after", failDrop: true });
  await assert.rejects(prepareA208Fixture({ rootDir, runId, phase: "fault", sourceIdentity: identity }), error => {
    assert(error instanceof AggregateError);
    assert.equal(error.errors.length, 3);
    assert.match(error.errors[0].message, /owned database operation failed/);
    assert.match(error.errors[1].message, /owned database deletion failed/);
    assert.match(error.errors[2].message, /rollback left the owned database/);
    assert.equal(error.a208FixtureEvidence.cleanup.database, 1);
    assert.equal(error.a208FixtureEvidence.cleanup.residue, 1);
    return true;
  });
  assert.equal(state.drops, 0);
});

test("seed and bootstrap logout failures are both preserved before fallback resource cleanup", async t => {
  const state = mockIo(t);
  const resource = await prepareA208Fixture({ rootDir, runId, phase: "fault", sourceIdentity: identity });
  state.failHealth = true;
  state.failLogout = true;
  state.sessions = 1;
  await assert.rejects(resource.seed({ baseUrl: "http://127.0.0.1:32199", adminCookie: "JSESSIONID=mock-fixture-cookie" }), error => {
    assert(error instanceof AggregateError);
    assert.deepEqual(error.errors.map(item => item.message), ["mock original seed failure", "mock bootstrap logout failure"]);
    assert.equal(error.a208FixtureEvidence.stage, "seed");
    assert.equal(error.a208FixtureEvidence.bootstrapLogoutVerified, false);
    assert(!JSON.stringify(error.a208FixtureEvidence).includes("mock-fixture-cookie"));
    return true;
  });
  await assert.rejects(resource.cleanup({ backendStopped: true }), error => error.a208FixtureEvidence.cleanup.residue === 0);
  assert.equal(state.drops, 1);
});

test("seed refuses main origins and a second seed; an existing database is never adopted", async t => {
  const state = mockIo(t);
  const resource = await prepareA208Fixture({ rootDir, runId, phase: "formal", sourceIdentity: identity });
  await assert.rejects(resource.seed({ baseUrl: "http://127.0.0.1:8080", adminCookie: "JSESSIONID=x" }), /isolated loopback/);
  assert.equal(state.requests.length, 0);
  await resource.cleanup({ backendStopped: true });
  state.identity = { oid: "old", name: "existing", owner: "jdy", comment: null };
  const priorCreates = state.commands.filter(args => args[2] === "createdb").length;
  await assert.rejects(prepareA208Fixture({ rootDir, runId, phase: "fault", sourceIdentity: identity }), /already exists/);
  assert.equal(state.commands.filter(args => args[2] === "createdb").length, priorCreates);
});

test("private fixture transport rejects login, arbitrary API writes and non-canonical paths", () => {
  for (const [route, method] of [["/api/system/login", "POST"], ["/api/inventory/adjust", "POST"], ["/api/system/roles", "PUT"], ["/api/../api/system/logout", "POST"], ["/api/master-data/product/../../system/login", "POST"], ["/api/master-data/product?redirect=/api/system/login", "POST"], ["//elsewhere/api/system/logout", "POST"], ["/api/production/material-scraps/draft", "DELETE"]]) assert.throws(() => assertA208FixtureRequest(route, method));
  for (const route of ["/api/system/account-sets", "/api/system/account-sets/current", "/api/system/account-sets/current/initialize", "/api/system/roles", "/api/system/logout", "/api/master-data/product", "/api/master-data/product/A208-P/audit", "/api/production/material-scraps/draft", "/api/production/material-scraps/CLBF000001/audit", "/api/production/material-scraps/CLBF000001/reverse"]) assert.doesNotThrow(() => assertA208FixtureRequest(route, "POST"));
});
