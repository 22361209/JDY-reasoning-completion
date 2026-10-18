import assert from 'node:assert/strict';
import {readFile,writeFile,readdir,realpath,lstat} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {defineA141Plan} from './stage/scripts/a141-run.mjs';

const packet=path.dirname(fileURLToPath(import.meta.url));
const workspace='/Users/linzhenyue/Documents/Codex/2026-10-05/task';
export const outputRoot=path.join(workspace,'a224-agent-a141-20261018-1520');
const priorFile=path.join(workspace,'a224-runtime-bindings-completion-20261014-01/a141/evidence/RESTORE-ONLY-PLAN.json');
const digest=x=>createHash('sha256').update(x).digest('hex');
const canonical=x=>JSON.stringify(x,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a.localeCompare(b))):v);
export async function buildProposal(){
 const priorBytes=await readFile(priorFile);
 assert.equal(digest(priorBytes),'4adaa4a4f023a2083d51e21d33ee1f64e4b823bded375d9ebeb5962a36d05836');
 const prior=JSON.parse(priorBytes),runId='a14110181520',sourceRoot=path.join(packet,'stage');
 const input=JSON.parse(JSON.stringify(prior,(_,v)=>typeof v==='string'?v.replaceAll(prior.sourceRoot,sourceRoot).replaceAll(prior.runId,runId):v));
 input.evidenceRoot=path.join(outputRoot,`actual-${runId}`,'project');
 input.operatorScope={operator:'codex',normalUiPassword:true,userGrant:'user_authorized_20261018_codex_normal_ui_login'};
 for(const phase of Object.values(input.backend.phaseConfigs))phase.sha256=digest(phase.expectedProperties);
 const h=digest(`${runId}:1`),tenantId=`${h.slice(0,8)}-${h.slice(8,12)}-4${h.slice(13,16)}-a${h.slice(17,20)}-${h.slice(20,32)}`,tenantCode=`A141-MIG-${runId.toUpperCase()}`,backupName=`BK-${tenantCode}-${runId.toUpperCase()}`;
 input.manualScope={task:'A141',tenantId,tenantCode,backupName,requestAllowlist:[{method:'GET',path:'/api/system/session'},{method:'POST',path:`/api/system/account-sets/current/backups/${backupName}/restore`}]};
 input.manualScopeSha256=digest(canonical(input.manualScope));
 const pins=new Map();
 for(const pin of prior.inputPins){
  if(pin.path.startsWith(prior.sourceRoot+'/'))continue;
  assert.equal(await realpath(pin.path),pin.realpath,'EXTERNAL_PIN_REALPATH_DRIFT');
  assert.equal(digest(await readFile(pin.path)),pin.sha256,'EXTERNAL_PIN_CONTENT_DRIFT');pins.set(pin.path,pin);
 }
 async function tree(dir){for(const e of await readdir(dir,{withFileTypes:true})){const file=path.join(dir,e.name);if(e.isDirectory())await tree(file);else{assert(e.isFile()&&!e.isSymbolicLink(),'NEW_SOURCE_ALIAS_REFUSED');pins.set(file,{path:file,realpath:await realpath(file),sha256:digest(await readFile(file))});}}}
 await tree(sourceRoot);
 for(const file of [priorFile,fileURLToPath(import.meta.url),path.join(outputRoot,'AUTHORIZATION-CONTEXT.json')])pins.set(file,{path:file,realpath:await realpath(file),sha256:digest(await readFile(file))});
 input.inputPins=[...pins.values()];
 const plan=defineA141Plan(input);
 assert.equal(plan.budget.agentLogins,1);assert(!Object.hasOwn(plan.budget,'manualLogins'));
 return plan;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const proposal=await buildProposal(),file=path.join(outputRoot,'A141-PROPOSAL.json');
 await writeFile(file,JSON.stringify(proposal,null,2)+'\n',{flag:'wx',mode:0o600});
 const template={source:'A141',runId:proposal.runId,mode:proposal.mode,planSha256:proposal.planSha256,budget:proposal.budget,approved:false,initializeSeedAdmin:false,ready:false,operatorScope:proposal.operatorScope,futureApprovalId:null};
 await writeFile(path.join(outputRoot,'A141-APPROVAL-NOT-AUTHORIZED.json'),JSON.stringify(template,null,2)+'\n',{flag:'wx',mode:0o600});
 process.stdout.write(JSON.stringify({kind:'PROPOSAL_FROZEN',file,runId:proposal.runId,planSha256:proposal.planSha256,pins:proposal.inputPins.length,actualRun:false})+'\n');
}
