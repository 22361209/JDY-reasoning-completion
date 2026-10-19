import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {defineHumanOnlyPlan,admitHumanOnlyPlan,humanOnlyBudget} from './stage/scripts/human-only-driver.mjs';

export const outputRoot='/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-real-a135-20261019-0900';
const packageRoot=path.dirname(fileURLToPath(import.meta.url));
const oldPath='/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-b4-human-only-offline-20261012-01/evidence/PROPOSED-PLAN.json';
const oldSha='ed730fb82dca635526f674d97f3ea8ff2c6b071617ed70fa580c21bf1ddf261b';
const externalSha='143720c6344aef7b5331d165299b76cf8874f4b19b90823637ab5e759fae3089';
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
async function pin(file){
 const before=await fs.lstat(file);assert(before.isFile()&&!before.isSymbolicLink());assert.equal(await fs.realpath(file),file);
 const bytes=await fs.readFile(file),after=await fs.lstat(file);assert(['dev','ino','size','mtimeMs','ctimeMs'].every(k=>before[k]===after[k]));
 return {path:file,realpath:file,sha256:hash(bytes),bytes:bytes.length};
}
async function sourceFiles(dir){const rows=[];for(const e of (await fs.readdir(dir,{withFileTypes:true})).sort((a,b)=>a.name.localeCompare(b.name))){assert(!e.isSymbolicLink());const f=path.join(dir,e.name);if(e.isDirectory())rows.push(...await sourceFiles(f));else {assert(e.isFile()&&f.endsWith('.mjs'));rows.push(f);}}return rows;}
// Read-only construction: no resources, credentials, authentication or claim consumption.
export async function buildPlan(){
 assert.equal((await pin(oldPath)).sha256,oldSha);const old=JSON.parse(await fs.readFile(oldPath,'utf8'));
 const externalPath=packageRoot+'/EXTERNAL-INPUTS.json';assert.equal((await pin(externalPath)).sha256,externalSha);const ext=JSON.parse(await fs.readFile(externalPath,'utf8'));
 for(const alias of ext.runtimeAliases){assert((await fs.lstat(alias.path)).isSymbolicLink());assert.equal(await fs.readlink(alias.path),alias.target);assert.equal(await fs.realpath(alias.path),alias.realpath);}
 const inputs=new Map();
 for(const expected of [...old.artifactPins,...ext.runtimeFiles,...ext.frontend]){const actual=await pin(expected.path);assert.equal(actual.sha256,expected.sha256);if(expected.bytes!==undefined)assert.equal(actual.bytes,expected.bytes);inputs.set(actual.path,actual);}
 for(const file of [...await sourceFiles(packageRoot+'/stage/scripts'),fileURLToPath(import.meta.url),externalPath]){const p=await pin(file);inputs.set(p.path,p);}
 const operatorAuthorization=await pin(outputRoot+'/CONTINUATION-AUTHORIZATION.json');
 const plan=defineHumanOnlyPlan({...old,runId:'03bda800209b',runDir:'/private/tmp/a135-agent-03bda800209b',sourceRoot:outputRoot+'/actual/project',inputPins:[...inputs.values()],jar:old.backend.jar,jdk21:old.backend.jdk21,humanWaitMs:60000,maximumWallMs:1800000,operatorAuthorization});
 const planSha256=hash(JSON.stringify(plan));
 const approval={status:'APPROVED',id:'a135-agent-03bda800209b-one',scope:plan.approvalScope,runId:plan.runId,planSha256,budget:humanOnlyBudget,oneRun:true,initialProvisioning:true,automaticPasswordLogin:true,authenticationOperator:'codex',normalUiOnly:true,formalWrites:false,claimDirectory:plan.runDir+'-approval',authorizationSource:operatorAuthorization};
 const ready={status:'CODEX_OPERATOR_READY',operator:'codex',runId:plan.runId,authenticationMethod:'normal-ui-password',userInstructionsSha256:operatorAuthorization.sha256};
 admitHumanOnlyPlan(plan,approval,ready);
 return {plan,approval,ready,planSha256};
}
if(process.argv[1]&&pathToFileURL(path.resolve(process.argv[1])).href===import.meta.url){
 assert.equal(process.argv.length,2,'This builder has a fixed output destination');const built=await buildPlan();
 for(const [name,value] of [['A135-PLAN.json',built.plan],['A135-APPROVAL.json',built.approval],['A135-READY.json',built.ready]])await fs.writeFile(outputRoot+'/evidence/'+name,JSON.stringify(value,null,2)+'\n',{flag:'wx',mode:0o600});
 console.log(JSON.stringify({runId:built.plan.runId,planSha256:built.planSha256,inputPins:built.plan.inputPins.length,actualRuns:0,claimsConsumed:0}));
}
