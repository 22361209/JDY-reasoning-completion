import {createHash} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {captureLegacyBackupProof,inspectLegacyBackups,prepareLegacyBackupAllowlist,applyLegacyBackupCompatibility} from './helpers/legacy-backup-material-return-compatibility.mjs';
import {originalAssertionMap} from './a141-settlement-migration-regression.mjs';
export const restoreAssertionMap=Object.freeze(originalAssertionMap.filter(row=>row.classification==='AUTH_RESTORE'));
export async function runA141RestoreOnly(owner) {
 const assert=(condition,message)=>{if(!condition)throw Object.assign(new Error(message),{code:'A141_RESTORE_CONTINUATION_FAILED'});};
 owner.active();assert(owner.plan.mode==='restore_only','A141_RESTORE_ONLY_REQUIRED');
 const evidenceBytes=await readFile(owner.plan.acceptedDataEvidence.path);assert(createHash('sha256').update(evidenceBytes).digest('hex')===owner.plan.acceptedDataEvidence.sha256,'A141_ACCEPTED_DATA_BYTES_CHANGED');const prior=JSON.parse(evidenceBytes);
 assert(prior.dataValidationAccepted===true&&prior.cleanupAccepted===true&&prior.wholeA141Accepted===false&&prior.assertions.invocations===157&&prior.assertions.passed===157&&prior.pending.AUTH_RESTORE===7,'A141_ACCEPTED_DATA_EVIDENCE_REQUIRED');
 const rootDir=owner.sourceRoot,isolationDir=owner.evidenceRoot,token=owner.runId,upperToken=token.toUpperCase();
 const regressionTarget=()=>({runId:token});
 const upgradeDatabase=`jdy_a141_mig_${token}`,tenantSchema=`tenant_a141_mig_${token}`,backupSchema=`bk_a141_mig_${token}`,tenantCode=`A141-MIG-${upperToken}`;
 let sequence=0;const randomUUID=()=>{const h=createHash('sha256').update(`${token}:${++sequence}`).digest('hex');return `${h.slice(0,8)}-${h.slice(8,12)}-4${h.slice(13,16)}-a${h.slice(17,20)}-${h.slice(20,32)}`;};
 const tenantId=randomUUID(),backupId=randomUUID(),restoredImportBatchId=randomUUID(),backupName=`BK-${tenantCode}-${upperToken}`;
 const backupProofPath=path.join(isolationDir,`a141-restore-${token}-backup-proof.json`),backupCompatibilityPendingPath=path.join(isolationDir,`a141-restore-${token}-compat-pending.json`),backupCompatibilityReceiptPath=path.join(isolationDir,`a141-restore-${token}-compat-receipt.json`);
 const fixtures={public:makeFixture('PUBLIC'),tenant:makeFixture('TENANT')},createdDatabases=new Set();
 const result={kind:'A141_AUTH_RESTORE_CONTINUATION',ok:false,wholeA141Accepted:false,continuationPassed:false,dataReexecuted:false,acceptedDataEvidence:owner.plan.acceptedDataEvidence,sourceAssertionMap:restoreAssertionMap.map(x=>({...x,status:'NOT_EXECUTED'})),assertions:[],setup:{historicalTargets:[101,104],databaseCount:1,phases:['upgrade-current','restore']},upgrade:{restoreApi:{}},cleanup:{errors:[]}};
 const originalAssert=(line,condition,message)=>{assert(restoreAssertionMap.some(x=>x.originalLine===line),'A141_ONLY_AUTH_RESTORE_ASSERTIONS');result.assertions.push({originalLine:line,message,passed:!!condition});result.sourceAssertionMap.find(x=>x.originalLine===line).status=condition?'EXECUTED_PASS':'EXECUTED_FAIL';assert(condition,message);};
 const psql=(database,statement)=>{owner.active();assert(database===upgradeDatabase,'A141_ONE_OWNED_DATABASE');owner.registerFrozenStatement({owner:'A141',privateOwnerCapability:owner.plan.privateOwnerCapability,statement,sha256:createHash('sha256').update(statement).digest('hex')});return owner.sqlSync(database,statement).trim();};
 const apiRequest=(baseUrl,session,pathname,options={})=>{assert(baseUrl==='http://127.0.0.1:18280','A141_RESTORE_ORIGIN');return owner.manualProvider.request(session,pathname,options);};
function sqlLiteral(value) {
  return `'${String(value).replaceAll("'", "''")}'`;
}

function quoteIdentifier(value) {
  const normalized = String(value);
  assert( /^[a-z][a-z0-9_]{0,62}$/.test(normalized), `unsafe SQL identifier: ${normalized}`);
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

function migratedSnapshot(schema, fixture) {
  return {
    legacy: legacySnapshot(schema, fixture, true),
    formal: formalSnapshot(schema, fixture)
  };
}

 try {
  await owner.createDatabase(upgradeDatabase);createdDatabases.add(upgradeDatabase);
  await owner.historicalMigrate(upgradeDatabase,101);
  createTenant();insertLegacyFixtures();createHistoricalBackup();
  const compatibilitySql=statement=>psql(upgradeDatabase,statement);
  const sourceProof=captureLegacyBackupProof({sql:compatibilitySql,database:upgradeDatabase,ownedDatabases:createdDatabases,backupIds:[backupId],expectedVersion:'101',runId:token,sourceScript:'scripts/a141-restore-only.mjs',filePath:backupProofPath});
  await owner.historicalMigrate(upgradeDatabase,104);
  const current=await owner.startBackend(upgradeDatabase,'current');await owner.stopBackend(current);
  result.setup.adminInitialization=await owner.initializeManualAdmin();
  assert(owner.processesClosed(),'A141_COMPATIBILITY_REQUIRES_CLOSED_BACKEND');
  const compatibilityState=inspectLegacyBackups({sql:compatibilitySql,backupIds:[backupId]});
  const compatibilityManifest=prepareLegacyBackupAllowlist({state:compatibilityState,proofs:[sourceProof],backupIds:[backupId],authorization:{kind:'run-owned-fixture',runId:token,backupIds:[backupId]}});
  const repair=applyLegacyBackupCompatibility({sql:compatibilitySql,manifest:compatibilityManifest,proofs:[sourceProof],pendingPath:backupCompatibilityPendingPath,receiptPath:backupCompatibilityReceiptPath,maintenanceWindow:true});
  assert(repair.ok===true&&repair.manifestSha256===compatibilityManifest.sha256,'A141_OWNED_BACKUP_PREPARATION_REQUIRED');
  const migratedSnapshots={backup:migratedSnapshot(backupSchema,fixtures.tenant)};
  result.setup.backupDigest=digest(migratedSnapshots.backup);result.setup.compatibilityManifestSha256=compatibilityManifest.sha256;
  const backend=await owner.startBackend(upgradeDatabase,'restore');
  try {
   const manualSession=await owner.manualProvider.acquire({backend,tenantCode,tenantId,backupName});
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

  } finally {try{await owner.manualProvider.close();}finally{await owner.stopBackend(backend);}}
  assert(result.assertions.length===7&&result.assertions.every(x=>x.passed),'A141_SEVEN_AUTH_RESTORE_REQUIRED');result.continuationPassed=true;
 } catch(error) {result.failureCode=error?.code??'A141_RESTORE_CONTINUATION_FAILED';throw error;}
 finally {result.cleanup=await owner.closeNative();if(result.cleanup.errors?.length||!result.cleanup.clientsClosed||!result.cleanup.cleanupComplete||result.cleanup.retainData)result.continuationPassed=false;
  result.status=result.continuationPassed?'PASS_AUTH_RESTORE_CONTINUATION_ONLY':'AUTH_RESTORE_NOT_ACCEPTED';
  await writeFile(path.join(isolationDir,`a141-restore-${token}-result.json`),JSON.stringify(result,null,2)+'\n',{flag:'wx',mode:0o600});}
 return result;
}
