#!/usr/bin/env node

import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, open, readFile, writeFile } from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import {
  assertPublishedMigrationHistory,
  currentMigrationHead
} from "./helpers/current-migration-head.mjs";
import { loginApi } from "./helpers/regression-auth.mjs";
import {
  registerRegressionProcessTree,
  regressionProcessTreeIsAlive,
  signalRegressionProcessTree
} from "./helpers/regression-process-tree.mjs";
import {
  captureLegacyBackupProof,
  inspectLegacyBackups,
  prepareLegacyBackupAllowlist,
  applyLegacyBackupCompatibility
} from "./helpers/legacy-backup-material-return-compatibility.mjs";

const root = path.resolve(import.meta.dirname, "..");
const migrationDir = path.join(root, "backend/src/main/resources/db/migration");
const migrationHead = await currentMigrationHead(migrationDir);
const migrationPath = path.join(migrationDir, "V108__production_material_scrap.sql");
const resultPath = path.join(root, "verification/a151-material-scrap-migration-regression.json");
const isolationDir = path.join(root, "verification/a151-material-scrap-migration-isolation");
const container = process.env.JDY_POSTGRES_CONTAINER || "jdy-erp-postgres";
const redisContainer = process.env.JDY_REDIS_CONTAINER || "jdy-erp-redis";
const user = process.env.JDY_DATABASE_USER || "jdy";
const password = process.env.JDY_DATABASE_PASSWORD || "jdy_dev";
const token = randomBytes(6).toString("hex");
const runResultPath = path.join(isolationDir, `a151-migration-${token}-result.json`);
const backupProofPath = path.join(isolationDir, `a151-migration-${token}-legacy-backup-proof.json`);
const backupCompatibilityPendingPath = path.join(isolationDir, `a151-migration-${token}-material-return-pending.json`);
const backupCompatibilityReceiptPath = path.join(isolationDir, `a151-migration-${token}-material-return-receipt.json`);
const upgradeDatabase = `jdy_a151_mig_${token}`;
const freshDatabase = `jdy_a151_fresh_${token}`;
const tenantSchema = `tenant_a151_mig_${token}`;
const newTenantSchema = `tenant_a151_new_${token}`;
const freshTenantSchema = `tenant_a151_fresh_${token}`;
const backupSchema = `bk_a151_mig_${token}`;
const tenantId = randomUUID();
const newTenantId = randomUUID();
const freshTenantId = randomUUID();
const backupId = randomUUID();
const tenantCode = `A151-MIG-${token.toUpperCase()}`;
const backupName = `BK-A151-${token.toUpperCase()}`;
const customerCode = `A151-C-${token.toUpperCase()}`;
const redisNamespace = `jdy:a151:migration:${token}`;
const passwordResetPrefix = `jdy:a151:{migration-${token}}:password-reset`;
const processes = [];
const createdDatabases = new Set();
// V125 freezes the current managed topology. The four extra public FKs
// reference platform tables; historical V107/V108 and backup counts stay fixed.
const latestTopology = Object.freeze({
  managedTables: 92, uniqueConstraints: 90, tenantForeignKeys: 203,
  checkConstraints: 130, publicExtraForeignKeys: 4
});

const expectedHeaderColumns = [
  "id", "bill_no", "bill_date", "business_type", "source_issue_id", "workshop_id",
  "workshop_code_snapshot", "workshop_name_snapshot", "status", "close_status",
  "frozen_status", "audited_at", "reversed_at", "version", "voided_at", "void_reason",
  "void_verified_username", "void_verified_at", "created_at", "updated_at"
];
const expectedLineColumns = [
  "id", "scrap_id", "line_no", "source_issue_line_id", "product_id",
  "product_code_snapshot", "product_name_snapshot", "product_spec_snapshot",
  "product_unit_snapshot", "source_warehouse_id", "source_warehouse_code_snapshot",
  "issue_qty_snapshot", "available_scrap_qty_snapshot", "scrap_qty", "scrap_reason",
  "reissue_qty", "is_stock_in", "target_warehouse_id", "target_warehouse_code_snapshot",
  "stock_in_status", "created_at", "updated_at"
];

const result = {
  ok: false,
  generatedAt: new Date().toISOString(),
  token,
  upgrade: {},
  repeat: {},
  historicalBackupRestore: {},
  fresh: {},
  migrationExecutions: [],
  processes: [],
  cleanup: { databases: {}, redisKeys: [], errors: [], processResidue: [], forcedProcessKills: [] },
  failure: null
};

await mkdir(isolationDir, { recursive: true });
let resultWritePromise = Promise.resolve();

function persistResult() {
  resultWritePromise = resultWritePromise.catch((error) => {
    recordCleanupError("previous result write", error);
    result.ok = false;
  }).then(async () => {
    result.cleanup.createdDatabases = [...createdDatabases];
    const source = `${JSON.stringify(result, null, 2)}\n`;
    await writeFile(runResultPath, source);
    await writeFile(resultPath, source);
  });
  return resultWritePromise;
}

function literal(value) {
  return `'${String(value).replaceAll("'", "''")}'`;
}

function identifier(value) {
  assert.match(value, /^[a-z][a-z0-9_]{0,62}$/, `unsafe identifier: ${value}`);
  return `"${value}"`;
}

function safeDatabase(value) {
  assert.match(value, /^jdy_a151_(?:mig|fresh)_[a-f0-9]{12}$/, `unsafe database: ${value}`);
  assert(value === upgradeDatabase || value === freshDatabase, "database must belong to this run");
  return value;
}

