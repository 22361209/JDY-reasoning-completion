import assert from 'node:assert/strict';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {currentMigrationHead,assertPublishedMigrationHistory} from './helpers/current-migration-head.mjs';
import {createHash} from 'node:crypto';
export const sha256=x=>createHash('sha256').update(x).digest('hex');
export const canonical=x=>JSON.stringify(x,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a.localeCompare(b))):v);
export const sqlLiteral=x=>`'${String(x).replaceAll("'","''")}'`;
export function sqlIdentifier(x){assert.match(x,/^[a-z][a-z0-9_]{0,62}$/);return `"${x}"`;}
export function caseScope(task,runId){
 assert(['A147','A151'].includes(task));assert.match(runId,/^[a-f0-9]{12}$/);
 const uuid=label=>{const s=sha256(`${task}:${runId}:${label}`).slice(0,32);return `${s.slice(0,8)}-${s.slice(8,12)}-4${s.slice(13,16)}-a${s.slice(17,20)}-${s.slice(20)}`;};
 const code=`${task}-MIG-${runId.toUpperCase()}`,prefix=task.toLowerCase();
 return {task,token:runId,database:`jdy_${prefix}_mig_${runId}`,tenantSchema:`tenant_${prefix}_mig_${runId}`,tenantCode:code,tenantId:uuid('tenantId'),backupId:uuid('backupId'),backupSchema:`bk_${prefix}_mig_${runId}`,backupName:task==='A151'?`BK-A151-${runId.toUpperCase()}`:null,customerCode:`A151-C-${runId.toUpperCase()}`,
 fixture:{categoryId:uuid('categoryId'),unitId:uuid('unitId'),productId:uuid('productId'),warehouseId:uuid('warehouseId'),productCode:`A147-P-${runId.toUpperCase()}`,warehouseCode:`A147-W-${runId.toUpperCase()}`},
 restoreFixture:{headerId:uuid('headerId'),lineId:uuid('lineId'),firstAuditTxnId:uuid('firstAuditTxnId'),reverseTxnId:uuid('reverseTxnId'),secondAuditTxnId:uuid('secondAuditTxnId'),billNo:`QTRK-A147-BR-${runId.toUpperCase()}`}};
}
export function frozenSql(owner,database,statement){
 owner.active();assert.equal(database,owner.plan.databases[0]);assert.equal(owner.runId,owner.plan.runId);
 owner.registerFrozenStatement({owner:owner.plan.task,privateOwnerCapability:owner.plan.privateOwnerCapability,statement,sha256:sha256(statement)});
 try{return owner.sqlSync(database,statement).trim();}catch(error){owner.sqlOutcomeUnknown=true;throw error;}
}
export function completedResponse(response){assert.equal(response?.bodyFinished,true,'native response body must complete before assertion or next mutation');assert.equal(typeof response.status,'number');return response;}
export function assertRestoreActorTime(sql,{backupId,tenantId,actor,beforeRestore}){
 const result=JSON.parse(sql(`SELECT jsonb_build_object('backupId',id,'tenantId',account_set_id,'actor',restored_by,'at',restored_at,'withinWindow',restored_at>=${sqlLiteral(beforeRestore)}::timestamptz AND restored_at<=clock_timestamp())::text FROM public.sys_account_set_backup WHERE id=${sqlLiteral(backupId)}::uuid;`));
 assert.equal(result.backupId,backupId);assert.equal(result.tenantId,tenantId);assert.equal(result.actor,actor);assert.equal(result.withinWindow,true);assert.ok(Number.isFinite(Date.parse(result.at)));return result;
}

export function manualActorSnapshot(sql,scope,initialized){
 assert.equal(initialized?.username,'admin');assert.equal(initialized?.initializations,1);assert.match(initialized.userId,/^[0-9a-f-]{36}$/);
 const rows=JSON.parse(sql(`SELECT COALESCE(jsonb_agg(q),'[]'::jsonb)::text FROM (SELECT u.id::text AS "userId",u.username,u.enabled,r.id::text AS "roleId",r.code AS "roleCode",r.enabled AS "roleEnabled",g.account_set_id::text AS "accountSetId",g.role_code AS "grantRole",g.enabled AS "grantEnabled",a.code AS "accountSetCode",a.schema_name AS "accountSetSchema",a.enabled AS "accountSetEnabled" FROM public.sys_user u JOIN public.sys_user_role ur ON ur.user_id=u.id JOIN public.sys_role r ON r.id=ur.role_id JOIN public.sys_user_account_set g ON g.user_id=u.id JOIN public.sys_account_set a ON a.id=g.account_set_id WHERE u.id=${sqlLiteral(initialized.userId)}::uuid AND u.username='admin' AND r.code='ADMIN' AND a.id=${sqlLiteral(scope.tenantId)}::uuid) q /* manual-actor-pin */;`));
 assert.equal(rows.length,1,'exact initialized admin with one ADMIN role/tenant grant required');const a=rows[0];
 assert.equal(a.userId,initialized.userId);assert.equal(a.username,'admin');assert.equal(a.enabled,true);assert.match(a.roleId,/^[0-9a-f-]{36}$/);assert.equal(a.roleCode,'ADMIN');assert.equal(a.roleEnabled,true);assert.equal(a.accountSetId,scope.tenantId);assert.equal(a.accountSetCode,scope.tenantCode);assert.equal(a.accountSetSchema,scope.tenantSchema);assert.equal(a.accountSetEnabled,true);assert.equal(a.grantRole,'ADMIN');assert.equal(a.grantEnabled,true);return Object.freeze(a);
}
export function assertManualActorUnchanged(sql,scope,initialized,pin,session){
 assert.deepEqual(manualActorSnapshot(sql,scope,initialized),pin,'initialized admin/role/tenant grant changed');
 if(session){assert.equal(session.authenticated,true);assert.equal(session.user?.username,pin.username);assert.equal(session.user?.roleCode,pin.roleCode);assert.equal(session.tenant?.id,pin.accountSetId);assert.equal(session.tenant?.code,pin.accountSetCode);}
 return pin.userId;
}

export async function assertCompleteCurrentHistory(sql,task){
 const dir=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../backend/src/main/resources/db/migration'),head=await currentMigrationHead(dir);
 const rows=JSON.parse(sql(`SELECT COALESCE(jsonb_agg(jsonb_build_object('version',version,'script',script,'type',type,'checksum',checksum,'success',success) ORDER BY installed_rank),'[]'::jsonb)::text FROM public.flyway_schema_history WHERE version IS NOT NULL /* complete-current-history */;`));
 assert(rows.every(row=>row.success===true&&row.type===(row.script.startsWith('db.migration.')?'JDBC':'SQL')),'latest history must contain successful SQL and Java migrations with exact types');
 assert.equal(JSON.stringify(rows.map(row=>row.script)),JSON.stringify(head.sourceScripts),'current migration history must equal the complete SQL and Java source set');assert.equal(rows.at(-1)?.version,head.version);assert.equal(rows.at(-1)?.script,head.script);assertPublishedMigrationHistory(rows,task+' current migration history');return {head:head.version,script:head.script,rows:rows.length};
}
