import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { assertPublishedMigrationHistory, currentMigrationHead } from "./helpers/current-migration-head.mjs";
import { captureLegacyBackupProof, inspectLegacyBackups, prepareLegacyBackupAllowlist, applyLegacyBackupCompatibility } from "./helpers/legacy-backup-material-return-compatibility.mjs";
export async function runPreparedA141(owner) {
const publicError = error => typeof error?.code === "string" && /^[A-Z][A-Z0-9_]{2,80}$/.test(error.code) ? error.code : "A141_RECEIVING_ASSERTION_OR_IO_FAILED";
const assert = (condition, message) => { if (!condition) throw Object.assign(new Error(message),{code:"A141_PREPARED_ASSERTION_FAILED"}); };
owner.active();
const rootDir = owner.sourceRoot;
const isolationDir = owner.evidenceRoot;
await mkdir(isolationDir, {recursive:true});
const token = owner.runId;
assert(/^[a-f0-9]{12}$/.test(token), "A141_PINNED_RUN_ID_REQUIRED");
const regressionTarget = () => ({runId:token});
const databasePassword = null;
const upperToken = token.toUpperCase();
const migrationDir = path.join(rootDir,"backend/src/main/resources/db/migration");
const migrationHead = await currentMigrationHead(migrationDir);
const upgradeDatabase = `jdy_a141_mig_${token}`, freshDatabase = `jdy_a141_fresh_${token}`;
const tenantSchema = `tenant_a141_mig_${token}`, backupSchema = `bk_a141_mig_${token}`;
const tenantCode = `A141-MIG-${upperToken}`;
let sequence=0;
const randomUUID = () => { const h=createHash("sha256").update(`${token}:${++sequence}`).digest("hex"); return `${h.slice(0,8)}-${h.slice(8,12)}-4${h.slice(13,16)}-a${h.slice(17,20)}-${h.slice(20,32)}`; };
const tenantId=randomUUID(), backupId=randomUUID(), restoredImportBatchId=randomUUID();
const backupName=`BK-${tenantCode}-${upperToken}`;
const runResultPath=path.join(isolationDir,`a141-migration-${token}-result.json`);
const backupProofPath=path.join(isolationDir,`a141-migration-${token}-legacy-backup-proof.json`);
const backupCompatibilityPendingPath=path.join(isolationDir,`a141-migration-${token}-material-return-pending.json`);
const backupCompatibilityReceiptPath=path.join(isolationDir,`a141-migration-${token}-material-return-receipt.json`);
const latestTopology=Object.freeze({managedTables:92,checkConstraints:130});
const createdDatabases=new Set();
const result={sourceAssertionMap:originalAssertionMap.map(row=>({...row,status:row.classification==="AUTH_RESTORE"?"PENDING_AUTH_RESTORE":row.classification==="OWNER_INFRASTRUCTURE"?"REPLACED_BY_NATIVE_OWNER_ASSERTIONS":"NOT_EXECUTED",selectorChanges:row.classification==="OWNER_INFRASTRUCTURE"?"Native owner verifies isolated resource identity, process closure, fixed phase and private historical migration specification":([234,235].includes(row.originalLine)?"history is the same current database migrationHistory result; owner backend replaces original Maven process":"unchanged")})),ok:false,wholeA141Accepted:false,dataPassed:false,token,auth:{classification:"MANUAL_LOGIN_REQUIRED",status:"PENDING_AUTH_RESTORE"},upgrade:{target101:{},fixtures:{},migration102:{},migration103:{},migration104:{},latest:{},repeatFlyway:{},repeatTenantSync:{},restoreApi:{}},fresh:{},migrationExecutions:[],assertions:[],cleanup:{errors:[]}};
const originalAssert=(line,condition,message)=>{result.assertions.push({originalLine:line,message,passed:!!condition});const mapped=result.sourceAssertionMap.find(row=>row.originalLine===line);if(mapped)mapped.status=condition?"EXECUTED_PASS":"EXECUTED_FAIL";assert(condition,message);};
const persistResult=()=>writeFile(runResultPath,JSON.stringify(result,null,2)+"\n");
const fixtures={public:makeFixture("PUBLIC"),tenant:makeFixture("TENANT")};
const psql=(database,statement)=>{owner.active();assert(database===upgradeDatabase||database===freshDatabase,"A141_DATABASE_SCOPE");owner.registerFrozenStatement({owner:"A141",privateOwnerCapability:owner.plan.privateOwnerCapability,statement,sha256:createHash("sha256").update(statement).digest("hex")});return owner.sqlSync(database,statement).trim();};
const createDatabase=async database=>{owner.active();await owner.createDatabase(database);createdDatabases.add(database);};
const startBackend=(database=upgradeDatabase,purpose="restore")=>owner.startBackend(database,purpose);
const stopBackend=handle=>owner.stopBackend(handle);
const requireClosedOwnedProcesses=action=>assert(owner.processesClosed(),`owned processes must be closed before ${action}`);
async function flywayMigrate(database,target=null){
 owner.active();
 if(target!==null){assert(target===101||target===104,"historical Flyway target must be V101 or V104");const output=await owner.historicalMigrate(database,target);result.migrationExecutions.push({database,target:String(target),driver:"flyway-maven-plugin / filesystem SQL"});return String(output).trim().split(/\r?\n/).slice(-18);}
 const backend=await startBackend(database,database===freshDatabase?"fresh":result.upgrade.latest.history?"repeat":"current");
 try { const output=await owner.readBackendLog(backend); const history=migrationHistory(database);assertPublishedMigrationHistory(history,"A141 current migration history");originalAssert(234,history.every(row=>row.success===true),"current migration history contains a failed migration");originalAssert(235,same(history.map(row=>row.script),migrationHead.sourceScripts),"current migration history must equal the complete SQL and Java source set");result.migrationExecutions.push({database,target:migrationHead.version,driver:"pinned backend / classpath:db/migration"});return String(output).split(/\r?\n/).filter(line=>/flyway|migrat/i.test(line)).slice(-20); }
 finally { await stopBackend(backend); }
}
let manualSession=null;
const apiRequest=async(baseUrl,handle,pathname,options={})=>owner.manualProvider.request(handle,pathname,options);
function sqlLiteral(value) {
  return `'${String(value).replaceAll("'", "''")}'`;
}

function quoteIdentifier(value) {
  const normalized = String(value);
  originalAssert(139, /^[a-z][a-z0-9_]{0,62}$/.test(normalized), `unsafe SQL identifier: ${normalized}`);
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

function sqlJson(database, statement) {
  const raw = psql(database, statement);
  return raw ? JSON.parse(raw) : null;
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
  originalAssert(625, same(before, legacy), `${schema} legacy settlement/source fields changed during V102`);
  originalAssert(626, formal.sources.receivableCurrency === "CNY" && formal.sources.payableCurrency === "CNY", `${schema} legacy sources must default to CNY`);
  originalAssert(627, formal.receipts.length === 2, `${schema} should preserve two legacy receipts`);
  originalAssert(628, formal.payments.length === 2, `${schema} should preserve two legacy payments`);
  for (const row of formal.receipts) {
    originalAssert(630, row.partyId === fixture.customerId, `${schema} receipt party mismatch`);
    originalAssert(631, row.currency === "CNY" && row.status === "AUDITED", `${schema} receipt formal status/currency mismatch`);
    originalAssert(632, row.version === "0" && row.legacyImported === true, `${schema} receipt legacy/version mismatch`);
    originalAssert(633, row.remark == null && row.auditedBy == null, `${schema} receipt unexpected mutable metadata`);
    originalAssert(634, row.createdAt === row.updatedAt && row.createdAt === row.auditedAt, `${schema} receipt timestamps were not preserved`);
  }
  for (const row of formal.payments) {
    originalAssert(637, row.partyId === fixture.supplierId, `${schema} payment party mismatch`);
    originalAssert(638, row.currency === "CNY" && row.status === "AUDITED", `${schema} payment formal status/currency mismatch`);
    originalAssert(639, row.version === "0" && row.legacyImported === true, `${schema} payment legacy/version mismatch`);
    originalAssert(640, row.remark == null && row.auditedBy == null, `${schema} payment unexpected mutable metadata`);
    originalAssert(641, row.createdAt === row.updatedAt && row.createdAt === row.auditedAt, `${schema} payment timestamps were not preserved`);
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
  originalAssert(667, same(formal.receiptAllocations, expectedReceiptAllocations), `${schema} receipt allocation history mismatch: ${JSON.stringify(formal.receiptAllocations)}`);
  originalAssert(668, same(formal.paymentAllocations, expectedPaymentAllocations), `${schema} payment allocation history mismatch: ${JSON.stringify(formal.paymentAllocations)}`);
  originalAssert(669, Number(formal.receiptFundLineCount) === 0 && Number(formal.paymentFundLineCount) === 0, `${schema} legacy rows must not synthesize fund lines`);
}

function migratedSnapshot(schema, fixture) {
  return {
    legacy: legacySnapshot(schema, fixture, true),
    formal: formalSnapshot(schema, fixture)
  };
}

try {
  await createDatabase(upgradeDatabase);
  result.upgrade.target101.flywayOutputTail = await flywayMigrate(upgradeDatabase, 101);
  const target101History = migrationHistory(upgradeDatabase);
  const target101Versions = target101History.map((row) => row.version);
  originalAssert(1037, target101History.every((row) => row.success === true), "target=101 history contains a failed migration");
  originalAssert(1038, target101Versions.includes("101") && !target101Versions.includes("102"), "target=101 did not stop before V102");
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
  originalAssert(1052, same(beforeSnapshots.tenant, beforeSnapshots.backup), "V101 backup does not exactly match the tenant fixture");
  const compatibilitySql = (statement) => psql(upgradeDatabase, statement);
  const sourceProof = captureLegacyBackupProof({
    sql: compatibilitySql,
    database: upgradeDatabase,
    ownedDatabases: createdDatabases,
    backupIds: [backupId],
    expectedVersion: "101",
    runId: regressionTarget().runId.slice(0,12),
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
  originalAssert(1082, v102Rows.length === 1 && v102Rows[0].success === true, `V102 history mismatch: ${JSON.stringify(v102Rows)}`);
  originalAssert(1083, v103Rows.length === 1 && v103Rows[0].success === true, `V103 history mismatch: ${JSON.stringify(v103Rows)}`);
  originalAssert(1084, v104Rows.length === 1 && v104Rows[0].success === true, `V104 history mismatch: ${JSON.stringify(v104Rows)}`);
  const migratedSnapshots = {
    public: migratedSnapshot("public", fixtures.public),
    tenant: migratedSnapshot(tenantSchema, fixtures.tenant),
    backup: migratedSnapshot(backupSchema, fixtures.tenant)
  };
  assertFormalMigration("public", fixtures.public, beforeSnapshots.public, migratedSnapshots.public.legacy, migratedSnapshots.public.formal);
  assertFormalMigration(tenantSchema, fixtures.tenant, beforeSnapshots.tenant, migratedSnapshots.tenant.legacy, migratedSnapshots.tenant.formal);
  assertFormalMigration(backupSchema, fixtures.tenant, beforeSnapshots.backup, migratedSnapshots.backup.legacy, migratedSnapshots.backup.formal);
  originalAssert(1093, same(migratedSnapshots.tenant, migratedSnapshots.backup), "migrated tenant and backup settlement semantics differ");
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
  originalAssert(1118, result.upgrade.migration103.salesReturnTables === 3, "V103 should expose three sales return tables");
  originalAssert(1119, result.upgrade.migration103.receivableOffsetColumn === 1, "V103 should add ar_receivable.return_offset_amount");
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
  originalAssert(1155, result.upgrade.migration104.managedTableCount === 82, "V104 should expose 82 managed tenant tables");
  originalAssert(1156, result.upgrade.migration104.importBatchTables === 3, "V104 should create the batch table in public, tenant and historical backup schemas");
  originalAssert(1157, result.upgrade.migration104.managedConstraints > 0 && result.upgrade.migration104.backupConstraints === 0, "V104 managed/backup constraint modes differ from contract");
  originalAssert(1158, result.upgrade.migration104.accountSetForeignKeys === 0, "V104 must not add an account-set FK exemption");

  result.upgrade.latest.flywayOutputTail = await flywayMigrate(upgradeDatabase);
  const latestHistory = migrationHistory(upgradeDatabase);
  const latestMigrations = assertPublishedMigrationHistory(latestHistory, "A141 upgrade history");
  const currentHeadRows = latestHistory.filter((row) => row.version === migrationHead.version);
  const latestNumbering = numberingLatestMetrics(upgradeDatabase);
  originalAssert(1165, currentHeadRows.length === 1 && currentHeadRows[0].success === true && currentHeadRows[0].script === migrationHead.script, `repository current head mismatch: ${JSON.stringify({ expected: migrationHead, actual: currentHeadRows })}`);
  originalAssert(1166, latestHistory.at(-1)?.version === migrationHead.version, `repository latest must be V${migrationHead.version}: ${JSON.stringify(latestHistory.at(-1))}`);
  originalAssert(1167, 
    Number(latestNumbering.publicChecks) === latestTopology.checkConstraints
      && Number(latestNumbering.tenantChecks) === latestTopology.checkConstraints
      && Number(latestNumbering.versionCopies) === 3
      && Number(latestNumbering.legacyRows) === 0,
    `Current-head managed topology / V105 numbering shape mismatch: ${JSON.stringify(latestNumbering)}`
  );
  originalAssert(1174, same(migratedSnapshots, {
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
  originalAssert(1195, same(repeatFlywayHistory, latestHistory), "repeat Flyway migrate changed migration history");
  originalAssert(1196, same(repeatFlywaySnapshots, migratedSnapshots), "repeat Flyway migrate changed migrated settlement semantics");
  originalAssert(1197, same(repeatNumbering, latestNumbering), "repeat Flyway migrate changed repository-latest numbering topology");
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
  originalAssert(1221, same(syncCounts, Array(2).fill(latestTopology.managedTables)), `repeat tenant sync counts should match the frozen latest catalog, got ${JSON.stringify(syncCounts)}`);
  originalAssert(1222, same(tenantBeforeSync, tenantAfterSync), "repeat tenant sync changed migrated settlement data");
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
    authorization: { kind: "run-owned-fixture", runId: regressionTarget().runId.slice(0,12), backupIds: [backupId] }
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
  originalAssert(1248, compatibilityReceipt.ok === true && compatibilityReceipt.changed === true,
    "proven historical backup must receive its first material-return compatibility repair");
  originalAssert(1250, compatibilityReceipt.manifestSha256 === compatibilityManifest.sha256,
    "compatibility receipt must bind the explicitly authorized manifest");
  const compatibilityRepeat = applyLegacyBackupCompatibility({ ...compatibilityOptions, receipt: compatibilityReceipt });
  originalAssert(1253, compatibilityRepeat.ok === true && compatibilityRepeat.changed === false,
    "repeating the recorded historical backup repair must be unchanged");
  originalAssert(1255, compatibilityRepeat.manifestSha256 === compatibilityReceipt.manifestSha256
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

  await createDatabase(freshDatabase);
  result.fresh.flywayOutputTail = await flywayMigrate(freshDatabase);
  const freshHistory = migrationHistory(freshDatabase);
  const sourceFiles = migrationHead.sourceScripts;
  const historyScripts = freshHistory.map((row) => row.script);
  assertPublishedMigrationHistory(freshHistory, "A141 fresh history");
  const freshCurrentHeadRows = freshHistory.filter((row) => row.version === migrationHead.version);
  originalAssert(1396, freshHistory.every((row) => row.success === true), "fresh history contains a failed migration");
  originalAssert(1397, same(historyScripts, sourceFiles), "fresh Flyway history does not exactly match the versioned migration source set");
  originalAssert(1398, freshCurrentHeadRows.length === 1 && freshCurrentHeadRows[0].success === true && freshCurrentHeadRows[0].script === migrationHead.script, `fresh current head mismatch: ${JSON.stringify({ expected: migrationHead, actual: freshCurrentHeadRows })}`);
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
  originalAssert(1442, freshHistory.at(-1)?.version === migrationHead.version, `fresh migration max version should be V${migrationHead.version}: ${JSON.stringify(freshHistory.at(-1))}`);
  originalAssert(1443, Number(freshMetrics.managedTables) === latestTopology.managedTables, `fresh managed table count should match the frozen latest catalog: ${JSON.stringify(freshMetrics)}`);
  originalAssert(1444, Number(freshMetrics.formalTables) === 4, `fresh formal settlement table count should be four: ${JSON.stringify(freshMetrics)}`);
  originalAssert(1445, Number(freshMetrics.salesReturnTables) === 3, `fresh sales return table count should be three: ${JSON.stringify(freshMetrics)}`);
  originalAssert(1446, Number(freshMetrics.importBatchTables) === 1, `fresh import batch table count should be one: ${JSON.stringify(freshMetrics)}`);
  originalAssert(1447, Number(freshMetrics.receivableOffsetColumns) === 1, `fresh AR return offset column count should be one: ${JSON.stringify(freshMetrics)}`);
  originalAssert(1448, Number(freshMetrics.legacyReceipts) === 0 && Number(freshMetrics.legacyPayments) === 0, `fresh database unexpectedly contains legacy settlements: ${JSON.stringify(freshMetrics)}`);
  originalAssert(1449, Number(freshMetrics.nonPublicRegisteredTenants) === 0, `fresh database unexpectedly registered tenant schemas: ${JSON.stringify(freshMetrics)}`);
  originalAssert(1450, Number(freshMetrics.managedChecks) === latestTopology.checkConstraints && freshMetrics.numberingVersionType === "bigint", `fresh current-head topology/numbering metrics mismatch: ${JSON.stringify(freshMetrics)}`);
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
  result.dataPassed=true;
  await persistResult();
  if(owner.plan.mode!=="full_manual") { result.auth.status="PENDING_AUTH_RESTORE"; }
  else {
    assert(owner.manualProvider,"A141_MANUAL_PROVIDER_REQUIRED");
    const backend=await startBackend(upgradeDatabase,"restore");
    try { manualSession=await owner.manualProvider.acquire({backend,tenantCode,tenantId,backupName});result.auth.status="VERIFIED_MANUAL_SESSION";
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
  originalAssert(1324, Number(mutatedCounts.receipts) === 0 && Number(mutatedCounts.payments) === 0, "restore precondition mutation did not remove settlement headers");
  originalAssert(1325, mutatedCounts.received === "0.00" && mutatedCounts.paid === "0.00", "restore precondition mutation did not change AR/AP totals");

  let cookie = null;
  try {
    cookie = manualSession;
    const session = await apiRequest(backend.baseUrl, cookie, "/api/system/session");
    originalAssert(1332, session.status === 200 && session.data?.tenant?.code === tenantCode, `isolated tenant session failed: ${session.text}`);
    const restore = await apiRequest(
      backend.baseUrl,
      cookie,
      `/api/system/account-sets/current/backups/${encodeURIComponent(backupName)}/restore`,
      { method: "POST", timeoutMs: 120_000 }
    );
    originalAssert(1339, restore.status === 200 && restore.data?.ok === true, `real restore API failed ${restore.status}: ${restore.text}`);
    const restored = migratedSnapshot(tenantSchema, fixtures.tenant);
    originalAssert(1341, same(restored, migratedSnapshots.backup), "real restore API did not restore migrated backup settlement semantics");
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
    originalAssert(1352, restoreMetadata.restoredAtSet === true && restoreMetadata.restoredBySet === true, "restore metadata was not updated");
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
    originalAssert(1363, 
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
      assert(logout?.status === 200, "manual logout must return 200");
    }
  }

    } finally { try { await owner.manualProvider.close(); } finally { await stopBackend(backend); } }
    result.wholeA141Accepted=true;
  }
} catch(error) { result.error=publicError(error); throw error; }
finally { try { result.cleanup=await owner.closeNative(); } catch(error) { result.cleanup.errors.push(publicError(error)); } result.cleanup.errors ??= [];const cleanupAccepted=result.cleanup.errors.length===0&&result.cleanup.clientsClosed===true&&result.cleanup.cleanupComplete===true&&!result.cleanup.retainData;result.ok=result.wholeA141Accepted&&cleanupAccepted; if(!cleanupAccepted) {result.dataPassed=false;result.wholeA141Accepted=false;} await persistResult(); }
return result;
}

export const originalAssertionMap = Object.freeze([
  {
    "originalLine": 105,
    "originalSource": "assert(condition, message)",
    "classification": "OWNER_INFRASTRUCTURE"
  },
  {
    "originalLine": 139,
    "originalSource": "assert(/^[a-z][a-z0-9_]{0,62}$/.test(normalized), `unsafe SQL identifier: ${normalized}`)",
    "classification": "OWNER_INFRASTRUCTURE"
  },
  {
    "originalLine": 203,
    "originalSource": "assert(!signalBeingHandled, \"cannot create a database after interruption\")",
    "classification": "OWNER_INFRASTRUCTURE"
  },
  {
    "originalLine": 204,
    "originalSource": "assert(database === upgradeDatabase || database === freshDatabase, \"database must belong to this run\")",
    "classification": "OWNER_INFRASTRUCTURE"
  },
  {
    "originalLine": 205,
    "originalSource": "assert(/^jdy_a141_(?:mig|fresh)_[a-f0-9]{12}$/.test(database), `refusing to create unsafe database ${database}`)",
    "classification": "OWNER_INFRASTRUCTURE"
  },
  {
    "originalLine": 213,
    "originalSource": "assert(createdDatabases.has(database), \"database must have been created successfully by this run\")",
    "classification": "OWNER_INFRASTRUCTURE"
  },
  {
    "originalLine": 215,
    "originalSource": "assert(database === upgradeDatabase || database === freshDatabase, \"database must belong to this run\")",
    "classification": "OWNER_INFRASTRUCTURE"
  },
  {
    "originalLine": 216,
    "originalSource": "assert(/^jdy_a141_(?:mig|fresh)_[a-f0-9]{12}$/.test(database), `refusing to drop unsafe database ${database}`)",
    "classification": "OWNER_INFRASTRUCTURE"
  },
  {
    "originalLine": 225,
    "originalSource": "assert(!signalBeingHandled, \"cannot migrate after interruption\")",
    "classification": "OWNER_INFRASTRUCTURE"
  },
  {
    "originalLine": 226,
    "originalSource": "assert(database === upgradeDatabase || database === freshDatabase, \"migration must use this run's isolated databases\")",
    "classification": "OWNER_INFRASTRUCTURE"
  },
  {
    "originalLine": 234,
    "originalSource": "assert(latestHistory.every((row) => row.success === true), \"current migration history contains a failed migration\")",
    "classification": "DATA"
  },
  {
    "originalLine": 235,
    "originalSource": "assert(same(latestHistory.map((row) => row.script), migrationHead.sourceScripts), \"current migration history must equal the complete SQL and Java source set\")",
    "classification": "DATA"
  },
  {
    "originalLine": 243,
    "originalSource": "assert(target === 101 || target === 104, \"historical Flyway target must be V101 or V104\")",
    "classification": "OWNER_INFRASTRUCTURE"
  },
  {
    "originalLine": 625,
    "originalSource": "assert(same(before, legacy), `${schema} legacy settlement/source fields changed during V102`)",
    "classification": "DATA"
  },
  {
    "originalLine": 626,
    "originalSource": "assert(formal.sources.receivableCurrency === \"CNY\" && formal.sources.payableCurrency === \"CNY\", `${schema} legacy sources must default to CNY`)",
    "classification": "DATA"
  },
  {
    "originalLine": 627,
    "originalSource": "assert(formal.receipts.length === 2, `${schema} should preserve two legacy receipts`)",
    "classification": "DATA"
  },
  {
    "originalLine": 628,
    "originalSource": "assert(formal.payments.length === 2, `${schema} should preserve two legacy payments`)",
    "classification": "DATA"
  },
  {
    "originalLine": 630,
    "originalSource": "assert(row.partyId === fixture.customerId, `${schema} receipt party mismatch`)",
    "classification": "DATA"
  },
  {
    "originalLine": 631,
    "originalSource": "assert(row.currency === \"CNY\" && row.status === \"AUDITED\", `${schema} receipt formal status/currency mismatch`)",
    "classification": "DATA"
  },
  {
    "originalLine": 632,
    "originalSource": "assert(row.version === \"0\" && row.legacyImported === true, `${schema} receipt legacy/version mismatch`)",
    "classification": "DATA"
  },
  {
    "originalLine": 633,
    "originalSource": "assert(row.remark == null && row.auditedBy == null, `${schema} receipt unexpected mutable metadata`)",
    "classification": "DATA"
  },
  {
    "originalLine": 634,
    "originalSource": "assert(row.createdAt === row.updatedAt && row.createdAt === row.auditedAt, `${schema} receipt timestamps were not preserved`)",
    "classification": "DATA"
  },
  {
    "originalLine": 637,
    "originalSource": "assert(row.partyId === fixture.supplierId, `${schema} payment party mismatch`)",
    "classification": "DATA"
  },
  {
    "originalLine": 638,
    "originalSource": "assert(row.currency === \"CNY\" && row.status === \"AUDITED\", `${schema} payment formal status/currency mismatch`)",
    "classification": "DATA"
  },
  {
    "originalLine": 639,
    "originalSource": "assert(row.version === \"0\" && row.legacyImported === true, `${schema} payment legacy/version mismatch`)",
    "classification": "DATA"
  },
  {
    "originalLine": 640,
    "originalSource": "assert(row.remark == null && row.auditedBy == null, `${schema} payment unexpected mutable metadata`)",
    "classification": "DATA"
  },
  {
    "originalLine": 641,
    "originalSource": "assert(row.createdAt === row.updatedAt && row.createdAt === row.auditedAt, `${schema} payment timestamps were not preserved`)",
    "classification": "DATA"
  },
  {
    "originalLine": 667,
    "originalSource": "assert(same(formal.receiptAllocations, expectedReceiptAllocations), `${schema} receipt allocation history mismatch: ${JSON.stringify(formal.receiptAllocations)}`)",
    "classification": "DATA"
  },
  {
    "originalLine": 668,
    "originalSource": "assert(same(formal.paymentAllocations, expectedPaymentAllocations), `${schema} payment allocation history mismatch: ${JSON.stringify(formal.paymentAllocations)}`)",
    "classification": "DATA"
  },
  {
    "originalLine": 669,
    "originalSource": "assert(Number(formal.receiptFundLineCount) === 0 && Number(formal.paymentFundLineCount) === 0, `${schema} legacy rows must not synthesize fund lines`)",
    "classification": "DATA"
  },
  {
    "originalLine": 688,
    "originalSource": "assert(port > 0, \"failed to reserve an isolated backend port\")",
    "classification": "OWNER_INFRASTRUCTURE"
  },
  {
    "originalLine": 743,
    "originalSource": "assert(!processGroupIsAlive(processInfo), `${processInfo.name} process group did not terminate`)",
    "classification": "OWNER_INFRASTRUCTURE"
  },
  {
    "originalLine": 756,
    "originalSource": "assert(!signalBeingHandled, \"cannot start a backend after interruption\")",
    "classification": "OWNER_INFRASTRUCTURE"
  },
  {
    "originalLine": 757,
    "originalSource": "assert(database === upgradeDatabase || database === freshDatabase, \"backend must use this run's isolated databases\")",
    "classification": "OWNER_INFRASTRUCTURE"
  },
  {
    "originalLine": 759,
    "originalSource": "assert(!signalBeingHandled, \"backend startup interrupted before spawn\")",
    "classification": "OWNER_INFRASTRUCTURE"
  },
  {
    "originalLine": 818,
    "originalSource": "assert(!signalBeingHandled, \"backend startup interrupted\")",
    "classification": "OWNER_INFRASTRUCTURE"
  },
  {
    "originalLine": 959,
    "originalSource": "assert(remaining === 0, `Redis namespace still has ${remaining} keys`)",
    "classification": "OWNER_INFRASTRUCTURE"
  },
  {
    "originalLine": 982,
    "originalSource": "assert(residue.length === 0, `isolated database residue remains: ${JSON.stringify(residue)}`)",
    "classification": "OWNER_INFRASTRUCTURE"
  },
  {
    "originalLine": 1037,
    "originalSource": "assert(target101History.every((row) => row.success === true), \"target=101 history contains a failed migration\")",
    "classification": "DATA"
  },
  {
    "originalLine": 1038,
    "originalSource": "assert(target101Versions.includes(\"101\") && !target101Versions.includes(\"102\"), \"target=101 did not stop before V102\")",
    "classification": "DATA"
  },
  {
    "originalLine": 1052,
    "originalSource": "assert(same(beforeSnapshots.tenant, beforeSnapshots.backup), \"V101 backup does not exactly match the tenant fixture\")",
    "classification": "DATA"
  },
  {
    "originalLine": 1082,
    "originalSource": "assert(v102Rows.length === 1 && v102Rows[0].success === true, `V102 history mismatch: ${JSON.stringify(v102Rows)}`)",
    "classification": "DATA"
  },
  {
    "originalLine": 1083,
    "originalSource": "assert(v103Rows.length === 1 && v103Rows[0].success === true, `V103 history mismatch: ${JSON.stringify(v103Rows)}`)",
    "classification": "DATA"
  },
  {
    "originalLine": 1084,
    "originalSource": "assert(v104Rows.length === 1 && v104Rows[0].success === true, `V104 history mismatch: ${JSON.stringify(v104Rows)}`)",
    "classification": "DATA"
  },
  {
    "originalLine": 1093,
    "originalSource": "assert(same(migratedSnapshots.tenant, migratedSnapshots.backup), \"migrated tenant and backup settlement semantics differ\")",
    "classification": "DATA"
  },
  {
    "originalLine": 1118,
    "originalSource": "assert(result.upgrade.migration103.salesReturnTables === 3, \"V103 should expose three sales return tables\")",
    "classification": "DATA"
  },
  {
    "originalLine": 1119,
    "originalSource": "assert(result.upgrade.migration103.receivableOffsetColumn === 1, \"V103 should add ar_receivable.return_offset_amount\")",
    "classification": "DATA"
  },
  {
    "originalLine": 1155,
    "originalSource": "assert(result.upgrade.migration104.managedTableCount === 82, \"V104 should expose 82 managed tenant tables\")",
    "classification": "DATA"
  },
  {
    "originalLine": 1156,
    "originalSource": "assert(result.upgrade.migration104.importBatchTables === 3, \"V104 should create the batch table in public, tenant and historical backup schemas\")",
    "classification": "DATA"
  },
  {
    "originalLine": 1157,
    "originalSource": "assert(result.upgrade.migration104.managedConstraints > 0 && result.upgrade.migration104.backupConstraints === 0, \"V104 managed/backup constraint modes differ from contract\")",
    "classification": "DATA"
  },
  {
    "originalLine": 1158,
    "originalSource": "assert(result.upgrade.migration104.accountSetForeignKeys === 0, \"V104 must not add an account-set FK exemption\")",
    "classification": "DATA"
  },
  {
    "originalLine": 1165,
    "originalSource": "assert(currentHeadRows.length === 1 && currentHeadRows[0].success === true && currentHeadRows[0].script === migrationHead.script, `repository current head mismatch: ${JSON.stringify({ expected: migrationHead, actual: currentHeadRows })}`)",
    "classification": "DATA"
  },
  {
    "originalLine": 1166,
    "originalSource": "assert(latestHistory.at(-1)?.version === migrationHead.version, `repository latest must be V${migrationHead.version}: ${JSON.stringify(latestHistory.at(-1))}`)",
    "classification": "DATA"
  },
  {
    "originalLine": 1167,
    "originalSource": "assert(\n    Number(latestNumbering.publicChecks) === latestTopology.checkConstraints\n      && Number(latestNumbering.tenantChecks) === latestTopology.checkConstraints\n      && Number(latestNumbering.versionCopies) === 3\n      && Number(latestNumbering.legacyRows) === 0,\n    `Current-head managed topology / V105 numbering shape mismatch: ${JSON.stringify(latestNumbering)}`\n  )",
    "classification": "DATA"
  },
  {
    "originalLine": 1174,
    "originalSource": "assert(same(migratedSnapshots, {\n    public: migratedSnapshot(\"public\", fixtures.public),\n    tenant: migratedSnapshot(tenantSchema, fixtures.tenant),\n    backup: migratedSnapshot(backupSchema, fixtures.tenant)\n  }), \"V105 must not change V102-V104 settlement semantics\")",
    "classification": "DATA"
  },
  {
    "originalLine": 1195,
    "originalSource": "assert(same(repeatFlywayHistory, latestHistory), \"repeat Flyway migrate changed migration history\")",
    "classification": "DATA"
  },
  {
    "originalLine": 1196,
    "originalSource": "assert(same(repeatFlywaySnapshots, migratedSnapshots), \"repeat Flyway migrate changed migrated settlement semantics\")",
    "classification": "DATA"
  },
  {
    "originalLine": 1197,
    "originalSource": "assert(same(repeatNumbering, latestNumbering), \"repeat Flyway migrate changed repository-latest numbering topology\")",
    "classification": "DATA"
  },
  {
    "originalLine": 1221,
    "originalSource": "assert(same(syncCounts, Array(2).fill(latestTopology.managedTables)), `repeat tenant sync counts should match the frozen latest catalog, got ${JSON.stringify(syncCounts)}`)",
    "classification": "DATA"
  },
  {
    "originalLine": 1222,
    "originalSource": "assert(same(tenantBeforeSync, tenantAfterSync), \"repeat tenant sync changed migrated settlement data\")",
    "classification": "DATA"
  },
  {
    "originalLine": 1248,
    "originalSource": "assert(compatibilityReceipt.ok === true && compatibilityReceipt.changed === true,\n    \"proven historical backup must receive its first material-return compatibility repair\")",
    "classification": "DATA"
  },
  {
    "originalLine": 1250,
    "originalSource": "assert(compatibilityReceipt.manifestSha256 === compatibilityManifest.sha256,\n    \"compatibility receipt must bind the explicitly authorized manifest\")",
    "classification": "DATA"
  },
  {
    "originalLine": 1253,
    "originalSource": "assert(compatibilityRepeat.ok === true && compatibilityRepeat.changed === false,\n    \"repeating the recorded historical backup repair must be unchanged\")",
    "classification": "DATA"
  },
  {
    "originalLine": 1255,
    "originalSource": "assert(compatibilityRepeat.manifestSha256 === compatibilityReceipt.manifestSha256\n    && same(compatibilityRepeat.after, compatibilityReceipt.after),\n    \"repeat compatibility must preserve the exact recorded post-repair state\")",
    "classification": "DATA"
  },
  {
    "originalLine": 1324,
    "originalSource": "assert(Number(mutatedCounts.receipts) === 0 && Number(mutatedCounts.payments) === 0, \"restore precondition mutation did not remove settlement headers\")",
    "classification": "AUTH_RESTORE"
  },
  {
    "originalLine": 1325,
    "originalSource": "assert(mutatedCounts.received === \"0.00\" && mutatedCounts.paid === \"0.00\", \"restore precondition mutation did not change AR/AP totals\")",
    "classification": "AUTH_RESTORE"
  },
  {
    "originalLine": 1332,
    "originalSource": "assert(session.status === 200 && session.data?.tenant?.code === tenantCode, `isolated tenant session failed: ${session.text}`)",
    "classification": "AUTH_RESTORE"
  },
  {
    "originalLine": 1339,
    "originalSource": "assert(restore.status === 200 && restore.data?.ok === true, `real restore API failed ${restore.status}: ${restore.text}`)",
    "classification": "AUTH_RESTORE"
  },
  {
    "originalLine": 1341,
    "originalSource": "assert(same(restored, migratedSnapshots.backup), \"real restore API did not restore migrated backup settlement semantics\")",
    "classification": "AUTH_RESTORE"
  },
  {
    "originalLine": 1352,
    "originalSource": "assert(restoreMetadata.restoredAtSet === true && restoreMetadata.restoredBySet === true, \"restore metadata was not updated\")",
    "classification": "AUTH_RESTORE"
  },
  {
    "originalLine": 1363,
    "originalSource": "assert(\n      restoredImportBatch.status === \"EXPIRED\"\n        && same(restoredImportBatch.payload, [])\n        && restoredImportBatch.payloadCleared === true\n        && Number(restoredImportBatch.version) === 1,\n      `restore must expire and clear unsubmitted import batches: ${JSON.stringify(restoredImportBatch)}`\n    )",
    "classification": "AUTH_RESTORE"
  },
  {
    "originalLine": 1396,
    "originalSource": "assert(freshHistory.every((row) => row.success === true), \"fresh history contains a failed migration\")",
    "classification": "DATA"
  },
  {
    "originalLine": 1397,
    "originalSource": "assert(same(historyScripts, sourceFiles), \"fresh Flyway history does not exactly match the versioned migration source set\")",
    "classification": "DATA"
  },
  {
    "originalLine": 1398,
    "originalSource": "assert(freshCurrentHeadRows.length === 1 && freshCurrentHeadRows[0].success === true && freshCurrentHeadRows[0].script === migrationHead.script, `fresh current head mismatch: ${JSON.stringify({ expected: migrationHead, actual: freshCurrentHeadRows })}`)",
    "classification": "DATA"
  },
  {
    "originalLine": 1442,
    "originalSource": "assert(freshHistory.at(-1)?.version === migrationHead.version, `fresh migration max version should be V${migrationHead.version}: ${JSON.stringify(freshHistory.at(-1))}`)",
    "classification": "DATA"
  },
  {
    "originalLine": 1443,
    "originalSource": "assert(Number(freshMetrics.managedTables) === latestTopology.managedTables, `fresh managed table count should match the frozen latest catalog: ${JSON.stringify(freshMetrics)}`)",
    "classification": "DATA"
  },
  {
    "originalLine": 1444,
    "originalSource": "assert(Number(freshMetrics.formalTables) === 4, `fresh formal settlement table count should be four: ${JSON.stringify(freshMetrics)}`)",
    "classification": "DATA"
  },
  {
    "originalLine": 1445,
    "originalSource": "assert(Number(freshMetrics.salesReturnTables) === 3, `fresh sales return table count should be three: ${JSON.stringify(freshMetrics)}`)",
    "classification": "DATA"
  },
  {
    "originalLine": 1446,
    "originalSource": "assert(Number(freshMetrics.importBatchTables) === 1, `fresh import batch table count should be one: ${JSON.stringify(freshMetrics)}`)",
    "classification": "DATA"
  },
  {
    "originalLine": 1447,
    "originalSource": "assert(Number(freshMetrics.receivableOffsetColumns) === 1, `fresh AR return offset column count should be one: ${JSON.stringify(freshMetrics)}`)",
    "classification": "DATA"
  },
  {
    "originalLine": 1448,
    "originalSource": "assert(Number(freshMetrics.legacyReceipts) === 0 && Number(freshMetrics.legacyPayments) === 0, `fresh database unexpectedly contains legacy settlements: ${JSON.stringify(freshMetrics)}`)",
    "classification": "DATA"
  },
  {
    "originalLine": 1449,
    "originalSource": "assert(Number(freshMetrics.nonPublicRegisteredTenants) === 0, `fresh database unexpectedly registered tenant schemas: ${JSON.stringify(freshMetrics)}`)",
    "classification": "DATA"
  },
  {
    "originalLine": 1450,
    "originalSource": "assert(Number(freshMetrics.managedChecks) === latestTopology.checkConstraints && freshMetrics.numberingVersionType === \"bigint\", `fresh current-head topology/numbering metrics mismatch: ${JSON.stringify(freshMetrics)}`)",
    "classification": "DATA"
  }
]);
