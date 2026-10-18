// Extracted current-native slice only; original SHA and every assert are in ASSERTION-MAP.json.
import {createHash} from 'node:crypto';
import {caseIdentity, canonical, same, digest, sqlLiteral, quoteIdentifier, assertImportDelta} from './case-common.mjs';
export function createA142Case(plan,native,manual) {
 const scope=caseIdentity('A142',plan.runId),{tenantId,tenantCode,tenantSchema,otherTenantId,otherTenantCode,otherTenantSchema,database:upgradeDatabase,token,upperToken}=scope;
 let serial=0,restoreStartedAt=null,frozenActor=null;
 const uuid=()=>scope.id(`fixture-${++serial}`);
 const result={task:'A142',ordinal:122,ok:false,businessPass:false,assertions:[],restoreApi:{},tenantIsolation:{}};
 const latestTopology={managedTables:92};
 function assert(condition,message,details){if(!condition)throw Object.assign(new Error(message),{code:'A142_ASSERTION_FAILED'});result.assertions.push({message,details});}
 function psql(database,statement){
  assert(database===upgradeDatabase,'case SQL database must be its sole run-bound database');
  native.registerFrozenStatement({owner:'A142',privateOwnerCapability:plan.privateOwnerCapability,statement,sha256:digest(statement)});
  try{return native.sqlSync(database,statement).trim();}catch(error){plan.sqlOutcomeUnknown=true;throw error;}
 }
 function sqlJson(database,statement){const raw=psql(database,statement);return raw?JSON.parse(raw):null;}
 async function apiRequest(baseUrl,handle,pathname,options={}){
  assert(baseUrl==='http://127.0.0.1:18280','exact owned backend required');
  const response=await manual.request(handle,pathname,{method:options.method??'GET',...(options.body?{body:JSON.parse(options.body)}:{}),timeoutMs:options.timeoutMs??120000});
  assert(response.bodyFinished===true,'native response body must finish before fixture mutation');return response;
 }
 function fullImportRows(schema){return sqlJson(upgradeDatabase,`SELECT COALESCE(jsonb_agg(to_jsonb(b) ORDER BY id),'[]'::jsonb)::text FROM ${quoteIdentifier(schema)}.md_import_batch b`);}
 function assertBackupReceipt(backup){
  assert(/^[a-f0-9-]{36}$/i.test(String(backup.id))&&/^[A-Za-z0-9_-]+$/.test(backup.backupName),'native backup identity format');
  const metadata=sqlJson(upgradeDatabase,`SELECT jsonb_build_object('id',id::text,'accountSetId',account_set_id::text,'backupName',backup_name,'backupSchema',backup_schema_name)::text FROM public.sys_account_set_backup WHERE id=${sqlLiteral(backup.id)}::uuid`);
  assert(metadata?.id===backup.id&&metadata?.accountSetId===tenantId&&metadata?.backupName===backup.backupName&&metadata?.backupSchema===backup.backupSchemaName,'native backup must belong to exact owned tenant');
 }
 function actorSnapshot(){return sqlJson(upgradeDatabase,`SELECT jsonb_build_object('id',u.id::text,'username',u.username,'userEnabled',u.enabled,'roleId',r.id::text,'roleCode',r.code,'roleEnabled',r.enabled,'grantAccountSet',g.account_set_id::text,'grantRole',g.role_code,'grantEnabled',g.enabled) FROM public.sys_user u JOIN public.sys_user_role ur ON ur.user_id=u.id JOIN public.sys_role r ON r.id=ur.role_id JOIN public.sys_user_account_set g ON g.user_id=u.id WHERE u.username='admin' AND r.code='ADMIN' AND g.account_set_id=${sqlLiteral(tenantId)}::uuid`);}
 function assertAuthority(){
  const actor=actorSnapshot();assert(actor?.username==='admin'&&actor.userEnabled===true&&actor.roleCode==='ADMIN'&&actor.roleEnabled===true&&actor.grantAccountSet===tenantId&&actor.grantRole==='ADMIN'&&actor.grantEnabled===true,'one owned enabled admin and exact role/tenant grant required');
  if(frozenActor)assert(same(actor,frozenActor),'manual actor/role/grant must remain identical to pre-login native identity');else frozenActor=actor;
  const authority=sqlJson(upgradeDatabase,`SELECT jsonb_build_object('tenant',(SELECT count(*) FROM public.sys_account_set WHERE id=${sqlLiteral(tenantId)}::uuid AND schema_name=${sqlLiteral(tenantSchema)} AND database_name=${sqlLiteral(upgradeDatabase)} AND enabled),'permission',(SELECT count(*) FROM public.sys_permission p JOIN public.sys_role r ON r.id=p.role_id LEFT JOIN public.sys_permission_catalog c ON c.permission_code=p.permission_code WHERE r.code='ADMIN' AND r.enabled AND p.permission_code='system.account_set.manage' AND p.enabled AND COALESCE(c.enabled,TRUE)))::text`);
  assert(authority?.tenant===1&&authority?.permission===1,'native SQL confirms exact tenant/database and enabled account-set manage permission');
 }
 function assertRestoreTrace(metadata,backup){
  assertAuthority();
  assert(metadata?.restoredBy===frozenActor?.id&&metadata?.expectedActor===frozenActor.id&&/^[a-f0-9-]{36}$/i.test(metadata?.restoredBy)&&metadata?.accountSetId===tenantId,'restore actor must be exact manually authenticated admin in owned tenant');
  assert(metadata.backupName===backup.backupName&&metadata.backupSchema===backup.backupSchemaName,'restore metadata exact backup identity');
  assert(Number.isFinite(Date.parse(restoreStartedAt))&&Date.parse(metadata.restoredAt)>=Date.parse(restoreStartedAt)&&Date.parse(metadata.restoredAt)<=Date.parse(metadata.serverNow),'restore time must fall in database-observed request interval');
 }
const fixtures={tenant:{label:"TENANT",customerId:uuid(),customerCode:`A142-C-${upperToken}`,positiveId:uuid(),positiveNo:`AR-A142-${upperToken}-POS`}};
const restoreFixture = {
  productCategoryId: uuid(),
  unitId: uuid(),
  productId: uuid(),
  warehouseId: uuid(),
  salesOutId: uuid(),
  salesOutLineId: uuid(),
  salesReturnId: uuid(),
  salesReturnLineId: uuid(),
  allocationId: uuid(),
  unsubmittedImportBatchId: uuid(),
  committedImportBatchId: uuid(),
  productCategoryCode: `A142-PC-${upperToken}`,
  unitCode: `A142-U-${upperToken}`,
  productCode: `A142-P-${upperToken}`,
  warehouseCode: `A142-W-${upperToken}`,
  salesOutNo: `XSCK-A142-${upperToken}`,
  salesReturnNo: `XSTH-A142-${upperToken}`
};

function shapeSnapshot(schema, constrained) {
  const q = sqlLiteral(schema);
  return sqlJson(upgradeDatabase, `
    SELECT jsonb_build_object(
      'tables', (SELECT count(*) FROM information_schema.tables WHERE table_schema = ${q} AND table_name IN ('sales_return', 'sales_return_line', 'sales_return_finance_allocation')),
      'offsetColumn', (SELECT count(*) FROM information_schema.columns WHERE table_schema = ${q} AND table_name = 'ar_receivable' AND column_name = 'return_offset_amount'),
      'rows', (SELECT count(*) FROM ${quoteIdentifier(schema)}.sales_return),
      'constraints', (SELECT count(*) FROM pg_constraint c JOIN pg_class t ON t.oid = c.conrelid JOIN pg_namespace n ON n.oid = t.relnamespace WHERE n.nspname = ${q} AND t.relname IN ('sales_return', 'sales_return_line', 'sales_return_finance_allocation')),
      'expectedConstraintMode', ${constrained ? "'managed'" : "'backup'"}
    )::text
  `);
}

function importBatchShape(schema, constrained) {
  const q = sqlLiteral(schema);
  return sqlJson(upgradeDatabase, `
    SELECT jsonb_build_object(
      'tables', (SELECT count(*) FROM information_schema.tables WHERE table_schema = ${q} AND table_name = 'md_import_batch'),
      'rows', (SELECT count(*) FROM ${quoteIdentifier(schema)}.md_import_batch),
      'constraints', (
        SELECT count(*)
        FROM pg_constraint constraint_row
        JOIN pg_class table_row ON table_row.oid = constraint_row.conrelid
        JOIN pg_namespace schema_row ON schema_row.oid = table_row.relnamespace
        WHERE schema_row.nspname = ${q}
          AND table_row.relname = 'md_import_batch'
      ),
      'foreignKeys', (
        SELECT count(*)
        FROM pg_constraint constraint_row
        JOIN pg_class table_row ON table_row.oid = constraint_row.conrelid
        JOIN pg_namespace schema_row ON schema_row.oid = table_row.relnamespace
        WHERE schema_row.nspname = ${q}
          AND table_row.relname = 'md_import_batch'
          AND constraint_row.contype = 'f'
      ),
      'expectedConstraintMode', ${constrained ? "'managed'" : "'backup'"}
    )::text
  `);
}

function timestampExpression(column) {
  return `to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
}

function seedRestoreFixture() {
  const q = quoteIdentifier(tenantSchema);
  psql(upgradeDatabase, `
    BEGIN;
    INSERT INTO ${q}.md_product_category (
      id, code, name, sort_no, enabled, audit_status, created_at, updated_at
    ) VALUES (
      ${sqlLiteral(restoreFixture.productCategoryId)}::uuid,
      ${sqlLiteral(restoreFixture.productCategoryCode)},
      'A142 restore category', 142, TRUE, 'AUDITED',
      TIMESTAMPTZ '2026-07-14 01:00:00+00', TIMESTAMPTZ '2026-07-14 01:00:00+00'
    );
    INSERT INTO ${q}.md_unit (
      id, code, name, decimal_places, sort_no, enabled, audit_status, created_at, updated_at
    ) VALUES (
      ${sqlLiteral(restoreFixture.unitId)}::uuid,
      ${sqlLiteral(restoreFixture.unitCode)},
      '件', 4, 142, TRUE, 'AUDITED',
      TIMESTAMPTZ '2026-07-14 01:00:01+00', TIMESTAMPTZ '2026-07-14 01:00:01+00'
    );
    INSERT INTO ${q}.md_product (
      id, code, name, spec, unit, enabled, category, product_type,
      tax_rate, is_sale, is_inventory, issue_method, audit_status,
      product_category_id, unit_id, created_at, updated_at
    ) VALUES (
      ${sqlLiteral(restoreFixture.productId)}::uuid,
      ${sqlLiteral(restoreFixture.productCode)},
      'A142 restore product', 'RESTORE-SPEC', '件', TRUE, '成品总成', '成品',
      0, TRUE, TRUE, '按单领料', 'AUDITED',
      ${sqlLiteral(restoreFixture.productCategoryId)}::uuid,
      ${sqlLiteral(restoreFixture.unitId)}::uuid,
      TIMESTAMPTZ '2026-07-14 01:00:02+00', TIMESTAMPTZ '2026-07-14 01:00:02+00'
    );
    INSERT INTO ${q}.md_warehouse (
      id, code, name, allow_negative_stock, enabled, warehouse_type,
      audit_status, created_at, updated_at
    ) VALUES (
      ${sqlLiteral(restoreFixture.warehouseId)}::uuid,
      ${sqlLiteral(restoreFixture.warehouseCode)},
      'A142 restore warehouse', FALSE, TRUE, '普通仓', 'AUDITED',
      TIMESTAMPTZ '2026-07-14 01:00:03+00', TIMESTAMPTZ '2026-07-14 01:00:03+00'
    );
    INSERT INTO ${q}.sales_out (
      id, bill_no, customer_id, bill_date, status, total_amount, currency,
      owner_name, remark, created_at, updated_at, version
    ) VALUES (
      ${sqlLiteral(restoreFixture.salesOutId)}::uuid,
      ${sqlLiteral(restoreFixture.salesOutNo)},
      ${sqlLiteral(fixtures.tenant.customerId)}::uuid,
      DATE '2026-07-14', 'AUDITED', 100.00, 'USD',
      'A142 restore owner', 'A142 restore source',
      TIMESTAMPTZ '2026-07-14 01:01:00+00', TIMESTAMPTZ '2026-07-14 01:01:00+00', 2
    );
    INSERT INTO ${q}.sales_out_line (
      id, bill_id, line_no, product_id, warehouse_id, qty, unit_price, amount,
      source_line_no, line_remark, tax_rate, tax_amount, price_tax_total,
      product_code_snapshot, product_name_snapshot, product_spec_snapshot,
      product_unit_snapshot, net_weight_snapshot, gross_weight_snapshot
    ) VALUES (
      ${sqlLiteral(restoreFixture.salesOutLineId)}::uuid,
      ${sqlLiteral(restoreFixture.salesOutId)}::uuid,
      1, ${sqlLiteral(restoreFixture.productId)}::uuid,
      ${sqlLiteral(restoreFixture.warehouseId)}::uuid,
      10.0000, 10.00, 100.00, 1, 'A142 restore source line',
      0, 0.00, 100.00,
      ${sqlLiteral(restoreFixture.productCode)}, 'A142 restore product', 'RESTORE-SPEC',
      '件', 1.2500, 1.5000
    );
    UPDATE ${q}.ar_receivable
    SET source_bill_no = ${sqlLiteral(restoreFixture.salesOutNo)},
        return_offset_amount = 60.00,
        status = 'SETTLED',
        updated_at = TIMESTAMPTZ '2026-07-14 01:02:00+00'
    WHERE id = ${sqlLiteral(fixtures.tenant.positiveId)}::uuid;
    INSERT INTO ${q}.sales_return (
      id, bill_no, customer_id, bill_date, department, status, total_amount,
      currency, owner_name, remark, created_at, updated_at, version
    ) VALUES (
      ${sqlLiteral(restoreFixture.salesReturnId)}::uuid,
      ${sqlLiteral(restoreFixture.salesReturnNo)},
      ${sqlLiteral(fixtures.tenant.customerId)}::uuid,
      DATE '2026-07-14', '销售部', 'AUDITED', 70.00,
      'USD', 'A142 restore owner', 'A142 formal restore fact',
      TIMESTAMPTZ '2026-07-14 01:03:00+00', TIMESTAMPTZ '2026-07-14 01:04:00+00', 3
    );
    INSERT INTO ${q}.sales_return_line (
      id, bill_id, line_no, source_out_line_id, source_out_no, source_line_no,
      product_id, product_code_snapshot, product_name_snapshot,
      product_spec_snapshot, product_unit_snapshot, net_weight_snapshot,
      gross_weight_snapshot, warehouse_id, qty, unit_price, amount,
      tax_rate, tax_amount, price_tax_total, line_remark
    ) VALUES (
      ${sqlLiteral(restoreFixture.salesReturnLineId)}::uuid,
      ${sqlLiteral(restoreFixture.salesReturnId)}::uuid,
      1, ${sqlLiteral(restoreFixture.salesOutLineId)}::uuid,
      ${sqlLiteral(restoreFixture.salesOutNo)}, 1,
      ${sqlLiteral(restoreFixture.productId)}::uuid,
      ${sqlLiteral(restoreFixture.productCode)}, 'A142 restore product',
      'RESTORE-SPEC', '件', 1.2500, 1.5000,
      ${sqlLiteral(restoreFixture.warehouseId)}::uuid,
      7.0000, 10.00, 70.00, 0, 0.00, 70.00,
      'A142 restore return line'
    );
    INSERT INTO ${q}.sales_return_finance_allocation (
      id, sales_return_id, receivable_id, source_out_no, receivable_bill_no,
      currency, source_amount, received_before, return_offset_before,
      unsettled_before, return_amount, offset_amount, pending_refund_amount,
      refunded_amount, created_at, updated_at
    ) VALUES (
      ${sqlLiteral(restoreFixture.allocationId)}::uuid,
      ${sqlLiteral(restoreFixture.salesReturnId)}::uuid,
      ${sqlLiteral(fixtures.tenant.positiveId)}::uuid,
      ${sqlLiteral(restoreFixture.salesOutNo)},
      ${sqlLiteral(fixtures.tenant.positiveNo)},
      'USD', 100.00, 40.00, 0.00, 60.00, 70.00, 60.00, 10.00, 0.00,
      TIMESTAMPTZ '2026-07-14 01:05:00+00', TIMESTAMPTZ '2026-07-14 01:05:00+00'
    );
    INSERT INTO ${q}.md_import_batch (
      id, account_set_id, account_set_code, created_by, created_by_username,
      import_type, template_version, original_file_name, file_sha256, file_size_bytes,
      status, total_rows, valid_rows, error_rows, committed_rows, rows_payload,
      created_at, expires_at, committed_at, payload_cleared_at, updated_at, version
    )
    SELECT ${sqlLiteral(restoreFixture.unsubmittedImportBatchId)}::uuid,
           ${sqlLiteral(tenantId)}::uuid,
           ${sqlLiteral(tenantCode)},
           id,
           username,
           'customer',
           1,
           'a142-unsubmitted.xlsx',
           repeat('a', 64),
           128,
           'VALIDATED',
           1,
           1,
           0,
           0,
           '[{"rowNo":3,"payload":{"code":"A142-C001"},"errors":[]}]'::jsonb,
           TIMESTAMPTZ '2026-07-14 01:06:00+00',
           TIMESTAMPTZ '2026-07-14 01:36:00+00',
           NULL,
           NULL,
           TIMESTAMPTZ '2026-07-14 01:06:00+00',
           0
    FROM public.sys_user
    WHERE username = 'admin';
    INSERT INTO ${q}.md_import_batch (
      id, account_set_id, account_set_code, created_by, created_by_username,
      import_type, template_version, original_file_name, file_sha256, file_size_bytes,
      status, total_rows, valid_rows, error_rows, committed_rows, rows_payload,
      created_at, expires_at, committed_at, payload_cleared_at, updated_at, version
    )
    SELECT ${sqlLiteral(restoreFixture.committedImportBatchId)}::uuid,
           ${sqlLiteral(tenantId)}::uuid,
           ${sqlLiteral(tenantCode)},
           id,
           username,
           'customer',
           1,
           'a142-committed.xlsx',
           repeat('b', 64),
           128,
           'COMMITTED',
           1,
           1,
           0,
           1,
           '[]'::jsonb,
           TIMESTAMPTZ '2026-07-14 01:06:00+00',
           TIMESTAMPTZ '2026-07-14 01:36:00+00',
           TIMESTAMPTZ '2026-07-14 01:10:00+00',
           TIMESTAMPTZ '2026-07-14 01:10:00+00',
           TIMESTAMPTZ '2026-07-14 01:10:00+00',
           0
    FROM public.sys_user
    WHERE username = 'admin';
    COMMIT;
  `);
}

function importBatchSnapshot(schema) {
  const q = quoteIdentifier(schema);
  return sqlJson(upgradeDatabase, `
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'id', id::text,
      'status', status,
      'payload', rows_payload,
      'payloadCleared', payload_cleared_at IS NOT NULL,
      'committedRows', committed_rows,
      'version', version
    ) ORDER BY id), '[]'::jsonb)::text
    FROM ${q}.md_import_batch
    WHERE id IN (
      ${sqlLiteral(restoreFixture.unsubmittedImportBatchId)}::uuid,
      ${sqlLiteral(restoreFixture.committedImportBatchId)}::uuid
    )
  `);
}

function restoreSemanticSnapshot(schema) {
  const q = quoteIdentifier(schema);
  return sqlJson(upgradeDatabase, `
    SELECT jsonb_build_object(
      'master', jsonb_build_object(
        'customer', (SELECT jsonb_build_object('id', id::text, 'code', code, 'name', name) FROM ${q}.md_customer WHERE id = ${sqlLiteral(fixtures.tenant.customerId)}::uuid),
        'product', (SELECT jsonb_build_object('id', id::text, 'code', code, 'name', name, 'spec', spec, 'unit', unit, 'auditStatus', audit_status, 'categoryId', product_category_id::text, 'unitId', unit_id::text) FROM ${q}.md_product WHERE id = ${sqlLiteral(restoreFixture.productId)}::uuid),
        'warehouse', (SELECT jsonb_build_object('id', id::text, 'code', code, 'name', name, 'allowNegative', allow_negative_stock, 'auditStatus', audit_status) FROM ${q}.md_warehouse WHERE id = ${sqlLiteral(restoreFixture.warehouseId)}::uuid)
      ),
      'source', (SELECT jsonb_build_object(
        'id', source.id::text, 'billNo', source.bill_no, 'customerId', source.customer_id::text,
        'billDate', source.bill_date::text, 'status', source.status,
        'totalAmount', source.total_amount::text, 'currency', source.currency,
        'ownerName', source.owner_name, 'remark', source.remark,
        'createdAt', ${timestampExpression("source.created_at")},
        'updatedAt', ${timestampExpression("source.updated_at")}, 'version', source.version::text,
        'line', (SELECT jsonb_build_object(
          'id', line.id::text, 'lineNo', line.line_no, 'productId', line.product_id::text,
          'warehouseId', line.warehouse_id::text, 'qty', line.qty::text,
          'unitPrice', line.unit_price::text, 'amount', line.amount::text,
          'sourceLineNo', line.source_line_no, 'taxRate', line.tax_rate::text,
          'taxAmount', line.tax_amount::text, 'priceTaxTotal', line.price_tax_total::text,
          'productCode', line.product_code_snapshot, 'productName', line.product_name_snapshot,
          'productSpec', line.product_spec_snapshot, 'productUnit', line.product_unit_snapshot,
          'netWeight', line.net_weight_snapshot::text, 'grossWeight', line.gross_weight_snapshot::text,
          'remark', line.line_remark
        ) FROM ${q}.sales_out_line line WHERE line.id = ${sqlLiteral(restoreFixture.salesOutLineId)}::uuid)
      ) FROM ${q}.sales_out source WHERE source.id = ${sqlLiteral(restoreFixture.salesOutId)}::uuid),
      'receivable', (SELECT jsonb_build_object(
        'id', id::text, 'billNo', bill_no, 'sourceBillNo', source_bill_no,
        'customerId', customer_id::text, 'billDate', bill_date::text,
        'amount', amount::text, 'receivedAmount', received_amount::text,
        'returnOffsetAmount', return_offset_amount::text, 'currency', currency,
        'status', status, 'createdAt', ${timestampExpression("created_at")},
        'updatedAt', ${timestampExpression("updated_at")}
      ) FROM ${q}.ar_receivable WHERE id = ${sqlLiteral(fixtures.tenant.positiveId)}::uuid),
      'returnHeader', (SELECT jsonb_build_object(
        'id', id::text, 'billNo', bill_no, 'customerId', customer_id::text,
        'billDate', bill_date::text, 'department', department, 'status', status,
        'totalAmount', total_amount::text, 'currency', currency,
        'ownerName', owner_name, 'remark', remark,
        'closeStatus', close_status, 'frozenStatus', frozen_status,
        'createdAt', ${timestampExpression("created_at")},
        'updatedAt', ${timestampExpression("updated_at")}, 'version', version::text
      ) FROM ${q}.sales_return WHERE id = ${sqlLiteral(restoreFixture.salesReturnId)}::uuid),
      'returnLine', (SELECT jsonb_build_object(
        'id', id::text, 'billId', bill_id::text, 'lineNo', line_no,
        'sourceOutLineId', source_out_line_id::text, 'sourceOutNo', source_out_no,
        'sourceLineNo', source_line_no, 'productId', product_id::text,
        'productCode', product_code_snapshot, 'productName', product_name_snapshot,
        'productSpec', product_spec_snapshot, 'productUnit', product_unit_snapshot,
        'netWeight', net_weight_snapshot::text, 'grossWeight', gross_weight_snapshot::text,
        'warehouseId', warehouse_id::text, 'qty', qty::text,
        'unitPrice', unit_price::text, 'amount', amount::text,
        'taxRate', tax_rate::text, 'taxAmount', tax_amount::text,
        'priceTaxTotal', price_tax_total::text, 'remark', line_remark,
        'closeStatus', line_close_status, 'frozenStatus', line_frozen_status
      ) FROM ${q}.sales_return_line WHERE id = ${sqlLiteral(restoreFixture.salesReturnLineId)}::uuid),
      'allocation', (SELECT jsonb_build_object(
        'id', id::text, 'salesReturnId', sales_return_id::text,
        'receivableId', receivable_id::text, 'sourceOutNo', source_out_no,
        'receivableBillNo', receivable_bill_no, 'currency', currency,
        'sourceAmount', source_amount::text, 'receivedBefore', received_before::text,
        'returnOffsetBefore', return_offset_before::text,
        'unsettledBefore', unsettled_before::text, 'returnAmount', return_amount::text,
        'offsetAmount', offset_amount::text,
        'pendingRefundAmount', pending_refund_amount::text,
        'refundedAmount', refunded_amount::text,
        'createdAt', ${timestampExpression("created_at")},
        'updatedAt', ${timestampExpression("updated_at")}
      ) FROM ${q}.sales_return_finance_allocation WHERE id = ${sqlLiteral(restoreFixture.allocationId)}::uuid),
      'factCounts', jsonb_build_object(
        'headers', (SELECT count(*) FROM ${q}.sales_return WHERE id = ${sqlLiteral(restoreFixture.salesReturnId)}::uuid),
        'lines', (SELECT count(*) FROM ${q}.sales_return_line WHERE id = ${sqlLiteral(restoreFixture.salesReturnLineId)}::uuid),
        'allocations', (SELECT count(*) FROM ${q}.sales_return_finance_allocation WHERE id = ${sqlLiteral(restoreFixture.allocationId)}::uuid)
      )
    )::text
  `);
}

function mutateRestoreFixture() {
  const q = quoteIdentifier(tenantSchema);
  psql(upgradeDatabase, `
    BEGIN;
    DELETE FROM ${q}.sales_return
    WHERE id = ${sqlLiteral(restoreFixture.salesReturnId)}::uuid;
    UPDATE ${q}.ar_receivable
    SET return_offset_amount = 0,
        status = 'PART_SETTLED',
        updated_at = TIMESTAMPTZ '2026-07-14 02:00:00+00'
    WHERE id = ${sqlLiteral(fixtures.tenant.positiveId)}::uuid;
    UPDATE ${q}.sales_out
    SET total_amount = 10.00,
        updated_at = TIMESTAMPTZ '2026-07-14 02:00:01+00',
        version = version + 1
    WHERE id = ${sqlLiteral(restoreFixture.salesOutId)}::uuid;
    UPDATE ${q}.sales_out_line
    SET qty = 1.0000, amount = 10.00, price_tax_total = 10.00
    WHERE id = ${sqlLiteral(restoreFixture.salesOutLineId)}::uuid;
    DELETE FROM ${q}.md_import_batch
    WHERE id IN (
      ${sqlLiteral(restoreFixture.unsubmittedImportBatchId)}::uuid,
      ${sqlLiteral(restoreFixture.committedImportBatchId)}::uuid
    );
    COMMIT;
  `);
  return restoreSemanticSnapshot(tenantSchema);
}


 function setupTenants(){
  const tenants="A142"==='A143'?[[tenantId,tenantCode,tenantSchema],[otherTenantId,otherTenantCode,otherTenantSchema]]:[[tenantId,tenantCode,tenantSchema]];
  const statements=tenants.map(([id,code,schema])=>`INSERT INTO public.sys_account_set(id,code,name,environment,database_name,schema_name,attachment_prefix,redis_key_prefix,accounting_period,business_period,enabled,initialized) VALUES (${sqlLiteral(id)}::uuid,${sqlLiteral(code)},${sqlLiteral("A142"+' current native tenant')},${sqlLiteral("A142"+' regression')},${sqlLiteral(upgradeDatabase)},${sqlLiteral(schema)},${sqlLiteral('account-sets/'+code)},${sqlLiteral(code)},'2026-07','2026-07',TRUE,TRUE); SELECT public.jdy_sync_tenant_schema(${sqlLiteral(schema)},TRUE);`).join('\n');
  psql(upgradeDatabase,`BEGIN; ${statements} INSERT INTO public.sys_user_account_set(user_id,account_set_id,role_code,is_default,enabled) SELECT id,${sqlLiteral(tenantId)}::uuid,'ADMIN',FALSE,TRUE FROM public.sys_user WHERE username='admin'; COMMIT;`);
  const state=sqlJson(upgradeDatabase,`SELECT jsonb_build_object('head',(SELECT version FROM public.flyway_schema_history WHERE success ORDER BY installed_rank DESC LIMIT 1),'managed',(SELECT count(*) FROM public.sys_tenant_managed_table),'grant',(SELECT count(*) FROM public.sys_user_account_set s JOIN public.sys_user u ON u.id=s.user_id WHERE u.username='admin' AND s.account_set_id=${sqlLiteral(tenantId)}::uuid AND s.role_code='ADMIN' AND s.enabled),'imports',(SELECT count(*) FROM ${quoteIdentifier(tenantSchema)}.md_import_batch))::text`);
  assert(state?.head==='131'&&state?.managed===92&&state?.grant===1&&state?.imports===0,'current V131 / 92 tables / exact owned admin grant / initially empty imports');
 }

 function seedRestoreBase(){psql(upgradeDatabase,`BEGIN;
 INSERT INTO ${quoteIdentifier(tenantSchema)}.md_customer(id,code,name,enabled,audit_status) VALUES (${sqlLiteral(fixtures.tenant.customerId)}::uuid,${sqlLiteral(fixtures.tenant.customerCode)},'A142 TENANT customer',TRUE,'AUDITED');
 INSERT INTO ${quoteIdentifier(tenantSchema)}.ar_receivable(id,bill_no,source_bill_no,customer_id,bill_date,amount,received_amount,currency,status,created_at,updated_at) VALUES (${sqlLiteral(fixtures.tenant.positiveId)}::uuid,${sqlLiteral(fixtures.tenant.positiveNo)},'OUT-TENANT-POS',${sqlLiteral(fixtures.tenant.customerId)}::uuid,DATE '2026-07-01',100.00,40.00,'USD','PART_SETTLED',TIMESTAMPTZ '2026-07-01 01:00:00+00',TIMESTAMPTZ '2026-07-02 01:00:00+00'); COMMIT;`);}
 function fullSalesRows(schema){
  const q=quoteIdentifier(schema),ids={md_customer:fixtures.tenant.customerId,md_product_category:restoreFixture.productCategoryId,md_unit:restoreFixture.unitId,md_product:restoreFixture.productId,md_warehouse:restoreFixture.warehouseId,sales_out:restoreFixture.salesOutId,sales_out_line:restoreFixture.salesOutLineId,ar_receivable:fixtures.tenant.positiveId,sales_return:restoreFixture.salesReturnId,sales_return_line:restoreFixture.salesReturnLineId,sales_return_finance_allocation:restoreFixture.allocationId};
  return sqlJson(upgradeDatabase,`SELECT jsonb_build_object(${Object.entries(ids).map(([table,id])=>`${sqlLiteral(table)},(SELECT to_jsonb(t) FROM ${q}.${quoteIdentifier(table)} t WHERE id=${sqlLiteral(id)}::uuid)`).join(',')})::text`);
 }

 return Object.freeze({scope,async run(backend){
  assert(plan.redisEmptyReceipt?.keyCount===0&&/^[a-f0-9]{64}$/.test(plan.redisEmptyReceipt?.id), "owned Redis DBSIZE must be zero before backend startup");
  setupTenants();
  seedRestoreBase();
  seedRestoreFixture();
  const semanticBeforeBackup = restoreSemanticSnapshot(tenantSchema);
  const importBatchesBeforeBackup = importBatchSnapshot(tenantSchema);
  assert(
    semanticBeforeBackup.factCounts.headers === 1
      && semanticBeforeBackup.factCounts.lines === 1
      && semanticBeforeBackup.factCounts.allocations === 1,
    "non-empty sales return restore fixture was not created",
    semanticBeforeBackup.factCounts
  );
  assert(semanticBeforeBackup.returnHeader?.totalAmount === "70.00", "A142 audited return total must be 70.00");
  assert(semanticBeforeBackup.returnHeader?.status === "AUDITED", "restore fixture header must be audited", semanticBeforeBackup.returnHeader);
  assert(semanticBeforeBackup.returnHeader?.currency === "USD", "restore fixture must prove USD preservation", semanticBeforeBackup.returnHeader);
  assert(semanticBeforeBackup.receivable?.returnOffsetAmount === "60.00", "restore fixture AR offset mismatch", semanticBeforeBackup.receivable);
  assert(semanticBeforeBackup.allocation?.offsetAmount === "60.00", "restore fixture allocation offset mismatch", semanticBeforeBackup.allocation);
  assert(semanticBeforeBackup.allocation?.pendingRefundAmount === "10.00", "restore fixture pending refund mismatch", semanticBeforeBackup.allocation);
  assert(
    importBatchesBeforeBackup.length === 2
      && importBatchesBeforeBackup.some((row) => row.status === "VALIDATED")
      && importBatchesBeforeBackup.some((row) => row.status === "COMMITTED"),
    "import batch restore fixtures were not created",
    importBatchesBeforeBackup
  );


    assertAuthority();
    const sessionHandle = await manual.acquire({backend,tenantCode,tenantId,backupName:null,requestAllowlist:plan.manualScope.requestAllowlist});
    const session = await apiRequest(backend.baseUrl, sessionHandle, "/api/system/session");
    assertAuthority();
    assert(session.data?.authenticated===true&&session.data?.user?.username==="admin"&&session.data?.user?.roleCode==="ADMIN"&&session.data?.tenant?.id===tenantId, "manual session must match exact owned tenant/admin public identity");
    assert(session.status === 200 && session.data?.tenant?.code === tenantCode, `isolated tenant session failed: ${session.text}`);

    const backupResponse = await apiRequest(
      backend.baseUrl,
      sessionHandle,
      "/api/system/account-sets/current/backups",
      { method: "POST", timeoutMs: 120_000 }
    );
    assert(backupResponse.status === 200 && backupResponse.data?.ok === true, `formal backup API failed ${backupResponse.status}: ${backupResponse.text}`);
    const formalBackup = backupResponse.data?.backup;
    assert(formalBackup?.id && formalBackup?.backupName && formalBackup?.backupSchemaName, `formal backup response incomplete: ${backupResponse.text}`);
    assert(Number(formalBackup.tableCount) === latestTopology.managedTables, "formal backup did not copy the frozen latest managed catalog", formalBackup);
    assert(/^[0-9a-f-]{36}$/i.test(String(formalBackup.id)), "formal backup id is not a UUID", formalBackup);
    quoteIdentifier(String(formalBackup.backupSchemaName));
    assertBackupReceipt(formalBackup);
    await manual.allowOwnedRestore({backupName:formalBackup.backupName,backupId:formalBackup.id});

    const semanticInBackup = restoreSemanticSnapshot(String(formalBackup.backupSchemaName));
    assert(same(semanticInBackup, semanticBeforeBackup), "formal backup semantic summary differs from tenant before mutation", {
      tenantDigest: digest(semanticBeforeBackup),
      backupDigest: digest(semanticInBackup)
    });
    const backupShape = shapeSnapshot(String(formalBackup.backupSchemaName), false);
    assert(backupShape.rows === 1 && backupShape.constraints === 0, "formal backup return table shape mismatch", backupShape);
    const importBatchesInBackup = importBatchSnapshot(String(formalBackup.backupSchemaName));
    assert(same(importBatchesInBackup, importBatchesBeforeBackup), "formal backup changed import batch facts", {
      tenant: importBatchesBeforeBackup,
      backup: importBatchesInBackup
    });
    const importBackupShape = importBatchShape(String(formalBackup.backupSchemaName), false);
    assert(importBackupShape.rows === 2 && importBackupShape.constraints === 0, "formal backup import batch shape mismatch", importBackupShape);

    const exactRowsBefore = fullSalesRows(tenantSchema);
    const exactRowsBackup = fullSalesRows(formalBackup.backupSchemaName);
    assert(same(exactRowsBefore, exactRowsBackup), "A142 complete header/line/allocation/master/source rows must match native backup");
    const exactImportsBefore = fullImportRows(tenantSchema);
    assert(same(exactImportsBefore,fullImportRows(formalBackup.backupSchemaName)), "A142 complete import rows must match native backup");
    const mutated = mutateRestoreFixture();
    const mutatedImportBatches = importBatchSnapshot(tenantSchema);
    assert(!same(mutated, semanticInBackup), "tenant mutation did not change restore semantics");
    assert(
      mutated.factCounts.headers === 0
        && mutated.factCounts.lines === 0
        && mutated.factCounts.allocations === 0,
      "tenant mutation did not destroy all return facts",
      mutated.factCounts
    );
    assert(mutated.receivable?.returnOffsetAmount === "0.00", "tenant mutation did not clear AR return offset", mutated.receivable);
    assert(mutatedImportBatches.length === 0, "tenant mutation did not remove import batches", mutatedImportBatches);

    restoreStartedAt = sqlJson(upgradeDatabase, "SELECT to_jsonb(clock_timestamp())::text");
    const restoreResponse = await apiRequest(
      backend.baseUrl,
      sessionHandle,
      `/api/system/account-sets/current/backups/${encodeURIComponent(formalBackup.backupName)}/restore`,
      { method: "POST", timeoutMs: 120_000 }
    );
    assert(restoreResponse.status === 200 && restoreResponse.data?.ok === true, `formal restore API failed ${restoreResponse.status}: ${restoreResponse.text}`);
    const semanticAfterRestore = restoreSemanticSnapshot(tenantSchema);
    const importBatchesAfterRestore = importBatchSnapshot(tenantSchema);
    assert(same(semanticAfterRestore, semanticInBackup), "formal restore API did not exactly restore A142 semantic summary", {
      restoredDigest: digest(semanticAfterRestore),
      backupDigest: digest(semanticInBackup)
    });
    assert(same(fullSalesRows(tenantSchema), exactRowsBackup), "A142 complete business rows must restore exactly");
    assertImportDelta(exactImportsBefore, fullImportRows(tenantSchema), [restoreFixture.unsubmittedImportBatchId]);
    const restoredUnsubmitted = importBatchesAfterRestore.find((row) => row.id === restoreFixture.unsubmittedImportBatchId);
    const restoredCommitted = importBatchesAfterRestore.find((row) => row.id === restoreFixture.committedImportBatchId);
    assert(
      restoredUnsubmitted?.status === "EXPIRED"
        && same(restoredUnsubmitted.payload, [])
        && restoredUnsubmitted.payloadCleared === true
        && Number(restoredUnsubmitted.version) === 1,
      "restore did not expire and clear the unsubmitted import batch",
      restoredUnsubmitted
    );
    assert(
      restoredCommitted?.status === "COMMITTED"
        && same(restoredCommitted.payload, [])
        && restoredCommitted.payloadCleared === true
        && Number(restoredCommitted.version) === 0,
      "restore changed the committed import result",
      restoredCommitted
    );
    const restoreMetadata = sqlJson(upgradeDatabase, `
      SELECT jsonb_build_object(
        'restoredAtSet', restored_at IS NOT NULL,
        'restoredAt', restored_at, 'restoredBy', restored_by::text,
        'expectedActor', (SELECT id::text FROM public.sys_user WHERE username='admin'),
        'serverNow', clock_timestamp(), 'accountSetId', account_set_id::text,
        'restoredBySet', restored_by IS NOT NULL,
        'backupName', backup_name,
        'backupSchema', backup_schema_name,
        'tableCount', table_count,
        'rowCount', row_count
      )::text
      FROM public.sys_account_set_backup
      WHERE id = ${sqlLiteral(formalBackup.id)}::uuid
    `);
    assert(restoreMetadata?.restoredAtSet === true && restoreMetadata?.restoredBySet === true, "formal restore metadata was not updated", restoreMetadata);
    assert(restoreMetadata?.backupName === formalBackup.backupName && restoreMetadata?.backupSchema === formalBackup.backupSchemaName, "formal restore metadata identity mismatch", restoreMetadata);
    assertRestoreTrace(restoreMetadata, formalBackup);
    result.restoreApi = {
      backupStatus: backupResponse.status,
      restoreStatus: restoreResponse.status,
      backupId: formalBackup.id,
      backupName: formalBackup.backupName,
      backupSchema: formalBackup.backupSchemaName,
      tableCount: Number(formalBackup.tableCount),
      rowCount: Number(formalBackup.rowCount),
      beforeDigest: digest(semanticBeforeBackup),
      backupDigest: digest(semanticInBackup),
      mutatedDigest: digest(mutated),
      restoredDigest: digest(semanticAfterRestore),
      exactSemanticBackup: true,
      exactSemanticRestore: true,
      importBatches: {
        beforeBackup: importBatchesBeforeBackup,
        inBackup: importBatchesInBackup,
        afterRestore: importBatchesAfterRestore,
        unsubmittedExpired: true,
        committedPreserved: true
      },
      facts: semanticAfterRestore,
      mutation: {
        factCounts: mutated.factCounts,
        returnOffsetAmount: mutated.receivable?.returnOffsetAmount,
        sourceTotalAmount: mutated.source?.totalAmount
      },
      metadata: restoreMetadata
    };
  result.ok=true;return result;
 }});
}
