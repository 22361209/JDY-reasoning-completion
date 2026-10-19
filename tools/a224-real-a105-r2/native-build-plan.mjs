import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {A105_RUN,A105_OUTPUT,packageRoot,sha,defineA105Proposal,admitA105Proposal,writeA105Durable} from './stage/scripts/a105-initializer.mjs';
const historicalRoot='/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-unattended-contract-closure-20261014-01/entry/stage/project';
export async function pinA105File(file,fsIO=fs){const before=await fsIO.lstat(file);assert(before.isFile()&&!before.isSymbolicLink()&&await fsIO.realpath(file)===file);const bytes=await fsIO.readFile(file),after=await fsIO.lstat(file);assert(['dev','ino','size','mtimeMs','ctimeMs'].every(k=>before[k]===after[k]),'A105_PUBLIC_PIN_CHANGED:'+file+':'+['dev','ino','size','mtimeMs','ctimeMs'].filter(k=>before[k]!==after[k]).join(','));return {path:file,realpath:file,sha256:sha(bytes),bytes:bytes.length};}
async function files(dir){const result=[];for(const e of (await fs.readdir(dir,{withFileTypes:true})).sort((a,b)=>a.name.localeCompare(b.name))){assert(!e.isSymbolicLink());if(e.name==='tests'||e.name==='__pycache__')continue;const f=path.join(dir,e.name);if(e.isDirectory())result.push(...await files(f));else if(e.isFile()&&(f.endsWith('.mjs')||f.endsWith('.py')||f.endsWith('.class')||f.endsWith('.java')||f.endsWith('/A105-REVIEWED-TABLES.json')))result.push(f);}return result;}
export function a105PublicInputPins({sourcePins,externalPin,operatorAuthorization,runtimeFiles}){
 const pins=new Map();for(const pin of [...sourcePins,externalPin,operatorAuthorization,...runtimeFiles]){const old=pins.get(pin.path);assert(!old||old.sha256===pin.sha256,'A105_CONFLICTING_PUBLIC_PIN');pins.set(pin.path,pin);}return [...pins.values()];
}
export async function buildNativeA105Plan(){
 const externalInputsPath=packageRoot+'/EXTERNAL-INPUTS.json',externalPin=await pinA105File(externalInputsPath),external=JSON.parse(await fs.readFile(externalInputsPath,'utf8'));assert.equal(externalPin.sha256,'143720c6344aef7b5331d165299b76cf8874f4b19b90823637ab5e759fae3089','A105_FIXED_EXTERNAL_MANIFEST');
 const historicalManifestFile=path.dirname(historicalRoot)+'/../RUNTIME-PINS.json',historicalBytes=await fs.readFile(historicalManifestFile);assert.equal(sha(historicalBytes),'81c4617a7ffd8c51c474b4ea4f94d82ee5965cb4c998bb56c5764190734981d8','A105_ACCEPTED_HISTORICAL_MANIFEST');const historicalManifest=JSON.parse(historicalBytes);
 const project=new Map(),synthetic=new Set(['scripts/helpers/regression-target-binding.mjs','scripts/helpers/regression-manual-continuation.mjs']);
 async function copyClosure(relative){
  assert(relative&&!relative.startsWith('/')&&!relative.split('/').includes('..'));if(synthetic.has(relative)||project.has(relative))return;
  const source=['scripts/a105-bill-lifecycle-regression.mjs','scripts/helpers/a105-owned-restore.mjs'].includes(relative)?packageRoot+'/stage/project/'+relative:historicalRoot+'/'+relative;
  if(source.startsWith(historicalRoot+'/')){const expected=historicalManifest.files.find(p=>p.path===source);assert(expected,'A105_HISTORICAL_DEPENDENCY_PIN');assert.equal(sha(await fs.readFile(source)),expected.sha256,'A105_HISTORICAL_SOURCE_CHANGED');}const p={...await pinA105File(source),relative};project.set(relative,p);if(!relative.endsWith('.mjs'))return;const code=await fs.readFile(source,'utf8');
  for(const m of code.matchAll(/(?:from\s*|import\s*\()(["'])([^"']+)\1/g)){const spec=m[2];if(spec.startsWith('node:'))continue;assert(spec.startsWith('./')||spec.startsWith('../'),'A105_UNPINNED_MODULE_IMPORT');await copyClosure(path.posix.normalize(path.posix.join(path.posix.dirname(relative),spec)));}
 }
 await copyClosure('scripts/a105-bill-lifecycle-regression.mjs');
 const leaf=await fs.readFile(packageRoot+'/stage/project/scripts/a105-bill-lifecycle-regression.mjs','utf8');const staticReads=[...leaf.matchAll(/readFile\(path\.join\(rootDir,\s*"([^"]+)"\)/g)].map(x=>x[1]);assert.equal(staticReads.length,17,'A105_STATIC_PRODUCT_CLOSURE');for(const relative of staticReads)await copyClosure(relative);
 const sourcePins=[];for(const f of await files(packageRoot))sourcePins.push(await pinA105File(f));
 for(const p of [external.jar,...external.frontend,...external.runtimeFiles]){assert.equal(sha(await fs.readFile(p.path)),p.sha256);const actual=await pinA105File(p.path);assert.equal(actual.sha256,p.sha256);if(p.bytes!==undefined)assert.equal(actual.bytes,p.bytes);}
 const manifest={contractVersion:1,runId:A105_RUN,packageRoot,files:sourcePins,projectCopies:[...project.values()],externalInputs:externalPin,staticProductCount:staticReads.length};
 const manifestText=JSON.stringify(manifest,null,2)+'\n';const operatorAuthorization=await pinA105File(A105_OUTPUT+'/CONTINUATION-AUTHORIZATION.json');
 const proposal=defineA105Proposal({manifestSha256:sha(manifestText),externalInputsSha256:externalPin.sha256,operatorAuthorization,inputPins:a105PublicInputPins({sourcePins,externalPin,operatorAuthorization,runtimeFiles:external.runtimeFiles})});
 const approval={status:'APPROVED',task:'A105',runId:A105_RUN,approvalId:'a105-codex-'+A105_RUN+'-one',scopeDigest:sha(JSON.stringify(proposal)),manifestSha256:proposal.manifestSha256,budget:proposal.budget,manualOriginalClauses:proposal.manualOriginalClauses,claimDirectory:proposal.claimDirectory,authenticationOperator:'codex',normalUiOnly:true,automaticPasswordLogin:true,passwordSubmissionByTool:true,oneRun:true,initialProvisioning:true,formalWrites:false,authorizationSource:operatorAuthorization};
 const ready={status:'CODEX_OPERATOR_READY',operator:'codex',runId:A105_RUN,authenticationMethod:'normal-ui-password',userInstructionsSha256:operatorAuthorization.sha256};admitA105Proposal(proposal,approval,ready);
 return {manifest,plan:proposal,approval,ready,planSha256:approval.scopeDigest};
}
export const buildPlan=buildNativeA105Plan;
if(process.argv[1]&&pathToFileURL(path.resolve(process.argv[1])).href===import.meta.url){assert.equal(process.argv.length,2);const built=await buildNativeA105Plan();for(const [name,value]of [['A105-MANIFEST.json',built.manifest],['A105-PLAN.json',built.plan],['A105-APPROVAL.json',built.approval],['A105-READY.json',built.ready]])await writeA105Durable(A105_OUTPUT+'/evidence/'+name,value);console.log(JSON.stringify({runId:A105_RUN,planSha256:built.planSha256,sourceFiles:built.manifest.files.length,projectCopies:built.manifest.projectCopies.length,staticProductCount:17,actualRuns:0,claimsConsumed:0,credentialsGenerated:0}));}
