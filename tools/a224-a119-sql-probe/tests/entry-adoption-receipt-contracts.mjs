import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {fileURLToPath,pathToFileURL} from 'node:url';
const file=fileURLToPath(new URL('../stage/scripts/assembled-entry.mjs',import.meta.url));
const original=await readFile(file,'utf8'),hash=b=>createHash('sha256').update(b).digest('hex');
const runId='ce9001a5bcd14a4e88e1b2942146a4bd';
let sequence=0;
async function fixture(options={}){
 const calls=[],writes=new Map(),controller=new AbortController(),key='A119_ENTRY_RECOVERY_'+(++sequence);
 const approval={status:'APPROVED',runId,scopeDigest:'scope',operator:'codex',normalUiLogin:true,originalForms:true};
 const manifest={files:[]},manifestBytes=JSON.stringify(manifest);
 approval.assemblyManifestSha256=hash(manifestBytes);
 const external={jar:{sha256:'a'.repeat(64)},frontend:[],runtimeFiles:[],runtimeAliases:[],toolPath:'/offline',docker:{},images:{},jdk21:'offline-java',tools:{node:process.execPath},playwrightModule:'/offline/playwright',browserExecutable:'/offline/browser'};
 const externalBytes=JSON.stringify(external),approvalBytes=JSON.stringify(approval);
 const proposal={task:'A119_UI',runId,assemblyManifestSha256:hash(manifestBytes),externalInputsSha256:hash(externalBytes)};
 const base={...proposal,resourceOwner:'old-owner',sourceRunId:'old-source',runDir:'/private/tmp/entry-fake-'+runId,claimDirectory:'/private/tmp/entry-fake-'+runId+'-approval',sourceRoot:'/private/tmp/entry-fake-'+runId+'/project',scopeDigest:'scope',admission:{source:'A119_UI',approved:true},formalProject:'/Users/linzhenyue/Projects/JDY 推理补完',ports:{pg:54276,redis:63276,backend:18276,frontend:15276},network:{id:'retained-network'}};
 const png=Buffer.from([137,80,78,71,13,10,26,10,1]);let nativePlan;
 const fakeFS={
  async readFile(p){if(p.endsWith('/RUNTIME-PINS.json'))return Buffer.from(manifestBytes);if(p.endsWith('/EXTERNAL-INPUTS.json'))return Buffer.from(externalBytes);if(p==='/offline/approval')return Buffer.from(approvalBytes);if(p.endsWith('.png'))return writes.get(p)??png;throw Error('UNEXPECTED_OFFLINE_READ');},
  async lstat(p){if(p===base.runDir||p===base.claimDirectory)throw Object.assign(Error('absent'),{code:'ENOENT'});return {isFile:()=>true,isSymbolicLink:()=>false,nlink:1,uid:process.getuid(),size:png.length};},
  async realpath(p){return p;},async mkdir(p){calls.push('mkdir-public');},
  async writeFile(p,b){writes.set(p,Buffer.from(b));},
  async open(p){return {async writeFile(b){if(options.adoptionReceiptFailure&&p.endsWith('/retained-substrate-adopted.json'))throw Error('PRIVATE_ADOPTION_RECEIPT_TEXT');if(options.publicFailure&&p.endsWith('/business-result.json'))throw Error('PRIVATE_RECEIPT_TEXT');writes.set(p,JSON.parse(b));},async sync(){},async close(){}};}
 };
 let backendCurrent=null;
 const dep={fs:fakeFS,
  async verifyInputPins(){calls.push('pins');},
  assertAssemblyConfiguration(){calls.push('configuration');if(options.badConfiguration)throw Error('MISSING_REQUIRED_CONFIGURATION');return {safe:true};},
  admitAssemblyProposal(){calls.push('admit');return structuredClone(base);},
  async claimAssemblyOnce(){calls.push('claim');},
  privateAtomicJournal(){return async()=>{calls.push('persist-retention');};},
  concreteNativeIO(){return {captureHost:async()=>({}),fixedPortEmpty:async p=>{calls.push('port-'+p);return p!==54276&&p!==63276;},persist:async()=>{calls.push('persist-retention');}};},
  async nativePreflight(){calls.push('native-preflight');return {safe:true};},
  async prepareRetainedSubstrate({plan}){calls.push('prepare-retained');assert(plan.outcome);if(options.adoptionFailure)throw Error('PRIVATE_ADOPTION_TEXT');return {opaque:true};},
  retainedPublicProof(){return {safe:true};},
  projectRetainedFailure(){return options.adoptionFailure?{phase:'DB_CONTRACT',code:'RETAINED_VERIFICATION_UNKNOWN'}:null;},
  async initializeAssemblyPrivate(plan){calls.push('initialize');nativePlan=plan;return {plan,created:[{path:'new-secret'}]};},
  async archiveAndRemoveRetainedBackend(){calls.push('archive-remove-old');if(options.removalFailure)throw Error('PRIVATE_ARCHIVE_TEXT');return {removed:true};},
  createRuntime(plan){return {state:{network:{id:'retained-network'}},async adoptVerifiedSubstrate(){calls.push('adopt');if(options.consumeFailure)throw Error('PRIVATE_CONSUME_TEXT');return {kind:'SAFE_ADOPTION',sqlProbes:Array.from({length:6},(_,i)=>({sequence:i+1,category:'ACCEPTED'}))};},async provision(){throw Error('PROVISION_FORBIDDEN');},async drainClients(){calls.push('drain');},async cleanup(){calls.push('cleanup');return {closed:true};}};},
  createBackendContainerPhases(){return {evidence:()=>({current:backendCurrent,pending:false,unknown:false}),async startBackendContainerPhase(){calls.push('start-backend');backendCurrent={id:'new-backend'};},async stopExactBackendContainer(){calls.push('stop-backend');backendCurrent=null;}};},
  async startAssemblyProxy(){calls.push('proxy');return {close:async()=>{calls.push('close-proxy');}};},
  async writeAssemblyNativeOwner(){calls.push('write-owner');},async waitAssemblyHealth(){calls.push('health');},async provisionAssemblyActors(){calls.push('actors');},
  createA119NativeOwner({plan}){return {async run(){calls.push('business');if(options.businessUnknown)plan.outcome.sqlUnknown=true;return {ok:!options.businessUnknown,cases:[{label:'normal',screenshots:['verification/playwright/a119-one.png','verification/playwright/a119-two.png']}]};},async closeClients(){calls.push('close-clients');if(options.cancelOnClose)controller.abort();return {resourcesRemaining:0,errors:[]};},drained:async()=>true,publicOutcome:()=>({safe:true})};},
  async cleanupAssemblyPrivate(){calls.push('remove-new-credentials');},
  publicDomDiagnostic:x=>x,chromium:{launch(){},executablePath:()=>'/offline/browser'},
 };
 globalThis[Symbol.for(key)]=dep;
 let source=original.replace("import * as fs from 'node:fs/promises';",`const {fs}=globalThis[Symbol.for('${key}')];`);
 for(const line of source.split('\n').filter(l=>l.startsWith('import {')&&l.includes("from './"))){const names=line.slice('import {'.length,line.indexOf('}'));source=source.replace(line,`const {${names}}=globalThis[Symbol.for('${key}')];`);}
 source=source.replaceAll('import.meta.url',JSON.stringify(pathToFileURL(file).href)).replace('await import(pathToFileURL(external.playwrightModule).href)',`{chromium:globalThis[Symbol.for('${key}')].chromium}`);
 const mod=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
 return {calls,writes,controller,run:()=>mod.executeAssemblyFuture({proposal,approvalFile:'/offline/approval',signal:controller.signal}),plan:()=>nativePlan};
}
const records=f=>[...f.writes.values()].filter(x=>!Buffer.isBuffer(x));
const result=f=>records(f).find(x=>x.ordinal===105);
test('required configuration rejects before claim, private access or resource adoption',async()=>{const f=await fixture({badConfiguration:true});await assert.rejects(f.run(),/MISSING_REQUIRED_CONFIGURATION/);assert(f.calls.includes('configuration'));for(const op of ['claim','prepare-retained','initialize','start-backend','cleanup'])assert(!f.calls.includes(op));});
test('recovery adopts exact substrate and archives old backend before new backend and original business',async()=>{const f=await fixture();const r=await f.run();assert.equal(r.status,'ORIGINAL_UI_EXECUTED_ROOT_ACCEPTANCE_REQUIRED');const order=['configuration','claim','prepare-retained','initialize','adopt','archive-remove-old','proxy','write-owner','start-backend','health','actors','business','close-clients','stop-backend','close-proxy','drain','cleanup','remove-new-credentials'];let previous=-1;for(const op of order){const i=f.calls.indexOf(op);assert(i>previous,op);previous=i;}assert(!f.calls.includes('port-54276')&&!f.calls.includes('port-63276'));assert(f.calls.includes('port-18276')&&f.calls.includes('port-15276'));assert.equal(result(f).oldPrivateCredentialFilesRemoved,false);assert.equal(result(f).allPrivateSecretsErased,false);assert.equal(result(f).newBaseResourcesCreated,0);assert.equal(result(f).screenshots.length,2);const adopted=[...f.writes.entries()].find(([name])=>name.endsWith('/retained-substrate-adopted.json'))[1];assert.equal(adopted.kind,'SAFE_ADOPTION');assert.equal(adopted.sqlProbes.length,6);});
test('retained proof failure blocks initialization and publishes only fixed phase and code',async()=>{const f=await fixture({adoptionFailure:true});await assert.rejects(f.run(),/A119_UI_EXECUTION_FAILED/);assert(!f.calls.includes('initialize')&&!f.calls.includes('archive-remove-old'));const failure=records(f).find(x=>x.phase==='VERIFY_RETAINED_SUBSTRATE');assert(failure.sharedOutcome.retainRequired);assert.equal(failure.code,'A119_ENTRY_OPERATION_FAILED');assert.deepEqual(failure.retainedFailure,{phase:'DB_CONTRACT',code:'RETAINED_VERIFICATION_UNKNOWN'});assert(!JSON.stringify(records(f)).includes('PRIVATE_ADOPTION_TEXT'));});
test('adoption consume failure never removes old backend or creates new one',async()=>{const f=await fixture({consumeFailure:true});assert.equal((await f.run()).status,'FAILED_OR_RETAINED');assert(!f.calls.includes('archive-remove-old')&&!f.calls.includes('start-backend')&&!f.calls.includes('cleanup'));assert.equal(result(f).bodyErrorPhase,'ADOPT_VERIFIED_SUBSTRATE');assert(result(f).closeout.retentionRecorded);});
test('old backend archival or exact removal failure blocks new backend and all substrate deletion',async()=>{const f=await fixture({removalFailure:true});assert.equal((await f.run()).status,'FAILED_OR_RETAINED');assert(f.calls.includes('adopt')&&f.calls.includes('archive-remove-old'));assert(!f.calls.includes('start-backend')&&!f.calls.includes('cleanup'));assert.equal(result(f).bodyErrorPhase,'ARCHIVE_AND_REMOVE_EXITED_BACKEND');});
test('new shared unknown survives through closure and prevents substrate and credential deletion',async()=>{const f=await fixture({businessUnknown:true});assert.equal((await f.run()).status,'FAILED_OR_RETAINED');assert(f.calls.includes('close-clients')&&f.calls.includes('stop-backend')&&f.calls.includes('close-proxy'));assert(!f.calls.includes('cleanup')&&!f.calls.includes('remove-new-credentials'));assert(result(f).finalSharedOutcome.sqlUnknown);});
test('late cancellation remains bound through independent close and blocks destructive cleanup',async()=>{const f=await fixture({cancelOnClose:true});assert.equal((await f.run()).status,'FAILED_OR_RETAINED');assert(result(f).cancelled);assert(result(f).finalSharedOutcome.retainRequired);assert(f.calls.includes('stop-backend')&&f.calls.includes('close-proxy'));assert(!f.calls.includes('cleanup')&&!f.calls.includes('remove-new-credentials'));});
test('public evidence failure is sticky and private text never appears in the public result',async()=>{const f=await fixture({publicFailure:true});assert.equal((await f.run()).status,'FAILED_OR_RETAINED');assert(result(f).finalSharedOutcome.receiptUnknown);assert.equal(result(f).bodyErrorPhase,'PUBLISH_BUSINESS_RESULT');assert(!f.calls.includes('cleanup')&&!f.calls.includes('remove-new-credentials'));assert(!JSON.stringify(records(f)).includes('PRIVATE_RECEIPT_TEXT'));});

test('adoption receipt failure blocks old backend removal and all new mutations',async()=>{const f=await fixture({adoptionReceiptFailure:true});assert.equal((await f.run()).status,'FAILED_OR_RETAINED');assert(f.calls.includes('adopt'));for(const op of ['archive-remove-old','start-backend','actors','business','cleanup','remove-new-credentials'])assert(!f.calls.includes(op));assert(result(f).finalSharedOutcome.receiptUnknown&&result(f).finalSharedOutcome.retainRequired);assert.equal(result(f).bodyErrorPhase,'ADOPT_VERIFIED_SUBSTRATE');assert(!JSON.stringify(records(f)).includes('PRIVATE_ADOPTION_RECEIPT_TEXT'));});
