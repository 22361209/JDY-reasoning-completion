import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {projectA153CommandFailure,safeA153Failure,preserveA153Failure,publicA153CommandFailure} from '../stage/scripts/a153-failure.mjs';
import {performA153UiLogin} from '../stage/scripts/a153-ui-login.mjs';
const source=fs.readFileSync(new URL('../stage/scripts/a153-native-owner.mjs',import.meta.url),'utf8');
const a=source.indexOf('  const commandState='),b=source.indexOf('  const raw=',a);
assert(a>0&&b>a);
// Execute the existing actual closure with only Docker/container IO replaced.
// No exported test API, runtime, SQL, process, password or browser is created.
function model({at='none',error,wrongDaemon=false}={}){
 const calls=[],context={mockExec(_exe,args){
  const op=args.includes('info')?'DAEMON_PROBE':'EXECUTE';calls.push(op);
  if(at===op)throw error;
  return op==='DAEMON_PROBE'?(wrongDaemon?'foreign':'owned-daemon'):'{"ok":true}\n';
 },container(role){calls.push('CONTAINER_IDENTITY');if(at==='CONTAINER_IDENTITY')throw error;return {id:'owned-cid'};},
 plan:{docker:{socket:'unix:///synthetic',daemonId:'owned-daemon'},toolPath:'/synthetic',commandTimeout:1000},
 currentPhase:'fault',unknown:false,Object,Error,projectA153CommandFailure};
 const api=vm.runInNewContext(source.slice(a,b)+'\n({command,commandState,getUnknown:()=>unknown});',context);
 return {...api,calls};
}
const secret='DO_NOT_EXPORT_PASSWORD_COOKIE_SQL';
function failure(fields={}){return Object.assign(new Error(secret),{stdout:secret,stderr:secret,...fields});}
test('positive actual closure checks identity and daemon before execution and records last successful point',()=>{
 const m=model();assert.equal(m.command('pg',['synthetic'],secret,'LOGIN_ACTOR_IDENTITY'),'{"ok":true}');
 assert.deepEqual(m.calls,['CONTAINER_IDENTITY','DAEMON_PROBE','EXECUTE']);assert.equal(m.commandState.lastCompletedCommand.operation,'EXECUTE');assert.equal(m.getUnknown(),false);
});
const cases=[
 ['timeout','EXECUTE',failure({code:'ETIMEDOUT',signal:'SIGTERM',pid:42}),'TIMEOUT',null,'SIGTERM'],
 ['nonzero','EXECUTE',failure({status:3,pid:42,stderr:'ERROR:  42P01\n'}),'NONZERO_EXIT',3,null],
 ['output limit','EXECUTE',failure({code:'ENOBUFS',signal:'SIGTERM',pid:42}),'OUTPUT_LIMIT',null,'SIGTERM'],
 ['identity mismatch','CONTAINER_IDENTITY',Object.assign(Error('CONTAINER_IDENTITY_CHANGED'),{code:'CONTAINER_IDENTITY_CHANGED'}),'IDENTITY_MISMATCH',null,null],
 ['spawn failed','DAEMON_PROBE',failure({code:'ENOENT'}),'SPAWN_FAILED',null,null],
 ['signal','EXECUTE',failure({signal:'SIGKILL',pid:42}),'SIGNALLED',null,'SIGKILL'],
 ['io','EXECUTE',failure({code:'EIO'}),'IO_FAILED',null,null],
 ['unclassified bounded fallback','EXECUTE',failure(),'UNCLASSIFIED',null,null]
];
for(const [name,at,error,category,status,signal] of cases)test('actual closure '+name,()=>{
 const m=model({at,error});assert.throws(()=>m.command('pg',['synthetic'],secret,'LOGIN_ACTOR_IDENTITY'),e=>{
  const r=safeA153Failure(e,'BOOTSTRAP_AUTH','fault');assert.equal(r.code,'A153_COMMAND_'+category);
  assert.equal(r.command.operation,at);assert.equal(r.command.step,'LOGIN_ACTOR_IDENTITY');assert.equal(r.command.exitCode,status);assert.equal(r.command.signal,signal);
  assert.equal(JSON.stringify(r).includes(secret),false);assert.equal(m.getUnknown(),true);
  if(at==='EXECUTE')assert.equal(r.command.lastSuccessfulStep.operation,'DAEMON_IDENTITY');
  if(name==='nonzero')assert.equal(r.command.sqlState,'42P01');
  return true;
 });assert.equal(m.calls.filter(x=>x==='EXECUTE').length,at==='EXECUTE'?1:0);
});
test('daemon mismatch stops before execution and retains preceding successful daemon probe',()=>{
 const m=model({wrongDaemon:true});assert.throws(()=>m.command('pg',[],'','LOGIN_DATABASE_IDENTITY'),e=>{
  assert.equal(e.code,'A153_COMMAND_IDENTITY_MISMATCH');assert.equal(e.a153CommandFailure.operation,'DAEMON_IDENTITY');assert.equal(e.a153CommandFailure.lastSuccessfulStep.operation,'DAEMON_PROBE');return true;
 });assert.equal(m.calls.includes('EXECUTE'),false);
});
test('last completed command and first failure latch are retained across later cleanup failure',()=>{
 const m=model();m.command('pg',[],'','DATABASE_IDENTITY');const prior=m.commandState.lastCompletedCommand;
 const diagnostic=projectA153CommandFailure(failure({status:3}),{...prior,sequence:2,operation:'EXECUTE',lastCompletedCommand:prior,lastSuccessfulStep:{...prior,sequence:2,operation:'DAEMON_IDENTITY'}});
 const e=Object.assign(Error(diagnostic.code),{code:diagnostic.code,a153CommandFailure:diagnostic});preserveA153Failure(undefined,e,'BOOTSTRAP_AUTH','fault');
 preserveA153Failure(e,Error('A153_COMMAND_FAILURE_RECEIPT_WRITE_FAILED'),'NATIVE_CLOSE');
 assert.equal(e.a153FirstFailure.command.lastCompletedCommand.sequence,1);assert.equal(e.a153FirstFailure.command.lastSuccessfulStep.sequence,2);assert.equal(e.a153CleanupFailures.length,1);
 assert.equal(JSON.stringify(e.a153FirstFailure).includes(secret),false);
});
test('metadata projector drops injected fields and malformed syscall text',()=>{
 const d=projectA153CommandFailure(failure({status:9999,signal:secret,code:secret,stderr:'ERROR: '+secret}),{sequence:1,step:'SQL_GENERAL',operation:'EXECUTE',role:'pg',phase:null});
 const p=publicA153CommandFailure({...d,password:secret,argv:[secret],sql:secret,stderr:secret});
 assert.equal(JSON.stringify(p).includes(secret),false);assert.equal(p.exitCode,null);assert.equal(p.signal,null);assert.equal(p.sqlState,null);assert.equal(p.serverExecution,'UNKNOWN');
});
test('metadata projector does not infer SQLSTATE from unstructured private messages or multiple states',()=>{
 for(const stderr of [secret+'42P01', 'ERROR:  42P01\nERROR:  42703\n']){
  const d=projectA153CommandFailure(failure({status:3,stderr}),{sequence:1,step:'SQL_GENERAL',operation:'EXECUTE',role:'pg',phase:'fault'});assert.equal(d.sqlState,null);
 }
});
for(const emitFails of [false,true])test('real UI helper preserves native diagnostic before any password access; emit failure stays secondary '+emitFails,async()=>{
 const m=model({at:'EXECUTE',error:failure({status:3,stderr:'ERROR:  42P01\n'})});let native;try{m.command('pg',[],'','LOGIN_ACTOR_IDENTITY');}catch(e){native=e;}
 const now=Date.now(),run='a'.repeat(32),input={username:'admin',expectedRole:'ADMIN',accountSetCode:'BLD-TEST',waitMs:120000,waitStartedAt:now,waitDeadlineAt:now+120000,page:{url:()=> 'http://127.0.0.1:16281/',getByTestId:()=>{throw Error('password controls must not be accessed');}}};
 await assert.rejects(performA153UiLogin({plan:{runId:run,runDir:'/private/tmp/a153-'+run,approval:{operator:'codex',normalUiPassword:true}},input,actor:{username:'admin',roleCode:'ADMIN',accountSetCode:'BLD-TEST',phase:'fault'},credentialPath:'/private/tmp/a153-'+run+'/private/fault/manual-admin.txt',seed:true,assertReady:async()=>{throw native;},signal:new AbortController().signal,emit:async()=>{if(emitFails)throw failure();}}),e=>{
  assert.equal(safeA153Failure(e,'BOOTSTRAP_AUTH','fault').command.sqlState,'42P01');
  if(emitFails)assert.equal(e.a153CleanupFailures[0].code,'A153_UI_FAILURE_RECEIPT_WRITE_FAILED');return true;
 });
});
test('login SQL tables agree with actual V5 security schema; historical nonexistent table is a negative case',()=>{
 const ddl=fs.readFileSync('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository/backend/src/main/resources/db/migration/V5__advanced_business_closure.sql','utf8');
 const tables=new Set([...ddl.matchAll(/CREATE TABLE IF NOT EXISTS (sys_\w+)/g)].map(x=>x[1]));
 assert(tables.has('sys_permission'));assert.equal(tables.has('sys_role_permission'),false);
 assert(source.includes('public.sys_permission WHERE role_id=r.id AND enabled'));
 assert.equal(source.includes('public.sys_role_permission'),false);
 assert(source.includes("Number(observed.permissions)>0:Number(observed.permissions)===0"));
 assert(source.includes("'-v','VERBOSITY=sqlstate'"));
});
