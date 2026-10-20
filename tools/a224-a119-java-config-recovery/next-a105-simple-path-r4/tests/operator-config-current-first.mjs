// One pure affected group: actual initializer plan producer + exact config wiring + original strict consumer.
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {constants} from 'node:fs';
import {createHash} from 'node:crypto';
import vm from 'node:vm';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
const P=path.dirname(path.dirname(fileURLToPath(import.meta.url))),B=path.join(path.dirname(P),'next-a105-simple-path-r3');
assert.equal(process.argv.length,3);const frozenContext=JSON.parse(await readFile(process.argv[2],'utf8'));assert.equal(frozenContext.package,P);
const read=(root,rel)=>readFile(path.join(root,rel),'utf8');
const unchangedHelper=await read(P,'stage/scripts/helpers/agent-ui-login.mjs');assert.equal(unchangedHelper,await read(B,'stage/scripts/helpers/agent-ui-login.mjs'));
let forbiddenCalls=0;
const forbidden=()=>{forbiddenCalls++;assert.fail('UNEXPECTED_IO_ENTROPY_NATIVE_OR_DOM');};
async function currentPipeline(root,mode){
 const initSource=await read(root,'stage/scripts/a105-initializer.mjs'),modeSource=await read(root,'stage/scripts/a105-mode.mjs');
 // These assignments are copied verbatim from the real private initializer; no private initializer is called.
 const unique=regex=>{const m=[...initSource.matchAll(regex)];assert.equal(m.length,1);return m[0][0];};
 const scope=unique(/plan\.scope=\{apiOrigin:[^;]+;/g),credentialPath=unique(/plan\.loginCredentialFile=plan\.privateRoot\+'\/login-credentials\.json';/g),actor=unique(/const actor=\{userId:randomUUID\(\),username:[^;]+;/g),operator=unique(/plan\.operatorConfig=\{runId:[^;]+;/g);
 const c=vm.createContext({process:{argv:['node','synthetic','--mode',mode]}});
 const synthetic=(exports,id)=>new vm.SyntheticModule(Object.keys(exports),function(){for(const[k,v]of Object.entries(exports))this.setExport(k,v);},{context:c,identifier:id});
 const dependencies={
  'node:fs/promises':synthetic({readFile:forbidden,open:forbidden,mkdir:forbidden,lstat:forbidden,realpath:forbidden,writeFile:forbidden},'forbidden-fs'),
  'node:fs':synthetic({constants},'fs-constants'),
  'node:assert/strict':synthetic({default:assert},'assert'),
  'node:path':synthetic({default:path},'path'),
  'node:url':synthetic({fileURLToPath,pathToFileURL},'url'),
  'node:crypto':synthetic({createHash,randomBytes:forbidden,pbkdf2Sync:forbidden,randomUUID:()=> '12345678-1234-1234-1234-123456789abc'},'no-secret-entropy'),
  './assembly-substrate-ready.mjs':synthetic({assemblyReadinessPolicy:Object.freeze({})},'readiness-not-executed'),
  './local-runtime.mjs':synthetic({verifyInputPins:forbidden},'no-native-pin-io'),
  './a105-native-driver.mjs':synthetic({createA105NativeDriver:forbidden},'no-native-driver'),
  './login-dom-contract.mjs':synthetic({inspectLoginDom:forbidden,publicDomDiagnostic:forbidden},'no-dom')};
 const metadata={initializeImportMeta(meta,m){meta.url=m.identifier;}};
 const actualMode=new vm.SourceTextModule(modeSource,{context:c,identifier:pathToFileURL(root+'/stage/scripts/a105-mode.mjs').href,...metadata});
 const actualInitializer=new vm.SourceTextModule(initSource,{context:c,identifier:pathToFileURL(root+'/stage/scripts/a105-initializer.mjs').href,...metadata});
 const actualHelper=new vm.SourceTextModule(unchangedHelper,{context:c,identifier:pathToFileURL(root+'/stage/scripts/helpers/agent-ui-login.mjs').href,...metadata});
 const glue=new vm.SourceTextModule(`import {defineA105Proposal} from 'INITIALIZER';import {A105_PACKAGE_OUTPUT} from 'MODE';import {assertA105OperatorConfig} from 'HELPER';import {randomUUID} from 'node:crypto';
 export function produce(){const plan=defineA105Proposal({manifestSha256:'0'.repeat(64),externalInputsSha256:'1'.repeat(64),operatorAuthorization:{path:A105_PACKAGE_OUTPUT+'/CONTINUATION-AUTHORIZATION.json'},inputPins:[{path:'/synthetic-public-only',sha256:'0'.repeat(64)}]});${scope}${credentialPath}${actor}${operator}return {config:plan.operatorConfig,ports:plan.ports,runId:plan.runId,packageOutput:A105_PACKAGE_OUTPUT};}
 export function verify(mutation){const {config}=produce();if(mutation==='front')config.frontendOrigin='http://127.0.0.1:16106';if(mutation==='api')config.apiOrigin='http://127.0.0.1:19106';return assertA105OperatorConfig(config);}`,{context:c,identifier:'source-bound-public-plan-glue'});
 await glue.link(spec=>spec==='INITIALIZER'?actualInitializer:spec==='MODE'||spec==='./a105-mode.mjs'||spec==='../a105-mode.mjs'?actualMode:spec==='HELPER'?actualHelper:dependencies[spec]??assert.fail('UNEXPECTED_IMPORT'));
 await glue.evaluate();return glue.namespace;
}
let vectors=0;
const reject=fn=>{assert.throws(fn,e=>e?.code==='A105_OPERATOR_SCOPE');vectors++;};
const p3=await currentPipeline(B,'short');reject(()=>p3.verify());
for(const mode of ['short','full']){
 const p4=await currentPipeline(P,mode),actual=JSON.parse(JSON.stringify(p4.produce()));
 assert.deepEqual(actual.ports,frozenContext.ports);assert.equal(actual.runId,frozenContext.modes[mode].runId);assert.equal(actual.packageOutput,frozenContext.outputRoot);
 assert.equal(actual.config.frontendOrigin,'http://127.0.0.1:'+frozenContext.ports.frontend);assert.equal(actual.config.apiOrigin,'http://127.0.0.1:'+frozenContext.ports.backend);
 assert.equal(typeof p4.verify(),'string');vectors++;
 if(mode==='short'){reject(()=>p4.verify('front'));reject(()=>p4.verify('api'));}
}
assert.equal(vectors,5);assert.equal(forbiddenCalls,0);
console.log(JSON.stringify({status:'PASS',groups:1,vectors,originalInitializerPurePlanExecuted:true,originalOperatorConfigAssignmentsExecuted:true,originalStrictConsumerExecuted:true,p3ScopeMismatchRejected:true,r4BothModesAccepted:true,wrongFrontAndApiRejected:true,actual:0,native:0,DB:0,browser:0,credentialReads:0,claims:0,manifestFilesCreated:0,forbiddenCalls,oldSuites:0}));
