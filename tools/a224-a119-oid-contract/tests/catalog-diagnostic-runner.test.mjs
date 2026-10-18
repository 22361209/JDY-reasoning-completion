import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
import {constants} from 'node:fs';
import {createHash} from 'node:crypto';
import {dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {EventEmitter} from 'node:events';

const root='/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository',tool=root+'/tools/a224-a119-oid-contract';
const runnerPath=tool+'/stage/scripts/catalog-diagnostic-runner.mjs',sqlPath=tool+'/stage/scripts/catalog-diagnostic-sql.mjs',baselinePath=root+'/tools/a224-a119-java-baseline/stage/scripts/retained-db-contract.mjs';
const [runnerSource,sqlSource,baselineSource]=await Promise.all([runnerPath,sqlPath,baselinePath].map(p=>readFile(p,'utf8')));
const sha=v=>createHash('sha256').update(v).digest('hex'),plain=v=>JSON.parse(JSON.stringify(v));
const secret='FAKE_PRIVATE_ERROR_OR_CATALOG_NEVER_PUBLIC';
function schemaValue(schema){if(Object.hasOwn(schema,'const'))return schema.const;if(schema.type==='integer')return schema.minimum;if(schema.type==='boolean')return false;if(schema.type==='string')return schema.enum[0];return Object.fromEntries(Object.entries(schema.properties).map(([key,value])=>[key,schemaValue(value)]));}
async function load(){
 const context=vm.createContext({Buffer,Date,setTimeout,clearTimeout,AbortController,process:{getuid:()=>501,execPath:'/opt/homebrew/Cellar/node/26.5.1/bin/node',argv:[]}});
 const synthetic=entries=>new vm.SyntheticModule(Object.keys(entries),function(){for(const[k,v]of Object.entries(entries))this.setExport(k,v);},{context});
 const crypto=synthetic({createHash}),baseline=new vm.SourceTextModule(baselineSource,{context});await baseline.link(spec=>{assert.equal(spec,'node:crypto');return crypto;});await baseline.evaluate();
 const sql=new vm.SourceTextModule(sqlSource,{context});await sql.link(spec=>{if(spec==='node:crypto')return crypto;assert.equal(spec,'../../../a224-a119-java-baseline/stage/scripts/retained-db-contract.mjs');return baseline;});await sql.evaluate();
 const mod=new vm.SourceTextModule(runnerSource+'\nexport const testOnly={command,inspectIdentity,PATHS,ROOT,RUN,NODE,DOCKER,DAEMON,CID,IMAGE,OWNER,START,NETWORK,INSPECT};',{context,identifier:runnerPath});
 const deps={'node:crypto':crypto,'node:fs':synthetic({constants}),'node:fs/promises':synthetic({}),'node:path':synthetic({dirname,resolve}),'node:url':synthetic({fileURLToPath}),'node:child_process':synthetic({spawn(){throw Error('LIVE_SPAWN_FORBIDDEN');}}),'./catalog-diagnostic-sql.mjs':sql};
 await mod.link(spec=>{assert.ok(deps[spec]);return deps[spec];});await mod.evaluate();return {api:mod.namespace,sql:sql.namespace,t:mod.namespace.testOnly};
}
function memoryFS(m,{reviewRejected=false,pinDrift=false,existingClaim=false,resultSyncFailure=false,publicationHook=()=>{}}={}){
 const files=new Map(),events=[];let sequence=10;
 const put=(path,data,mode=0o100644)=>files.set(path,{data:Buffer.from(data),mode,ino:sequence++});
 put(runnerPath,runnerSource);put(sqlPath,sqlSource);put(baselinePath,baselineSource);put(m.t.NODE,'fake-node');put(m.t.DOCKER,'fake-docker');
 const pin=path=>({path,sha256:sha(files.get(path).data),bytes:files.get(path).data.length});
 const freeze={contractVersion:1,task:'A119_PG16_OID_CATALOG_CONTRACT',runId:m.t.RUN,mode:'READ_ONLY_CATALOG_DIAGNOSTIC',statementSha256:m.sql.catalogDiagnosticSqlSha256,sources:[runnerPath,sqlPath,baselinePath].map(pin),tools:[m.t.NODE,m.t.DOCKER].map(pin)};
 if(pinDrift)freeze.sources[0].sha256='0'.repeat(64);
 const freezeBytes=JSON.stringify(freeze);put(m.t.PATHS.freeze,freezeBytes);put(m.t.PATHS.review,JSON.stringify({contractVersion:1,decision:reviewRejected?'REJECTED':'APPROVED',freezeSha256:sha(freezeBytes),openP1:0,openP2:0}));
 if(existingClaim)put(m.t.PATHS.claim,'existing-claim',0o100600);
 const stat=(path)=>{const file=files.get(path);if(!file){assert.ok([dirname(m.t.PATHS.claim),dirname(m.t.PATHS.freeze)].includes(path));return {dev:1,ino:1,uid:501,mode:0o40755,isDirectory:()=>true,isSymbolicLink:()=>false};}return {dev:1,ino:file.ino,uid:501,mode:file.mode,nlink:1,size:file.data.length,mtimeMs:1,ctimeMs:1,isFile:()=>true,isSymbolicLink:()=>false};};
 const fsIO={async lstat(path){events.push('stat:'+path);return stat(path);},async realpath(path){return path;},async open(path,flags,mode){assert.ok(flags&constants.O_NOFOLLOW);const create=Boolean(flags&constants.O_EXCL);if(create){if(files.has(path))throw Object.create(null);put(path,'',0o100000|mode);events.push('create:'+path);}else assert.ok(files.has(path)||path===dirname(m.t.PATHS.claim));return {async stat(){return stat(path);},async readFile(){return Buffer.from(files.get(path).data);},async writeFile(text){files.get(path).data=Buffer.from(text);events.push('write:'+path);if(path===m.t.PATHS.result)publicationHook('write');},async sync(){events.push('sync:'+path);if(path===m.t.PATHS.result)publicationHook('file-sync');else if(path===dirname(m.t.PATHS.claim)&&files.has(m.t.PATHS.result))publicationHook('directory-sync');if(resultSyncFailure&&path===m.t.PATHS.result)throw Object.create(null);},async close(){events.push('close:'+path);}};}};
 return {fsIO,files,events};
}
function container(m){return {id:m.t.CID,image:m.t.IMAGE,name:'/'+m.t.OWNER+'-pg',owner:m.t.OWNER,startedAt:m.t.START,running:true,paused:false,networkMode:m.t.NETWORK,networkCount:1,networkId:m.t.NETWORK,networkIp:'172.28.0.2',portKeyCount:1,bindings:[{hostIp:'127.0.0.1',hostPort:'54276'}],mounts:[{type:'volume',name:m.t.OWNER+'-pg',destination:'/var/lib/postgresql/data',rw:true}]};}
function child(onInput,{ignoreKill=false}={}){
 const c=new EventEmitter();c.stdout=new EventEmitter();c.stderr=new EventEmitter();c.stdin=new EventEmitter();c.kills=[];c.stdin.end=input=>queueMicrotask(()=>onInput(c,input));
 for(const stream of [c.stdin,c.stdout,c.stderr])stream.destroy=()=>{};
 c.kill=sig=>{c.kills.push(sig);if(!ignoreKill)queueMicrotask(()=>{c.emit('exit',null,sig);c.emit('close',null,sig);});return true;};c.unref=()=>{};return c;
}
function completed(c,out='',err='',code=0){if(out)c.stdout.emit('data',Buffer.from(out));if(err)c.stderr.emit('data',Buffer.from(err));c.emit('exit',code,null);c.emit('close',code,null);}
function fakeDocker(m,mem,{drift=false,sqlBody=null,sqlError=false,cancelSql=null}={}){
 const calls=[],children=[];let inspections=0;
 const spawnImpl=(exe,args,options)=>{assert.equal(exe,m.t.DOCKER);assert.equal(args[0],'--host');assert.equal(options.detached,false);assert.deepEqual(Object.keys(options.env).sort(),['HOME','LANG','LC_ALL','PATH','TMPDIR']);assert.ok(mem.events.includes('sync:'+m.t.PATHS.claim));assert.ok(mem.events.includes('sync:'+dirname(m.t.PATHS.claim)));const kind=args[2];calls.push({args,options});
  const c=child((current,input)=>{if(kind==='info')return completed(current,JSON.stringify(m.t.DAEMON));if(kind==='container'){inspections++;const value=container(m);if(drift&&inspections===2)value.networkIp='172.28.0.3';return completed(current,JSON.stringify(value));}assert.equal(kind,'exec');assert.equal(input,m.sql.catalogDiagnosticSql);assert.ok(args.includes('-w'));assert.ok(args.includes('PGPASSFILE=/dev/null'));assert.ok(args.includes('PGSERVICEFILE=/dev/null'));assert.ok(!args.some(a=>a.includes('PASSWORD')));if(cancelSql){cancelSql.abort();return;}if(sqlError)return completed(current,'','ERROR:  42601\n'+secret,1);return completed(current,sqlBody??JSON.stringify(schemaValue(m.sql.catalogDiagnosticSchema)));});children.push(c);return c;
 };return {spawnImpl,calls,children};
}
async function fixture(fsOptions={},dockerOptions={}){const m=await load(),mem=memoryFS(m,fsOptions),docker=fakeDocker(m,mem,dockerOptions);return {...m,...mem,...docker};}

test('import performs no filesystem or subprocess IO and diagnostic uses durable distinct claim plus seven exact guarded commands',async()=>{
 const f=await fixture(),result=await f.api.executeCatalogDiagnostic({fsIO:f.fsIO,spawnImpl:f.spawnImpl});assert.equal(result.ok,true);assert.equal(result.claimDurable,true);assert.equal(result.commands.length,7);assert.equal(result.identityBeforeVerified,true);assert.equal(result.identityAfterVerified,true);assert.equal(result.sameContainerIpVerified,true);assert.ok(result.commands.every(r=>r.closed&&r.exitObserved&&r.exitCode===0));assert.equal(f.calls.filter(r=>r.args[2]==='exec').length,1);assert.ok(!f.t.INSPECT.includes('.Env'));assert.ok(f.t.INSPECT.includes('index .Config.Labels "a224.owner"'));assert.ok(!JSON.stringify(result).includes('172.28.0.2'));assert.ok(!JSON.stringify(result).includes(secret));assert.deepEqual(plain(result.projection),schemaValue(f.sql.catalogDiagnosticSchema));assert.equal(result.cleanupAttempted,false);assert.equal(result.resourcesCreated,0);
 const persisted=JSON.parse(f.files.get(f.t.PATHS.result).data.toString());assert.equal(persisted.ok,true);assert.equal(persisted.durationMs,result.durationMs);assert.ok(Number.isSafeInteger(result.durationMs));
});
test('review denial, pin drift and preexisting claim reject before any Docker invocation',async()=>{
 for(const options of [{reviewRejected:true},{pinDrift:true},{existingClaim:true}]){const f=await fixture(options),before=f.files.get(f.t.PATHS.claim)?.data.toString();const r=await f.api.executeCatalogDiagnostic({fsIO:f.fsIO,spawnImpl:f.spawnImpl});assert.equal(r.ok,false);assert.equal(r.claimConsumed,false);assert.equal(f.calls.length,0);if(before)assert.equal(f.files.get(f.t.PATHS.claim).data.toString(),before);}
});
test('second execute call cannot spawn or replace the first claim/result',async()=>{
 const f=await fixture();await f.api.executeCatalogDiagnostic({fsIO:f.fsIO,spawnImpl:f.spawnImpl});const first=Buffer.from(f.files.get(f.t.PATHS.result).data),r=await f.api.executeCatalogDiagnostic({fsIO:f.fsIO,spawnImpl:f.spawnImpl});assert.equal(r.code,'DIAGNOSTIC_PROCESS_ONCE');assert.equal(f.calls.length,7);assert.ok(first.equals(f.files.get(f.t.PATHS.result).data));
});
test('post-query IP identity drift fails while keeping the original fixed projection absent',async()=>{
 const f=await fixture({}, {drift:true}),r=await f.api.executeCatalogDiagnostic({fsIO:f.fsIO,spawnImpl:f.spawnImpl});assert.equal(r.ok,false);assert.equal(r.code,'DIAGNOSTIC_NETWORK_IP_CHANGED');assert.equal(r.projection,null);assert.equal(r.commands.length,7);assert.ok(!JSON.stringify(r).includes('172.28.0.3'));
});
test('SQL nonzero and private stderr preserve only fixed SQLSTATE and byte count',async()=>{
 const f=await fixture({}, {sqlError:true}),r=await f.api.executeCatalogDiagnostic({fsIO:f.fsIO,spawnImpl:f.spawnImpl});assert.equal(r.code,'DIAGNOSTIC_COMMAND_UNPROVEN');assert.equal(r.commands.length,4);assert.deepEqual(plain(r.commands[3].sqlStates),['42601']);assert.equal(r.commands[3].closed,true);assert.equal(r.commands[3].exitCode,1);assert.ok(r.commands[3].stderrBytes>0);assert.ok(!JSON.stringify(r).includes(secret));assert.equal(r.projection,null);
});
test('malformed or extra sensitive catalog keys never pass the real strict projector',async()=>{
 for(const body of ['not-json',JSON.stringify({...schemaValue((await load()).sql.catalogDiagnosticSchema),[secret]:secret})]){const f=await fixture({}, {sqlBody:body}),r=await f.api.executeCatalogDiagnostic({fsIO:f.fsIO,spawnImpl:f.spawnImpl});assert.equal(r.ok,false);assert.ok(['DIAGNOSTIC_SQL_JSON','DIAGNOSTIC_PROJECTION_REJECTED'].includes(r.code));assert.equal(r.projection,null);assert.ok(!JSON.stringify(r).includes(secret));}
});
test('early cancellation does no file IO; mid-SQL cancellation targets only the exact child and records terminal close',async()=>{
 const early=await fixture(),controller=new AbortController();controller.abort();const e=await early.api.executeCatalogDiagnostic({fsIO:early.fsIO,spawnImpl:early.spawnImpl,signal:controller.signal});assert.equal(e.code,'DIAGNOSTIC_CANCELLED');assert.equal(early.events.length,0);assert.equal(early.calls.length,0);
 const stop=new AbortController(),f=await fixture({}, {cancelSql:stop}),r=await f.api.executeCatalogDiagnostic({fsIO:f.fsIO,spawnImpl:f.spawnImpl,signal:stop.signal});assert.equal(r.ok,false);assert.equal(r.commands.length,4);assert.equal(r.commands[3].cancelled,true);assert.equal(r.commands[3].closed,true);assert.deepEqual(f.children[3].kills,['SIGTERM']);assert.ok(f.children.slice(0,3).every(c=>c.kills.length===0));
});
test('exit without close times out, stays unclosed, and a late close cannot rewrite the receipt',async()=>{
 const m=await load();let c;const r=await m.t.command(['info'],{timeoutMs:2,graceMs:2,spawnImpl(){c=child(current=>current.emit('exit',0,null),{ignoreKill:true});return c;}});assert.equal(r.receipt.exitObserved,true);assert.equal(r.receipt.closed,false);assert.equal(r.receipt.timedOut,true);assert.equal(r.receipt.ioError,true);assert.equal(c.kills.length,0);c.emit('close',0,null);assert.equal(r.receipt.closed,false);
});
test('unresponsive exact child gets bounded termination and is never reported closed',async()=>{
 const m=await load();let c;const r=await m.t.command(['info'],{timeoutMs:2,graceMs:2,spawnImpl(){c=child(()=>{},{ignoreKill:true});return c;}});assert.equal(r.receipt.closed,false);assert.equal(r.receipt.timedOut,true);assert.deepEqual(c.kills,['SIGTERM','SIGKILL']);assert.equal(r.receipt.exitObserved,false);
});
test('arbitrary exception getters and Docker identity getters are not read',async()=>{
 const m=await load();let touched=0;const error={};for(const key of ['code','message','stack','toString','toJSON'])Object.defineProperty(error,key,{get(){touched++;throw Error(secret);}});const r=await m.t.command(['info'],{spawnImpl(){throw error;}});assert.equal(r.receipt.spawnError,true);assert.equal(r.receipt.closed,false);assert.equal(touched,0);
 const raw=container(m);Object.defineProperty(raw,'owner',{enumerable:true,get(){touched++;throw error;}});assert.throws(()=>m.t.inspectIdentity(raw));assert.equal(touched,0);
});
test('result fsync failure cannot claim successful or durable completion',async()=>{
 const f=await fixture({resultSyncFailure:true}),r=await f.api.executeCatalogDiagnostic({fsIO:f.fsIO,spawnImpl:f.spawnImpl});assert.equal(r.ok,false);assert.equal(r.code,'DIAGNOSTIC_RESULT_PERSISTENCE_FAILED');assert.equal(r.claimDurable,true);assert.equal(f.calls.length,7);
});
test('cancellation during result write, file fsync or directory fsync rejects final acceptance without rewriting the disk candidate',async()=>{
 for(const boundary of ['write','file-sync','directory-sync']){const controller=new AbortController(),f=await fixture({publicationHook(phase){if(phase===boundary)controller.abort();}}),r=await f.api.executeCatalogDiagnostic({fsIO:f.fsIO,spawnImpl:f.spawnImpl,signal:controller.signal});assert.equal(r.ok,false);assert.equal(r.code,'DIAGNOSTIC_CANCELLED');assert.equal(r.cancelled,true);assert.equal(r.commands.length,7);assert.ok(r.commands.every(c=>c.closed));const candidate=JSON.parse(f.files.get(f.t.PATHS.result).data.toString());assert.equal(candidate.ok,true);assert.equal(candidate.acceptanceRequires,'CLOSED_ROOT_LAUNCHER_EXIT_ZERO');assert.equal(f.events.filter(e=>e==='write:'+f.t.PATHS.result).length,1);}
});
test('publication cancellation stays sticky alongside fsync failure and does not hide persistence rejection',async()=>{
 const controller=new AbortController(),f=await fixture({resultSyncFailure:true,publicationHook(phase){if(phase==='file-sync')controller.abort();}}),r=await f.api.executeCatalogDiagnostic({fsIO:f.fsIO,spawnImpl:f.spawnImpl,signal:controller.signal});assert.equal(r.ok,false);assert.equal(r.cancelled,true);assert.equal(r.code,'DIAGNOSTIC_RESULT_PERSISTENCE_FAILED');assert.equal(JSON.parse(f.files.get(f.t.PATHS.result).data.toString()).ok,true);
});
