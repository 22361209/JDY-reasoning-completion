#!/usr/bin/env node
// Offline contract: real public helper functions and private evidence files, mock SQL only.
// The state below is synthetic. It is not evidence of a historical database or PostgreSQL semantics.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  canonicalLegacyBackupJson,
  inspectLegacyBackups,
  captureLegacyBackupProof,
  prepareLegacyBackupAllowlist,
  applyLegacyBackupCompatibility
} from "./helpers/legacy-backup-material-return-compatibility.mjs";

const rootDir = path.resolve(import.meta.dirname, "..");
const sourceScript = "scripts/a141-settlement-migration-regression.mjs";
const helperPath = path.join(import.meta.dirname, "helpers/legacy-backup-material-return-compatibility.mjs");
const runId = "012345abcdef";
const database = `jdy_a141_mig_${runId}`;
const backupId = "14100000-0000-4000-8000-000000000001";
const otherBackupId = "14100000-0000-4000-8000-000000000002";
const accountId = "14100000-0000-4000-8000-000000000003";
const backupSchema = `bk_a141_mig_${runId}`;
const addedTables = ["production_material_return", "production_material_return_line"];
const oldNames = [...Array.from({ length: 88 }, (_, index) => `mock_table_${String(index + 1).padStart(3, "0")}`), "purchase_return", "stock_count"];
const clone = (value) => JSON.parse(JSON.stringify(value));
const sha256 = (value) => createHash("sha256").update(value).digest("hex");
const mockDigest = (value) => sha256(canonicalLegacyBackupJson(value));
const jsonSqlOutput = (value) => `SET\nCREATE FUNCTION\n${JSON.stringify(value)}\n`;
const privateMode = (filePath) => statSync(filePath).mode & 0o777;
const report = {
  ok: false,
  kind: "offline-public-helper-contract",
  sourceDigests: { helper: sha256(readFileSync(helperPath)), fixtureScript: sha256(readFileSync(path.join(rootDir, sourceScript))) },
  cases: [],
  limitations: [
    "No database, network, browser, child process or migration is executed.",
    "The mock uses synthetic tables, OIDs, rows and digests; only V126/V127/V128/V129/V130/V131 use fixed reviewed checksums. Other checksums remain synthetic, and no mock row proves actual Flyway execution.",
    "SQL is observed and answered by a mock. SQL ordering assertions do not prove PostgreSQL syntax, locks, CTAS shape, rollback or data preservation.",
    "Proof, pending and receipt files use the real helper filesystem path; an injected committed response followed by receipt write failure does not prove database commit behavior.",
    "Historical provenance, real restore behavior and transaction semantics require the separately authorized PostgreSQL contract and A141/A151 runs."
  ]
};

// Only the reviewed head rows use real pins; the remaining version*17 values are deliberately synthetic.
const reviewedChecksums = new Map([["126", -859030951], ["127", 197296285], ["128", 1818653541], ["129", -482538685], ["130", -58723461], ["131", -585677237]]);
const historyRows = [
  ...readdirSync(path.join(rootDir, "backend/src/main/resources/db/migration")).filter((name) => /^V\d+__.*\.sql$/.test(name)).map((script) => ({ script, type: "SQL" })),
  ...readdirSync(path.join(rootDir, "backend/src/main/java/db/migration")).filter((name) => /^V\d+__.*\.java$/.test(name)).map((name) => ({ script: `db.migration.${name.slice(0, -5)}`, type: "JDBC" }))
].map(({ script, type }) => {
  const version = script.match(/V(\d+)__/)[1];
  return { version, description: `MOCK migration ${version}`, type, script, checksum: reviewedChecksums.get(version) ?? Number(version) * 17,
    installed_by: "mock_owner", installed_on: "2026-01-01T00:00:00", execution_time: 0, success: true };
}).filter((row) => Number(row.version) <= 131).sort((left, right) => Number(left.version) - Number(right.version))
  .map((row, index) => ({ installed_rank: index + 1, ...row }));

