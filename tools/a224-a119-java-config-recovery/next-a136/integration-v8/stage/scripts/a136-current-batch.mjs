import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createA136OriginalClauses} from './a136-original-clauses.mjs';
import {createA136FixedProxyPhases} from './helpers/a136-fixed-proxy-phases.mjs';
const hash = x => createHash('sha256').update(JSON.stringify(x)).digest('hex');
const ids = [
 'A136-CURRENT-USER-AUDIT-REVERSE','A136-CURRENT-USER-RENAME-IMMUTABILITY','A136-CURRENT-WRITE-DENIED-ONCE','A136-CURRENT-SYSTEM-RETRY',
 'A136-CURRENT-RESTART-ACTOR-PERSISTENCE','A136-CURRENT-SCOPE-LIST-CSV-PARITY','A136-CURRENT-DETAIL-SCOPE-404','A136-CURRENT-BACKUP-RESTORE-AUDIT-PRESERVATION','A136-CURRENT-NO-SECRET-MARKERS'];
export const currentCaseMap = {
 caseMapId:'A136-NEW-CURRENT-ACTOR-RESTART-01', provenance:'NEW_CURRENT_DESIGN_NOT_HISTORICAL_IDS',
 phaseOrder:['actor-write','restart-read'], phases:[{id:'actor-write',caseIds:ids.slice(0,4)},{id:'restart-read',caseIds:ids.slice(4)}],
 excluded:['V96','V97','historical-Flyway-repeat','wrong-login-api-401','same-password-rejection','same-password-hash-equality','own-change','denied-reset-api-403','audit-known-password-scan','anonymous-parity-tied-to-rejected-login'],
 pendingOriginalClauses:["wrong-login-api-401-anonymous-log", "same-password-400-private-row-unchanged-and-failed-log", "login-rename-two-user-snapshots", "own-change-200-user-log-and-no-password-leak", "denied-reset-403-exact-security-log", "known-three-password-scan", "anonymous-list-csv-and-operator-labels"],
 sources:[{path:'scripts/a136-operation-log-actor-regression.mjs',assertions:'runLifecycleActions; rename immutable actor; WRITE_DENIED; AUTO_RETRY_NOTIFICATION; scope permissions/detail; queryListAndCsv; backup restore logs; forbidden field markers'}]
};
export const currentCaseMapSha256 = hash(currentCaseMap);
const lit = s => "'"+String(s).replaceAll("'","''")+"'";
const ident = s => {assert(/^(public|tenant_[a-z0-9_]+)$/.test(s)); return '"'+s+'"';};
export function parseCsv(text) {
  const source = text.replace(/^\uFEFF/, "");
  const records = [];
  let record = [];
  let field = "";
  let quoted = false;
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (quoted) {
      if (char === '"' && source[index + 1] === '"') {
        field += '"';
        index += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        field += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === ",") {
      record.push(field);
      field = "";
    } else if (char === "\n") {
      record.push(field.replace(/\r$/, ""));
      if (record.some((value) => value !== "")) {
        records.push(record);
      }
      record = [];
      field = "";
    } else {
      field += char;
    }
  }
  if (field || record.length) {
    record.push(field.replace(/\r$/, ""));
    records.push(record);
  }
  const [headers = [], ...rows] = records;
  return rows.map((values) => Object.fromEntries(headers.map((header, index) => [header, values[index] ?? ""])));
}


export const csvFieldMapping = {
  id: "日志ID",
  operatedAt: "操作时间",
  module: "模块",
  action: "动作",
  actorType: "主体类型",
  actorUsername: "操作人账号",
  actorDisplayName: "操作时姓名",
  operator: "操作人",
  accountSetId: "账套ID",
  accountSetCode: "账套编码",
  accountSetName: "账套名称",
  targetType: "对象类型",
  targetId: "对象ID",
  targetNo: "业务单号",
  status: "状态",
  reason: "失败原因",
  beforeState: "操作前状态",
  afterState: "操作后状态"
};
export function csvComparable(value) {
  return value && typeof value === "object" ? JSON.stringify(value) : String(value ?? "");
}

