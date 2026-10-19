import assert from 'node:assert/strict';
import {createA119OwnedOldOrder} from './a119-owned-old-order.mjs';
import {createHash} from 'node:crypto';
import {createManualBrowserRuntime} from './helpers/manual-browser-runtime.mjs';
import {fenceA136NativeActor} from './a136-native-http.mjs';
import {runPreparedA119} from '../project/scripts/a119-account-set-switch-ui-regression.mjs';
import {assertA119RedisOwnerAbsent} from './a119-private-redis-proof.mjs';
const lit=s=>"'"+String(s).replaceAll("'","''")+"'";
const hash=s=>createHash('sha256').update(s).digest('hex');

// The enclosing admitted entry supplies the actual native target and its exact
// state. The future initializer creates exactly two approved case actors;
// no account, password, session or authentication substitution is made here.
export function createA119NativeOwner({plan,io,runtime,backend,chromium,signal}) {
  assert.equal(plan.task,'A119_UI');
  assert(/^[a-f0-9]{32}$/.test(plan.runId),'A119_RUN_NAMESPACE');
  assert.deepEqual(Object.keys(plan.caseActors).sort(),['fault','normal']);
  assert.equal(new Set(Object.values(plan.caseActors).map(a=>a.userId)).size,2);
  const target={runId:plan.runId,apiOrigin:plan.scope.apiOrigin,frontendOrigin:plan.scope.frontendOrigin,
    postgres:{containerName:runtime.state.containers.find(c=>c.role==='pg').id,database:plan.pg.database,user:plan.pg.user}};
  let manualRuntime,activeCase,caseCount=0;
  const assertScope=async()=>{await runtime.assertCurrentIdentity();await backend.observeBackendContainer();await io.observeExactProxy(plan.proxy);};
  const sqlSync=statement=>{io.assertContainersSync(runtime.state.containers);
    io.registerFrozenStatement({owner:'A119_UI',statement,sha256:hash(statement),privateOwnerCapability:plan.privateOwnerCapability});
    return io.sqlSync(target.postgres.containerName,statement);};
  const fence=async(actor,action)=>{await assertScope();const b=await backend.observeBackendContainer();return fenceA136NativeActor({plan,io,backendIdentity:{containerId:b.id,startedAt:b.startedAt},actor,action});};
  const manual={
    boundPage:selector=>manualRuntime.boundPage({...selector,contextKind:'UI'}),
    login:(page,username,role,kind)=>manualRuntime.login(page,username,role==='系统管理员'?'ADMIN':role,kind),
    identity:(page,selector)=>manualRuntime.identity(page,selector),
    opaqueOwnership:(op,input)=>manualRuntime.opaqueOwnership(op,input),
    assertOriginalCoverage(){assert.equal(caseCount,2);assert.equal(activeCase,null);}
  };
  async function openCaseFixture({label,accountPlan}) {
    await assertScope();assertA119RedisOwnerAbsent({plan,io,runtime,username:'admin'});assert(!activeCase);const actor=plan.caseActors[label];assert(actor&&actor.roleCode==='ADMIN'&&actor.accountSetCode==='BLD-TEST');
    assert(actor.username==='r_a119_'+label+'_'+plan.runId,'A119_CASE_ACTOR_NAMESPACE');
    activeCase={label,actor,accountPlan};caseCount++;
    const proof=JSON.parse(sqlSync(`SELECT json_build_object('userId',u.id::text,'username',u.username,'roleCode',r.code,'enabled',u.enabled,'generation',u.session_generation,'selfOwned',(u.created_by=u.id AND u.updated_by=u.id),'accountSetId',a.id::text,'accountSetCode',a.code) FROM public.sys_user u JOIN public.sys_user_role ur ON ur.user_id=u.id JOIN public.sys_role r ON r.id=ur.role_id JOIN public.sys_user_account_set g ON g.user_id=u.id AND g.enabled JOIN public.sys_account_set a ON a.id=g.account_set_id WHERE u.id=${lit(actor.userId)}::uuid AND u.username=${lit(actor.username)} AND a.code='BLD-TEST'`));
    for(const k of ['userId','username','roleCode','generation','accountSetId','accountSetCode'])assert.equal(proof[k],actor[k]);assert(proof.enabled&&proof.selfOwned);
    let oldOrder;
    manualRuntime=createManualBrowserRuntime({chromium,apiOrigin:target.apiOrigin,frontendOrigin:target.frontendOrigin,actors:{admin:actor},signal,approvedFutureScope:true,requestAllowlist:label==='normal'?[{method:'POST',path:'/api/sales-orders/draft'}]:[],verifyOwnedRequestAllowance:async value=>oldOrder?.allows(value)===true,
      onPublicReceipt:async receipt=>io.persist({kind:'A119-MANUAL',runId:plan.runId,label,receipt})});
    const id=lit(actor.userId)+'::uuid',name=lit(actor.username);
    const linksSql=`SELECT json_build_object('roles',(SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY role_id),'[]'::jsonb) FROM public.sys_user_role r WHERE user_id=${id}),'grants',(SELECT COALESCE(jsonb_agg(to_jsonb(g) ORDER BY id),'[]'::jsonb) FROM public.sys_user_account_set g WHERE user_id=${id}))`;
    const originalLinks=JSON.parse(sqlSync(linksSql));assert.equal(originalLinks.roles.length,1);assert.equal(originalLinks.grants.length,1);assert.equal(originalLinks.grants[0].account_set_id,actor.accountSetId);

    if(label==='normal')oldOrder=createA119OwnedOldOrder({plan,actor,sql:sqlSync,persist:io.persist,allowRead:value=>manualRuntime.appendOwnedRequestAllowance(value)});
    return {prepareOldOrder:request=>{assert(oldOrder,'A119_NORMAL_OLD_ORDER_ONLY');return oldOrder.prepare(request);},userId:actor.userId,username:actor.username,roleCode:'ADMIN',expectedRole:'系统管理员',
      openRequestFence:()=>fence(actor,'OPEN'),closeAndDrainRequestFence:()=>fence(actor,'CLOSE_AND_DRAIN'),
      async cleanup(){
        const closed=await manualRuntime.closeContexts();assert.equal(closed.resourcesRemaining,0);assert.equal(closed.errors.length,0);
        await fence(actor,'CLOSE_AND_DRAIN');await assertScope();
        for(let pass=0;pass<2;pass++){assertA119RedisOwnerAbsent({plan,io,runtime,username:actor.username});assertA119RedisOwnerAbsent({plan,io,runtime,username:'admin'});}
        if(oldOrder)await oldOrder.cleanup();
        const links=JSON.parse(sqlSync(linksSql));assert.deepEqual(links.roles,originalLinks.roles,'A119_ROLE_LINK_CHANGED');
        const baselineGrant=links.grants.filter(g=>g.id===originalLinks.grants[0].id);assert.deepEqual(baselineGrant,originalLinks.grants,'A119_BLD_GRANT_CHANGED');
        const additional=links.grants.filter(g=>g.id!==originalLinks.grants[0].id);assert(additional.length<=1,'A119_EXTRA_GRANTS');
        if(additional.length){const g=additional[0];assert(g.user_id===actor.userId&&g.role_code==='ADMIN'&&g.enabled===true&&g.is_default===false&&g.version===0&&g.employee_code===null,'A119_OWNED_GRANT_SHAPE');
          const target=JSON.parse(sqlSync(`SELECT json_build_object('id',a.id::text,'code',a.code,'schema',a.schema_name,'auditCount',(SELECT count(*) FROM public.sys_operation_log l WHERE l.action_code='CREATE_ACCOUNT_SET' AND l.target_id=a.id AND l.operated_by=${id} AND l.actor_username=${name} AND l.success)) FROM public.sys_account_set a WHERE a.id=${lit(g.account_set_id)}::uuid`));assert.equal(target.id,g.account_set_id);assert.equal(target.code,accountPlan.code);assert.equal(target.schema,accountPlan.schemaName);assert.equal(target.auditCount,1);}
        // Exact owned identity only. RESTRICT/FK failures retain the actor and
        // prevent the leaf's tenant/schema deletion; there is no CASCADE.
        const receipt=JSON.parse(sqlSync(`BEGIN; SET LOCAL lock_timeout='5s'; LOCK TABLE public.sys_user,public.sys_user_role,public.sys_user_account_set,public.sys_session_account_scope,public.sys_operation_log IN SHARE ROW EXCLUSIVE MODE;
          DO $owned$ BEGIN IF NOT EXISTS(SELECT 1 FROM public.sys_user WHERE id=${id} AND username=${name} AND created_by=id AND updated_by=id AND session_generation=${actor.generation} AND enabled AND active_session_token IS NULL AND active_session_started_at IS NULL) THEN RAISE EXCEPTION 'A119_ACTOR_CHANGED'; END IF;
          IF (${linksSql})::jsonb IS DISTINCT FROM ${lit(JSON.stringify(links))}::jsonb THEN RAISE EXCEPTION 'A119_ACTOR_LINK_CAS'; END IF;
          IF EXISTS(SELECT 1 FROM public.sys_session_account_scope WHERE user_id=${id}) OR EXISTS(SELECT 1 FROM public.sys_operation_log WHERE operated_by=${id} AND (actor_username IS DISTINCT FROM ${name} OR action_code NOT IN ('LOGIN','LOGOUT','CREATE_ACCOUNT_SET','SWITCH_ACCOUNT_SET'))) THEN RAISE EXCEPTION 'A119_FOREIGN_OR_LIVE_ACTOR_DEPENDENCY'; END IF; END $owned$;
          DELETE FROM public.sys_operation_log WHERE operated_by=${id} AND actor_username=${name};
          DELETE FROM public.sys_user_account_set WHERE user_id=${id}; DELETE FROM public.sys_user_role WHERE user_id=${id}; DELETE FROM public.sys_user WHERE id=${id} AND username=${name}; COMMIT;
          SELECT json_build_object('closed',NOT EXISTS(SELECT 1 FROM public.sys_user WHERE id=${id}),'actorId',${lit(actor.userId)});`));
        assert.equal(receipt.closed,true);assert.equal(receipt.actorId,actor.userId);activeCase=null;return receipt;
      }};
  }
  const owner={task:'A119_UI',runId:plan.runId,target,evidenceRoot:plan.evidenceRoot,manual,assertScope,sqlSync,openCaseFixture};
  return Object.freeze({owner,run:()=>runPreparedA119(owner),closeClients:async()=>manualRuntime?.closeContexts()});
}
