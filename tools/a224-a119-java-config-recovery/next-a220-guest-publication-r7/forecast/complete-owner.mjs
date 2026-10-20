// Public file-only forecast. Never invoke builder, initializer, native or browser IO.
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import {constants} from 'node:fs';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';

const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const PRODUCT='/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository';
const LIMIT=1048576,MAX_PUBLIC_BYTES=16*1024*1024;
const hash=b=>createHash('sha256').update(b).digest('hex');
const signature=s=>['dev','ino','size','mode','uid','nlink','mtimeNs','ctimeNs'].map(k=>String(s[k]));
const same=(a,b)=>JSON.stringify(signature(a))===JSON.stringify(signature(b));
const pin=(p,b)=>({path:p,sha256:hash(b),bytes:b.length});
const row=(p,digest)=>({path:p,realpath:p,sha256:digest});
const sourcePins={
 'document-proposal.mjs':'ab19b30de35ea6b394da57f0a2556c9695f475335fedbf0988fe2466b2f234e3',
 'initialize-document-run.mjs':'833f3b1687949b8d2fbd3fdbf280559470672b0c1e7262fee4fd099eb473bfa1',
 'prepare-document-inputs.mjs':'1b196f792c0a51a73239fdb55feda9c37b0ee471cc9ad47bab4b7e1242ce0349',
 'document-native-driver.mjs':'c1d17496a33c8d21d58481e8a058a9c18c49ef434fde5dea3fd7d4e40ecf3355',
 'document-owner-publication.mjs':'7d51517b66df8737c8ad1d473df6e5c1949532725cf065c39628f31ae2071f9e'};