function psql(database, statement) {
  return execFileSync(
    "docker",
    ["exec", container, "psql", "-X", "-v", "ON_ERROR_STOP=1", "-U", user, "-d", safeDatabase(database), "-tAq", "-c", statement],
    { encoding: "utf8", maxBuffer: 30 * 1024 * 1024 }
  ).trim();
}

function json(database, statement) {
  const output = psql(database, statement);
  return output ? JSON.parse(output) : null;
}

function scalar(database, statement) {
  return psql(database, statement).split(/\r?\n/).at(-1);
}

function createDatabase(database) {
  assert(!signalBeingHandled, "cannot create a database after interruption");
  execFileSync("docker", ["exec", container, "createdb", "-U", user, "-O", user, safeDatabase(database)], { encoding: "utf8" });
  createdDatabases.add(database);
}

function dropDatabase(database) {
  assert(createdDatabases.has(database), "database must have been created successfully by this run");
  requireClosedOwnedProcesses(`drop database ${database}`);
  execFileSync("docker", ["exec", container, "dropdb", "-U", user, "--if-exists", "--force", safeDatabase(database)], { encoding: "utf8" });
}

async function flyway(database, target = null) {
  assert(!signalBeingHandled, "cannot migrate after interruption");
  safeDatabase(database);
  if (target == null) {
    // Filesystem Flyway covers the historical SQL boundary. The current
    // application classpath is also required for Java migration V124.
    const processInfo = await startBackend(database, "flyway");
    await stopBackend(processInfo);
    const latestHistory = history(database);
    assertPublishedMigrationHistory(latestHistory, "A151 current migration history");
    assert(latestHistory.every((row) => row.success === true), "current migration history contains a failed migration");
    assert.deepEqual(latestHistory.map((row) => row.script), migrationHead.sourceScripts,
      "current migration history must equal the complete SQL and Java source set");
    result.migrationExecutions.push({
      database, target: migrationHead.version, driver: "spring-boot:run / classpath:db/migration",
      log: path.relative(root, processInfo.logPath), processStopped: processInfo.stopped
    });
    return (await readFile(processInfo.logPath, "utf8")).split(/\r?\n/)
      .filter((line) => /flyway|migrat/i.test(line)).slice(-20);
  }
  assert.equal(target, 107, "historical Flyway target must be V107");
  const args = [
    "org.flywaydb:flyway-maven-plugin:11.7.2:migrate",
    `-Dflyway.url=jdbc:postgresql://127.0.0.1:5432/${safeDatabase(database)}`,
    `-Dflyway.user=${user}`,
    `-Dflyway.password=${password}`,
    `-Dflyway.locations=filesystem:${migrationDir}`
  ];
  if (target != null) args.push(`-Dflyway.target=${target}`);
  const output = execFileSync("./scripts/backend-test.sh", args, {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 50 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"]
  });
  result.migrationExecutions.push({ database, target: String(target), driver: "flyway-maven-plugin / filesystem SQL" });
  return output.trim().split(/\r?\n/).slice(-20);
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

function assertTopology(label, actual, isPublic = false) {
  assert.deepEqual(
    Object.fromEntries(Object.entries(actual).map(([key, value]) => [key, Number(value)])),
    {
      tables: latestTopology.managedTables, pk: latestTopology.managedTables,
      uk: latestTopology.uniqueConstraints,
      fk: latestTopology.tenantForeignKeys + (isPublic ? latestTopology.publicExtraForeignKeys : 0),
      check: latestTopology.checkConstraints
    },
    `${label} topology mismatch`
  );
}

function columnNames(database, schema, table) {
  return json(database, `
    SELECT COALESCE(jsonb_agg(column_name ORDER BY ordinal_position), '[]'::jsonb)::text
    FROM information_schema.columns
    WHERE table_schema=${literal(schema)} AND table_name=${literal(table)}
  `);
}

function scrapConstraintShape(database, schema) {
  return json(database, `
    SELECT jsonb_build_object(
      'pk', count(*) FILTER (WHERE constraint_row.contype='p'),
      'uk', count(*) FILTER (WHERE constraint_row.contype='u'),
      'fk', count(*) FILTER (WHERE constraint_row.contype='f'),
      'check', count(*) FILTER (WHERE constraint_row.contype='c'),
      'sourceLineFk', count(*) FILTER (
        WHERE constraint_row.contype='f'
          AND child_table.relname='production_material_scrap_line'
          AND pg_get_constraintdef(constraint_row.oid, TRUE) LIKE 'FOREIGN KEY (source_issue_line_id)%'
      ),
      'voidedBy', (
        SELECT count(*)
        FROM information_schema.columns
        WHERE table_schema=${literal(schema)}
          AND table_name='production_material_scrap'
          AND column_name='voided_by'
      ),
      'parentSchemas', COALESCE(jsonb_agg(DISTINCT parent_schema.nspname)
        FILTER (WHERE constraint_row.contype='f'), '[]'::jsonb)
    )::text
    FROM pg_constraint constraint_row
    JOIN pg_class child_table ON child_table.oid=constraint_row.conrelid
    JOIN pg_namespace child_schema ON child_schema.oid=child_table.relnamespace
    LEFT JOIN pg_class parent_table ON parent_table.oid=constraint_row.confrelid
    LEFT JOIN pg_namespace parent_schema ON parent_schema.oid=parent_table.relnamespace
    WHERE child_schema.nspname=${literal(schema)}
      AND child_table.relname IN ('production_material_scrap', 'production_material_scrap_line')
  `);
}

function scrapIndexCount(database, schema) {
  return Number(scalar(database, `
    SELECT count(*)
    FROM pg_indexes
    WHERE schemaname=${literal(schema)}
      AND indexname IN (
        'idx_production_material_scrap_source_status',
        'idx_production_material_scrap_status_date',
        'idx_production_material_scrap_workshop_date',
        'idx_production_material_scrap_line_source',
        'idx_production_material_scrap_line_product',
        'idx_production_material_scrap_line_stock_in'
      )
  `));
}

function assertScrapShape(database, schema, backup = false) {
  assert.deepEqual(columnNames(database, schema, "production_material_scrap"), expectedHeaderColumns, `${schema} header columns drifted`);
  assert.deepEqual(columnNames(database, schema, "production_material_scrap_line"), expectedLineColumns, `${schema} line columns drifted`);
  const sourceLine = json(database, `
    SELECT jsonb_build_object(
      'nullable', is_nullable,
      'type', data_type
    )::text
    FROM information_schema.columns
    WHERE table_schema=${literal(schema)}
      AND table_name='production_material_scrap_line'
      AND column_name='source_issue_line_id'
  `);
  const constraints = scrapConstraintShape(database, schema);
  if (backup) {
    assert.equal(sourceLine?.type, "uuid", `${schema} backup source issue line must preserve the UUID type`);
    assert.deepEqual(
      { pk: Number(constraints.pk), uk: Number(constraints.uk), fk: Number(constraints.fk), check: Number(constraints.check) },
      { pk: 0, uk: 0, fk: 0, check: 0 },
      `${schema} historical backup shells must remain data-only`
    );
    assert.equal(scrapIndexCount(database, schema), 0, `${schema} historical backup shells must not invent live indexes`);
  } else {
    assert.deepEqual(sourceLine, { nullable: "NO", type: "uuid" }, `${schema} source issue line must be a required UUID soft reference`);
    assert.deepEqual(
      {
        pk: Number(constraints.pk), uk: Number(constraints.uk), fk: Number(constraints.fk),
        check: Number(constraints.check), sourceLineFk: Number(constraints.sourceLineFk),
        voidedBy: Number(constraints.voidedBy)
      },
      { pk: 2, uk: 3, fk: 6, check: 17, sourceLineFk: 0, voidedBy: 0 },
      `${schema} material scrap constraints drifted`
    );
    assert.deepEqual(constraints.parentSchemas, [schema], `${schema} material scrap FKs must remain tenant-local`);
    assert.equal(scrapIndexCount(database, schema), 6, `${schema} must expose all six material-scrap access indexes`);
  }
}

function assertStockInMatrix(database, schema) {
  psql(database, `
    DO $matrix$
    BEGIN
      CREATE TEMP TABLE a151_stock_matrix
        (LIKE ${identifier(schema)}.production_material_scrap_line INCLUDING DEFAULTS INCLUDING CONSTRAINTS)
        ON COMMIT DROP;

      INSERT INTO a151_stock_matrix (
        scrap_id, line_no, source_issue_line_id, product_id,
        product_code_snapshot, product_name_snapshot, product_unit_snapshot,
        source_warehouse_id, source_warehouse_code_snapshot,
        issue_qty_snapshot, available_scrap_qty_snapshot, scrap_qty, reissue_qty,
        is_stock_in, target_warehouse_id, target_warehouse_code_snapshot, stock_in_status
      )
      SELECT gen_random_uuid(), fixture.line_no, gen_random_uuid(), gen_random_uuid(),
             'A151-MATRIX', 'A151 matrix material', 'PCS', gen_random_uuid(), 'SOURCE-WH',
             1, 1, 0, 0,
             fixture.is_stock_in, fixture.target_warehouse_id,
             fixture.target_warehouse_code, fixture.stock_in_status
      FROM (VALUES
        (1, FALSE, NULL::UUID, NULL::VARCHAR, 'NOT_REQUIRED'),
        (2, TRUE, gen_random_uuid(), 'SCRAP-WH', 'PENDING'),
        (3, TRUE, gen_random_uuid(), 'SCRAP-WH', 'STOCKED_IN'),
        (4, TRUE, gen_random_uuid(), 'SCRAP-WH', 'REVERSED')
      ) fixture(line_no, is_stock_in, target_warehouse_id, target_warehouse_code, stock_in_status);

      BEGIN
        UPDATE a151_stock_matrix
        SET is_stock_in=TRUE, target_warehouse_id=gen_random_uuid(),
            target_warehouse_code_snapshot='SCRAP-WH', stock_in_status='NOT_REQUIRED'
        WHERE line_no=1;
        RAISE EXCEPTION 'A151 matrix accepted is_stock_in=true with NOT_REQUIRED';
      EXCEPTION WHEN check_violation THEN NULL;
      END;

      BEGIN
        UPDATE a151_stock_matrix SET stock_in_status='PENDING' WHERE line_no=1;
        RAISE EXCEPTION 'A151 matrix accepted is_stock_in=false with PENDING';
      EXCEPTION WHEN check_violation THEN NULL;
      END;

      BEGIN
        UPDATE a151_stock_matrix
        SET target_warehouse_id=gen_random_uuid(), target_warehouse_code_snapshot='SCRAP-WH'
        WHERE line_no=1;
        RAISE EXCEPTION 'A151 matrix accepted target warehouse while is_stock_in=false';
      EXCEPTION WHEN check_violation THEN NULL;
      END;

      BEGIN
        UPDATE a151_stock_matrix
        SET target_warehouse_id=NULL, target_warehouse_code_snapshot=NULL
        WHERE line_no=2;
        RAISE EXCEPTION 'A151 matrix accepted a missing target warehouse while is_stock_in=true';
      EXCEPTION WHEN check_violation THEN NULL;
      END;

      BEGIN
        UPDATE a151_stock_matrix SET target_warehouse_code_snapshot='   ' WHERE line_no=2;
        RAISE EXCEPTION 'A151 matrix accepted a blank target warehouse code';
      EXCEPTION WHEN check_violation THEN NULL;
      END;
    END $matrix$;
  `);
}

function insertAccountSet(database, id, code, schema, createMissing) {
  psql(database, `
    INSERT INTO public.sys_account_set (
      id, code, name, environment, database_name, schema_name,
      attachment_prefix, redis_key_prefix, accounting_period, business_period,
      enabled, initialized
    ) VALUES (
      ${literal(id)}::uuid, ${literal(code)}, ${literal(code)}, 'A151 regression',
      ${literal(database)}, ${literal(schema)}, ${literal(`account-sets/${code}`)},
      ${literal(code)}, '2026-07', '2026-07', TRUE, TRUE
    );
    SELECT public.jdy_sync_tenant_schema(${literal(schema)}, ${createMissing ? "TRUE" : "FALSE"});
  `);
}

function seedUpgradeFixture() {
  insertAccountSet(upgradeDatabase, tenantId, tenantCode, tenantSchema, true);
  const q = identifier(tenantSchema);
  psql(upgradeDatabase, `
    INSERT INTO ${q}.md_customer (code, name, audit_status)
    VALUES (${literal(customerCode)}, 'A151 historical customer', 'AUDITED');

    INSERT INTO public.sys_user_account_set (user_id, account_set_id, role_code, is_default, enabled)
    SELECT id, ${literal(tenantId)}::uuid, 'ADMIN', FALSE, TRUE
    FROM public.sys_user
    WHERE username='admin'
    ON CONFLICT (user_id, account_set_id) DO UPDATE
    SET role_code='ADMIN', enabled=TRUE, updated_at=now();

    DO $backup$
    DECLARE
      managed RECORD;
      admin_id UUID;
      copied_count INTEGER := 0;
    BEGIN
      CREATE SCHEMA ${identifier(backupSchema)};
      FOR managed IN
        SELECT table_name FROM public.sys_tenant_managed_table ORDER BY restore_order, table_name
      LOOP
        EXECUTE format(
          'CREATE TABLE %I.%I AS TABLE %I.%I',
          ${literal(backupSchema)}, managed.table_name,
          ${literal(tenantSchema)}, managed.table_name
        );
        copied_count := copied_count + 1;
      END LOOP;
      IF copied_count <> 82 THEN
        RAISE EXCEPTION 'A151 historical fixture expected 82 pre-V108 tables, got %', copied_count;
      END IF;
      SELECT id INTO STRICT admin_id FROM public.sys_user WHERE username='admin';
      INSERT INTO public.sys_account_set_backup (
        id, account_set_id, account_set_code, account_set_name,
        backup_name, backup_schema_name, attachment_prefix,
        table_count, row_count, created_by
      ) VALUES (
        ${literal(backupId)}::uuid, ${literal(tenantId)}::uuid,
        ${literal(tenantCode)}, ${literal(tenantCode)},
        ${literal(backupName)}, ${literal(backupSchema)}, '', 82, 1, admin_id
      );
    END $backup$;
  `);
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
  assert(port > 0, "failed to reserve isolated backend port");
  return port;
}

async function tailFile(filePath, maximumLength = 12_000) {
  try {
    return (await readFile(filePath, "utf8")).slice(-maximumLength);
  } catch {
    return "";
  }
}

function processGroupIsAlive(processInfo) {
  return regressionProcessTreeIsAlive(processInfo);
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
    const deadline = Date.now() + 8_000;
    while (processGroupIsAlive(processInfo) && Date.now() < deadline) await sleep(100);
    if (processGroupIsAlive(processInfo)) {
      processInfo.forcedKill = true;
      try {
        signalRegressionProcessTree(processInfo, "SIGKILL");
      } catch (error) {
        if (error?.code !== "ESRCH") throw error;
      }
      const killDeadline = Date.now() + 3_000;
      while (processGroupIsAlive(processInfo) && Date.now() < killDeadline) await sleep(100);
    }
    assert(!processGroupIsAlive(processInfo), "isolated A151 backend process group did not terminate");
    processInfo.stopped = true;
  })();
  return processInfo.stopPromise;
}

