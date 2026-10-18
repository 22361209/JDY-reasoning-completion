// Read-only delta contracts. Only the new proposal builder is called; no old
// test suite, admission claim, preflight, browser or native resource is invoked.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {buildProposal} from '../build-proposal.mjs';
import {caseScope} from '../stage/scripts/migration-case-support.mjs';

const current=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const prior=path.resolve(current,'../a224-real-a147');
const workspace='/Users/linzhenyue/Documents/Codex/2026-10-05/task';
const oldOutput=workspace+'/a224-real-a147-20261019-0038';
const newOutput=workspace+'/a224-a147-dom-readiness-20261019-0057';
const runId='a14710190057';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const read=(root,relative)=>fs.readFile(path.join(root,relative));
async function filesUnder(root,relative=''){
 const files=[];
 for(const entry of await fs.readdir(path.join(root,relative),{withFileTypes:true})){
  assert(!entry.isSymbolicLink(),'binding sources must not be symlinks');
  const child=path.join(relative,entry.name);
  if(entry.isDirectory())files.push(...await filesUnder(root,child));
  else {assert(entry.isFile(),'regular source required');files.push(child);}
 }
 return files.sort();
}

test('r2 wiring changes only output directory, builder run and login receipt sink',async()=>{
 const entry='stage/scripts/migration-run.mjs';
 const oldEntry=String(await read(prior,entry));
 assert.equal(oldEntry.split('a224-real-a147-20261019-0038').length-1,1);
 assert.equal(String(await read(current,entry)),oldEntry.replace('a224-real-a147-20261019-0038','a224-a147-dom-readiness-20261019-0057'));
 const oldBuilder=String(await read(prior,'build-proposal.mjs'));
 assert(oldBuilder.includes('a14710190038'));
 assert.equal(String(await read(current,'build-proposal.mjs')),oldBuilder.replaceAll('a14710190038',runId));
 const provider='stage/scripts/a141-manual-provider.mjs';
 const oldProvider=String(await read(prior,provider));
 const call='createOwnedAgentLogin({plan,nativeOwner,signal:controller.signal,beforeLogin:';
 assert.equal(oldProvider.split(call).length-1,1);
 assert.equal(String(await read(current,provider)),oldProvider.replace(call,'createOwnedAgentLogin({plan,nativeOwner,signal:controller.signal,onPublicReceipt:emit,beforeLogin:'));
});

test('all original business/native files and old tests remain byte-identical',async()=>{
 const allowedChanges=new Set(['scripts/migration-run.mjs','scripts/a141-manual-provider.mjs','scripts/helpers/agent-ui-login.mjs']);
 const oldFiles=await filesUnder(prior+'/stage'),newFiles=await filesUnder(current+'/stage');
 assert(oldFiles.length>500,'complete original stage required');
 const oldSet=new Set(oldFiles),newSet=new Set(newFiles);
 for(const file of oldFiles){
  assert(newSet.has(file),'original stage file removed: '+file);
  if(!allowedChanges.has(file))assert.deepEqual(await read(current+'/stage',file),await read(prior+'/stage',file),'original stage changed: '+file);
 }
 const additions=newFiles.filter(file=>!oldSet.has(file));
 assert(additions.length<=1&&additions.every(file=>file==='scripts/helpers/login-dom-contract.mjs'),'only optional DOM contract module may be added');
 assert.equal(sha(await read(current,'stage/scripts/a147-native-case.mjs')),'720c5c48a11eef1ecb5b678f2f99319209617ca4c4814b9b62291345a85163ed');
 const oldTests=await filesUnder(prior+'/tests');
 assert.equal(oldTests.length,4,'four frozen r1 test source files required');
 for(const file of oldTests)assert.deepEqual(await read(current+'/tests',file),await read(prior+'/tests',file),'old test changed: '+file);
});

test('new unapproved proposal keeps budgets and complete runtime pins with fresh identity',async()=>{
 const old=JSON.parse(String(await fs.readFile(oldOutput+'/proposal/A147-PROPOSAL.json')));
 const plan=await buildProposal();
 const scope=caseScope('A147',runId),owner='a147-'+runId;
 assert.equal(plan.task,'A147');assert.equal(plan.runId,runId);assert.equal(plan.mode,'restore_only');
 assert.equal(plan.sourceRoot,current+'/stage');assert.equal(plan.runDir,'/private/tmp/'+owner);
 assert.equal(plan.evidenceRoot,newOutput+'/actual/'+owner);assert.equal(plan.claimPath,newOutput+'/claims/'+owner+'.json');
 assert.deepEqual(plan.databases,[scope.database]);assert.deepEqual(plan.budget,old.budget);
 assert.deepEqual(plan.ports,old.ports);assert.deepEqual(plan.operatorScope,old.operatorScope);
 assert.deepEqual(plan.historicalTargets,[]);assert.deepEqual(Object.keys(plan.backend.phaseConfigs),['upgrade-current','restore']);
 for(const phase of Object.values(plan.backend.phaseConfigs))assert.equal(phase.database,scope.database);
 assert.deepEqual(plan.manualScope,{task:'A147',tenantCode:scope.tenantCode,tenantId:scope.tenantId,backupName:null,requestAllowlist:[{method:'GET',path:'/api/system/session'},{method:'POST',path:'/api/system/account-sets/current/backups'}]});
 assert.equal(plan.actualReady,false);assert.equal(Object.hasOwn(plan,'authorization'),false);assert.equal(Object.hasOwn(plan,'privateInitialEnv'),false);
 const externalBytes=await read(current,'stage/scripts/external-runtime-pins.json');
 assert.equal(sha(externalBytes),'625255ee7ca44053f6bd6d3219b74436a3b5a5036500962fd77dc9673748a84c');
 const external=JSON.parse(String(externalBytes)),pins=new Map(plan.inputPins.map(pin=>[pin.path,pin]));
 assert.equal(external.length,512);assert.equal(pins.size,plan.inputPins.length);
 for(const pin of external)assert.deepEqual(pins.get(pin.path),pin);
 for(const file of [plan.backend.jar,plan.backend.jdk21,plan.browser.modulePath,plan.browser.executablePath,...plan.browser.files.map(pin=>pin.path)])assert(pins.has(file),'required external runtime pin missing: '+file);
 const sources=[...await filesUnder(current+'/stage')].map(file=>'stage/'+file).concat('build-proposal.mjs');
 assert.equal(plan.inputPins.length,sources.length+512);
 for(const relative of sources){
  const file=path.join(current,relative);
  assert.deepEqual(pins.get(file),{path:file,realpath:file,sha256:sha(await fs.readFile(file))},'current source binding mismatch: '+relative);
 }
 const {planSha256,...payload}=plan;
 const {canonical}=await import('../stage/scripts/migration-case-support.mjs');
 assert.equal(planSha256,sha(canonical(payload)));
});
