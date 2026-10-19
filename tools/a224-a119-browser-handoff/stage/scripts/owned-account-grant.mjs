import {types} from 'node:util';

// Pure pre-delete validation only. The caller retains its existing actor
// self-ownership/generation/session checks and exact full-links SQL CAS.
// The leaf separately proves the complete owned account row and schema.
export const ownedAccountGrantSourcePins=Object.freeze({
 jarSha256:'daa37ae4174339d7ea0caed281cb0b835712a68726e289554aab8499007e65f1',
 serviceSourceSha256:'b0152c6a97cebb1d21299d2d3b389b99f525837136a82f0d520cceab681e4163',
 serviceClassSha256:'839041ca942f56494dcfae34b424158dd130a77ba66dc2f0fe460cbe9df7437d',
 sourceMethod:'grantCurrentUserAndAdmins',
 initialGrantVersion:0,
 currentAdminGrantUpserts:2,
 expectedCurrentAdminOwnedGrantVersion:1
});
const failures=new WeakMap();
const fail=code=>{const error=new Error(code);failures.set(error,Object.freeze({code}));throw error;};
const need=(condition,code)=>{if(!condition)fail(code);};
const uuid=value=>typeof value==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value);
const actorKeys=['userId','username','displayName','roleCode','generation','accountSetId','accountSetCode'];
const planKeys=['code','schemaName','name','environment'];
const grantKeys=['id','user_id','account_set_id','role_code','is_default','enabled','created_at','updated_at','version','employee_code'];
function record(value,keys){
 need(value&&typeof value==='object'&&!types.isProxy(value)&&!Array.isArray(value)&&Object.getPrototypeOf(value)===Object.prototype,'OWNED_GRANT_RECORD');
 const names=Reflect.ownKeys(value);need(names.length===keys.length&&names.every(k=>typeof k==='string'&&keys.includes(k)),'OWNED_GRANT_KEYS');
 return Object.fromEntries(keys.map(key=>{const d=Object.getOwnPropertyDescriptor(value,key);need(d?.enumerable&&Object.hasOwn(d,'value'),'OWNED_GRANT_DESCRIPTOR');return [key,d.value];}));
}
function rows(value,maximum){
 need(value&&typeof value==='object'&&!types.isProxy(value)&&Array.isArray(value)&&Object.getPrototypeOf(value)===Array.prototype&&value.length<=maximum,'OWNED_GRANT_ROWS');
 const d=Object.getOwnPropertyDescriptors(value);need(Reflect.ownKeys(d).length===value.length+1,'OWNED_GRANT_ROWS');
 return Array.from({length:value.length},(_,i)=>{need(d[i]?.enumerable&&Object.hasOwn(d[i],'value'),'OWNED_GRANT_DESCRIPTOR');return d[i].value;});
}
function grant(value){
 const row=record(value,grantKeys);need([row.id,row.user_id,row.account_set_id].every(uuid),'OWNED_GRANT_UUID');
 need(typeof row.role_code==='string'&&typeof row.is_default==='boolean'&&typeof row.enabled==='boolean'&&Number.isSafeInteger(row.version)&&row.version>=0&&!Object.is(row.version,-0),'OWNED_GRANT_FIELD_TYPE');
 for(const key of ['created_at','updated_at'])need(typeof row[key]==='string'&&row[key].length<=64&&Number.isFinite(Date.parse(row[key])),'OWNED_GRANT_TIMESTAMP');
 need(row.employee_code===null||typeof row.employee_code==='string','OWNED_GRANT_FIELD_TYPE');return row;
}
const sameRow=(a,b,keys)=>keys.every(key=>Object.is(a[key],b[key]));
export function projectOwnedAccountGrantFailure(error){const value=failures.get(error);return value?{...value}:null;}
export function validateOwnedAccountGrants(input){
 const r=record(input,['runId','caseLabel','actor','accountPlan','originalLinks','links','ownedAccount']);
 need(typeof r.runId==='string'&&/^[0-9a-f]{32}$/.test(r.runId)&&['normal','fault'].includes(r.caseLabel),'OWNED_GRANT_RUN');
 const actor=record(r.actor,actorKeys),plan=record(r.accountPlan,planKeys),caseId=r.runId.slice(0,16)+'_'+r.caseLabel;
 need(uuid(actor.userId)&&actor.username==='r_a119_'+r.caseLabel+'_'+r.runId&&actor.displayName==='A224 '+r.caseLabel&&actor.roleCode==='ADMIN'&&actor.generation===0&&actor.accountSetId==='00000000-0000-0000-0000-000000000001'&&actor.accountSetCode==='BLD-TEST','OWNED_GRANT_ACTOR');
 need(plan.code==='A119-'+caseId.toUpperCase().replaceAll('_','-')&&plan.schemaName==='tenant_a119_'+caseId&&plan.name==='A119 隔离切换 '+caseId&&plan.environment==='A119 owned '+caseId,'OWNED_GRANT_ACCOUNT_PLAN');
 const original=record(r.originalLinks,['roles','grants']),current=record(r.links,['roles','grants']);
 const beforeRoles=rows(original.roles,1),afterRoles=rows(current.roles,1);need(beforeRoles.length===1&&afterRoles.length===1,'OWNED_GRANT_ROLE_COUNT');
 const roleKeys=['user_id','role_id'],beforeRole=record(beforeRoles[0],roleKeys),afterRole=record(afterRoles[0],roleKeys);
 need(beforeRole.user_id===actor.userId&&uuid(beforeRole.role_id)&&sameRow(beforeRole,afterRole,roleKeys),'OWNED_GRANT_ROLE_CHANGED');
 const beforeGrants=rows(original.grants,1).map(grant),afterGrants=rows(current.grants,2).map(grant);
 need(beforeGrants.length===1&&afterGrants.length>=1,'OWNED_GRANT_COUNT');const baseline=beforeGrants[0];
 need(baseline.user_id===actor.userId&&baseline.account_set_id===actor.accountSetId&&baseline.role_code==='ADMIN'&&baseline.enabled===true&&baseline.is_default===true&&baseline.version===0&&baseline.employee_code===null,'OWNED_GRANT_BASELINE_SHAPE');
 const matched=afterGrants.filter(g=>g.id===baseline.id);need(matched.length===1&&sameRow(matched[0],baseline,grantKeys),'OWNED_GRANT_BASELINE_CHANGED');
 const additional=afterGrants.filter(g=>g.id!==baseline.id);need(additional.length<=1,'OWNED_GRANT_EXTRA_COUNT');
 if(additional.length===0){need(r.ownedAccount===null,'OWNED_GRANT_UNEXPECTED_ACCOUNT');}
 else{
  const g=additional[0],account=record(r.ownedAccount,['id','code','schema','auditCount']);
  need(g.user_id===actor.userId&&g.account_set_id!==actor.accountSetId&&g.role_code==='ADMIN'&&g.enabled===true&&g.is_default===false&&g.version===1&&g.employee_code===null,'OWNED_GRANT_ADDITIONAL_SHAPE');
  need(uuid(account.id)&&account.id===g.account_set_id&&account.code===plan.code&&account.schema===plan.schemaName&&account.auditCount===1,'OWNED_GRANT_ACCOUNT_OWNERSHIP');
 }
 return Object.freeze({contractVersion:1,state:'OWNED_ACCOUNT_GRANTS_VERIFIED',roleRows:1,baselineGrantRows:1,additionalGrantRows:additional.length,additionalGrantVersion:additional.length?1:null,fullBaselineLinksPreserved:true,ownedAccountAuditVerified:additional.length===1,cleanupAuthorized:false,transactionalActorAndLinksCasStillRequired:true});
}
