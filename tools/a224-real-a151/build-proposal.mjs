import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {buildMigrationPlan} from './stage/scripts/migration-run.mjs';

const packageRoot=path.dirname(fileURLToPath(import.meta.url));
const originalProposal='/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-runtime-bindings-completion-20261014-01/migration147151/evidence/A151-PROPOSED-PLAN.json';
const originalProposalSha256='c461a922b40c72b652c1829616add82525e0c5d7103fcd474853a51701fca82d';
const originalLeafSha256='3008f910a4fd20125e6cf2421887ad758cd602ff8e5d1cd9418f312d966dbd9d';
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
async function readCanonicalFile(file){
 const stat=await fs.lstat(file);
 assert(stat.isFile()&&!stat.isSymbolicLink(),'regular nonsymlink input required');
 assert.equal(await fs.realpath(file),file,'canonical input path required');
 return fs.readFile(file);
}

export async function buildProposal({task='A151',runId='a15110190133'}={}){
 assert.equal(task,'A151','A151_ONLY');assert.equal(runId,'a15110190133','A151_EXACT_RUN');
 const bytes=await readCanonicalFile(originalProposal);
 assert.equal(hash(bytes),originalProposalSha256,'original A151 proposal changed');
 const old=JSON.parse(bytes);
 assert.equal(old.task,'A151');assert.equal(old.mode,'restore_only');
 assert(Array.isArray(old.inputPins)&&old.inputPins.length===665,'original 665 input pins required');
 assert.equal(new Set(old.inputPins.map(pin=>pin.path)).size,665,'original pin paths must be unique');
 for(const pin of old.inputPins){
  assert.equal(pin.path,pin.realpath,'original canonical pin required');
  assert.match(pin.sha256,/^[a-f0-9]{64}$/);
  assert.equal(hash(await readCanonicalFile(pin.path)),pin.sha256,'original A151 input changed');
 }
 assert.equal(hash(await readCanonicalFile(packageRoot+'/stage/scripts/a151-native-case.mjs')),originalLeafSha256,'A151 original business leaf changed');
 // Entry owns current source/external closure construction and validation. This
 // wrapper supplies no authority, claim, resources or private credentials.
 return buildMigrationPlan({task:'A151',runId:'a15110190133'});
}

if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){
 assert.equal(process.argv.length,3,'usage: build-proposal.mjs NEW_OUTPUT_DIRECTORY');
 const plan=await buildProposal(),out=path.resolve(process.argv[2]);
 await fs.mkdir(out,{mode:0o700});
 await fs.writeFile(out+'/A151-PROPOSAL.json',JSON.stringify(plan,null,2)+'\n',{flag:'wx',mode:0o600});
 await fs.writeFile(out+'/A151-NOT-APPROVED.json',JSON.stringify({source:'A151',runId:plan.runId,planSha256:plan.planSha256,mode:plan.mode,budget:plan.budget,operatorScope:plan.operatorScope,approved:false,ready:false,initializeSeedAdmin:false,futureApprovalId:null},null,2)+'\n',{flag:'wx',mode:0o600});
 console.log(JSON.stringify({planSha256:plan.planSha256,pins:plan.inputPins.length,approved:false}));
}
