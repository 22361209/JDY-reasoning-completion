import assert from 'node:assert/strict';
import {createA126OpeningLockInitializer} from './a126-opening-lock.mjs';
import {createA126OwnedFixture} from './a126-owned-fixture.mjs';

// Local extraction of the finite assembly-substrate-ready identity projection.
// The A105-only readiness controller is deliberately not called or generalized.
export const A126_DATABASE_PROOF_SQL="BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SELECT json_build_object('database',current_database(),'user',current_user,'databaseOid',(SELECT oid::text FROM pg_database WHERE datname=current_database()),'systemIdentifier',(SELECT system_identifier::text FROM pg_control_system())); COMMIT;";
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
export function validateA126FixtureIds(ids){
 assert(ids&&Object.keys(ids).sort().join(',')==='balanceId,productId','A126_APPROVED_FIXTURE_IDS_REQUIRED');
 assert(typeof ids.productId==='string'&&typeof ids.balanceId==='string'&&uuid.test(ids.productId)&&uuid.test(ids.balanceId)&&ids.productId!==ids.balanceId,'A126_APPROVED_FIXTURE_IDS_REQUIRED');
 return Object.freeze({productId:ids.productId,balanceId:ids.balanceId});
}
export function createA126FixtureHook({plan,actorRecords,sql,readControl,assertScope,assertActive,persistPrivate,markRetain}){
 assert.equal(plan.task,'A126');const ids=validateA126FixtureIds(plan.ownedFixtureIds);
 for(const fn of [sql,readControl,assertScope,assertActive,persistPrivate,markRetain])assert.equal(typeof fn,'function');
 let entered=false,owner=null,opening=null,verified=false,unknown=false;
 const active=()=>assertActive();
 return Object.freeze({
  async prepare(request){
   assert(!entered,'A126_FIXTURE_HOOK_ONCE');entered=true;
   try{
    active();await assertScope();
    assert(request&&Object.keys(request).sort().join(',')==='accountSetCode,actorId,actorUsername,runId','A126_FIXTURE_REQUEST_SHAPE');
    const actor=plan.actors.find(a=>a.label==='a126_admin');
    assert(actor&&request.runId===plan.runId&&request.actorId===actor.userId&&request.actorUsername===actor.username&&request.accountSetCode==='BLD-TEST','A126_FIXTURE_REQUEST_OWNER');
    const current=actorRecords.get(actor.username);assert(current&&current.userId===actor.userId&&current.roleCode==='ADMIN','A126_FIXTURE_ACTOR_NOT_CREATED');
    const raw=sql(A126_DATABASE_PROOF_SQL);assert(typeof raw==='string'&&Buffer.byteLength(raw)<=4096,'A126_FIXTURE_DATABASE_PROOF_SIZE');const proof=JSON.parse(raw);
    assert(Object.keys(proof).sort().join(',')==='database,databaseOid,systemIdentifier,user','A126_FIXTURE_DATABASE_PROOF_FIELDS');
    assert(proof.database===plan.pg.database&&proof.user===plan.pg.user,'A126_FIXTURE_DATABASE_PROOF_BINDING');
    assert(typeof proof.databaseOid==='string'&&/^[1-9][0-9]{0,9}$/.test(proof.databaseOid)&&BigInt(proof.databaseOid)<2n**32n,'A126_FIXTURE_DATABASE_OID');
    assert(typeof proof.systemIdentifier==='string'&&/^[1-9][0-9]{0,19}$/.test(proof.systemIdentifier)&&BigInt(proof.systemIdentifier)<2n**64n,'A126_FIXTURE_DATABASE_SYSTEM_ID');
    active();const control=await readControl();active();
    assert(control?.closed===true&&!control.timedOut&&control.code===0&&control.err===''&&typeof control.out==='string'&&Buffer.byteLength(control.out)<=65536,'A126_FIXTURE_PG_CONTROL_CLOSED');
    const found=[...control.out.matchAll(/^Database system identifier:\s+(\d{1,20})\s*$/gm)];assert(found.length===1&&found[0][1]===proof.systemIdentifier,'A126_FIXTURE_PG_CONTROL_IDENTITY');
    await assertScope();active();
    const databaseProof=Object.fromEntries(['database','user','databaseOid','systemIdentifier'].map(k=>[k,proof[k]]));
    await persistPrivate('database-proof',{runId:plan.runId,databaseProof});active();
    const scope={runId:plan.runId,actorId:actor.userId,actorUsername:actor.username,accountSetId:'00000000-0000-0000-0000-000000000001',databaseProof};
    assert.equal(plan.admission.openingLockInitializationRows,1,'A126_OPENING_INITIALIZATION_NOT_APPROVED');
    opening=createA126OpeningLockInitializer({scope,actors:plan.actors,ids,sql,persistPrivate,assertActive:active,markRetain});await opening.prepare();await assertScope();active();
    owner=createA126OwnedFixture({scope,ids,sql,persistPrivate,control:{assertActive:active,markRetain}});
    const route=await owner.prepare();await assertScope();active();verified=true;return route;
   }catch{
    unknown=true;markRetain();try{await persistPrivate('hook-unknown',{runId:plan.runId,code:'A126_FIXTURE_HOOK_RETAIN',automaticRetry:false});}catch{}
    throw Error('A126_FIXTURE_HOOK_RETAIN');
   }
  },
  state:()=>({entered,verified,unknown:unknown||owner?.state().unknown===true,openingLock:opening?.state()??null,fixture:owner?.state().receipt??null})
 });
}
