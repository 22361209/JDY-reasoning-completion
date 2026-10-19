import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir,copyFile,readdir,lstat,realpath} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {documentPlanDigest} from './document-native-driver.mjs';
const packageRoot=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const hash=b=>createHash('sha256').update(b).digest('hex');
const pin=async(file,fsIO={lstat,realpath,readFile})=>{const st=await fsIO.lstat(file);assert(st.isFile()&&!st.isSymbolicLink());return {path:file,realpath:await fsIO.realpath(file),sha256:hash(await fsIO.readFile(file))};};
export function assertDocumentCopyDigest(bytes,expected){assert(expected&&/^[a-f0-9]{64}$/.test(expected.sha256),'DOCUMENT_UNAPPROVED_COPY_SOURCE');assert.equal(hash(bytes),expected.sha256,'DOCUMENT_COPY_SOURCE_DRIFT');}
export function assertDocumentAssetSet(actual,expected){assert.deepEqual([...actual].sort(),expected.map(x=>x.relative).sort(),'DOCUMENT_ACCEPTED_FRONTEND_FILE_SET_DRIFT');}
// File-only preparation of one of two concrete entries. No Docker, credentials,
// permission changes, HTTP, compilation or browser is used by this command.
export async function prepareDocumentInputs(plan,{signal,fsIO={readFile,writeFile,mkdir,readdir,lstat,realpath}}={}){
 const {readFile,writeFile,mkdir,readdir,lstat,realpath}=fsIO;
 const active=()=>assert(!signal?.aborted,'DOCUMENT_CANCELLED');active();
 assert(['A142','A220'].includes(plan.task));assert.equal(plan.sourceRoot,plan.runDir+'/project');assert(plan.runDir.startsWith('/private/tmp/'));assert(path.isAbsolute(plan.formalProject));assert.notEqual(plan.sourceRoot,plan.formalProject);assert(!Object.keys(plan).some(k=>/^private(?:InitialEnv|FenceCapability|OwnerCapability)$/.test(k)));
 active();await mkdir(plan.sourceRoot,{recursive:false,mode:0o700});active();const candidate=path.join(packageRoot,'candidate');const files=[];
 const copy=async(from,relative)=>{active();const expected=plan.inputPins.find(p=>p.path===from);assert(expected,'DOCUMENT_UNAPPROVED_COPY_SOURCE');const to=path.join(plan.sourceRoot,relative);assert(to.startsWith(plan.sourceRoot+'/'));const st=await lstat(from);assert(st.isFile()&&!st.isSymbolicLink());assert.equal(await realpath(from),expected.realpath);const bytes=await readFile(from);assertDocumentCopyDigest(bytes,expected);active();await mkdir(path.dirname(to),{recursive:true,mode:0o700});active();await writeFile(to,bytes,{flag:'wx',mode:0o600});assert.equal(hash(await readFile(to)),expected.sha256);files.push(to);};
 const leaf=plan.task==='A142'?'a142-sales-return-regression.mjs':'a220-document-role-regression.mjs';
 await copy(path.join(candidate,'scripts',leaf),'scripts/'+leaf);
 const candidateHelpers=['regression-owned-account-set-fixture.mjs',...(plan.task==='A142'?['a142-financial-restore.mjs']:['a220-admin-context-reuse.mjs'])];
 for(const name of candidateHelpers)await copy(path.join(candidate,'scripts/helpers',name),'scripts/helpers/'+name);
 const needed=new Set(['config/effective-feature-scope.json','config/feature-delivery-status.json','config/regression-manifest.json']);
 if(plan.task==='A220'){const source=await readFile(path.join(candidate,'scripts',leaf),'utf8');const block=source.match(/const sourcePaths = \[([\s\S]*?)\];/);assert(block);for(const match of block[1].matchAll(/'([^']+)'/g))if(match[1]!=='scripts/'+leaf&&!candidateHelpers.some(name=>match[1]==='scripts/helpers/'+name))needed.add(match[1]);}
 for(const relative of needed)await copy(path.join(plan.formalProject,relative),relative);
 // Preserve the original main leaf separately; it is never executed or overwritten.
 await copy(path.join(plan.formalProject,'scripts',leaf),'original/'+leaf+'.txt');
 assert(Number.isSafeInteger(plan.frontend.sourceFileCount)&&plan.frontend.sourceFileCount>0&&plan.frontend.sourcePins.length===plan.frontend.sourceFileCount,'DOCUMENT_FRESH_FRONTEND_COUNT_DRIFT');for(const sourcePin of plan.frontend.sourcePins){const file=path.join(plan.frontend.sourceDist,sourcePin.relative);assert.equal(hash(await readFile(file)),sourcePin.sha256,'DOCUMENT_ACCEPTED_FRONTEND_DRIFT');}plan.frontend.distDirectory=path.join(plan.sourceRoot,'frontend/dist');const assets=[];
 const actualAssets=[];async function listAssets(dir,relative=''){for(const e of await readdir(dir,{withFileTypes:true})){assert(!e.isSymbolicLink());const r=path.join(relative,e.name);if(e.isDirectory())await listAssets(path.join(dir,e.name),r);else{assert(e.isFile());actualAssets.push(r);}}}
 await listAssets(plan.frontend.sourceDist);assertDocumentAssetSet(actualAssets,plan.frontend.sourcePins);for(const r of actualAssets){await copy(path.join(plan.frontend.sourceDist,r),'frontend/dist/'+r);assets.push(path.join(plan.frontend.distDirectory,r));}assert(assets.some(x=>x.endsWith('/index.html')));plan.frontend.pins=await Promise.all(assets.map(f=>pin(f,fsIO)));
 plan.leafPath=path.join(plan.sourceRoot,'scripts',leaf);plan.leafPins=await Promise.all(files.filter(x=>x.startsWith(plan.sourceRoot+'/scripts/')&&!needed.has(path.relative(plan.sourceRoot,x))).map(f=>pin(f,fsIO)));
 const moduleFiles=(await readdir(path.join(packageRoot,'scripts'))).filter(name=>name.endsWith('.mjs')).map(name=>path.join(packageRoot,'scripts',name));assert.deepEqual(moduleFiles.sort(),plan.inputPins.filter(p=>path.dirname(p.path)===path.join(packageRoot,'scripts')&&p.path.endsWith('.mjs')).map(p=>p.path).sort());const modulePins=await Promise.all(moduleFiles.map(async f=>{const p=await pin(f,fsIO);assert.equal(p.sha256,plan.inputPins.find(x=>x.path===f).sha256,'DOCUMENT_MODULE_COPY_DRIFT');return p;}));
 const external=[plan.backend.jar,...Object.values(plan.backend.phaseConfigs).map(x=>x.configPath)];for(const f of external)assert(f.startsWith(plan.runDir+'/'),'DOCUMENT_NATIVE_INPUT_MUST_BE_ISOLATED');
 plan.inputPins=[...plan.inputPins,...await Promise.all(files.map(f=>pin(f,fsIO))),...modulePins,...await Promise.all(external.map(f=>pin(f,fsIO)))];plan.scopeDigest=documentPlanDigest(plan);
 return {scopeDigest:plan.scopeDigest,files:files.length,status:'INPUTS_PREPARED_NOT_ADMITTED',actualAcceptance:false};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){assert.equal(process.argv[2],'--prepare');const plan=JSON.parse(await readFile(process.argv[3],'utf8'));console.log(JSON.stringify(await prepareDocumentInputs(plan)));}
