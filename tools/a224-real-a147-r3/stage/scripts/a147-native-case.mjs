import assert from 'node:assert/strict';
import {caseScope, sqlLiteral as literal, sqlIdentifier as identifier, frozenSql, completedResponse, manualActorSnapshot, assertManualActorUnchanged, assertRestoreActorTime,assertCompleteCurrentHistory} from './migration-case-support.mjs';
import {createA147Progress} from './helpers/a147-public-diagnostics.mjs';
export const a147Scope = runId => caseScope('A147',runId);
export function fullA147Snapshot(sql,schema,scope) {
  const q=identifier(schema), {restoreFixture:r,fixture:f,tenantId}=scope;
  const select=(table,where,order)=>sql(`SET TIME ZONE 'UTC'; SELECT to_jsonb(t)::text FROM ${q}.${table} t WHERE ${where} ORDER BY ${order};`).split(/\r?\n/).filter(Boolean);
  return {trace:select('inv_stock_txn',`source_bill_id=${literal(r.headerId)}::uuid`,'occurred_at,id'),
    header:select('other_stock_in',`id=${literal(r.headerId)}::uuid`,'id'),
    lines:select('other_stock_in_line',`bill_id=${literal(r.headerId)}::uuid`,'line_no,id'),
    balance:select('inv_stock_balance',`account_set_id=${literal(tenantId)}::uuid AND product_id=${literal(f.productId)}::uuid AND warehouse_id=${literal(f.warehouseId)}::uuid`,'account_set_id,product_id,warehouse_id')};
}
export function assertA147CompleteFixture(snapshot,scope) {
  assert.deepEqual(Object.fromEntries(Object.entries(snapshot).map(([k,v])=>[k,v.length])),{trace:3,header:1,lines:1,balance:1},'A147 full rows must be nonempty');
  const rows=snapshot.trace.map(JSON.parse), r=scope.restoreFixture;
  assert.deepEqual(rows.map(x=>[x.id,x.posting_action,Number(x.qty_delta),Number(x.qty_on_hand_after),x.reversal_of_txn_id,x.trace_quality]),[
    [r.firstAuditTxnId,'AUDIT',7,7,null,'EXACT'],[r.reverseTxnId,'REVERSE',-7,0,r.firstAuditTxnId,'EXACT'],[r.secondAuditTxnId,'AUDIT',7,7,null,'EXACT']]);
  for(const x of rows) {assert.equal(x.account_set_id,scope.tenantId);assert.equal(x.source_bill_id,r.headerId);assert.equal(x.source_bill_line_id,r.lineId);assert.equal(x.source_bill_no,r.billNo);assert.equal(x.source_bill_date,'2026-07-14');assert.equal(x.product_id,scope.fixture.productId);assert.equal(x.warehouse_id,scope.fixture.warehouseId);assert.ok(x.occurred_at);assert.ok(Object.hasOwn(x,'amount'));}
  const b=JSON.parse(snapshot.balance[0]);assert.deepEqual([Number(b.qty_on_hand),Number(b.qty_available),Number(b.qty_reserved)],[7,7,0]);
  assert.equal(JSON.parse(snapshot.header[0]).status,'AUDITED');assert.equal(Number(JSON.parse(snapshot.lines[0]).qty),7);
}
export async function runA147NativeRestore(owner, {onProgress} = {}) {
  const scope=a147Scope(owner.runId), {token,database,tenantSchema,tenantId,tenantCode,fixture,restoreFixture}=scope;
  const progress=createA147Progress(owner.runId,onProgress);
  assert.equal(owner.plan.task,'A147');assert.equal(owner.plan.databases[0],database);
  const psql=statement=>frozenSql(owner,database,statement), psqlDatabase=(db,statement)=>{assert.equal(db,database);return psql(statement);};
  const scalar=statement=>psql(statement).split(/\r?\n/).at(-1),scalarDatabase=(db,statement)=>psqlDatabase(db,statement).split(/\r?\n/).at(-1);
function assertColumns(schema, databaseName = database) {
  const count = Number(scalarDatabase(databaseName, `
    SELECT count(*)
    FROM information_schema.columns
    WHERE table_schema = ${literal(schema)}
      AND table_name = 'inv_stock_txn'
      AND column_name IN (
        'source_bill_no', 'source_bill_date', 'posting_action',
        'qty_on_hand_after', 'trace_quality', 'reversal_of_txn_id'
      )
  `));
  assert.equal(count, 6, `${schema}.inv_stock_txn must expose all V106 trace columns`);
}

function assertIndexes(schema, requireStableNames = true, databaseName = database) {
  const predicate = requireStableNames
    ? `indexname IN (
        'idx_inv_stock_txn_scope_business_time',
        'idx_inv_stock_txn_exact_source',
        'idx_inv_stock_txn_reversal',
        'idx_inv_stock_txn_exact_posting_fact'
      )`
    : `(indexdef LIKE '%(account_set_id, source_bill_date DESC, occurred_at DESC, id DESC)%'
        OR indexdef LIKE '%(account_set_id, source_bill_type, source_bill_id, source_bill_line_id)%'
        OR indexdef LIKE '%(account_set_id, reversal_of_txn_id)%reversal_of_txn_id IS NOT NULL%'
        OR indexdef LIKE '%(account_set_id, source_bill_type, source_bill_id, source_bill_line_id, posting_action, txn_type)%trace_quality%EXACT%')`;
  const count = Number(scalarDatabase(databaseName, `
    SELECT count(*)
    FROM pg_indexes
    WHERE schemaname = ${literal(schema)}
      AND tablename = 'inv_stock_txn'
      AND ${predicate}
  `));
  assert.equal(count, 4, `${schema}.inv_stock_txn must expose all V106 indexes`);
  assertExactPostingIndex(schema, databaseName);
}

function assertExactPostingIndex(schema, databaseName = database) {
  assert.equal(scalarDatabase(databaseName, `
    SELECT count(*)
    FROM pg_indexes
    WHERE schemaname = ${literal(schema)}
      AND tablename = 'inv_stock_txn'
      AND indexdef LIKE '%(account_set_id, source_bill_type, source_bill_id, source_bill_line_id, posting_action, txn_type)%trace_quality%EXACT%'
  `), "1", `${schema} must expose exactly one exact posting fact index`);
  assert.equal(scalarDatabase(databaseName, `
    SELECT bool_or(indexdef LIKE 'CREATE UNIQUE INDEX%')
    FROM pg_indexes
    WHERE schemaname = ${literal(schema)}
      AND tablename = 'inv_stock_txn'
      AND indexdef LIKE '%(account_set_id, source_bill_type, source_bill_id, source_bill_line_id, posting_action, txn_type)%trace_quality%EXACT%'
  `), "f", `${schema} exact posting fact index must allow audit/reverse/re-audit history`);
  assert.equal(scalarDatabase(databaseName, `
    SELECT count(*)
    FROM pg_indexes
    WHERE schemaname = ${literal(schema)}
      AND tablename = 'inv_stock_txn'
      AND indexname = 'uq_inv_stock_txn_exact_posting_fact'
  `), "0", `${schema} must not retain the published unique exact-fact index`);
}

function insertAccountSet(id, code, schema) {
  psql(`
    INSERT INTO public.sys_account_set (
      id, code, name, environment, database_name, schema_name,
      attachment_prefix, redis_key_prefix, accounting_period, business_period,
      enabled, initialized
    ) VALUES (
      ${literal(id)}::uuid, ${literal(code)}, ${literal(code)}, 'A147 regression',
      ${literal(database)}, ${literal(schema)}, ${literal(`account-sets/${code}`)},
      ${literal(code)}, '2026-07', '2026-07', TRUE, TRUE
    );
    SELECT public.jdy_sync_tenant_schema(${literal(schema)}, TRUE);
  `);
}

function seedRestoreCycle() {
  const q = identifier(tenantSchema);
  psql(`
    INSERT INTO ${q}.other_stock_in (id, bill_no, bill_date, status, total_amount)
    VALUES (
      ${literal(restoreFixture.headerId)}::uuid,
      ${literal(restoreFixture.billNo)}, DATE '2026-07-14', 'AUDITED', 7
    );
    INSERT INTO ${q}.other_stock_in_line (
      id, bill_id, line_no, product_id, warehouse_id, qty, unit_price, amount
    ) VALUES (
      ${literal(restoreFixture.lineId)}::uuid,
      ${literal(restoreFixture.headerId)}::uuid, 1,
      ${literal(fixture.productId)}::uuid,
      ${literal(fixture.warehouseId)}::uuid, 7, 1, 7
    );
    INSERT INTO ${q}.inv_stock_balance (
      account_set_id, product_id, warehouse_id, qty_on_hand, qty_available, qty_reserved
    ) VALUES (
      ${literal(tenantId)}::uuid,
      ${literal(fixture.productId)}::uuid,
      ${literal(fixture.warehouseId)}::uuid, 7, 7, 0
    ) ON CONFLICT (account_set_id, product_id, warehouse_id) DO UPDATE
      SET qty_on_hand = 7, qty_available = 7, qty_reserved = 0;
    INSERT INTO ${q}.inv_stock_txn (
      id, account_set_id, txn_type, product_id, warehouse_id, qty_delta,
      source_bill_type, source_bill_id, source_bill_line_id,
      source_bill_no, source_bill_date, posting_action,
      qty_on_hand_after, trace_quality, reversal_of_txn_id, amount, occurred_at
    ) VALUES
      (
        ${literal(restoreFixture.firstAuditTxnId)}::uuid,
        ${literal(tenantId)}::uuid, 'OTHER_STOCK_IN',
        ${literal(fixture.productId)}::uuid, ${literal(fixture.warehouseId)}::uuid, 7,
        'OTHER_STOCK_IN', ${literal(restoreFixture.headerId)}::uuid,
        ${literal(restoreFixture.lineId)}::uuid, ${literal(restoreFixture.billNo)},
        DATE '2026-07-14', 'AUDIT', 7, 'EXACT', NULL, 0,
        TIMESTAMPTZ '2026-07-14 01:00:00+00'
      ),
      (
        ${literal(restoreFixture.reverseTxnId)}::uuid,
        ${literal(tenantId)}::uuid, 'OTHER_STOCK_IN_REVERSE',
        ${literal(fixture.productId)}::uuid, ${literal(fixture.warehouseId)}::uuid, -7,
        'OTHER_STOCK_IN', ${literal(restoreFixture.headerId)}::uuid,
        ${literal(restoreFixture.lineId)}::uuid, ${literal(restoreFixture.billNo)},
        DATE '2026-07-14', 'REVERSE', 0, 'EXACT',
        ${literal(restoreFixture.firstAuditTxnId)}::uuid, 0,
        TIMESTAMPTZ '2026-07-14 01:00:01+00'
      ),
      (
        ${literal(restoreFixture.secondAuditTxnId)}::uuid,
        ${literal(tenantId)}::uuid, 'OTHER_STOCK_IN',
        ${literal(fixture.productId)}::uuid, ${literal(fixture.warehouseId)}::uuid, 7,
        'OTHER_STOCK_IN', ${literal(restoreFixture.headerId)}::uuid,
        ${literal(restoreFixture.lineId)}::uuid, ${literal(restoreFixture.billNo)},
        DATE '2026-07-14', 'AUDIT', 7, 'EXACT', NULL, 0,
        TIMESTAMPTZ '2026-07-14 01:00:02+00'
      );
  `);
}

function traceSnapshot(schema) {
  const q = identifier(schema);
  return psql(`
    SELECT concat_ws('|', id::text, source_bill_type, source_bill_id::text,
      source_bill_line_id::text, source_bill_no, source_bill_date::text,
      posting_action, qty_delta::text, qty_on_hand_after::text,
      COALESCE(reversal_of_txn_id::text, 'NULL'), trace_quality)
    FROM ${q}.inv_stock_txn
    WHERE source_bill_id = ${literal(restoreFixture.headerId)}::uuid
    ORDER BY occurred_at, id
  `).split(/\r?\n/).filter(Boolean);
}


  await progress('CREATE_DATABASE');
  await owner.createDatabase(database);
  await progress('CURRENT_MIGRATIONS');
  await owner.startBackend(database,'current');await owner.stopBackend();
  await assertCompleteCurrentHistory(psql,'A147');
  await progress('INITIALIZE_ACTOR');
  const initializedAdmin=await owner.initializeManualAdmin();
  await owner.assertRedisEmpty();
  await progress('SEED_TENANT');
  insertAccountSet(tenantId,tenantCode,tenantSchema);
  const q=identifier(tenantSchema);
  psql(`BEGIN;
    INSERT INTO ${q}.md_product_category(id,code,name,enabled,audit_status) VALUES(${literal(fixture.categoryId)}::uuid,${literal(fixture.productCode+'-C')},'A147 category',TRUE,'AUDITED');
    INSERT INTO ${q}.md_unit(id,code,name,enabled,audit_status) VALUES(${literal(fixture.unitId)}::uuid,${literal(fixture.productCode+'-U')},${literal('A147 unit '+token)},TRUE,'AUDITED');
    INSERT INTO ${q}.md_warehouse(id,code,name,enabled,audit_status) VALUES(${literal(fixture.warehouseId)}::uuid,${literal(fixture.warehouseCode)},'A147 warehouse',TRUE,'AUDITED');
    INSERT INTO ${q}.md_product(id,code,name,unit,category,product_category_id,unit_id,enabled,audit_status) VALUES(${literal(fixture.productId)}::uuid,${literal(fixture.productCode)},'A147 product',${literal(fixture.productCode+'-U')},'A147 category',${literal(fixture.categoryId)}::uuid,${literal(fixture.unitId)}::uuid,TRUE,'AUDITED');
    INSERT INTO public.sys_user_account_set(user_id,account_set_id,role_code,is_default,enabled) SELECT id,${literal(tenantId)}::uuid,'ADMIN',FALSE,TRUE FROM public.sys_user WHERE username='admin';
    COMMIT;`);
  seedRestoreCycle();
  const traceBeforeBackup=traceSnapshot(tenantSchema);
  await progress('CHECK_TRACE_BEFORE',{projection:traceBeforeBackup});
  assert.equal(traceBeforeBackup.length,3,'non-empty audit/reverse/re-audit restore fixture must be created');
  assert(traceBeforeBackup[1].includes(`|REVERSE|-7.0000|0.0000|${restoreFixture.firstAuditTxnId}|EXACT`),'restore fixture must preserve reversal identity and post-quantity');
  const fullBefore=fullA147Snapshot(psql,tenantSchema,scope);
  await progress('CHECK_FULL_BEFORE',{snapshot:fullBefore});
  assertA147CompleteFixture(fullBefore,scope);
  await progress('CHECK_ACTOR_BEFORE');
  const actorPin=manualActorSnapshot(psql,scope,initializedAdmin);
  await progress('LOGIN_SESSION');
  const backend=await owner.startBackend(database,'restore');
  const handle=await owner.manualProvider.acquire({backend,tenantCode,tenantId,backupName:null});
  const api=async(path,options)=>completedResponse(await owner.manualProvider.request(handle,path,options));
  const session=await api('/api/system/session',{method:'GET'});
  await progress('CHECK_SESSION');
  assert.equal(session.status,200,'isolated tenant session failed');assert.equal(session.data?.tenant?.code,tenantCode,'isolated backend selected the wrong tenant');
  assert.equal(session.data?.authenticated,true);assert.equal(session.data?.tenant?.id,tenantId);
  const actor=assertManualActorUnchanged(psql,scope,initializedAdmin,actorPin,session.data);
  await progress('CREATE_BACKUP');
  const backupResponse=await api('/api/system/account-sets/current/backups',{method:'POST',timeoutMs:120000});
  await progress('CHECK_BACKUP_RESPONSE');
  assert.equal(backupResponse.status,200,'formal backup API failed');assert.equal(backupResponse.data?.ok,true,'formal backup API did not report success');
  const formalBackup=backupResponse.data?.backup;
  assert(formalBackup?.id&&formalBackup?.backupName&&formalBackup?.backupSchemaName,'formal backup response incomplete');
  identifier(formalBackup.backupSchemaName);assert(Number(formalBackup.tableCount)>0,'formal backup must copy managed tenant tables');
  const registration=JSON.parse(psql(`SELECT to_jsonb(b)::text FROM public.sys_account_set_backup b WHERE id=${literal(formalBackup.id)}::uuid AND account_set_id=${literal(tenantId)}::uuid;`));
  await progress('CHECK_BACKUP_REGISTRATION');
  assert.equal(registration.backup_name,formalBackup.backupName);assert.equal(registration.backup_schema_name,formalBackup.backupSchemaName);
  assert.equal(Number(formalBackup.tableCount),92,'current native backup must contain the current 92-table catalog');
  await owner.manualProvider.allowOwnedRestore({backupName:formalBackup.backupName,backupId:formalBackup.id});
  await progress('CHECK_BACKUP_COLUMNS');
  assertColumns(formalBackup.backupSchemaName);
  const traceInBackup=traceSnapshot(formalBackup.backupSchemaName);
  await progress('CHECK_BACKUP_TRACE',{projection:traceInBackup});
  assert.deepEqual(traceInBackup,traceBeforeBackup,'formal backup must preserve exact trace history byte-for-byte');
  const fullBackup=fullA147Snapshot(psql,formalBackup.backupSchemaName,scope);
  await progress('CHECK_BACKUP_FULL',{snapshot:fullBackup});
  assert.deepEqual(fullBackup,fullBefore,'A147 backup must preserve every trace/balance/header/line column');
  await progress('DELETE_OWNED_FIXTURE',{snapshot:fullBackup});
  psql(`BEGIN;DELETE FROM ${q}.inv_stock_txn WHERE source_bill_id=${literal(restoreFixture.headerId)}::uuid;DELETE FROM ${q}.other_stock_in WHERE id=${literal(restoreFixture.headerId)}::uuid;DELETE FROM ${q}.inv_stock_balance WHERE account_set_id=${literal(tenantId)}::uuid AND product_id=${literal(fixture.productId)}::uuid AND warehouse_id=${literal(fixture.warehouseId)}::uuid;COMMIT;`);
  const traceAfterMutation=traceSnapshot(tenantSchema);
  await progress('CHECK_MUTATED_TRACE',{projection:traceAfterMutation});
  assert.deepEqual(traceAfterMutation,[],'tenant mutation must remove the restore-cycle trace facts');
  const fullAfterMutation=fullA147Snapshot(psql,tenantSchema,scope);
  await progress('CHECK_MUTATED_FULL',{snapshot:fullAfterMutation});
  assert.deepEqual(fullAfterMutation,{trace:[],header:[],lines:[],balance:[]},'owned mutation must remove all four fixture relations');
  await progress('RESTORE_BACKUP');
  const beforeRestore=scalar("SELECT clock_timestamp()::text");
  const restoreResponse=await api(`/api/system/account-sets/current/backups/${encodeURIComponent(formalBackup.backupName)}/restore`,{method:'POST',timeoutMs:120000});
  await progress('CHECK_RESTORE_RESPONSE');
  assert.equal(restoreResponse.status,200,'formal restore API failed');assert.equal(restoreResponse.data?.ok,true,'formal restore API did not report success');
  const traceAfterRestore=traceSnapshot(tenantSchema);
  await progress('CHECK_RESTORED_TRACE',{projection:traceAfterRestore});
  assert.deepEqual(traceAfterRestore,traceInBackup,'formal restore must exactly recover audit/reverse/re-audit trace semantics');
  const fullAfter=fullA147Snapshot(psql,tenantSchema,scope);
  await progress('CHECK_RESTORED_FULL',{snapshot:fullAfter});
  assert.deepEqual(fullAfter,fullBackup,'A147 restore must preserve every full row and balance');assertA147CompleteFixture(fullAfter,scope);
  await progress('CHECK_RESTORED_INDEXES');
  assertIndexes(tenantSchema,false);
  await progress('CHECK_RESTORE_METADATA');
  assert.equal(scalar(`SELECT count(*) FROM public.sys_account_set_backup WHERE id=${literal(formalBackup.id)}::uuid AND restored_at IS NOT NULL AND restored_by IS NOT NULL`),'1','formal restore metadata must record actor and timestamp');
  await progress('CHECK_ACTOR_AFTER');
  assertManualActorUnchanged(psql,scope,initializedAdmin,actorPin);
  await progress('CHECK_ACTOR_TIME');
  const actorTime=assertRestoreActorTime(psql,{backupId:formalBackup.id,tenantId,actor,beforeRestore});
  await progress('COMPLETE');
  return {task:'A147',ordinal:129,ok:true,formalBackup,traceBeforeBackup,traceInBackup,traceAfterRestore,fullBefore,fullBackup,fullAfter,actorTime,historicalAssertionsRerun:0,fullGate:0};
}
