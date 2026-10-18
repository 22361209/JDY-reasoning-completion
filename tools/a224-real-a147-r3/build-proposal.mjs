import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {buildMigrationPlan} from './stage/scripts/migration-run.mjs';

const packageRoot=path.dirname(fileURLToPath(import.meta.url));
const originalProposal='/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-runtime-bindings-completion-20261014-01/migration147151/evidence/A147-PROPOSED-PLAN.json';
const originalProposalSha256='f66dec59b7754229e2dbcfcdcbb3594bcf31b77b83611e3f37504b012f61c3f6';
const reviewedLeafSha256='66a4cdf737ec1c87a61b109ca3dac4e2eaca2bbe728281471dd5d59215bab1f2';
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
async function readCanonicalFile(file){
 const stat=await fs.lstat(file);
 assert(stat.isFile()&&!stat.isSymbolicLink(),'regular nonsymlink input required');
 assert.equal(await fs.realpath(file),file,'canonical input path required');
 return fs.readFile(file);
}

export async function buildProposal({task='A147',runId='a14710190116'}={}){
 assert.equal(task,'A147','A147_ONLY');assert.equal(runId,'a14710190116','A147_EXACT_RUN');
 const bytes=await readCanonicalFile(originalProposal);
 assert.equal(hash(bytes),originalProposalSha256,'original A147 proposal changed');
 const old=JSON.parse(bytes);
 assert.equal(old.task,'A147');assert.equal(old.mode,'restore_only');
 assert(Array.isArray(old.inputPins)&&old.inputPins.length===532,'original 532 input pins required');
 assert.equal(new Set(old.inputPins.map(pin=>pin.path)).size,532,'original pin paths must be unique');
 for(const pin of old.inputPins){
  assert.equal(pin.path,pin.realpath,'original canonical pin required');
  assert.match(pin.sha256,/^[a-f0-9]{64}$/);
  assert.equal(hash(await readCanonicalFile(pin.path)),pin.sha256,'original A147 input changed');
 }
 assert.equal(hash(await readCanonicalFile(packageRoot+'/stage/scripts/a147-native-case.mjs')),reviewedLeafSha256,'A147 reviewed new-tenant leaf changed');
 // Entry owns current source/external closure construction and validation. This
 // wrapper supplies no authority, claim, resources or private credentials.
 return buildMigrationPlan({task:'A147',runId:'a14710190116'});
}

if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){
 assert.equal(process.argv.length,3,'usage: build-proposal.mjs NEW_OUTPUT_DIRECTORY');
 const plan=await buildProposal(),out=path.resolve(process.argv[2]);
 await fs.mkdir(out,{mode:0o700});
 await fs.writeFile(out+'/A147-PROPOSAL.json',JSON.stringify(plan,null,2)+'\n',{flag:'wx',mode:0o600});
 await fs.writeFile(out+'/A147-NOT-APPROVED.json',JSON.stringify({source:'A147',runId:plan.runId,planSha256:plan.planSha256,mode:plan.mode,budget:plan.budget,operatorScope:plan.operatorScope,approved:false,ready:false,initializeSeedAdmin:false,futureApprovalId:null},null,2)+'\n',{flag:'wx',mode:0o600});
 console.log(JSON.stringify({planSha256:plan.planSha256,pins:plan.inputPins.length,approved:false}));
}