async function startBackend(database = upgradeDatabase, purpose = "restore") {
  assert(!signalBeingHandled, "cannot start a backend after interruption");
  safeDatabase(database);
  const port = await reserveHttpPort();
  assert(!signalBeingHandled, "backend startup interrupted before spawn");
  assert.notEqual(port, 8080, "A151 migration regression must never bind the live backend port");
  const name = `a151-migration-${token}-${purpose}-${processes.length + 1}`;
  const logPath = path.join(isolationDir, `${name}.log`);
  const logFile = await open(logPath, "w");
  if (signalBeingHandled) {
    await logFile.close();
    throw new Error("backend startup interrupted before spawn");
  }
  const env = {
    ...process.env,
    JAVA_HOME: process.env.JAVA_HOME || "/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home",
    JDY_SERVER_PORT: String(port),
    JDY_DB_URL: `jdbc:postgresql://127.0.0.1:5432/${database}`,
    JDY_DB_USERNAME: user,
    JDY_DB_PASSWORD: password,
    JDY_DB_POOL_MINIMUM_IDLE: "0",
    JDY_DB_POOL_MAXIMUM_SIZE: "4",
    JDY_REDIS_HOST: "127.0.0.1",
    JDY_REDIS_PORT: "6379",
    SPRING_FLYWAY_LOCATIONS: "classpath:db/migration",
    SPRING_SESSION_REDIS_NAMESPACE: redisNamespace,
    JDY_PASSWORD_RESET_REDIS_KEY_PREFIX: passwordResetPrefix,
    JDY_PASSWORD_RESET_CLEANUP_FIXED_DELAY_MS: "3600000",
    JDY_PASSWORD_RESET_CLEANUP_INITIAL_DELAY_MS: "3600000",
    JDY_MASTER_DATA_IMPORT_CLEANUP_INITIAL_DELAY_MS: "3600000"
  };
  delete env.SPRING_APPLICATION_JSON;
  delete env.SPRING_PROFILES_DEFAULT;
  delete env.SPRING_PROFILES_INCLUDE;
  const child = spawn("./mvnw", ["spring-boot:run"], {
    cwd: path.join(root, "backend"),
    env,
    detached: false,
    stdio: ["ignore", logFile.fd, logFile.fd]
  });
  const processInfo = {
    name, child, port, baseUrl: `http://127.0.0.1:${port}`, logPath,
    spawnError: null, stopped: false, forcedKill: false
  };
  processes.push(processInfo);
  child.once("error", (error) => { processInfo.spawnError = error; });
  try {
    registerRegressionProcessTree(processInfo);
  } finally {
    await logFile.close();
  }
  for (let attempt = 1; attempt <= 240; attempt += 1) {
    assert(!signalBeingHandled, "backend startup interrupted");
    if (processInfo.spawnError) throw processInfo.spawnError;
    if (child.exitCode != null) throw new Error(`isolated backend exited before health check:\n${await tailFile(logPath)}`);
    try {
      const response = await fetch(`${processInfo.baseUrl}/api/system/health`, { signal: AbortSignal.timeout(1_000) });
      if (response.ok) {
        result.processes.push({ name, database, purpose, port, log: path.relative(root, logPath) });
        return processInfo;
      }
    } catch {
      // Maven compilation or backend startup is still in progress.
    }
    await sleep(500);
  }
  throw new Error(`isolated backend did not become healthy:\n${await tailFile(logPath)}`);
}