function column() {
  return { name: "id", position: 1, typeOid: "2950", typeMod: -1, collation: "0", notNull: false,
    identity: "", generated: "", default: null, storage: "p", compression: "", acl: null, options: null, statisticsTarget: -1 };
}
function table(name, index) {
  return { name, oid: String(20000 + index), kind: "r", owner: "10", acl: null, options: null,
    tablespace: "0", persistence: "p", rowSecurity: false, forceRowSecurity: false, partition: false,
    columns: [column()], data: { rowCount: "0", dataSha256: sha256("") },
    constraints: [], indexes: [], triggers: [], inherits: [], rules: [], policies: [] };
}
function refreshMockDigests(state) {
  // Only supply internally consistent synthetic guard tokens; this is not pg_temp.jdy_backup_digest.
  state.historyDigest = mockDigest(state.history);
  state.catalogDigest = mockDigest(state.catalog);
  state.templatesDigest = mockDigest(state.templates);
  state.accountRegistryDigest = mockDigest(state.accounts);
  for (const target of state.targets) {
    target.backupDigest = mockDigest(target.backup);
    if (target.schema) {
      const { digest: ignored, ...body } = target.schema;
      target.schema.digest = mockDigest(body);
    }
  }
  return state;
}
function mockState(historical = false, headVersion = 126) {
  const tableNames = historical ? oldNames.slice(0, 74) : oldNames;
  const catalogNames = historical ? tableNames : [...oldNames, ...addedTables];
  const account = { id: accountId, code: "MOCK-A141", name: "Offline mock account", schema_name: "tenant_mock_a141", enabled: true };
  if (!historical && headVersion >= 128) Object.assign(account, {
    inventory_opening_locked: false, inventory_opening_locked_at: null, inventory_opening_lock_reason: null
  });
  return refreshMockDigests({
    database: { name: database, oid: "16384", owner: "10", systemIdentifier: "7414100000000000000" },
    history: clone(historyRows.filter((row) => Number(row.version) <= (historical ? 101 : headVersion))),
    catalog: catalogNames.map((table_name, index) => ({ table_name, restore_order: index + 1 })),
    templates: [...catalogNames].sort().map((name) => ({ name, columns: !historical && [129, 130, 131].includes(headVersion) && name === "stock_count"
      ? [column(), { ...column(), name: "baseline_registry", position: 2, typeOid: "3802", storage: "x" }]
      : !historical && [130, 131].includes(headVersion) && name === "purchase_return"
        ? [column(), { ...column(), name: "replenishment_basis", position: 2, typeOid: "3802", storage: "x" }] : [column()] })),
    accounts: [account], clientBackends: [],
    targets: [{
      backup: { id: backupId, account_set_id: accountId, account_set_code: account.code, account_set_name: account.name,
        backup_name: "Offline historical mock", backup_schema_name: backupSchema, attachment_prefix: "mock/a141/",
        table_count: 74, row_count: 0, created_at: "2026-01-01T00:00:00", created_by: "14100000-0000-4000-8000-000000000004" },
      account: clone(account),
      schema: { name: backupSchema, oid: "18000", owner: "10", acl: null, tables: tableNames.map(table) }
    }]
  });
}
function mockRepairedState(state) {
  const after = clone(state);
  for (const target of after.targets) {
    target.schema.tables.push(...addedTables.map((name, index) => table(name, 100 + index)));
    target.schema.tables.sort((left, right) => left.name < right.name ? -1 : left.name > right.name ? 1 : 0);
  }
  return refreshMockDigests(after);
}
function authorization() { return { kind: "run-owned-fixture", runId, backupIds: [backupId] }; }
function prepare(fixture, overrides = {}) {
  return prepareLegacyBackupAllowlist({ state: fixture.current, proofs: [fixture.proof], backupIds: [backupId], authorization: authorization(), ...overrides });
}
function capture(directory, overrides = {}) {
  const historical = mockState(true);
  return captureLegacyBackupProof({ sql: () => jsonSqlOutput(historical), database, ownedDatabases: new Set([database]),
    backupIds: [backupId], expectedVersion: "101", runId, sourceScript, filePath: path.join(directory, "source.json"), ...overrides });
}
function mockSql(initial, pendingPath, options = {}) {
  let state = clone(initial);
  const statements = [];
  const transactions = [];
  let commits = 0;
  return {
    statements, transactions,
    get commits() { return commits; },
    get state() { return clone(state); },
    setState(next) { state = clone(next); },
    sql(statement) {
      statements.push(statement);
      if (!statement.startsWith("BEGIN;")) return jsonSqlOutput(state);
      transactions.push(statement);
      assert(existsSync(pendingPath), "real pending evidence must exist before mock SQL mutation");
      assert.equal(privateMode(pendingPath), 0o600);
      assert.equal(JSON.parse(readFileSync(pendingPath, "utf8")).state, "prepared-not-proof-of-commit");
      if (options.transactionError) throw new Error(options.transactionError);
      state = mockRepairedState(state);
      commits++;
      options.afterMockCommit?.();
      if (options.responseError) throw new Error(options.responseError);
      return `BEGIN\nLOCK TABLE\nDO\n${JSON.stringify(state)}\nCOMMIT\n`;
    }
  };
}
function apply(fixture, runtime, overrides = {}) {
  return applyLegacyBackupCompatibility({ sql: runtime.sql, manifest: fixture.manifest, proofs: [fixture.proof],
    pendingPath: fixture.pendingPath, receiptPath: fixture.receiptPath, maintenanceWindow: true, ...overrides });
}
function resealManifest(manifest, change) {
  const next = clone(manifest);
  change(next);
  delete next.sha256;
  return { ...next, sha256: mockDigest(next) };
}
function resealProof(proof, change) {
  const document = clone(proof.proof);
  change(document);
  const text = `${canonicalLegacyBackupJson(document)}\n`;
  writeFileSync(proof.filePath, text, { mode: 0o600 });
  return { filePath: proof.filePath, sha256: sha256(text), proof: document };
}

const temporaryRoot = mkdtempSync(path.join(os.tmpdir(), "jdy-legacy-backup-contract-"));
let fixtureNumber = 0;
function fixture(headVersion = 126) {
  const directory = path.join(temporaryRoot, String(++fixtureNumber));
  mkdirSync(directory, { mode: 0o700 });
  const value = { directory, current: mockState(false, headVersion), proof: capture(directory),
    pendingPath: path.join(directory, "pending.json"), receiptPath: path.join(directory, "receipt.json") };
  value.manifest = prepare(value);
  return value;
}
function run(name, body) {
  try { body(); report.cases.push({ name, ok: true }); }
  catch (error) { report.cases.push({ name, ok: false }); throw error; }
}
function rejectBeforeMutation(f, runtime, overrides, expected) {
  assert.throws(() => apply(f, runtime, overrides), expected);
  assert.equal(runtime.transactions.length, 0, "rejection must precede all mock transaction calls");
  assert(!existsSync(f.pendingPath));
  assert(!existsSync(f.receiptPath));
}

