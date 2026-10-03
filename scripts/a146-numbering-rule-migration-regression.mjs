#!/usr/bin/env node

import { execFileSync, spawn, spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, open, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import http from "node:http";
import { setTimeout as sleep } from "node:timers/promises";
import { registerRegressionProcessTree, regressionProcessTreeIsAlive, signalRegressionProcessTree } from "./helpers/regression-process-tree.mjs";

import {
  assertPublishedMigrationHistory,
  currentMigrationHead
} from "./helpers/current-migration-head.mjs";

const rootDir = path.resolve(import.meta.dirname, "..");
const migrationDir = path.join(rootDir, "backend/src/main/resources/db/migration");
const migrationHead = await currentMigrationHead(migrationDir);
const resultPath = path.join(rootDir, "verification/a146-numbering-rule-migration-regression.json");
const container = process.env.JDY_POSTGRES_CONTAINER || "jdy-erp-postgres";
const databaseUser = process.env.JDY_DATABASE_USER || "jdy";
const databasePassword = process.env.JDY_DATABASE_PASSWORD || "jdy_dev";
const token = randomBytes(6).toString("hex");
const isolationDir = path.join(rootDir, "verification/a146-migration-isolation");
const runResultPath = path.join(isolationDir, `a146-migration-${token}-result.json`);
const redisContainer = process.env.JDY_REDIS_CONTAINER || "jdy-erp-redis";
const redisNamespace = `jdy:a146:migration:${token}`;
const passwordResetRedisPrefix = `jdy:a146:{migration-${token}}:password-reset`;
const processes = [];
let cleanupPromise = null;
let signalBeingHandled = null;
let resultWritePromise = Promise.resolve();
const upgradeDatabase = `jdy_a146_mig_${token}`;
const freshDatabase = `jdy_a146_fresh_${token}`;
const invalidDatabase = `jdy_a146_invalid_${token}`;
const tenantSchema = `tenant_a146_${token}`;
const backupSchema = `bk_a146_${token}`;
const tenantCode = `A146-MIG-${token.toUpperCase()}`;
const tenantId = randomUUID();
const backupId = randomUUID();
const formalDocumentTables = [
  "sales_order", "sales_quote", "delivery_notice", "sales_out", "sales_return",
  "ar_receipt", "purchase_order", "purchase_requisition", "purchase_in", "ap_payment",
  "purchase_return", "production_material_issue", "production_completion", "other_stock_in",
  "other_stock_out", "stock_transfer", "stock_count", "stock_count_gain", "stock_count_loss",
  "production_plan", "production_task", "production_material_scrap", "outsourcing_work_order", "outsourcing_material_issue",
  "outsourcing_receipt", "outsourcing_return", "outsourcing_scrap", "cash_transfer", "purchase_plan"
];
const result = {
  ok: false,
  generatedAt: new Date().toISOString(),
  token,
  assertions: [],
  upgrade: {},
  repeat: {},
  restore: {},
  fresh: {},
  failClosed: {},
  migrationExecutions: [],
  processes: [],
  cleanup: { databases: {}, residue: [], errors: [], processResidue: [], forcedProcessKills: [], redisKeysDeleted: 0, redisKeysRemaining: null },
  failure: null
};

await mkdir(isolationDir, { recursive: true });
const ownedDatabases = [upgradeDatabase, freshDatabase, invalidDatabase];
const createdDatabases = new Set();
const migrationQuery = psql;

function assert(condition, message, details = undefined) {
  if (!condition) throw new Error(`${message}${details === undefined ? "" : ` ${JSON.stringify(details)}`}`);
  result.assertions.push({ message, details });
}

function sqlLiteral(value) {
  return `'${String(value).replaceAll("'", "''")}'`;
}

function quoteIdentifier(value) {
  const normalized = String(value);
  assert(/^[a-z][a-z0-9_]{0,62}$/.test(normalized), `unsafe identifier ${normalized}`);
  return `"${normalized}"`;
}

function safeDatabase(database) {
  assert(/^jdy_a146_(?:mig|fresh|invalid)_[a-f0-9]{12}$/.test(database), `unsafe database ${database}`);
  return database;
}

function psql(database, statement) {
  ensureRunning();
  return execFileSync(
    "docker",
    ["exec", container, "psql", "-X", "-v", "ON_ERROR_STOP=1", "-U", databaseUser, "-d", safeDatabase(database), "-tAq", "-c", statement],
    { encoding: "utf8", maxBuffer: 20 * 1024 * 1024 }
  ).trim();
}

function json(database, statement) {
  const output = psql(database, statement);
  return output ? JSON.parse(output) : null;
}

function createDatabase(database) {
  ensureRunning();
  assert(ownedDatabases.includes(database), "create database must belong to this run");
  execFileSync("docker", ["exec", container, "createdb", "-U", databaseUser, "-O", databaseUser, safeDatabase(database)], { encoding: "utf8" });
  createdDatabases.add(database);
}

function dropDatabase(database) {
  assert(ownedDatabases.includes(database) && createdDatabases.has(database), "drop database requires successful creation by this run");
  execFileSync("docker", ["exec", container, "dropdb", "-U", databaseUser, "--if-exists", "--force", safeDatabase(database)], { encoding: "utf8" });
}

function flywayArgs(database, target) {
  assert(target === 104 || target === 105, "filesystem CLI is restricted to historical V104/V105");
  const args = [
    "org.flywaydb:flyway-maven-plugin:11.7.2:migrate",
    `-Dflyway.url=jdbc:postgresql://127.0.0.1:5432/${safeDatabase(database)}`,
    `-Dflyway.user=${databaseUser}`,
    `-Dflyway.password=${databasePassword}`,
    `-Dflyway.locations=filesystem:${migrationDir}`
  ];
  if (target != null) args.push(`-Dflyway.target=${target}`);
  return args;
}

async function flyway(database, target = null) {
  ensureRunning();
  if (target == null) return migrateLatest(database);
  assert(target === 104 || target === 105, "historical migration target must be V104 or V105");
  const output = execFileSync("./scripts/backend-test.sh", flywayArgs(database, target), {
    cwd: rootDir,
    encoding: "utf8",
    maxBuffer: 40 * 1024 * 1024
  });
  result.migrationExecutions.push({ database, target: String(target), driver: "flyway-maven-plugin / filesystem SQL" });
  return output.trim().split(/\r?\n/).slice(-12);
}


function ensureRunning() {
  if (signalBeingHandled) throw new Error(`migration interrupted by ${signalBeingHandled}`);
}

function errorText(error) {
  return String(error instanceof Error ? error.stack ?? error.message : error)
    .replaceAll(databasePassword, "[REDACTED]");
}

function persistResult() {
  resultWritePromise = resultWritePromise.then(async () => {
    result.runtime.createdDatabases = [...createdDatabases];
    const source = `${JSON.stringify(result, null, 2)}\n`.replaceAll(databasePassword, "[REDACTED]");
    await writeFile(runResultPath, source);
    await writeFile(resultPath, source);
  });
  return resultWritePromise;
}

function assertCompleteHistory(databaseName) {
  const rows = JSON.parse(migrationQuery(databaseName, `
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'version',version,'script',script,'type',type,'checksum',checksum,'success',success
    ) ORDER BY installed_rank),'[]'::jsonb)::text
    FROM public.flyway_schema_history WHERE version IS NOT NULL
  `));
  assert(rows.every((row) => row.success === true
    && row.type === (row.script.startsWith("db.migration.") ? "JDBC" : "SQL")),
  "latest history must contain successful SQL and Java migrations with exact types");
  assert(JSON.stringify(rows.map((row) => row.script)) === JSON.stringify(migrationHead.sourceScripts),
    "latest history must exactly match every repository SQL and Java migration");
  assert(rows.at(-1)?.version === migrationHead.version && rows.at(-1)?.script === migrationHead.script,
    "latest history must end at the repository migration head");
  assertPublishedMigrationHistory(rows, "A146 complete migration history");
  return rows;
}

async function migrateLatest(databaseName) {
  ensureRunning();
  const backend = await startBackend(databaseName, "flyway");
  await stopBackend(backend);
  ensureRunning();
  const history = assertCompleteHistory(databaseName);
  result.migrationExecutions.push({
    database: databaseName, target: migrationHead.version,
    driver: "spring-boot:run / classpath:db/migration",
    log: path.relative(rootDir, backend.logPath), processStopped: backend.stopped,
    history
  });
  return (await readFile(backend.logPath, "utf8")).split(/\r?\n/)
    .filter((line) => /flyway|migrat/i.test(line)).slice(-20);
}

async function reserveHttpPort() {
  const server = http.createServer((_request, response) => response.end());
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  assert(port > 0 && port !== 8080, "failed to reserve isolated non-main backend port");
  return port;
}

async function tailFile(filePath, maximumLength = 16_000) {
  try {
    return (await readFile(filePath, "utf8")).slice(-maximumLength);
  } catch {
    return "";
  }
}

function processGroupIsAlive(processInfo) {
  return regressionProcessTreeIsAlive(processInfo);
}

async function waitForProcessGroupExit(processInfo, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (processGroupIsAlive(processInfo) && Date.now() < deadline) await sleep(100);
  return !processGroupIsAlive(processInfo);
}

async function stopBackend(processInfo) {
  if (!processInfo || processInfo.stopped) return;
  if (processInfo.stopPromise) return processInfo.stopPromise;
  processInfo.stopPromise = (async () => {
    if (!processGroupIsAlive(processInfo)) {
      processInfo.stopped = true;
      return;
    }
    try {
      signalRegressionProcessTree(processInfo, "SIGTERM");
    } catch (error) {
      if (error?.code !== "ESRCH") throw error;
    }
    if (!await waitForProcessGroupExit(processInfo, 8_000)) {
      processInfo.forcedKill = true;
      try {
        signalRegressionProcessTree(processInfo, "SIGKILL");
      } catch (error) {
        if (error?.code !== "ESRCH") throw error;
      }
      await waitForProcessGroupExit(processInfo, 3_000);
    }
    assert(!processGroupIsAlive(processInfo), `${processInfo.name} process group did not terminate`);
    processInfo.stopped = true;
  })();
  return processInfo.stopPromise;
}

async function startBackend(database = upgradeDatabase, purpose = "restore") {
  assert(database === upgradeDatabase || database === freshDatabase, "backend must use this run's isolated databases");
  ensureRunning();
  const port = await reserveHttpPort();
  const name = `a146-migration-${token}-${purpose}-${processes.length + 1}`;
  const logPath = path.join(isolationDir, `${name}.log`);
  const logFile = await open(logPath, "w");
  const env = {
    ...process.env,
    JAVA_HOME: process.env.JAVA_HOME || "/opt/homebrew/opt/openjdk@21",
    JDY_SERVER_PORT: String(port),
    JDY_DB_URL: `jdbc:postgresql://127.0.0.1:5432/${database}`,
    JDY_DB_USERNAME: databaseUser,
    JDY_DB_PASSWORD: databasePassword,
    JDY_REDIS_HOST: "127.0.0.1",
    JDY_REDIS_PORT: "6379",
    SPRING_FLYWAY_LOCATIONS: "classpath:db/migration",
    SPRING_SESSION_REDIS_NAMESPACE: redisNamespace,
    JDY_PASSWORD_RESET_REDIS_KEY_PREFIX: passwordResetRedisPrefix,
    JDY_PASSWORD_RESET_CLEANUP_FIXED_DELAY_MS: "3600000",
    JDY_PASSWORD_RESET_CLEANUP_INITIAL_DELAY_MS: "3600000",
    JDY_MASTER_DATA_IMPORT_CLEANUP_INITIAL_DELAY_MS: "3600000"
  };
  delete env.SPRING_PROFILES_DEFAULT;
  delete env.SPRING_PROFILES_INCLUDE;
  delete env.SPRING_APPLICATION_JSON;
  if (signalBeingHandled) { await logFile.close(); ensureRunning(); }
  const child = spawn("./mvnw", ["spring-boot:run"], {
    cwd: path.join(rootDir, "backend"),
    env,
    detached: false,
    stdio: ["ignore", logFile.fd, logFile.fd]
  });
  const processInfo = {
    name,
    port,
    baseUrl: `http://127.0.0.1:${port}`,
    logPath,
    child,
    spawnError: null,
    stopped: false,
    forcedKill: false
  };
  processes.push(processInfo);
  const processEvidence = { name, database, purpose, port, pid: child.pid ?? null, log: path.relative(rootDir, logPath), healthy: false };
  result.processes.push(processEvidence);
  child.once("error", (error) => {
    processInfo.spawnError = error;
  });
  try {
    registerRegressionProcessTree(processInfo);
  } finally {
    await logFile.close();
  }
  for (let attempt = 1; attempt <= 240; attempt += 1) {
    ensureRunning();
    if (processInfo.spawnError) throw processInfo.spawnError;
    if (processInfo.child.exitCode != null) {
      throw new Error(`${name} exited before health check:\n${await tailFile(logPath)}`);
    }
    try {
      const response = await fetch(`${processInfo.baseUrl}/api/system/health`, { signal: AbortSignal.timeout(1_000) });
      if (response.ok) {
        processEvidence.healthy = true;
        ensureRunning();
        return processInfo;
      }
    } catch {
      // Build/start still in progress.
    }
    await sleep(500);
  }
  throw new Error(`${name} did not become healthy:\n${await tailFile(logPath)}`);
}

function redisNamespaceKeys() {
  const keys = new Set();
  for (const pattern of [`${redisNamespace}:*`, `${passwordResetRedisPrefix}:*`]) {
    const output = execFileSync(
      "docker",
      ["exec", redisContainer, "redis-cli", "--raw", "--scan", "--pattern", pattern],
      { encoding: "utf8" }
    ).trim();
    for (const key of output ? output.split(/\r?\n/).filter(Boolean) : []) keys.add(key);
  }
  return [...keys].sort();
}

function clearRedisNamespace() {
  const keys = redisNamespaceKeys();
  for (const key of keys) {
    execFileSync("docker", ["exec", redisContainer, "redis-cli", "DEL", key], { encoding: "utf8" });
  }
  return keys.length;
}

function history(database) {
  return json(database, `
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'version', version,
      'script', script,
      'checksum', checksum,
      'success', success
    ) ORDER BY installed_rank), '[]'::jsonb)::text
    FROM public.flyway_schema_history
    WHERE type IN ('SQL', 'JDBC')
  `);
}

function numberingShape(database, schema) {
  return json(database, `
    SELECT jsonb_build_object(
      'lastType', (
        SELECT data_type FROM information_schema.columns
        WHERE table_schema=${sqlLiteral(schema)} AND table_name='document_number_sequence' AND column_name='last_number'
      ),
      'versionType', (
        SELECT data_type FROM information_schema.columns
        WHERE table_schema=${sqlLiteral(schema)} AND table_name='document_number_sequence' AND column_name='version'
      ),
      'versionNullable', (
        SELECT is_nullable FROM information_schema.columns
        WHERE table_schema=${sqlLiteral(schema)} AND table_name='document_number_sequence' AND column_name='version'
      ),
      'versionDefault', (
        SELECT column_default FROM information_schema.columns
        WHERE table_schema=${sqlLiteral(schema)} AND table_name='document_number_sequence' AND column_name='version'
      ),
      'checks', (
        SELECT COALESCE(jsonb_agg(conname ORDER BY conname), '[]'::jsonb)
        FROM pg_constraint c
        JOIN pg_class t ON t.oid=c.conrelid
        JOIN pg_namespace n ON n.oid=t.relnamespace
        WHERE n.nspname=${sqlLiteral(schema)} AND t.relname='document_number_sequence' AND c.contype='c'
      ),
      'legacyRows', (SELECT count(*) FROM ${quoteIdentifier(schema)}.document_number_sequence WHERE document_type='outsourcingSurface'),
      'validRow', (
        SELECT jsonb_build_object('prefix', prefix, 'lastNumber', last_number, 'width', width, 'version', version)
        FROM ${quoteIdentifier(schema)}.document_number_sequence
        WHERE document_type='stockCountGain'
      )
    )::text
  `);
}

function managedTopology(database, schema) {
  return json(database, `
    SELECT jsonb_build_object(
      'tables', (SELECT count(*) FROM public.sys_tenant_managed_table),
      'pk', count(*) FILTER (WHERE c.contype='p'),
      'uk', count(*) FILTER (WHERE c.contype='u'),
      'fk', count(*) FILTER (WHERE c.contype='f'),
      'check', count(*) FILTER (WHERE c.contype='c')
    )::text
    FROM pg_constraint c
    JOIN pg_class t ON t.oid=c.conrelid
    JOIN pg_namespace n ON n.oid=t.relnamespace
    JOIN public.sys_tenant_managed_table m ON m.table_name=t.relname
    WHERE n.nspname=${sqlLiteral(schema)}
  `);
}

function billNoIndexCoverage(database, schema) {
  const tableValues = formalDocumentTables.map((table) => `(${sqlLiteral(table)})`).join(", ");
  return Number(psql(database, `
    WITH formal_table(table_name) AS (VALUES ${tableValues})
    SELECT count(*)
    FROM formal_table formal
    WHERE EXISTS (
      SELECT 1
      FROM pg_class table_class
      JOIN pg_namespace schema_row ON schema_row.oid=table_class.relnamespace
      JOIN pg_attribute bill_no
        ON bill_no.attrelid=table_class.oid
       AND bill_no.attname='bill_no'
       AND NOT bill_no.attisdropped
      JOIN pg_index index_row ON index_row.indrelid=table_class.oid
      JOIN pg_class index_class ON index_class.oid=index_row.indexrelid
      JOIN pg_am access_method ON access_method.oid=index_class.relam
      WHERE schema_row.nspname=${sqlLiteral(schema)}
        AND table_class.relname=formal.table_name
        AND index_row.indisvalid
        AND index_row.indisready
        AND index_row.indisunique
        AND index_row.indpred IS NULL
        AND index_row.indexprs IS NULL
        AND index_row.indnkeyatts=1
        AND index_row.indkey[0]=bill_no.attnum
        AND access_method.amname='btree'
    )
  `));
}

function seedUpgradeFixture() {
  psql(upgradeDatabase, `
    BEGIN;
    INSERT INTO public.sys_account_set (
      id, code, name, environment, database_name, schema_name,
      attachment_prefix, redis_key_prefix, accounting_period, business_period,
      enabled, initialized
    ) VALUES (
      ${sqlLiteral(tenantId)}::uuid,
      ${sqlLiteral(tenantCode)},
      'A146 migration tenant',
      'A146 regression',
      ${sqlLiteral(upgradeDatabase)},
      ${sqlLiteral(tenantSchema)},
      ${sqlLiteral(`account-sets/${tenantCode}`)},
      ${sqlLiteral(tenantCode)},
      '2026-07', '2026-07', TRUE, TRUE
    );
    SELECT public.jdy_sync_tenant_schema(${sqlLiteral(tenantSchema)}, TRUE);

    INSERT INTO public.document_number_sequence (
      account_set_id, document_type, prefix, last_number, width, description, enabled
    ) VALUES
      ('00000000-0000-0000-0000-000000000001'::uuid, 'stockCountGain', 'PUBPY', 321, 6, '盘盈单', TRUE),
      ('00000000-0000-0000-0000-000000000001'::uuid, 'outsourcingSurface', 'WWBM', 7, 6, '遗留表面处理', TRUE);

    INSERT INTO ${quoteIdentifier(tenantSchema)}.document_number_sequence (
      account_set_id, document_type, prefix, last_number, width, description, enabled
    ) VALUES
      (${sqlLiteral(tenantId)}::uuid, 'stockCountGain', 'TENPY', 2147483647, 12, '盘盈单', TRUE),
      (${sqlLiteral(tenantId)}::uuid, 'outsourcingSurface', 'WWBM', 8, 6, '遗留表面处理', TRUE);
    COMMIT;

    DO $backup$
    DECLARE
      managed RECORD;
      admin_id UUID;
    BEGIN
      CREATE SCHEMA ${quoteIdentifier(backupSchema)};
      FOR managed IN SELECT table_name FROM public.sys_tenant_managed_table ORDER BY restore_order, table_name
      LOOP
        EXECUTE format(
          'CREATE TABLE %I.%I AS TABLE %I.%I',
          ${sqlLiteral(backupSchema)}, managed.table_name,
          ${sqlLiteral(tenantSchema)}, managed.table_name
        );
      END LOOP;
      SELECT id INTO STRICT admin_id FROM public.sys_user WHERE username='admin';
      INSERT INTO public.sys_account_set_backup (
        id, account_set_id, account_set_code, account_set_name,
        backup_name, backup_schema_name, attachment_prefix,
        table_count, row_count, created_by
      ) VALUES (
        ${sqlLiteral(backupId)}::uuid,
        ${sqlLiteral(tenantId)}::uuid,
        ${sqlLiteral(tenantCode)},
        'A146 migration tenant',
        'A146 historical backup',
        ${sqlLiteral(backupSchema)},
        '',
        82,
        2,
        admin_id
      );
    END $backup$;
  `);
}

function assertShape(label, shape, expectedChecks, expectedLast) {
  assert(shape.lastType === "bigint", `${label} last_number must be BIGINT`, shape);
  assert(shape.versionType === "bigint" && shape.versionNullable === "NO", `${label} version must be required BIGINT`, shape);
  assert(String(shape.versionDefault).includes("0"), `${label} version default must be zero`, shape);
  assert(shape.checks.length === expectedChecks, `${label} CHECK count mismatch`, shape);
  assert(Number(shape.legacyRows) === 0, `${label} retired outsourcingSurface must be removed`, shape);
  if (expectedLast != null) {
    assert(Number(shape.validRow?.lastNumber) === expectedLast && Number(shape.validRow?.version) === 0, `${label} valid high water must be preserved`, shape);
  }
}

function restoreDataOnlySnapshot() {
  psql(upgradeDatabase, `
    UPDATE ${quoteIdentifier(backupSchema)}.document_number_sequence
    SET last_number=999999999999,
        width=12,
        version=7
    WHERE document_type='stockCountGain';

    TRUNCATE TABLE ${quoteIdentifier(tenantSchema)}.document_number_sequence;
    INSERT INTO ${quoteIdentifier(tenantSchema)}.document_number_sequence (
      document_type, prefix, last_number, updated_at, id,
      account_set_id, width, description, enabled, version
    )
    SELECT document_type, prefix, last_number, updated_at, id,
           account_set_id, width, description, enabled, version
    FROM ${quoteIdentifier(backupSchema)}.document_number_sequence;
  `);
  return json(upgradeDatabase, `
    SELECT jsonb_build_object(
      'lastNumber', last_number,
      'width', width,
      'version', version,
      'legacyRows', (SELECT count(*) FROM ${quoteIdentifier(tenantSchema)}.document_number_sequence WHERE document_type='outsourcingSurface')
    )::text
    FROM ${quoteIdentifier(tenantSchema)}.document_number_sequence
    WHERE document_type='stockCountGain'
  `);
}

let primaryError = null;

function exitLastResort() {
  for (const processInfo of [...processes].reverse()) {
    try {
      if (processGroupIsAlive(processInfo)) {
        signalRegressionProcessTree(processInfo, "SIGKILL");
        processInfo.forcedKill = true;
      }
    } catch {
      // Cleanup records uncertain ownership; never signal an unproven PID.
    }
  }
}

function cleanup() {
  if (cleanupPromise) return cleanupPromise;
  cleanupPromise = (async () => {
    for (const processInfo of [...processes].reverse()) {
      try { await stopBackend(processInfo); }
      catch (error) { result.cleanup.errors.push(`stop ${processInfo.name}: ${errorText(error)}`); }
    }
    let allStopped = true;
    for (const processInfo of processes) {
      try {
        if (processGroupIsAlive(processInfo)) {
          allStopped = false;
          result.cleanup.processResidue.push(processInfo.name);
        }
      } catch (error) {
        allStopped = false;
        result.cleanup.processResidue.push(processInfo.name);
        result.cleanup.errors.push(`process ownership: ${errorText(error)}`);
      }
    }
    result.cleanup.processesClosed = allStopped;
    result.cleanup.forcedProcessKills = processes.filter((processInfo) => processInfo.forcedKill).map((processInfo) => processInfo.name);
    if (!allStopped) {
      result.cleanup.errors.push("owned backend closure is unproven; retaining databases and Redis namespace for recovery");
      return;
    }
    try {
      result.cleanup.redisKeysDeleted += clearRedisNamespace();
      result.cleanup.redisKeysRemaining = redisNamespaceKeys().length;
      assert(result.cleanup.redisKeysRemaining === 0, "isolated Redis namespace must have zero residue");
    } catch (error) { result.cleanup.errors.push(`Redis cleanup: ${errorText(error)}`); }
    for (const databaseName of createdDatabases) {
      try {
        dropDatabase(databaseName);
        result.cleanup.databases[databaseName] = true;
      } catch (error) {
        result.cleanup.databases[databaseName] = false;
        result.cleanup.errors.push(`drop ${databaseName}: ${errorText(error)}`);
      }
    }
    try {
      result.cleanup.residue = JSON.parse(execFileSync("docker", ["exec", container, "psql", "-X", "-v", "ON_ERROR_STOP=1", "-U", databaseUser, "-d", "postgres", "-tAq", "-c",
        `SELECT COALESCE(jsonb_agg(datname ORDER BY datname),'[]'::jsonb)::text FROM pg_database WHERE datname IN (${ownedDatabases.map((name) => "'" + name + "'").join(",")})`
      ], { encoding: "utf8" }).trim());
      assert(result.cleanup.residue.length === 0, "isolated migration databases must leave zero residue");
    } catch (error) { result.cleanup.errors.push(`database residue: ${errorText(error)}`); }
  })();
  return cleanupPromise;
}

const signalExitCodes = new Map([["SIGHUP", 129], ["SIGINT", 130], ["SIGTERM", 143]]);
const signalHandlers = new Map();
function removeLifecycleHandlers() {
  for (const [signal, handler] of signalHandlers) process.removeListener(signal, handler);
  process.removeListener("exit", exitLastResort);
}
for (const [signal, exitCode] of signalExitCodes) {
  const handler = () => {
    if (signalBeingHandled) return;
    signalBeingHandled = signal;
    primaryError ??= new Error(`received ${signal}`);
    process.exitCode = exitCode;
    void cleanup().catch((error) => {
      result.cleanup.errors.push(`cleanup: ${errorText(error)}`);
    }).finally(async () => {
      result.ok = false;
      result.failure = errorText(primaryError);
      await persistResult();
      removeLifecycleHandlers();
      process.exitCode = exitCode;
    });
  };
  signalHandlers.set(signal, handler);
  process.on(signal, handler);
}
process.on("exit", exitLastResort);

result.runtime = { ...result.runtime, ownedDatabases, redisNamespace, passwordResetRedisPrefix };
await persistResult();
ensureRunning();

try {
  createDatabase(upgradeDatabase);
  await flyway(upgradeDatabase, 104);
  seedUpgradeFixture();
  result.upgrade.flyway = await flyway(upgradeDatabase);
  const upgradeHistory = history(upgradeDatabase);
  const upgradeMigrations = assertPublishedMigrationHistory(upgradeHistory, "A146 upgrade history");
  const currentHeadRows = upgradeHistory.filter((row) => row.version === migrationHead.version);
  assert(currentHeadRows.length === 1 && currentHeadRows[0].success === true && currentHeadRows[0].script === migrationHead.script, "upgrade must apply the repository current head exactly once", { expected: migrationHead, actual: currentHeadRows });
  assert(upgradeHistory.at(-1)?.version === migrationHead.version, `repository latest upgrade must end at V${migrationHead.version}`, upgradeHistory.at(-1));
  const shapes = {
    public: numberingShape(upgradeDatabase, "public"),
    tenant: numberingShape(upgradeDatabase, tenantSchema),
    backup: numberingShape(upgradeDatabase, backupSchema)
  };
  assertShape("upgrade public", shapes.public, 4, 321);
  assertShape("upgrade tenant", shapes.tenant, 4, 2147483647);
  assertShape("historical backup", shapes.backup, 0, 2147483647);
  const topologies = {
    public: managedTopology(upgradeDatabase, "public"),
    tenant: managedTopology(upgradeDatabase, tenantSchema)
  };
  const indexCoverage = {
    public: billNoIndexCoverage(upgradeDatabase, "public"),
    tenant: billNoIndexCoverage(upgradeDatabase, tenantSchema)
  };
  assert(indexCoverage.public === 29 && indexCoverage.tenant === 29, "all 29 formal bill_no columns need a unique btree for indexed reverse high-water lookup", indexCoverage);
  assert(
    Number(topologies.public.tables) === 92
      && Number(topologies.public.pk) === 92
      && Number(topologies.public.uk) === 90
      && Number(topologies.public.fk) === 207
      && Number(topologies.public.check) === 130,
    "public current-head topology mismatch",
    topologies.public
  );
  assert(
    Number(topologies.tenant.tables) === 92
      && Number(topologies.tenant.pk) === 92
      && Number(topologies.tenant.uk) === 90
      && Number(topologies.tenant.fk) === 203
      && Number(topologies.tenant.check) === 130,
    "tenant current-head topology mismatch",
    topologies.tenant
  );
  result.upgrade = {
    ...result.upgrade,
    history: upgradeHistory.at(-1),
    currentMigrationHead: migrationHead,
    migrations: upgradeMigrations,
    shapes,
    topologies,
    indexCoverage
  };

  const beforeRepeat = JSON.stringify({ history: upgradeHistory, shapes, topologies, indexCoverage });
  result.repeat.flyway = await flyway(upgradeDatabase);
  const syncCounts = [
    Number(psql(upgradeDatabase, `SELECT public.jdy_sync_tenant_schema(${sqlLiteral(tenantSchema)}, FALSE)`)),
    Number(psql(upgradeDatabase, `SELECT public.jdy_sync_tenant_schema(${sqlLiteral(tenantSchema)}, FALSE)`))
  ];
  assert(syncCounts.every((count) => count === 92), "repeat tenant sync must return 92", syncCounts);
  const afterRepeat = JSON.stringify({
    history: history(upgradeDatabase),
    shapes: {
      public: numberingShape(upgradeDatabase, "public"),
      tenant: numberingShape(upgradeDatabase, tenantSchema),
      backup: numberingShape(upgradeDatabase, backupSchema)
    },
    topologies: {
      public: managedTopology(upgradeDatabase, "public"),
      tenant: managedTopology(upgradeDatabase, tenantSchema)
    },
    indexCoverage: {
      public: billNoIndexCoverage(upgradeDatabase, "public"),
      tenant: billNoIndexCoverage(upgradeDatabase, tenantSchema)
    }
  });
  assert(beforeRepeat === afterRepeat, "repeat Flyway/sync must be a no-op for exact repository-latest state");
  result.repeat = { ...result.repeat, syncCounts };

  const restored = restoreDataOnlySnapshot();
  assert(Number(restored.lastNumber) === 999999999999 && Number(restored.width) === 12 && Number(restored.version) === 7, "backup/restore must preserve 12-digit BIGINT state", restored);
  assert(Number(restored.legacyRows) === 0, "restore must not resurrect retired numbering rule", restored);
  result.restore = {
    mode: "data-only structural copy; real AccountSetMaintenanceService backup/restore is covered by NumberingServiceReliabilityIntegrationTest",
    snapshot: restored
  };

  createDatabase(freshDatabase);
  result.fresh.flyway = await flyway(freshDatabase);
  const freshHistory = history(freshDatabase);
  const sourceScripts = migrationHead.sourceScripts;
  const freshMigrations = assertPublishedMigrationHistory(freshHistory, "A146 fresh history");
  const freshCurrentHeadRows = freshHistory.filter((row) => row.version === migrationHead.version);
  const freshShape = numberingShape(freshDatabase, "public");
  assert(freshHistory.every((row) => row.success === true), "fresh history must contain only successful migrations", freshHistory);
  assert(JSON.stringify(freshHistory.map((row) => row.script)) === JSON.stringify(sourceScripts), "fresh history must exactly equal the migration source set");
  assert(freshCurrentHeadRows.length === 1 && freshCurrentHeadRows[0].success === true && freshCurrentHeadRows[0].script === migrationHead.script, "fresh migration must apply the repository current head exactly once", { expected: migrationHead, actual: freshCurrentHeadRows });
  assert(freshHistory.at(-1)?.version === migrationHead.version, `fresh migration must end at V${migrationHead.version}`, freshHistory.at(-1));
  assertShape("fresh public", freshShape, 4, null);
  const freshIndexCoverage = billNoIndexCoverage(freshDatabase, "public");
  assert(freshIndexCoverage === 29, "fresh public must retain unique btree coverage for all 29 formal bill_no columns", freshIndexCoverage);
  result.fresh = {
    ...result.fresh,
    history: freshHistory.at(-1),
    currentMigrationHead: migrationHead,
    migrations: freshMigrations,
    exactSourceHistory: true,
    shape: freshShape,
    indexCoverage: freshIndexCoverage
  };

  createDatabase(invalidDatabase);
  await flyway(invalidDatabase, 104);
  psql(invalidDatabase, `
    INSERT INTO public.document_number_sequence (
      account_set_id, document_type, prefix, last_number, width, description, enabled
    ) VALUES (
      '00000000-0000-0000-0000-000000000001'::uuid,
      'stockCountGain',
      'BAD PREFIX',
      -1,
      2,
      'invalid fixture',
      TRUE
    )
  `);
  const failed = spawnSync("./scripts/backend-test.sh", flywayArgs(invalidDatabase, 105), {
    cwd: rootDir,
    encoding: "utf8",
    maxBuffer: 40 * 1024 * 1024
  });
  const failureOutput = `${failed.stdout || ""}\n${failed.stderr || ""}`;
  assert(failed.status !== 0, "invalid V104 row must fail V105 migration");
  assert(failureOutput.includes("V105 invalid numbering rows require manual repair") && failureOutput.includes("schema=public") && failureOutput.includes("stockCountGain"), "fail-closed error must identify schema and document type", failureOutput.slice(-3000));
  assert(history(invalidDatabase).at(-1)?.version === "104", "failed migration must roll back and leave database at V104");
  assert(Number(psql(invalidDatabase, "SELECT count(*) FROM public.document_number_sequence WHERE document_type='stockCountGain' AND prefix='BAD PREFIX' AND last_number=-1")) === 1, "failed migration must not mutate invalid row");
  result.failClosed = { status: failed.status, messageIdentifiesObject: true, maxVersion: "104" };

  result.ok = true;
} catch (error) {
  primaryError = error;
  result.failure = errorText(error);
  process.exitCode = 1;
} finally {
  try { await cleanup(); }
  catch (error) { result.cleanup.errors.push(`cleanup: ${errorText(error)}`); }
  result.ok = result.ok && !primaryError && !signalBeingHandled
    && result.cleanup.errors.length === 0 && result.cleanup.residue.length === 0
    && result.cleanup.processResidue.length === 0;
  if (!result.ok) process.exitCode = signalBeingHandled ? signalExitCodes.get(signalBeingHandled) : 1;
  await persistResult();
  removeLifecycleHandlers();
}

if (!result.ok) console.error(JSON.stringify(result, null, 2).replaceAll(databasePassword, "[REDACTED]"));
else console.log(JSON.stringify({ ok: true, resultPath: path.relative(rootDir, runResultPath), cleanup: result.cleanup }, null, 2));