async function apiRequest(baseUrl, cookie, pathname, options = {}) {
  const headers = new Headers(options.headers ?? {});
  if (cookie) headers.set("Cookie", cookie);
  const response = await fetch(`${baseUrl}${pathname}`, {
    method: options.method ?? "GET",
    headers,
    body: options.body,
    signal: AbortSignal.timeout(options.timeoutMs ?? 120_000)
  });
  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { text };
  }
  return { status: response.status, data, text };
}

function redisKeys() {
  return [`${redisNamespace}:*`, `${passwordResetPrefix}:*`].flatMap((pattern) => {
    const output = execFileSync(
      "docker",
      ["exec", redisContainer, "redis-cli", "--raw", "--scan", "--pattern", pattern],
      { encoding: "utf8" }
    ).trim();
    return output ? output.split(/\r?\n/).filter(Boolean) : [];
  });
}

function clearRedisKeys() {
  requireClosedOwnedProcesses("clear Redis namespace");
  for (const key of redisKeys()) {
    requireClosedOwnedProcesses("delete Redis key");
    execFileSync("docker", ["exec", redisContainer, "redis-cli", "DEL", key], { encoding: "utf8" });
  }
}

function recordCleanupError(action, error) {
  const message = `${action}: ${error?.stack ?? String(error)}`;
  if (!result.cleanup.errors.includes(message)) result.cleanup.errors.push(message);
}

