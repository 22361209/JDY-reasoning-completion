import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {writeFileSync} from 'node:fs';
import {validateOwnedAccountGrants,projectOwnedAccountGrantFailure,ownedAccountGrantSourcePins} from '../stage/scripts/owned-account-grant.mjs';

const out='/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a119-browser-handoff-20261019-0801/evidence';
const runId='0123456789abcdef0123456789abcdef';
const actorId='11111111-1111-4111-8111-111111111111',grantId='22222222-2222-4222-8222-222222222222',accountId='33333333-3333-4333-8333-333333333333';
const foreign='44444444-4444-4444-8444-444444444444';
function fixture(extra=true,label='normal'){
 const caseId=runId.slice(0,16)+'_'+label;
 const actor={userId:actorId,username:'r_a119_'+label+'_'+runId,displayName:'A224 '+label,roleCode:'ADMIN',generation:0,accountSetId:'00000000-0000-0000-0000-000000000001',accountSetCode:'BLD-TEST'};
 const accountPlan={code:'A119-'+caseId.toUpperCase().replaceAll('_','-'),schemaName:'tenant_a119_'+caseId,name:'A119 隔离切换 '+caseId,environment:'A119 owned '+caseId};
 const baseline={id:grantId,user_id:actorId,account_set_id:actor.accountSetId,role_code:'ADMIN',is_default:true,enabled:true,created_at:'2026-10-19T00:00:00+00:00',updated_at:'2026-10-19T00:00:00+00:00',version:0,employee_code:null};
 const originalLinks={roles:[{user_id:actorId,role_id:'55555555-5555-4555-8555-555555555555'}],grants:[baseline]};
 const links=structuredClone(originalLinks);if(extra)links.grants.push({...baseline,id:'66666666-6666-4666-8666-666666666666',account_set_id:accountId,is_default:false,version:1});
 return {runId,caseLabel:label,actor,accountPlan,originalLinks,links,ownedAccount:extra?{id:accountId,code:accountPlan.code,schema:accountPlan.schemaName,auditCount:1}:null};
}
const rejected=value=>assert.throws(()=>validateOwnedAccountGrants(value),error=>{
 const projection=projectOwnedAccountGrantFailure(error);assert.deepEqual(Object.keys(projection),['code']);assert.match(projection.code,/^OWNED_GRANT_[A-Z_]+$/);return true;
});

test('fixed public JAR contains both exact service SQL statements and version-zero grant schema',()=>{
 const proof=JSON.parse(execFileSync('python3',['-c',String.raw`
import hashlib,json,re,textwrap,zipfile
from pathlib import Path
base=Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a223-mac-drill-20261009/project/backend')
repo=Path('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository/backend')
rel='src/main/java/com/jdy/erp/system/application/AccountSetManagementService.java'
source=(base/rel).read_bytes()
jar=base/'target/jdy-erp-0.0.1-SNAPSHOT.jar'
sha=lambda data:hashlib.sha256(data).hexdigest()
method=source.decode().split('private void grantCurrentUserAndAdmins(String accountSetId) {',1)[1].split('\n    void logAccountSetOperation(',1)[0]
sql=[textwrap.dedent(x).lstrip('\n') for x in re.findall(r'"""(.*?)"""',method,re.S)]
with zipfile.ZipFile(jar) as z:
 cls=z.read('BOOT-INF/classes/com/jdy/erp/system/application/AccountSetManagementService.class')
 migrations={n:z.read('BOOT-INF/classes/db/migration/'+n) for n in ['V78__account_set_user_grants.sql','V100__employee_financial_account_master_data.sql']}
v78=migrations['V78__account_set_user_grants.sql'].decode()
v100=migrations['V100__employee_financial_account_master_data.sql'].decode()
print(json.dumps({'jarSha256':sha(jar.read_bytes()),'serviceSourceSha256':sha(source),'serviceClassSha256':sha(cls),
 'publicSourceMatchesRepository':source==(repo/rel).read_bytes(),'statementCount':len(sql),'exactSqlPresentInClass':[s.encode() in cls for s in sql],
 'statementSha256':[sha(s.encode()) for s in sql],'currentUserFirst':len(sql)==2 and 'WHERE u.username = ?' in sql[0],
 'allEnabledAdminSecond':len(sql)==2 and "r.code = 'ADMIN' AND r.enabled = TRUE" in sql[1] and 'WHERE u.enabled = TRUE' in sql[1],
 'bothIncrementOnConflict':len(sql)==2 and all('ON CONFLICT (user_id, account_set_id) DO UPDATE' in s and 'version = sys_user_account_set.version + 1' in s for s in sql),
 'grantVersionDefaultZero':'version BIGINT NOT NULL DEFAULT 0' in v78,
 'grantUserAccountUnique':'UNIQUE (user_id, account_set_id)' in v78,
 'employeeColumnAdded':bool(re.search(r'ALTER TABLE sys_user_account_set\s+ADD COLUMN employee_code VARCHAR\(80\)',v100)),
 'migrationSha256':{n:sha(v) for n,v in migrations.items()},
 'migrationsMatchRepository':all(v==(repo/'src/main/resources/db/migration'/n).read_bytes() for n,v in migrations.items()),
 'resourceExecutionPerformed':False}))
`],{encoding:'utf8',timeout:15000}));
 writeFileSync(out+'/grant-source-provenance.json',JSON.stringify(proof,null,2)+'\n');
 for(const key of ['jarSha256','serviceSourceSha256','serviceClassSha256'])assert.equal(proof[key],ownedAccountGrantSourcePins[key]);
 assert.equal(proof.statementCount,2);assert.deepEqual(proof.exactSqlPresentInClass,[true,true]);
 for(const key of ['publicSourceMatchesRepository','currentUserFirst','allEnabledAdminSecond','bothIncrementOnConflict','grantVersionDefaultZero','grantUserAccountUnique','employeeColumnAdded','migrationsMatchRepository'])assert.equal(proof[key],true,key);
 assert.equal(proof.resourceExecutionPerformed,false);
});

