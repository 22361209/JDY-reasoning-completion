import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {hash} from './a153-source-freeze.mjs';
import {verifyEvidenceBundle} from './helpers/a208-evidence-bundle.mjs';
const lane=path.resolve(import.meta.dirname,'../..');
function directory(file){const s=fs.lstatSync(file);assert(s.isDirectory()&&!s.isSymbolicLink()&&fs.realpathSync(file)===file&&(file==='/private/tmp'?s.uid===0&&(s.mode&0o1777)===0o1777:s.uid===process.getuid()),'A153_EVIDENCE_DIRECTORY_IDENTITY');return {dev:s.dev,ino:s.ino,uid:s.uid};}
function exactDirectory(file,identity){assert.deepEqual(directory(file),identity,'A153_EVIDENCE_DIRECTORY_REPLACED');}
export function a153EvidencePaths(runId){assert(/^[a-f0-9]{32}$/.test(runId));return {evidenceRoot:'/private/tmp/a153-evidence-'+runId,deliveryRoot:path.join(lane,'actual',runId)};}
export function prepareA153Evidence(input){
 const expected=a153EvidencePaths(input.runId);assert(input.evidenceRoot===expected.evidenceRoot&&input.deliveryRoot===expected.deliveryRoot,'A153_EXACT_EVIDENCE_PATHS_REQUIRED');
 const parentIdentity=directory('/private/tmp');assert(!fs.existsSync(input.deliveryRoot),'A153_DELIVERY_ALREADY_EXISTS');
 fs.mkdirSync(input.evidenceRoot,{mode:0o700});const identity=directory(input.evidenceRoot);exactDirectory('/private/tmp',parentIdentity);
 assert((fs.lstatSync(input.evidenceRoot).mode&0o777)===0o700,'A153_PRIVATE_EVIDENCE_MODE');
 return {...expected,parentIdentity,identity,runId:input.runId};
}
export function removeA153Evidence(receipt){assert.deepEqual(a153EvidencePaths(receipt.runId),{evidenceRoot:receipt.evidenceRoot,deliveryRoot:receipt.deliveryRoot});exactDirectory('/private/tmp',receipt.parentIdentity);exactDirectory(receipt.evidenceRoot,receipt.identity);fs.rmSync(receipt.evidenceRoot,{recursive:true,force:false});}
function read(file){const a=fs.lstatSync(file);assert(a.isFile()&&!a.isSymbolicLink()&&a.nlink===1&&fs.realpathSync(file)===file,'A153_DELIVERY_REGULAR_FILE');const bytes=fs.readFileSync(file),b=fs.lstatSync(file);assert(a.dev===b.dev&&a.ino===b.ino&&a.size===b.size&&a.mtimeMs===b.mtimeMs&&a.ctimeMs===b.ctimeMs,'A153_DELIVERY_SOURCE_CHANGED');return bytes;}
function mkdir(file){fs.mkdirSync(file,{mode:0o700});directory(file);}
function syncDirectory(file){const fd=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);try{fs.fsyncSync(fd);}finally{fs.closeSync(fd);}}
/** Copy only the committed nonsecret envelope and exact diagnostics, never credentials. */
export async function deliverA153Evidence({receipt,identity,expectedScreenshots}){
 exactDirectory('/private/tmp',receipt.parentIdentity);exactDirectory(receipt.evidenceRoot,receipt.identity);
 const source=verifyEvidenceBundle({rootDir:receipt.evidenceRoot,runId:receipt.runId,expectedIdentity:identity,expectedScreenshots});
 const relative=source.relativeDirectory,logs=['fault','formal'].map(p=>`verification/logs/a208-${receipt.runId}-${p}-result.json`);logs.push(`verification/logs/a153-${receipt.runId}-native-cleanup.json`);
 const files=[...logs,`${relative}/formal.json`,`${relative}/fault.json`,...source.screenshots.map(s=>`${relative}/${s.path}`),`${relative}/commit.json`];
 assert(files.length===28&&new Set(files).size===files.length,'A153_EXACT_DELIVERY_FILES');
 const parent=path.dirname(receipt.deliveryRoot);directory(lane);if(!fs.existsSync(parent))mkdir(parent);const parentIdentity=directory(parent);
 mkdir(receipt.deliveryRoot);const targetIdentity=directory(receipt.deliveryRoot);
 const directories=['verification','verification/logs','verification/a208',relative,relative+'/screenshots'];for(const name of directories)mkdir(path.join(receipt.deliveryRoot,name));
 const pins=[];
 try {
  for(const name of files){exactDirectory(receipt.evidenceRoot,receipt.identity);exactDirectory(receipt.deliveryRoot,targetIdentity);const bytes=read(path.join(receipt.evidenceRoot,name)),target=path.join(receipt.deliveryRoot,name);const fd=fs.openSync(target,fs.constants.O_WRONLY|fs.constants.O_CREAT|fs.constants.O_EXCL|fs.constants.O_NOFOLLOW,0o600);try{fs.writeFileSync(fd,bytes);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}pins.push({relative:name,sha256:hash(bytes),size:bytes.length});}
  for(const name of [...directories].reverse())syncDirectory(path.join(receipt.deliveryRoot,name));syncDirectory(receipt.deliveryRoot);syncDirectory(parent);
  exactDirectory(parent,parentIdentity);exactDirectory(receipt.deliveryRoot,targetIdentity);
  for(const p of pins){assert(hash(read(path.join(receipt.evidenceRoot,p.relative)))===p.sha256&&hash(read(path.join(receipt.deliveryRoot,p.relative)))===p.sha256,'A153_DELIVERY_DIGEST_MISMATCH');}
  // Workspace metadata services may label newly written files asynchronously.
  // Establish a stable post-copy baseline without changing the original consumer:
  // content, inode, mtime, mode, uid and link count must remain pinned throughout.
  const baseline=pins.map(p=>{const s=fs.lstatSync(path.join(receipt.deliveryRoot,p.relative));return {dev:s.dev,ino:s.ino,size:s.size,mtimeMs:s.mtimeMs,mode:s.mode,uid:s.uid,nlink:s.nlink};});
  let last=null,stable=0;const deadline=Date.now()+3000;
  while(stable<3){assert(Date.now()<deadline,'A153_DELIVERY_METADATA_DID_NOT_SETTLE');const times=pins.map((p,i)=>{const file=path.join(receipt.deliveryRoot,p.relative),s=fs.lstatSync(file);assert.deepEqual({dev:s.dev,ino:s.ino,size:s.size,mtimeMs:s.mtimeMs,mode:s.mode,uid:s.uid,nlink:s.nlink},baseline[i],'A153_DELIVERY_IDENTITY_CHANGED_WHILE_SETTLING');assert(hash(read(file))===p.sha256,'A153_DELIVERY_BYTES_CHANGED_WHILE_SETTLING');return s.ctimeMs;});const current=JSON.stringify(times);stable=current===last?stable+1:0;last=current;if(stable<3)await new Promise(resolve=>setTimeout(resolve,150));}
  const target=verifyEvidenceBundle({rootDir:receipt.deliveryRoot,runId:receipt.runId,expectedIdentity:identity,expectedScreenshots});assert(target.bundleSha256===source.bundleSha256,'A153_DELIVERY_BUNDLE_MISMATCH');
  const delivered={delivered:true,runId:receipt.runId,sourceRoot:receipt.evidenceRoot,deliveryRoot:receipt.deliveryRoot,bundleSha256:target.bundleSha256,pins,sourceTemporaryRemoved:false};
  removeA153Evidence(receipt);delivered.sourceTemporaryRemoved=true;return delivered;
 }catch(error){throw Object.assign(new Error('A153_DELIVERY_FAILED_PRIVATE_EVIDENCE_RETAINED'),{cause:error,evidenceRoot:receipt.evidenceRoot,deliveryRoot:receipt.deliveryRoot});}
}