function observeOwnedProcesses() {
  const states = processes.map((processInfo) => {
    let alive = null;
    try {
      alive = processGroupIsAlive(processInfo);
    } catch (error) {
      processInfo.cleanupIdentityUnproven = true;
      recordCleanupError(`inspect ${processInfo.name}`, error);
    }
    return {
      name: processInfo.name, pid: processInfo.child?.pid ?? null,
      log: path.relative(root, processInfo.logPath),
      status: processInfo.cleanupIdentityUnproven ? "unproven" : alive ? "running" : "closed"
    };
  });
  result.cleanup.processStates = states;
  result.cleanup.processResidue = states.filter((entry) => entry.status === "running").map((entry) => entry.name);
  result.cleanup.unprovenProcesses = states.filter((entry) => entry.status === "unproven").map((entry) => entry.name);
  result.cleanup.forcedProcessKills = processes.filter((entry) => entry.forcedKill).map((entry) => entry.name);
  result.cleanup.processesClosed = states.every((entry) => entry.status === "closed");
  return result.cleanup.processesClosed;
}

function requireClosedOwnedProcesses(action) {
  if (observeOwnedProcesses()) return;
  result.cleanup.retainedResources = {
    databases: [upgradeDatabase, freshDatabase], redisNamespace,
    passwordResetPrefix, reason: "owned process closure could not be proven"
  };
  const error = new Error(`refusing ${action}; retain resources until all owned processes are proven closed`);
  recordCleanupError("resource cleanup blocked", error);
  throw error;
}

function exitLastResort() {
  for (const processInfo of [...processes].reverse()) {
    try {
      if (!processGroupIsAlive(processInfo)) continue;
    } catch (error) {
      processInfo.cleanupIdentityUnproven = true;
      recordCleanupError(`inspect before force ${processInfo.name}`, error);
      continue;
    }
    try {
      signalRegressionProcessTree(processInfo, "SIGKILL");
      processInfo.forcedKill = true;
    } catch (error) {
      recordCleanupError(`force ${processInfo.name}`, error);
    }
  }
}

