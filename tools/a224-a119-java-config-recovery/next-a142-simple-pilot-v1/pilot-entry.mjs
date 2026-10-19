// Single native entry, finite public result. Importing never starts an operation.
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import {constants} from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {runApprovedDocument} from './scripts/run-approved-document.mjs';
import {collectPilotResult} from './scripts/pilot-report.mjs';
import {safeFailure} from './scripts/pilot-contract.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex');
const signature=s=>['dev','ino','size','mode','uid','nlink','mtimeMs','ctimeMs'].map(k=>s[k]);
const same=(a,b)=>JSON.stringify(signature(a))===JSON.stringify(signature(b));
async function readPublic(file){
 assert(path.isAbsolute(file)&&path.normalize(file)===file);const before=await fs.lstat(file);assert(before.isFile()&&!before.isSymbolicLink()&&before.uid===process.getuid()&&before.nlink===1&&!(before.mode&0o022)&&before.size>0&&before.size<=8*1024*1024&&await fs.realpath(file)===file);let fd;
 try{fd=await fs.open(file,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);assert(same(before,await fd.stat()));const bytes=await fd.readFile();assert(bytes.length===before.size&&same(before,await fd.stat())&&same(before,await fs.lstat(file)));return {bytes,value:JSON.parse(bytes),pin:{path:file,sha256:hash(bytes),bytes:bytes.length}};}finally{if(fd)await fd.close();}
}
async function readPin(pin){assert(pin&&typeof pin.path==='string'&&/^[a-f0-9]{64}$/.test(pin.sha256)&&Number.isSafeInteger(pin.bytes));const value=await readPublic(pin.path);assert.deepEqual(value.pin,{path:pin.path,sha256:pin.sha256,bytes:pin.bytes});return value.value;}
async function saveResult(file,value){const fd=await fs.open(file,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);const bytes=Buffer.from(JSON.stringify(value,null,2)+'\n');try{await fd.writeFile(bytes);await fd.sync();}finally{await fd.close();}const dir=await fs.open(path.dirname(file),constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW);try{await dir.sync();}finally{await dir.close();}return {path:file,sha256:hash(bytes),bytes:bytes.length};}
export async function main(args){
 assert(args.length===2&&args[0]==='--spec');const bound=await readPublic(args[1]),spec=bound.value;assert(spec.task==='A142'&&spec.status==='AUTHORIZED_SINGLE_ATTEMPT'&&/^[a-f0-9]{32}$/.test(spec.runId)&&['short','full'].includes(spec.mode));
 const proposal=await readPin(spec.proposalPin),approval=await readPin(spec.approvalPin),ready=(await readPublic(spec.readyPath)).value;await readPin(spec.sourceFreezePin);const review=(await readPublic(spec.preflightReviewPath)).value;
 assert(review.task==='A142'&&review.runId===spec.runId&&review.actualRunApproved===true&&review.openP1===0&&review.openP2===0);assert.deepEqual(review.specPin,bound.pin);assert.deepEqual(review.sourceFreezePin,spec.sourceFreezePin);assert(proposal.runId===spec.runId&&proposal.inputs.executionMode===spec.mode&&proposal.executionMode===spec.mode);
 const ownEntry=await fs.readFile(fileURLToPath(import.meta.url));assert(spec.entryPin&&spec.entryPin.path===fileURLToPath(import.meta.url)&&spec.entryPin.sha256===hash(ownEntry)&&spec.entryPin.bytes===ownEntry.length);
 let raw,entryFailure=null;try{raw=await runApprovedDocument({proposal,approval,ready,approvalFile:spec.approvalPin.path,onHumanHandoff:async()=>{}});}catch(error){entryFailure=safeFailure(error,'APPROVED_ENTRY');}
 const result=await collectPilotResult(raw,spec.runId,proposal,spec.mode,{entryFailure});const resultPin=await saveResult(spec.outputRoot+'/evidence/A142-RESULT.json',result);
 process.stdout.write(JSON.stringify({task:'A142',runId:spec.runId,mode:spec.mode,resultPin,ok:result.ok,driverUsable:result.driverUsable,original20Accepted:result.original20Accepted})+'\n');return result.ok?0:1;
}
if(process.argv[1]===fileURLToPath(import.meta.url)){try{process.exitCode=await main(process.argv.slice(2));}catch{process.stdout.write(JSON.stringify({task:'A142',status:'REFUSED_RETAIN',code:'A142_SIMPLE_ENTRY_REFUSED'})+'\n');process.exitCode=1;}}
