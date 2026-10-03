#!/usr/bin/env node

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { runInNewContext } from "node:vm";

// Offline contract: execute functions extracted from the actual A136 source.
// The VM receives no real process, network, filesystem-write or database APIs.
const root = path.resolve(import.meta.dirname, "..");
const filename = "a136-operation-log-actor-regression.mjs";
const source = await readFile(path.join(root, "scripts", filename), "utf8");
const cases = [];

function extractFunction(name) {
  // Module-level function closing braces are deliberately at column zero.
  // Fail on a missing/ambiguous function; never fall back to a test reimplementation.
  const matches = [...source.matchAll(new RegExp(`^(?:async )?function ${name}\\([^\\n]*\\) \\{[\\s\\S]*?^\\}$`, "gm"))];
  assert.equal(matches.length, 1, `${filename}: expected one actual ${name} function`);
  return matches[0][0];
}

function extractFunctions(names) {
  return names.map(extractFunction).join("\n\n");
}

function extractObjectDeclaration(name) {
  const matches = [...source.matchAll(new RegExp(`^const ${name} = \\{[\\s\\S]*?^\\};$`, "gm"))];
  assert.equal(matches.length, 1, `${filename}: expected one actual ${name} object`);
  return matches[0][0];
}

function extractArrayDeclaration(name) {
  const matches = [...source.matchAll(new RegExp(`^const ${name} = \\[\\n[\\s\\S]*?^\\];$`, "gm"))];
  assert.equal(matches.length, 1, `${filename}: expected one actual ${name} array`);
  return matches[0][0];
}

function plain(value) {
  return JSON.parse(JSON.stringify(value));
}

function record(group, scenario) {
  cases.push({ group, scenario, ok: true });
}

const historicalContract = runInNewContext(`${extractObjectDeclaration("frozenLegacyBaseline")}\nfrozenLegacyBaseline;`, {}, { filename, timeout: 1000 });
assert.deepEqual(plain(historicalContract), {
  generatedAt: "2026-07-12T23:35:41Z",
  public: {
    total: 130109,
    operatedByNull: 54203,
    operatedByNonNull: 75906,
    beforeStateNull: 130109,
    afterStateNull: 130109,
    accountSetBlank: 114031,
    idSha256: "13f8beeb22e50f4540c542b3a811fb87d5acd1978001ff68f55a43ac779e47c2"
  }
}, "the historical cutoff, six counts and ID digest must remain frozen");
record("historical-boundary", "original cutoff/counts/digest preserved");

let nextFixtureId = 1;
const fixtureContext = {
  path, createHash, token: "012345abcdef", batch: "mock-batch", fixtureKey: "A136_MOCK",
  startedAt: null, rootDir: "/mock", baselinePath: "/mock/legacy-baseline.json",
  database: "jdy_a136_mig_012345abcdef", tenantId: "13600000-0000-4000-8000-000000009999",
  tenantSchema: "tenant_a136_012345abcdef", redisNamespace: "jdy:a136:migration:012345abcdef",
  passwordResetRedisPrefix: "jdy:a136:{migration-012345abcdef}:password-reset",
  randomUUID: () => `13600000-0000-4000-8000-${String(nextFixtureId++).padStart(12, "0")}`
};
const declared = runInNewContext(`
  ${extractFunction("sha256")}
  ${extractObjectDeclaration("frozenLegacyBaseline")}
  ${extractObjectDeclaration("legacyFixture")}
  ${extractObjectDeclaration("baseline")}
  ${extractObjectDeclaration("result")}
  ({ legacyFixture, baseline, result });
`, fixtureContext, { filename, timeout: 1000 });
assert.equal(declared.result.historicalContract.status, "not_replayed");
assert.match(declared.result.historicalContract.reason, /not replayed/i);
assert.deepEqual(plain(declared.result.historicalContract.frozenBaseline), plain(historicalContract));
assert.equal(declared.legacyFixture.publicIds.length, 1005);
assert.equal(declared.legacyFixture.tenantIds.length, 6);
const declaredIds = [declared.legacyFixture.userId, ...declared.legacyFixture.publicIds, ...declared.legacyFixture.tenantIds];
assert.equal(new Set(declaredIds).size, declaredIds.length, "all predeclared fixture UUIDs must be distinct");
assert.equal(declared.baseline.public.total, declared.legacyFixture.publicIds.length);
assert.equal(declared.baseline.public.accountSetBlank, declared.legacyFixture.publicIds.length);
assert(declared.baseline.public.accountSetBlank > 1000, "historical blank-account fixture must cross the real page boundary");
assert.equal(declared.baseline.generatedAt, declared.legacyFixture.cutoff);
assert.notEqual(declared.baseline.public.idSha256, historicalContract.public.idSha256);
assert.equal(declared.baseline.public.idSha256, createHash("sha256").update([...declared.legacyFixture.publicIds].sort().join("\n")).digest("hex"));
assert.deepEqual(plain(declared.result.fixtureManifest), plain(declared.legacyFixture));
record("historical-boundary", "separate run-owned UUIDs, digest, two-page fixture and not_replayed evidence");

