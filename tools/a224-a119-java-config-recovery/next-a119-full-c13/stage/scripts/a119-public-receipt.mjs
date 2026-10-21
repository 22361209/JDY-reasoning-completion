import assert from 'node:assert/strict';
import {types} from 'node:util';
import {publicDomDiagnostic} from './helpers/login-dom-contract.mjs';
import {publicA119LateReadDiagnostic} from '../project/scripts/helpers/a119-late-read-diagnostics.mjs';
export function projectOperatorReceipt(row,runId){
 assert(row&&typeof row==='object'&&!types.isProxy(row)&&Object.getPrototypeOf(row)===Object.prototype);const descriptors=Object.getOwnPropertyDescriptors(row);for(const k of Reflect.ownKeys(descriptors))assert(typeof k==='string'&&descriptors[k].enumerable&&Object.hasOwn(descriptors[k],'value'));row=Object.fromEntries(Object.entries(descriptors).map(([k,d])=>[k,d.value]));
 assert(row&&row.runId===runId&&['normal','fault'].includes(row.caseLabel));
 const common=['kind','runId','caseLabel'];let allowed;
 if(row.kind==='A119_LATE_READ'){
  allowed=[...common,'diagnostic'];assert.deepEqual(publicA119LateReadDiagnostic(row.diagnostic),row.diagnostic);
 }else if(row.kind==='A119_FIXTURE_CLEANUP'){
  allowed=[...common,'phase','status','grantRejected'];assert(['CLIENTS','OWNED_ORDER','OWNED_PRODUCT','GRANT_READ','GRANT_CHECK','ACTOR_CAS','COMPLETE'].includes(row.phase));assert(['FAILED','COMPLETE'].includes(row.status));assert.equal(typeof row.grantRejected,'boolean');if(row.status==='COMPLETE')assert(row.phase==='COMPLETE'&&!row.grantRejected);if(row.grantRejected)assert(row.phase==='GRANT_CHECK'&&row.status==='FAILED');
 }else if(row.kind==='A119_HTTP'){
  allowed=[...common,'operation','phase','status','bodyFinished'];assert(['CREATE_ACCOUNT_SET','SWITCH_ACCOUNT_SET','CREATE_OLD_ORDER','CREATE_MASTER_DATA','AUDIT_MASTER_DATA'].includes(row.operation));assert(['ATTEMPT','COMPLETE','UNKNOWN'].includes(row.phase));assert(row.status===null||Number.isInteger(row.status)&&row.status>=100&&row.status<=599);assert.equal(typeof row.bodyFinished,'boolean');
 }else if(row.kind==='A119_LOGIN_DOM'){
  allowed=[...common,'phase','status','code','diagnostic'];assert(typeof row.phase==='string'&&/^[A-Z_]{1,50}$/.test(row.phase));assert(['ready','refused'].includes(row.status));assert(row.code===null||typeof row.code==='string'&&/^AGENT_LOGIN_[A-Z_]{1,70}$/.test(row.code));if(row.diagnostic!==null)assert.deepEqual(publicDomDiagnostic(row.diagnostic),row.diagnostic);
 }else{
  assert.equal(row.kind,'A119_CLIENT');allowed=[...common,'phase','success','errorCount','contextTrack','status','bodyFinished','username','roleCode','accountSetCode','accountSetId','actorUserId','actorUserIdSource','userIdVerifiedBySession','sessionStatus','authenticated','contextClosed','ownedHandleVerified'];assert(['LOGIN','NORMAL_LOGOUT','CLOSE','FENCE_CLOSED'].includes(row.phase));assert.equal(typeof row.success,'boolean');assert(Number.isInteger(row.errorCount)&&row.errorCount>=0&&row.errorCount<=100);
  if(row.phase==='LOGIN'){assert.equal(row.success,true);assert.equal(row.status,200);assert.equal(row.bodyFinished,true);assert.equal(row.username,'r_a119_'+row.caseLabel+'_'+runId);assert.equal(row.roleCode,'ADMIN');assert.equal(row.accountSetCode,'BLD-TEST');assert.equal(row.accountSetId,'00000000-0000-0000-0000-000000000001');assert.equal(row.actorUserIdSource,'OWNER_SQL_PIN');assert.equal(row.userIdVerifiedBySession,false);assert(/^[a-f0-9-]{36}$/.test(row.actorUserId));}
  if(row.phase==='NORMAL_LOGOUT'){assert.equal(row.success,true);assert.equal(row.status,200);assert.equal(row.sessionStatus,200);assert.equal(row.authenticated,false);assert.equal(row.bodyFinished,true);assert.equal(row.contextClosed,true);assert.equal(row.ownedHandleVerified,true);}
  if(row.phase==='LOGIN'||row.phase==='NORMAL_LOGOUT')assert(typeof row.contextTrack==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(row.contextTrack));
 }
 assert(Object.keys(row).every(k=>allowed.includes(k)),'A119_PUBLIC_RECEIPT_FIELDS');const safe=structuredClone(row);assert(Buffer.byteLength(JSON.stringify(safe))<4096);return safe;
}
