import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {defineMigrationPlan,packageRoot,sharedRoot} from './scripts/migration-plan.mjs';
const originalRoot='/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-runtime-bindings-completion-20261014-01';
const originalProposal=originalRoot+'/migration142143/evidence/A142-PROPOSAL.json';
const hash=b=>createHash('sha256').update(b).digest('hex');
export async function buildProposal({runId='a14210181550'}={}){
 const bytes=await fs.readFile(originalProposal);
 assert.equal(hash(bytes),'d61a2de590b918faa13ef16858c96cd303522034013a5f4f2615ff0a7a6e67f7','original proposal changed');
 const old=JSON.parse(bytes),pins=new Map();
 const rebind=p=>p===originalRoot+'/a141/stage/scripts/a141-manual-provider.mjs'?packageRoot+'/scripts/agent-provider.mjs':p.replace(originalRoot+'/a141/stage',sharedRoot).replace(originalRoot+'/migration142143',packageRoot);
 for(const pin of old.inputPins){
  assert.equal(hash(await fs.readFile(pin.path)),pin.sha256,'inherited dependency changed');
  const file=rebind(pin.path),realpath=await fs.realpath(file),stat=await fs.lstat(file);
  assert.equal(realpath,file);assert(stat.isFile()&&!stat.isSymbolicLink());
  pins.set(file,{path:file,realpath,sha256:hash(await fs.readFile(file))});
 }
 for(const file of [packageRoot+'/build-proposal.mjs',packageRoot+'/scripts/helpers/agent-ui-login.mjs']){
  assert.equal(await fs.realpath(file),file);assert((await fs.lstat(file)).isFile());
  pins.set(file,{path:file,realpath:file,sha256:hash(await fs.readFile(file))});
 }
 // These are the unchanged business assertions, SQL semantics and backend settings.
 for(const file of ['a142-case.mjs','a143-case.mjs','case-common.mjs','BACKEND-TEMPLATE.properties'])
  assert.equal(hash(await fs.readFile(packageRoot+'/scripts/'+file)),hash(await fs.readFile(originalRoot+'/migration142143/scripts/'+file)),'business source changed');
 const frontend=structuredClone(old.frontend);frontend.assetRoot=sharedRoot+'/frontend/dist';
 const dependencies={inputPins:[...pins.values()].sort((a,b)=>a.path.localeCompare(b.path)),frontend,browser:old.browser};
 return defineMigrationPlan({task:'A142',runId,dependencies});
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){
 assert.equal(process.argv.length,3,'usage: build-proposal.mjs NEW_OUTPUT_DIRECTORY');
 const plan=await buildProposal(),out=path.resolve(process.argv[2]);await fs.mkdir(out,{mode:0o700});
 await fs.writeFile(out+'/A142-PROPOSAL.json',JSON.stringify(plan,null,2)+'\n',{flag:'wx',mode:0o600});
 await fs.writeFile(out+'/A142-NOT-APPROVED.json',JSON.stringify({source:'A142',runId:plan.runId,planSha256:plan.planSha256,mode:plan.mode,budget:plan.budget,operatorScope:plan.operatorScope,approved:false,ready:false,initializeSeedAdmin:false,futureApprovalId:null},null,2)+'\n',{flag:'wx',mode:0o600});
 console.log(JSON.stringify({planSha256:plan.planSha256,pins:plan.inputPins.length,approved:false}));
}