test('exact current ADMIN version one accepted; zero and two rejected; no-extra fault closure retained',()=>{
 for(const label of ['normal','fault']){
  const input=fixture(true,label),before=structuredClone(input),proof=validateOwnedAccountGrants(input);
  assert.deepEqual(input,before);assert.equal(proof.additionalGrantRows,1);assert.equal(proof.additionalGrantVersion,1);assert.equal(proof.ownedAccountAuditVerified,true);assert.equal(proof.cleanupAuthorized,false);
  for(const version of [0,2,-1,1.5,'1']){const bad=fixture(true,label);bad.links.grants[1].version=version;rejected(bad);}
 }
 const noExtra=fixture(false,'fault'),proof=validateOwnedAccountGrants(noExtra);
 assert.equal(proof.additionalGrantRows,0);assert.equal(proof.additionalGrantVersion,null);assert.equal(proof.ownedAccountAuditVerified,false);assert.equal(proof.transactionalActorAndLinksCasStillRequired,true);
 noExtra.ownedAccount=fixture().ownedAccount;rejected(noExtra);
});

test('full baseline, roles, bounded grant shape and exact account ownership reject drift',()=>{
 const cases=[
  ['foreign extra actor',x=>x.links.grants[1].user_id=foreign],
  ['foreign extra account',x=>x.links.grants[1].account_set_id=foreign],
  ['base account reused',x=>x.links.grants[1].account_set_id=x.actor.accountSetId],
  ['wrong role',x=>x.links.grants[1].role_code='MEMBER'],
  ['disabled',x=>x.links.grants[1].enabled=false],
  ['default extra grant',x=>x.links.grants[1].is_default=true],
  ['employee drift',x=>x.links.grants[1].employee_code='foreign'],
  ['unknown grant field',x=>x.links.grants[1].extra=true],
  ['missing grant field',x=>delete x.links.grants[1].created_at],
  ['invalid timestamp',x=>x.links.grants[1].updated_at='invalid'],
  ['three grant rows',x=>x.links.grants.push({...x.links.grants[1],id:foreign})],
  ['duplicate baseline ID',x=>x.links.grants[1].id=x.links.grants[0].id],
  ['missing baseline',x=>x.links.grants.shift()],
  ['baseline timestamp changed',x=>x.links.grants[0].updated_at='2026-10-19T00:00:01Z'],
  ['baseline version changed',x=>x.links.grants[0].version=1],
  ['baseline original foreign actor',x=>x.originalLinks.grants[0].user_id=foreign],
  ['role ID changed',x=>x.links.roles[0].role_id=foreign],
  ['role user changed',x=>x.links.roles[0].user_id=foreign],
  ['extra role',x=>x.links.roles.push({...x.links.roles[0],role_id:foreign})],
  ['missing role',x=>x.links.roles=[]],
  ['target null',x=>x.ownedAccount=null],
  ['target ID changed',x=>x.ownedAccount.id=foreign],
  ['target code changed',x=>x.ownedAccount.code='FOREIGN'],
  ['target schema changed',x=>x.ownedAccount.schema='foreign'],
  ['missing ownership audit',x=>x.ownedAccount.auditCount=0],
  ['duplicate ownership audit',x=>x.ownedAccount.auditCount=2],
  ['actor namespace changed',x=>x.actor.username='admin'],
  ['actor generation changed',x=>x.actor.generation=1],
  ['plan environment changed',x=>x.accountPlan.environment='foreign'],
  ['run namespace changed',x=>x.runId='f'.repeat(32)]
 ];
 for(const [name,change] of cases){const input=fixture();change(input);assert.doesNotThrow(()=>rejected(input),name);}
 writeFileSync(out+'/grant-rejection-matrix.json',JSON.stringify({cases:cases.map(([name])=>({name,rejected:true})),actualSqlPerformed:false},null,2)+'\n');
});

