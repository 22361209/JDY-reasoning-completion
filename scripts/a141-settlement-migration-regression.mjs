import { execFileSync, spawn } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdir, open, readFile, writeFile } from "node:fs/promises";
import http from "node:http";
import path from "node:path";

import { loginApi } from "./helpers/regression-auth.mjs";
import {
  assertPublishedMigrationHistory,
  currentMigrationHead
} from "./helpers/current-migration-head.mjs";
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

const rootDir = path.resolve(import.meta.dirname, "..");
const verificationDir = path.join(rootDir, "verification");
const isolationDir = path.join(verificationDir, "a141-settlement-migration-isolation");
const resultPath = path.join(verificationDir, "a141-settlement-migration-regression.json");
const migrationDir = path.join(rootDir, "backend/src/main/resources/db/migration");
const migrationHead = await currentMigrationHead(migrationDir);
const container = process.env.JDY_POSTGRES_CONTAINER || "jdy-erp-postgres";
const redisContainer = process.env.JDY_REDIS_CONTAINER || "jdy-erp-redis";
const databaseUser = process.env.JDY_DATABASE_USER || "jdy";
const databasePassword = process.env.JDY_DATABASE_PASSWORD || "jdy_dev";
const token = randomBytes(6).toString("hex");
const runResultPath = path.join(isolationDir, `a141-migration-${token}-result.json`);
const backupProofPath = path.join(isolationDir, `a141-migration-${token}-legacy-backup-proof.json`);
const backupCompatibilityPendingPath = path.join(isolationDir, `a141-migration-${token}-material-return-pending.json`);
const backupCompatibilityReceiptPath = path.join(isolationDir, `a141-migration-${token}-material-return-receipt.json`);
const upperToken = token.toUpperCase();
const upgradeDatabase = `jdy_a141_mig_${token}`;
const freshDatabase = `jdy_a141_fresh_${token}`;
const tenantSchema = `tenant_a141_mig_${token}`;
const backupSchema = `bk_a141_mig_${token}`;
const tenantCode = `A141-MIG-${upperToken}`;
const tenantId = randomUUID();
const backupId = randomUUID();
const backupName = `BK-${tenantCode}-${upperToken}`;
const restoredImportBatchId = randomUUID();
const redisNamespace = `jdy:a141:migration:${token}`;
const passwordResetRedisPrefix = `jdy:a141:{migration-${token}}:password-reset`;
const processes = [];
const createdDatabases = new Set();
// V125's frozen current managed catalog; V101-V104 historical oracles stay fixed.
const latestTopology = Object.freeze({ managedTables: 92, checkConstraints: 130 });

const fixtures = {
  public: makeFixture("PUBLIC"),
  tenant: makeFixture("TENANT")
};

await mkdir(isolationDir, { recursive: true });

const result = {
  ok: false,
  generatedAt: new Date().toISOString(),
  token,
  runtime: {
    postgresContainer: container,
    redisContainer,
    flywayVersion: "11.7.2",
    upgradeDatabase,
    freshDatabase,
    tenantSchema,
    backupSchema
  },
  upgrade: {
    target101: {},
    fixtures: {},
    migration102: {},
    migration103: {},
    migration104: {},
    latest: {},
    repeatFlyway: {},
    repeatTenantSync: {},
    restoreApi: {}
  },
  fresh: {},
  migrationExecutions: [],
  processes: [],
  cleanup: {
    errors: [],
    forcedProcessKills: [],
    databases: {},
    redisKeysDeleted: 0,
    processResidue: []
  }
};

let primaryError = null;
let cleanupPromise = null;
let signalBeingHandled = null;
let resultWritePromise = Promise.resolve();

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function errorText(error) {
  return error instanceof Error ? error.stack ?? error.message : String(error);
}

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

function sqlLiteral(value) {
  return `'${String(value).replaceAll("'", "''")}'`;
}

function quoteIdentifier(value) {
  const normalized = String(value);
  assert(/^[a-z][a-z0-9_]{0,62}$/.test(normalized), `unsafe SQL identifier: ${normalized}`);
  return `"${normalized}"`;
}

function canonical(value) {
  if (Array.isArray(value)) {
    return value.map(canonical);
  }
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value).sort().map((key) => [key, canonical(value[key])])
    );
  }
  return value;
}

function same(left, right) {
  return JSON.stringify(canonical(left)) === JSON.stringify(canonical(right));
}

function digest(value) {
  return createHash("sha256").update(JSON.stringify(canonical(value))).digest("hex");
}

