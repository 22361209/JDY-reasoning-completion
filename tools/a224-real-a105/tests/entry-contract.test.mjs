import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import * as crypto from 'node:crypto';
import * as urls from 'node:url';

const sourcePath=path.resolve(import.meta.dirname,'../entry.mjs');
const source=await fs.readFile(sourcePath,'utf8');
const externalBytes=await fs.readFile(path.resolve(import.meta.dirname,'../EXTERNAL-INPUTS.json'));
const external=JSON.parse(externalBytes);
const playwrightBytes=await fs.readFile(external.playwrightModule);

// Only the small public, pinned module bytes are fixture input. No module from
// Playwright or the native runner is evaluated; every IO/action boundary is fake.
async function fixture(mode,args=[]) {
  const handlers=new Map(),events=[];
  let retained=false,observedControl;
  const processFake={argv:['node','/never-run-directly'],exitCode:undefined,
    on:(s,f)=>{handlers.set(s,f);},off:(s,f)=>{assert.equal(handlers.get(s),f);handlers.delete(s);}};
  const stat={isFile:()=>true,isSymbolicLink:()=>false,dev:2,ino:3,size:playwrightBytes.length,mtimeMs:5,ctimeMs:6};
  const fsFake={readFile:async p=>{
    events.push('read');
    if(p.endsWith('/EXTERNAL-INPUTS.json'))return externalBytes;
    assert.equal(p,external.playwrightModule);
    return mode==='changed-module'?Buffer.from('different public bytes'):playwrightBytes;
  },lstat:async p=>{assert.equal(p,external.playwrightModule);return stat;},realpath:async p=>p};
  const control={createA105Control:({signal})=>{observedControl={signal,markRetain:()=>{retained=true;},mustRetain:()=>retained};return observedControl;}};
  const native={runA105NativePlan:async options=>{
    events.push('native');assert.equal(options.control,observedControl);
    assert.deepEqual([...handlers.keys()],['SIGHUP','SIGINT','SIGTERM']);
    assert.equal(options.chromium,'FAKE_CHROMIUM');
    if(mode==='live-signal')handlers.get('SIGTERM')();
    events.push('closed-and-persisted');
    return {runId:'1faf049c385b40108a643647e7a562a1',outerClosedExitRequired:true,status:mode==='failed-result'?'A105_FAILED':'A105_PASS',retainData:mode==='failed-result'};
  }};
  const context=vm.createContext({Buffer,URL,Date,AbortController,process:processFake,
    setTimeout:()=>{events.push('timer-set');return 9;},clearTimeout:id=>{assert.equal(id,9);events.push('timer-cleared');}});
  async function synthetic(identifier,values) {
    const m=new vm.SyntheticModule(Object.keys(values),function(){for(const [k,v] of Object.entries(values))this.setExport(k,v);},{context,identifier});
    await m.link(()=>{throw Error('unexpected dependency');});await m.evaluate();return m;
  }
  const replacements={'node:assert/strict':{default:assert},'node:fs/promises':fsFake,'node:crypto':crypto,'node:path':{default:path},'node:url':urls,
    './stage/scripts/a105-control.mjs':control,'./stage/scripts/a105-initializer.mjs':native};
  const module=new vm.SourceTextModule(source,{context,identifier:sourcePath,
    initializeImportMeta:meta=>{meta.url=urls.pathToFileURL(sourcePath).href;},
    importModuleDynamically:async spec=>{assert.equal(spec,urls.pathToFileURL(external.playwrightModule).href);return synthetic('fake-playwright',{chromium:'FAKE_CHROMIUM'});}});
  await module.link(spec=>{assert(Object.hasOwn(replacements,spec));return synthetic(spec,replacements[spec]);});await module.evaluate();
  let failure=null,result=null;try{result=await module.namespace.runA105Entry(args);}catch(error){failure=error;}
  return {events,handlers,result,failure,retained,control:observedControl,exitCode:processFake.exitCode};
}

test('fixed entry requires exact arguments and runtime module bytes before native invocation',async()=>{
  const args=await fixture('normal',['--alternate']);assert(args.failure);assert.deepEqual(args.events,[]);
  const changed=await fixture('changed-module');assert(changed.failure);assert(!changed.events.includes('native'));assert.equal(changed.handlers.size,0);
});
test('normal fixed entry returns only after native closure and removes own signal handlers',async()=>{
  const r=await fixture('normal');assert.equal(r.failure,null);assert.equal(r.result.status,'A105_PASS');assert.equal(r.exitCode,undefined);
  assert(r.events.indexOf('timer-cleared')>r.events.indexOf('closed-and-persisted'));assert.equal(r.handlers.size,0);
});
test('signal during native execution aborts live control and forbids successful exit',async()=>{
  const r=await fixture('live-signal');assert.equal(r.failure,null);assert(r.control.signal.aborted&&r.retained);assert.equal(r.exitCode,1);assert.equal(r.handlers.size,0);assert(r.events.includes('closed-and-persisted'));
});
test('durable failed native result preserves failure exit and independent handler cleanup',async()=>{
  const r=await fixture('failed-result');assert.equal(r.failure,null);assert.equal(r.result.status,'A105_FAILED');assert.equal(r.exitCode,1);assert.equal(r.handlers.size,0);
});
