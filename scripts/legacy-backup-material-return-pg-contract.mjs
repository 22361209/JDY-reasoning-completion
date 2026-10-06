#!/usr/bin/env node

import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdir, open, readFile, writeFile } from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { currentMigrationHead, assertPublishedMigrationHistory } from "./helpers/current-migration-head.mjs";
import { registerRegressionProcessTree, regressionProcessTreeIsAlive, signalRegressionProcessTree } from "./helpers/regression-process-tree.mjs";
import {
  captureLegacyBackupProof, inspectLegacyBackups, assertLegacyBackupReviewedHistory,
  prepareLegacyBackupAllowlist, applyLegacyBackupCompatibility
} from "./helpers/legacy-backup-material-return-compatibility.mjs";

const root = path.resolve(import.meta.dirname, "..");
const token = randomBytes(6).toString("hex");
const database = `jdy_a209r5_contract_${token}`;
const container = process.env.JDY_POSTGRES_CONTAINER;
const redisContainer = process.env.JDY_REDIS_CONTAINER;
const user = process.env.JDY_DATABASE_USER || "jdy";
const password = process.env.JDY_DATABASE_PASSWORD || "jdy_dev";
const migrationDir = path.join(root, "backend/src/main/resources/db/migration");
const directory = path.join(root, "verification/a209-r5", `contract-${token}`);
const resultPath = path.join(directory, "result.json");
const redisNamespace = `jdy:a209r5:contract:${token}`;
const passwordResetPrefix = `jdy:a209r5:{contract-${token}}:password-reset`;
const createdDatabases = new Set();
const processes = [];
const candidates = [randomUUID(), randomUUID()].sort().map((id, index) => ({
  id, schema: `bk_a209r5_${token}_${index === 0 ? "a" : "b"}`,
  name: `BK-A209R5-${token}-${index === 0 ? "A" : "B"}`
}));
const additionalFixtures = [
  ["normal92", null], ["damaged92", null], ["false_old90", null],
  ["sparse6", ["ap_payable", "document_number_sequence", "purchase_in", "purchase_return", "production_completion", "inv_stock_txn"]],
  ["sparse3", ["purchase_in", "purchase_return", "ap_payable"]],
  ["sparse4", ["purchase_in", "purchase_return", "ap_payable", "production_completion_line"]]
].map(([label, tables]) => ({ id: randomUUID(), schema: `bk_a209r5_${token}_${label}`, name: `BK-A209R5-${token}-${label}`, label, tables }));
const allBackupIds = [...candidates, ...additionalFixtures].map((entry) => entry.id);
const sourceCustomer = { id: randomUUID(), code: `A209R5-${token}`, name: `A209R5 historical customer ${token}` };
const sourceLogId = randomUUID();
const liveSchema = `tenant_a209r5_${token}`;
const liveAccountId = randomUUID();
const result = {
  ok: false, runId: token, startedAt: new Date().toISOString(), sourceScript: "scripts/legacy-backup-material-return-pg-contract.mjs",
  runtime: { database, redisNamespace, passwordResetPrefix, container, redisContainer },
  fixtures: [...candidates, ...additionalFixtures], migrations: [], cases: [],
  cleanup: { ok: false, errors: [], processStates: [], databaseResidue: null, redisKeysRemaining: null }
};
let migrationHead;
let primaryError = null;
let signalBeingHandled = null;
let cleanupPromise = null;
let resultWritePromise = Promise.resolve();
let redisClaimed = false;

