import assert from 'node:assert/strict';
import path from 'node:path';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {caseScope,sqlLiteral as literal,sqlIdentifier as identifier,frozenSql,completedResponse,manualActorSnapshot,assertManualActorUnchanged,assertRestoreActorTime,assertCompleteCurrentHistory} from './migration-case-support.mjs';
import {captureLegacyBackupProof,inspectLegacyBackups,prepareLegacyBackupAllowlist,applyLegacyBackupCompatibility} from './helpers/legacy-backup-material-return-compatibility.mjs';
export const a151Scope=runId=>caseScope('A151',runId);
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


export function snapshotA151Related(sql,schema) {
 const q=identifier(schema);const tables=['inv_stock_txn','inv_stock_balance','production_material_issue','production_material_issue_line'];
 return Object.fromEntries(tables.map(table=>[table,sql(`SET TIME ZONE 'UTC'; SELECT to_jsonb(t)::text FROM ${q}.${table} t ORDER BY to_jsonb(t)::text COLLATE "C";`).split(/\r?\n/).filter(Boolean)]));
}
export async function runA151NativeRestore(owner) {
 const scope=a151Scope(owner.runId),{token,database:upgradeDatabase,tenantId,tenantCode,tenantSchema,backupId,backupName,backupSchema,customerCode}=scope;
 assert.equal(owner.plan.task,'A151');assert.equal(owner.plan.databases[0],upgradeDatabase);
 const psql=(db,statement)=>{assert.equal(db,upgradeDatabase);return frozenSql(owner,db,statement);};
 const json=(db,statement)=>JSON.parse(psql(db,statement)),scalar=(db,statement)=>psql(db,statement).split(/\r?\n/).at(-1);
 const backupProofPath=path.join(owner.evidenceRoot,'a151-legacy-backup-proof.json'),backupCompatibilityPendingPath=path.join(owner.evidenceRoot,'a151-material-return-pending.json'),backupCompatibilityReceiptPath=path.join(owner.evidenceRoot,'a151-material-return-receipt.json');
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


 await owner.createDatabase(upgradeDatabase);
 // Necessary original historical-backup construction only; no history/TEMP/repeat/fresh assertion suite.
 await owner.historicalMigrate(upgradeDatabase,107);
 seedUpgradeFixture();
 const compatibilitySql=statement=>psql(upgradeDatabase,statement);
 const sourceProof=captureLegacyBackupProof({sql:compatibilitySql,database:upgradeDatabase,ownedDatabases:new Set([upgradeDatabase]),backupIds:[backupId],expectedVersion:'107',runId:token,sourceScript:'scripts/a151-native-case.mjs',filePath:backupProofPath});
 await owner.startBackend(upgradeDatabase,'current');await owner.stopBackend();
  await assertCompleteCurrentHistory(compatibilitySql,'A151');
  const initializedAdmin=await owner.initializeManualAdmin();
  await owner.assertRedisEmpty();
 assert.equal(owner.processesClosed(),true,'compatibility requires all exact owned processes physically closed');
 const compatibilityProofs=[sourceProof],compatibilityState=inspectLegacyBackups({sql:compatibilitySql,backupIds:[backupId]});
 const compatibilityManifest=prepareLegacyBackupAllowlist({state:compatibilityState,proofs:compatibilityProofs,backupIds:[backupId],authorization:{kind:'run-owned-fixture',runId:token,backupIds:[backupId]}});
 const compatibilityOptions={sql:compatibilitySql,manifest:compatibilityManifest,proofs:compatibilityProofs,pendingPath:backupCompatibilityPendingPath,receiptPath:backupCompatibilityReceiptPath,maintenanceWindow:true};
 const compatibilityReceipt=applyLegacyBackupCompatibility(compatibilityOptions);
 assert.equal(compatibilityReceipt.ok,true,'historical backup compatibility repair must succeed');assert.equal(compatibilityReceipt.changed,true,'proven historical backup must receive its first compatibility repair');assert.equal(compatibilityReceipt.manifestSha256,compatibilityManifest.sha256,'compatibility receipt must bind the explicitly authorized manifest');
 const compatibilityRepeat=applyLegacyBackupCompatibility({...compatibilityOptions,receipt:compatibilityReceipt});
 assert.equal(compatibilityRepeat.ok,true,'recorded compatibility repeat must succeed');assert.equal(compatibilityRepeat.changed,false,'recorded compatibility repeat must be unchanged');assert.equal(compatibilityRepeat.manifestSha256,compatibilityReceipt.manifestSha256);assert.deepEqual(compatibilityRepeat.after,compatibilityReceipt.after,'repeat compatibility must preserve the exact recorded post-repair state');
 assertScrapShape(upgradeDatabase,backupSchema,true);
 assert.equal(scalar(upgradeDatabase,`SELECT count(*) FROM ${identifier(backupSchema)}.production_material_scrap`),'0','historical backup header shell must be empty');
 assert.equal(scalar(upgradeDatabase,`SELECT count(*) FROM ${identifier(backupSchema)}.production_material_scrap_line`),'0','historical backup line shell must be empty');
 const customerBefore=psql(upgradeDatabase,`SELECT to_jsonb(t)::text FROM ${identifier(tenantSchema)}.md_customer t WHERE code=${literal(customerCode)};`);
 const customerBackup=psql(upgradeDatabase,`SELECT to_jsonb(t)::text FROM ${identifier(backupSchema)}.md_customer t WHERE code=${literal(customerCode)};`);
 assert(customerBefore);assert.equal(customerBackup,customerBefore,'historical customer full row must be exact');
 const relatedBefore=snapshotA151Related(compatibilitySql,tenantSchema),relatedBackup=snapshotA151Related(compatibilitySql,backupSchema);
 assert.deepEqual(relatedBackup,relatedBefore,'stock and source facts must match historical backup');
 psql(upgradeDatabase,`DELETE FROM ${identifier(tenantSchema)}.md_customer WHERE code=${literal(customerCode)}`);
 assert.equal(scalar(upgradeDatabase,`SELECT count(*) FROM ${identifier(tenantSchema)}.md_customer WHERE code=${literal(customerCode)}`),'0','tenant mutation must remove historical customer before restore');
 const actorPin=manualActorSnapshot(compatibilitySql,scope,initializedAdmin);
 const backend=await owner.startBackend(upgradeDatabase,'restore');
 const handle=await owner.manualProvider.acquire({backend,tenantCode,tenantId,backupName});
 const api=async(path,options)=>completedResponse(await owner.manualProvider.request(handle,path,options));
 const session=await api('/api/system/session',{method:'GET'});assert.equal(session.status,200);assert.equal(session.data?.authenticated,true);assert.equal(session.data?.tenant?.code,tenantCode);assert.equal(session.data?.tenant?.id,tenantId);
 const actor=assertManualActorUnchanged(compatibilitySql,scope,initializedAdmin,actorPin,session.data);
 const beforeRestore=scalar(upgradeDatabase,'SELECT clock_timestamp()::text');
 const restore=await api(`/api/system/account-sets/current/backups/${encodeURIComponent(backupName)}/restore`,{method:'POST',timeoutMs:120000});
 assert.equal(restore.status,200,'historical backup restore failed');assert.equal(restore.data?.ok,true,'historical backup restore did not report success');
 assert.equal(scalar(upgradeDatabase,`SELECT name FROM ${identifier(tenantSchema)}.md_customer WHERE code=${literal(customerCode)}`),'A151 historical customer','historical backup must restore pre-V108 business data');
 assert.equal(scalar(upgradeDatabase,`SELECT count(*) FROM ${identifier(tenantSchema)}.production_material_scrap`),'0','historical restore must preserve empty V108 header semantics');
 assert.equal(scalar(upgradeDatabase,`SELECT count(*) FROM ${identifier(tenantSchema)}.production_material_scrap_line`),'0','historical restore must preserve empty V108 line semantics');
 assertScrapShape(upgradeDatabase,tenantSchema);
 const customerAfter=psql(upgradeDatabase,`SELECT to_jsonb(t)::text FROM ${identifier(tenantSchema)}.md_customer t WHERE code=${literal(customerCode)};`);assert.equal(customerAfter,customerBackup,'restored customer every column must match original backup');
 const relatedAfter=snapshotA151Related(compatibilitySql,tenantSchema);assert.deepEqual(relatedAfter,relatedBackup,'restored stock/source rows must match full historical backup rows');
 assertManualActorUnchanged(compatibilitySql,scope,initializedAdmin,actorPin);
 const actorTime=assertRestoreActorTime(compatibilitySql,{backupId,tenantId,actor,beforeRestore});
 assert.equal(scalar(upgradeDatabase,`SELECT table_count FROM public.sys_account_set_backup WHERE id=${literal(backupId)}::uuid`),'82','original historical backup metadata count must remain82');
 assert.equal(scalar(upgradeDatabase,'SELECT count(*) FROM public.sys_tenant_managed_table'),'92');
 assert.equal(createHash('sha256').update(readFileSync(sourceProof.filePath)).digest('hex'),sourceProof.sha256,'historical source proof must remain unchanged');
 return {task:'A151',ordinal:134,ok:true,status:restore.status,restoredCustomer:customerCode,scrapRows:0,backupMetadataTableCount:82,targetManagedTables:92,sourceProof:{filePath:sourceProof.filePath,sha256:sourceProof.sha256},compatibilityManifestSha256:compatibilityManifest.sha256,compatibilityReceipt,repeatUnchanged:true,customerBefore,customerBackup,customerAfter,relatedBefore,relatedBackup,relatedAfter,actorTime,historicalAssertionsRerun:0,TEMPMatrixRerun:0,F061:true,F058:'limited_trial',fullGate:0};
}