function cleanup() {
  if (cleanupPromise) return cleanupPromise;
  cleanupPromise = (async () => {
    for (const processInfo of [...processes].reverse()) {
      try {
        await stopBackend(processInfo);
      } catch (error) {
        recordCleanupError(`stop ${processInfo.name}`, error);
      }
    }
    exitLastResort();
    const deadline = Date.now() + 3_000;
    while (!observeOwnedProcesses() && result.cleanup.unprovenProcesses.length === 0 && Date.now() < deadline) {
      await sleep(100);
    }
    try {
      requireClosedOwnedProcesses("cleanup Redis and databases");
    } catch {
      return;
    }
    try {
      clearRedisKeys();
      result.cleanup.redisKeys = redisKeys();
      assert.deepEqual(result.cleanup.redisKeys, [], "temporary A151 Redis keys must be removed");
    } catch (error) {
      result.cleanup.errors.push(`Redis cleanup: ${error?.stack ?? String(error)}`);
    }
    for (const database of [freshDatabase, upgradeDatabase]) {
      if (!createdDatabases.has(database)) continue;
      try {
        dropDatabase(database);
      } catch (error) {
        result.cleanup.errors.push(`drop ${database}: ${error?.stack ?? String(error)}`);
      }
    }
    try {
      // Query maintenance DB only after stopping all processes and dropping the
      // two exact databases owned by this run.
      const residue = execFileSync(
        "docker",
        ["exec", container, "psql", "-X", "-U", user, "-d", "postgres", "-tAq", "-c",
          `SELECT COALESCE(string_agg(datname, ',' ORDER BY datname), '') FROM pg_database WHERE datname IN (${literal(upgradeDatabase)}, ${literal(freshDatabase)})`],
        { encoding: "utf8" }
      ).trim();
      result.cleanup.databases = { residue };
      assert.equal(residue, "", "temporary A151 databases must be removed");
    } catch (error) {
      result.cleanup.errors.push(`database residue: ${error?.stack ?? String(error)}`);
    }
  })();
  return cleanupPromise;
}

let backend = null;
let primaryError = null;
let cleanupPromise = null;
let signalBeingHandled = null;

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
      recordCleanupError("interrupted cleanup", error);
    }).finally(async () => {
      result.ok = false;
      result.failure = primaryError?.stack ?? String(primaryError);
      try {
        await persistResult();
      } finally {
        removeLifecycleHandlers();
        process.exitCode = exitCode;
      }
    }).catch((error) => {
      console.error(error?.stack ?? String(error));
      process.exitCode = exitCode;
    });
  };
  signalHandlers.set(signal, handler);
  process.on(signal, handler);
}
process.on("exit", exitLastResort);

try {
  const migrationSource = await readFile(migrationPath, "utf8");
  assert(!/\bvoided_by\s+(?:UUID|VARCHAR|TEXT|TIMESTAMPTZ|BOOLEAN|INTEGER|BIGINT|NUMERIC)\b/i.test(migrationSource), "V108 must not declare voided_by");
  assert.equal((migrationSource.match(/CONSTRAINT ck_/g) ?? []).length, 17, "V108 source must define exactly 17 CHECK constraints");
  assert(migrationSource.includes("expected=84/79/176/97"), "V108 must freeze the tenant sync topology");

  createDatabase(upgradeDatabase);
  result.upgrade.historicalFlywayOutput = await flyway(upgradeDatabase, 107);
} catch (error) {
  primaryError = error;
  result.failure = error?.stack ?? String(error);
}