function redact(value) {
  return String(value).replaceAll(password, "[REDACTED]");
}
function errorText(error) { return redact(error instanceof Error ? error.stack || error.message : String(error)); }
function literal(value) { return `'${String(value).replaceAll("'", "''")}'`; }
function identifier(value) {
  assert.match(value, /^[a-z][a-z0-9_]{0,62}$/);
  return `"${value}"`;
}
function digest(value) { return createHash("sha256").update(JSON.stringify(value)).digest("hex"); }
function byteDigest(value) { return createHash("sha256").update(value).digest("hex"); }
function ensureRunning() { assert(!signalBeingHandled, `interrupted by ${signalBeingHandled}`); }
function safeDatabase(value) {
  assert.match(value, /^jdy_a209r5_contract_[0-9a-f]{12}$/);
  assert.equal(value, database, "database must be the exact run-owned contract database");
  return value;
}
function executeSql(target, statement, { duringCleanup = false } = {}) {
  if (!duringCleanup) ensureRunning();
  assert(target === "postgres" || (createdDatabases.has(target) && safeDatabase(target)));
  assert(Buffer.byteLength(statement) <= 96 * 1024, "SQL payload exceeded the explicit 96 KiB single-argument bound");
  return execFileSync("docker", ["exec", container, "psql", "-X", "-v", "ON_ERROR_STOP=1", "-U", user, "-d", target, "-tAq", "-c", statement], {
    encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"]
  }).trim();
}
function sql(statement) { return executeSql(database, statement); }
function json(statement) { return JSON.parse(sql(statement).split(/\r?\n/).filter(Boolean).at(-1)); }
function createDatabase() {
  ensureRunning();
  execFileSync("docker", ["exec", container, "createdb", "-U", user, "-O", user, safeDatabase(database)], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  createdDatabases.add(database);
}
function persistResult() {
  resultWritePromise = resultWritePromise.catch((error) => {
    recordCleanupError("previous result persistence", error);
    result.ok = false;
  }).then(async () => {
    result.runtime.createdDatabases = [...createdDatabases];
    await writeFile(resultPath, `${redact(JSON.stringify(result, null, 2))}\n`, { mode: 0o600 });
  });
  return resultWritePromise;
}
function history() {
  return json(`SELECT COALESCE(jsonb_agg(jsonb_build_object('installed_rank',installed_rank,'version',version,'script',script,'type',type,'checksum',checksum,'success',success) ORDER BY installed_rank),'[]'::jsonb)::text FROM public.flyway_schema_history`);
}
function migrate123() {
  ensureRunning();
  execFileSync("./scripts/backend-test.sh", [
    "org.flywaydb:flyway-maven-plugin:11.7.2:migrate",
    `-Dflyway.url=jdbc:postgresql://127.0.0.1:5432/${safeDatabase(database)}`,
    `-Dflyway.user=${user}`, `-Dflyway.password=${password}`,
    `-Dflyway.locations=filesystem:${migrationDir}`, "-Dflyway.target=123"
  ], { cwd: root, encoding: "utf8", maxBuffer: 40 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
  const rows = history();
  assert.equal(rows.at(-1)?.version, "123");
  assert(rows.every((entry) => entry.success && entry.type === "SQL"));
  assert.deepEqual(rows.map((entry) => entry.script), migrationHead.sqlSourceScripts.filter((name) => Number(name.match(/^V(\d+)__/)[1]) <= 123));
  result.migrations.push({ target: "123", driver: "historical filesystem SQL", history: rows });
}

async function reserveHttpPort() {
  const server = http.createServer();
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  assert(port > 0 && ![8080, 5173, 28080, 25173].includes(port));
  return port;
}
async function startBackend() {
  ensureRunning();
  assert(createdDatabases.has(database) && redisClaimed);
  const port = await reserveHttpPort();
  ensureRunning();
  const logPath = path.join(directory, `backend-${processes.length + 1}.log`);
  const logFile = await open(logPath, "wx", 0o600);
  if (signalBeingHandled) { await logFile.close(); ensureRunning(); }
  const env = {
    ...process.env, JAVA_HOME: process.env.JAVA_HOME || "/opt/homebrew/opt/openjdk@21",
    JDY_SERVER_PORT: String(port), JDY_DB_URL: `jdbc:postgresql://127.0.0.1:5432/${database}`,
    JDY_DB_USERNAME: user, JDY_DB_PASSWORD: password,
    JDY_REDIS_HOST: "127.0.0.1", JDY_REDIS_PORT: "6379",
    SPRING_FLYWAY_LOCATIONS: "classpath:db/migration", SPRING_SESSION_REDIS_NAMESPACE: redisNamespace,
    JDY_PASSWORD_RESET_REDIS_KEY_PREFIX: passwordResetPrefix,
    JDY_PASSWORD_RESET_CLEANUP_FIXED_DELAY_MS: "3600000", JDY_PASSWORD_RESET_CLEANUP_INITIAL_DELAY_MS: "3600000",
    JDY_MASTER_DATA_IMPORT_CLEANUP_INITIAL_DELAY_MS: "3600000"
  };
  delete env.SPRING_APPLICATION_JSON;
  delete env.SPRING_PROFILES_DEFAULT;
  delete env.SPRING_PROFILES_INCLUDE;
  const child = spawn("./mvnw", ["spring-boot:run"], { cwd: path.join(root, "backend"), env, detached: false, stdio: ["ignore", logFile.fd, logFile.fd] });
  const entry = { name: `a209r5-${token}`, child, port, logPath, baseUrl: `http://127.0.0.1:${port}`, stopped: false, spawnError: null };
  processes.push(entry);
  child.once("error", (error) => { entry.spawnError = error; });
  try { registerRegressionProcessTree(entry); } finally { await logFile.close(); }
  await persistResult();
  for (let attempt = 0; attempt < 240; attempt += 1) {
    ensureRunning();
    if (entry.spawnError) throw entry.spawnError;
    if (child.exitCode != null) throw new Error(`isolated backend exited: ${(await readFile(logPath, "utf8")).slice(-10000)}`);
    let healthy = false;
    try { healthy = (await fetch(`${entry.baseUrl}/api/system/health`, { signal: AbortSignal.timeout(1000) })).ok; } catch { /* Startup is pending. */ }
    if (healthy) { ensureRunning(); return entry; }
    await sleep(500);
  }
  throw new Error(`isolated backend health timeout: ${(await readFile(logPath, "utf8")).slice(-10000)}`);
}
async function stopBackend(entry) {
  if (entry.stopPromise) return entry.stopPromise;
  entry.stopPromise = (async () => {
    if (!regressionProcessTreeIsAlive(entry)) { entry.stopped = true; return; }
    signalRegressionProcessTree(entry, "SIGTERM");
    let deadline = Date.now() + 8000;
    while (regressionProcessTreeIsAlive(entry) && Date.now() < deadline) await sleep(100);
    if (regressionProcessTreeIsAlive(entry)) {
      entry.forcedKill = true;
      signalRegressionProcessTree(entry, "SIGKILL");
      deadline = Date.now() + 3000;
      while (regressionProcessTreeIsAlive(entry) && Date.now() < deadline) await sleep(100);
    }
    assert(!regressionProcessTreeIsAlive(entry), "owned backend failed to close");
    entry.stopped = true;
  })();
  return entry.stopPromise;
}
function recordCleanupError(action, error) {
  const message = `${action}: ${errorText(error)}`;
  if (!result.cleanup.errors.includes(message)) result.cleanup.errors.push(message);
}
function observeProcesses() {
  result.cleanup.processStates = processes.map((entry) => {
    let alive = null;
    try { alive = regressionProcessTreeIsAlive(entry); } catch (error) {
      entry.unproven = true;
      recordCleanupError(`inspect ${entry.name}`, error);
    }
    return { name: entry.name, pid: entry.child?.pid ?? null, port: entry.port, log: path.relative(root, entry.logPath), status: entry.unproven ? "unproven" : alive ? "running" : "closed" };
  });
  return result.cleanup.processStates.every((entry) => entry.status === "closed");
}
function requireClosedProcesses() { assert(observeProcesses(), "owned process closure must be proven before database/Redis mutation"); }
function exitLastResort() {
  for (const entry of processes) {
    try {
      if (!regressionProcessTreeIsAlive(entry)) continue;
    } catch (error) { entry.unproven = true; recordCleanupError("exit identity", error); continue; }
    try { signalRegressionProcessTree(entry, "SIGKILL"); entry.forcedKill = true; } catch (error) { recordCleanupError("exit force", error); }
  }
}
function redisKeys() {
  const keys = new Set();
  for (const prefix of [redisNamespace, passwordResetPrefix]) {
    const output = execFileSync("docker", ["exec", redisContainer, "redis-cli", "--raw", "--scan", "--pattern", `${prefix}:*`], { encoding: "utf8" }).trim();
    for (const key of output ? output.split(/\r?\n/) : []) { assert(key.startsWith(`${prefix}:`)); keys.add(key); }
  }
  return [...keys].sort();
}
function assertNoOtherClients(duringCleanup = false) {
  requireClosedProcesses();
  const clients = JSON.parse(executeSql(database, `SELECT COALESCE(jsonb_agg(jsonb_build_object('pid',pid,'applicationName',application_name,'state',state) ORDER BY pid),'[]'::jsonb)::text FROM pg_stat_activity WHERE datname=current_database() AND backend_type='client backend' AND pid<>pg_backend_pid()`, { duringCleanup }));
  assert.deepEqual(clients, [], "compatibility requires an exclusive maintenance window without other database clients");
}
function cleanup() {
  if (cleanupPromise) return cleanupPromise;
  cleanupPromise = (async () => {
    try {
      for (const entry of processes) {
        try { await stopBackend(entry); } catch (error) { entry.unproven = true; recordCleanupError("stop backend", error); }
      }
      exitLastResort();
      if (!observeProcesses() || result.cleanup.errors.length) throw new Error("retain resources: owned processes did not close cleanly");
      if (createdDatabases.has(database)) assertNoOtherClients(true);
      if (redisClaimed) {
        for (const key of redisKeys()) {
          requireClosedProcesses();
          execFileSync("docker", ["exec", redisContainer, "redis-cli", "DEL", key], { encoding: "utf8" });
        }
        result.cleanup.redisKeysRemaining = redisKeys().length;
        assert.equal(result.cleanup.redisKeysRemaining, 0);
      }
      if (createdDatabases.has(database)) {
        requireClosedProcesses();
        assertNoOtherClients(true);
        execFileSync("docker", ["exec", container, "dropdb", "-U", user, "--if-exists", "--force", safeDatabase(database)], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
      }
    } catch (error) {
      recordCleanupError("cleanup", error);
      result.cleanup.retainedResources = { databases: [...createdDatabases], redisNamespace, passwordResetPrefix, directory };
    } finally {
      try {
        result.cleanup.databaseResidue = JSON.parse(executeSql("postgres", `SELECT COALESCE(jsonb_agg(datname),'[]'::jsonb)::text FROM pg_database WHERE datname=${literal(safeDatabase(database))}`, { duringCleanup: true }));
        assert.deepEqual(result.cleanup.databaseResidue, []);
      } catch (error) { recordCleanupError("database residue", error); }
      const closed = observeProcesses();
      result.cleanup.ok = !result.cleanup.errors.length && closed && result.cleanup.databaseResidue?.length === 0 && (!redisClaimed || result.cleanup.redisKeysRemaining === 0);
    }
  })();
  return cleanupPromise;
}
async function finalizeResult() {
  try { await cleanup(); } catch (error) { recordCleanupError("unexpected cleanup", error); }
  finally {
    result.ok = result.ok && !primaryError && !signalBeingHandled && result.cleanup.ok;
    if (primaryError) result.error = errorText(primaryError);
    result.completedAt = new Date().toISOString();
    try { await persistResult(); } finally {
      for (const [signal, handler] of signalHandlers) process.removeListener(signal, handler);
      process.removeListener("exit", exitLastResort);
    }
  }
}
const signalHandlers = new Map();
const signalExitCodes = new Map([["SIGINT", 130], ["SIGTERM", 143], ["SIGHUP", 129]]);

// Fixture construction and acceptance matrix follow below. No database is
// reachable until the explicit A207-only runtime preconditions have passed.

function createBackup(entry, expectedCount, selectedTables = null) {
  const predicate = selectedTables ? `WHERE table_name IN (${selectedTables.map(literal).join(",")})` : "";
  sql(`DO $backup$
    DECLARE managed record; copied_rows bigint:=0; table_rows bigint; table_total integer:=0; account_row record; admin_id uuid;
    BEGIN
      SELECT * INTO STRICT account_row FROM public.sys_account_set WHERE code='BLD-TEST';
      SELECT id INTO STRICT admin_id FROM public.sys_user WHERE username='admin';
      CREATE SCHEMA ${identifier(entry.schema)};
      FOR managed IN SELECT table_name FROM public.sys_tenant_managed_table ${predicate} ORDER BY restore_order,table_name LOOP
        EXECUTE format('CREATE TABLE %I.%I AS TABLE public.%I',${literal(entry.schema)},managed.table_name,managed.table_name);
        EXECUTE format('SELECT count(*) FROM %I.%I',${literal(entry.schema)},managed.table_name) INTO table_rows;
        copied_rows:=copied_rows+table_rows; table_total:=table_total+1;
      END LOOP;
      IF table_total<>${expectedCount} THEN RAISE EXCEPTION 'A209R5 fixture table count mismatch'; END IF;
      INSERT INTO public.sys_account_set_backup(id,account_set_id,account_set_code,account_set_name,backup_name,backup_schema_name,attachment_prefix,table_count,row_count,created_by)
      VALUES(${literal(entry.id)}::uuid,account_row.id,account_row.code,account_row.name,${literal(entry.name)},${literal(entry.schema)},account_row.attachment_prefix,table_total,copied_rows,admin_id);
    END $backup$;`);
}

function seedHistoricalBackups() {
  assert.equal(history().at(-1)?.version, "123");
  assert.equal(Number(sql("SELECT count(*) FROM public.sys_tenant_managed_table")), 90);
  sql(`BEGIN;
    INSERT INTO public.md_customer(id,code,name) VALUES(${literal(sourceCustomer.id)}::uuid,${literal(sourceCustomer.code)},${literal(sourceCustomer.name)});
    INSERT INTO public.sys_operation_log(id,module_code,action_code,target_type,target_id,success,actor_type,target_no,account_set_code)
    VALUES(${literal(sourceLogId)}::uuid,'A209R5','LEGACY_FIXTURE','md_customer',${literal(sourceCustomer.id)}::uuid,TRUE,'SYSTEM',${literal(sourceCustomer.code)},'platform');
    COMMIT;`);
  for (const entry of candidates) createBackup(entry, 90);
  // Existing defaults/NOT NULL belong to the frozen old backup and must survive.
  sql(`ALTER TABLE ${identifier(candidates[0].schema)}.md_customer ALTER COLUMN code SET NOT NULL;
    ALTER TABLE ${identifier(candidates[0].schema)}.md_customer ALTER COLUMN remark SET DEFAULT 'A209R5 preserved old default';`);
}

function seedUnselectedBackups() {
  const managed = json("SELECT jsonb_agg(table_name ORDER BY restore_order,table_name)::text FROM public.sys_tenant_managed_table");
  assert.equal(managed.length, 92);
  sql(`BEGIN;
    INSERT INTO public.sys_account_set(id,code,name,database_name,schema_name,initialized,enabled)
      VALUES(${literal(liveAccountId)}::uuid,${literal('A209R5-LIVE-' + token)},'A209R5 protected live tenant',${literal(database)},${literal(liveSchema)},FALSE,FALSE);
    SELECT public.jdy_sync_tenant_schema(${literal(liveSchema)},TRUE);
    COMMIT;`);
  for (const entry of additionalFixtures) {
    const tables = entry.label === "false_old90" ? managed.filter((name) => !name.startsWith("production_material_return")) : entry.tables;
    createBackup(entry, tables?.length ?? 92, tables);
  }
  const damaged = additionalFixtures.find((entry) => entry.label === "damaged92");
  sql(`DROP TABLE ${identifier(damaged.schema)}.production_material_return_line;
    DROP TABLE ${identifier(damaged.schema)}.production_material_return;
    UPDATE public.sys_account_set_backup SET created_at='2020-01-01T00:00:00Z' WHERE id=${literal(additionalFixtures.find((entry) => entry.label === "false_old90").id)}::uuid;`);
  const normal = additionalFixtures.find((entry) => entry.label === "normal92");
  const returnId = randomUUID();
  const issueId = randomUUID();
  const lineId = randomUUID();
  const productId = randomUUID();
  const warehouseId = randomUUID();
  // This is a data-only backup fixture, not a live posting. Keep a nonempty
  // return pair so an overbroad repair cannot erase pre-existing return facts.
  sql(`INSERT INTO ${identifier(normal.schema)}.production_material_return
      (id,bill_no,bill_date,source_issue_id,remark,status,close_status,frozen_status,version,created_at,updated_at)
    VALUES(${literal(returnId)}::uuid,${literal('A209R5-RETURN-' + token)},CURRENT_DATE,${literal(issueId)}::uuid,'preserve nonempty current backup','DRAFT','OPEN','NORMAL',0,now(),now());
    INSERT INTO ${identifier(normal.schema)}.production_material_return_line
      (id,return_id,line_no,source_issue_line_id,source_line_no,product_id,warehouse_id,product_code_snapshot,product_name_snapshot,product_unit_snapshot,warehouse_code_snapshot,issue_qty_snapshot,qty,unit_price,amount)
    VALUES(${literal(randomUUID())}::uuid,${literal(returnId)}::uuid,1,${literal(lineId)}::uuid,1,${literal(productId)}::uuid,${literal(warehouseId)}::uuid,'A209R5-P','A209R5 preserved product','PCS','A209R5-W',2,1,3,3);
    UPDATE public.sys_account_set_backup SET row_count=row_count+2 WHERE id=${literal(normal.id)}::uuid;`);
}

function schemaSnapshot(schemaName) {
  identifier(schemaName);
  return json(`CREATE OR REPLACE FUNCTION pg_temp.a209r5_schema_snapshot(schema_name text) RETURNS jsonb LANGUAGE plpgsql AS $snapshot$
    DECLARE relation record; row_data jsonb; items jsonb:='[]';
    BEGIN
      FOR relation IN SELECT c.oid,c.relname,c.relkind,c.relowner,c.relacl,c.reloptions,c.relrowsecurity,c.relforcerowsecurity,c.relpersistence
        FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=schema_name AND c.relkind IN ('r','p') ORDER BY c.relname COLLATE "C"
      LOOP
        EXECUTE format('SELECT jsonb_build_object(''count'',count(*)::text,''sha256'',encode(sha256(convert_to(coalesce(string_agg(to_jsonb(r)::text,E''\\n'' ORDER BY to_jsonb(r)::text COLLATE "C"),''''),''UTF8'')),''hex'')) FROM %I.%I r',schema_name,relation.relname) INTO row_data;
        items:=items||jsonb_build_array(jsonb_build_object(
          'relation',to_jsonb(relation),'data',row_data,
          'columns',(SELECT jsonb_agg(jsonb_build_object('name',a.attname,'position',a.attnum,'type',a.atttypid,'mod',a.atttypmod,'notNull',a.attnotnull,'default',pg_get_expr(d.adbin,d.adrelid),'collation',a.attcollation,'identity',a.attidentity,'generated',a.attgenerated) ORDER BY a.attnum) FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum WHERE a.attrelid=relation.oid AND a.attnum>0 AND NOT a.attisdropped),
          'constraints',(SELECT COALESCE(jsonb_agg(to_jsonb(c) ORDER BY c.oid),'[]') FROM pg_constraint c WHERE c.conrelid=relation.oid),
          'indexes',(SELECT COALESCE(jsonb_agg(to_jsonb(i) ORDER BY i.indexrelid),'[]') FROM pg_index i WHERE i.indrelid=relation.oid),
          'triggers',(SELECT COALESCE(jsonb_agg(to_jsonb(t) ORDER BY t.oid),'[]') FROM pg_trigger t WHERE t.tgrelid=relation.oid)
        ));
      END LOOP;
      RETURN items;
    END $snapshot$;
    SELECT pg_temp.a209r5_schema_snapshot(${literal(schemaName)})::text;`);
}

function protectedSnapshot() {
  assertNoOtherClients();
  const state = inspectLegacyBackups({ sql, backupIds: allBackupIds });
  assert.equal(state.targets.length, allBackupIds.length);
  return {
    database: state.database, historyDigest: state.historyDigest, catalogDigest: state.catalogDigest,
    accountRegistryDigest: state.accountRegistryDigest, templatesDigest: state.templatesDigest, templates: state.templates,
    targets: state.targets, public: schemaSnapshot("public"), live: schemaSnapshot(liveSchema)
  };
}
function casePaths(label) {
  assert.match(label, /^[a-z0-9-]+$/);
  return { pendingPath: path.join(directory, `${label}-pending.json`), receiptPath: path.join(directory, `${label}-receipt.json`) };
}
function applyOptions(label, manifest, proofs) {
  return { sql, manifest, proofs, ...casePaths(label), maintenanceWindow: true };
}
function runCompatibilityCli(args) {
  ensureRunning();
  assert(createdDatabases.has(database));
  requireClosedProcesses();
  const stdout = execFileSync(process.execPath, [path.join(root, "scripts/legacy-backup-material-return-compatibility.mjs"), ...args], {
    cwd: root, env: { ...process.env, JDY_POSTGRES_CONTAINER: container }, encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"]
  });
  const lines = stdout.trim().split(/\r?\n/);
  assert.equal(lines.length, 1, "CLI must return one explicit JSON summary");
  return JSON.parse(lines[0]);
}
async function saveBoundJson(filePath, value) {
  const bytes = Buffer.from(`${JSON.stringify(value, null, 2)}\n`);
  const file = await open(filePath, "wx", 0o600);
  try { await file.writeFile(bytes); await file.sync(); } finally { await file.close(); }
  return { filePath, sha256: byteDigest(bytes) };
}
async function readBoundJson(filePath, expectedSha256) {
  const bytes = await readFile(filePath);
  assert.equal(byteDigest(bytes), expectedSha256, "CLI evidence file differs from its returned byte digest");
  return JSON.parse(bytes.toString("utf8"));
}
function prepare(proofs, backupIds = candidates.map((entry) => entry.id)) {
  return prepareLegacyBackupAllowlist({
    state: inspectLegacyBackups({ sql, backupIds }), proofs, backupIds,
    authorization: { kind: "run-owned-fixture", runId: token, backupIds }
  });
}
async function expectRejected(label, action, expectedMessage = null) {
  ensureRunning();
  const before = protectedSnapshot();
  let rejection = null;
  try { action(); } catch (error) { rejection = error; }
  assert(rejection, `${label} must reject`);
  if (expectedMessage) assert.match(errorText(rejection), expectedMessage, `${label} must fail at its intended boundary`);
  const after = protectedSnapshot();
  assert.deepEqual(after, before, `${label} changed database state despite rejection`);
  result.cases.push({ label, ok: true, rejected: true, error: errorText(rejection), beforeSha256: digest(before), afterSha256: digest(after),
    preservedTargets: before.targets.map((target) => ({ backupId: target.backup.id, tableCount: target.schema.tables.length, schemaDigest: target.schema.digest })) });
  await persistResult();
}
async function withMutation(label, change, restore, action, expectedMessage = null) {
  const original = protectedSnapshot();
  sql(change);
  try { await expectRejected(label, action, expectedMessage); }
  finally { sql(restore); }
  assert.deepEqual(protectedSnapshot(), original, `${label} fixture rollback failed to restore the exact baseline`);
}

function installRollbackTrigger() {
  const first = identifier(candidates[0].schema);
  const second = identifier(candidates[1].schema);
  sql(`CREATE FUNCTION public.a209r5_fail_second_ctas() RETURNS event_trigger LANGUAGE plpgsql AS $trigger$
    DECLARE command record;
    BEGIN
      FOR command IN SELECT * FROM pg_event_trigger_ddl_commands() LOOP
        IF command.classid='pg_class'::regclass
           AND command.objid=to_regclass(${literal(second + '.production_material_return')})
           AND to_regclass(${literal(first + '.production_material_return')}) IS NOT NULL
           AND to_regclass(${literal(first + '.production_material_return_line')}) IS NOT NULL THEN
          RAISE EXCEPTION 'A209R5 deliberate second-target CTAS failure after the first target pair exists';
        END IF;
      END LOOP;
    END $trigger$;
    CREATE EVENT TRIGGER a209r5_second_ctas_guard ON ddl_command_end WHEN TAG IN ('CREATE TABLE AS') EXECUTE FUNCTION public.a209r5_fail_second_ctas();`);
}
function removeRollbackTrigger() {
  sql("DROP EVENT TRIGGER a209r5_second_ctas_guard; DROP FUNCTION public.a209r5_fail_second_ctas()");
}

async function exerciseCompatibility(proofs) {
  const initial = protectedSnapshot();
  if (["129", "130", "131"].includes(migrationHead.version)) {
    const registry = initial.templates.find((table) => table.name === "stock_count").columns.at(-1);
    assert.equal(registry.name, "baseline_registry");
    assert.equal(registry.typeOid, "3802");
    assert.equal(registry.notNull, false);
    assert.equal(registry.default, null);
    for (const entry of candidates) {
      const count = initial.targets.find((target) => target.backup.id === entry.id).schema.tables.find((table) => table.name === "stock_count");
      assert(count && !count.columns.some((column) => column.name === "baseline_registry"), "real pre-V125 count backup must lack V129 metadata");
    }
    result.cases.push({ label: "v129-legacy-count-column-is-absent-and-current-template-nullable", ok: true,
      registryType: "jsonb", backupIds: candidates.map((entry) => entry.id) });
  }
  if (["130", "131"].includes(migrationHead.version)) {
    const basis = initial.templates.find((table) => table.name === "purchase_return").columns.at(-1);
    assert.equal(basis.name, "replenishment_basis");
    assert.equal(basis.typeOid, "3802");
    assert.equal(basis.notNull, false);
    assert.equal(basis.default, null);
    for (const entry of candidates) {
      const returns = initial.targets.find((target) => target.backup.id === entry.id).schema.tables.find((table) => table.name === "purchase_return");
      assert(returns && !returns.columns.some((column) => column.name === "replenishment_basis"), "real pre-V125 purchase return backup must lack V130 metadata");
    }
    result.cases.push({ label: "v130-legacy-return-basis-is-absent-and-current-template-nullable", ok: true,
      basisType: "jsonb", backupIds: candidates.map((entry) => entry.id) });
  }
  result.fixtureShapes = additionalFixtures.map((entry) => {
    const target = initial.targets.find((item) => item.backup.id === entry.id);
    return {
      label: entry.label, backupId: entry.id, registeredTableCount: Number(target.backup.table_count),
      actualTableCount: target.schema.tables.length,
      returnRows: target.schema.tables.filter((table) => table.name.startsWith("production_material_return"))
        .map((table) => ({ name: table.name, rowCount: table.data.rowCount }))
    };
  });
  const shape = (label) => result.fixtureShapes.find((entry) => entry.label === label);
  assert.equal(shape("normal92").actualTableCount, 92);
  assert.deepEqual(shape("normal92").returnRows.map((entry) => entry.rowCount), ["1", "1"]);
  assert.equal(shape("damaged92").registeredTableCount, 92);
  assert.equal(shape("damaged92").actualTableCount, 90);
  for (const count of [6, 3, 4]) assert.equal(shape(`sparse${count}`).actualTableCount, count);
  assert.equal(shape("false_old90").actualTableCount, 90);
  assert.equal(initial.live.length, 92, "registered disabled live tenant must have a full current schema");
  const inspectPath = path.join(directory, "cli-inspect-review.json");
  const inspected = runCompatibilityCli(["inspect", "--database", database, ...allBackupIds.flatMap((id) => ["--backup-id", id]), "--output", inspectPath]);
  assert.equal(inspected.ok, true);
  assert.equal(inspected.executable, false);
  assert.equal(inspected.registeredBackups, allBackupIds.length);
  const review = await readBoundJson(inspectPath, inspected.sha256);
  assert.equal(review.format, "jdy-legacy-backup-review-only-v1");
  assert.equal(review.executable, false);
  assert.equal(review.requiresIndependentOriginProof, true);
  assert.equal(review.state.targets.length, allBackupIds.length);
  assert.deepEqual(review.state.targets, initial.targets);
  assert.deepEqual(review.state.database, initial.database);
  assert.deepEqual(protectedSnapshot(), initial, "CLI inspect must preserve the complete database snapshot");
  result.cases.push({ label: "cli-inspect-is-review-only", ok: true, executable: false, targetCount: allBackupIds.length, filePath: inspectPath, fileSha256: inspected.sha256 });
  const manifest = prepare(proofs);
  const manifestFile = await saveBoundJson(path.join(directory, "approved-run-owned-manifest.json"), manifest);
  result.manifestSha256 = manifest.sha256;
  result.manifestFile = manifestFile;
  const [first, second] = candidates;
  const a = identifier(first.schema);
  const b = identifier(second.schema);
  const ids = candidates.map((entry) => entry.id);
  await expectRejected("no-source-proof", () => prepare([], ids), /source proof/);
  await expectRejected("no-maintenance-window", () => applyLegacyBackupCompatibility({ ...applyOptions("no-maintenance-window", manifest, proofs), maintenanceWindow: false }), /maintenance window/);
  for (const label of ["normal92", "damaged92", "false_old90", "sparse6", "sparse3", "sparse4"]) {
    const fixture = additionalFixtures.find((entry) => entry.label === label);
    await expectRejected(`${label.replaceAll('_', '-')}-not-authorized-legacy`, () => prepare(proofs, [fixture.id]));
  }
  await withMutation("single-missing-table",
    `CREATE TABLE ${a}.production_material_return AS TABLE public.production_material_return WITH NO DATA`,
    `DROP TABLE ${a}.production_material_return`,
    () => applyLegacyBackupCompatibility(applyOptions("single-missing-table", manifest, proofs)));
  await withMutation("extra-missing-table",
    `CREATE SCHEMA ${identifier(first.schema + '_extra')}; ALTER TABLE ${a}.md_customer SET SCHEMA ${identifier(first.schema + '_extra')}`,
    `ALTER TABLE ${identifier(first.schema + '_extra')}.md_customer SET SCHEMA ${a}; DROP SCHEMA ${identifier(first.schema + '_extra')}`,
    () => applyLegacyBackupCompatibility(applyOptions("extra-missing-table", manifest, proofs)));
  await withMutation("return-name-is-view",
    `CREATE VIEW ${a}.production_material_return AS SELECT * FROM public.production_material_return WHERE FALSE`,
    `DROP VIEW ${a}.production_material_return`,
    () => applyLegacyBackupCompatibility(applyOptions("return-name-is-view", manifest, proofs)));
  await withMutation("backup-registration-drift",
    `UPDATE public.sys_account_set_backup SET backup_name=${literal(first.name + '-CHANGED')} WHERE id=${literal(first.id)}::uuid`,
    `UPDATE public.sys_account_set_backup SET backup_name=${literal(first.name)} WHERE id=${literal(first.id)}::uuid`,
    () => applyLegacyBackupCompatibility(applyOptions("backup-registration-drift", manifest, proofs)));
  for (const schemaName of ["public", liveSchema]) {
    const label = schemaName === "public" ? "public-schema-overlap" : "disabled-live-tenant-overlap";
    await withMutation(label,
      `UPDATE public.sys_account_set_backup SET backup_schema_name=${literal(schemaName)} WHERE id=${literal(first.id)}::uuid`,
      `UPDATE public.sys_account_set_backup SET backup_schema_name=${literal(first.schema)} WHERE id=${literal(first.id)}::uuid`,
      () => applyLegacyBackupCompatibility(applyOptions(label, manifest, proofs)), /overlaps/);
  }
  const heldSchema = `${first.schema}_held`;
  await withMutation("schema-oid-drift",
    `ALTER SCHEMA ${a} RENAME TO ${identifier(heldSchema)};
     CREATE SCHEMA ${a};
     DO $replace$ DECLARE managed record; BEGIN
       FOR managed IN SELECT table_name FROM public.sys_tenant_managed_table WHERE table_name NOT IN ('production_material_return','production_material_return_line') ORDER BY restore_order LOOP
         EXECUTE format('CREATE TABLE %I.%I AS TABLE %I.%I',${literal(first.schema)},managed.table_name,${literal(heldSchema)},managed.table_name);
       END LOOP;
     END $replace$;`,
    `DROP SCHEMA ${a} CASCADE; ALTER SCHEMA ${identifier(heldSchema)} RENAME TO ${identifier(first.schema)}`,
    () => applyLegacyBackupCompatibility(applyOptions("schema-oid-drift", manifest, proofs)), /schema identity drift/);
  await withMutation("old-table-structure-drift",
    `ALTER TABLE ${a}.md_customer ALTER COLUMN remark SET DEFAULT 'A209R5 unapproved default'`,
    `ALTER TABLE ${a}.md_customer ALTER COLUMN remark SET DEFAULT 'A209R5 preserved old default'`,
    () => applyLegacyBackupCompatibility(applyOptions("old-table-structure-drift", manifest, proofs)), /approved snapshot|drift/);
  await withMutation("old-table-data-drift",
    `UPDATE ${a}.md_customer SET name='A209R5 unapproved data' WHERE id=${literal(sourceCustomer.id)}::uuid`,
    `UPDATE ${a}.md_customer SET name=${literal(sourceCustomer.name)} WHERE id=${literal(sourceCustomer.id)}::uuid`,
    () => applyLegacyBackupCompatibility(applyOptions("old-table-data-drift", manifest, proofs)), /approved snapshot|drift/);
  await withMutation("public-template-drift",
    "ALTER TABLE public.production_material_return ALTER COLUMN remark SET DEFAULT 'A209R5 unapproved template'",
    "ALTER TABLE public.production_material_return ALTER COLUMN remark DROP DEFAULT",
    () => applyLegacyBackupCompatibility(applyOptions("public-template-drift", manifest, proofs)), /approved snapshot|drift/);
  if (["129", "130", "131"].includes(migrationHead.version)) {
    await withMutation("v129-registry-default-is-not-compatible",
      "ALTER TABLE public.stock_count ALTER COLUMN baseline_registry SET DEFAULT '{}'::jsonb",
      "ALTER TABLE public.stock_count ALTER COLUMN baseline_registry DROP DEFAULT",
      () => applyLegacyBackupCompatibility(applyOptions("v129-registry-default-is-not-compatible", manifest, proofs)), /trailing nullable JSONB/);
  }
  if (["130", "131"].includes(migrationHead.version)) {
    await withMutation("v130-replenishment-default-is-not-compatible",
      "ALTER TABLE public.purchase_return ALTER COLUMN replenishment_basis SET DEFAULT '{}'::jsonb",
      "ALTER TABLE public.purchase_return ALTER COLUMN replenishment_basis DROP DEFAULT",
      () => applyLegacyBackupCompatibility(applyOptions("v130-replenishment-default-is-not-compatible", manifest, proofs)), /trailing nullable JSONB/);
  }
  await withMutation("second-target-preflight-rejection",
    `UPDATE ${b}.md_customer SET name='A209R5 second target drift' WHERE id=${literal(sourceCustomer.id)}::uuid`,
    `UPDATE ${b}.md_customer SET name=${literal(sourceCustomer.name)} WHERE id=${literal(sourceCustomer.id)}::uuid`,
    () => applyLegacyBackupCompatibility(applyOptions("second-target-preflight-rejection", manifest, proofs)), /approved snapshot|drift/);
  installRollbackTrigger();
  try {
    await expectRejected("second-target-ddl-transaction-rollback", () => applyLegacyBackupCompatibility(applyOptions("second-target-ddl-transaction-rollback", manifest, proofs)), /A209R5 deliberate second-target CTAS failure after the first target pair exists/);
  } finally { removeRollbackTrigger(); }

  const before = protectedSnapshot();
  const options = applyOptions("accepted", manifest, proofs);
  const cliApplyArgs = ["apply", "--database", database, "--manifest", manifestFile.filePath, "--manifest-sha256", manifestFile.sha256,
    ...proofs.flatMap((proof) => ["--proof", proof.filePath, "--proof-sha256", proof.sha256]),
    "--pending", options.pendingPath, "--receipt", options.receiptPath, "--exclusive-maintenance-window"];
  const applied = runCompatibilityCli(cliApplyArgs);
  assert.equal(applied.ok, true);
  assert.equal(applied.changed, true);
  assert.equal(applied.manifestSha256, manifest.sha256);
  assert.equal(applied.repairedBackups, candidates.length);
  const receipt = await readBoundJson(options.receiptPath, applied.receiptFileSha256);
  assert.equal(receipt.ok, true);
  assert.equal(receipt.changed, true);
  assert.equal(receipt.manifestSha256, manifest.sha256);
  const after = protectedSnapshot();
  assert.deepEqual(after.public, before.public, "compatibility must preserve every public table's data and structure");
  assert.deepEqual(after.live, before.live, "compatibility must preserve every live tenant table's data and structure");
  for (const entry of additionalFixtures) {
    assert.deepEqual(after.targets.find((target) => target.backup.id === entry.id), before.targets.find((target) => target.backup.id === entry.id), `${entry.label} must remain completely unchanged`);
  }
  for (const entry of candidates) {
    const old = before.targets.find((target) => target.backup.id === entry.id);
    const repaired = after.targets.find((target) => target.backup.id === entry.id);
    assert.deepEqual(repaired.backup, old.backup, "original backup registration must not change");
    assert.equal(repaired.schema.tables.length, 92);
    assert.deepEqual(repaired.schema.tables.filter((table) => !table.name.startsWith("production_material_return")), old.schema.tables, "all 90 old table definitions/OIDs/data must remain unchanged");
    const added = repaired.schema.tables.filter((table) => table.name.startsWith("production_material_return"));
    assert.equal(added.length, 2);
    for (const table of added) {
      assert.equal(table.data.rowCount, "0");
      for (const key of ["constraints", "indexes", "triggers", "inherits", "rules", "policies"]) assert.deepEqual(table[key], []);
      assert(table.columns.every((column) => !column.notNull && column.default === null && !column.identity && !column.generated));
      const shape = (columns) => columns.map(({ name, position, typeOid, typeMod, collation }) => ({ name, position, typeOid, typeMod, collation }));
      assert.deepEqual(shape(table.columns), shape(before.templates.find((template) => template.name === table.name).columns), "new table must preserve the exact current template column order and types");
    }
  }
  result.cases.push({ label: "two-proven-old-backups-repaired", driver: "actual CLI apply", ok: true, manifestSha256: manifest.sha256, manifestFileSha256: manifestFile.sha256, receiptFileSha256: applied.receiptFileSha256, before: receipt.before, after: receipt.after, publicUnchanged: true, liveTenantUnchanged: true, unselectedBackupCount: additionalFixtures.length, oldTableCountPerTarget: 90, newEmptyTableCountPerTarget: 2 });
  const repeated = runCompatibilityCli([...cliApplyArgs, "--repeat", "--receipt-sha256", applied.receiptFileSha256]);
  assert.equal(repeated.ok, true);
  assert.equal(repeated.changed, false);
  assert.equal(repeated.manifestSha256, manifest.sha256);
  assert.equal(repeated.repairedBackups, candidates.length);
  assert.equal(repeated.receiptFileSha256, applied.receiptFileSha256);
  const repeatedReceipt = await readBoundJson(options.receiptPath, repeated.receiptFileSha256);
  assert.deepEqual(repeatedReceipt, receipt, "CLI repeat must preserve the exact original successful receipt bytes and payload");
  assert.deepEqual(protectedSnapshot(), after, "receipt-bound repeat must be exactly unchanged");
  result.cases.push({ label: "receipt-bound-repeat", driver: "actual CLI apply --repeat", ok: true, changed: false, after: repeatedReceipt.after });
  await expectRejected("repaired-shape-without-receipt", () => applyLegacyBackupCompatibility(applyOptions("repaired-shape-without-receipt", manifest, proofs)));
  await expectRejected("forged-receipt", () => applyLegacyBackupCompatibility({ ...options, receipt: { ...receipt, manifestSha256: "0".repeat(64) } }), /receipt/);
  result.accepted = { manifestSha256: manifest.sha256, receiptPath: receipt.receiptPath, before: receipt.before, after: receipt.after, protectedBeforeSha256: digest(before), protectedAfterSha256: digest(after) };
}

await mkdir(directory, { recursive: true, mode: 0o700 });
const reservedResult = await open(resultPath, "wx", 0o600);
await reservedResult.close();
for (const [signal, exitCode] of signalExitCodes) {
  const handler = () => {
    if (signalBeingHandled) return;
    signalBeingHandled = signal;
    primaryError ??= new Error(`received ${signal}`);
    process.exitCode = exitCode;
    void finalizeResult().catch((error) => { console.error(errorText(error)); process.exitCode = exitCode; });
  };
  signalHandlers.set(signal, handler);
  process.on(signal, handler);
}
process.on("exit", exitLastResort);

try {
  assert.equal(process.cwd(), root, "run this contract from the verified repository root");
  assert.equal(process.env.JDY_LEGACY_BACKUP_TEST_ISOLATED, "true", "root must verify A207 and explicitly opt into the isolated real PostgreSQL contract");
  assert.equal(user, "jdy", "the reviewed compatibility CLI uses the explicit jdy database role");
  assert(typeof container === "string" && /^[a-zA-Z0-9][a-zA-Z0-9_.-]+$/.test(container), "explicit verified PostgreSQL container required");
  assert(typeof redisContainer === "string" && /^[a-zA-Z0-9][a-zA-Z0-9_.-]+$/.test(redisContainer), "explicit verified Redis container required");
  migrationHead = await currentMigrationHead(migrationDir);
  assert(["126", "127", "128", "129", "130", "131"].includes(migrationHead.version), "this compatibility contract supports only reviewed V126/V127/V128/V129/V130/V131 heads");
  await persistResult();
  createDatabase();
  assert.deepEqual(redisKeys(), []);
  redisClaimed = true;
  migrate123();
  seedHistoricalBackups();
  const sourceProof = captureLegacyBackupProof({
    sql, database, ownedDatabases: createdDatabases, backupIds: candidates.map((entry) => entry.id), expectedVersion: "123", runId: token,
    sourceScript: "scripts/legacy-backup-material-return-pg-contract.mjs", filePath: path.join(directory, "v123-source-proof.json")
  });
  const proofs = [sourceProof];
  result.sourceProof = { filePath: sourceProof.filePath, sha256: sourceProof.sha256, actualVersion: "123", catalogCount: 90 };
  await persistResult();
  const backend = await startBackend();
  await stopBackend(backend);
  requireClosedProcesses();
  assertNoOtherClients();
  const latestHistory = history();
  assert.equal(assertLegacyBackupReviewedHistory(latestHistory), migrationHead.version);
  assert(latestHistory.every((entry) => entry.success));
  assert.deepEqual(latestHistory.map((entry) => entry.script), migrationHead.sourceScripts);
  assert(latestHistory.some((entry) => entry.version === "124" && entry.type === "JDBC"));
  assertPublishedMigrationHistory(latestHistory, "A209R5 real contract latest");
  result.migrations.push({ target: migrationHead.version, driver: "spring-boot:run / classpath:db/migration", history: latestHistory });
  seedUnselectedBackups();
  await exerciseCompatibility(proofs);
  result.ok = true;
} catch (error) {
  primaryError = error;
} finally {
  await finalizeResult();
}
if (!result.ok) {
  console.error(redact(JSON.stringify({ ok: false, resultPath, error: result.error, cleanup: result.cleanup }, null, 2)));
  process.exitCode = signalExitCodes.get(signalBeingHandled) || 1;
} else {
  console.log(JSON.stringify({ ok: true, runId: token, caseCount: result.cases.length, resultPath, cleanup: result.cleanup }, null, 2));
}