function sleep(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function makeFixture(label) {
  const marker = `${label}-${upperToken}`;
  return {
    label,
    customerId: randomUUID(),
    supplierId: randomUUID(),
    receivableId: randomUUID(),
    receiptIds: [randomUUID(), randomUUID()],
    payableId: randomUUID(),
    paymentIds: [randomUUID(), randomUUID()],
    customerCode: `A141-C-${marker}`,
    supplierCode: `A141-S-${marker}`,
    receivableNo: `AR-A141-${marker}`,
    receiptNos: [`ARCT-A141-${marker}-01`, `ARCT-A141-${marker}-02`],
    payableNo: `AP-A141-${marker}`,
    paymentNos: [`APAY-A141-${marker}-01`, `APAY-A141-${marker}-02`]
  };
}

function psql(database, statement) {
  return execFileSync(
    "docker",
    [
      "exec", container, "psql", "-X", "-v", "ON_ERROR_STOP=1", "-U", databaseUser,
      "-d", database, "-tAq", "-c", statement
    ],
    { encoding: "utf8", maxBuffer: 20 * 1024 * 1024 }
  ).trim();
}

function sqlJson(database, statement) {
  const raw = psql(database, statement);
  return raw ? JSON.parse(raw) : null;
}

function createDatabase(database) {
  assert(!signalBeingHandled, "cannot create a database after interruption");
  assert(database === upgradeDatabase || database === freshDatabase, "database must belong to this run");
  assert(/^jdy_a141_(?:mig|fresh)_[a-f0-9]{12}$/.test(database), `refusing to create unsafe database ${database}`);
  execFileSync("docker", ["exec", container, "createdb", "-U", databaseUser, "-O", databaseUser, database], {
    encoding: "utf8"
  });
  createdDatabases.add(database);
}

function dropDatabase(database) {
  assert(createdDatabases.has(database), "database must have been created successfully by this run");
  requireClosedOwnedProcesses(`drop database ${database}`);
  assert(database === upgradeDatabase || database === freshDatabase, "database must belong to this run");
  assert(/^jdy_a141_(?:mig|fresh)_[a-f0-9]{12}$/.test(database), `refusing to drop unsafe database ${database}`);
  execFileSync(
    "docker",
    ["exec", container, "dropdb", "-U", databaseUser, "--if-exists", "--force", database],
    { encoding: "utf8" }
  );
}

async function flywayMigrate(database, target = null) {
  assert(!signalBeingHandled, "cannot migrate after interruption");
  assert(database === upgradeDatabase || database === freshDatabase, "migration must use this run's isolated databases");
  if (target == null) {
    // The approved historical CLI reads SQL only. Application Flyway also
    // resolves Java V124 from the compiled classpath at the current head.
    const backend = await startBackend(database, "flyway");
    await stopBackend(backend);
    const latestHistory = migrationHistory(database);
    assertPublishedMigrationHistory(latestHistory, "A141 current migration history");
    assert(latestHistory.every((row) => row.success === true), "current migration history contains a failed migration");
    assert(same(latestHistory.map((row) => row.script), migrationHead.sourceScripts), "current migration history must equal the complete SQL and Java source set");
    result.migrationExecutions.push({
      database, target: migrationHead.version, driver: "spring-boot:run / classpath:db/migration",
      log: path.relative(rootDir, backend.logPath), processStopped: backend.stopped
    });
    return (await readFile(backend.logPath, "utf8")).split(/\r?\n/)
      .filter((line) => /flyway|migrat/i.test(line)).slice(-20);
  }
  assert(target === 101 || target === 104, "historical Flyway target must be V101 or V104");
  const args = [
    "org.flywaydb:flyway-maven-plugin:11.7.2:migrate",
    `-Dflyway.url=jdbc:postgresql://localhost:5432/${database}`,
    `-Dflyway.user=${databaseUser}`,
    `-Dflyway.password=${databasePassword}`,
    `-Dflyway.locations=filesystem:${migrationDir}`
  ];
  if (target != null) {
    args.push(`-Dflyway.target=${target}`);
  }
  const output = execFileSync("./scripts/backend-test.sh", args, {
    cwd: rootDir,
    encoding: "utf8",
    maxBuffer: 30 * 1024 * 1024
  });
  result.migrationExecutions.push({ database, target: String(target), driver: "flyway-maven-plugin / filesystem SQL" });
  return output.trim().split(/\r?\n/).slice(-18);
}

function migrationHistory(database) {
  return sqlJson(database, `
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'installedRank', installed_rank,
      'version', version,
      'description', description,
      'script', script,
      'checksum', checksum,
      'success', success
    ) ORDER BY installed_rank), '[]'::jsonb)::text
    FROM public.flyway_schema_history
    WHERE type IN ('SQL', 'JDBC')
  `);
}

function numberingLatestMetrics(database) {
  return sqlJson(database, `
    SELECT jsonb_build_object(
      'publicChecks', (
        SELECT count(*) FROM pg_constraint constraint_row
        JOIN pg_class table_row ON table_row.oid=constraint_row.conrelid
        JOIN pg_namespace schema_row ON schema_row.oid=table_row.relnamespace
        JOIN public.sys_tenant_managed_table managed ON managed.table_name=table_row.relname
        WHERE schema_row.nspname='public' AND constraint_row.contype='c'
      ),
      'tenantChecks', (
        SELECT count(*) FROM pg_constraint constraint_row
        JOIN pg_class table_row ON table_row.oid=constraint_row.conrelid
        JOIN pg_namespace schema_row ON schema_row.oid=table_row.relnamespace
        JOIN public.sys_tenant_managed_table managed ON managed.table_name=table_row.relname
        WHERE schema_row.nspname=${sqlLiteral(tenantSchema)} AND constraint_row.contype='c'
      ),
      'versionCopies', (
        SELECT count(*) FROM information_schema.columns
        WHERE table_schema IN ('public', ${sqlLiteral(tenantSchema)}, ${sqlLiteral(backupSchema)})
          AND table_name='document_number_sequence'
          AND column_name='version'
          AND data_type='bigint'
      ),
      'legacyRows', (
        (SELECT count(*) FROM public.document_number_sequence WHERE document_type='outsourcingSurface')
        + (SELECT count(*) FROM ${quoteIdentifier(tenantSchema)}.document_number_sequence WHERE document_type='outsourcingSurface')
        + (SELECT count(*) FROM ${quoteIdentifier(backupSchema)}.document_number_sequence WHERE document_type='outsourcingSurface')
      )
    )::text
  `);
}

function createTenant() {
  psql(upgradeDatabase, `
    BEGIN;
    INSERT INTO public.sys_account_set (
      id, code, name, environment, database_name, schema_name,
      attachment_prefix, redis_key_prefix, accounting_period, business_period,
      enabled, initialized
    )
    VALUES (
      ${sqlLiteral(tenantId)}::uuid,
      ${sqlLiteral(tenantCode)},
      'A141 migration isolated tenant',
      'A141 regression',
      ${sqlLiteral(upgradeDatabase)},
      ${sqlLiteral(tenantSchema)},
      ${sqlLiteral(`account-sets/${tenantCode}`)},
      ${sqlLiteral(tenantCode)},
      '2026-07',
      '2026-07',
      TRUE,
      TRUE
    );
    SELECT public.jdy_sync_tenant_schema(${sqlLiteral(tenantSchema)}, TRUE);
    INSERT INTO public.sys_user_account_set (
      user_id, account_set_id, role_code, is_default, enabled
    )
    SELECT id, ${sqlLiteral(tenantId)}::uuid, 'ADMIN', FALSE, TRUE
    FROM public.sys_user
    WHERE username = 'admin';
    COMMIT;
  `);
}

function fixtureSql(schema, fixture) {
  const q = quoteIdentifier(schema);
  return `
    INSERT INTO ${q}.md_customer (id, code, name, enabled, audit_status)
    VALUES (
      ${sqlLiteral(fixture.customerId)}::uuid,
      ${sqlLiteral(fixture.customerCode)},
      ${sqlLiteral(`A141 ${fixture.label} migration customer`)},
      TRUE,
      'AUDITED'
    );
    INSERT INTO ${q}.md_supplier (id, code, name, enabled, audit_status)
    VALUES (
      ${sqlLiteral(fixture.supplierId)}::uuid,
      ${sqlLiteral(fixture.supplierCode)},
      ${sqlLiteral(`A141 ${fixture.label} migration supplier`)},
      TRUE,
      'AUDITED'
    );
    INSERT INTO ${q}.ar_receivable (
      id, bill_no, source_bill_no, customer_id, bill_date, amount,
      received_amount, status, created_at, updated_at
    )
    VALUES (
      ${sqlLiteral(fixture.receivableId)}::uuid,
      ${sqlLiteral(fixture.receivableNo)},
      ${sqlLiteral(`SO-A141-${fixture.label}-${upperToken}`)},
      ${sqlLiteral(fixture.customerId)}::uuid,
      DATE '2026-07-01',
      100.00,
      60.00,
      'PART_SETTLED',
      TIMESTAMPTZ '2026-07-01 01:02:03.123456+00',
      TIMESTAMPTZ '2026-07-03 03:04:05.654321+00'
    );
    INSERT INTO ${q}.ar_receipt (
      id, bill_no, receivable_id, receipt_date, amount, created_at
    )
    VALUES
      (
        ${sqlLiteral(fixture.receiptIds[0])}::uuid,
        ${sqlLiteral(fixture.receiptNos[0])},
        ${sqlLiteral(fixture.receivableId)}::uuid,
        DATE '2026-07-02',
        20.00,
        TIMESTAMPTZ '2026-07-02 02:03:04.111111+00'
      ),
      (
        ${sqlLiteral(fixture.receiptIds[1])}::uuid,
        ${sqlLiteral(fixture.receiptNos[1])},
        ${sqlLiteral(fixture.receivableId)}::uuid,
        DATE '2026-07-03',
        40.00,
        TIMESTAMPTZ '2026-07-03 02:03:04.222222+00'
      );
    INSERT INTO ${q}.ap_payable (
      id, bill_no, source_bill_no, supplier_id, bill_date, amount,
      paid_amount, status, created_at, updated_at
    )
    VALUES (
      ${sqlLiteral(fixture.payableId)}::uuid,
      ${sqlLiteral(fixture.payableNo)},
      ${sqlLiteral(`PI-A141-${fixture.label}-${upperToken}`)},
      ${sqlLiteral(fixture.supplierId)}::uuid,
      DATE '2026-07-04',
      200.00,
      75.00,
      'PART_SETTLED',
      TIMESTAMPTZ '2026-07-04 04:05:06.123456+00',
      TIMESTAMPTZ '2026-07-06 06:07:08.654321+00'
    );
    INSERT INTO ${q}.ap_payment (
      id, bill_no, payable_id, payment_date, amount, created_at
    )
    VALUES
      (
        ${sqlLiteral(fixture.paymentIds[0])}::uuid,
        ${sqlLiteral(fixture.paymentNos[0])},
        ${sqlLiteral(fixture.payableId)}::uuid,
        DATE '2026-07-05',
        30.00,
        TIMESTAMPTZ '2026-07-05 05:06:07.111111+00'
      ),
      (
        ${sqlLiteral(fixture.paymentIds[1])}::uuid,
        ${sqlLiteral(fixture.paymentNos[1])},
        ${sqlLiteral(fixture.payableId)}::uuid,
        DATE '2026-07-06',
        45.00,
        TIMESTAMPTZ '2026-07-06 05:06:07.222222+00'
      );
  `;
}

function insertLegacyFixtures() {
  psql(upgradeDatabase, `
    BEGIN;
    ${fixtureSql("public", fixtures.public)}
    ${fixtureSql(tenantSchema, fixtures.tenant)}
    COMMIT;
  `);
}

function createHistoricalBackup() {
  psql(upgradeDatabase, `
    DO $backup$
    DECLARE
      managed RECORD;
      copied_rows BIGINT := 0;
      table_rows BIGINT;
      admin_id UUID;
    BEGIN
      CREATE SCHEMA ${quoteIdentifier(backupSchema)};
      FOR managed IN
        SELECT table_name
        FROM public.sys_tenant_managed_table
        ORDER BY restore_order, table_name
      LOOP
        EXECUTE format(
          'CREATE TABLE %I.%I AS TABLE %I.%I',
          ${sqlLiteral(backupSchema)}, managed.table_name,
          ${sqlLiteral(tenantSchema)}, managed.table_name
        );
        EXECUTE format('SELECT count(*) FROM %I.%I', ${sqlLiteral(backupSchema)}, managed.table_name)
        INTO table_rows;
        copied_rows := copied_rows + table_rows;
      END LOOP;
      SELECT id INTO STRICT admin_id FROM public.sys_user WHERE username = 'admin';
      INSERT INTO public.sys_account_set_backup (
        id, account_set_id, account_set_code, account_set_name,
        backup_name, backup_schema_name, attachment_prefix,
        table_count, row_count, created_by
      )
      VALUES (
        ${sqlLiteral(backupId)}::uuid,
        ${sqlLiteral(tenantId)}::uuid,
        ${sqlLiteral(tenantCode)},
        'A141 migration isolated tenant',
        ${sqlLiteral(backupName)},
        ${sqlLiteral(backupSchema)},
        ${sqlLiteral(`account-sets/${tenantCode}`)},
        (SELECT count(*) FROM public.sys_tenant_managed_table),
        copied_rows,
        admin_id
      );
    END
    $backup$;
  `);
}

function timestampExpression(column) {
  return `to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
}

function legacySnapshot(schema, fixture, migrated) {
  const q = quoteIdentifier(schema);
  const receiptSourceColumn = migrated ? "legacy_receivable_id" : "receivable_id";
  const receiptDateColumn = migrated ? "bill_date" : "receipt_date";
  const paymentSourceColumn = migrated ? "legacy_payable_id" : "payable_id";
  const paymentDateColumn = migrated ? "bill_date" : "payment_date";
  return sqlJson(upgradeDatabase, `
    SELECT jsonb_build_object(
      'customer', (
        SELECT jsonb_build_object('id', id::text, 'code', code, 'name', name)
        FROM ${q}.md_customer WHERE id = ${sqlLiteral(fixture.customerId)}::uuid
      ),
      'supplier', (
        SELECT jsonb_build_object('id', id::text, 'code', code, 'name', name)
        FROM ${q}.md_supplier WHERE id = ${sqlLiteral(fixture.supplierId)}::uuid
      ),
      'receivable', (
        SELECT jsonb_build_object(
          'id', id::text, 'billNo', bill_no, 'sourceBillNo', source_bill_no,
          'customerId', customer_id::text, 'billDate', bill_date::text,
          'amount', amount::text, 'receivedAmount', received_amount::text,
          'status', status, 'createdAt', ${timestampExpression("created_at")},
          'updatedAt', ${timestampExpression("updated_at")}
        )
        FROM ${q}.ar_receivable WHERE id = ${sqlLiteral(fixture.receivableId)}::uuid
      ),
      'receipts', (
        SELECT COALESCE(jsonb_agg(jsonb_build_object(
          'id', id::text, 'billNo', bill_no,
          'receivableId', ${receiptSourceColumn}::text,
          'billDate', ${receiptDateColumn}::text, 'amount', amount::text,
          'createdAt', ${timestampExpression("created_at")}
        ) ORDER BY ${receiptDateColumn}, created_at, id), '[]'::jsonb)
        FROM ${q}.ar_receipt
        WHERE id IN (${fixture.receiptIds.map((id) => `${sqlLiteral(id)}::uuid`).join(", ")})
      ),
      'payable', (
        SELECT jsonb_build_object(
          'id', id::text, 'billNo', bill_no, 'sourceBillNo', source_bill_no,
          'supplierId', supplier_id::text, 'billDate', bill_date::text,
          'amount', amount::text, 'paidAmount', paid_amount::text,
          'status', status, 'createdAt', ${timestampExpression("created_at")},
          'updatedAt', ${timestampExpression("updated_at")}
        )
        FROM ${q}.ap_payable WHERE id = ${sqlLiteral(fixture.payableId)}::uuid
      ),
      'payments', (
        SELECT COALESCE(jsonb_agg(jsonb_build_object(
          'id', id::text, 'billNo', bill_no,
          'payableId', ${paymentSourceColumn}::text,
          'billDate', ${paymentDateColumn}::text, 'amount', amount::text,
          'createdAt', ${timestampExpression("created_at")}
        ) ORDER BY ${paymentDateColumn}, created_at, id), '[]'::jsonb)
        FROM ${q}.ap_payment
        WHERE id IN (${fixture.paymentIds.map((id) => `${sqlLiteral(id)}::uuid`).join(", ")})
      )
    )::text
  `);
}

function formalSnapshot(schema, fixture) {
  const q = quoteIdentifier(schema);
  return sqlJson(upgradeDatabase, `
    SELECT jsonb_build_object(
      'sources', jsonb_build_object(
        'receivableCurrency', (SELECT currency FROM ${q}.ar_receivable WHERE id = ${sqlLiteral(fixture.receivableId)}::uuid),
        'payableCurrency', (SELECT currency FROM ${q}.ap_payable WHERE id = ${sqlLiteral(fixture.payableId)}::uuid)
      ),
      'receipts', (
        SELECT COALESCE(jsonb_agg(jsonb_build_object(
          'id', id::text, 'partyId', party_id::text, 'currency', currency,
          'status', status, 'version', version::text, 'remark', remark,
          'legacyImported', legacy_imported,
          'createdAt', ${timestampExpression("created_at")},
          'updatedAt', ${timestampExpression("updated_at")},
          'auditedAt', ${timestampExpression("audited_at")},
          'auditedBy', audited_by::text
        ) ORDER BY bill_date, created_at, id), '[]'::jsonb)
        FROM ${q}.ar_receipt
        WHERE id IN (${fixture.receiptIds.map((id) => `${sqlLiteral(id)}::uuid`).join(", ")})
      ),
      'receiptAllocations', (
        SELECT COALESCE(jsonb_agg(jsonb_build_object(
          'receiptId', receipt_id::text, 'lineNo', line_no,
          'receivableId', receivable_id::text, 'sourceAmount', source_amount::text,
          'settledBefore', settled_before::text, 'unsettledBefore', unsettled_before::text,
          'settlementAmount', settlement_amount::text, 'remark', remark
        ) ORDER BY receipt_id, line_no), '[]'::jsonb)
        FROM ${q}.ar_receipt_allocation
        WHERE receipt_id IN (${fixture.receiptIds.map((id) => `${sqlLiteral(id)}::uuid`).join(", ")})
      ),
      'receiptFundLineCount', (
        SELECT count(*) FROM ${q}.ar_receipt_fund_line
        WHERE receipt_id IN (${fixture.receiptIds.map((id) => `${sqlLiteral(id)}::uuid`).join(", ")})
      ),
      'payments', (
        SELECT COALESCE(jsonb_agg(jsonb_build_object(
          'id', id::text, 'partyId', party_id::text, 'currency', currency,
          'status', status, 'version', version::text, 'remark', remark,
          'legacyImported', legacy_imported,
          'createdAt', ${timestampExpression("created_at")},
          'updatedAt', ${timestampExpression("updated_at")},
          'auditedAt', ${timestampExpression("audited_at")},
          'auditedBy', audited_by::text
        ) ORDER BY bill_date, created_at, id), '[]'::jsonb)
        FROM ${q}.ap_payment
        WHERE id IN (${fixture.paymentIds.map((id) => `${sqlLiteral(id)}::uuid`).join(", ")})
      ),
      'paymentAllocations', (
        SELECT COALESCE(jsonb_agg(jsonb_build_object(
          'paymentId', payment_id::text, 'lineNo', line_no,
          'payableId', payable_id::text, 'sourceAmount', source_amount::text,
          'settledBefore', settled_before::text, 'unsettledBefore', unsettled_before::text,
          'settlementAmount', settlement_amount::text, 'remark', remark
        ) ORDER BY payment_id, line_no), '[]'::jsonb)
        FROM ${q}.ap_payment_allocation
        WHERE payment_id IN (${fixture.paymentIds.map((id) => `${sqlLiteral(id)}::uuid`).join(", ")})
      ),
      'paymentFundLineCount', (
        SELECT count(*) FROM ${q}.ap_payment_fund_line
        WHERE payment_id IN (${fixture.paymentIds.map((id) => `${sqlLiteral(id)}::uuid`).join(", ")})
      )
    )::text
  `);
}

function assertFormalMigration(schema, fixture, before, legacy, formal) {
  assert(same(before, legacy), `${schema} legacy settlement/source fields changed during V102`);
  assert(formal.sources.receivableCurrency === "CNY" && formal.sources.payableCurrency === "CNY", `${schema} legacy sources must default to CNY`);
  assert(formal.receipts.length === 2, `${schema} should preserve two legacy receipts`);
  assert(formal.payments.length === 2, `${schema} should preserve two legacy payments`);
  for (const row of formal.receipts) {
    assert(row.partyId === fixture.customerId, `${schema} receipt party mismatch`);
    assert(row.currency === "CNY" && row.status === "AUDITED", `${schema} receipt formal status/currency mismatch`);
    assert(row.version === "0" && row.legacyImported === true, `${schema} receipt legacy/version mismatch`);
    assert(row.remark == null && row.auditedBy == null, `${schema} receipt unexpected mutable metadata`);
    assert(row.createdAt === row.updatedAt && row.createdAt === row.auditedAt, `${schema} receipt timestamps were not preserved`);
  }
  for (const row of formal.payments) {
    assert(row.partyId === fixture.supplierId, `${schema} payment party mismatch`);
    assert(row.currency === "CNY" && row.status === "AUDITED", `${schema} payment formal status/currency mismatch`);
    assert(row.version === "0" && row.legacyImported === true, `${schema} payment legacy/version mismatch`);
    assert(row.remark == null && row.auditedBy == null, `${schema} payment unexpected mutable metadata`);
    assert(row.createdAt === row.updatedAt && row.createdAt === row.auditedAt, `${schema} payment timestamps were not preserved`);
  }
  const expectedReceiptAllocations = [
    {
      receiptId: fixture.receiptIds[0], lineNo: 1, receivableId: fixture.receivableId,
      sourceAmount: "100.00", settledBefore: "0.00", unsettledBefore: "100.00",
      settlementAmount: "20.00", remark: null
    },
    {
      receiptId: fixture.receiptIds[1], lineNo: 1, receivableId: fixture.receivableId,
      sourceAmount: "100.00", settledBefore: "20.00", unsettledBefore: "80.00",
      settlementAmount: "40.00", remark: null
    }
  ].sort((left, right) => left.receiptId.localeCompare(right.receiptId));
  const expectedPaymentAllocations = [
    {
      paymentId: fixture.paymentIds[0], lineNo: 1, payableId: fixture.payableId,
      sourceAmount: "200.00", settledBefore: "0.00", unsettledBefore: "200.00",
      settlementAmount: "30.00", remark: null
    },
    {
      paymentId: fixture.paymentIds[1], lineNo: 1, payableId: fixture.payableId,
      sourceAmount: "200.00", settledBefore: "30.00", unsettledBefore: "170.00",
      settlementAmount: "45.00", remark: null
    }
  ].sort((left, right) => left.paymentId.localeCompare(right.paymentId));
  assert(same(formal.receiptAllocations, expectedReceiptAllocations), `${schema} receipt allocation history mismatch: ${JSON.stringify(formal.receiptAllocations)}`);
  assert(same(formal.paymentAllocations, expectedPaymentAllocations), `${schema} payment allocation history mismatch: ${JSON.stringify(formal.paymentAllocations)}`);
  assert(Number(formal.receiptFundLineCount) === 0 && Number(formal.paymentFundLineCount) === 0, `${schema} legacy rows must not synthesize fund lines`);
}

function migratedSnapshot(schema, fixture) {
  return {
    legacy: legacySnapshot(schema, fixture, true),
    formal: formalSnapshot(schema, fixture)
  };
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
  assert(port > 0, "failed to reserve an isolated backend port");
  return port;
}

async function tailFile(filePath, maximumLength = 12_000) {
  try {
    const content = await readFile(filePath, "utf8");
    return content.slice(-maximumLength);
  } catch {
    return "";
  }
}

function processGroupIsAlive(processInfo) {
  return regressionProcessTreeIsAlive(processInfo);
}

async function waitForProcessGroupExit(processInfo, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (processGroupIsAlive(processInfo) && Date.now() < deadline) {
    await sleep(100);
  }
  return !processGroupIsAlive(processInfo);
}

async function stopBackend(processInfo) {
  if (!processInfo || processInfo.stopped) {
    return;
  }
  if (processInfo.stopPromise) {
    return processInfo.stopPromise;
  }
  processInfo.stopPromise = (async () => {
    if (!processGroupIsAlive(processInfo)) {
      processInfo.stopped = true;
      return;
    }
    try {
      signalRegressionProcessTree(processInfo, "SIGTERM");
    } catch (error) {
      if (error?.code !== "ESRCH") {
        throw error;
      }
    }
    if (!await waitForProcessGroupExit(processInfo, 8_000)) {
      processInfo.forcedKill = true;
      try {
        signalRegressionProcessTree(processInfo, "SIGKILL");
      } catch (error) {
        if (error?.code !== "ESRCH") {
          throw error;
        }
      }
      await waitForProcessGroupExit(processInfo, 3_000);
    }
    assert(!processGroupIsAlive(processInfo), `${processInfo.name} process group did not terminate`);
    processInfo.stopped = true;
  })();
  return processInfo.stopPromise;
}

async function startBackend(database = upgradeDatabase, purpose = "restore") {
  assert(!signalBeingHandled, "cannot start a backend after interruption");
  assert(database === upgradeDatabase || database === freshDatabase, "backend must use this run's isolated databases");
  const port = await reserveHttpPort();
  assert(!signalBeingHandled, "backend startup interrupted before spawn");
  const name = `a141-migration-${token}-${purpose}-${processes.length + 1}`;
  const logPath = path.join(isolationDir, `${name}.log`);
  const logFile = await open(logPath, "w");
  if (signalBeingHandled) {
    await logFile.close();
    throw new Error("backend startup interrupted before spawn");
  }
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
  child.once("error", (error) => {
    processInfo.spawnError = error;
  });
  try {
    registerRegressionProcessTree(processInfo);
  } finally {
    await logFile.close();
  }
  for (let attempt = 1; attempt <= 240; attempt += 1) {
    assert(!signalBeingHandled, "backend startup interrupted");
    if (processInfo.spawnError) {
      throw processInfo.spawnError;
    }
    if (processInfo.child.exitCode != null) {
      throw new Error(`${name} exited before health check:\n${await tailFile(logPath)}`);
    }
    try {
      const response = await fetch(`${processInfo.baseUrl}/api/system/health`, {
        signal: AbortSignal.timeout(1_000)
      });
      if (response.ok) {
        result.processes.push({ name, port, log: path.relative(rootDir, logPath) });
        return processInfo;
      }
    } catch {
      // Compilation and startup are still in progress.
    }
    await sleep(500);
  }
  throw new Error(`${name} did not become healthy:\n${await tailFile(logPath)}`);
}

async function apiRequest(baseUrl, cookie, pathname, options = {}) {
  const headers = new Headers(options.headers ?? {});
  if (cookie) {
    headers.set("Cookie", cookie);
  }
  const response = await fetch(`${baseUrl}${pathname}`, {
    method: options.method ?? "GET",
    headers,
    body: options.body,
    signal: AbortSignal.timeout(options.timeoutMs ?? 60_000)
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

function clearRedisNamespace() {
  requireClosedOwnedProcesses("clear Redis namespace");
  const keysOutput = execFileSync(
    "docker",
    ["exec", redisContainer, "redis-cli", "--raw", "--scan", "--pattern", `${redisNamespace}:*`],
    { encoding: "utf8" }
  ).trim();
  const keys = keysOutput ? keysOutput.split(/\r?\n/).filter(Boolean) : [];
  for (const key of keys) {
    requireClosedOwnedProcesses("delete Redis key");
    execFileSync("docker", ["exec", redisContainer, "redis-cli", "DEL", key], { encoding: "utf8" });
  }
  return keys.length;
}

function recordCleanupError(action, error) {
  const message = `${action}: ${errorText(error)}`;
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
      log: path.relative(rootDir, processInfo.logPath),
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
    passwordResetRedisPrefix, reason: "owned process closure could not be proven"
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
  if (cleanupPromise) {
    return cleanupPromise;
  }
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
      result.cleanup.redisKeysDeleted = clearRedisNamespace();
      const remaining = clearRedisNamespace();
      assert(remaining === 0, `Redis namespace still has ${remaining} keys`);
    } catch (error) {
      result.cleanup.errors.push(`Redis cleanup: ${errorText(error)}`);
    }
    for (const database of [upgradeDatabase, freshDatabase]) {
      if (!createdDatabases.has(database)) continue;
      try {
        dropDatabase(database);
      } catch (error) {
        result.cleanup.errors.push(`drop database ${database}: ${errorText(error)}`);
      }
    }
    try {
      const residue = sqlJson("postgres", `
        SELECT COALESCE(jsonb_agg(datname ORDER BY datname), '[]'::jsonb)::text
        FROM pg_database
        WHERE datname IN (${sqlLiteral(upgradeDatabase)}, ${sqlLiteral(freshDatabase)})
      `);
      result.cleanup.databases = {
        [upgradeDatabase]: residue.includes(upgradeDatabase),
        [freshDatabase]: residue.includes(freshDatabase),
        residue
      };
      assert(residue.length === 0, `isolated database residue remains: ${JSON.stringify(residue)}`);
    } catch (error) {
      result.cleanup.errors.push(`database residue check: ${errorText(error)}`);
    }
    observeOwnedProcesses();
  })();
  return cleanupPromise;
}

const signalExitCodes = new Map([
  ["SIGHUP", 129],
  ["SIGINT", 130],
  ["SIGTERM", 143]
]);
const signalHandlers = new Map();
function removeLifecycleHandlers() {
  for (const [signal, handler] of signalHandlers) {
    process.removeListener(signal, handler);
  }
  process.removeListener("exit", exitLastResort);
}
for (const [signal, exitCode] of signalExitCodes) {
  const handler = () => {
    if (signalBeingHandled) {
      return;
    }
    signalBeingHandled = signal;
    primaryError ??= new Error(`received ${signal}`);
    process.exitCode = exitCode;
    void cleanup().catch((error) => {
      recordCleanupError("interrupted cleanup", error);
    }).finally(async () => {
      result.ok = false;
      result.error = errorText(primaryError);
      try {
        await persistResult();
      } finally {
        removeLifecycleHandlers();
        process.exitCode = exitCode;
      }
    }).catch((error) => {
      console.error(errorText(error));
      process.exitCode = exitCode;
    });
  };
  signalHandlers.set(signal, handler);
  process.on(signal, handler);
}
process.on("exit", exitLastResort);

try {
  createDatabase(upgradeDatabase);
  result.upgrade.target101.flywayOutputTail = await flywayMigrate(upgradeDatabase, 101);
  const target101History = migrationHistory(upgradeDatabase);
  const target101Versions = target101History.map((row) => row.version);
  assert(target101History.every((row) => row.success === true), "target=101 history contains a failed migration");
  assert(target101Versions.includes("101") && !target101Versions.includes("102"), "target=101 did not stop before V102");
  result.upgrade.target101.historyCount = target101History.length;
  result.upgrade.target101.minVersion = target101Versions[0];
  result.upgrade.target101.maxVersion = target101Versions.at(-1);
  result.upgrade.target101.v102Absent = true;

  createTenant();
  insertLegacyFixtures();
  createHistoricalBackup();
  const beforeSnapshots = {
    public: legacySnapshot("public", fixtures.public, false),
    tenant: legacySnapshot(tenantSchema, fixtures.tenant, false),
    backup: legacySnapshot(backupSchema, fixtures.tenant, false)
  };
  assert(same(beforeSnapshots.tenant, beforeSnapshots.backup), "V101 backup does not exactly match the tenant fixture");
  const compatibilitySql = (statement) => psql(upgradeDatabase, statement);
  const sourceProof = captureLegacyBackupProof({
    sql: compatibilitySql,
    database: upgradeDatabase,
    ownedDatabases: createdDatabases,
    backupIds: [backupId],
    expectedVersion: "101",
    runId: token,
    sourceScript: "scripts/a141-settlement-migration-regression.mjs",
    filePath: backupProofPath
  });
  const compatibilityProofs = [sourceProof];
  result.backupCompatibility = {
    sourceProof: { filePath: path.relative(rootDir, sourceProof.filePath), sha256: sourceProof.sha256 }
  };
  await persistResult();
  result.upgrade.fixtures = {
    schemas: ["public", tenantSchema, backupSchema],
    receiptsPerSchema: 2,
    paymentsPerSchema: 2,
    tenantBackupExactBeforeMigration: true,
    digestsBefore: Object.fromEntries(Object.entries(beforeSnapshots).map(([schema, value]) => [schema, digest(value)]))
  };

  result.upgrade.migration102.flywayOutputTail = await flywayMigrate(upgradeDatabase, 104);
  const migratedHistory = migrationHistory(upgradeDatabase);
  const v102Rows = migratedHistory.filter((row) => row.version === "102");
  const v103Rows = migratedHistory.filter((row) => row.version === "103");
  const v104Rows = migratedHistory.filter((row) => row.version === "104");
  assert(v102Rows.length === 1 && v102Rows[0].success === true, `V102 history mismatch: ${JSON.stringify(v102Rows)}`);
  assert(v103Rows.length === 1 && v103Rows[0].success === true, `V103 history mismatch: ${JSON.stringify(v103Rows)}`);
  assert(v104Rows.length === 1 && v104Rows[0].success === true, `V104 history mismatch: ${JSON.stringify(v104Rows)}`);
  const migratedSnapshots = {
    public: migratedSnapshot("public", fixtures.public),
    tenant: migratedSnapshot(tenantSchema, fixtures.tenant),
    backup: migratedSnapshot(backupSchema, fixtures.tenant)
  };
  assertFormalMigration("public", fixtures.public, beforeSnapshots.public, migratedSnapshots.public.legacy, migratedSnapshots.public.formal);
  assertFormalMigration(tenantSchema, fixtures.tenant, beforeSnapshots.tenant, migratedSnapshots.tenant.legacy, migratedSnapshots.tenant.formal);
  assertFormalMigration(backupSchema, fixtures.tenant, beforeSnapshots.backup, migratedSnapshots.backup.legacy, migratedSnapshots.backup.formal);
  assert(same(migratedSnapshots.tenant, migratedSnapshots.backup), "migrated tenant and backup settlement semantics differ");
  result.upgrade.migration102 = {
    ...result.upgrade.migration102,
    history: v102Rows[0],
    preservedSchemas: ["public", tenantSchema, backupSchema],
    arApTotalsUnchanged: true,
    legacyHeadersPreserved: true,
    allocationHistoryReconstructed: true,
    syntheticFundLines: 0,
    digestsAfter: Object.fromEntries(Object.entries(migratedSnapshots).map(([schema, value]) => [schema, digest(value)]))
  };
  result.upgrade.migration103 = {
    history: v103Rows[0],
    salesReturnTables: Number(psql(upgradeDatabase, `
      SELECT count(*) FROM information_schema.tables
      WHERE table_schema = 'public'
        AND table_name IN ('sales_return', 'sales_return_line', 'sales_return_finance_allocation')
    `)),
    receivableOffsetColumn: Number(psql(upgradeDatabase, `
      SELECT count(*) FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'ar_receivable'
        AND column_name = 'return_offset_amount'
    `))
  };
  assert(result.upgrade.migration103.salesReturnTables === 3, "V103 should expose three sales return tables");
  assert(result.upgrade.migration103.receivableOffsetColumn === 1, "V103 should add ar_receivable.return_offset_amount");
  result.upgrade.migration104 = {
    history: v104Rows[0],
    managedTableCount: Number(psql(upgradeDatabase, "SELECT count(*) FROM public.sys_tenant_managed_table")),
    importBatchTables: Number(psql(upgradeDatabase, `
      SELECT count(*)
      FROM information_schema.tables
      WHERE table_schema IN ('public', ${sqlLiteral(tenantSchema)}, ${sqlLiteral(backupSchema)})
        AND table_name = 'md_import_batch'
    `)),
    managedConstraints: Number(psql(upgradeDatabase, `
      SELECT count(*)
      FROM pg_constraint constraint_row
      JOIN pg_class table_row ON table_row.oid = constraint_row.conrelid
      JOIN pg_namespace schema_row ON schema_row.oid = table_row.relnamespace
      WHERE schema_row.nspname IN ('public', ${sqlLiteral(tenantSchema)})
        AND table_row.relname = 'md_import_batch'
    `)),
    backupConstraints: Number(psql(upgradeDatabase, `
      SELECT count(*)
      FROM pg_constraint constraint_row
      JOIN pg_class table_row ON table_row.oid = constraint_row.conrelid
      JOIN pg_namespace schema_row ON schema_row.oid = table_row.relnamespace
      WHERE schema_row.nspname = ${sqlLiteral(backupSchema)}
        AND table_row.relname = 'md_import_batch'
    `)),
    accountSetForeignKeys: Number(psql(upgradeDatabase, `
      SELECT count(*)
      FROM pg_constraint constraint_row
      JOIN pg_class table_row ON table_row.oid = constraint_row.conrelid
      JOIN pg_namespace schema_row ON schema_row.oid = table_row.relnamespace
      WHERE schema_row.nspname = 'public'
        AND table_row.relname = 'md_import_batch'
        AND constraint_row.contype = 'f'
    `))
  };
  assert(result.upgrade.migration104.managedTableCount === 82, "V104 should expose 82 managed tenant tables");
  assert(result.upgrade.migration104.importBatchTables === 3, "V104 should create the batch table in public, tenant and historical backup schemas");
  assert(result.upgrade.migration104.managedConstraints > 0 && result.upgrade.migration104.backupConstraints === 0, "V104 managed/backup constraint modes differ from contract");
  assert(result.upgrade.migration104.accountSetForeignKeys === 0, "V104 must not add an account-set FK exemption");

  result.upgrade.latest.flywayOutputTail = await flywayMigrate(upgradeDatabase);
  const latestHistory = migrationHistory(upgradeDatabase);
  const latestMigrations = assertPublishedMigrationHistory(latestHistory, "A141 upgrade history");
  const currentHeadRows = latestHistory.filter((row) => row.version === migrationHead.version);
  const latestNumbering = numberingLatestMetrics(upgradeDatabase);
  assert(currentHeadRows.length === 1 && currentHeadRows[0].success === true && currentHeadRows[0].script === migrationHead.script, `repository current head mismatch: ${JSON.stringify({ expected: migrationHead, actual: currentHeadRows })}`);
  assert(latestHistory.at(-1)?.version === migrationHead.version, `repository latest must be V${migrationHead.version}: ${JSON.stringify(latestHistory.at(-1))}`);
  assert(
    Number(latestNumbering.publicChecks) === latestTopology.checkConstraints
      && Number(latestNumbering.tenantChecks) === latestTopology.checkConstraints
      && Number(latestNumbering.versionCopies) === 3
      && Number(latestNumbering.legacyRows) === 0,
    `Current-head managed topology / V105 numbering shape mismatch: ${JSON.stringify(latestNumbering)}`
  );
  assert(same(migratedSnapshots, {
    public: migratedSnapshot("public", fixtures.public),
    tenant: migratedSnapshot(tenantSchema, fixtures.tenant),
    backup: migratedSnapshot(backupSchema, fixtures.tenant)
  }), "V105 must not change V102-V104 settlement semantics");
  result.upgrade.latest = {
    ...result.upgrade.latest,
    history: currentHeadRows[0],
    currentMigrationHead: migrationHead,
    migrations: latestMigrations,
    numbering: latestNumbering
  };

  const repeatFlywayOutput = await flywayMigrate(upgradeDatabase);
  const repeatFlywayHistory = migrationHistory(upgradeDatabase);
  const repeatFlywaySnapshots = {
    public: migratedSnapshot("public", fixtures.public),
    tenant: migratedSnapshot(tenantSchema, fixtures.tenant),
    backup: migratedSnapshot(backupSchema, fixtures.tenant)
  };
  const repeatNumbering = numberingLatestMetrics(upgradeDatabase);
  assert(same(repeatFlywayHistory, latestHistory), "repeat Flyway migrate changed migration history");
  assert(same(repeatFlywaySnapshots, migratedSnapshots), "repeat Flyway migrate changed migrated settlement semantics");
  assert(same(repeatNumbering, latestNumbering), "repeat Flyway migrate changed repository-latest numbering topology");
  result.upgrade.repeatFlyway = {
    flywayOutputTail: repeatFlywayOutput,
    historyCountBefore: latestHistory.length,
    historyCountAfter: repeatFlywayHistory.length,
    historyDigestBefore: digest(latestHistory),
    historyDigestAfter: digest(repeatFlywayHistory),
    settlementDigestsBefore: Object.fromEntries(
      Object.entries(migratedSnapshots).map(([schema, value]) => [schema, digest(value)])
    ),
    settlementDigestsAfter: Object.fromEntries(
      Object.entries(repeatFlywaySnapshots).map(([schema, value]) => [schema, digest(value)])
    ),
    numbering: repeatNumbering,
    historyUnchanged: true,
    settlementSemanticsUnchanged: true
  };

  const tenantBeforeSync = migratedSnapshot(tenantSchema, fixtures.tenant);
  const syncCounts = [
    Number(psql(upgradeDatabase, `SELECT public.jdy_sync_tenant_schema(${sqlLiteral(tenantSchema)}, FALSE)`)),
    Number(psql(upgradeDatabase, `SELECT public.jdy_sync_tenant_schema(${sqlLiteral(tenantSchema)}, FALSE)`))
  ];
  const tenantAfterSync = migratedSnapshot(tenantSchema, fixtures.tenant);
  assert(same(syncCounts, Array(2).fill(latestTopology.managedTables)), `repeat tenant sync counts should match the frozen latest catalog, got ${JSON.stringify(syncCounts)}`);
  assert(same(tenantBeforeSync, tenantAfterSync), "repeat tenant sync changed migrated settlement data");
  result.upgrade.repeatTenantSync = {
    managedCounts: syncCounts,
    beforeDigest: digest(tenantBeforeSync),
    afterDigest: digest(tenantAfterSync),
    idempotent: true
  };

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
  assert(compatibilityReceipt.ok === true && compatibilityReceipt.changed === true,
    "proven historical backup must receive its first material-return compatibility repair");
  assert(compatibilityReceipt.manifestSha256 === compatibilityManifest.sha256,
    "compatibility receipt must bind the explicitly authorized manifest");
  const compatibilityRepeat = applyLegacyBackupCompatibility({ ...compatibilityOptions, receipt: compatibilityReceipt });
  assert(compatibilityRepeat.ok === true && compatibilityRepeat.changed === false,
    "repeating the recorded historical backup repair must be unchanged");
  assert(compatibilityRepeat.manifestSha256 === compatibilityReceipt.manifestSha256
    && same(compatibilityRepeat.after, compatibilityReceipt.after),
    "repeat compatibility must preserve the exact recorded post-repair state");
  result.backupCompatibility = {
    ...result.backupCompatibility,
    manifestSha256: compatibilityManifest.sha256,
    receipt: {
      ok: compatibilityReceipt.ok, changed: compatibilityReceipt.changed,
      before: compatibilityReceipt.before.map(({ backupId, schemaDigest }) => ({ backupId, schemaDigest })),
      after: compatibilityReceipt.after.map(({ backupId, schemaDigest }) => ({ backupId, schemaDigest })),
      receiptPath: path.relative(rootDir, compatibilityReceipt.receiptPath)
    },
    repeatUnchanged: true
  };
  await persistResult();

  psql(upgradeDatabase, `
    INSERT INTO ${quoteIdentifier(backupSchema)}.md_import_batch (
      id, account_set_id, account_set_code, created_by, created_by_username,
      import_type, template_version, original_file_name, file_sha256, file_size_bytes,
      status, total_rows, valid_rows, error_rows, committed_rows, rows_payload,
      created_at, expires_at, updated_at, version
    )
    SELECT ${sqlLiteral(restoredImportBatchId)}::uuid,
           ${sqlLiteral(tenantId)}::uuid,
           ${sqlLiteral(tenantCode)},
           id,
           username,
           'customer',
           1,
           'a141-restore.xlsx',
           repeat('a', 64),
           128,
           'VALIDATED',
           1,
           1,
           0,
           0,
           '[{"rowNo":3,"payload":{"code":"A141-C001"},"errors":[]}]'::jsonb,
           now(),
           now() + interval '30 minutes',
           now(),
           0
    FROM public.sys_user
    WHERE username = 'admin'
  `);

  psql(upgradeDatabase, `
    BEGIN;
    DELETE FROM ${quoteIdentifier(tenantSchema)}.ar_receipt
    WHERE id IN (${fixtures.tenant.receiptIds.map((id) => `${sqlLiteral(id)}::uuid`).join(", ")});
    DELETE FROM ${quoteIdentifier(tenantSchema)}.ap_payment
    WHERE id IN (${fixtures.tenant.paymentIds.map((id) => `${sqlLiteral(id)}::uuid`).join(", ")});
    UPDATE ${quoteIdentifier(tenantSchema)}.ar_receivable
    SET received_amount = 0, status = 'OPEN'
    WHERE id = ${sqlLiteral(fixtures.tenant.receivableId)}::uuid;
    UPDATE ${quoteIdentifier(tenantSchema)}.ap_payable
    SET paid_amount = 0, status = 'OPEN'
    WHERE id = ${sqlLiteral(fixtures.tenant.payableId)}::uuid;
    COMMIT;
  `);
  const mutatedCounts = sqlJson(upgradeDatabase, `
    SELECT jsonb_build_object(
      'receipts', (SELECT count(*) FROM ${quoteIdentifier(tenantSchema)}.ar_receipt WHERE id IN (${fixtures.tenant.receiptIds.map((id) => `${sqlLiteral(id)}::uuid`).join(", ")})),
      'payments', (SELECT count(*) FROM ${quoteIdentifier(tenantSchema)}.ap_payment WHERE id IN (${fixtures.tenant.paymentIds.map((id) => `${sqlLiteral(id)}::uuid`).join(", ")})),
      'received', (SELECT received_amount::text FROM ${quoteIdentifier(tenantSchema)}.ar_receivable WHERE id = ${sqlLiteral(fixtures.tenant.receivableId)}::uuid),
      'paid', (SELECT paid_amount::text FROM ${quoteIdentifier(tenantSchema)}.ap_payable WHERE id = ${sqlLiteral(fixtures.tenant.payableId)}::uuid)
    )::text
  `);
  assert(Number(mutatedCounts.receipts) === 0 && Number(mutatedCounts.payments) === 0, "restore precondition mutation did not remove settlement headers");
  assert(mutatedCounts.received === "0.00" && mutatedCounts.paid === "0.00", "restore precondition mutation did not change AR/AP totals");

  const backend = await startBackend();
  let cookie = null;
  try {
    cookie = await loginApi(backend.baseUrl, "admin", "admin123", tenantCode);
    const session = await apiRequest(backend.baseUrl, cookie, "/api/system/session");
    assert(session.status === 200 && session.data?.tenant?.code === tenantCode, `isolated tenant session failed: ${session.text}`);
    const restore = await apiRequest(
      backend.baseUrl,
      cookie,
      `/api/system/account-sets/current/backups/${encodeURIComponent(backupName)}/restore`,
      { method: "POST", timeoutMs: 120_000 }
    );
    assert(restore.status === 200 && restore.data?.ok === true, `real restore API failed ${restore.status}: ${restore.text}`);
    const restored = migratedSnapshot(tenantSchema, fixtures.tenant);
    assert(same(restored, migratedSnapshots.backup), "real restore API did not restore migrated backup settlement semantics");
    const restoreMetadata = sqlJson(upgradeDatabase, `
      SELECT jsonb_build_object(
        'restoredAtSet', restored_at IS NOT NULL,
        'restoredBySet', restored_by IS NOT NULL,
        'backupSchema', backup_schema_name,
        'backupName', backup_name
      )::text
      FROM public.sys_account_set_backup
      WHERE id = ${sqlLiteral(backupId)}::uuid
    `);
    assert(restoreMetadata.restoredAtSet === true && restoreMetadata.restoredBySet === true, "restore metadata was not updated");
    const restoredImportBatch = sqlJson(upgradeDatabase, `
      SELECT jsonb_build_object(
        'status', status,
        'payload', rows_payload,
        'payloadCleared', payload_cleared_at IS NOT NULL,
        'version', version
      )::text
      FROM ${quoteIdentifier(tenantSchema)}.md_import_batch
      WHERE id = ${sqlLiteral(restoredImportBatchId)}::uuid
    `);
    assert(
      restoredImportBatch.status === "EXPIRED"
        && same(restoredImportBatch.payload, [])
        && restoredImportBatch.payloadCleared === true
        && Number(restoredImportBatch.version) === 1,
      `restore must expire and clear unsubmitted import batches: ${JSON.stringify(restoredImportBatch)}`
    );
    result.upgrade.restoreApi = {
      status: restore.status,
      backupName,
      backupSchema,
      mutationBeforeRestore: mutatedCounts,
      restoredDigest: digest(restored),
      backupDigest: digest(migratedSnapshots.backup),
      exactSemanticRestore: true,
      importBatch: restoredImportBatch,
      metadata: restoreMetadata
    };
  } finally {
    if (cookie) {
      const logout = await apiRequest(backend.baseUrl, cookie, "/api/system/logout", { method: "POST", timeoutMs: 10_000 }).catch(() => null);
      result.upgrade.restoreApi.logoutStatus = logout?.status ?? null;
    }
    await stopBackend(backend);
  }

  createDatabase(freshDatabase);
  result.fresh.flywayOutputTail = await flywayMigrate(freshDatabase);
  const freshHistory = migrationHistory(freshDatabase);
  const sourceFiles = migrationHead.sourceScripts;
  const historyScripts = freshHistory.map((row) => row.script);
  assertPublishedMigrationHistory(freshHistory, "A141 fresh history");
  const freshCurrentHeadRows = freshHistory.filter((row) => row.version === migrationHead.version);
  assert(freshHistory.every((row) => row.success === true), "fresh history contains a failed migration");
  assert(same(historyScripts, sourceFiles), "fresh Flyway history does not exactly match the versioned migration source set");
  assert(freshCurrentHeadRows.length === 1 && freshCurrentHeadRows[0].success === true && freshCurrentHeadRows[0].script === migrationHead.script, `fresh current head mismatch: ${JSON.stringify({ expected: migrationHead, actual: freshCurrentHeadRows })}`);
  const freshMetrics = sqlJson(freshDatabase, `
    SELECT jsonb_build_object(
      'managedTables', (SELECT count(*) FROM public.sys_tenant_managed_table),
      'formalTables', (
        SELECT count(*) FROM information_schema.tables
        WHERE table_schema = 'public'
          AND table_name IN ('ar_receipt_fund_line', 'ar_receipt_allocation', 'ap_payment_fund_line', 'ap_payment_allocation')
      ),
      'salesReturnTables', (
        SELECT count(*) FROM information_schema.tables
        WHERE table_schema = 'public'
          AND table_name IN ('sales_return', 'sales_return_line', 'sales_return_finance_allocation')
      ),
      'importBatchTables', (
        SELECT count(*) FROM information_schema.tables
        WHERE table_schema = 'public'
          AND table_name = 'md_import_batch'
      ),
      'receivableOffsetColumns', (
        SELECT count(*) FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'ar_receivable'
          AND column_name = 'return_offset_amount'
      ),
      'legacyReceipts', (SELECT count(*) FROM public.ar_receipt WHERE legacy_imported),
      'legacyPayments', (SELECT count(*) FROM public.ap_payment WHERE legacy_imported),
      'nonPublicRegisteredTenants', (
        SELECT count(*) FROM public.sys_account_set
        WHERE nullif(btrim(schema_name), '') IS NOT NULL AND lower(btrim(schema_name)) <> 'public'
      ),
      'managedChecks', (
        SELECT count(*) FROM pg_constraint constraint_row
        JOIN pg_class table_row ON table_row.oid=constraint_row.conrelid
        JOIN pg_namespace schema_row ON schema_row.oid=table_row.relnamespace
        JOIN public.sys_tenant_managed_table managed ON managed.table_name=table_row.relname
        WHERE schema_row.nspname='public' AND constraint_row.contype='c'
      ),
      'numberingVersionType', (
        SELECT data_type FROM information_schema.columns
        WHERE table_schema='public' AND table_name='document_number_sequence' AND column_name='version'
      )
    )::text
  `);
  assert(freshHistory.at(-1)?.version === migrationHead.version, `fresh migration max version should be V${migrationHead.version}: ${JSON.stringify(freshHistory.at(-1))}`);
  assert(Number(freshMetrics.managedTables) === latestTopology.managedTables, `fresh managed table count should match the frozen latest catalog: ${JSON.stringify(freshMetrics)}`);
  assert(Number(freshMetrics.formalTables) === 4, `fresh formal settlement table count should be four: ${JSON.stringify(freshMetrics)}`);
  assert(Number(freshMetrics.salesReturnTables) === 3, `fresh sales return table count should be three: ${JSON.stringify(freshMetrics)}`);
  assert(Number(freshMetrics.importBatchTables) === 1, `fresh import batch table count should be one: ${JSON.stringify(freshMetrics)}`);
  assert(Number(freshMetrics.receivableOffsetColumns) === 1, `fresh AR return offset column count should be one: ${JSON.stringify(freshMetrics)}`);
  assert(Number(freshMetrics.legacyReceipts) === 0 && Number(freshMetrics.legacyPayments) === 0, `fresh database unexpectedly contains legacy settlements: ${JSON.stringify(freshMetrics)}`);
  assert(Number(freshMetrics.nonPublicRegisteredTenants) === 0, `fresh database unexpectedly registered tenant schemas: ${JSON.stringify(freshMetrics)}`);
  assert(Number(freshMetrics.managedChecks) === latestTopology.checkConstraints && freshMetrics.numberingVersionType === "bigint", `fresh current-head topology/numbering metrics mismatch: ${JSON.stringify(freshMetrics)}`);
  result.fresh = {
    ...result.fresh,
    historyCount: freshHistory.length,
    sourceMigrationCount: sourceFiles.length,
    currentMigrationHead: migrationHead,
    minVersion: freshHistory[0]?.version,
    maxVersion: freshHistory.at(-1)?.version,
    exactSourceHistory: true,
    metrics: freshMetrics
  };
} catch (error) {
  primaryError = error;
} finally {
  try {
    await cleanup();
  } catch (error) {
    recordCleanupError("final cleanup", error);
  } finally {
    result.ok = primaryError == null && result.cleanup.errors.length === 0;
    if (primaryError) {
      result.error = errorText(primaryError);
    } else if (result.cleanup.errors.length > 0) {
      result.error = result.cleanup.errors.join("; ");
    }
    try {
      await persistResult();
    } finally {
      removeLifecycleHandlers();
    }
  }
}

if (primaryError) {
  throw primaryError;
}
if (result.cleanup.errors.length > 0) {
  throw new Error(result.cleanup.errors.join("; "));
}

console.log(JSON.stringify({
  ok: result.ok,
  result: path.relative(rootDir, runResultPath),
  upgrade: {
    target: result.upgrade.target101.maxVersion,
    migrated: result.upgrade.migration102.history?.version,
    latest: result.upgrade.latest.history?.version,
    tenantSync: result.upgrade.repeatTenantSync.managedCounts,
    restoreStatus: result.upgrade.restoreApi.status
  },
  fresh: {
    historyCount: result.fresh.historyCount,
    maxVersion: result.fresh.maxVersion
  },
  cleanup: result.cleanup
}, null, 2));