if (!primaryError) {
  try {
    seedUpgradeFixture();
    assert.equal(scalar(upgradeDatabase, `SELECT public.jdy_sync_tenant_schema(${literal(tenantSchema)}, FALSE)`), "82", "pre-V108 tenant topology must remain the frozen V105 shape");
    const compatibilitySql = (statement) => psql(upgradeDatabase, statement);
    const sourceProof = captureLegacyBackupProof({
      sql: compatibilitySql,
      database: upgradeDatabase,
      ownedDatabases: createdDatabases,
      backupIds: [backupId],
      expectedVersion: "107",
      runId: token,
      sourceScript: "scripts/a151-material-scrap-migration-regression.mjs",
      filePath: backupProofPath
    });
    const compatibilityProofs = [sourceProof];
    result.backupCompatibility = {
      sourceProof: { filePath: path.relative(root, sourceProof.filePath), sha256: sourceProof.sha256 }
    };
    await persistResult();

    const upgradeFlywayOutput = await flyway(upgradeDatabase);
    const upgradeHistory = history(upgradeDatabase);
    assertPublishedMigrationHistory(upgradeHistory, "A151 upgrade history");
    const currentHeadRows = upgradeHistory.filter((row) => row.version === migrationHead.version);
    assert.equal(currentHeadRows.length, 1, "upgrade must apply the repository current head exactly once");
    assert.equal(currentHeadRows[0].success, true, "repository current head must be successful");
    assert.equal(currentHeadRows[0].script, migrationHead.script, "repository current head script must match migration sources");
    assert.equal(upgradeHistory.at(-1)?.version, migrationHead.version, `repository latest upgrade must end at V${migrationHead.version}`);
    const publicTopology = topology(upgradeDatabase, "public");
    const tenantTopology = topology(upgradeDatabase, tenantSchema);
    assertTopology("upgrade public", publicTopology, true);
    assertTopology("upgrade tenant", tenantTopology);
    assertScrapShape(upgradeDatabase, "public");
    assertScrapShape(upgradeDatabase, tenantSchema);
    assertStockInMatrix(upgradeDatabase, "public");
    assertStockInMatrix(upgradeDatabase, tenantSchema);
    assertScrapShape(upgradeDatabase, backupSchema, true);
    assert.equal(scalar(upgradeDatabase, `SELECT count(*) FROM ${identifier(backupSchema)}.production_material_scrap`), "0", "historical backup header shell must be empty");
    assert.equal(scalar(upgradeDatabase, `SELECT count(*) FROM ${identifier(backupSchema)}.production_material_scrap_line`), "0", "historical backup line shell must be empty");

    const syncCounts = [
      Number(scalar(upgradeDatabase, `SELECT public.jdy_sync_tenant_schema(${literal(tenantSchema)}, FALSE)`)),
      Number(scalar(upgradeDatabase, `SELECT public.jdy_sync_tenant_schema(${literal(tenantSchema)}, FALSE)`))
    ];
    assert.deepEqual(syncCounts, Array(2).fill(latestTopology.managedTables), "repeat existing-tenant sync must be stable");
    insertAccountSet(upgradeDatabase, newTenantId, `A151-NEW-${token.toUpperCase()}`, newTenantSchema, true);
    assertTopology("new tenant", topology(upgradeDatabase, newTenantSchema));
    assertScrapShape(upgradeDatabase, newTenantSchema);
    assertStockInMatrix(upgradeDatabase, newTenantSchema);

    result.upgrade = {
      ...result.upgrade,
      flywayOutput: upgradeFlywayOutput,
      migrationHistory: upgradeHistory,
      history: upgradeHistory.at(-1),
      currentMigrationHead: migrationHead,
      publicTopology,
      tenantTopology,
      syncCounts,
      historicalBackupTableCount: Number(scalar(upgradeDatabase, `SELECT table_count FROM public.sys_account_set_backup WHERE id=${literal(backupId)}::uuid`))
    };

    const historyBeforeRepeat = JSON.stringify(upgradeHistory);
    const repeatFlywayOutput = await flyway(upgradeDatabase);
    const historyAfterRepeat = JSON.stringify(history(upgradeDatabase));
    assert.equal(historyAfterRepeat, historyBeforeRepeat, "repeat Flyway migrate must be a no-op");
    assert.equal(scalar(upgradeDatabase, "SELECT count(*) FROM public.flyway_schema_history WHERE version='109'"), "1", "V109 history must remain singular");
    assert.equal(scalar(upgradeDatabase, "SELECT count(*) FROM public.flyway_schema_history WHERE version='110'"), "1", "V110 history must remain singular");
    assert.equal(scalar(upgradeDatabase, "SELECT count(*) FROM public.flyway_schema_history WHERE version='111'"), "1", "V111 history must remain singular");
    assert.equal(scalar(upgradeDatabase, "SELECT count(*) FROM public.flyway_schema_history WHERE version='112'"), "1", "V112 history must remain singular");
    assert.equal(scalar(upgradeDatabase, "SELECT count(*) FROM public.flyway_schema_history WHERE version='113'"), "1", "V113 history must remain singular");
    assert.equal(scalar(upgradeDatabase, `SELECT count(*) FROM public.flyway_schema_history WHERE version=${literal(migrationHead.version)}`), "1", "repository current head history must remain singular");
    result.repeat = { flywayOutput: repeatFlywayOutput, noOp: true, v108Rows: 1, v109Rows: 1, v110Rows: 1, v111Rows: 1, v112Rows: 1, v113Rows: 1, currentHeadRows: 1 };

    requireClosedOwnedProcesses("inspect and compensate the proven historical backup");
    const compatibilityState = inspectLegacyBackups({ sql: compatibilitySql, backupIds: [backupId] });
    const compatibilityManifest = prepareLegacyBackupAllowlist({
      state: compatibilityState,
      proofs: compatibilityProofs,
      backupIds: [backupId],
      authorization: { kind: "run-owned-fixture", runId: token, backupIds: [backupId] }
    });
    result.backupCompatibility.manifestSha256 = compatibilityManifest.sha256;
    const compatibilityOptions = {
      sql: compatibilitySql,
      manifest: compatibilityManifest,
      proofs: compatibilityProofs,
      pendingPath: backupCompatibilityPendingPath,
      receiptPath: backupCompatibilityReceiptPath,
      maintenanceWindow: true
    };
    const compatibilityReceipt = applyLegacyBackupCompatibility(compatibilityOptions);
    assert.equal(compatibilityReceipt.ok, true, "historical backup compatibility repair must succeed");
    assert.equal(compatibilityReceipt.changed, true, "proven historical backup must receive its first compatibility repair");
    assert.equal(compatibilityReceipt.manifestSha256, compatibilityManifest.sha256,
      "compatibility receipt must bind the explicitly authorized manifest");
    const compatibilityRepeat = applyLegacyBackupCompatibility({ ...compatibilityOptions, receipt: compatibilityReceipt });
    assert.equal(compatibilityRepeat.ok, true, "recorded compatibility repeat must succeed");
    assert.equal(compatibilityRepeat.changed, false, "recorded compatibility repeat must be unchanged");
    assert.equal(compatibilityRepeat.manifestSha256, compatibilityReceipt.manifestSha256);
    assert.deepEqual(compatibilityRepeat.after, compatibilityReceipt.after,
      "repeat compatibility must preserve the exact recorded post-repair state");
    result.backupCompatibility = {
      ...result.backupCompatibility,
      manifestSha256: compatibilityManifest.sha256,
      receipt: {
        ok: compatibilityReceipt.ok, changed: compatibilityReceipt.changed,
        before: compatibilityReceipt.before.map(({ backupId, schemaDigest }) => ({ backupId, schemaDigest })),
        after: compatibilityReceipt.after.map(({ backupId, schemaDigest }) => ({ backupId, schemaDigest })),
        receiptPath: path.relative(root, compatibilityReceipt.receiptPath)
      },
      repeatUnchanged: true
    };
    await persistResult();

    psql(upgradeDatabase, `DELETE FROM ${identifier(tenantSchema)}.md_customer WHERE code=${literal(customerCode)}`);
    assert.equal(scalar(upgradeDatabase, `SELECT count(*) FROM ${identifier(tenantSchema)}.md_customer WHERE code=${literal(customerCode)}`), "0", "tenant mutation must remove historical customer before restore");
    assert.deepEqual(redisKeys(), [], "isolated Redis namespace must start empty");
    backend = await startBackend();
    let cookie = null;
    try {
      cookie = await loginApi(backend.baseUrl, "admin", "admin123", tenantCode);
      const restore = await apiRequest(
        backend.baseUrl,
        cookie,
        `/api/system/account-sets/current/backups/${encodeURIComponent(backupName)}/restore`,
        { method: "POST" }
      );
      assert.equal(restore.status, 200, `historical backup restore failed: ${restore.text}`);
      assert.equal(restore.data?.ok, true, `historical backup restore did not report success: ${restore.text}`);
      assert.equal(scalar(upgradeDatabase, `SELECT name FROM ${identifier(tenantSchema)}.md_customer WHERE code=${literal(customerCode)}`), "A151 historical customer", "historical backup must restore pre-V108 business data");
      assert.equal(scalar(upgradeDatabase, `SELECT count(*) FROM ${identifier(tenantSchema)}.production_material_scrap`), "0", "historical restore must preserve empty V108 header semantics");
      assert.equal(scalar(upgradeDatabase, `SELECT count(*) FROM ${identifier(tenantSchema)}.production_material_scrap_line`), "0", "historical restore must preserve empty V108 line semantics");
      assertScrapShape(upgradeDatabase, tenantSchema);
      result.historicalBackupRestore = {
        status: restore.status,
        restoredCustomer: customerCode,
        scrapRows: 0,
        backupMetadataTableCount: 82,
        targetManagedTables: latestTopology.managedTables
      };
      await apiRequest(backend.baseUrl, cookie, "/api/system/logout", { method: "POST", timeoutMs: 10_000 });
      cookie = null;
    } finally {
      if (cookie) await apiRequest(backend.baseUrl, cookie, "/api/system/logout", { method: "POST", timeoutMs: 10_000 }).catch(() => null);
      await stopBackend(backend);
      backend = null;
    }
    clearRedisKeys();
    assert.deepEqual(redisKeys(), [], "isolated Redis namespace must be empty after backend shutdown");

    createDatabase(freshDatabase);
    const freshFlywayOutput = await flyway(freshDatabase);
    const freshHistory = history(freshDatabase);
    assertPublishedMigrationHistory(freshHistory, "A151 fresh history");
    const freshCurrentHeadRows = freshHistory.filter((row) => row.version === migrationHead.version);
    assert.equal(freshCurrentHeadRows.length, 1, "fresh migration must apply the repository current head exactly once");
    assert.equal(freshCurrentHeadRows[0].success, true, "fresh repository current head must be successful");
    assert.equal(freshCurrentHeadRows[0].script, migrationHead.script, "fresh repository current head script must match migration sources");
    assert.equal(freshHistory.at(-1)?.version, migrationHead.version, `fresh V1-to-latest migration must end at V${migrationHead.version}`);
    assertTopology("fresh public", topology(freshDatabase, "public"), true);
    assertScrapShape(freshDatabase, "public");
    insertAccountSet(freshDatabase, freshTenantId, `A151-FRESH-${token.toUpperCase()}`, freshTenantSchema, true);
    const freshTenantTopology = topology(freshDatabase, freshTenantSchema);
    assertTopology("fresh tenant", freshTenantTopology);
    assertScrapShape(freshDatabase, freshTenantSchema);
    assertStockInMatrix(freshDatabase, "public");
    assertStockInMatrix(freshDatabase, freshTenantSchema);
    assert.equal(scalar(freshDatabase, `SELECT public.jdy_sync_tenant_schema(${literal(freshTenantSchema)}, FALSE)`), String(latestTopology.managedTables), "fresh tenant repeat sync must return the frozen latest managed count");
    const freshHistoryBeforeRepeat = JSON.stringify(freshHistory);
    const freshRepeatFlywayOutput = await flyway(freshDatabase);
    assert.equal(JSON.stringify(history(freshDatabase)), freshHistoryBeforeRepeat, "fresh repeat Flyway migrate must be a no-op");
    result.fresh = {
      flywayOutput: freshFlywayOutput,
      repeatFlywayOutput: freshRepeatFlywayOutput,
      migrationHistory: freshHistory,
      history: freshHistory.at(-1),
      currentMigrationHead: migrationHead,
      publicTopology: topology(freshDatabase, "public"),
      tenantTopology: freshTenantTopology
    };

    result.ok = true;
  } catch (error) {
    primaryError = error;
    result.failure = error?.stack ?? String(error);
  }
}

try {
  await cleanup();
} catch (error) {
  recordCleanupError("final cleanup", error);
} finally {
  if (result.cleanup.errors.length > 0) {
    result.cleanup.failure = result.cleanup.errors.join("; ");
    primaryError ??= new Error(result.cleanup.failure);
  }
  result.finishedAt = new Date().toISOString();
  result.ok = result.ok && !primaryError;
  try {
    await persistResult();
  } finally {
    removeLifecycleHandlers();
  }
}

console.log(JSON.stringify({
  ok: result.ok && !primaryError,
  resultPath: path.relative(root, runResultPath),
  upgrade: result.upgrade,
  historicalBackupRestore: result.historicalBackupRestore,
  fresh: result.fresh,
  cleanup: result.cleanup
}, null, 2));

if (primaryError) {
  console.error(primaryError?.stack ?? String(primaryError));
  process.exitCode = 1;
}