const projection = `id::text AS "id", module_code AS "moduleCode", target_type AS "targetType", target_id::text AS "targetId", action_code AS "actionCode", actor_type AS "actorType", operated_by::text AS "operatedBy", actor_username AS "actorUsername", actor_display_name AS "actorDisplayName", target_no AS "targetNo", account_set_code AS "accountSetCode", success, before_state AS "beforeState", after_state AS "afterState"`;
// Owner provides transport, SQL, and observation primitives, never caller case handlers.
// manualProvider.session waits for human authentication; this module never reads a credential.
export async function runA136CurrentBatch({owner,target,caseMap=currentCaseMap,caseMapSha256,fixture,manualProvider,mode='ACTUAL',originalClauses=false}) {
 assert(['ACTUAL','SIMULATED'].includes(mode)); assert.equal(caseMapSha256,currentCaseMapSha256); assert.equal(hash(caseMap),currentCaseMapSha256);
 assert.equal(fixture.ownerRunId,target.runId); assert(fixture.startedAt && fixture.actor?.userId && fixture.lifecycle?.length===2);
 assert.equal(fixture.actor.accountSetCode,fixture.currentScopeCode); assert.equal(fixture.admin.accountSetCode,fixture.currentScopeCode);
 const report={mode,scope:'CURRENT_NINE_CASES_ONLY',originalScriptPass:false,fullPass:false,originalCoverageComplete:false,pendingOriginalClauses:caseMap.pendingOriginalClauses.map(id=>({id,status:'PENDING_MANUAL_OR_SECRET_BOUNDARY'})),caseMapId:caseMap.caseMapId,caseMapSha256,caseReceipts:[],excluded:caseMap.excluded.map(id=>({id,status:'NOT_EXECUTED'})),phases:[]};
 const original=originalClauses?createA136OriginalClauses({owner,manualProvider,fixture,enabled:true}):null;
 report.originalClauseReceipts=[];
 const phases=createA136FixedProxyPhases({target,selectedPhaseScope:{...caseMap,caseMapSha256},...Object.fromEntries(['observeProxy','observeBackend','observeFixedPort','observeClients','observeRequests'].map(k=>[k,owner[k].bind(owner)]))});
 const sessions=new Map(), kept=new Map(); let currentPhase;
 const session=async role=>{if(!sessions.has(role)){assert(manualProvider?.session,'A136_MANUAL_SESSION_PROVIDER_REQUIRED'); const value=await manualProvider.session({role,phaseId:currentPhase,apiOrigin:target.apiOrigin,mode}); assert(value?.ready===true && value.phaseId===currentPhase && value.apiOrigin===target.apiOrigin,'A136_MANUAL_SESSION_PENDING'); sessions.set(role,value.handle);}return sessions.get(role);};
 const request=async(role,url,options={})=>owner.request({phaseId:currentPhase,sessionHandle:role==='anonymous'?null:await session(role),url,...options});
 const rows=async(schema,where)=>{const result=await owner.sqlJson(`SELECT COALESCE(json_agg(q),'[]'::json) FROM (SELECT ${projection} FROM ${ident(schema)}.sys_operation_log WHERE ${where} ORDER BY operated_at,id) q`);assert(Array.isArray(result));return result;};
 const actor=(r,a)=>{assert.equal(r.actorType,'USER');assert.equal(r.operatedBy,a.userId);assert.equal(r.actorUsername,a.username);assert.equal(r.actorDisplayName,a.displayName);};
 const one=async(schema,where)=>{const r=await rows(schema,where);assert.equal(r.length,1);return r[0];};
 const since=`operated_at >= ${lit(fixture.startedAt)}::timestamptz`;
 const status=(r,n)=>{assert.equal(r.status,n);assert(r.bodyFinished===true,'A136_RESPONSE_BODY_UNPROVEN');return r.data;};
 const cases={
 [ids[0]]:async()=>{let evidence=[];for(const f of fixture.lifecycle){assert.equal(f.ownerRunId,target.runId);const base='/api/stock-counts/'+encodeURIComponent(f.billNo);const mutation=async()=>{const d=status(await request(f.role,base),200).document;assert.equal(d.id,f.billId);assert.equal(d.expectedAccountSetId,f.accountSetId);assert(/^\d+$/.test(d.version));return {documentId:d.id,version:d.version,expectedAccountSetId:d.expectedAccountSetId};};const identity=await mutation();const p=status(await request(f.role,base+'/recount-preview',{method:'POST',body:identity}),200);assert.equal(p.lines.length,1);status(await request(f.role,base+'/recount',{method:'POST',body:{...identity,lines:p.lines.map(l=>({lineId:l.lineId,candidate:l.candidate,countedQty:'0'}))}}),200);const a=status(await request(f.role,base+'/audit',{method:'POST',body:await mutation()}),200);assert.equal(a.status,'AUDITED');assert.equal(Number(a.gainCount),0);assert.equal(Number(a.lossCount),0);assert.equal(status(await request(f.role,base+'/reverse',{method:'POST',body:await mutation()}),200).status,'DRAFT');const logs=await rows(f.schema,`target_id=${lit(f.billId)}::uuid AND action_code IN ('AUDIT','REVERSE') AND ${since}`);assert.deepEqual(logs.map(r=>r.actionCode),['AUDIT','REVERSE']);logs.forEach(r=>{actor(r,f.actor);assert.equal(r.targetNo,f.billNo);assert.equal(r.accountSetCode,f.accountSetCode);assert.equal(r.success,true);});evidence.push(...logs); }kept.set('lifecycle',evidence);return evidence;},
 [ids[1]]:async()=>{const a=fixture.actor;status(await request('ADMIN','/api/system/managed-users/'+encodeURIComponent(a.username),{method:'PUT',body:{username:a.username,displayName:fixture.renamedDisplayName,roleCode:'WAREHOUSE',enabled:true,accountSetCodes:[a.accountSetCode],defaultAccountSetCode:a.accountSetCode}}),200);for(const f of fixture.lifecycle){const old=kept.get('lifecycle').filter(r=>r.accountSetCode===f.accountSetCode);const now=await rows(f.schema,`id IN (${old.map(r=>lit(r.id)+'::uuid').join(',')})`);assert.deepEqual(now,old);}return {immutableLogIds:kept.get('lifecycle').map(r=>r.id),displayName:fixture.renamedDisplayName};},
 [ids[2]]:async()=>{const snapshot=async()=>{const schema=ident(fixture.currentSchema??'public');const tables=['ar_receivable','ar_receipt','ar_receipt_fund_line','ar_receipt_allocation','inv_stock_balance','inv_stock_txn'];return owner.sqlJson('SELECT jsonb_build_object('+tables.map(t=>lit(t)+",COALESCE((SELECT jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text) FROM "+schema+'.'+t+" t),'[]'::jsonb)").join(',')+')');};const before=await snapshot();status(await request('WAREHOUSE','/api/finance/receivables/'+encodeURIComponent(fixture.actor.username)+'/receipt',{method:'POST',body:{date:'2026-07-13',amount:1}}),403);assert.deepEqual(await snapshot(),before,'A136_DENIED_BUSINESS_WRITE');const r=await one('public',`module_code='SECURITY' AND action_code='WRITE_DENIED' AND target_type='http_endpoint' AND target_id IS NULL AND target_no='POST /api/finance/receivables/{billNo}/receipt' AND success=FALSE AND ${since}`);assert.equal(r.moduleCode,'SECURITY');assert.equal(r.targetType,'http_endpoint');assert.equal(r.targetId,null);actor(r,{...fixture.actor,displayName:fixture.renamedDisplayName});assert.equal(r.accountSetCode,fixture.currentScopeCode);kept.set('current',r);return r;},
 [ids[3]]:async()=>{assert(fixture.notificationId && fixture.notificationOwnerRunId===target.runId);let r;for(let attempt=0;attempt<26;attempt++){const found=await rows('public',`action_code='AUTO_RETRY_NOTIFICATION' AND target_id=${lit(fixture.notificationId)}::uuid AND ${since}`);assert(found.length<=1);if(found.length===1){r=found[0];break;}if(attempt<25)await new Promise(resolve=>setTimeout(resolve,1000));}assert(r,'A136_SYSTEM_RETRY_TIMEOUT');assert.equal(r.actorType,'SYSTEM');for(const k of ['operatedBy','actorUsername','actorDisplayName'])assert.equal(r[k],null);assert.equal(r.accountSetCode,'platform');assert.equal(r.targetNo,fixture.notificationId);assert.equal(await owner.sqlScalar(`SELECT status FROM public.sys_notification_outbox WHERE id=${lit(fixture.notificationId)}::uuid`),'SENT');kept.set('system',r);return r;},
 [ids[4]]:async()=>{for(const f of fixture.lifecycle){const before=kept.get('lifecycle').filter(r=>r.accountSetCode===f.accountSetCode);assert.deepEqual(await rows(f.schema,`id IN (${before.map(r=>lit(r.id)+'::uuid').join(',')})`),before);}return {persistedIds:kept.get('lifecycle').map(r=>r.id)};},
 [ids[5]]:async()=>{const e=[];for(const scope of ['current','platform','historical']){const rowId=scope==='current'?kept.get('current').id:scope==='platform'?kept.get('system').id:fixture.historicalRowId;assert(rowId);for(const role of ['anonymous','WAREHOUSE','FINANCE','ADMIN']){const expected=role==='anonymous'?401:role==='WAREHOUSE'?403:role==='FINANCE'&&scope!=='current'?403:200;const q=new URLSearchParams({scope,keyword:rowId,page:'1',pageSize:'1'});const list=await request(role,'/api/lists/operation-log-list?'+q);const csv=await request(role,'/api/lists/operation-log-list/export.csv?'+q);status(list,expected);status(csv,expected);if(expected===200){assert.equal(list.data.rows.length,1);assert.equal(list.data.rows[0].id,rowId);assert.equal(typeof csv.text,'string');const csvRows=parseCsv(csv.text);assert.equal(csvRows.length,1);for(const [key,label] of Object.entries(csvFieldMapping))assert.equal(csvRows[0][label]??'',csvComparable(list.data.rows[0][key]),'A136_CSV_FIELD_PARITY_'+key);if(scope==='platform')assert.equal(list.data.rows[0].operator,'系统任务');if(scope==='historical')assert.equal(list.data.rows[0].operator,'历史未知');}e.push({scope,role,expected});}}return e;},
 [ids[6]]:async()=>{const e=[];for(const scope of ['current','platform','historical']){const id=scope==='current'?kept.get('current').id:scope==='platform'?kept.get('system').id:fixture.historicalRowId;for(const requested of ['current','platform','historical']){const r=await request('ADMIN',`/api/lists/operation-log-list/rows/${id}?scope=${requested}`);status(r,requested===scope?200:404);if(requested===scope)assert.equal(r.data.id,id);}for(const role of ['anonymous','WAREHOUSE','FINANCE'])status(await request(role,`/api/lists/operation-log-list/rows/${id}?scope=${scope}`),role==='anonymous'?401:role==='WAREHOUSE'||scope!=='current'?403:200);e.push(id);}return e;},
 [ids[7]]:async()=>{const f=fixture.restore;assert.equal(f.ownerRunId,target.runId);const b=status(await request('TENANT_ADMIN','/api/system/account-sets/current/backups',{method:'POST'}),200).backup;assert(b.id&&b.backupName&&b.backupSchemaName);const where=`target_id=${lit(f.accountSetId)}::uuid AND after_state->>'backupName'=${lit(b.backupName)} AND ${since}`;const before=await one(f.schema,`action_code='BACKUP_ACCOUNT_SET' AND ${where}`);actor(before,f.actor);status(await request('TENANT_ADMIN',`/api/system/account-sets/current/backups/${encodeURIComponent(b.backupName)}/restore`,{method:'POST'}),200);const restored=await one(f.schema,`action_code='RESTORE_ACCOUNT_SET' AND success=TRUE AND ${where}`);actor(restored,f.actor);assert.equal((await one(f.schema,`id=${lit(before.id)}::uuid`)).id,before.id);status(await request('TENANT_ADMIN',`/api/system/account-sets/current/backups/${encodeURIComponent(f.missingBackupName)}/restore`,{method:'POST'}),404);const failed=await one(f.schema,`target_id=${lit(f.accountSetId)}::uuid AND action_code='RESTORE_ACCOUNT_SET' AND success=FALSE AND before_state->>'backupName'=${lit(f.missingBackupName)} AND ${since}`);actor(failed,f.actor);assert.equal(failed.targetId,f.accountSetId);assert.equal((await one(f.schema,`id=${lit(before.id)}::uuid`)).id,before.id);assert.equal((await one(f.schema,`id=${lit(restored.id)}::uuid`)).id,restored.id);return {backupId:b.id,backupSchema:b.backupSchemaName,logIds:[before.id,restored.id,failed.id]};},
 [ids[8]]:async()=>{const evidence=[];for(const schema of new Set(['public',...fixture.lifecycle.map(f=>f.schema),fixture.restore.schema])){const r=await rows(schema,since);const serialized=JSON.stringify(r).toLowerCase();for(const marker of ['password_hash','session_token','webhook_secret'])assert(!serialized.includes(marker));assert(r.every(x=>['USER','SYSTEM','ANONYMOUS'].includes(x.actorType)));evidence.push(...r.map(x=>x.id));}return {checkedLogIds:evidence};}
 };
 phases.assertBeforeCreate();
 // Database-bound current fixture proof; no historical migrations or password tables.
 for(const f of fixture.lifecycle){const d=await owner.sqlJson(`SELECT json_build_object('billId',c.id::text,'billNo',c.bill_no,'lineCount',(SELECT count(*) FROM ${ident(f.schema)}.stock_count_line l WHERE l.bill_id=c.id)) FROM ${ident(f.schema)}.stock_count c WHERE c.id=${lit(f.billId)}::uuid`);assert.deepEqual(d,{billId:f.billId,billNo:f.billNo,lineCount:1});}
 const inserted=await owner.sqlScalar(`INSERT INTO public.sys_notification_outbox (id,channel,template_code,recipient_user_id,recipient_username,recipient_contact,title,body,source_type,source_id,status,provider,retry_count,last_attempt_at,failure_reason) VALUES (${lit(fixture.notificationId)}::uuid,'IN_APP',${lit('PASSWORD_RESET_A136_'+target.runId)},${lit(fixture.actor.userId)}::uuid,${lit(fixture.actor.username)},'',${lit('A136_CURRENT_'+target.runId)},'A136 SYSTEM actor regression','a136_current_regression',${lit(fixture.actor.userId)}::uuid,'FAILED','LOCAL',0,now()-interval '10 seconds','A136 current retry fixture') RETURNING id::text`);assert.equal(inserted,fixture.notificationId);
 for(const p of caseMap.phases){currentPhase=p.id;sessions.clear();const start=await phases.beforeStart(p.id);let allocated=false;
 try{await owner.startBackendPhase({...start,onAllocated:()=>{allocated=true;}});allocated=true;await phases.afterStart(p.id);for(const id of p.caseIds){assert(Object.hasOwn(cases,id));if(original&&id===ids[0])await original.beforeLifecycle();if(original&&id===ids[1])await original.beforeRename();const evidence=await cases[id]();if(original&&id===ids[1]){await original.afterRename();sessions.delete('WAREHOUSE');}if(original&&id===ids[5])await original.parity(request);if(original)report.originalClauseReceipts=original.receipts();assert(evidence && (Array.isArray(evidence)?evidence.length>0:Object.keys(evidence).length>0));report.caseReceipts.push({id,phaseId:p.id,generation:start.generation,status:mode==='SIMULATED'?'SIMULATED':'PASSED',evidence,evidenceSha256:hash(evidence)});}assert.deepEqual(report.caseReceipts.filter(r=>r.phaseId===p.id).map(r=>r.id),p.caseIds);await owner.closeClients(p.id);await owner.drain(p.id);if(original&&p.id==='restart-read'){await owner.finalAuthAndAuditProof();await original.finalScan();report.originalClauseReceipts=original.receipts();}const exact=await phases.beforeStop(p.id);await owner.stopExactBackend(exact);await phases.afterStop(p.id);report.phases.push({id:p.id,closed:true});}
 catch(error){report.failure={phaseId:p.id,code:error.code??error.message};report.retainResources=true;report.closeFailures=[];for(const close of [()=>owner.closeClients(p.id),()=>owner.drain(p.id)]){try{await close();}catch(e){report.closeFailures.push({code:e.code??e.message});}}if(allocated){try{const exact=await phases.beforeAbort(p.id);await owner.stopExactBackend(exact);report.abort=await phases.afterAbort(p.id);}catch(e){report.abort={closed:false,code:e.code??e.message};}}return report;}
 }
 report.ok=phases.state().state==='CLOSED' && report.caseReceipts.length===ids.length;report.currentCasesPassed=report.ok;if(original){report.originalTechnicalClausesComplete=report.originalClauseReceipts.length===7;report.originalCoverageComplete=false;report.scope='CURRENT_NINE_PLUS_SEVEN_ORIGINAL_TECHNICAL_CLAUSES';report.pendingOriginalClauses=[];}return report;
}