async function readPublic(p){
 assert(path.isAbsolute(p)&&path.normalize(p)===p&&await fs.realpath(p)===p);
 const before=await fs.lstat(p,{bigint:true});assert(before.isFile()&&before.uid===BigInt(process.getuid())&&before.nlink===1n&&(before.mode&0o022n)===0n&&before.size<=BigInt(MAX_PUBLIC_BYTES));
 const fd=await fs.open(p,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
 try{assert(same(before,await fd.stat({bigint:true})));const b=await fd.readFile();assert(BigInt(b.length)===before.size&&same(before,await fd.stat({bigint:true}))&&same(before,await fs.lstat(p,{bigint:true})));return b;}finally{await fd.close();}
}
async function absent(p){try{await fs.lstat(p);return false;}catch(e){if(e.code==='ENOENT')return true;throw e;}}
async function output(p,value){
 assert(path.isAbsolute(p)&&path.normalize(p)===p&&p.endsWith('.json')&&await fs.realpath(path.dirname(p))===path.dirname(p));
 const dir=await fs.lstat(path.dirname(p));assert(dir.isDirectory()&&dir.uid===process.getuid()&&(dir.mode&0o777)===0o700);
 const b=Buffer.from(JSON.stringify(value,null,2)+'\n');assert(b.length<=MAX_PUBLIC_BYTES);
 const fd=await fs.open(p,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);
 try{await fd.writeFile(b);await fd.sync();}finally{await fd.close();}
 const d=await fs.open(path.dirname(p),constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW);try{await d.sync();}finally{await d.close();}
}

async function main(){
 const args=process.argv.slice(2);assert(args.length===4&&args[0]==='--proposal'&&args[2]==='--output');
 const proposalFile=args[1],outputFile=args[3];assert(path.dirname(path.dirname(proposalFile))===ROOT+'/evidence'&&/^codex-ui-[A-Za-z0-9_-]+$/.test(path.basename(path.dirname(proposalFile)))&&path.basename(proposalFile)==='A220-PROPOSAL.json');
 const forecastFile=fileURLToPath(import.meta.url),forecastPin=pin(forecastFile,await readPublic(forecastFile)),producerPins=[];
 for(const [name,expected]of Object.entries(sourcePins)){const f=ROOT+'/scripts/'+name,b=await readPublic(f);assert.equal(hash(b),expected);producerPins.push(pin(f,b));}
 // This unchanged module defines only pure canonical projection and serialization.
 const {compactCanonicalOwnerPins,serializeCompactOwnerPublication,OWNER_PUBLICATION_LIMIT}=await import(pathToFileURL(ROOT+'/scripts/document-owner-publication.mjs'));assert.equal(OWNER_PUBLICATION_LIMIT,LIMIT);
 const proposalBytes=await readPublic(proposalFile),proposal=JSON.parse(proposalBytes),inputs=proposal.inputs;
 assert.equal(proposal.task,'A220');assert.equal(inputs.proposalPath,proposalFile);assert.equal(proposal.runId,hash('A224:20261018:admin-context-reuse:A220:'+proposalFile).slice(0,32));
 assert.equal(proposal.runDir,'/private/tmp/a220-'+proposal.runId);assert.equal(proposal.sourceRoot,proposal.runDir+'/project');assert.equal(proposal.privateRoot,proposal.runDir+'/private');assert.equal(proposal.claimDirectory,proposal.runDir+'-approval');assert.equal(proposal.formalProject,PRODUCT);
 assert.deepEqual(proposal.ports,{backend:19520,frontend:16520,pg:55320,redis:64320});
 assert.equal(proposal.actors.length,8);assert(['publication','short','full','prefix'].includes(proposal.executionMode));assert.equal(proposal.budget.normalUiLogins,proposal.executionMode==='full'?26:proposal.executionMode==='short'?3:proposal.executionMode==='prefix'?2:0);assert.equal(proposal.budget.normalUiVoidConfirmations,proposal.executionMode==='full'?3:0);assert.equal(proposal.budget.adjustmentRequests,0);
 if(proposal.executionMode==='prefix'){assert.equal(proposal.budget.createdUsers,3);assert.equal(proposal.budget.customRoles,6);assert.equal(proposal.budget.ownedTenants,1);assert.equal(proposal.budget.users,8);}
 assert(await absent(proposal.runDir)&&await absent(proposal.claimDirectory));assert(!outputFile.startsWith(proposal.runDir+'/')&&!outputFile.startsWith(proposal.claimDirectory+'/'));
 assert.equal(inputs.frontendVariant.fileCount,206);assert.equal(inputs.frontendFiles.length,206);assert.equal(inputs.frontendDist,'/private/tmp/a220-frontend-inspection-20261019/dist');
 const original=inputs.inputPins.map(({path,realpath,sha256})=>({path,realpath,sha256}));compactCanonicalOwnerPins(original);
 const sources=new Map(original.map(p=>[p.path,p]));assert.equal(sources.size,original.length);
 const checked=new Map();
 async function approvedSource(file){
  const expected=sources.get(file);assert(expected,'FORECAST_SOURCE_NOT_IN_PROPOSAL');
  if(!checked.has(file)){const b=await readPublic(file);assert.equal(hash(b),expected.sha256);checked.set(file,pin(file,b));}
  return expected.sha256;
 }
 const prepared=[...original,row(proposalFile,hash(proposalBytes)),row(proposal.claimDirectory+'/claim.json','0'.repeat(64)),row(proposal.privateRoot+'/actor-hashes.json','0'.repeat(64))];
 const copies=[];
 async function copy(from,relative){assert(!path.isAbsolute(relative)&&path.normalize(relative)===relative&&!relative.startsWith('../'));copies.push(row(proposal.sourceRoot+'/'+relative,await approvedSource(from)));}
 const leaf='a220-document-role-regression.mjs',helpers=['regression-owned-account-set-fixture.mjs','a220-admin-context-reuse.mjs'];
 await copy(ROOT+'/candidate/scripts/'+leaf,'scripts/'+leaf);
 for(const name of helpers)await copy(ROOT+'/candidate/scripts/helpers/'+name,'scripts/helpers/'+name);
 const leafBytes=await readPublic(ROOT+'/candidate/scripts/'+leaf);assert.equal(hash(leafBytes),sources.get(ROOT+'/candidate/scripts/'+leaf).sha256);const leafText=leafBytes.toString('utf8');
 const needed=new Set(['config/effective-feature-scope.json','config/feature-delivery-status.json','config/regression-manifest.json']);
 for(const match of leafText.match(/const sourcePaths = \[([\s\S]*?)\];/)[1].matchAll(/'([^']+)'/g))if(match[1]!=='scripts/'+leaf&&!helpers.some(name=>match[1]==='scripts/helpers/'+name))needed.add(match[1]);
 assert.equal(needed.size,23);for(const relative of needed)await copy(PRODUCT+'/'+relative,relative);
 await copy(PRODUCT+'/scripts/'+leaf,'original/'+leaf+'.txt');
 const assets=[],directories=[];
 async function walk(dir,relative=''){
  const before=await fs.lstat(dir,{bigint:true});assert(before.isDirectory()&&!before.isSymbolicLink()&&await fs.realpath(dir)===dir);directories.push({dir,before});
  for(const e of await fs.readdir(dir,{withFileTypes:true})){assert(!e.isSymbolicLink());const r=path.join(relative,e.name);if(e.isDirectory())await walk(path.join(dir,e.name),r);else{assert(e.isFile());assets.push(r);}}
 }
 await walk(inputs.frontendDist);assert.deepEqual([...assets].sort(),inputs.frontendFiles.map(p=>p.relative).sort());
 for(const relative of assets){const declared=inputs.frontendFiles.find(p=>p.relative===relative);assert.equal(await approvedSource(inputs.frontendDist+'/'+relative),declared.sha256);await copy(inputs.frontendDist+'/'+relative,'frontend/dist/'+relative);}
 assert.equal(copies.length,233);prepared.push(...copies);
 const modules=(await fs.readdir(ROOT+'/scripts')).filter(n=>n.endsWith('.mjs')).sort();assert.equal(modules.length,13);
 assert.deepEqual(modules.map(n=>ROOT+'/scripts/'+n),original.filter(p=>path.dirname(p.path)===ROOT+'/scripts'&&p.path.endsWith('.mjs')).map(p=>p.path).sort());
 for(const name of modules){const f=ROOT+'/scripts/'+name;prepared.push(row(f,await approvedSource(f)));}
 assert(sources.has(inputs.acceptedJar.path)&&sources.get(inputs.acceptedJar.path).sha256===inputs.acceptedJar.sha256);
 prepared.push(row(proposal.runDir+'/app.jar',inputs.acceptedJar.sha256),row(proposal.runDir+'/main/backend.properties','0'.repeat(64)));
 assert.equal(prepared.length,original.length+251);
 const identities=new Map();for(const p of prepared){if(identities.has(p.path))assert.deepEqual(identities.get(p.path),p);identities.set(p.path,p);}assert.equal(identities.size,original.length+238);
 const published=compactCanonicalOwnerPins(prepared);assert.equal(published.length,prepared.length);published.forEach((p,i)=>assert.deepEqual(p,{path:prepared[i].path,sha256:prepared[i].sha256}));
 const longWidth=9000000000000000000;assert.equal(JSON.stringify(longWidth).length,19);
 const sizes=[];let maximum=null;
 for(const actor of proposal.actors){
  assert(/^[a-f0-9-]{36}$/.test(actor.userId)&&typeof actor.username==='string'&&actor.username.length<=59&&/^[\x20-\x7e]+$/.test(actor.username));
  const owner={acquiredAt:'9999-12-31T23:59:59.999Z',artifactBaseline:null,childDetachedSpawnLedger:null,childPid:2147483647,childProcessFingerprint:'0'.repeat(64),childProcessGuardToken:'',childProcessLedger:[],diagnosticError:'',childScript:proposal.sourceRoot+'/scripts/'+leaf,executionBaseline:prepared,latestPublication:null,ownerRevision:longWidth,parentProcessFingerprint:'0'.repeat(64),pid:2147483647,requestFenceControlDigest:'0'.repeat(64),requestFenceGeneration:longWidth,runId:proposal.runId,secretDir:'/tmp/jdy-erp-regression-suite.lock/private',state:'running-child',tier:'a220-targeted',updatedAt:'9999-12-31T23:59:59.999Z',userId:actor.userId,username:actor.username};
  assert.equal(Object.keys(owner).length,23);const text=JSON.stringify({...owner,executionBaseline:published})+'\n',utf8=Buffer.byteLength(text),utf16=text.length,fit=utf8<=LIMIT&&utf16<=LIMIT;
  if(fit)assert.equal(serializeCompactOwnerPublication(owner),text);
  sizes.push({actorLabel:actor.label,utf8BytesUpperBound:utf8,javaUtf16CodeUnitsUpperBound:utf16,withinOriginalLimits:fit});if(!maximum||utf8>maximum.utf8)maximum={utf8,utf16,owner:JSON.parse(text)};
 }
 for(const {dir,before}of directories){assert(same(before,await fs.lstat(dir,{bigint:true})));assert.equal(await fs.realpath(dir),dir);}
 for(const p of checked.values())assert.deepEqual(pin(p.path,await readPublic(p.path)),p);
 for(const p of producerPins)assert.deepEqual(pin(p.path,await readPublic(p.path)),p);
 assert.deepEqual(pin(forecastFile,await readPublic(forecastFile)),forecastPin);
 assert.deepEqual(pin(proposalFile,await readPublic(proposalFile)),pin(proposalFile,proposalBytes));assert(await absent(proposal.runDir)&&await absent(proposal.claimDirectory));
 const fit=sizes.every(p=>p.withinOriginalLimits);
 const receipt={task:'A220_COMPLETE_OWNER_FORECAST',runId:proposal.runId,status:fit?'PUBLIC_FORECAST_WITHIN_ORIGINAL_LIMIT':'PUBLIC_FORECAST_EXCEEDS_ORIGINAL_LIMIT',actualRunApproved:false,proposalPin:pin(proposalFile,proposalBytes),producerPins,proposalInputs:original.length,preparedPinsCount:prepared.length,preparedUniquePaths:identities.size,duplicateModuleRows:13,targetCopies:233,completePreparedPinForecast:prepared,preparedArraySha256:hash(JSON.stringify(prepared)),publishedArraySha256:hash(JSON.stringify(published)),publishedRowPathDigestOrderAndDuplicatesPreserved:true,ownerFields:23,ownerLengthBoundTemplateNotActualOwner:maximum.owner,allEightActorBounds:sizes,utf8BytesUpperBound:Math.max(...sizes.map(s=>s.utf8BytesUpperBound)),javaUtf16CodeUnitsUpperBound:Math.max(...sizes.map(s=>s.javaUtf16CodeUnitsUpperBound)),limitUnchanged:LIMIT,unknownDigestLengthPlaceholdersOnly:[proposal.claimDirectory+'/claim.json',proposal.privateRoot+'/actor-hashes.json',proposal.runDir+'/main/backend.properties'],metadataBounds:'Dates24;pid10;revision/generation19 numeric digits;hashes64ASCII. These are length bounds,not observed metadata or an initialization receipt.',allProposalInputContentsRehashed:false,derivedCopySourcesAndModuleContentsRehashed:checked.size,fullOriginalScopeIdentityAndRestorationChecksStillRequired:true,credentialsOrClaimsOrTargetFilesCreated:0,nativeCommands:0,databaseCommands:0,browserStarts:0,httpRequests:0,privateReads:0,wholeAccepted:false,cleanupAccepted:false,reuseApproved:false};
 receipt.forecastSourcePin=forecastPin;
 await output(outputFile,receipt);console.log(JSON.stringify({task:receipt.task,status:receipt.status,proposalInputs:original.length,preparedPinsCount:prepared.length,utf8BytesUpperBound:receipt.utf8BytesUpperBound,javaUtf16CodeUnitsUpperBound:receipt.javaUtf16CodeUnitsUpperBound,actualRunApproved:false}));if(!fit)process.exitCode=1;
}
main().catch(()=>{console.log(JSON.stringify({task:'A220_COMPLETE_OWNER_FORECAST',status:'REFUSED',code:'A220_PUBLIC_FORECAST_REFUSED',actualRunApproved:false}));process.exitCode=1;});