// Independent frozen oracle read from the pre-V98 Java provisioner, not from
// the replacement helper: 49d6e109^:backend/src/main/java/com/jdy/erp/system/tenant/TenantSchemaProvisioner.java.
const historicalTenantTables = `
document_number_sequence doc_edit_lock sys_list_filter_preset sys_operation_log
sys_outbox_event sys_notification_outbox sys_print_template md_product md_customer md_supplier
md_warehouse md_product_category md_unit md_product_partner_code md_production_department
inv_stock_balance inv_stock_txn inv_stock_opening inv_safety_stock_setting
other_stock_in other_stock_in_line other_stock_out other_stock_out_line
stock_count stock_count_line stock_count_gain stock_count_gain_line stock_count_loss stock_count_loss_line
stock_transfer stock_transfer_line sales_quote sales_quote_line sales_order sales_order_line
delivery_notice delivery_notice_line sales_out sales_out_line
purchase_requisition purchase_requisition_line purchase_order purchase_order_line purchase_in purchase_in_line
purchase_return purchase_return_line prod_bom prod_bom_line production_plan production_task
production_task_material_snapshot production_material_issue production_material_issue_line
production_completion production_completion_line outsourcing_work_order outsourcing_work_order_line
outsourcing_work_order_component outsourcing_material_issue outsourcing_material_issue_line
outsourcing_receipt outsourcing_receipt_line outsourcing_return outsourcing_return_line
outsourcing_scrap outsourcing_scrap_line outsourcing_surface_process ar_receivable ar_receipt ap_payable ap_payment
`.trim().split(/\s+/);
const provisionContext = { ...fixtureContext, assert };
const provision = runInNewContext(`
  ${extractArrayDeclaration("v96TenantTables")}
  ${extractFunctions(["sqlLiteral", "quoteIdentifier", "legacyTenantProvisionSql"])}
  ({ tables: v96TenantTables, sql: legacyTenantProvisionSql() });
`, provisionContext, { filename, timeout: 1000 });
assert.equal(historicalTenantTables.length, 72);
assert.deepEqual(plain(provision.tables), historicalTenantTables);
const createdTables = [...provision.sql.matchAll(/CREATE TABLE "([^"]+)"\."([^"]+)" \(LIKE public\."([^"]+)" INCLUDING ALL\);/g)];
assert.equal(createdTables.length, 72);
assert.deepEqual(createdTables.map((entry) => entry[2]), historicalTenantTables);
assert(createdTables.every((entry) => entry[1] === fixtureContext.tenantSchema && entry[2] === entry[3]));
assert(provision.sql.includes(`CREATE SCHEMA "${fixtureContext.tenantSchema}";`));
assert(!/SELECT\s+public\.jdy_sync_tenant_schema\s*\(/i.test(provision.sql), "V96 provisioning cannot invoke the V98 synchronizer");
assert(!/CREATE\s+(?:OR REPLACE\s+)?FUNCTION|FOREIGN\s+KEY/i.test(provision.sql), "the historical fixture cannot install future functions or tenant FKs");
assert.match(provision.sql, /to_regprocedure\('public\.jdy_sync_tenant_schema\(text,boolean\)'\) IS NOT NULL/);
assert.match(provision.sql, /to_regclass\('public\.sys_tenant_managed_table'\) IS NOT NULL/);
assert.match(provision.sql, /column_name='actor_type'/);
assert.match(provision.sql, /c\.contype='f'\) <> 0/);

const historicalDefaultRows = {
  md_product_category: [
    "('RAW','原材料',10,TRUE,'AUDITED')", "('SEMI','半成品',20,TRUE,'AUDITED')",
    "('FINISHED','成品',30,TRUE,'AUDITED')", "('PACK','包装辅料',40,TRUE,'AUDITED')"
  ],
  md_unit: [
    "('PCS','PCS',0,10,TRUE,'AUDITED')", "('KGS','KGS',3,20,TRUE,'AUDITED')",
    "('个','个',0,30,TRUE,'AUDITED')", "('条','条',2,40,TRUE,'AUDITED')", "('箱','箱',0,50,TRUE,'AUDITED')"
  ],
  md_warehouse: [
    "('CK-001','冲压区材料仓','原料仓','本地管理员',FALSE,'默认仓库',TRUE,'AUDITED')",
    "('CK-002','冲压区片件仓','半成品仓','本地管理员',FALSE,'默认仓库',TRUE,'AUDITED')",
    "('CK-003','焊接区片件仓','半成品仓','本地管理员',FALSE,'默认仓库',TRUE,'AUDITED')",
    "('CK-004','焊接区配件仓','半成品仓','本地管理员',FALSE,'默认仓库',TRUE,'AUDITED')",
    "('CK-005','安装区成品仓','成品仓','本地管理员',FALSE,'默认仓库',TRUE,'AUDITED')",
    "('CK-006','安装区配件仓','半成品仓','本地管理员',FALSE,'默认仓库',TRUE,'AUDITED')",
    "('CK-007','安装区辅材仓','普通仓','本地管理员',FALSE,'默认仓库',TRUE,'AUDITED')",
    "('CK-008','安装区毛坯仓','原料仓','本地管理员',FALSE,'默认仓库',TRUE,'AUDITED')"
  ],
  md_production_department: [
    "('CY','冲压车间','','账套初始化默认车间',TRUE,'AUDITED')",
    "('HJ','焊接车间','','账套初始化默认车间',TRUE,'AUDITED')",
    "('JG','金工车间','','账套初始化默认车间',TRUE,'AUDITED')",
    "('AZ','安装车间','','账套初始化默认车间',TRUE,'AUDITED')",
    "('BZ','包装车间','','账套初始化默认车间',TRUE,'AUDITED')"
  ]
};
const defaultInserts = [...provision.sql.matchAll(/INSERT INTO "([^"]+)"\.([a-z_]+)\s*\(([^)]+)\)\s*VALUES\s*([^;]+);/g)];
assert.equal(defaultInserts.length, 4);
assert.deepEqual(defaultInserts.map((entry) => entry[2]), Object.keys(historicalDefaultRows));
const defaultColumns = {
  md_product_category: "code,name,sort_no,enabled,audit_status",
  md_unit: "code,name,decimal_places,sort_no,enabled,audit_status",
  md_warehouse: "code,name,warehouse_type,manager,allow_negative_stock,remark,enabled,audit_status",
  md_production_department: "code,name,manager,remark,enabled,audit_status"
};
for (const insert of defaultInserts) {
  assert.equal(insert[1], fixtureContext.tenantSchema);
  assert.equal(insert[3].replace(/\s+/g, ""), defaultColumns[insert[2]]);
  const rows = [...insert[4].matchAll(/\([^()]*\)/g)].map((entry) => entry[0].replace(/\s+/g, ""));
  assert.deepEqual(rows, historicalDefaultRows[insert[2]], `${insert[2]} must retain the historical default values`);
}
assert.equal(Object.values(historicalDefaultRows).reduce((count, rows) => count + rows.length, 0), 22);
record("fixture-pagination", "actual V96 helper retains the historical 72 tables and 22 default rows");

for (const version of ["96", "97"]) {
  const statements = [];
  const context = {
    ...fixtureContext, assert,
    legacyFixture: declared.legacyFixture,
    v96TenantTables: provision.tables,
    restoreAccountSetCode: "A136-TENANT-012345ABCDEF",
    result: {},
    migrationHistory: () => [{ version }],
    sqlScalar: (statement) => {
      statements.push(statement);
      return /SELECT count\(\*\)/.test(statement) ? "0" : "";
    }
  };
  const seed = runInNewContext(`${extractFunctions(["sqlLiteral", "quoteIdentifier", "legacyFixtureInsertSql", "legacyTenantProvisionSql", "seedLegacyFixture"])}\nseedLegacyFixture;`, context, { filename, timeout: 1000 });
  if (version === "96") {
    seed();
    assert.equal(context.result.fixtureSeeded, true);
    assert(statements[0].includes(provision.sql), "the actual seed transaction must execute the historical provision helper output");
    assert.deepEqual(plain(context.result.v96TenantProvision.tables), historicalTenantTables);
    assert.equal(context.result.v96TenantProvision.tableCount, 72);
    assert.equal(context.result.v96TenantProvision.foreignKeys, 0);
    assert.deepEqual(plain(context.result.v96TenantProvision.defaults), { productCategories: 4, units: 5, warehouses: 8, productionDepartments: 5 });
    const inserts = statements.filter((statement) => statement.includes("WITH ORDINALITY"));
    assert.equal(inserts.length, 1, "actual seed writes public and tenant log fixtures in one transaction");
    for (const id of [...declared.legacyFixture.publicIds, ...declared.legacyFixture.tenantIds]) {
      assert(inserts[0].includes(`'${id}'::uuid`), "actual seed SQL must contain every predeclared log UUID");
    }
    assert.match(inserts[0], /INSERT INTO "public"\.sys_operation_log/);
    assert(inserts[0].includes(`INSERT INTO "${fixtureContext.tenantSchema}".sys_operation_log`));
    assert.match(inserts[0], /BEGIN;[\s\S]*COMMIT;/);
    assert(!inserts[0].includes("130109"), "new fixture must not fabricate the frozen historical row count");
  } else {
    assert.throws(() => seed(), /before V97/);
    assert.equal(statements.length, 0, "late seed rejection must precede every SQL mutation");
  }
  record("fixture-pagination", `actual seed SQL generation at V${version}`);
}

const paginationFunctions = extractFunctions([
  "same", "sqlLiteral", "sha256", "parseCsvColumn", "verifyCompleteHistoricalScope"
]);

async function checkPagination(mode) {
  const ids = Array.from({ length: 1005 }, (_, index) => `13600000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`);
  const requests = [];
  const context = {
    assert, createHash, URLSearchParams,
    baseline: { generatedAt: "2026-09-01T00:00:00Z", public: { accountSetBlank: ids.length } },
    result: { parityChecks: [] },
    sqlScalar: (statement) => {
      assert.match(statement, /FROM public\.sys_operation_log/);
      assert.match(statement, /string_agg\(id::text/);
      return ids.join("\n");
    },
    request: async (_cookie, pathname) => {
      requests.push(pathname);
      const url = new URL(pathname, "http://mock.invalid");
      assert.equal(url.searchParams.get("scope"), "historical");
      assert.equal(url.searchParams.get("sortField"), "id");
      assert.equal(url.searchParams.get("sortOrder"), "asc");
      if (url.pathname.endsWith("/export.csv")) {
        const exported = mode === "csv-missing" ? ids.slice(0, -1) : ids;
        return { status: 200, text: `日志ID\n${exported.join("\n")}\n` };
      }
      assert.equal(url.pathname, "/api/lists/operation-log-list");
      const pageSize = Number(url.searchParams.get("pageSize"));
      assert.equal(pageSize, 1000, "exercise the actual production pagination boundary");
      const page = Number(url.searchParams.get("page"));
      assert(page === 1 || page === 2, "fixture must cover exactly two pages");
      let pageIds = ids.slice((page - 1) * pageSize, page * pageSize);
      if (page === 2 && mode === "page-missing") pageIds = pageIds.slice(0, -1);
      if (page === 2 && mode === "page-reordered") pageIds.reverse();
      return { status: 200, data: { total: ids.length, rows: pageIds.map((id) => ({ id })) }, text: "mock list" };
    }
  };
  const verify = runInNewContext(`${paginationFunctions}\nverifyCompleteHistoricalScope;`, context, { filename, timeout: 1000 });
  if (mode === "complete") {
    const result = await verify("mock-cookie");
    assert.equal(result.rowCount, 1005);
    assert.equal(result.pageCount, 2);
    assert.equal(result.listCsvExactIdParity, true);
    assert.equal(result.baselineAllAccessible, true);
    assert.equal(result.idSha256, createHash("sha256").update(ids.join("\n")).digest("hex"));
    assert.equal(requests.length, 3, "two list pages and one full CSV request are required");
    assert.equal(context.result.parityChecks.length, 1);
  } else {
    await assert.rejects(() => verify("mock-cookie"), /ID order\/parity|exact full|ID order\/parity differ/);
    assert.equal(context.result.parityChecks.length, 0, "failed parity cannot be recorded as successful");
  }
  record("fixture-pagination", mode);
}

for (const mode of ["complete", "page-missing", "page-reordered", "csv-missing"]) {
  await checkPagination(mode);
}

{
  const writes = [];
  const initialSecrets = ["A136-Mock-Old-Password!", "A136-Mock-New-Password!", "A136-Mock-Tenant-Password!", "mock-db-password"];
  initialSecrets.push(`${initialSecrets[0]}-wrong`);
  const cookie = "SESSION=a136-mock-cookie-secret";
  let releaseFirstWrite;
  let firstWriteStarted;
  const firstWrite = new Promise((resolve) => { firstWriteStarted = resolve; });
  const heldWrite = new Promise((resolve) => { releaseFirstWrite = resolve; });
  let activeWrites = 0;
  const context = {
    Error, runtimeSecrets: new Set(initialSecrets), createdDatabases: new Set([fixtureContext.database]),
    resultWritePromise: Promise.resolve(),
    runResultPath: "/mock/run-result.json", resultPath: "/mock/convenience-result.json",
    result: { ok: true, runtime: {}, cleanup: { errors: [] }, error: initialSecrets.join(" ") },
    writeFile: async (file, content) => {
      assert.equal(++activeWrites, 1, "result files must never be written concurrently");
      writes.push({ file, content, result: JSON.parse(content) });
      if (writes.length === 1) {
        firstWriteStarted();
        await heldWrite;
      }
      activeWrites -= 1;
    }
  };
  const api = runInNewContext(`${extractFunctions(["redact", "errorText", "recordCleanupError", "persistResult"])}\n({persistResult, errorText});`, context, { filename, timeout: 1000 });
  const first = api.persistResult();
  await firstWrite;
  context.runtimeSecrets.add(cookie);
  context.result.ok = false;
  context.result.error = `${initialSecrets.join(" ")} ${cookie}`;
  assert(!api.errorText(new Error(context.result.error)).includes(cookie));
  const second = api.persistResult();
  assert.equal(writes.length, 1, "a queued result cannot overtake the first run-unique write");
  releaseFirstWrite();
  await Promise.all([first, second]);
  assert.deepEqual(writes.map((entry) => entry.file), [
    "/mock/run-result.json", "/mock/convenience-result.json",
    "/mock/run-result.json", "/mock/convenience-result.json"
  ]);
  assert.equal(writes[0].content, writes[1].content);
  assert.equal(writes[2].content, writes[3].content);
  assert.equal(writes[0].result.ok, true);
  assert.equal(writes[3].result.ok, false, "the final failure state must reach both result paths");
  assert.deepEqual(writes[3].result.runtime.createdDatabases, [fixtureContext.database]);
  for (const entry of writes) {
    for (const secret of [...initialSecrets, cookie]) assert(!entry.content.includes(secret), "persisted evidence must redact registered secrets");
  }
  record("persistence-redaction", "serialized run-unique/latest writes retain final failure and redact dynamic secrets");
}

const cleanupFunctions = extractFunctions([
  "ensureRunning", "safeDatabase", "createDatabase", "dropDatabase", "sqlLiteral",
  "redact", "errorText", "persistResult", "recordCleanupError",
  "processGroupIsAlive", "waitForProcessGroupExit", "stopBackend", "observeOwnedProcesses",
  "requireClosedOwnedProcesses", "exitLastResort", "redisNamespaceKeys", "clearRedisNamespace",
  "retainResources", "inspectDatabaseResidue", "cleanup", "finalizeResult", "removeLifecycleHandlers"
]);
assert.match(source, /\} finally \{\n  await finalizeResult\(\);\n\}/, "main must call the actual finalizer");

function makeCleanupHarness(mode) {
  const database = fixtureContext.database;
  const foreignDatabase = "jdy_a136_mig_deadbeefdead";
  const collision = mode === "create-collision" || mode === "create-uncertain";
  const existingDatabases = new Set([foreignDatabase, ...(mode === "create-collision" ? [database] : [])]);
  const ownedKeys = [`${fixtureContext.redisNamespace}:sessions:mock`, `${fixtureContext.passwordResetRedisPrefix}:mock`];
  const foreignKey = "jdy:a136:migration:other:sessions:keep";
  const redis = new Set([...ownedKeys, foreignKey]);
  const writes = [], drops = [], deletes = [], signals = [];
  let alive = ["success", "identity-error", "running", "business-rejected", "signal-finalization"].includes(mode);
  let clock = Date.UTC(2026, 9, 3);
  let processQueries = 0;
  let removedHandlers = 0;
  class MockDate extends Date {
    constructor(...args) { super(...(args.length ? args : [clock])); }
    static now() { return clock; }
  }
  const context = {
    assert, Error, Date: MockDate, path,
    rootDir: "/mock", database, container: "mock-postgres", redisContainer: "mock-redis", databaseUser: "mock-user",
    redisNamespace: fixtureContext.redisNamespace, passwordResetRedisPrefix: fixtureContext.passwordResetRedisPrefix,
    createdDatabases: new Set(), redisNamespaceClaimed: !collision,
    runtimeSecrets: new Set(["mock-cleanup-password"]),
    startedAt: mode === "business-rejected" ? "2026-10-03T00:00:00Z" : null,
    cleaningBusinessFixtures: false, cleanupPromise: null, primaryError: null, signalBeingHandled: null,
    resultWritePromise: Promise.resolve(), signalHandlers: new Map([["SIGTERM", () => {}]]),
    process: { removeListener() { removedHandlers += 1; } },
    runResultPath: "/mock/run-result.json", resultPath: "/mock/convenience-result.json",
    processes: alive ? [{ name: "a136-mock-owned", child: { pid: 41001 }, logPath: "/mock/backend.log", stopped: false }] : [],
    result: { ok: true, runtime: {}, cleanup: { ok: false, errors: [], databases: {}, processResidue: [], unprovenProcesses: [], redisKeysRemaining: null } },
    sleep: async (milliseconds) => {
      assert(milliseconds > 0 && milliseconds <= 1000);
      clock += milliseconds;
    },
    regressionProcessTreeIsAlive: () => {
      assert(++processQueries < 1000, "mock process polling must be bounded");
      if (mode === "identity-error") throw Object.assign(new Error("mock identity proof unavailable"), { code: "REGRESSION_PROCESS_IDENTITY_UNPROVEN" });
      return alive;
    },
    signalRegressionProcessTree: (_entry, signal) => {
      assert.notEqual(mode, "identity-error", "unknown process identity must not be signalled");
      assert(["SIGTERM", "SIGKILL"].includes(signal));
      signals.push(signal);
      if (mode !== "running") alive = false;
      return [];
    },
    cleanupBusinessFixtures: () => {
      assert.equal(context.cleaningBusinessFixtures, true);
      assert.equal(alive, false, "business cleanup must follow process closure");
      throw new Error("mock business cleanup failure mock-cleanup-password");
    },
    writeFile: async (file, content) => {
      assert(["/mock/run-result.json", "/mock/convenience-result.json"].includes(file));
      assert(!content.includes("mock-cleanup-password"));
      writes.push({ file, content, result: JSON.parse(content) });
    },
    execFileSync: (executable, args) => {
      assert.equal(executable, "docker");
      assert.equal(args[0], "exec");
      const command = args[2];
      if (command === "createdb") {
        assert.equal(args.at(-1), database);
        if (mode === "create-collision") throw new Error("mock createdb collision");
        existingDatabases.add(database);
        if (mode === "create-uncertain") throw new Error("mock createdb response uncertain");
        return "";
      }
      if (command === "dropdb") {
        assert.equal(args.at(-1), database);
        assert(context.createdDatabases.has(database), "mock boundary rejects unowned deletion");
        assert.equal(alive, false);
        drops.push(database);
        existingDatabases.delete(database);
        return "";
      }
      if (command === "redis-cli") {
        if (args.includes("--scan")) {
          const pattern = args[args.indexOf("--pattern") + 1];
          assert([`${fixtureContext.redisNamespace}:*`, `${fixtureContext.passwordResetRedisPrefix}:*`].includes(pattern));
          return [...redis].filter((key) => key.startsWith(pattern.slice(0, -1))).join("\n");
        }
        assert.equal(args[3], "DEL");
        assert.equal(alive, false);
        assert(ownedKeys.includes(args[4]));
        deletes.push(args[4]);
        redis.delete(args[4]);
        return "1";
      }
      assert.equal(command, "psql", "unexpected command at the mocked IO boundary");
      assert.equal(args[args.indexOf("-d") + 1], "postgres");
      const statement = args[args.indexOf("-c") + 1];
      assert.match(statement, /FROM pg_database WHERE datname =/);
      assert(statement.includes(`'${database}'`));
      return JSON.stringify(existingDatabases.has(database) ? [database] : []);
    }
  };
  const api = runInNewContext(`${cleanupFunctions}\n({createDatabase, dropDatabase, finalizeResult});`, context, { filename, timeout: 1000 });
  return { context, api, writes, drops, deletes, signals, existingDatabases, redis, database, foreignDatabase, foreignKey, ownedKeys, removedHandlers: () => removedHandlers };
}

for (const mode of ["success", "create-collision", "create-uncertain", "identity-error", "running", "business-rejected", "cleanup-rejected", "signal-finalization"]) {
  const h = makeCleanupHarness(mode);
  const collision = mode === "create-collision" || mode === "create-uncertain";
  assert.throws(() => h.api.createDatabase(h.foreignDatabase), /exact A136 database/);
  assert.throws(() => h.api.dropDatabase(h.foreignDatabase), /exact A136 database/);
  if (collision) {
    assert.throws(() => h.api.createDatabase(h.database), /mock createdb/);
    assert.equal(h.context.createdDatabases.size, 0, "failed/uncertain creation cannot acquire deletion authority");
    assert.throws(() => h.api.dropDatabase(h.database), /successful creation/);
    h.context.primaryError = new Error("mock creation failed");
  } else {
    h.api.createDatabase(h.database);
    assert.deepEqual([...h.context.createdDatabases], [h.database]);
  }
  if (mode === "cleanup-rejected") {
    // Replace only the injected failing boundary; execute the real finalizer
    // and persistence code so an unexpected rejection cannot skip evidence.
    h.context.cleanup = async () => { throw new Error("mock unexpected cleanup rejection mock-cleanup-password"); };
  }
  if (mode === "signal-finalization") h.context.signalBeingHandled = "SIGTERM";
  await h.api.finalizeResult();
  assert.equal(h.writes.length, 2, `${mode}: finalization must persist both result paths`);
  assert.deepEqual(h.writes.map((entry) => entry.file), ["/mock/run-result.json", "/mock/convenience-result.json"]);
  assert.equal(h.writes[0].content, h.writes[1].content);
  const saved = h.writes[1].result;
  assert.equal(saved.ok, mode === "success", `${mode}: final reported result`);
  assert.deepEqual(saved.runtime.createdDatabases, [...h.context.createdDatabases]);
  assert(h.removedHandlers() >= 2, `${mode}: finalization must remove signal and exit handlers`);
  assert(h.existingDatabases.has(h.foreignDatabase), "an unrelated database must always survive");
  assert(h.redis.has(h.foreignKey), "an unrelated Redis key must always survive");
  if (mode === "success" || mode === "signal-finalization") {
    assert.deepEqual(h.drops, [h.database]);
    assert.deepEqual([...h.deletes].sort(), [...h.ownedKeys].sort());
    assert.equal(saved.cleanup.ok, true);
    assert.equal(saved.cleanup.processesClosed, true);
    assert(h.signals.includes("SIGTERM"));
  } else {
    assert.deepEqual(h.drops, []);
    assert.deepEqual(h.deletes, []);
    assert(h.existingDatabases.has(h.database), `${mode}: the candidate database must be retained`);
    assert(h.ownedKeys.every((key) => h.redis.has(key)));
    assert.equal(saved.cleanup.ok, false);
    assert(saved.cleanup.errors.length > 0);
    if (!collision) assert(saved.cleanup.retainedResources, `${mode}: retained resources require recovery evidence`);
    if (mode === "identity-error") {
      assert.deepEqual(h.signals, []);
      assert(saved.cleanup.errors.some((error) => error.includes("mock identity proof unavailable")));
    }
    if (mode === "running") {
      assert(h.signals.includes("SIGTERM") && h.signals.includes("SIGKILL"));
      assert(saved.cleanup.errors.some((error) => error.includes("did not terminate")));
    }
    if (mode === "business-rejected") assert(saved.cleanup.errors.some((error) => error.includes("mock business cleanup failure")));
    if (mode === "cleanup-rejected") assert(saved.cleanup.errors.some((error) => error.includes("mock unexpected cleanup rejection")));
  }
  const group = collision ? "creation-collision" : mode === "identity-error" ? "unknown-process" : mode === "running" ? "live-process" : mode === "success" ? "creation-ownership" : "cleanup-finalization";
  record(group, mode);
}

console.log(JSON.stringify({
  ok: true, groups: new Set(cases.map((entry) => entry.group)).size, cases: cases.length,
  source: { script: filename, sha256: createHash("sha256").update(source).digest("hex") },
  coverage: "actual fixture declarations, historical V96 provision and seed SQL generation, pagination, create/drop/stop/cleanup/finalize/persist functions",
  limitations: [
    "PostgreSQL, Redis, HTTP, filesystem writes, process identity, signals and polling time are mocked.",
    "Provision and seed SQL payloads are inspected as text but never executed; PostgreSQL semantics and historical data replay are not proven.",
    "The cleanup-rejected case injects rejection at cleanup; business cleanup is mocked and full actor/UI/restore flows are not executed.",
    "Signal state is supplied to the real finalizer; OS signal delivery, callback concurrency and filesystem durability are not proven."
  ],
  results: cases
}, null, 2));
