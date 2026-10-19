import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import {constants} from 'node:fs';
import {randomBytes,pbkdf2Sync} from 'node:crypto';
import {fileURLToPath,pathToFileURL} from 'node:url';
import path from 'node:path';
import {documentSha,validateDocumentApproval,nativePlanFromProposal,renderDocumentProperties} from './document-proposal.mjs';
import {verifyInputPins} from './local-runtime.mjs';
import {prepareDocumentInputs} from './prepare-document-inputs.mjs';
import {documentPlanDigest} from './document-native-driver.mjs';
import {requireA142FinancePreparation} from './a142-finance-baseline-contract.mjs';
export async function claimDocumentOnce(proposal,approval,fsIO=fs){
 const directory=proposal.claimDirectory;assert.equal(directory,proposal.runDir+'-approval');try{await fsIO.mkdir(directory,{recursive:false,mode:0o700});}catch(e){if(e.code!=='EEXIST')throw e;}
 const st=await fsIO.lstat(directory);assert(st.isDirectory()&&!st.isSymbolicLink()&&(st.mode&0o777)===0o700&&st.uid===process.getuid());assert.equal(await fsIO.realpath(directory),directory);
 const file=directory+'/claim.json',handle=await fsIO.open(file,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);const receipt={status:'CONSUMED_NO_AUTOMATIC_RETRY',approvalId:approval.approvalId,runId:proposal.runId,proposalSha256:documentSha(proposal)};
 try{await handle.writeFile(JSON.stringify(receipt)+'\n');await handle.sync();}finally{await handle.close();}const dir=await fsIO.open(directory,constants.O_RDONLY|constants.O_NOFOLLOW);try{await dir.sync();}finally{await dir.close();}return {file,receipt};
}
export async function writePrivateDocumentFile(file,bytes,fsIO=fs){const fd=await fsIO.open(file,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);try{await fd.writeFile(bytes);await fd.sync();}finally{await fd.close();}const st=await fsIO.lstat(file);assert(st.isFile()&&!st.isSymbolicLink()&&(st.mode&0o777)===0o600&&st.uid===process.getuid());return {path:file,realpath:await fsIO.realpath(file),sha256:documentSha(bytes),identity:Object.fromEntries(['dev','ino','size','mtimeMs','ctimeMs'].map(k=>[k,st[k]]))};}
export async function initializeApprovedDocument({proposal,approval,ready,approvalFile,fsIO=fs,prepare=prepareDocumentInputs,signal,entropy=randomBytes,deriveKey=pbkdf2Sync}){
 requireA142FinancePreparation();
 // All admission, scope and pin checks precede the durable claim and random generation.
 const active=()=>assert(!signal?.aborted,'DOCUMENT_CANCELLED');active();
 validateDocumentApproval(proposal,approval,ready);await verifyInputPins(proposal.inputs.inputPins,fsIO);active();const originalBytes=await fsIO.readFile(proposal.inputs.proposalPath);assert.equal(documentSha(JSON.parse(originalBytes)),documentSha(proposal));const approvalBytes=await fsIO.readFile(approvalFile);assert.deepEqual(JSON.parse(approvalBytes),approval);
 active();const claimed=await claimDocumentOnce(proposal,approval,fsIO);active();const plan=nativePlanFromProposal(proposal,approval);plan.approvalFile=approvalFile;plan.approvalSha256=documentSha(approvalBytes);plan.initializationClaim={path:claimed.file,realpath:claimed.file,sha256:documentSha(JSON.stringify(claimed.receipt)+'\n')};
 for(const directory of [plan.runDir,proposal.privateRoot,plan.journalDirectory,plan.backend.tmpPath,plan.backend.controlPath,plan.runDir+'/main']){active();await fsIO.mkdir(directory,{recursive:false,mode:0o700});active();const s=await fsIO.lstat(directory);assert(s.isDirectory()&&!s.isSymbolicLink()&&(s.mode&0o777)===0o700&&s.uid===process.getuid());assert.equal(await fsIO.realpath(directory),directory);}
 const privateFiles=[],save=async(f,text)=>{active();const p=await writePrivateDocumentFile(f,text,fsIO);privateFiles.push(p);active();return p;};
 const hashes={},handoff=[];for(const actor of plan.actors){await new Promise(setImmediate);active();const password=entropy(24).toString('base64url'),salt=entropy(16),key=deriveKey(password,salt,600000,32,'sha256');hashes[actor.hashKey]='{pbkdf2-sha256-v1}'+Buffer.concat([salt,key]).toString('hex');salt.fill(0);key.fill(0);handoff.push(`${actor.label}\nUsername: ${actor.username}\nInitial password: ${password}`);}
 const hashPin=await save(plan.privateHashFile,JSON.stringify(hashes)+'\n');plan.privateHashSha256=hashPin.sha256;for(const k of Object.keys(hashes))hashes[k]='';
 await save(proposal.privateRoot+'/login-credentials.txt','Codex normal-UI only; use only the approved owned actor/account set shown by the original browser.\n\n'+handoff.join('\n\n')+'\n');handoff.fill('');
 const seedPassword=entropy(24).toString('base64url'),seedSalt=entropy(16),seedKey=deriveKey(seedPassword,seedSalt,600000,32,'sha256');const privateSeedAdminHash='{pbkdf2-sha256-v1}'+Buffer.concat([seedSalt,seedKey]).toString('hex');seedSalt.fill(0);seedKey.fill(0);plan.seedCredentialPin=await save(proposal.privateRoot+'/seed-login-credentials.txt','Codex normal-UI only; use only the approved owned actor/account set shown by the original browser.\n\na142_seed_baseline\nUsername: admin\nInitial password: '+seedPassword+'\n');
 const dbPassword=entropy(32).toString('base64url'),privateInput={privateSeedAdminHash,privateInitialEnv:{POSTGRES_DB:'jdy_erp',POSTGRES_USER:'jdy',POSTGRES_PASSWORD:dbPassword},privateFenceCapability:entropy(16).toString('hex'),privateOwnerCapability:entropy(32).toString('hex')};
 const privateInputFile=proposal.privateRoot+'/native-input.json';await save(privateInputFile,JSON.stringify(privateInput)+'\n');
 const properties=renderDocumentProperties(plan,dbPassword),config=await save(plan.runDir+'/main/backend.properties',properties);plan.backend.phaseConfigs[plan.task.toLowerCase()]={port:plan.ports.backend,configPath:config.path,sha256:config.sha256};
 active();await fsIO.copyFile(proposal.inputs.acceptedJar.path,plan.backend.jar,constants.COPYFILE_EXCL);active();assert.equal(documentSha(await fsIO.readFile(plan.backend.jar)),plan.backend.jarSha256);
 const controlBytes=await fsIO.readFile(proposal.inputs.controlClass.path);assert.equal(documentSha(controlBytes),proposal.inputs.controlClass.sha256);active();await writePrivateDocumentFile(plan.backend.controlPath+'/FenceControl.class',controlBytes,fsIO);plan.backend.controlDirectory={path:plan.backend.controlPath,realpath:plan.backend.controlPath,files:[{relative:'FenceControl.class',sha256:proposal.inputs.controlClass.sha256}]};
 plan.inputPins=[...proposal.inputs.inputPins,{path:plan.proposal.path,realpath:plan.proposal.path,sha256:documentSha(originalBytes)},plan.initializationClaim,hashPin].map(({path,realpath,sha256})=>({path,realpath,sha256}));
 active();await prepare(plan,{signal,fsIO});active();plan.privateCleanup=privateFiles;plan.scopeDigest=documentPlanDigest(plan);
 const initialization={status:'INITIALIZED_BY_APPROVED_RECIPE',task:plan.task,runId:plan.runId,proposalSha256:documentSha(proposal),scopeDigest:plan.scopeDigest,approvalSha256:plan.approvalSha256,initializerSha256:proposal.inputs.inputPins.find(p=>p.path===fileURLToPath(import.meta.url)).sha256};
 active();plan.initializationReceipt=await writePrivateDocumentFile(plan.runDir+'/initialization-receipt.json',JSON.stringify(initialization)+'\n',fsIO);
 active();await writePrivateDocumentFile(plan.runDir+'/document-plan.json',JSON.stringify(plan,null,2)+'\n',fsIO);
 return {plan,privateInput,privateInputFile,credentialHandoff:proposal.privateRoot+'/login-credentials.txt',actualAcceptance:false};
}
// This file defines initialization only. The approved-run entry invokes it after exact approval.
