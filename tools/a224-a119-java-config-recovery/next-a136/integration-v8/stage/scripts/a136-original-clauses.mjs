import assert from 'node:assert/strict';
import {parseCsv,csvFieldMapping,csvComparable} from './a136-current-batch.mjs';
const lit=s=>"'"+String(s).replaceAll("'","''")+"'";
const projection=`id::text AS id,module_code AS "moduleCode",action_code AS "actionCode",target_type AS "targetType",target_id::text AS "targetId",target_no AS "targetNo",success,actor_type AS "actorType",operated_by::text AS "operatedBy",actor_username AS "actorUsername",actor_display_name AS "actorDisplayName",account_set_code AS "accountSetCode"`;
const user=(r,a)=>{assert.equal(r.actorType,'USER');assert.equal(r.operatedBy,a.userId);assert.equal(r.actorUsername,a.username);assert.equal(r.actorDisplayName,a.displayName);};
export function createA136OriginalClauses({owner,manualProvider,fixture,enabled}) {
  assert.equal(enabled,true,'A136_ORIGINAL_CLAUSES_APPROVAL_REQUIRED');
  const receipts=[],since=`operated_at>=${lit(fixture.startedAt)}::timestamptz`,a=fixture.actor;let anonymous;
  const rows=where=>owner.sqlJson(`SELECT COALESCE(json_agg(q),'[]'::json) FROM (SELECT ${projection} FROM public.sys_operation_log WHERE ${where} AND ${since} ORDER BY operated_at,id) q`);
  const one=async where=>{const r=await rows(where);assert.equal(r.length,1,'A136_ORIGINAL_EXACT_ONE_LOG');return r[0];};
  const accept=(id,evidence)=>receipts.push({id,status:'CONNECTED_OBSERVED',evidence});
  return {
    async beforeLifecycle(){
      const response=await manualProvider.observeOriginal('wrong-login-api-401-anonymous-log',401);
      anonymous=await one(`action_code='LOGIN' AND success=FALSE AND actor_type='ANONYMOUS' AND target_id=${lit(a.userId)}::uuid`);
      for(const k of ['operatedBy','actorUsername','actorDisplayName'])assert.equal(anonymous[k],null);
      assert.equal(anonymous.accountSetCode,'platform');accept('wrong-login-api-401-anonymous-log',{response,logId:anonymous.id,secretScanPending:true});
    },
    async beforeRename(){
      await owner.captureOriginalPasswordState();
      const response=await manualProvider.observeOriginal('same-password-400-private-row-unchanged-and-failed-log',400);
      const unchanged=await owner.compareOriginalPasswordState();assert.deepEqual(unchanged,{passwordHash:true,version:true,failedLoginCount:true});
      const log=await one(`module_code='SYSTEM' AND action_code='CHANGE_OWN_PASSWORD' AND target_type='sys_user' AND target_id=${lit(a.userId)}::uuid AND success=FALSE AND actor_username=${lit(a.username)}`);
      assert.equal(log.accountSetCode,'platform');accept('same-password-400-private-row-unchanged-and-failed-log',{response,unchanged,logId:log.id});
    },
    async afterRename(){
      await manualProvider.renewOriginalWarehouseSession();
      const logs=await rows(`action_code='LOGIN' AND success=TRUE AND actor_type='USER' AND operated_by=${lit(a.userId)}::uuid`);
      assert.equal(logs.length,2);user(logs[0],a);user(logs[1],{...a,displayName:fixture.renamedDisplayName});
      accept('login-rename-two-user-snapshots',{logIds:logs.map(r=>r.id),oldSnapshotImmutable:logs[0].actorDisplayName===a.displayName});
      const response=await manualProvider.observeOriginal('own-change-200-user-log-and-no-password-leak',200);
      const own=await one(`action_code='CHANGE_OWN_PASSWORD' AND success=TRUE AND target_id=${lit(a.userId)}::uuid`);user(own,{...a,displayName:fixture.renamedDisplayName});
      accept('own-change-200-user-log-and-no-password-leak',{response,logId:own.id,secretScanPending:true});
      await owner.refreshOriginalPasswordGeneration();
      await manualProvider.renewOriginalWarehouseSession({invalidated:true});
      const denied=await manualProvider.observeOriginal('denied-reset-403-exact-security-log',403);
      const log=await one(`module_code='SECURITY' AND action_code='WRITE_DENIED' AND target_type='http_endpoint' AND target_id IS NULL AND success=FALSE AND target_no='PUT /api/system/managed-users/{username}/password'`);
      user(log,{...a,displayName:fixture.renamedDisplayName});assert.equal(log.accountSetCode,'platform');assert.equal(log.targetId,null);
      accept('denied-reset-403-exact-security-log',{response:denied,logId:log.id,secretScanPending:true});
    },
    async parity(request){
      const query=async(keyword,minimum)=>{const q=new URLSearchParams({scope:'platform',keyword,page:'1',pageSize:'200'});
        const list=await request('ADMIN','/api/lists/operation-log-list?'+q),csv=await request('ADMIN','/api/lists/operation-log-list/export.csv?'+q);
        assert.equal(list.status,200);assert.equal(csv.status,200);assert(list.bodyFinished&&csv.bodyFinished);
        const data=list.data.rows,exported=parseCsv(csv.text);assert(data.length>=minimum);assert.equal(exported.length,data.length);
        for(const row of data){const match=exported.filter(r=>r['日志ID']===row.id);assert.equal(match.length,1);for(const [key,label]of Object.entries(csvFieldMapping))assert.equal(match[0][label]??'',csvComparable(row[key]));}return data;};
      const users=await query(a.username,4),anon=await query(anonymous.id,1);
      assert(users.some(r=>r.actorType==='USER'&&r.operator===`${a.displayName}（${a.username}）`));
      assert(users.some(r=>r.actorType==='USER'&&r.operator===`${fixture.renamedDisplayName}（${a.username}）`));assert.equal(anon[0].operator,'未认证请求');
      accept('anonymous-list-csv-and-operator-labels',{userRowCount:users.length,anonymousLogId:anonymous.id,fields:18});
    },
    async finalScan(){const result=await owner.scanOriginalPasswordsPrivately();assert.equal(result.passwordCount,3);assert(Number.isInteger(result.checkedRows)&&result.checkedRows>=9,'A136_ORIGINAL_MINIMUM_NINE_LOGS');assert.deepEqual(result.passwordValuesAbsent,[true,true,true]);assert.deepEqual(result.fixedMarkersAbsent,[true,true,true]);
      accept('known-three-password-scan',result);for(const r of receipts)if(r.evidence.secretScanPending)r.evidence.secretScanPending=false;},
    receipts:()=>structuredClone(receipts)
  };
}
