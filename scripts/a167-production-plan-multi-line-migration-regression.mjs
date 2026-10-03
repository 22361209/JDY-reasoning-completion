#!/usr/bin/env node

import { execFileSync, spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, open, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import http from "node:http";
import { setTimeout as sleep } from "node:timers/promises";
import { registerRegressionProcessTree, regressionProcessTreeIsAlive, signalRegressionProcessTree } from "./helpers/regression-process-tree.mjs";
import { assertPublishedMigrationHistory, currentMigrationHead } from "./helpers/current-migration-head.mjs";

const rootDir = path.resolve(import.meta.dirname, "..");
const migrationDir = path.join(rootDir, "backend/src/main/resources/db/migration");
const v119Path = path.join(migrationDir, "V119__registered_tenant_and_red_payable_reversal_hardening.sql");
const v120Path = path.join(migrationDir, "V120__red_payable_reversal_shape_guard.sql");
const v121Path = path.join(migrationDir, "V121__production_inventory_header_remarks.sql");
const v122Path = path.join(migrationDir, "V122__standard_document_header_remarks.sql");
const v123Path = path.join(migrationDir, "V123__production_line_remark_snapshots.sql");
const v122TargetTables = [
  "purchase_in",
  "production_material_issue",
  "other_stock_in",
  "other_stock_out",
  "stock_count_gain",
  "stock_count_loss"
];
const v123TargetPairs = [
  ["prod_bom_line", "line_remark"],
  ["production_plan_line", "line_remark"],
  ["production_task", "product_line_remark_snapshot"],
  ["production_task_material_snapshot", "line_remark_snapshot"],
  ["production_material_issue_line", "line_remark"],
  ["production_completion_line", "line_remark"]
];
const migrationHead = await currentMigrationHead(migrationDir);
const resultPath = path.join(rootDir, "verification/a167-production-plan-multi-line-migration-regression.json");
const container = process.env.JDY_POSTGRES_CONTAINER || "jdy-erp-postgres";
const databaseUser = process.env.JDY_DATABASE_USER || "jdy";
const databasePassword = process.env.JDY_DATABASE_PASSWORD || "jdy_dev";
const token = randomBytes(6).toString("hex");
const isolationDir = path.join(rootDir, "verification/a167-migration-isolation");
const runResultPath = path.join(isolationDir, `a167-migration-${token}-result.json`);
const redisContainer = process.env.JDY_REDIS_CONTAINER || "jdy-erp-redis";
const redisNamespace = `jdy:a167:migration:${token}`;
const passwordResetRedisPrefix = `jdy:a167:{migration-${token}}:password-reset`;
const processes = [];
let cleanupPromise = null;
let signalBeingHandled = null;
let resultWritePromise = Promise.resolve();
const upgradeDatabase = `jdy_a167_mig_${token}`;
const freshDatabase = `jdy_a167_fresh_${token}`;
const tenantSchema = `tenant_a167_${token}`;
const inactiveTenantSchema = `tenant_a167_inactive_${token}`;
const backupSchema = `bk_a167_${token}`;
const sparseBackupSchema = `bk_a167_sparse_${token}`;
const missingBackupSchema = `bk_a167_missing_${token}`;
const tenantId = randomUUID();
const inactiveTenantId = randomUUID();
const backupId = randomUUID();
const sparseBackupId = randomUUID();
const missingBackupId = randomUUID();
const supplierId = randomUUID();
const sourceAccountId = randomUUID();
const targetAccountId = randomUUID();
const cashTransferId = randomUUID();
const normalPurchaseInId = randomUUID();
const redOriginalPurchaseInId = randomUUID();
const redPurchaseInId = randomUUID();
const purchaseReturnId = randomUUID();
const redDecoyPayableId = randomUUID();
const preexistingRedPayableId = randomUUID();
const unsafePurchaseReturnId = randomUUID();
const unsafePayableId = randomUUID();
const categoryId = randomUUID();
const unitId = randomUUID();
const warehouseId = randomUUID();
const productId = randomUUID();
const bomId = randomUUID();
const draftRequisitionLineId = randomUUID();
const auditedRequisitionLineId = randomUUID();
const draftPurchasePlanId = randomUUID();
const auditedPurchasePlanId = randomUUID();
const legacyRemarkTaskId = randomUUID();
const legacyCompletionId = randomUUID();
const legacyTransferId = randomUUID();
const legacyCountId = randomUUID();
const legacyMaterialIssueId = randomUUID();
const legacyOtherStockInId = randomUUID();
const legacyOtherStockOutId = randomUUID();
const legacyStockCountGainId = randomUUID();
const legacyStockCountLossId = randomUUID();
const legacyBomLineId = randomUUID();
const legacyPlanLineId = randomUUID();
const legacyTaskMaterialSnapshotId = randomUUID();
const legacyMaterialIssueLineId = randomUUID();
const legacyCompletionLineId = randomUUID();
const legacyPlanNo = `SCJH-A167-${token.toUpperCase()}`;
const normalPurchaseInNo = `RK-A167-${token.toUpperCase()}`;
const redOriginalPurchaseInNo = `RK-A167-RED-SRC-${token.toUpperCase()}`;
const redPurchaseInNo = `HC-RK-A167-${token.toUpperCase()}`;
const purchaseReturnNo = `TH-A167-${token.toUpperCase()}`;
const cashTransferNo = `ZZ-A167-${token.toUpperCase()}`;
const normalReversalBillNo = `YF-CX-${normalPurchaseInNo}`;
const redMainPayableBillNo = `YF-HC-${javaShortHash(redPurchaseInNo)}`;
const redReversalBillNo = `YF-HC-CX-${javaShortHash(redPurchaseInNo)}`;
const returnReversalBillNo = `YF-TH-CX-${purchaseReturnNo}`;
const redDecoyBillNo = `YF-HC-CX-WRONG-${token.toUpperCase()}`;
const preexistingRedBillNo = `YF-HC-CX-OLD-${token.toUpperCase()}`;
const unsafePurchaseReturnNo = `TH-A167-UNSAFE-${token.toUpperCase()}`;
const result = {
  ok: false,
  generatedAt: new Date().toISOString(),
  token,
  assertions: [],
  upgrade: {},
  fresh: {},
  migrationExecutions: [],
  processes: [],
  cleanup: { databases: {}, residue: [], errors: [], processResidue: [], forcedProcessKills: [], redisKeysDeleted: 0, redisKeysRemaining: null },
  failure: null
};

await mkdir(isolationDir, { recursive: true });
const ownedDatabases = [upgradeDatabase, freshDatabase];
const createdDatabases = new Set();
const migrationQuery = psql;

function assert(condition, message, details = undefined) {
  if (!condition) throw new Error(`${message}${details === undefined ? "" : ` ${JSON.stringify(details)}`}`);
  result.assertions.push({ message, details });
}

function literal(value) {
  return `'${String(value).replaceAll("'", "''")}'`;
}

function javaShortHash(value) {
  let hash = 0;
  for (let index = 0; index < value.length; index += 1) {
    hash = (Math.imul(hash, 31) + value.charCodeAt(index)) | 0;
  }
  return (hash >>> 0).toString(36).toUpperCase();
}

function identifier(value) {
  const normalized = String(value);
  assert(/^[a-z][a-z0-9_]{0,62}$/.test(normalized), `unsafe identifier ${normalized}`);
  return `"${normalized}"`;
}

function safeDatabase(database) {
  assert(/^jdy_a167_(?:mig|fresh)_[a-f0-9]{12}$/.test(database), `unsafe database ${database}`);
  return database;
}

function psql(database, statement) {
  ensureRunning();
  return execFileSync(
    "docker",
    ["exec", container, "psql", "-X", "-v", "ON_ERROR_STOP=1", "-U", databaseUser, "-d", safeDatabase(database), "-tAq", "-c", statement],
    { encoding: "utf8", maxBuffer: 30 * 1024 * 1024 }
  ).trim();
}

async function psqlFile(database, file) {
  const statement = await readFile(file, "utf8");
  ensureRunning();
  return execFileSync(
    "docker",
    ["exec", container, "psql", "-X", "-v", "ON_ERROR_STOP=1", "-U", databaseUser, "-d", safeDatabase(database), "-tAq", "-c", statement],
    { encoding: "utf8", maxBuffer: 30 * 1024 * 1024 }
  ).trim();
}

async function expectPsqlFileFailure(database, file, messagePattern) {
  try {
    await psqlFile(database, file);
  } catch (error) {
    const output = `${String(error?.stdout ?? "")}\n${String(error?.stderr ?? "")}\n${String(error)}`;
    assert(messagePattern.test(output), "expected migration refusal was not reported", output.split(/\r?\n/).slice(-20));
    return output.split(/\r?\n/).filter(Boolean).slice(-12);
  }
  throw new Error(`migration ${path.basename(file)} unexpectedly accepted an unsafe fixture`);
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

async function flyway(database, target = null) {
  ensureRunning();
  if (target == null) return migrateLatest(database);
  assert([109, 111, 118, 121, 122, 123].includes(target), "unexpected historical migration target");
  const args = [
    "org.flywaydb:flyway-maven-plugin:11.7.2:migrate",
    `-Dflyway.url=jdbc:postgresql://127.0.0.1:5432/${safeDatabase(database)}`,
    `-Dflyway.user=${databaseUser}`,
    `-Dflyway.password=${databasePassword}`,
    `-Dflyway.locations=filesystem:${migrationDir}`
  ];
  if (target != null) args.push(`-Dflyway.target=${target}`);
  try {
    return execFileSync("./scripts/backend-test.sh", args, {
      cwd: rootDir,
      encoding: "utf8",
      maxBuffer: 40 * 1024 * 1024
    }).trim().split(/\r?\n/).slice(-12);
  } catch (error) {
    const stdout = String(error?.stdout ?? "").trim().split(/\r?\n/).slice(-40).join("\n");
    const stderr = String(error?.stderr ?? "").trim().split(/\r?\n/).slice(-40).join("\n");
    throw new Error(`Flyway migration failed for ${safeDatabase(database)}${target == null ? "" : ` at target ${target}`}\nstdout:\n${stdout}\nstderr:\n${stderr}`, { cause: error });
  }
}

function expectFlywayFailure(database, messagePattern) {
  ensureRunning();
  const args = [
    "org.flywaydb:flyway-maven-plugin:11.7.2:migrate",
    `-Dflyway.url=jdbc:postgresql://127.0.0.1:5432/${safeDatabase(database)}`,
    `-Dflyway.user=${databaseUser}`,
    `-Dflyway.password=${databasePassword}`,
    `-Dflyway.locations=filesystem:${migrationDir}`,
    "-Dflyway.target=120"
  ];
  try {
    execFileSync("./scripts/backend-test.sh", args, {
      cwd: rootDir,
      encoding: "utf8",
      maxBuffer: 40 * 1024 * 1024
    });
  } catch (error) {
    const output = `${String(error?.stdout ?? "")}\n${String(error?.stderr ?? "")}\n${String(error)}`;
    assert(messagePattern.test(output), "expected Flyway refusal was not reported", output.split(/\r?\n/).slice(-40));
    return output.split(/\r?\n/).filter(Boolean).slice(-20);
  }
  throw new Error(`Flyway unexpectedly accepted a migration fixture in ${safeDatabase(database)}`);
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
  assertPublishedMigrationHistory(rows, "A167 complete migration history");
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
  const name = `a167-migration-${token}-${purpose}-${processes.length + 1}`;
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

function topology(database, schema) {
  return json(database, `
    SELECT jsonb_build_object(
      'tables', (SELECT count(*) FROM public.sys_tenant_managed_table),
      'pk', count(*) FILTER (WHERE constraint_row.contype='p'),
      'uk', count(*) FILTER (WHERE constraint_row.contype='u'),
      'fk', count(*) FILTER (WHERE constraint_row.contype='f'),
      'check', count(*) FILTER (WHERE constraint_row.contype='c')
    )::text
    FROM pg_constraint constraint_row
    JOIN pg_class table_row ON table_row.oid=constraint_row.conrelid
    JOIN pg_namespace schema_row ON schema_row.oid=table_row.relnamespace
    JOIN public.sys_tenant_managed_table managed ON managed.table_name=table_row.relname
    WHERE schema_row.nspname=${literal(schema)}
  `);
}

function lifecycleSemantics(database, schema) {
  return json(database, `
    SELECT jsonb_build_object(
      'postingVersionColumns', (
        SELECT count(*) FROM information_schema.columns
        WHERE table_schema=${literal(schema)} AND table_name='cash_transfer_fact' AND column_name='posting_version'
      ),
      'postingVersionNotNull', COALESCE((
        SELECT attribute.attnotnull
        FROM pg_attribute attribute
        WHERE attribute.attrelid=to_regclass(${literal(`${schema}.cash_transfer_fact`)})
          AND attribute.attname='posting_version' AND attribute.attnum > 0 AND NOT attribute.attisdropped
      ), FALSE),
      'postingVersionDefaults', (
        SELECT count(*) FROM information_schema.columns
        WHERE table_schema=${literal(schema)} AND table_name='cash_transfer_fact'
          AND column_name='posting_version' AND column_default IS NOT NULL
      ),
      'postingVersionChecks', (
        SELECT count(*) FROM pg_constraint constraint_row
        WHERE constraint_row.conrelid=to_regclass(${literal(`${schema}.cash_transfer_fact`)})
          AND constraint_row.conname='ck_cash_transfer_fact_posting_version'
          AND regexp_replace(pg_get_expr(constraint_row.conbin, constraint_row.conrelid), '\\s+', '', 'g')
              IN ('posting_version>0', '(posting_version>0)')
      ),
      'lifecycleUniques', (
        SELECT count(*) FROM pg_constraint constraint_row
        WHERE constraint_row.conrelid=to_regclass(${literal(`${schema}.cash_transfer_fact`)})
          AND constraint_row.conname='uq_cash_transfer_fact_leg'
          AND pg_get_constraintdef(constraint_row.oid, TRUE)
              = 'UNIQUE (cash_transfer_id, account_id, posting_action, posting_version)'
      ),
      'factConstraints', (
        SELECT count(*) FROM pg_constraint constraint_row
        WHERE constraint_row.conrelid=to_regclass(${literal(`${schema}.cash_transfer_fact`)})
      ),
      'fixtureFacts', (
        SELECT count(*) FROM ${identifier(schema)}.cash_transfer_fact
        WHERE cash_transfer_id=${literal(cashTransferId)}::uuid
      ),
      'invalidBackfills', (
        SELECT count(*) FROM ${identifier(schema)}.cash_transfer_fact
        WHERE cash_transfer_id=${literal(cashTransferId)}::uuid
          AND NOT (
            (posting_action='AUDIT' AND posting_version=1)
            OR (posting_action='REVERSE' AND posting_version=2)
          )
      ),
      'retiredReversals', (
        SELECT count(*) FROM ${identifier(schema)}.ap_payable
        WHERE bill_no IN (
          ${literal(normalReversalBillNo)}, ${literal(redReversalBillNo)}, ${literal(returnReversalBillNo)}
        ) AND status='REVERSED'
      ),
      'activeReversals', (
        SELECT count(*) FROM ${identifier(schema)}.ap_payable
        WHERE bill_no IN (
          ${literal(normalReversalBillNo)}, ${literal(redReversalBillNo)}, ${literal(returnReversalBillNo)}
        ) AND status<>'REVERSED'
      ),
      'activeRedMainPayables', (
        SELECT count(*) FROM ${identifier(schema)}.ap_payable
        WHERE bill_no=${literal(redMainPayableBillNo)}
          AND source_bill_no=${literal(redPurchaseInNo)}
          AND status<>'REVERSED'
      )
    )::text
  `);
}

function assertLifecycleSemantics(label, actual, live) {
  const numeric = Object.fromEntries(
    Object.entries(actual).map(([key, value]) => [key, typeof value === "boolean" ? value : Number(value)])
  );
  assert(numeric.postingVersionColumns === 1, `${label} must have one posting_version column`, actual);
  assert(numeric.postingVersionNotNull === true, `${label} posting_version must be NOT NULL`, actual);
  assert(numeric.postingVersionDefaults === 0, `${label} posting_version must not have a default`, actual);
  assert(numeric.fixtureFacts === 4 && numeric.invalidBackfills === 0, `${label} posting-version backfill mismatch`, actual);
  assert(numeric.retiredReversals === 3 && numeric.activeReversals === 0, `${label} payable reversal backfill mismatch`, actual);
  assert(numeric.activeRedMainPayables === 1, `${label} red main payable must remain active`, actual);
  if (live) {
    assert(numeric.postingVersionChecks === 1, `${label} must have the positive posting-version CHECK`, actual);
    assert(numeric.lifecycleUniques === 1, `${label} must have the lifecycle-versioned UNIQUE`, actual);
  } else {
    assert(numeric.postingVersionChecks === 0 && numeric.lifecycleUniques === 0 && numeric.factConstraints === 0, `${label} backup fact table must remain data-only`, actual);
  }
}

function assertTopology(label, actual, expectedFk) {
  const normalized = Object.fromEntries(Object.entries(actual).map(([key, value]) => [key, Number(value)]));
  assert(
    normalized.tables === 90
      && normalized.pk === 90
      && normalized.uk === 87
      && normalized.fk === expectedFk
      && normalized.check === 119,
    `${label} topology mismatch`,
    normalized
  );
}

function assertLatestTopology(label, actual, expectedFk) {
  assert(Number(actual.tables) === 92 && Number(actual.pk) === 92 && Number(actual.uk) === 90
    && Number(actual.fk) === expectedFk && Number(actual.check) === 130, `${label} topology mismatch`, actual);
}

function assertHistoricalV123History() {
  const rows = json(upgradeDatabase, "SELECT COALESCE(jsonb_agg(jsonb_build_object('version',version,'script',script,'checksum',checksum,'success',success) ORDER BY installed_rank),'[]'::jsonb)::text FROM public.flyway_schema_history WHERE version IS NOT NULL");
  assertPublishedMigrationHistory(rows, "A167 V123 history");
  const expected = migrationHead.sqlSourceScripts.filter((script) => Number(script.match(/^V([0-9]+)/)[1]) <= 123);
  assert(rows.at(-1)?.version === "123" && rows.every((row) => row.success === true)
    && JSON.stringify(rows.map((row) => row.script)) === JSON.stringify(expected), "V123 history must exactly match its historical SQL source set");
  return rows;
}

function v122SchemaShape(database, schema) {
  const targetTablesSql = v122TargetTables.map(literal).join(", ");
  return json(database, `
    SELECT jsonb_build_object(
      'totalTables', (
        SELECT count(*)
        FROM information_schema.tables
        WHERE table_schema=${literal(schema)}
          AND table_type='BASE TABLE'
      ),
      'targetTables', (
        SELECT count(*)
        FROM information_schema.tables
        WHERE table_schema=${literal(schema)}
          AND table_name IN (${targetTablesSql})
          AND table_type='BASE TABLE'
      ),
      'remarkColumns', (
        SELECT count(*)
        FROM information_schema.columns
        WHERE table_schema=${literal(schema)}
          AND table_name IN (${targetTablesSql})
          AND column_name='remark'
      ),
      'exactRemarkColumns', (
        SELECT count(*)
        FROM information_schema.columns
        WHERE table_schema=${literal(schema)}
          AND table_name IN (${targetTablesSql})
          AND column_name='remark'
          AND data_type='text'
          AND is_nullable='YES'
          AND column_default IS NULL
          AND is_generated='NEVER'
          AND is_identity='NO'
      )
    )::text
  `);
}

function v122MigrationSnapshot(database) {
  return {
    shapes: {
      public: v122SchemaShape(database, "public"),
      tenant: v122SchemaShape(database, tenantSchema),
      inactiveTenant: v122SchemaShape(database, inactiveTenantSchema),
      backup: v122SchemaShape(database, backupSchema),
      sparseBackup: v122SchemaShape(database, sparseBackupSchema)
    },
    topology: {
      public: topology(database, "public"),
      tenant: topology(database, tenantSchema),
      inactiveTenant: topology(database, inactiveTenantSchema),
      backup: topology(database, backupSchema),
      sparseBackup: topology(database, sparseBackupSchema)
    }
  };
}

function v122LegacyNulls(database) {
  return json(database, `
    SELECT jsonb_build_object(
      'public', (
        SELECT count(*) FROM (
          SELECT remark FROM public.purchase_in WHERE id=${literal(normalPurchaseInId)}::uuid
          UNION ALL SELECT remark FROM public.production_material_issue WHERE id=${literal(legacyMaterialIssueId)}::uuid
          UNION ALL SELECT remark FROM public.other_stock_in WHERE id=${literal(legacyOtherStockInId)}::uuid
          UNION ALL SELECT remark FROM public.other_stock_out WHERE id=${literal(legacyOtherStockOutId)}::uuid
          UNION ALL SELECT remark FROM public.stock_count_gain WHERE id=${literal(legacyStockCountGainId)}::uuid
          UNION ALL SELECT remark FROM public.stock_count_loss WHERE id=${literal(legacyStockCountLossId)}::uuid
        ) legacy_rows WHERE remark IS NULL
      ),
      'tenant', (
        SELECT count(*) FROM (
          SELECT remark FROM ${identifier(tenantSchema)}.purchase_in WHERE id=${literal(normalPurchaseInId)}::uuid
          UNION ALL SELECT remark FROM ${identifier(tenantSchema)}.production_material_issue WHERE id=${literal(legacyMaterialIssueId)}::uuid
          UNION ALL SELECT remark FROM ${identifier(tenantSchema)}.other_stock_in WHERE id=${literal(legacyOtherStockInId)}::uuid
          UNION ALL SELECT remark FROM ${identifier(tenantSchema)}.other_stock_out WHERE id=${literal(legacyOtherStockOutId)}::uuid
          UNION ALL SELECT remark FROM ${identifier(tenantSchema)}.stock_count_gain WHERE id=${literal(legacyStockCountGainId)}::uuid
          UNION ALL SELECT remark FROM ${identifier(tenantSchema)}.stock_count_loss WHERE id=${literal(legacyStockCountLossId)}::uuid
        ) legacy_rows WHERE remark IS NULL
      ),
      'inactiveTenant', (
        SELECT count(*) FROM (
          SELECT remark FROM ${identifier(inactiveTenantSchema)}.purchase_in WHERE id=${literal(normalPurchaseInId)}::uuid
          UNION ALL SELECT remark FROM ${identifier(inactiveTenantSchema)}.production_material_issue WHERE id=${literal(legacyMaterialIssueId)}::uuid
          UNION ALL SELECT remark FROM ${identifier(inactiveTenantSchema)}.other_stock_in WHERE id=${literal(legacyOtherStockInId)}::uuid
          UNION ALL SELECT remark FROM ${identifier(inactiveTenantSchema)}.other_stock_out WHERE id=${literal(legacyOtherStockOutId)}::uuid
          UNION ALL SELECT remark FROM ${identifier(inactiveTenantSchema)}.stock_count_gain WHERE id=${literal(legacyStockCountGainId)}::uuid
          UNION ALL SELECT remark FROM ${identifier(inactiveTenantSchema)}.stock_count_loss WHERE id=${literal(legacyStockCountLossId)}::uuid
        ) legacy_rows WHERE remark IS NULL
      ),
      'backup', (
        SELECT count(*) FROM (
          SELECT remark FROM ${identifier(backupSchema)}.purchase_in WHERE id=${literal(normalPurchaseInId)}::uuid
          UNION ALL SELECT remark FROM ${identifier(backupSchema)}.production_material_issue WHERE id=${literal(legacyMaterialIssueId)}::uuid
          UNION ALL SELECT remark FROM ${identifier(backupSchema)}.other_stock_in WHERE id=${literal(legacyOtherStockInId)}::uuid
          UNION ALL SELECT remark FROM ${identifier(backupSchema)}.other_stock_out WHERE id=${literal(legacyOtherStockOutId)}::uuid
          UNION ALL SELECT remark FROM ${identifier(backupSchema)}.stock_count_gain WHERE id=${literal(legacyStockCountGainId)}::uuid
          UNION ALL SELECT remark FROM ${identifier(backupSchema)}.stock_count_loss WHERE id=${literal(legacyStockCountLossId)}::uuid
        ) legacy_rows WHERE remark IS NULL
      ),
      'sparseBackup', (
        SELECT count(*)
        FROM ${identifier(sparseBackupSchema)}.purchase_in
        WHERE id=${literal(normalPurchaseInId)}::uuid AND remark IS NULL
      )
    )::text
  `);
}

function assertV122ExactShape(label, actual, expectedTables) {
  const normalized = Object.fromEntries(Object.entries(actual).map(([key, value]) => [key, Number(value)]));
  assert(
    normalized.targetTables === expectedTables
      && normalized.remarkColumns === expectedTables
      && normalized.exactRemarkColumns === expectedTables,
    `${label} V122 remark shape mismatch`,
    normalized
  );
}

function assertV122AbsentShape(label, actual, expectedTables) {
  const normalized = Object.fromEntries(Object.entries(actual).map(([key, value]) => [key, Number(value)]));
  assert(
    normalized.targetTables === expectedTables
      && normalized.remarkColumns === 0
      && normalized.exactRemarkColumns === 0,
    `${label} must expose the expected pre-V122 tables without a remark column`,
    normalized
  );
}

function assertV122LegacyNulls(actual) {
  const normalized = Object.fromEntries(Object.entries(actual).map(([key, value]) => [key, Number(value)]));
  assert(
    normalized.public === 6
      && normalized.tenant === 6
      && normalized.inactiveTenant === 6
      && normalized.backup === 6
      && normalized.sparseBackup === 1,
    "V122 must preserve SQL NULL for every pre-existing standard-document header row",
    normalized
  );
}

function v123PairValuesSql() {
  return v123TargetPairs
    .map(([tableName, columnName]) => `(${literal(tableName)}, ${literal(columnName)})`)
    .join(", ");
}

function v123SchemaShape(database, schema) {
  const targetPairsSql = v123PairValuesSql();
  return json(database, `
    WITH target_pairs(table_name, column_name) AS (
      VALUES ${targetPairsSql}
    )
    SELECT jsonb_build_object(
      'totalTables', (
        SELECT count(*)
        FROM information_schema.tables
        WHERE table_schema=${literal(schema)}
          AND table_type='BASE TABLE'
      ),
      'targetTables', (
        SELECT count(*)
        FROM information_schema.tables table_row
        JOIN (SELECT DISTINCT table_name FROM target_pairs) target
          ON target.table_name=table_row.table_name
        WHERE table_row.table_schema=${literal(schema)}
          AND table_row.table_type='BASE TABLE'
      ),
      'targetColumns', (
        SELECT count(*)
        FROM information_schema.columns column_row
        JOIN target_pairs target
          ON target.table_name=column_row.table_name
         AND target.column_name=column_row.column_name
        WHERE column_row.table_schema=${literal(schema)}
      ),
      'exactColumns', (
        SELECT count(*)
        FROM information_schema.columns column_row
        JOIN target_pairs target
          ON target.table_name=column_row.table_name
         AND target.column_name=column_row.column_name
        WHERE column_row.table_schema=${literal(schema)}
          AND column_row.data_type='text'
          AND column_row.is_nullable='YES'
          AND column_row.column_default IS NULL
          AND column_row.is_generated='NEVER'
          AND column_row.is_identity='NO'
      )
    )::text
  `);
}

function v123MigrationSnapshot(database) {
  return {
    shapes: {
      public: v123SchemaShape(database, "public"),
      tenant: v123SchemaShape(database, tenantSchema),
      inactiveTenant: v123SchemaShape(database, inactiveTenantSchema),
      backup: v123SchemaShape(database, backupSchema),
      sparseBackup: v123SchemaShape(database, sparseBackupSchema)
    },
    topology: {
      public: topology(database, "public"),
      tenant: topology(database, tenantSchema),
      inactiveTenant: topology(database, inactiveTenantSchema),
      backup: topology(database, backupSchema),
      sparseBackup: topology(database, sparseBackupSchema)
    }
  };
}

function v123LegacyNullCountSql(schema) {
  const qualified = (tableName) => `${identifier(schema)}.${tableName}`;
  return `
    SELECT count(*)
    FROM (
      SELECT line_remark AS value FROM ${qualified("prod_bom_line")} WHERE id=${literal(legacyBomLineId)}::uuid
      UNION ALL SELECT line_remark FROM ${qualified("production_plan_line")} WHERE id=${literal(legacyPlanLineId)}::uuid
      UNION ALL SELECT product_line_remark_snapshot FROM ${qualified("production_task")} WHERE id=${literal(legacyRemarkTaskId)}::uuid
      UNION ALL SELECT line_remark_snapshot FROM ${qualified("production_task_material_snapshot")} WHERE id=${literal(legacyTaskMaterialSnapshotId)}::uuid
      UNION ALL SELECT line_remark FROM ${qualified("production_material_issue_line")} WHERE id=${literal(legacyMaterialIssueLineId)}::uuid
      UNION ALL SELECT line_remark FROM ${qualified("production_completion_line")} WHERE id=${literal(legacyCompletionLineId)}::uuid
    ) legacy_rows
    WHERE value IS NULL
  `;
}

function v123LegacyNulls(database) {
  return json(database, `
    SELECT jsonb_build_object(
      'public', (${v123LegacyNullCountSql("public")}),
      'tenant', (${v123LegacyNullCountSql(tenantSchema)}),
      'inactiveTenant', (${v123LegacyNullCountSql(inactiveTenantSchema)}),
      'backup', (${v123LegacyNullCountSql(backupSchema)}),
      'sparseBackup', (
        SELECT count(*)
        FROM ${identifier(sparseBackupSchema)}.production_completion_line
        WHERE id=${literal(legacyCompletionLineId)}::uuid
          AND line_remark IS NULL
      )
    )::text
  `);
}

function assertV123ExactShape(label, actual, expectedTables) {
  const normalized = Object.fromEntries(Object.entries(actual).map(([key, value]) => [key, Number(value)]));
  assert(
    normalized.targetTables === expectedTables
      && normalized.targetColumns === expectedTables
      && normalized.exactColumns === expectedTables,
    `${label} V123 line remark snapshot shape mismatch`,
    normalized
  );
}

function assertV123AbsentShape(label, actual, expectedTables) {
  const normalized = Object.fromEntries(Object.entries(actual).map(([key, value]) => [key, Number(value)]));
  assert(
    normalized.targetTables === expectedTables
      && normalized.targetColumns === 0
      && normalized.exactColumns === 0,
    `${label} must expose the expected pre-V123 tables without line remark snapshot columns`,
    normalized
  );
}

function assertV123LegacyNulls(actual) {
  const normalized = Object.fromEntries(Object.entries(actual).map(([key, value]) => [key, Number(value)]));
  assert(
    normalized.public === 6
      && normalized.tenant === 6
      && normalized.inactiveTenant === 6
      && normalized.backup === 6
      && normalized.sparseBackup === 1,
    "V123 must preserve SQL NULL for every pre-existing source, snapshot and target line remark",
    normalized
  );
}

function v123LegacyFixtureStatements(schema) {
  const target = identifier(schema);
  return `
    INSERT INTO ${target}.production_task (
      id, bill_no, bom_id, product_id, warehouse_id, qty, status, plan_id
    )
    SELECT
      ${literal(legacyRemarkTaskId)}::uuid, 'SCRW-A167-LEGACY-REMARK',
      ${literal(bomId)}::uuid, ${literal(productId)}::uuid,
      ${literal(warehouseId)}::uuid, 1, 'DRAFT', plan.id
    FROM ${target}.production_plan plan
    WHERE plan.bill_no=${literal(legacyPlanNo)}
      AND NOT EXISTS (
        SELECT 1 FROM ${target}.production_task
        WHERE id=${literal(legacyRemarkTaskId)}::uuid
      );
    INSERT INTO ${target}.production_completion (id, bill_no, task_id, qty, status)
    SELECT ${literal(legacyCompletionId)}::uuid, 'SCRK-A167-LEGACY-REMARK',
           ${literal(legacyRemarkTaskId)}::uuid, 1, 'DRAFT'
    WHERE NOT EXISTS (
      SELECT 1 FROM ${target}.production_completion WHERE id=${literal(legacyCompletionId)}::uuid
    );
    INSERT INTO ${target}.prod_bom_line (id, bom_id, line_no, material_id, qty)
    VALUES (
      ${literal(legacyBomLineId)}::uuid, ${literal(bomId)}::uuid, 1,
      ${literal(productId)}::uuid, 1
    );
    INSERT INTO ${target}.production_plan_line (
      id, plan_id, line_no, bom_id, product_id,
      product_code_snapshot, product_name_snapshot, warehouse_id,
      bom_code_snapshot, bom_version_no, planned_qty
    )
    SELECT
      ${literal(legacyPlanLineId)}::uuid, plan.id, 2, ${literal(bomId)}::uuid,
      ${literal(productId)}::uuid, 'A167-FG', 'A167 migration product',
      ${literal(warehouseId)}::uuid, 'A167-BOM', 1, 1
    FROM ${target}.production_plan plan
    WHERE plan.bill_no=${literal(legacyPlanNo)};
    INSERT INTO ${target}.production_task_material_snapshot (
      id, task_id, line_no, source_bom_line_id, product_id, unit_qty, required_qty
    ) VALUES (
      ${literal(legacyTaskMaterialSnapshotId)}::uuid,
      ${literal(legacyRemarkTaskId)}::uuid, 1, ${literal(legacyBomLineId)}::uuid,
      ${literal(productId)}::uuid, 1, 1
    );
    INSERT INTO ${target}.production_material_issue_line (
      id, issue_id, line_no, product_id, warehouse_id, qty, unit_price, amount
    ) VALUES (
      ${literal(legacyMaterialIssueLineId)}::uuid,
      ${literal(legacyMaterialIssueId)}::uuid, 1, ${literal(productId)}::uuid,
      ${literal(warehouseId)}::uuid, 1, 1, 1
    );
    INSERT INTO ${target}.production_completion_line (
      id, completion_id, line_no, product_id, warehouse_id, qty, unit_price, amount
    ) VALUES (
      ${literal(legacyCompletionLineId)}::uuid,
      ${literal(legacyCompletionId)}::uuid, 1, ${literal(productId)}::uuid,
      ${literal(warehouseId)}::uuid, 1, 1, 1
    );
  `;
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
  result.upgrade.flywayV109 = await flyway(upgradeDatabase, 109);
  psql(upgradeDatabase, `
    INSERT INTO public.md_product_category (id, code, name, enabled, audit_status)
    VALUES (${literal(categoryId)}::uuid, 'A167-CATEGORY', 'A167 migration category', TRUE, 'AUDITED');
    INSERT INTO public.md_unit (id, code, name, decimal_places, enabled, audit_status)
    VALUES (${literal(unitId)}::uuid, 'A167-UNIT', 'A167 migration unit', 4, TRUE, 'AUDITED');
    INSERT INTO public.md_warehouse (id, code, name, enabled, audit_status)
    VALUES (${literal(warehouseId)}::uuid, 'A167-WH', 'A167 migration warehouse', TRUE, 'AUDITED');
    INSERT INTO public.md_supplier (id, code, name, enabled, audit_status)
    VALUES (${literal(supplierId)}::uuid, 'A167-SUPPLIER', 'A167 migration supplier', TRUE, 'AUDITED');
    INSERT INTO public.md_financial_account (
      id, system_no, code, name, account_type, currency, enabled, audit_status
    ) VALUES
      (${literal(sourceAccountId)}::uuid, 799990001, 'A167-CASH-SOURCE', 'A167 source account', 'CASH', 'CNY', TRUE, 'AUDITED'),
      (${literal(targetAccountId)}::uuid, 799990002, 'A167-CASH-TARGET', 'A167 target account', 'CASH', 'CNY', TRUE, 'AUDITED');
    INSERT INTO public.md_product (
      id, code, name, spec, unit, enabled, audit_status, is_inventory, is_produce,
      default_warehouse_code, default_warehouse_id, product_category_id, unit_id
    ) VALUES (
      ${literal(productId)}::uuid, 'A167-FG', 'A167 migration product', 'A167', '件',
      TRUE, 'AUDITED', TRUE, TRUE, 'A167-WH', ${literal(warehouseId)}::uuid,
      ${literal(categoryId)}::uuid, ${literal(unitId)}::uuid
    );
    INSERT INTO public.prod_bom (id, code, product_id, qty, enabled, version_no, is_current, audit_status)
    VALUES (${literal(bomId)}::uuid, 'A167-BOM', ${literal(productId)}::uuid, 1, TRUE, 1, TRUE, 'AUDITED');
    INSERT INTO public.purchase_in (
      id, bill_no, red_source_bill_id, supplier_id, bill_date, status, total_amount, currency
    ) VALUES
      (${literal(normalPurchaseInId)}::uuid, ${literal(normalPurchaseInNo)}, NULL,
       ${literal(supplierId)}::uuid, DATE '2026-08-09', 'AUDITED', 10, 'CNY'),
      (${literal(redOriginalPurchaseInId)}::uuid, ${literal(redOriginalPurchaseInNo)}, NULL,
       ${literal(supplierId)}::uuid, DATE '2026-08-09', 'AUDITED', 11, 'CNY'),
      (${literal(redPurchaseInId)}::uuid, ${literal(redPurchaseInNo)}, ${literal(redOriginalPurchaseInId)}::uuid,
       ${literal(supplierId)}::uuid, DATE '2026-08-09', 'AUDITED', -11, 'CNY');
    INSERT INTO public.purchase_return (
      id, bill_no, supplier_id, bill_date, status, total_amount
    ) VALUES (
      ${literal(purchaseReturnId)}::uuid, ${literal(purchaseReturnNo)},
      ${literal(supplierId)}::uuid, DATE '2026-08-09', 'AUDITED', 4
    );
    INSERT INTO public.ap_payable (
      bill_no, source_bill_no, supplier_id, bill_date, amount, paid_amount, status, currency
    ) VALUES
      (${literal(normalReversalBillNo)}, ${literal(normalPurchaseInNo)},
       ${literal(supplierId)}::uuid, DATE '2026-08-09', -10, 0, 'OPEN', 'CNY'),
      (${literal(redMainPayableBillNo)}, ${literal(redPurchaseInNo)},
       ${literal(supplierId)}::uuid, DATE '2026-08-09', -11, 0, 'OPEN', 'CNY'),
      (${literal(redReversalBillNo)}, ${literal(redPurchaseInNo)},
       ${literal(supplierId)}::uuid, DATE '2026-08-09', 11, 0, 'OPEN', 'CNY'),
      (${literal(returnReversalBillNo)}, ${literal(purchaseReturnNo)},
       ${literal(supplierId)}::uuid, DATE '2026-08-09', 4, 0, 'OPEN', 'CNY');
    INSERT INTO public.cash_transfer (
      id, bill_no, bill_date, source_account_id, target_account_id,
      currency, amount, status, audited_at
    ) VALUES (
      ${literal(cashTransferId)}::uuid, ${literal(cashTransferNo)}, DATE '2026-08-09',
      ${literal(sourceAccountId)}::uuid, ${literal(targetAccountId)}::uuid,
      'CNY', 12.50, 'AUDITED', now()
    );
    INSERT INTO public.cash_transfer_fact (
      cash_transfer_id, account_id, currency, amount_delta, posting_action
    ) VALUES
      (${literal(cashTransferId)}::uuid, ${literal(sourceAccountId)}::uuid, 'CNY', -12.50, 'AUDIT'),
      (${literal(cashTransferId)}::uuid, ${literal(targetAccountId)}::uuid, 'CNY', 12.50, 'AUDIT'),
      (${literal(cashTransferId)}::uuid, ${literal(sourceAccountId)}::uuid, 'CNY', 12.50, 'REVERSE'),
      (${literal(cashTransferId)}::uuid, ${literal(targetAccountId)}::uuid, 'CNY', -12.50, 'REVERSE');
    INSERT INTO public.production_plan (
      bill_no, bom_id, product_id, warehouse_id, planned_qty,
      product_code_snapshot, product_name_snapshot, product_spec_snapshot,
      product_unit_snapshot, net_weight_snapshot, gross_weight_snapshot,
      department_code, bom_code_snapshot, bom_version_no,
      plan_delivery_date, in_progress_qty, source_type, status
    )
    VALUES (
      ${literal(legacyPlanNo)}, ${literal(bomId)}::uuid, ${literal(productId)}::uuid,
      ${literal(warehouseId)}::uuid, 7, 'A167-FG', 'A167 migration product', 'A167',
      '件', NULL, NULL, NULL, 'A167-BOM', 1, DATE '2026-08-15', 0, 'SELF', 'AUDITED'
    );

    INSERT INTO public.sys_account_set (
      id, code, name, environment, database_name, schema_name,
      attachment_prefix, redis_key_prefix, accounting_period, business_period,
      enabled, initialized
    ) VALUES (
      ${literal(tenantId)}::uuid, 'A167-MIG', 'A167 migration tenant',
      'A167 regression', ${literal(upgradeDatabase)}, ${literal(tenantSchema)},
      'account-sets/A167-MIG', 'A167-MIG', '2026-08', '2026-08', TRUE, TRUE
    ), (
      ${literal(inactiveTenantId)}::uuid, 'A167-INACTIVE', 'A167 inactive migration tenant',
      'A167 regression', ${literal(upgradeDatabase)}, ${literal(inactiveTenantSchema)},
      'account-sets/A167-INACTIVE', 'A167-INACTIVE', '2026-08', '2026-08', FALSE, FALSE
    );
    SELECT public.jdy_sync_tenant_schema(${literal(tenantSchema)}, TRUE);
    SELECT public.jdy_sync_tenant_schema(${literal(inactiveTenantSchema)}, TRUE);

    INSERT INTO ${identifier(tenantSchema)}.md_supplier
    SELECT * FROM public.md_supplier WHERE id=${literal(supplierId)}::uuid;
    INSERT INTO ${identifier(tenantSchema)}.md_financial_account
    SELECT * FROM public.md_financial_account WHERE id IN (${literal(sourceAccountId)}::uuid, ${literal(targetAccountId)}::uuid);
    INSERT INTO ${identifier(tenantSchema)}.purchase_in
    SELECT * FROM public.purchase_in WHERE id IN (
      ${literal(normalPurchaseInId)}::uuid,
      ${literal(redOriginalPurchaseInId)}::uuid,
      ${literal(redPurchaseInId)}::uuid
    );
    INSERT INTO ${identifier(tenantSchema)}.purchase_return
    SELECT * FROM public.purchase_return WHERE id=${literal(purchaseReturnId)}::uuid;
    INSERT INTO ${identifier(tenantSchema)}.ap_payable
    SELECT * FROM public.ap_payable WHERE source_bill_no IN (
      ${literal(normalPurchaseInNo)},
      ${literal(redPurchaseInNo)},
      ${literal(purchaseReturnNo)}
    );
    INSERT INTO ${identifier(tenantSchema)}.cash_transfer
    SELECT * FROM public.cash_transfer WHERE id=${literal(cashTransferId)}::uuid;
    INSERT INTO ${identifier(tenantSchema)}.cash_transfer_fact
    SELECT * FROM public.cash_transfer_fact WHERE cash_transfer_id=${literal(cashTransferId)}::uuid;

    INSERT INTO ${identifier(inactiveTenantSchema)}.md_supplier
    SELECT * FROM public.md_supplier WHERE id=${literal(supplierId)}::uuid;
    INSERT INTO ${identifier(inactiveTenantSchema)}.md_financial_account
    SELECT * FROM public.md_financial_account WHERE id IN (${literal(sourceAccountId)}::uuid, ${literal(targetAccountId)}::uuid);
    INSERT INTO ${identifier(inactiveTenantSchema)}.purchase_in
    SELECT * FROM public.purchase_in WHERE id IN (
      ${literal(normalPurchaseInId)}::uuid,
      ${literal(redOriginalPurchaseInId)}::uuid,
      ${literal(redPurchaseInId)}::uuid
    );
    INSERT INTO ${identifier(inactiveTenantSchema)}.purchase_return
    SELECT * FROM public.purchase_return WHERE id=${literal(purchaseReturnId)}::uuid;
    INSERT INTO ${identifier(inactiveTenantSchema)}.ap_payable
    SELECT * FROM public.ap_payable WHERE source_bill_no IN (
      ${literal(normalPurchaseInNo)},
      ${literal(redPurchaseInNo)},
      ${literal(purchaseReturnNo)}
    );
    INSERT INTO ${identifier(inactiveTenantSchema)}.cash_transfer
    SELECT * FROM public.cash_transfer WHERE id=${literal(cashTransferId)}::uuid;
    INSERT INTO ${identifier(inactiveTenantSchema)}.cash_transfer_fact
    SELECT * FROM public.cash_transfer_fact WHERE cash_transfer_id=${literal(cashTransferId)}::uuid;

    DO $fixture$
    DECLARE
      managed RECORD;
      admin_id UUID;
      copied_count INTEGER := 0;
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM public.production_plan WHERE bill_no=${literal(legacyPlanNo)}) THEN
        RAISE EXCEPTION 'A167 legacy production plan fixture could not be created';
      END IF;
      CREATE SCHEMA ${identifier(backupSchema)};
      FOR managed IN SELECT table_name FROM public.sys_tenant_managed_table ORDER BY restore_order, table_name
      LOOP
        EXECUTE format('CREATE TABLE %I.%I AS TABLE public.%I', ${literal(backupSchema)}, managed.table_name, managed.table_name);
        copied_count := copied_count + 1;
      END LOOP;
      IF copied_count <> 86 THEN
        RAISE EXCEPTION 'A167 historical backup expected 86 V109 tables, got %', copied_count;
      END IF;
      SELECT id INTO STRICT admin_id FROM public.sys_user WHERE username='admin';
      INSERT INTO public.sys_account_set_backup (
        id, account_set_id, account_set_code, account_set_name,
        backup_name, backup_schema_name, attachment_prefix,
        table_count, row_count, created_by
      ) VALUES (
        ${literal(backupId)}::uuid, ${literal(tenantId)}::uuid,
        'A167-MIG', 'A167 migration tenant', 'A167 historical backup',
        ${literal(backupSchema)}, '', 86, 1, admin_id
      );
    END $fixture$;
  `);

  result.upgrade.flywayV111 = await flyway(upgradeDatabase, 111);
  assert(psql(upgradeDatabase, "SELECT max(version::integer) FROM public.flyway_schema_history WHERE success") === "111", "staged upgrade must reach V111");
  psql(upgradeDatabase, `
    INSERT INTO public.production_task (
      id, bill_no, bom_id, product_id, warehouse_id, qty, status, plan_id
    ) SELECT
      ${literal(legacyRemarkTaskId)}::uuid, 'SCRW-A167-LEGACY-REMARK',
      ${literal(bomId)}::uuid, ${literal(productId)}::uuid, ${literal(warehouseId)}::uuid,
      1, 'DRAFT', plan.id
    FROM public.production_plan plan
    WHERE plan.bill_no=${literal(legacyPlanNo)};
    INSERT INTO public.production_completion (id, bill_no, task_id, qty, status)
    VALUES (${literal(legacyCompletionId)}::uuid, 'SCRK-A167-LEGACY-REMARK', ${literal(legacyRemarkTaskId)}::uuid, 1, 'DRAFT');
    INSERT INTO public.stock_transfer (id, bill_no, bill_date, status)
    VALUES (${literal(legacyTransferId)}::uuid, 'DBD-A167-LEGACY-REMARK', DATE '2026-08-16', 'DRAFT');
    INSERT INTO public.stock_count (id, bill_no, bill_date, status)
    VALUES (${literal(legacyCountId)}::uuid, 'PD-A167-LEGACY-REMARK', DATE '2026-08-16', 'DRAFT');
    INSERT INTO ${identifier(backupSchema)}.production_completion (id, bill_no, task_id, qty, status)
    VALUES (${literal(legacyCompletionId)}::uuid, 'SCRK-A167-LEGACY-REMARK', ${literal(legacyRemarkTaskId)}::uuid, 1, 'DRAFT');
    INSERT INTO ${identifier(backupSchema)}.stock_transfer (id, bill_no, bill_date, status)
    VALUES (${literal(legacyTransferId)}::uuid, 'DBD-A167-LEGACY-REMARK', DATE '2026-08-16', 'DRAFT');
    INSERT INTO ${identifier(backupSchema)}.stock_count (id, bill_no, bill_date, status)
    VALUES (${literal(legacyCountId)}::uuid, 'PD-A167-LEGACY-REMARK', DATE '2026-08-16', 'DRAFT');
    INSERT INTO ${identifier(backupSchema)}.purchase_requisition_line (id, qty, planned_qty, updated_at)
    VALUES
      (${literal(draftRequisitionLineId)}::uuid, 10, 10, TIMESTAMPTZ '2026-01-01 00:00:00+00'),
      (${literal(auditedRequisitionLineId)}::uuid, 7, 0, TIMESTAMPTZ '2026-01-01 00:00:00+00');
    INSERT INTO ${identifier(backupSchema)}.purchase_plan (id, status)
    VALUES
      (${literal(draftPurchasePlanId)}::uuid, 'DRAFT'),
      (${literal(auditedPurchasePlanId)}::uuid, 'AUDITED');
    INSERT INTO ${identifier(backupSchema)}.purchase_plan_line (
      id, plan_id, source_requisition_line_id, product_id,
      product_code_snapshot, product_name_snapshot, qty
    )
    VALUES
      (gen_random_uuid(), ${literal(draftPurchasePlanId)}::uuid, ${literal(draftRequisitionLineId)}::uuid,
       ${literal(productId)}::uuid, 'A167-FG', 'A167 migration product', 10),
      (gen_random_uuid(), ${literal(auditedPurchasePlanId)}::uuid, ${literal(auditedRequisitionLineId)}::uuid,
       ${literal(productId)}::uuid, 'A167-FG', 'A167 migration product', 7);
    INSERT INTO public.ap_payable (
      id, bill_no, source_bill_no, supplier_id, bill_date,
      amount, paid_amount, status, currency, created_at, updated_at
    ) VALUES
      (
        ${literal(redDecoyPayableId)}::uuid, ${literal(redDecoyBillNo)},
        ${literal(redPurchaseInNo)}, ${literal(supplierId)}::uuid, DATE '2026-08-09',
        11, 0, 'OPEN', 'CNY',
        TIMESTAMPTZ '2025-02-01 00:00:00+00', TIMESTAMPTZ '2025-02-01 00:00:00+00'
      ),
      (
        ${literal(preexistingRedPayableId)}::uuid, ${literal(preexistingRedBillNo)},
        ${literal(redPurchaseInNo)}, ${literal(supplierId)}::uuid, DATE '2026-08-09',
        11, 0, 'REVERSED', 'CNY',
        TIMESTAMPTZ '2025-02-02 00:00:00+00', TIMESTAMPTZ '2025-02-02 00:00:00+00'
      );
  `);
  const staleReservations = json(upgradeDatabase, `
    SELECT jsonb_build_object(
      'draftQty', (SELECT planned_qty FROM ${identifier(backupSchema)}.purchase_requisition_line WHERE id=${literal(draftRequisitionLineId)}::uuid),
      'auditedQty', (SELECT planned_qty FROM ${identifier(backupSchema)}.purchase_requisition_line WHERE id=${literal(auditedRequisitionLineId)}::uuid)
    )::text
  `);
  assert(Number(staleReservations.draftQty) === 10 && Number(staleReservations.auditedQty) === 0, "V111 backup fixture must contain stale draft/audited reservations", staleReservations);

  const redShapeBeforeV118 = json(upgradeDatabase, `
    SELECT jsonb_build_object(
      'mainStatus', (SELECT status FROM public.ap_payable WHERE bill_no=${literal(redMainPayableBillNo)}),
      'reversalStatus', (SELECT status FROM public.ap_payable WHERE bill_no=${literal(redReversalBillNo)}),
      'reversalUpdatedAt', (SELECT updated_at FROM public.ap_payable WHERE bill_no=${literal(redReversalBillNo)}),
      'decoyStatus', (SELECT status FROM public.ap_payable WHERE id=${literal(redDecoyPayableId)}::uuid),
      'decoyUpdatedAt', (SELECT updated_at FROM public.ap_payable WHERE id=${literal(redDecoyPayableId)}::uuid),
      'preexistingStatus', (SELECT status FROM public.ap_payable WHERE id=${literal(preexistingRedPayableId)}::uuid),
      'preexistingUpdatedAt', (SELECT updated_at FROM public.ap_payable WHERE id=${literal(preexistingRedPayableId)}::uuid),
      'inactiveReversalStatus', (
        SELECT status FROM ${identifier(inactiveTenantSchema)}.ap_payable
        WHERE bill_no=${literal(redReversalBillNo)}
      )
    )::text
  `);
  result.upgrade.flywayV118 = await flyway(upgradeDatabase, 118);
  assert(
    psql(upgradeDatabase, "SELECT max(version::integer) FROM public.flyway_schema_history WHERE success") === "118",
    "staged upgrade must reach V118 before the committed-boundary fixture"
  );
  const redShapeAfterV118 = json(upgradeDatabase, `
    SELECT jsonb_build_object(
      'mainStatus', (SELECT status FROM public.ap_payable WHERE bill_no=${literal(redMainPayableBillNo)}),
      'reversalStatus', (SELECT status FROM public.ap_payable WHERE bill_no=${literal(redReversalBillNo)}),
      'reversalUpdatedAt', (SELECT updated_at FROM public.ap_payable WHERE bill_no=${literal(redReversalBillNo)}),
      'decoyStatus', (SELECT status FROM public.ap_payable WHERE id=${literal(redDecoyPayableId)}::uuid),
      'decoyUpdatedAt', (SELECT updated_at FROM public.ap_payable WHERE id=${literal(redDecoyPayableId)}::uuid),
      'preexistingStatus', (SELECT status FROM public.ap_payable WHERE id=${literal(preexistingRedPayableId)}::uuid),
      'preexistingUpdatedAt', (SELECT updated_at FROM public.ap_payable WHERE id=${literal(preexistingRedPayableId)}::uuid),
      'inactiveReversalStatus', (
        SELECT status FROM ${identifier(inactiveTenantSchema)}.ap_payable
        WHERE bill_no=${literal(redReversalBillNo)}
      )
    )::text
  `);
  assert(
    redShapeBeforeV118.mainStatus === "OPEN"
      && redShapeBeforeV118.reversalStatus === "OPEN"
      && redShapeBeforeV118.decoyStatus === "OPEN"
      && redShapeBeforeV118.preexistingStatus === "REVERSED"
      && redShapeBeforeV118.inactiveReversalStatus === "OPEN"
      && redShapeAfterV118.mainStatus === "OPEN"
      && redShapeAfterV118.reversalStatus === "REVERSED"
      && redShapeAfterV118.decoyStatus === "REVERSED"
      && redShapeAfterV118.preexistingStatus === "REVERSED"
      && redShapeAfterV118.preexistingUpdatedAt === redShapeBeforeV118.preexistingUpdatedAt
      && redShapeAfterV118.reversalUpdatedAt !== redShapeBeforeV118.reversalUpdatedAt
      && redShapeAfterV118.decoyUpdatedAt !== redShapeBeforeV118.decoyUpdatedAt
      && redShapeAfterV118.inactiveReversalStatus === "OPEN",
    "V118 must expose the broad active-scope mutation without touching disabled tenant or pre-existing history",
    { redShapeBeforeV118, redShapeAfterV118 }
  );

  // This independent blocker is deliberately added after V118 and before V119.
  // V120 must discover it only after the first ambiguity is repaired, while the
  // already-committed V119 compensation remains observable.
  psql(upgradeDatabase, `
    INSERT INTO ${identifier(backupSchema)}.purchase_return (
      id, bill_no, supplier_id, bill_date, status, total_amount
    ) VALUES (
      ${literal(unsafePurchaseReturnId)}::uuid, ${literal(unsafePurchaseReturnNo)},
      ${literal(supplierId)}::uuid, DATE '2026-08-09', 'AUDITED', 3
    );
    INSERT INTO ${identifier(backupSchema)}.ap_payable (
      id, bill_no, source_bill_no, supplier_id, bill_date,
      amount, paid_amount, status, currency
    ) VALUES (
      ${literal(unsafePayableId)}::uuid, 'YF-TH-CX-' || ${literal(unsafePurchaseReturnNo)},
      ${literal(unsafePurchaseReturnNo)}, ${literal(supplierId)}::uuid, DATE '2026-08-09',
      3, 1, 'PART_SETTLED', 'CNY'
    );
  `);

  result.upgrade.v120AmbiguousBoundaryRefusal = expectFlywayFailure(
    upgradeDatabase,
    /V120 refused ambiguous red payable reversal shape:[\s\S]*schema=public/
  );
  assert(
    psql(upgradeDatabase, "SELECT max(version::integer) FROM public.flyway_schema_history WHERE success") === "119",
    "ambiguous pre-V118 red shape must commit V119 compensation and stop before V120"
  );
  const redShapeAfterAmbiguousRefusal = json(upgradeDatabase, `
    SELECT jsonb_build_object(
      'mainStatus', (SELECT status FROM public.ap_payable WHERE bill_no=${literal(redMainPayableBillNo)}),
      'reversalStatus', (SELECT status FROM public.ap_payable WHERE bill_no=${literal(redReversalBillNo)}),
      'reversalUpdatedAt', (SELECT updated_at FROM public.ap_payable WHERE bill_no=${literal(redReversalBillNo)}),
      'decoyStatus', (SELECT status FROM public.ap_payable WHERE id=${literal(redDecoyPayableId)}::uuid),
      'decoyUpdatedAt', (SELECT updated_at FROM public.ap_payable WHERE id=${literal(redDecoyPayableId)}::uuid),
      'preexistingStatus', (SELECT status FROM public.ap_payable WHERE id=${literal(preexistingRedPayableId)}::uuid),
      'preexistingUpdatedAt', (SELECT updated_at FROM public.ap_payable WHERE id=${literal(preexistingRedPayableId)}::uuid),
      'inactiveReversalStatus', (
        SELECT status FROM ${identifier(inactiveTenantSchema)}.ap_payable
        WHERE bill_no=${literal(redReversalBillNo)}
      ),
      'unsafePaidState', (
        SELECT status || ':' || paid_amount::text
        FROM ${identifier(backupSchema)}.ap_payable
        WHERE id=${literal(unsafePayableId)}::uuid
      )
    )::text
  `);
  assert(
    redShapeAfterAmbiguousRefusal.mainStatus === "OPEN"
      && redShapeAfterAmbiguousRefusal.reversalStatus === "OPEN"
      && redShapeAfterAmbiguousRefusal.decoyStatus === "OPEN"
      && redShapeAfterAmbiguousRefusal.reversalUpdatedAt === redShapeAfterV118.reversalUpdatedAt
      && redShapeAfterAmbiguousRefusal.decoyUpdatedAt === redShapeAfterV118.decoyUpdatedAt
      && redShapeAfterAmbiguousRefusal.preexistingStatus === redShapeBeforeV118.preexistingStatus
      && redShapeAfterAmbiguousRefusal.preexistingUpdatedAt === redShapeBeforeV118.preexistingUpdatedAt
      && redShapeAfterAmbiguousRefusal.inactiveReversalStatus === "OPEN"
      && redShapeAfterAmbiguousRefusal.unsafePaidState === "PART_SETTLED:1.00",
    "V119 compensation must commit before V120 ambiguity refusal without touching excluded or historical rows",
    { redShapeBeforeV118, redShapeAfterV118, redShapeAfterAmbiguousRefusal }
  );

  // Keep the compensated decoy row itself as the now-exact companion so its
  // OPEN state can prove the second V120 refusal also performs no write.
  psql(upgradeDatabase, `
    DELETE FROM public.ap_payable WHERE bill_no=${literal(redReversalBillNo)};
    DELETE FROM public.ap_payable WHERE id=${literal(preexistingRedPayableId)}::uuid;
    UPDATE public.ap_payable
    SET bill_no=${literal(redReversalBillNo)}
    WHERE id=${literal(redDecoyPayableId)}::uuid
  `);

  const beforePaidBoundaryRefusal = {
    publicRed: json(upgradeDatabase, `
      SELECT jsonb_build_object(
        'id', id,
        'billNo', bill_no,
        'status', status,
        'updatedAt', updated_at
      )::text
      FROM public.ap_payable
      WHERE id=${literal(redDecoyPayableId)}::uuid
    `),
    inactiveLifecycle: lifecycleSemantics(upgradeDatabase, inactiveTenantSchema),
    inactiveTopology: topology(upgradeDatabase, inactiveTenantSchema)
  };
  result.upgrade.v120PaidBoundaryRefusal = expectFlywayFailure(
    upgradeDatabase,
    /V120 refused settled active payable reversal:[\s\S]*schema=.*bk_a167_[a-f0-9]{12}/
  );
  assert(
    psql(upgradeDatabase, "SELECT max(version::integer) FROM public.flyway_schema_history WHERE success") === "119",
    "paid V120 refusal must retain the committed V119 boundary"
  );
  const afterPaidBoundaryRefusal = {
    publicRed: json(upgradeDatabase, `
      SELECT jsonb_build_object(
        'id', id,
        'billNo', bill_no,
        'status', status,
        'updatedAt', updated_at
      )::text
      FROM public.ap_payable
      WHERE id=${literal(redDecoyPayableId)}::uuid
    `),
    inactiveLifecycle: lifecycleSemantics(upgradeDatabase, inactiveTenantSchema),
    inactiveTopology: topology(upgradeDatabase, inactiveTenantSchema)
  };
  assert(
    JSON.stringify(afterPaidBoundaryRefusal) === JSON.stringify(beforePaidBoundaryRefusal)
      && afterPaidBoundaryRefusal.publicRed.billNo === redReversalBillNo
      && afterPaidBoundaryRefusal.publicRed.status === "OPEN"
      && psql(upgradeDatabase, `
        SELECT status || ':' || paid_amount::text
        FROM ${identifier(backupSchema)}.ap_payable
        WHERE id=${literal(unsafePayableId)}::uuid
      `) === "PART_SETTLED:1.00",
    "second V120 preflight refusal must preserve V119 compensation and perform no topology or lifecycle write",
    { beforePaidBoundaryRefusal, afterPaidBoundaryRefusal }
  );
  psql(upgradeDatabase, `
    DELETE FROM ${identifier(backupSchema)}.ap_payable WHERE id=${literal(unsafePayableId)}::uuid;
    DELETE FROM ${identifier(backupSchema)}.purchase_return WHERE id=${literal(unsafePurchaseReturnId)}::uuid;
  `);

  result.upgrade.flywayV121 = await flyway(upgradeDatabase, 121);
  assert(
    psql(upgradeDatabase, "SELECT max(version::integer) FROM public.flyway_schema_history WHERE success") === "121",
    "staged upgrade must stop at V121 before V122 fixtures"
  );
  psql(upgradeDatabase, `
    INSERT INTO public.production_material_issue (id, bill_no, task_id, status)
    VALUES (
      ${literal(legacyMaterialIssueId)}::uuid, 'SCLL-A167-LEGACY-REMARK',
      ${literal(legacyRemarkTaskId)}::uuid, 'DRAFT'
    );
    INSERT INTO public.other_stock_in (id, bill_no, bill_date, status)
    VALUES (${literal(legacyOtherStockInId)}::uuid, 'QTRK-A167-LEGACY-REMARK', DATE '2026-08-17', 'DRAFT');
    INSERT INTO public.other_stock_out (id, bill_no, bill_date, status)
    VALUES (${literal(legacyOtherStockOutId)}::uuid, 'QTCK-A167-LEGACY-REMARK', DATE '2026-08-17', 'DRAFT');
    INSERT INTO public.stock_count_gain (id, bill_no, bill_date, status)
    VALUES (${literal(legacyStockCountGainId)}::uuid, 'PYY-A167-LEGACY-REMARK', DATE '2026-08-17', 'DRAFT');
    INSERT INTO public.stock_count_loss (id, bill_no, bill_date, status)
    VALUES (${literal(legacyStockCountLossId)}::uuid, 'PKS-A167-LEGACY-REMARK', DATE '2026-08-17', 'DRAFT');

    INSERT INTO ${identifier(tenantSchema)}.md_product_category
    SELECT * FROM public.md_product_category WHERE id=${literal(categoryId)}::uuid;
    INSERT INTO ${identifier(tenantSchema)}.md_unit
    SELECT * FROM public.md_unit WHERE id=${literal(unitId)}::uuid;
    INSERT INTO ${identifier(tenantSchema)}.md_warehouse
    SELECT * FROM public.md_warehouse WHERE id=${literal(warehouseId)}::uuid;
    INSERT INTO ${identifier(tenantSchema)}.md_product
    SELECT * FROM public.md_product WHERE id=${literal(productId)}::uuid;
    INSERT INTO ${identifier(tenantSchema)}.prod_bom
    SELECT * FROM public.prod_bom WHERE id=${literal(bomId)}::uuid;
    INSERT INTO ${identifier(tenantSchema)}.production_plan
    SELECT * FROM public.production_plan WHERE bill_no=${literal(legacyPlanNo)};
    INSERT INTO ${identifier(tenantSchema)}.production_task
    SELECT * FROM public.production_task WHERE id=${literal(legacyRemarkTaskId)}::uuid;
    INSERT INTO ${identifier(tenantSchema)}.production_material_issue
    SELECT * FROM public.production_material_issue WHERE id=${literal(legacyMaterialIssueId)}::uuid;
    INSERT INTO ${identifier(tenantSchema)}.other_stock_in
    SELECT * FROM public.other_stock_in WHERE id=${literal(legacyOtherStockInId)}::uuid;
    INSERT INTO ${identifier(tenantSchema)}.other_stock_out
    SELECT * FROM public.other_stock_out WHERE id=${literal(legacyOtherStockOutId)}::uuid;
    INSERT INTO ${identifier(tenantSchema)}.stock_count_gain
    SELECT * FROM public.stock_count_gain WHERE id=${literal(legacyStockCountGainId)}::uuid;
    INSERT INTO ${identifier(tenantSchema)}.stock_count_loss
    SELECT * FROM public.stock_count_loss WHERE id=${literal(legacyStockCountLossId)}::uuid;

    INSERT INTO ${identifier(inactiveTenantSchema)}.md_product_category
    SELECT * FROM public.md_product_category WHERE id=${literal(categoryId)}::uuid;
    INSERT INTO ${identifier(inactiveTenantSchema)}.md_unit
    SELECT * FROM public.md_unit WHERE id=${literal(unitId)}::uuid;
    INSERT INTO ${identifier(inactiveTenantSchema)}.md_warehouse
    SELECT * FROM public.md_warehouse WHERE id=${literal(warehouseId)}::uuid;
    INSERT INTO ${identifier(inactiveTenantSchema)}.md_product
    SELECT * FROM public.md_product WHERE id=${literal(productId)}::uuid;
    INSERT INTO ${identifier(inactiveTenantSchema)}.prod_bom
    SELECT * FROM public.prod_bom WHERE id=${literal(bomId)}::uuid;
    INSERT INTO ${identifier(inactiveTenantSchema)}.production_plan
    SELECT * FROM public.production_plan WHERE bill_no=${literal(legacyPlanNo)};
    INSERT INTO ${identifier(inactiveTenantSchema)}.production_task
    SELECT * FROM public.production_task WHERE id=${literal(legacyRemarkTaskId)}::uuid;
    INSERT INTO ${identifier(inactiveTenantSchema)}.production_material_issue
    SELECT * FROM public.production_material_issue WHERE id=${literal(legacyMaterialIssueId)}::uuid;
    INSERT INTO ${identifier(inactiveTenantSchema)}.other_stock_in
    SELECT * FROM public.other_stock_in WHERE id=${literal(legacyOtherStockInId)}::uuid;
    INSERT INTO ${identifier(inactiveTenantSchema)}.other_stock_out
    SELECT * FROM public.other_stock_out WHERE id=${literal(legacyOtherStockOutId)}::uuid;
    INSERT INTO ${identifier(inactiveTenantSchema)}.stock_count_gain
    SELECT * FROM public.stock_count_gain WHERE id=${literal(legacyStockCountGainId)}::uuid;
    INSERT INTO ${identifier(inactiveTenantSchema)}.stock_count_loss
    SELECT * FROM public.stock_count_loss WHERE id=${literal(legacyStockCountLossId)}::uuid;

    INSERT INTO ${identifier(backupSchema)}.production_material_issue (id, bill_no, task_id, status)
    VALUES (
      ${literal(legacyMaterialIssueId)}::uuid, 'SCLL-A167-LEGACY-REMARK',
      ${literal(legacyRemarkTaskId)}::uuid, 'DRAFT'
    );
    INSERT INTO ${identifier(backupSchema)}.other_stock_in (id, bill_no, bill_date, status)
    VALUES (${literal(legacyOtherStockInId)}::uuid, 'QTRK-A167-LEGACY-REMARK', DATE '2026-08-17', 'DRAFT');
    INSERT INTO ${identifier(backupSchema)}.other_stock_out (id, bill_no, bill_date, status)
    VALUES (${literal(legacyOtherStockOutId)}::uuid, 'QTCK-A167-LEGACY-REMARK', DATE '2026-08-17', 'DRAFT');
    INSERT INTO ${identifier(backupSchema)}.stock_count_gain (id, bill_no, bill_date, status)
    VALUES (${literal(legacyStockCountGainId)}::uuid, 'PYY-A167-LEGACY-REMARK', DATE '2026-08-17', 'DRAFT');
    INSERT INTO ${identifier(backupSchema)}.stock_count_loss (id, bill_no, bill_date, status)
    VALUES (${literal(legacyStockCountLossId)}::uuid, 'PKS-A167-LEGACY-REMARK', DATE '2026-08-17', 'DRAFT');

    CREATE SCHEMA ${identifier(sparseBackupSchema)};
    CREATE TABLE ${identifier(sparseBackupSchema)}.purchase_in AS
      SELECT * FROM ${identifier(backupSchema)}.purchase_in WHERE id=${literal(normalPurchaseInId)}::uuid;
    CREATE TABLE ${identifier(sparseBackupSchema)}.purchase_return AS
      TABLE ${identifier(backupSchema)}.purchase_return WITH NO DATA;
    CREATE TABLE ${identifier(sparseBackupSchema)}.ap_payable AS
      TABLE ${identifier(backupSchema)}.ap_payable WITH NO DATA;
    INSERT INTO public.sys_account_set_backup (
      id, account_set_id, account_set_code, account_set_name,
      backup_name, backup_schema_name, attachment_prefix,
      table_count, row_count, created_by
    )
    SELECT
      ${literal(sparseBackupId)}::uuid, ${literal(tenantId)}::uuid,
      'A167-MIG', 'A167 migration tenant', 'A167 sparse historical backup',
      ${literal(sparseBackupSchema)}, '', 3, 1, id
    FROM public.sys_user
    WHERE username='admin';
  `);

  const v122PreMigration = v122MigrationSnapshot(upgradeDatabase);
  assertV122AbsentShape("pre-V122 public", v122PreMigration.shapes.public, 6);
  assertV122AbsentShape("pre-V122 tenant", v122PreMigration.shapes.tenant, 6);
  assertV122AbsentShape("pre-V122 inactive tenant", v122PreMigration.shapes.inactiveTenant, 6);
  assertV122AbsentShape("pre-V122 full backup", v122PreMigration.shapes.backup, 6);
  assertV122AbsentShape("pre-V122 sparse backup", v122PreMigration.shapes.sparseBackup, 1);
  assert(Number(v122PreMigration.shapes.sparseBackup.totalTables) === 3, "pre-V122 sparse backup must contain exactly three existing tables", v122PreMigration.shapes.sparseBackup);

  psql(upgradeDatabase, `ALTER TABLE ${identifier(inactiveTenantSchema)}.stock_count_loss RENAME TO stock_count_loss_v122_missing`);
  const v122MissingLiveBefore = v122MigrationSnapshot(upgradeDatabase);
  result.upgrade.v122MissingLiveTableRefusal = await expectPsqlFileFailure(
    upgradeDatabase,
    v122Path,
    /V122 required live table is missing:[\s\S]*table=stock_count_loss/
  );
  const v122MissingLiveAfter = v122MigrationSnapshot(upgradeDatabase);
  assert(
    JSON.stringify(v122MissingLiveAfter) === JSON.stringify(v122MissingLiveBefore),
    "V122 missing-live-table refusal must perform zero partial DDL",
    { before: v122MissingLiveBefore, after: v122MissingLiveAfter }
  );
  psql(upgradeDatabase, `ALTER TABLE ${identifier(inactiveTenantSchema)}.stock_count_loss_v122_missing RENAME TO stock_count_loss`);
  assert(
    JSON.stringify(v122MigrationSnapshot(upgradeDatabase)) === JSON.stringify(v122PreMigration),
    "V122 missing-live-table fixture cleanup must restore the baseline"
  );

  psql(upgradeDatabase, `
    ALTER TABLE ${identifier(inactiveTenantSchema)}.purchase_in
    ADD COLUMN remark TEXT NOT NULL DEFAULT ''
  `);
  const v122BadLiveShapeBefore = v122MigrationSnapshot(upgradeDatabase);
  result.upgrade.v122BadLiveShapeRefusal = await expectPsqlFileFailure(
    upgradeDatabase,
    v122Path,
    /V122 preflight live remark column contract mismatch:[\s\S]*table=purchase_in/
  );
  const v122BadLiveShapeAfter = v122MigrationSnapshot(upgradeDatabase);
  assert(
    JSON.stringify(v122BadLiveShapeAfter) === JSON.stringify(v122BadLiveShapeBefore),
    "V122 bad-live-shape refusal must roll back public and tenant DDL",
    { before: v122BadLiveShapeBefore, after: v122BadLiveShapeAfter }
  );
  psql(upgradeDatabase, `ALTER TABLE ${identifier(inactiveTenantSchema)}.purchase_in DROP COLUMN remark`);
  assert(
    JSON.stringify(v122MigrationSnapshot(upgradeDatabase)) === JSON.stringify(v122PreMigration),
    "V122 bad-live-shape fixture cleanup must restore the baseline"
  );

  psql(upgradeDatabase, `
    INSERT INTO public.sys_account_set_backup (
      id, account_set_id, account_set_code, account_set_name,
      backup_name, backup_schema_name, attachment_prefix,
      table_count, row_count, created_by
    )
    SELECT
      ${literal(missingBackupId)}::uuid, ${literal(tenantId)}::uuid,
      'A167-MIG', 'A167 migration tenant', 'A167 missing-namespace backup',
      ${literal(missingBackupSchema)}, '', 0, 0, id
    FROM public.sys_user
    WHERE username='admin'
  `);
  const v122MissingBackupBefore = v122MigrationSnapshot(upgradeDatabase);
  result.upgrade.v122MissingBackupNamespaceRefusal = await expectPsqlFileFailure(
    upgradeDatabase,
    v122Path,
    /V122 registered backup schema is missing:[\s\S]*schema=bk_a167_missing_[a-f0-9]{12}/
  );
  const v122MissingBackupAfter = v122MigrationSnapshot(upgradeDatabase);
  assert(
    JSON.stringify(v122MissingBackupAfter) === JSON.stringify(v122MissingBackupBefore),
    "V122 missing-backup-namespace refusal must perform zero partial DDL",
    { before: v122MissingBackupBefore, after: v122MissingBackupAfter }
  );
  psql(upgradeDatabase, `DELETE FROM public.sys_account_set_backup WHERE id=${literal(missingBackupId)}::uuid`);
  assert(
    JSON.stringify(v122MigrationSnapshot(upgradeDatabase)) === JSON.stringify(v122PreMigration),
    "V122 missing-backup-namespace fixture cleanup must restore the baseline"
  );

  psql(upgradeDatabase, `
    ALTER TABLE ${identifier(sparseBackupSchema)}.purchase_in
    ADD COLUMN remark TEXT NOT NULL DEFAULT ''
  `);
  const v122BadSparseBackupBefore = v122MigrationSnapshot(upgradeDatabase);
  result.upgrade.v122BadSparseBackupShapeRefusal = await expectPsqlFileFailure(
    upgradeDatabase,
    v122Path,
    /V122 preflight backup remark column contract mismatch:[\s\S]*schema=bk_a167_sparse_[a-f0-9]{12}[\s\S]*table=purchase_in/
  );
  const v122BadSparseBackupAfter = v122MigrationSnapshot(upgradeDatabase);
  assert(
    JSON.stringify(v122BadSparseBackupAfter) === JSON.stringify(v122BadSparseBackupBefore),
    "V122 bad-sparse-backup-shape refusal must roll back every preceding schema DDL",
    { before: v122BadSparseBackupBefore, after: v122BadSparseBackupAfter }
  );
  psql(upgradeDatabase, `ALTER TABLE ${identifier(sparseBackupSchema)}.purchase_in DROP COLUMN remark`);
  assert(
    JSON.stringify(v122MigrationSnapshot(upgradeDatabase)) === JSON.stringify(v122PreMigration),
    "V122 bad-sparse-backup-shape fixture cleanup must restore the baseline"
  );

  result.upgrade.flywayV122 = await flyway(upgradeDatabase, 122);
  assert(
    psql(upgradeDatabase, "SELECT max(version::integer) FROM public.flyway_schema_history WHERE success") === "122",
    "staged upgrade must stop at V122 before V123 fixtures"
  );
  const v122AfterMigration = {
    snapshot: v122MigrationSnapshot(upgradeDatabase),
    legacyNulls: v122LegacyNulls(upgradeDatabase)
  };
  assertV122ExactShape("upgrade public", v122AfterMigration.snapshot.shapes.public, 6);
  assertV122ExactShape("upgrade tenant", v122AfterMigration.snapshot.shapes.tenant, 6);
  assertV122ExactShape("upgrade inactive tenant", v122AfterMigration.snapshot.shapes.inactiveTenant, 6);
  assertV122ExactShape("upgrade full backup", v122AfterMigration.snapshot.shapes.backup, 6);
  assertV122ExactShape("upgrade sparse backup", v122AfterMigration.snapshot.shapes.sparseBackup, 1);
  assert(
    Number(v122AfterMigration.snapshot.shapes.sparseBackup.totalTables) === 3,
    "V122 must evolve only the sparse backup table that already exists",
    v122AfterMigration.snapshot.shapes.sparseBackup
  );
  assert(
    JSON.stringify(v122AfterMigration.snapshot.topology) === JSON.stringify(v122PreMigration.topology),
    "V122 must not change public, live-tenant or backup constraint topology",
    { before: v122PreMigration.topology, after: v122AfterMigration.snapshot.topology }
  );
  assertV122LegacyNulls(v122AfterMigration.legacyNulls);

  psql(upgradeDatabase, `
    ${v123LegacyFixtureStatements("public")}
    ${v123LegacyFixtureStatements(tenantSchema)}
    ${v123LegacyFixtureStatements(inactiveTenantSchema)}
    ${v123LegacyFixtureStatements(backupSchema)}
    CREATE TABLE ${identifier(sparseBackupSchema)}.production_completion_line AS
      SELECT *
      FROM ${identifier(backupSchema)}.production_completion_line
      WHERE FALSE;
    INSERT INTO ${identifier(sparseBackupSchema)}.production_completion_line (
      id, completion_id, line_no, product_id, warehouse_id, qty, unit_price, amount
    ) VALUES (
      ${literal(legacyCompletionLineId)}::uuid,
      ${literal(legacyCompletionId)}::uuid, 1, ${literal(productId)}::uuid,
      ${literal(warehouseId)}::uuid, 1, 1, 1
    );
    UPDATE public.sys_account_set_backup
    SET table_count = 4
    WHERE id=${literal(sparseBackupId)}::uuid;
  `);

  const v123PreMigration = v123MigrationSnapshot(upgradeDatabase);
  assertV123AbsentShape("pre-V123 public", v123PreMigration.shapes.public, 6);
  assertV123AbsentShape("pre-V123 tenant", v123PreMigration.shapes.tenant, 6);
  assertV123AbsentShape("pre-V123 inactive tenant", v123PreMigration.shapes.inactiveTenant, 6);
  assertV123AbsentShape("pre-V123 full backup", v123PreMigration.shapes.backup, 6);
  assertV123AbsentShape("pre-V123 sparse backup", v123PreMigration.shapes.sparseBackup, 1);
  assert(
    Number(v123PreMigration.shapes.sparseBackup.totalTables) === 4,
    "pre-V123 sparse backup must contain its three V122 tables plus one existing V123 target table",
    v123PreMigration.shapes.sparseBackup
  );

  psql(upgradeDatabase, `
    ALTER TABLE ${identifier(inactiveTenantSchema)}.production_completion_line
    RENAME TO production_completion_line_v123_missing
  `);
  const v123MissingLiveBefore = v123MigrationSnapshot(upgradeDatabase);
  result.upgrade.v123MissingLiveTableRefusal = await expectPsqlFileFailure(
    upgradeDatabase,
    v123Path,
    /V123 required live table is missing:[\s\S]*table=production_completion_line/
  );
  const v123MissingLiveAfter = v123MigrationSnapshot(upgradeDatabase);
  assert(
    JSON.stringify(v123MissingLiveAfter) === JSON.stringify(v123MissingLiveBefore),
    "V123 missing-live-table refusal must perform zero partial DDL",
    { before: v123MissingLiveBefore, after: v123MissingLiveAfter }
  );
  psql(upgradeDatabase, `
    ALTER TABLE ${identifier(inactiveTenantSchema)}.production_completion_line_v123_missing
    RENAME TO production_completion_line
  `);
  assert(
    JSON.stringify(v123MigrationSnapshot(upgradeDatabase)) === JSON.stringify(v123PreMigration),
    "V123 missing-live-table fixture cleanup must restore the baseline"
  );

  psql(upgradeDatabase, `
    ALTER TABLE ${identifier(inactiveTenantSchema)}.production_task
    ADD COLUMN product_line_remark_snapshot TEXT NOT NULL DEFAULT ''
  `);
  const v123BadLiveShapeBefore = v123MigrationSnapshot(upgradeDatabase);
  result.upgrade.v123BadLiveShapeRefusal = await expectPsqlFileFailure(
    upgradeDatabase,
    v123Path,
    /V123 preflight live line remark column contract mismatch:[\s\S]*table=production_task[\s\S]*column=product_line_remark_snapshot/
  );
  const v123BadLiveShapeAfter = v123MigrationSnapshot(upgradeDatabase);
  assert(
    JSON.stringify(v123BadLiveShapeAfter) === JSON.stringify(v123BadLiveShapeBefore),
    "V123 bad-live-shape refusal must roll back public and tenant DDL",
    { before: v123BadLiveShapeBefore, after: v123BadLiveShapeAfter }
  );
  psql(upgradeDatabase, `
    ALTER TABLE ${identifier(inactiveTenantSchema)}.production_task
    DROP COLUMN product_line_remark_snapshot
  `);
  assert(
    JSON.stringify(v123MigrationSnapshot(upgradeDatabase)) === JSON.stringify(v123PreMigration),
    "V123 bad-live-shape fixture cleanup must restore the baseline"
  );

  psql(upgradeDatabase, `
    INSERT INTO public.sys_account_set_backup (
      id, account_set_id, account_set_code, account_set_name,
      backup_name, backup_schema_name, attachment_prefix,
      table_count, row_count, created_by
    )
    SELECT
      ${literal(missingBackupId)}::uuid, ${literal(tenantId)}::uuid,
      'A167-MIG', 'A167 migration tenant', 'A167 V123 missing-namespace backup',
      ${literal(missingBackupSchema)}, '', 0, 0, id
    FROM public.sys_user
    WHERE username='admin'
  `);
  const v123MissingBackupBefore = v123MigrationSnapshot(upgradeDatabase);
  result.upgrade.v123MissingBackupNamespaceRefusal = await expectPsqlFileFailure(
    upgradeDatabase,
    v123Path,
    /V123 registered backup schema is missing:[\s\S]*schema=bk_a167_missing_[a-f0-9]{12}/
  );
  const v123MissingBackupAfter = v123MigrationSnapshot(upgradeDatabase);
  assert(
    JSON.stringify(v123MissingBackupAfter) === JSON.stringify(v123MissingBackupBefore),
    "V123 missing-backup-namespace refusal must perform zero partial DDL",
    { before: v123MissingBackupBefore, after: v123MissingBackupAfter }
  );
  psql(upgradeDatabase, `DELETE FROM public.sys_account_set_backup WHERE id=${literal(missingBackupId)}::uuid`);
  assert(
    JSON.stringify(v123MigrationSnapshot(upgradeDatabase)) === JSON.stringify(v123PreMigration),
    "V123 missing-backup-namespace fixture cleanup must restore the baseline"
  );

  psql(upgradeDatabase, `
    ALTER TABLE ${identifier(sparseBackupSchema)}.production_completion_line
    ADD COLUMN line_remark TEXT NOT NULL DEFAULT ''
  `);
  const v123BadSparseBackupBefore = v123MigrationSnapshot(upgradeDatabase);
  result.upgrade.v123BadSparseBackupShapeRefusal = await expectPsqlFileFailure(
    upgradeDatabase,
    v123Path,
    /V123 preflight backup line remark column contract mismatch:[\s\S]*schema=bk_a167_sparse_[a-f0-9]{12}[\s\S]*table=production_completion_line[\s\S]*column=line_remark/
  );
  const v123BadSparseBackupAfter = v123MigrationSnapshot(upgradeDatabase);
  assert(
    JSON.stringify(v123BadSparseBackupAfter) === JSON.stringify(v123BadSparseBackupBefore),
    "V123 bad-sparse-backup-shape refusal must roll back every preceding schema DDL",
    { before: v123BadSparseBackupBefore, after: v123BadSparseBackupAfter }
  );
  psql(upgradeDatabase, `
    ALTER TABLE ${identifier(sparseBackupSchema)}.production_completion_line
    DROP COLUMN line_remark
  `);
  assert(
    JSON.stringify(v123MigrationSnapshot(upgradeDatabase)) === JSON.stringify(v123PreMigration),
    "V123 bad-sparse-backup-shape fixture cleanup must restore the baseline"
  );

  result.upgrade.flywayV123 = await flyway(upgradeDatabase, 123);
  assert(psql(upgradeDatabase, "SELECT max(version::integer) FROM public.flyway_schema_history WHERE success") === "123", "historical V123 assertions must run before later topology migrations");
  const v123AfterMigration = {
    snapshot: v123MigrationSnapshot(upgradeDatabase),
    legacyNulls: v123LegacyNulls(upgradeDatabase)
  };
  assertV123ExactShape("upgrade public", v123AfterMigration.snapshot.shapes.public, 6);
  assertV123ExactShape("upgrade tenant", v123AfterMigration.snapshot.shapes.tenant, 6);
  assertV123ExactShape("upgrade inactive tenant", v123AfterMigration.snapshot.shapes.inactiveTenant, 6);
  assertV123ExactShape("upgrade full backup", v123AfterMigration.snapshot.shapes.backup, 6);
  assertV123ExactShape("upgrade sparse backup", v123AfterMigration.snapshot.shapes.sparseBackup, 1);
  assert(
    Number(v123AfterMigration.snapshot.shapes.sparseBackup.totalTables) === 4,
    "V123 must evolve only the sparse backup target table that already exists",
    v123AfterMigration.snapshot.shapes.sparseBackup
  );
  assert(
    JSON.stringify(v123AfterMigration.snapshot.topology) === JSON.stringify(v123PreMigration.topology),
    "V123 must not change public, live-tenant or backup constraint topology",
    { before: v123PreMigration.topology, after: v123AfterMigration.snapshot.topology }
  );
  assertV123LegacyNulls(v123AfterMigration.legacyNulls);
  assertTopology("upgrade public", topology(upgradeDatabase, "public"), 203);
  assertTopology("upgrade tenant", topology(upgradeDatabase, tenantSchema), 199);
  assertTopology("upgrade inactive tenant", topology(upgradeDatabase, inactiveTenantSchema), 199);
  assert(psql(upgradeDatabase, `SELECT public.jdy_sync_tenant_schema(${literal(tenantSchema)}, FALSE)`) === "90", "repeat tenant sync must return 90");
  assert(psql(upgradeDatabase, `SELECT public.jdy_sync_tenant_schema(${literal(inactiveTenantSchema)}, FALSE)`) === "90", "repeat inactive tenant sync must return 90");
  assert(
    psql(upgradeDatabase, `SELECT enabled::text || ':' || initialized::text FROM public.sys_account_set WHERE id=${literal(inactiveTenantId)}::uuid`) === "false:false",
    "second tenant fixture must remain disabled and uninitialized"
  );
  assert(
    psql(upgradeDatabase, `SELECT status FROM public.ap_payable WHERE id=${literal(redDecoyPayableId)}::uuid`) === "REVERSED",
    "V120 must retire the compensated row after it becomes the exact zero-settlement companion"
  );

  const publicLifecycle = lifecycleSemantics(upgradeDatabase, "public");
  const tenantLifecycle = lifecycleSemantics(upgradeDatabase, tenantSchema);
  const inactiveTenantLifecycle = lifecycleSemantics(upgradeDatabase, inactiveTenantSchema);
  const backupLifecycle = lifecycleSemantics(upgradeDatabase, backupSchema);
  assertLifecycleSemantics("upgrade public", publicLifecycle, true);
  assertLifecycleSemantics("upgrade tenant", tenantLifecycle, true);
  assertLifecycleSemantics("upgrade inactive tenant", inactiveTenantLifecycle, true);
  assertLifecycleSemantics("upgrade backup", backupLifecycle, false);

  psql(upgradeDatabase, `
    INSERT INTO ${identifier(backupSchema)}.purchase_return (
      id, bill_no, supplier_id, bill_date, status, total_amount
    ) VALUES (
      ${literal(unsafePurchaseReturnId)}::uuid, ${literal(unsafePurchaseReturnNo)},
      ${literal(supplierId)}::uuid, DATE '2026-08-09', 'AUDITED', 3
    );
    INSERT INTO ${identifier(backupSchema)}.ap_payable (
      id, bill_no, source_bill_no, supplier_id, bill_date,
      amount, paid_amount, status, currency
    ) VALUES (
      ${literal(unsafePayableId)}::uuid, 'YF-TH-CX-' || ${literal(unsafePurchaseReturnNo)},
      ${literal(unsafePurchaseReturnNo)}, ${literal(supplierId)}::uuid, DATE '2026-08-09',
      3, 1, 'PART_SETTLED', 'CNY'
    );
  `);
  result.upgrade.unsafePaidRefusal = await expectPsqlFileFailure(
    upgradeDatabase,
    v120Path,
    /V120 refused settled active payable reversal:[\s\S]*schema=.*bk_a167_[a-f0-9]{12}/
  );
  assert(
    psql(upgradeDatabase, `SELECT status || ':' || paid_amount::text FROM ${identifier(backupSchema)}.ap_payable WHERE id=${literal(unsafePayableId)}::uuid`) === "PART_SETTLED:1.00",
    "unsafe paid refusal must leave the backup reversal unchanged"
  );
  psql(upgradeDatabase, `
    DELETE FROM ${identifier(backupSchema)}.ap_payable WHERE id=${literal(unsafePayableId)}::uuid;
    DELETE FROM ${identifier(backupSchema)}.purchase_return WHERE id=${literal(unsafePurchaseReturnId)}::uuid;
  `);
  const v122BeforeReplay = {
    snapshot: v122MigrationSnapshot(upgradeDatabase),
    legacyNulls: v122LegacyNulls(upgradeDatabase)
  };
  const v123BeforeReplay = {
    snapshot: v123MigrationSnapshot(upgradeDatabase),
    legacyNulls: v123LegacyNulls(upgradeDatabase)
  };
  await psqlFile(upgradeDatabase, v119Path);
  await psqlFile(upgradeDatabase, v120Path);
  await psqlFile(upgradeDatabase, v121Path);
  await psqlFile(upgradeDatabase, v122Path);
  await psqlFile(upgradeDatabase, v123Path);
  const v122AfterReplay = {
    snapshot: v122MigrationSnapshot(upgradeDatabase),
    legacyNulls: v122LegacyNulls(upgradeDatabase)
  };
  assert(
    JSON.stringify(v122AfterReplay) === JSON.stringify(v122BeforeReplay),
    "V122 repeated execution must preserve exact shapes, SQL NULL values and topology",
    { beforeReplay: v122BeforeReplay, afterReplay: v122AfterReplay }
  );
  const v123AfterReplay = {
    snapshot: v123MigrationSnapshot(upgradeDatabase),
    legacyNulls: v123LegacyNulls(upgradeDatabase)
  };
  assert(
    JSON.stringify(v123AfterReplay) === JSON.stringify(v123BeforeReplay),
    "V123 repeated execution must preserve exact shapes, SQL NULL values and topology",
    { beforeReplay: v123BeforeReplay, afterReplay: v123AfterReplay }
  );
  const lifecycleAfterRepeat = {
    public: lifecycleSemantics(upgradeDatabase, "public"),
    tenant: lifecycleSemantics(upgradeDatabase, tenantSchema),
    inactiveTenant: lifecycleSemantics(upgradeDatabase, inactiveTenantSchema),
    backup: lifecycleSemantics(upgradeDatabase, backupSchema)
  };
  assert(
    JSON.stringify(lifecycleAfterRepeat) === JSON.stringify({
      public: publicLifecycle,
      tenant: tenantLifecycle,
      inactiveTenant: inactiveTenantLifecycle,
      backup: backupLifecycle
    }),
    "V119/V120/V121/V122/V123 repeated execution must preserve all-layer lifecycle semantics",
    lifecycleAfterRepeat
  );

  const reservationReconciliation = json(upgradeDatabase, `
    SELECT jsonb_build_object(
      'draftQty', (SELECT planned_qty FROM ${identifier(backupSchema)}.purchase_requisition_line WHERE id=${literal(draftRequisitionLineId)}::uuid),
      'auditedQty', (SELECT planned_qty FROM ${identifier(backupSchema)}.purchase_requisition_line WHERE id=${literal(auditedRequisitionLineId)}::uuid),
      'draftUpdatedAt', (SELECT updated_at FROM ${identifier(backupSchema)}.purchase_requisition_line WHERE id=${literal(draftRequisitionLineId)}::uuid),
      'auditedUpdatedAt', (SELECT updated_at FROM ${identifier(backupSchema)}.purchase_requisition_line WHERE id=${literal(auditedRequisitionLineId)}::uuid)
    )::text
  `);
  assert(Number(reservationReconciliation.draftQty) === 0, "V113 must remove draft purchase-plan reservations from historical backups", reservationReconciliation);
  assert(Number(reservationReconciliation.auditedQty) === 7, "V113 must rebuild historical backup reservations from audited purchase plans", reservationReconciliation);
  psql(upgradeDatabase, "SELECT pg_sleep(0.02)");
  await psqlFile(upgradeDatabase, path.join(migrationDir, "V113__recalculate_backup_purchase_plan_reservations.sql"));
  const reservationReconciliationAfterRepeat = json(upgradeDatabase, `
    SELECT jsonb_build_object(
      'draftQty', (SELECT planned_qty FROM ${identifier(backupSchema)}.purchase_requisition_line WHERE id=${literal(draftRequisitionLineId)}::uuid),
      'auditedQty', (SELECT planned_qty FROM ${identifier(backupSchema)}.purchase_requisition_line WHERE id=${literal(auditedRequisitionLineId)}::uuid),
      'draftUpdatedAt', (SELECT updated_at FROM ${identifier(backupSchema)}.purchase_requisition_line WHERE id=${literal(draftRequisitionLineId)}::uuid),
      'auditedUpdatedAt', (SELECT updated_at FROM ${identifier(backupSchema)}.purchase_requisition_line WHERE id=${literal(auditedRequisitionLineId)}::uuid)
    )::text
  `);
  assert(JSON.stringify(reservationReconciliationAfterRepeat) === JSON.stringify(reservationReconciliation), "V113 backup reservation reconciliation must be idempotent", { reservationReconciliation, reservationReconciliationAfterRepeat });

  const backfill = json(upgradeDatabase, `
    SELECT jsonb_build_object(
      'publicLines', (SELECT count(*) FROM public.production_plan_line line JOIN public.production_plan plan ON plan.id=line.plan_id WHERE plan.bill_no=${literal(legacyPlanNo)} AND line.line_no=1 AND line.planned_qty=7),
      'backupLines', (SELECT count(*) FROM ${identifier(backupSchema)}.production_plan_line line JOIN ${identifier(backupSchema)}.production_plan plan ON plan.id=line.plan_id WHERE plan.bill_no=${literal(legacyPlanNo)} AND line.line_no=1 AND line.planned_qty=7 AND line.id IS NOT NULL),
      'backupConstraints', (SELECT count(*) FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid JOIN pg_namespace n ON n.oid=t.relnamespace WHERE n.nspname=${literal(backupSchema)} AND t.relname='production_plan_line'),
      'publicSourceIssueColumn', (SELECT count(*) FROM information_schema.columns WHERE table_schema='public' AND table_name='production_completion' AND column_name='source_issue_id'),
      'tenantSourceIssueColumn', (SELECT count(*) FROM information_schema.columns WHERE table_schema=${literal(tenantSchema)} AND table_name='production_completion' AND column_name='source_issue_id'),
      'backupSourceIssueColumn', (SELECT count(*) FROM information_schema.columns WHERE table_schema=${literal(backupSchema)} AND table_name='production_completion' AND column_name='source_issue_id'),
      'publicPlanningFlags', (SELECT count(*) FROM information_schema.columns WHERE table_schema='public' AND table_name='production_plan_line' AND column_name IN ('expand_multilevel_tasks', 'generate_purchase_requisition')),
      'tenantPlanningFlags', (SELECT count(*) FROM information_schema.columns WHERE table_schema=${literal(tenantSchema)} AND table_name='production_plan_line' AND column_name IN ('expand_multilevel_tasks', 'generate_purchase_requisition')),
      'backupPlanningFlags', (SELECT count(*) FROM information_schema.columns WHERE table_schema=${literal(backupSchema)} AND table_name='production_plan_line' AND column_name IN ('expand_multilevel_tasks', 'generate_purchase_requisition')),
      'publicPurchasePlanTables', (SELECT count(*) FROM information_schema.tables WHERE table_schema='public' AND table_name IN ('purchase_plan', 'purchase_plan_line')),
      'tenantPurchasePlanTables', (SELECT count(*) FROM information_schema.tables WHERE table_schema=${literal(tenantSchema)} AND table_name IN ('purchase_plan', 'purchase_plan_line')),
      'backupPurchasePlanTables', (SELECT count(*) FROM information_schema.tables WHERE table_schema=${literal(backupSchema)} AND table_name IN ('purchase_plan', 'purchase_plan_line')),
      'publicRemarkColumns', (SELECT count(*) FROM information_schema.columns WHERE table_schema='public' AND table_name IN ('production_completion', 'stock_transfer', 'stock_count') AND column_name='remark' AND data_type='text' AND is_nullable='YES' AND column_default IS NULL AND is_generated='NEVER' AND is_identity='NO'),
      'tenantRemarkColumns', (SELECT count(*) FROM information_schema.columns WHERE table_schema=${literal(tenantSchema)} AND table_name IN ('production_completion', 'stock_transfer', 'stock_count') AND column_name='remark' AND data_type='text' AND is_nullable='YES' AND column_default IS NULL AND is_generated='NEVER' AND is_identity='NO'),
      'inactiveTenantRemarkColumns', (SELECT count(*) FROM information_schema.columns WHERE table_schema=${literal(inactiveTenantSchema)} AND table_name IN ('production_completion', 'stock_transfer', 'stock_count') AND column_name='remark' AND data_type='text' AND is_nullable='YES' AND column_default IS NULL AND is_generated='NEVER' AND is_identity='NO'),
      'backupRemarkColumns', (SELECT count(*) FROM information_schema.columns WHERE table_schema=${literal(backupSchema)} AND table_name IN ('production_completion', 'stock_transfer', 'stock_count') AND column_name='remark' AND data_type='text' AND is_nullable='YES' AND column_default IS NULL AND is_generated='NEVER' AND is_identity='NO'),
      'legacyRemarkNulls', (
        SELECT count(*)
        FROM (
          SELECT remark FROM public.production_completion WHERE id=${literal(legacyCompletionId)}::uuid
          UNION ALL SELECT remark FROM public.stock_transfer WHERE id=${literal(legacyTransferId)}::uuid
          UNION ALL SELECT remark FROM public.stock_count WHERE id=${literal(legacyCountId)}::uuid
          UNION ALL SELECT remark FROM ${identifier(backupSchema)}.production_completion WHERE id=${literal(legacyCompletionId)}::uuid
          UNION ALL SELECT remark FROM ${identifier(backupSchema)}.stock_transfer WHERE id=${literal(legacyTransferId)}::uuid
          UNION ALL SELECT remark FROM ${identifier(backupSchema)}.stock_count WHERE id=${literal(legacyCountId)}::uuid
        ) legacy_rows
        WHERE remark IS NULL
      ),
      'planBillNoUniqueBtree', (
        SELECT count(*) FROM pg_index index_row
        JOIN pg_class table_row ON table_row.oid=index_row.indrelid
        JOIN pg_namespace schema_row ON schema_row.oid=table_row.relnamespace
        JOIN pg_class index_class ON index_class.oid=index_row.indexrelid
        JOIN pg_am access_method ON access_method.oid=index_class.relam
        WHERE schema_row.nspname='public' AND table_row.relname='production_plan'
          AND index_row.indisunique AND index_row.indnkeyatts=1 AND access_method.amname='btree'
          AND pg_get_indexdef(index_row.indexrelid) LIKE '%(bill_no)%'
      )
    )::text
  `);
  assert(Number(backfill.publicLines) === 1, "V110 must backfill public legacy plan as line 1", backfill);
  assert(Number(backfill.backupLines) === 1, "V110 must backfill historical backup legacy plan as line 1", backfill);
  assert(Number(backfill.backupConstraints) === 0, "historical backup line table must remain data-only", backfill);
  assert(Number(backfill.publicSourceIssueColumn) === 1 && Number(backfill.tenantSourceIssueColumn) === 1 && Number(backfill.backupSourceIssueColumn) === 1, "receipt-to-issue trace column must exist in every schema shape", backfill);
  assert(Number(backfill.publicPlanningFlags) === 2 && Number(backfill.tenantPlanningFlags) === 2 && Number(backfill.backupPlanningFlags) === 2, "A170 production plan switches must exist in public, tenant and backup shapes", backfill);
  assert(Number(backfill.publicPurchasePlanTables) === 2 && Number(backfill.tenantPurchasePlanTables) === 2 && Number(backfill.backupPurchasePlanTables) === 2, "A170 purchase plan tables must exist in public, tenant and backup shapes", backfill);
  assert(
    Number(backfill.publicRemarkColumns) === 3
      && Number(backfill.tenantRemarkColumns) === 3
      && Number(backfill.inactiveTenantRemarkColumns) === 3
      && Number(backfill.backupRemarkColumns) === 3,
    "V121 nullable remark columns must exist in public, registered live tenants and historical backup shapes",
    backfill
  );
  assert(Number(backfill.legacyRemarkNulls) === 6, "V121 must preserve SQL NULL for every pre-existing public and backup header row", backfill);
  assert(Number(backfill.planBillNoUniqueBtree) === 1, "production_plan must retain exactly one single-column unique bill_no btree", backfill);
  const v123History = assertHistoricalV123History();
  result.upgrade.flywayLatest = await flyway(upgradeDatabase);
  const latestHistory = assertCompleteHistory(upgradeDatabase);
  const latestVersion = latestHistory.at(-1).version;
  assertLatestTopology("latest public", topology(upgradeDatabase, "public"), 207);
  assertLatestTopology("latest tenant", topology(upgradeDatabase, tenantSchema), 203);
  assertLatestTopology("latest inactive tenant", topology(upgradeDatabase, inactiveTenantSchema), 203);
  for (const schema of [tenantSchema, inactiveTenantSchema]) {
    assert(psql(upgradeDatabase, `SELECT public.jdy_sync_tenant_schema(${literal(schema)}, FALSE)`) === "92", "latest tenant sync must return 92");
  }
  assertV123LegacyNulls(v123LegacyNulls(upgradeDatabase));
  assert(JSON.stringify({
    public: lifecycleSemantics(upgradeDatabase, "public"),
    tenant: lifecycleSemantics(upgradeDatabase, tenantSchema),
    inactiveTenant: lifecycleSemantics(upgradeDatabase, inactiveTenantSchema),
    backup: lifecycleSemantics(upgradeDatabase, backupSchema)
  }) === JSON.stringify(lifecycleAfterRepeat), "latest migration must preserve historical lifecycle semantics");
  result.upgrade.flywayRepeat = await flyway(upgradeDatabase);
  assert(JSON.stringify(assertCompleteHistory(upgradeDatabase)) === JSON.stringify(latestHistory), "latest repeat must preserve complete SQL and Java history");
  result.upgrade = {
    ...result.upgrade,
    v123History,
    latestHistory,
    latestVersion,
    publicTopology: topology(upgradeDatabase, "public"),
    tenantTopology: topology(upgradeDatabase, tenantSchema),
    inactiveTenantTopology: topology(upgradeDatabase, inactiveTenantSchema),
    lifecycle: lifecycleAfterRepeat,
    v122PreMigration,
    v122AfterMigration,
    v122BeforeReplay,
    v122AfterReplay,
    v123PreMigration,
    v123AfterMigration,
    v123BeforeReplay,
    v123AfterReplay,
    backfill,
    reservationReconciliation,
    reservationReconciliationAfterRepeat
  };

  createDatabase(freshDatabase);
  result.fresh.flyway = await flyway(freshDatabase);
  const sourceScripts = migrationHead.sourceScripts;
  const historyScripts = json(freshDatabase, "SELECT COALESCE(jsonb_agg(script ORDER BY installed_rank), '[]'::jsonb)::text FROM public.flyway_schema_history WHERE type IN ('SQL', 'JDBC')");
  assert(JSON.stringify(historyScripts) === JSON.stringify(sourceScripts), "fresh Flyway history must equal the migration source set");
  assert(psql(freshDatabase, "SELECT max(version::integer) FROM public.flyway_schema_history WHERE success") === migrationHead.version, `fresh migration must end at V${migrationHead.version}`);
  assertLatestTopology("fresh public", topology(freshDatabase, "public"), 207);
  const freshRemarkColumns = Number(psql(freshDatabase, `
    SELECT count(*)
    FROM information_schema.columns
    WHERE table_schema='public'
      AND table_name IN ('production_completion', 'stock_transfer', 'stock_count')
      AND column_name='remark'
      AND data_type='text'
      AND is_nullable='YES'
      AND column_default IS NULL
      AND is_generated='NEVER'
      AND is_identity='NO'
  `));
  assert(freshRemarkColumns === 3, "fresh V121 migration must create all three nullable TEXT remark columns", freshRemarkColumns);
  const freshV122Shape = v122SchemaShape(freshDatabase, "public");
  assertV122ExactShape("fresh public", freshV122Shape, 6);
  const freshV123Shape = v123SchemaShape(freshDatabase, "public");
  assertV123ExactShape("fresh public", freshV123Shape, 6);
  result.fresh = {
    ...result.fresh,
    latestVersion: migrationHead.versionNumber,
    topology: topology(freshDatabase, "public"),
    remarkColumns: freshRemarkColumns,
    v122Shape: freshV122Shape,
    v123Shape: freshV123Shape
  };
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
