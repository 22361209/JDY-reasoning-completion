// Extracted current-native slice only; original SHA and every assert are in ASSERTION-MAP.json.
import {createHash} from 'node:crypto';
import {caseIdentity, canonical, same, digest, sqlLiteral, quoteIdentifier, assertImportDelta} from './case-common.mjs';
export function createA143Case(plan,native,manual) {
 const scope=caseIdentity('A143',plan.runId),{tenantId,tenantCode,tenantSchema,otherTenantId,otherTenantCode,otherTenantSchema,database:upgradeDatabase,token,upperToken}=scope;
 let serial=0,restoreStartedAt=null,frozenActor=null;
 const uuid=()=>scope.id(`fixture-${++serial}`);
 const result={task:'A143',ordinal:124,ok:false,businessPass:false,assertions:[],restoreApi:{},tenantIsolation:{}};
 const latestTopology={managedTables:92};
 function assert(condition,message,details){if(!condition)throw Object.assign(new Error(message),{code:'A143_ASSERTION_FAILED'});result.assertions.push({message,details});}
 function psql(database,statement){
  assert(database===upgradeDatabase,'case SQL database must be its sole run-bound database');
  native.registerFrozenStatement({owner:'A143',privateOwnerCapability:plan.privateOwnerCapability,statement,sha256:digest(statement)});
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
const unsubmittedStatuses=["VALIDATED","INVALID","STALE","FAILED"];
const batchIds=Object.fromEntries([...unsubmittedStatuses,"COMMITTED","EXPIRED","OTHER_VALIDATED"].map(status=>[status,uuid()]));
function backupShape(database, schema) {
  const schemaValue = sqlLiteral(schema);
  return sqlJson(database, `
    SELECT jsonb_build_object(
      'schema', ${schemaValue},
      'baseTables', (
        SELECT count(*) FROM pg_class relation
        JOIN pg_namespace namespace ON namespace.oid = relation.relnamespace
        WHERE namespace.nspname = ${schemaValue} AND relation.relkind IN ('r', 'p')
      ),
      'managedTables', (
        SELECT count(*) FROM public.sys_tenant_managed_table managed
        WHERE to_regclass(format('%I.%I', ${schemaValue}, managed.table_name)) IS NOT NULL
      ),
      'constraints', (
        SELECT count(*) FROM pg_constraint constraint_row
        JOIN pg_class relation ON relation.oid = constraint_row.conrelid
        JOIN pg_namespace namespace ON namespace.oid = relation.relnamespace
        WHERE namespace.nspname = ${schemaValue}
      ),
      'importRows', (SELECT count(*) FROM ${quoteIdentifier(schema)}.md_import_batch),
      'importColumns', (
        SELECT count(*) FROM information_schema.columns
        WHERE table_schema = ${schemaValue} AND table_name = 'md_import_batch'
      )
    )::text
  `);
}

function importPayload(code, hasError = false) {
  return [{
    rowNo: 3,
    payload: { code, name: `${code}-NAME` },
    errors: hasError ? [{ rowNo: 3, field: "code", code: "A143_TEST", message: "fixture", value: code }] : []
  }];
}

function insertBatchSql({ id, accountSetId, accountSetCode, status, code }) {
  const invalid = ["INVALID", "STALE", "FAILED"].includes(status);
  const committed = status === "COMMITTED";
  const expired = status === "EXPIRED";
  const cleared = committed || expired;
  const payload = cleared ? [] : importPayload(code, invalid);
  const validRows = invalid ? 0 : 1;
  const errorRows = invalid ? 1 : 0;
  return `
    INSERT INTO md_import_batch (
      id, account_set_id, account_set_code, created_by, created_by_username,
      import_type, template_version, original_file_name, file_sha256, file_size_bytes,
      status, total_rows, valid_rows, error_rows, committed_rows, rows_payload,
      failure_reason, created_at, expires_at, committed_at, payload_cleared_at, updated_at, version
    )
    SELECT
      ${sqlLiteral(id)}::uuid,
      ${sqlLiteral(accountSetId)}::uuid,
      ${sqlLiteral(accountSetCode)},
      admin.id,
      admin.username,
      'customer', 1, ${sqlLiteral(`${code}.xlsx`)}, repeat(${sqlLiteral(code.slice(-1).toLowerCase() || "a")}, 64), 1024,
      ${sqlLiteral(status)}, 1, ${validRows}, ${errorRows}, ${committed ? 1 : 0},
      ${sqlLiteral(JSON.stringify(payload))}::jsonb,
      ${status === "FAILED" ? sqlLiteral("A143 fixture failure") : "NULL"},
      now() - interval '1 minute', now() + interval '29 minutes',
      ${committed ? "now()" : "NULL"},
      ${cleared ? "now()" : "NULL"},
      now(), 0
    FROM public.sys_user admin
    WHERE admin.username = 'admin';
  `;
}

function seedImportBatches() {
  const tenant = quoteIdentifier(tenantSchema);
  const other = quoteIdentifier(otherTenantSchema);
  const tenantRows = [
    ...unsubmittedStatuses.map((status) => ({
      id: batchIds[status], accountSetId: tenantId, accountSetCode: tenantCode, status, code: `A143-${status}-${upperToken}`
    })),
    { id: batchIds.COMMITTED, accountSetId: tenantId, accountSetCode: tenantCode, status: "COMMITTED", code: `A143-COMMITTED-${upperToken}` },
    { id: batchIds.EXPIRED, accountSetId: tenantId, accountSetCode: tenantCode, status: "EXPIRED", code: `A143-EXPIRED-${upperToken}` }
  ];
  const tenantSql = tenantRows.map(insertBatchSql).join("\n").replaceAll("INSERT INTO md_import_batch", `INSERT INTO ${tenant}.md_import_batch`);
  const otherSql = insertBatchSql({
    id: batchIds.OTHER_VALIDATED,
    accountSetId: otherTenantId,
    accountSetCode: otherTenantCode,
    status: "VALIDATED",
    code: `A143-OTHER-${upperToken}`
  }).replaceAll("INSERT INTO md_import_batch", `INSERT INTO ${other}.md_import_batch`);
  psql(upgradeDatabase, `BEGIN; ${tenantSql} ${otherSql} COMMIT;`);
}

function batchSnapshot(schema) {
  return sqlJson(upgradeDatabase, `
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'id', id::text,
      'accountSetId', account_set_id::text,
      'accountSetCode', account_set_code,
      'status', status,
      'totalRows', total_rows,
      'validRows', valid_rows,
      'errorRows', error_rows,
      'committedRows', committed_rows,
      'payload', rows_payload,
      'failureReason', failure_reason,
      'committedAtSet', committed_at IS NOT NULL,
      'payloadCleared', payload_cleared_at IS NOT NULL,
      'version', version
    ) ORDER BY id), '[]'::jsonb)::text
    FROM ${quoteIdentifier(schema)}.md_import_batch
  `);
}


 function setupTenants(){
  const tenants="A143"==='A143'?[[tenantId,tenantCode,tenantSchema],[otherTenantId,otherTenantCode,otherTenantSchema]]:[[tenantId,tenantCode,tenantSchema]];
  const statements=tenants.map(([id,code,schema])=>`INSERT INTO public.sys_account_set(id,code,name,environment,database_name,schema_name,attachment_prefix,redis_key_prefix,accounting_period,business_period,enabled,initialized) VALUES (${sqlLiteral(id)}::uuid,${sqlLiteral(code)},${sqlLiteral("A143"+' current native tenant')},${sqlLiteral("A143"+' regression')},${sqlLiteral(upgradeDatabase)},${sqlLiteral(schema)},${sqlLiteral('account-sets/'+code)},${sqlLiteral(code)},'2026-07','2026-07',TRUE,TRUE); SELECT public.jdy_sync_tenant_schema(${sqlLiteral(schema)},TRUE);`).join('\n');
  psql(upgradeDatabase,`BEGIN; ${statements} INSERT INTO public.sys_user_account_set(user_id,account_set_id,role_code,is_default,enabled) SELECT id,${sqlLiteral(tenantId)}::uuid,'ADMIN',FALSE,TRUE FROM public.sys_user WHERE username='admin'; COMMIT;`);
  const state=sqlJson(upgradeDatabase,`SELECT jsonb_build_object('head',(SELECT version FROM public.flyway_schema_history WHERE success ORDER BY installed_rank DESC LIMIT 1),'managed',(SELECT count(*) FROM public.sys_tenant_managed_table),'grant',(SELECT count(*) FROM public.sys_user_account_set s JOIN public.sys_user u ON u.id=s.user_id WHERE u.username='admin' AND s.account_set_id=${sqlLiteral(tenantId)}::uuid AND s.role_code='ADMIN' AND s.enabled),'imports',(SELECT count(*) FROM ${quoteIdentifier(tenantSchema)}.md_import_batch))::text`);
  assert(state?.head==='131'&&state?.managed===92&&state?.grant===1&&state?.imports===0,'current V131 / 92 tables / exact owned admin grant / initially empty imports');
 }

 return Object.freeze({scope,async run(backend){
  assert(plan.redisEmptyReceipt?.keyCount===0&&/^[a-f0-9]{64}$/.test(plan.redisEmptyReceipt?.id), "owned Redis DBSIZE must be zero before backend startup");
  setupTenants();
  seedImportBatches();
  const batchesBeforeBackup = batchSnapshot(tenantSchema);
  const otherTenantBefore = batchSnapshot(otherTenantSchema);
  const publicBefore = batchSnapshot("public");
  assert(batchesBeforeBackup.length === 6, "tenant A must contain six restore-state fixtures", batchesBeforeBackup);
  assert(otherTenantBefore.length === 1 && otherTenantBefore[0].status === "VALIDATED", "tenant B isolation fixture missing", otherTenantBefore);
  assert(publicBefore.length === 0, "public must not receive tenant import fixtures", publicBefore);



    assertAuthority();
    const sessionHandle = await manual.acquire({backend,tenantCode,tenantId,backupName:null,requestAllowlist:plan.manualScope.requestAllowlist});
    const session = await apiRequest(backend.baseUrl, sessionHandle, "/api/system/session");
    assertAuthority();
    assert(session.data?.authenticated===true&&session.data?.user?.username==="admin"&&session.data?.user?.roleCode==="ADMIN"&&session.data?.tenant?.id===tenantId, "manual session must match exact owned tenant/admin public identity");
    assert(session.status === 200 && session.data?.tenant?.code === tenantCode, "isolated backend session must route tenant A", session.data);
    const exactImportsBefore = fullImportRows(tenantSchema);
    const exactOtherBefore = fullImportRows(otherTenantSchema);
    const exactPublicBefore = fullImportRows("public");
    const initialization = await apiRequest(backend.baseUrl, sessionHandle, "/api/system/account-sets/current/initialize", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ clearBusinessData: false }),
      timeoutMs: 120_000
    });
    assert(initialization.status === 200 && initialization.data?.ok === true,
      "upgraded existing tenant must initialize without clearing business data", initialization.data);
    assert(same(batchSnapshot(tenantSchema), batchesBeforeBackup)
      && same(batchSnapshot(otherTenantSchema), otherTenantBefore)
      && same(batchSnapshot("public"), publicBefore),
      "existing tenant initialization must preserve import batches in all three schemas");
    assert(same(fullImportRows(tenantSchema),exactImportsBefore)&&same(fullImportRows(otherTenantSchema),exactOtherBefore)&&same(fullImportRows("public"),exactPublicBefore), "A143 initialize(false) must preserve every column in A/B/public");
    result.restoreApi.initializationPreservedData = true;
    const backupResponse = await apiRequest(
      backend.baseUrl,
      sessionHandle,
      "/api/system/account-sets/current/backups",
      { method: "POST", timeoutMs: 120_000 }
    );
    assert(backupResponse.status === 200 && backupResponse.data?.ok === true, `formal backup API failed: ${backupResponse.text}`);
    const formalBackup = backupResponse.data?.backup;
    assert(formalBackup?.backupName && formalBackup?.backupSchemaName, "formal backup response incomplete", formalBackup);
    assert(Number(formalBackup.tableCount) === latestTopology.managedTables, "formal backup must copy all current managed tables", formalBackup);
    quoteIdentifier(String(formalBackup.backupSchemaName));
    assertBackupReceipt(formalBackup);
    await manual.allowOwnedRestore({backupName:formalBackup.backupName,backupId:formalBackup.id});
    const formalBackupShape = backupShape(upgradeDatabase, String(formalBackup.backupSchemaName));
    assert(
      Number(formalBackupShape.baseTables) === latestTopology.managedTables
        && Number(formalBackupShape.managedTables) === latestTopology.managedTables
        && Number(formalBackupShape.constraints) === 0
        && Number(formalBackupShape.importRows) === 6,
      "formal backup must be a complete data-only snapshot of the frozen latest managed catalog",
      formalBackupShape
    );
    const batchesInBackup = batchSnapshot(String(formalBackup.backupSchemaName));
    assert(same(batchesInBackup, batchesBeforeBackup), "formal backup must preserve pre-restore import batch facts");

    assert(same(fullImportRows(formalBackup.backupSchemaName),exactImportsBefore), "A143 backup must copy six complete import rows");
    psql(upgradeDatabase, `DELETE FROM ${quoteIdentifier(tenantSchema)}.md_import_batch WHERE id IN (${Object.entries(batchIds).filter(([key])=>key!=="OTHER_VALIDATED").map(([,id])=>sqlLiteral(id)+"::uuid").join(",")})`);
    assert(batchSnapshot(tenantSchema).length === 0, "tenant mutation must remove all import batches before restore");
    restoreStartedAt = sqlJson(upgradeDatabase, "SELECT to_jsonb(clock_timestamp())::text");
    const restoreResponse = await apiRequest(
      backend.baseUrl,
      sessionHandle,
      `/api/system/account-sets/current/backups/${encodeURIComponent(formalBackup.backupName)}/restore`,
      { method: "POST", timeoutMs: 120_000 }
    );
    assert(restoreResponse.status === 200 && restoreResponse.data?.ok === true, `formal restore API failed: ${restoreResponse.text}`);
    const batchesAfterRestore = batchSnapshot(tenantSchema);
    assert(batchesAfterRestore.length === 6, "formal restore must restore all six batch summaries", batchesAfterRestore);
    for (const status of unsubmittedStatuses) {
      const restored = batchesAfterRestore.find((row) => row.id === batchIds[status]);
      assert(
        restored?.status === "EXPIRED"
          && same(restored.payload, [])
          && restored.committedRows === 0
          && restored.committedAtSet === false
          && restored.payloadCleared === true
          && Number(restored.version) === 1,
        `restore must expire and clear ${status} batch`,
        restored
      );
    }
    const restoredCommitted = batchesAfterRestore.find((row) => row.id === batchIds.COMMITTED);
    assert(
      restoredCommitted?.status === "COMMITTED"
        && same(restoredCommitted.payload, [])
        && restoredCommitted.committedRows === 1
        && restoredCommitted.committedAtSet === true
        && restoredCommitted.payloadCleared === true
        && Number(restoredCommitted.version) === 0,
      "restore must preserve COMMITTED result",
      restoredCommitted
    );
    const restoredExpired = batchesAfterRestore.find((row) => row.id === batchIds.EXPIRED);
    assert(
      restoredExpired?.status === "EXPIRED"
        && same(restoredExpired.payload, [])
        && restoredExpired.payloadCleared === true
        && Number(restoredExpired.version) === 0,
      "restore must preserve already EXPIRED result without replay mutation",
      restoredExpired
    );

    assertImportDelta(exactImportsBefore, fullImportRows(tenantSchema), unsubmittedStatuses.map(status=>batchIds[status]));
    assert(same(fullImportRows(otherTenantSchema),exactOtherBefore)&&same(fullImportRows("public"),exactPublicBefore), "A143 restore must preserve complete B/public rows");
    const otherTenantAfter = batchSnapshot(otherTenantSchema);
    const publicAfter = batchSnapshot("public");
    assert(same(otherTenantAfter, otherTenantBefore), "tenant A backup/restore must not mutate tenant B batches");
    assert(same(publicAfter, publicBefore), "tenant A backup/restore must not write public batches");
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
    assert(restoreMetadata?.restoredAtSet === true && restoreMetadata?.restoredBySet === true, "restore metadata must record actor and time", restoreMetadata);
    assertRestoreTrace(restoreMetadata, formalBackup);
    result.restoreApi = {
      ...result.restoreApi,
      backupStatus: backupResponse.status,
      restoreStatus: restoreResponse.status,
      backupId: formalBackup.id,
      backupName: formalBackup.backupName,
      backupSchema: formalBackup.backupSchemaName,
      tableCount: Number(formalBackup.tableCount),
      rowCount: Number(formalBackup.rowCount),
      shape: formalBackupShape,
      beforeDigest: digest(batchesBeforeBackup),
      backupDigest: digest(batchesInBackup),
      restoredDigest: digest(batchesAfterRestore),
      unsubmittedExpired: unsubmittedStatuses,
      committedPreserved: true,
      expiredPreserved: true,
      batchesAfterRestore,
      metadata: restoreMetadata
    };
    result.tenantIsolation = {
      otherTenantBefore,
      otherTenantAfter,
      publicBefore,
      publicAfter,
      isolated: true
    };
  result.ok=true;return result;
 }});
}