try {
  for (const headVersion of [126, 127, 128, 129, 130, 131]) run(`V${headVersion} public capture/inspect/prepare/apply and exact receipt repeat`, () => {
    const f = fixture(headVersion);
    assert.equal(privateMode(f.proof.filePath), 0o600);
    assert.equal(f.proof.sha256, sha256(readFileSync(f.proof.filePath)));
    assert.equal(f.proof.proof.origin.sourceSha256, report.sourceDigests.fixtureScript);
    assert.equal(f.proof.proof.state.history.at(-1).version, "101");
    assert.equal(f.proof.proof.state.catalog.length, 74);
    const runtime = mockSql(f.current, f.pendingPath);
    assert.deepEqual(inspectLegacyBackups({ sql: runtime.sql, backupIds: [backupId] }), f.current);
    assert.deepEqual(f.manifest.sourceByBackup, [{ backupId, sourceSha256: f.proof.sha256 }]);
    assert.equal(f.manifest.before.templatesDigest, f.current.templatesDigest);
    assert.equal(f.manifest.before.accountRegistryDigest, f.current.accountRegistryDigest);
    const receipt = apply(f, runtime);
    assert.equal(receipt.ok, true);
    assert.equal(receipt.changed, true);
    assert.equal(receipt.manifestSha256, f.manifest.sha256);
    assert.deepEqual(receipt.before, [{ backupId, schemaDigest: f.current.targets[0].schema.digest }]);
    assert.deepEqual(receipt.after, [{ backupId, schemaDigest: runtime.state.targets[0].schema.digest }]);
    assert.equal(privateMode(f.receiptPath), 0o600);
    assert.deepEqual(JSON.parse(readFileSync(f.receiptPath, "utf8")), receipt);
    assert.deepEqual(runtime.state.accounts, f.current.accounts, "all account fields, including V128 activation state, must survive apply");
    assert.deepEqual(runtime.state.targets[0].account, f.current.targets[0].account);
    assert.deepEqual(runtime.state.targets[0].schema.tables.filter((row) => !addedTables.includes(row.name)),
      f.current.targets[0].schema.tables, "all old 90 table snapshots must remain unchanged");

    // Supplemental command-shape check only: actual PostgreSQL must validate the SQL semantics.
    const statement = runtime.transactions[0];
    const metadataLock = statement.indexOf("LOCK TABLE public.sys_account_set,");
    const oldTableLock = statement.indexOf(`LOCK TABLE "${backupSchema}".`);
    const recheck = statement.indexOf("backup identity/structure/data drift after locks");
    const firstDdl = statement.indexOf("CREATE TABLE %I.production_material_return AS TABLE");
    assert(metadataLock >= 0 && metadataLock < oldTableLock && oldTableLock < recheck && recheck < firstDdl);
    assert(statement.slice(recheck - 2000, recheck).includes("templatesDigest"), "locked recheck must bind public column templates");
    for (const name of oldNames) assert(statement.includes(`"${backupSchema}"."${name}"`), `missing old table lock: ${name}`);
    assert.match(statement, /production_material_return_line AS TABLE public\.production_material_return_line WITH NO DATA/);
    assert.match(statement, /existing backup state changed/);
    assert.match(statement, /new return tables are not empty data-only copies/);
    assert.match(statement, /PERFORM pg_stat_clear_snapshot\(\);\s*SELECT coalesce\(jsonb_agg\(jsonb_build_object\('pid'/,
      "each real state query must discard transaction-cached activity before checking other clients");
    assert(!/\b(?:DROP|DELETE|UPDATE|TRUNCATE)\s/i.test(statement), "compatibility command must not rewrite or delete existing backup data");
    assert(statement.endsWith("COMMIT;"));
    assert(Buffer.byteLength(statement, "utf8") <= 96 * 1024);

    const pendingText = readFileSync(f.pendingPath, "utf8");
    const receiptText = readFileSync(f.receiptPath, "utf8");
    const repeated = apply(f, runtime, { receipt });
    assert.equal(repeated.changed, false);
    assert.deepEqual(repeated.after, receipt.after);
    assert.equal(runtime.transactions.length, 1);
    assert.equal(runtime.commits, 1);
    assert.equal(readFileSync(f.pendingPath, "utf8"), pendingText);
    assert.equal(readFileSync(f.receiptPath, "utf8"), receiptText);
    assert.deepEqual(apply(f, runtime, { receipt: repeated }), repeated);
    assert.equal(runtime.transactions.length, 1);
    assert.deepEqual(runtime.state.accounts, f.current.accounts, "receipt repeat must preserve the complete account registry");
  });

  run("reviewed migration baseline, complete ordered suffix and exact pins fail closed", () => {
    const reindex = (rows) => rows.forEach((row, index) => { row.installed_rank = index + 1; });
    const removeVersion = (rows, version) => { rows.splice(rows.findIndex((row) => row.version === version), 1); };
    const changes = [
      ["empty history", (rows) => { rows.length = 0; }, /reviewed current history required/],
      ["missing V126", (rows) => removeVersion(rows, "126"), /V126 baseline must occur exactly once/],
      ["duplicate V126", (rows) => { rows.push(clone(rows.find((row) => row.version === "126"))); reindex(rows); }, /V126 baseline must occur exactly once/],
      ["missing V127", (rows) => removeVersion(rows, "127"), /ordered suffix/],
      ["duplicate V127", (rows) => { rows.push(clone(rows.find((row) => row.version === "127"))); reindex(rows); }, /ordered suffix/],
      ["duplicate V128", (rows) => { rows.push(clone(rows.at(-1))); reindex(rows); }, /ordered suffix/],
      ["reversed suffix", (rows) => { [rows[rows.length - 2], rows[rows.length - 1]] = [rows.at(-1), rows.at(-2)]; reindex(rows); }, /ordered suffix/],
      ["V127 before V126", (rows) => { const moved = rows.splice(rows.findIndex((row) => row.version === "127"), 1)[0]; rows.splice(rows.findIndex((row) => row.version === "126"), 0, moved); reindex(rows); }, /before V126/],
      ["unreviewed V129", (rows) => { rows.push({ ...clone(rows.at(-1)), version: "129", script: "V129__unknown.sql", installed_rank: rows.at(-1).installed_rank + 1 }); }, /script changed/],
      ["future V129 hidden before V126", (rows) => { rows.splice(rows.findIndex((row) => row.version === "126"), 0, { ...clone(rows.at(-1)), version: "129", script: "V129__unknown.sql" }); reindex(rows); }, /before V126/],
      ["unknown row inside suffix", (rows) => { rows.splice(rows.length - 1, 0, { ...clone(rows.at(-1)), version: "125", script: "V125__unexpected_repeat.sql" }); reindex(rows); }, /ordered suffix/],
      ["missing rank", (rows) => { delete rows.at(-1).installed_rank; }, /installed_rank/],
      ["zero rank", (rows) => { rows[0].installed_rank = 0; }, /installed_rank/],
      ["negative rank", (rows) => { rows[0].installed_rank = -1; }, /installed_rank/],
      ["duplicate rank", (rows) => { rows.at(-1).installed_rank = rows.at(-2).installed_rank; }, /installed_rank/],
      ["decreasing rank", (rows) => { rows.at(-1).installed_rank = 1; }, /installed_rank/],
      ["string rank", (rows) => { rows.at(-1).installed_rank = String(rows.at(-1).installed_rank); }, /installed_rank/],
      ["fractional rank", (rows) => { rows.at(-1).installed_rank += 0.5; }, /installed_rank/],
      ["unsafe rank", (rows) => { rows.at(-1).installed_rank = Number.MAX_SAFE_INTEGER + 1; }, /installed_rank/],
      ["null version", (rows) => { rows.at(-1).version = null; }, /canonical positive integer string/],
      ["numeric version", (rows) => { rows.at(-1).version = 128; }, /canonical positive integer string/],
      ["noncanonical version", (rows) => { rows.at(-1).version = "0128"; }, /canonical positive integer string/],
      ["unknown dotted version", (rows) => { rows.at(-1).version = "128.1"; }, /canonical positive integer string/]
    ];
    for (const version of ["126", "127", "128"]) {
      for (const [field, value, expected] of [
        ["success", false, /current history has failure/],
        ["success", "true", /current history has failure/],
        ["type", "JDBC", /must be SQL/],
        ["script", `V${version}__unreviewed.sql`, /script changed/],
        ["checksum", 0, /checksum changed/],
        ["checksum", String(reviewedChecksums.get(version)), /checksum changed/]
      ]) changes.push([`V${version} wrong ${field} (${typeof value})`, (rows) => { rows.find((row) => row.version === version)[field] = value; }, expected]);
    }
    for (const [label, change, expected] of changes) {
      const f = fixture(128);
      change(f.current.history); refreshMockDigests(f.current);
      assert.throws(() => prepare(f), expected, label);
      rejectBeforeMutation(f, mockSql(f.current, f.pendingPath), {}, expected);
    }
  });

  run("V129 exact ordered head and only missing nullable stock count metadata", () => {
    const f = fixture(129);
    const stock = f.current.targets[0].schema.tables.find((table) => table.name === "stock_count");
    assert.deepEqual(stock.columns.map((column) => column.name), ["id"]);
    const runtime = mockSql(f.current, f.pendingPath);
    assert.equal(apply(f, runtime).ok, true);
    assert.deepEqual(runtime.state.targets[0].schema.tables.find((table) => table.name === "stock_count"), stock);
    const changes = [
      ["missing V128", (s) => { s.history = s.history.filter((row) => row.version !== "128"); }, /ordered suffix/],
      ["duplicate V129", (s) => { s.history.push({ ...clone(s.history.at(-1)), installed_rank: s.history.at(-1).installed_rank + 1 }); }, /ordered suffix/],
      ["V131 with missing V130", (s) => { s.history.push({ ...clone(s.history.at(-1)), version: "131", script: "V131__unknown.sql", installed_rank: s.history.at(-1).installed_rank + 1 }); }, /ordered suffix/],
      ["wrong V129 checksum", (s) => { s.history.at(-1).checksum++; }, /checksum changed/],
      ["wrong V129 script", (s) => { s.history.at(-1).script = "V129__unknown.sql"; }, /script changed/],
      ["wrong V129 type", (s) => { s.history.at(-1).type = "JDBC"; }, /must be SQL/],
      ["missing template registry", (s) => { s.templates.find((t) => t.name === "stock_count").columns.pop(); }, /registry column missing/],
      ["duplicate template registry", (s) => { const t = s.templates.find((t) => t.name === "stock_count"); t.columns.push(clone(t.columns.at(-1))); }, /registry column missing or duplicated/],
      ["nontrailing registry", (s) => { s.templates.find((t) => t.name === "stock_count").columns.reverse(); }, /trailing nullable JSONB/],
      ["registry not JSONB", (s) => { s.templates.find((t) => t.name === "stock_count").columns.at(-1).typeOid = "25"; }, /trailing nullable JSONB/],
      ["registry NOT NULL", (s) => { s.templates.find((t) => t.name === "stock_count").columns.at(-1).notNull = true; }, /trailing nullable JSONB/],
      ["registry default", (s) => { s.templates.find((t) => t.name === "stock_count").columns.at(-1).default = "'{}'::jsonb"; }, /trailing nullable JSONB/],
      ["registry generated", (s) => { s.templates.find((t) => t.name === "stock_count").columns.at(-1).generated = "s"; }, /trailing nullable JSONB/],
      ["old count column drift", (s) => { s.targets[0].schema.tables.find((t) => t.name === "stock_count").columns[0].typeOid = "25"; }, /unknown legacy table column shape/],
      ["old count already has registry", (s) => { s.targets[0].schema.tables.find((t) => t.name === "stock_count").columns.push(clone(s.templates.find((t) => t.name === "stock_count").columns.at(-1))); }, /unknown legacy table column shape/],
      ["unrelated template extra column", (s) => { s.templates[0].columns.push({ ...column(), name: "future_column", position: 2 }); }, /unknown legacy table column shape/]
    ];
    for (const [label, mutate, expected] of changes) {
      const candidate = fixture(129);
      mutate(candidate.current); refreshMockDigests(candidate.current);
      assert.throws(() => prepare(candidate), expected, label);
      rejectBeforeMutation(candidate, mockSql(candidate.current, candidate.pendingPath), {}, expected);
    }
  });

  for (const headVersion of [130, 131]) run(`V${headVersion} exact head preserves both old metadata-free tables and rejects drift`, () => {
    const f = fixture(headVersion);
    const before = clone(f.current.targets[0].schema.tables);
    const runtime = mockSql(f.current, f.pendingPath);
    assert.equal(apply(f, runtime).ok, true);
    for (const name of ["purchase_return", "stock_count"]) {
      assert.deepEqual(runtime.state.targets[0].schema.tables.find((t) => t.name === name), before.find((t) => t.name === name));
    }
    const changes = [
      ["missing V129", (s) => { s.history = s.history.filter((row) => row.version !== "129"); }, /ordered suffix/],
      [`duplicate V${headVersion}`, (s) => { s.history.push({ ...clone(s.history.at(-1)), installed_rank: s.history.at(-1).installed_rank + 1 }); }, /ordered suffix/],
      ["future V132", (s) => { s.history.push({ ...clone(s.history.at(-1)), version: "132", script: "V132__unknown.sql", installed_rank: s.history.at(-1).installed_rank + 1 }); }, /ordered suffix/],
      [`wrong V${headVersion} checksum`, (s) => { s.history.at(-1).checksum++; }, /checksum changed/],
      [`wrong V${headVersion} script`, (s) => { s.history.at(-1).script = `V${headVersion}__unknown.sql`; }, /script changed/],
      [`wrong V${headVersion} type`, (s) => { s.history.at(-1).type = "JDBC"; }, /must be SQL/],
      ["failed migration", (s) => { s.history.at(-1).success = false; }, /current history has failure/],
      ["nonboolean success", (s) => { s.history.at(-1).success = "true"; }, /current history has failure/],
      ["string checksum", (s) => { s.history.at(-1).checksum = String(s.history.at(-1).checksum); }, /checksum changed/]
    ];
    if (headVersion === 130) changes.push(
      ["unreviewed V131 script", (s) => { s.history.push({ ...clone(s.history.at(-1)), version: "131", script: "V131__unknown.sql", installed_rank: s.history.at(-1).installed_rank + 1 }); }, /script changed/]
    );
    if (headVersion === 131) changes.push(
      ["missing V130", (s) => { s.history = s.history.filter((row) => row.version !== "130"); }, /ordered suffix/],
      ["reversed V130/V131", (s) => { const rows = s.history; [rows[rows.length - 2], rows[rows.length - 1]] = [rows.at(-1), rows.at(-2)]; rows.forEach((row, index) => { row.installed_rank = index + 1; }); }, /ordered suffix/],
      ["V131 before V126", (s) => { const row = s.history.pop(); s.history.splice(s.history.findIndex((entry) => entry.version === "126"), 0, row); s.history.forEach((entry, index) => { entry.installed_rank = index + 1; }); }, /before V126/]
    );
    for (const [name, metadata] of [["purchase_return", "replenishment_basis"], ["stock_count", "baseline_registry"]]) {
      const columns = (s) => s.templates.find((t) => t.name === name).columns;
      changes.push(
        [`missing ${metadata}`, (s) => { columns(s).pop(); }, /column missing or duplicated/],
        [`duplicate ${metadata}`, (s) => { columns(s).push(clone(columns(s).at(-1))); }, /column missing or duplicated/],
        [`nontrailing ${metadata}`, (s) => { columns(s).reverse(); }, /trailing nullable JSONB/],
        [`old backup already has ${metadata}`, (s) => { s.targets[0].schema.tables.find((t) => t.name === name).columns.push(clone(columns(s).at(-1))); }, /unknown legacy table column shape/]
      );
      for (const [key, value] of [["typeOid", "25"], ["typeMod", 1], ["collation", "100"], ["notNull", true], ["default", "'{}'::jsonb"], ["identity", "a"], ["generated", "s"]]) {
        changes.push([`${metadata} ${key} drift`, (s) => { columns(s).at(-1)[key] = value; }, /trailing nullable JSONB/]);
      }
    }
    for (const [label, mutate, expected] of changes) {
      const candidate = fixture(headVersion);
      mutate(candidate.current); refreshMockDigests(candidate.current);
      assert.throws(() => prepare(candidate), expected, label);
      rejectBeforeMutation(candidate, mockSql(candidate.current, candidate.pendingPath), {}, expected);
    }
  });

  run("historical rank gaps do not relax or overconstrain the reviewed suffix", () => {
    const f = fixture(128);
    for (const row of f.current.history) if (Number(row.version) >= 124) row.installed_rank += 2;
    refreshMockDigests(f.current);
    f.manifest = prepare(f);
    const runtime = mockSql(f.current, f.pendingPath);
    assert.equal(apply(f, runtime).ok, true);
    assert.equal(runtime.transactions.length, 1);
  });

  run("reviewed suffix accepts strictly increasing installed ranks with gaps", () => {
    const f = fixture(128);
    f.current.history.find((row) => row.version === "127").installed_rank += 1;
    f.current.history.find((row) => row.version === "128").installed_rank += 3;
    refreshMockDigests(f.current);
    f.manifest = prepare(f);
    const runtime = mockSql(f.current, f.pendingPath);
    assert.equal(apply(f, runtime).ok, true);
    assert.equal(runtime.transactions.length, 1);
  });

  run("V128 activation registry changes reject approval and receipt replay", () => {
    const activate = (state) => {
      Object.assign(state.accounts[0], { inventory_opening_locked: true,
        inventory_opening_locked_at: "2026-01-02T03:04:05.000Z", inventory_opening_lock_reason: "MANUAL" });
      state.targets[0].account = clone(state.accounts[0]);
      return refreshMockDigests(state);
    };
    const approved = fixture(128);
    rejectBeforeMutation(approved, mockSql(activate(clone(approved.current)), approved.pendingPath), {}, /explicitly approved snapshot/);
    const repaired = fixture(128); const runtime = mockSql(repaired.current, repaired.pendingPath);
    const receipt = apply(repaired, runtime); const receiptText = readFileSync(repaired.receiptPath, "utf8");
    runtime.setState(activate(runtime.state));
    assert.throws(() => apply(repaired, runtime, { receipt }), /exact recorded state/);
    assert.equal(runtime.transactions.length, 1);
    assert.equal(readFileSync(repaired.receiptPath, "utf8"), receiptText);
  });

  run("SQL output parsing and explicit unique backup IDs", () => {
    let sqlCalls = 0;
    const sql = () => { sqlCalls++; return jsonSqlOutput(mockState()); };
    for (const backupIds of [[], ["not-a-uuid"], [backupId, backupId]]) {
      assert.throws(() => inspectLegacyBackups({ sql, backupIds }), /explicit backup IDs|invalid backup UUID|duplicate backup UUID/);
    }
    assert.equal(sqlCalls, 0);
    assert.throws(() => inspectLegacyBackups({ sql: () => "{}\n{}\n", backupIds: [backupId] }), /exactly one JSON/);
    assert.throws(() => inspectLegacyBackups({ sql: () => "COMMIT\n", backupIds: [backupId] }), /exactly one JSON/);
  });

  run("capture requires successful creation, registered phase and matching run/database", () => {
    const directory = path.join(temporaryRoot, "capture-rejections");
    const invalid = [
      [{ ownedDatabases: new Set() }, /successfully created/],
      [{ database: "jdy_a141_mig_ffffffffffff", ownedDatabases: new Set(["jdy_a141_mig_ffffffffffff"]) }, /run\/database identity/],
      [{ runId: "short" }, /run\/database identity/],
      [{ expectedVersion: "107" }, /unregistered legacy source phase/],
      [{ sourceScript: "scripts/unknown-fixture.mjs" }, /unregistered legacy source phase/]
    ];
    for (const [overrides, expected] of invalid) {
      let calls = 0;
      assert.throws(() => capture(directory, { sql: () => { calls++; return jsonSqlOutput(mockState(true)); }, ...overrides }), expected);
      assert.equal(calls, 0);
    }
    const wrongDatabase = mockState(true);
    wrongDatabase.database.name = "other_database";
    assert.throws(() => capture(directory, { sql: () => jsonSqlOutput(wrongDatabase) }), /other_database/);
    assert.throws(() => capture(directory, { sql: () => jsonSqlOutput(mockState()) }), /actual historical phase/);
    const incomplete = mockState(true);
    incomplete.catalog.pop(); incomplete.targets[0].schema.tables.pop(); incomplete.targets[0].backup.table_count = 73;
    assert.throws(() => capture(directory, { sql: () => jsonSqlOutput(refreshMockDigests(incomplete)) }), /reviewed historical phase/);
    assert(!existsSync(path.join(directory, "source.json")));
  });

  run("proofs bind actual sealed bytes, payload, source script and source database", () => {
    const missing = fixture();
    assert.throws(() => prepare(missing, { proofs: [] }), /independent pre-V125 source proof/);
    assert.throws(() => prepare(missing, { backupIds: [otherBackupId], authorization: { ...authorization(), backupIds: [otherBackupId] } }), /registration missing or duplicated/);
    assert.throws(() => prepare(missing, { proofs: [missing.proof, missing.proof] }), /exactly one independent source/);
    const bytes = fixture();
    const changedBytes = clone(bytes.proof.proof); changedBytes.capturedAt = "2026-01-02T00:00:00.000Z";
    writeFileSync(bytes.proof.filePath, `${canonicalLegacyBackupJson(changedBytes)}\n`);
    assert.throws(() => prepare(bytes), /source proof file drift/);
    const nonCanonical = fixture();
    appendFileSync(nonCanonical.proof.filePath, " ");
    assert.throws(() => prepare(nonCanonical), /canonical single JSON/);
    const payload = fixture();
    payload.proof.proof.origin.runId = "ffffffffffff";
    assert.throws(() => prepare(payload), /source proof payload drift/);
    for (const [change, expected] of [
      [(proof) => { proof.origin.sourceSha256 = "0".repeat(64); }, /reviewed current content/],
      [(proof) => { proof.state.database.name = "jdy_erp"; }, /source actual database identity/],
      [(proof) => { proof.origin.sourceScript = "scripts/unknown-fixture.mjs"; }, /unknown source provenance/],
      [(proof) => { proof.state.catalog = []; proof.state.targets[0].schema.tables = []; proof.state.targets[0].backup.table_count = 0; }, /reviewed historical phase/],
      [(proof) => { proof.state.catalog[1].table_name = proof.state.catalog[0].table_name; }, /duplicate source catalog name/]
    ]) {
      const f = fixture();
      f.proof = resealProof(f.proof, change);
      assert.throws(() => prepare(f), expected);
    }
  });

  run("unknown old shapes, damaged current backups and provenance drift are rejected", () => {
    const changes = [
      ["database instance", (state) => { state.database.systemIdentifier = "other-instance"; }, /database\/instance identity drift/],
      ["database OID", (state) => { state.database.oid = "99999"; }, /database\/instance identity drift/],
      ["schema OID", (state) => { state.targets[0].schema.oid = "99999"; }, /schema identity drift/],
      ["backup registration", (state) => { state.targets[0].backup.attachment_prefix = "foreign/"; }, /registration attachment_prefix drift/],
      ["historical history prefix", (state) => { state.history[0].checksum++; }, /historical migration prefix drift/],
      ["missing old table", (state) => { state.targets[0].schema.tables.pop(); }, /complete old 90-table/],
      ["partial return pair", (state) => { state.targets[0].schema.tables.push(table(addedTables[0], 101)); }, /complete old 90-table/],
      ["damaged current registration", (state) => { state.targets[0].backup.table_count = 92; }, /current 92-table backup/],
      ["non-table object", (state) => { state.targets[0].schema.tables[0].kind = "v"; }, /non-table objects/],
      ["column type", (state) => { state.targets[0].schema.tables[0].columns[0].typeOid = "25"; }, /unknown legacy table column shape/],
      ["live schema overlap", (state) => { state.accounts[0].schema_name = backupSchema; }, /overlaps a live or system schema/],
      ["normalized live schema overlap", (state) => { state.accounts[0].schema_name = `  ${backupSchema.toUpperCase()}  `; }, /overlaps a live or system schema/],
      ["unknown head", (state) => { state.history.push({ ...clone(state.history.at(-1)), version: "129", script: "V129__unknown.sql", installed_rank: state.history.at(-1).installed_rank + 1 }); }, /ordered suffix/],
      ["failed current migration", (state) => { state.history.at(-1).success = false; }, /current history has failure/]
    ];
    for (const [label, change, expected] of changes) {
      const f = fixture(); change(f.current); refreshMockDigests(f.current);
      assert.throws(() => prepare(f), expected, label);
      assert(!existsSync(f.pendingPath)); assert(!existsSync(f.receiptPath));
    }
    const missingTemplateDigest = fixture();
    delete missingTemplateDigest.current.templatesDigest;
    assert.throws(() => prepare(missingTemplateDigest), /missing templatesDigest/);
  });

  run("CTAS visible column order tolerates dropped attribute gaps but rejects reordering", () => {
    const f = fixture();
    f.current.targets[0].schema.tables[0].columns.push({ ...column(), name: "remark", position: 2, typeOid: "25" });
    f.current.templates[0].columns.push({ ...column(), name: "remark", position: 3, typeOid: "25" });
    refreshMockDigests(f.current);
    assert.equal(prepare(f).before.targets[0].schemaDigest, f.current.targets[0].schema.digest);
    f.current.targets[0].schema.tables[0].columns.reverse();
    refreshMockDigests(f.current);
    assert.throws(() => prepare(f), /unknown legacy table column shape/);
  });

  run("apply rejects altered authorization/source binding even after public digest recomputation", () => {
    const changes = [
      [(manifest) => { manifest.authorization.kind = "automatic-scan"; }, /authorized fixture identity/],
      [(manifest) => { manifest.authorization.runId = "ffffffffffff"; }, /authorization\/source run mismatch/],
      [(manifest) => { manifest.authorization.backupIds = [otherBackupId]; }, /authorization must name exactly/],
      [(manifest) => { manifest.sourceByBackup[0].sourceSha256 = "0".repeat(64); }, /per-backup source binding/],
      [(manifest) => { manifest.sourceByBackup[0].backupId = otherBackupId; }, /per-backup source binding/],
      [(manifest) => { manifest.sourceByBackup = []; }, /per-backup source binding/]
    ];
    for (const [change, expected] of changes) {
      const f = fixture();
      const manifest = resealManifest(f.manifest, change);
      const runtime = mockSql(f.current, f.pendingPath);
      rejectBeforeMutation(f, runtime, { manifest }, expected);
      assert.equal(runtime.statements.length, 0, "authorization rejection must precede SQL inspection too");
    }
    const f = fixture();
    const invalidDigest = clone(f.manifest); invalidDigest.sha256 = "0".repeat(64);
    rejectBeforeMutation(f, mockSql(f.current, f.pendingPath), { manifest: invalidDigest }, /allowlist digest mismatch/);
  });

  run("apply requires maintenance exclusivity and the approved data/template snapshot", () => {
    const noWindow = fixture();
    const untouched = mockSql(noWindow.current, noWindow.pendingPath);
    rejectBeforeMutation(noWindow, untouched, { maintenanceWindow: false }, /exclusive maintenance window/);
    assert.equal(untouched.statements.length, 0);
    const changes = [
      [(state) => { state.clientBackends = [{ pid: 123, applicationName: "foreign-client", state: "idle" }]; }, /another database client/],
      [(state) => { state.targets[0].schema.tables[0].data = { rowCount: "1", dataSha256: sha256("foreign row") }; }, /explicitly approved snapshot/],
      [(state) => { state.targets[0].schema.tables[0].owner = "11"; }, /explicitly approved snapshot/],
      [(state) => { state.templates.find((row) => row.name === addedTables[0]).columns[0].typeOid = "25"; }, /explicitly approved snapshot/],
      [(state) => { state.accounts[0].name = "Changed account"; }, /explicitly approved snapshot/]
    ];
    for (const [change, expected] of changes) {
      const f = fixture(); const state = clone(f.current); change(state); refreshMockDigests(state);
      rejectBeforeMutation(f, mockSql(state, f.pendingPath), {}, expected);
    }
  });

  run("repeat requires the saved receipt and exact repaired state, never just 92 tables", () => {
    const f = fixture(); const runtime = mockSql(f.current, f.pendingPath); const receipt = apply(f, runtime);
    const changedCaller = clone(receipt); changedCaller.after[0].schemaDigest = "0".repeat(64);
    assert.throws(() => apply(f, runtime, { receipt: changedCaller }), /recorded success receipt required/);
    assert.throws(() => apply(f, runtime), /complete old 90-table/);
    const changedState = runtime.state;
    changedState.targets[0].schema.tables[0].data.dataSha256 = sha256("post-repair change");
    runtime.setState(refreshMockDigests(changedState));
    assert.throws(() => apply(f, runtime, { receipt }), /exact recorded state/);
    assert.equal(runtime.transactions.length, 1);
    const noRecorded = fixture(); const after = mockRepairedState(noRecorded.current);
    rejectBeforeMutation(noRecorded, mockSql(after, noRecorded.pendingPath), { receipt, receiptPath: path.join(noRecorded.directory, "absent.json") }, /ENOENT/);
  });

  run("exclusive file writes and transaction failure never fabricate durable success", () => {
    const pending = fixture();
    writeFileSync(pending.pendingPath, "existing pending evidence", { flag: "wx", mode: 0o600 });
    const pendingRuntime = mockSql(pending.current, pending.pendingPath);
    assert.throws(() => apply(pending, pendingRuntime), /EEXIST/);
    assert.equal(pendingRuntime.transactions.length, 0);
    assert.equal(readFileSync(pending.pendingPath, "utf8"), "existing pending evidence");
    assert(!existsSync(pending.receiptPath));

    const failed = fixture();
    const failedRuntime = mockSql(failed.current, failed.pendingPath, { transactionError: "mock SQL transaction rejected" });
    assert.throws(() => apply(failed, failedRuntime), /mock SQL transaction rejected/);
    assert.equal(failedRuntime.transactions.length, 1); assert.equal(failedRuntime.commits, 0);
    assert(existsSync(failed.pendingPath)); assert(!existsSync(failed.receiptPath));
    assert.equal(JSON.parse(readFileSync(failed.pendingPath, "utf8")).state, "prepared-not-proof-of-commit");

    const lostResponse = fixture();
    const lostRuntime = mockSql(lostResponse.current, lostResponse.pendingPath, { responseError: "mock response lost after commit" });
    assert.throws(() => apply(lostResponse, lostRuntime), /no recorded success.*Preserve pending evidence.*does not prove rollback.*mock response lost after commit/);
    assert.equal(lostRuntime.commits, 1); assert(existsSync(lostResponse.pendingPath)); assert(!existsSync(lostResponse.receiptPath));

    const existingReceipt = fixture();
    writeFileSync(existingReceipt.receiptPath, "existing receipt: preserve", { flag: "wx", mode: 0o600 });
    const existingRuntime = mockSql(existingReceipt.current, existingReceipt.pendingPath);
    assert.throws(() => apply(existingReceipt, existingRuntime), /success receipt path already exists/);
    assert.equal(existingRuntime.transactions.length, 0);
    assert(!existsSync(existingReceipt.pendingPath));
    assert.equal(readFileSync(existingReceipt.receiptPath, "utf8"), "existing receipt: preserve");

    const receiptFailure = fixture();
    const committedRuntime = mockSql(receiptFailure.current, receiptFailure.pendingPath, {
      afterMockCommit: () => writeFileSync(receiptFailure.receiptPath, "foreign receipt: preserve", { flag: "wx", mode: 0o600 })
    });
    assert.throws(() => apply(receiptFailure, committedRuntime), /Database transaction committed; success receipt could not be saved.*Preserve pending evidence.*do not infer success from 92 tables/);
    assert.equal(committedRuntime.commits, 1, "only the mock has acknowledged commit; file persistence is a separate outcome");
    assert.equal(readFileSync(receiptFailure.receiptPath, "utf8"), "foreign receipt: preserve");
    assert(existsSync(receiptFailure.pendingPath));
    assert.throws(() => apply(receiptFailure, committedRuntime), /complete old 90-table/);
    assert.equal(committedRuntime.transactions.length, 1);
  });
  report.ok = true;
} catch (error) {
  report.error = error.stack || String(error);
  process.exitCode = 1;
} finally {
  rmSync(temporaryRoot, { recursive: true, force: true });
  report.temporaryFilesRemoved = !existsSync(temporaryRoot);
  console.log(JSON.stringify(report, null, 2));
}