test('descriptor-only validation does not invoke accessors or proxy traps and proof contains no row values',()=>{
 let reads=0;
 for(const path of ['input','actor','extra','target','array']){
  const x=fixture();const object=path==='input'?x:path==='actor'?x.actor:path==='extra'?x.links.grants[1]:path==='target'?x.ownedAccount:x.links.grants;
  const key=path==='input'?'actor':path==='actor'?'username':path==='extra'?'version':path==='target'?'code':'1';
  Object.defineProperty(object,key,{enumerable:true,get(){reads++;throw new Error('private-value');}});rejected(x);
 }
 const proxyInput=new Proxy(fixture(),{get(){reads++;throw new Error('private-value');},ownKeys(){reads++;throw new Error('private-value');}});rejected(proxyInput);
 const revoked=Proxy.revocable([],{});revoked.revoke();const x=fixture();x.links.grants=revoked.proxy;rejected(x);
 const sparse=fixture();delete sparse.links.grants[1];rejected(sparse);
 const polluted=fixture();Object.setPrototypeOf(polluted.ownedAccount,{secret:'private-value'});rejected(polluted);
 assert.equal(reads,0);
 const proof=validateOwnedAccountGrants(fixture());assert.deepEqual(Object.keys(proof),['contractVersion','state','roleRows','baselineGrantRows','additionalGrantRows','additionalGrantVersion','fullBaselineLinksPreserved','ownedAccountAuditVerified','cleanupAuthorized','transactionalActorAndLinksCasStillRequired']);
 assert.equal(JSON.stringify(proof).includes(actorId),false);assert.equal(JSON.stringify(proof).includes(accountId),false);assert.equal(Object.isFrozen(proof),true);
 assert.equal(projectOwnedAccountGrantFailure({code:'OWNED_GRANT_ADDITIONAL_SHAPE'}),null);
 const poison={};Object.defineProperty(poison,'code',{get(){reads++;throw new Error('private-value');}});assert.equal(projectOwnedAccountGrantFailure(poison),null);assert.equal(reads,0);
 let caught;try{const bad=fixture();bad.links.grants[1].version=0;validateOwnedAccountGrants(bad);}catch(error){caught=error;}
 Object.defineProperty(caught,'code',{get(){reads++;throw new Error('private-value');}});Object.defineProperty(caught,'message',{get(){reads++;throw new Error('private-value');}});
 const projected=projectOwnedAccountGrantFailure(caught);assert.deepEqual(projected,{code:'OWNED_GRANT_ADDITIONAL_SHAPE'});projected.code='forged';assert.deepEqual(projectOwnedAccountGrantFailure(caught),{code:'OWNED_GRANT_ADDITIONAL_SHAPE'});assert.equal(reads,0);
});
