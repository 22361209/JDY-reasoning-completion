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
const runnerPath=tool+'/catalog-diagnostic-r2/catalog-diagnostic-runner.mjs',sqlPath=tool+'/stage/scripts/catalog-diagnostic-sql.mjs',baselinePath=root+'/tools/a224-a119-java-baseline/stage/scripts/retained-db-contract.mjs';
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
 const deps={'node:crypto':crypto,'node:fs':synthetic({constants}),'node:fs/promises':synthetic({}),'node:path':synthetic({dirname,resolve}),'node:url':synthetic({fileURLToPath}),'node:child_process':synthetic({spawn(){throw Error('LIVE_SPAWN_FORBIDDEN');}}),'../stage/scripts/catalog-diagnostic-sql.mjs':sql};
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
function fakeDocker(m,mem,{drift=false,sqlBody=null,sqlError=false,sqlWarning=false,cancelSql=null}={}){
 const calls=[],children=[];let inspections=0;
 const spawnImpl=(exe,args,options)=>{assert.equal(exe,m.t.DOCKER);assert.equal(args[0],'--host');assert.equal(options.detached,false);assert.deepEqual(Object.keys(options.env).sort(),['HOME','LANG','LC_ALL','PATH','TMPDIR']);assert.ok(mem.events.includes('sync:'+m.t.PATHS.claim));assert.ok(mem.events.includes('sync:'+dirname(m.t.PATHS.claim)));const kind=args[2];calls.push({args,options});
  const c=child((current,input)=>{if(kind==='info')return completed(current,JSON.stringify(m.t.DAEMON));if(kind==='container'){inspections++;const value=container(m);if(drift&&inspections===2)value.networkIp='172.28.0.3';return completed(current,JSON.stringify(value));}assert.equal(kind,'exec');assert.equal(input,m.sql.catalogDiagnosticSql);assert.ok(args.includes('-w'));assert.ok(args.includes('PGPASSFILE=/dev/null/a224-no-password-file'));assert.ok(args.includes('PGSERVICEFILE=/dev/null'));assert.ok(!args.some(a=>a.includes('PASSWORD')));if(cancelSql){cancelSql.abort();return;}if(sqlWarning)return completed(current,JSON.stringify(schemaValue(m.sql.catalogDiagnosticSchema)),'WARNING: password file \"/dev/null\" is not a plain file\n');if(sqlError)return completed(current,'','ERROR:  42601\n'+secret,1);return completed(current,sqlBody??JSON.stringify(schemaValue(m.sql.catalogDiagnosticSchema)));});children.push(c);return c;
 };return {spawnImpl,calls,children};
}
async function fixture(fsOptions={},dockerOptions={}){const m=await load(),mem=memoryFS(m,fsOptions),docker=fakeDocker(m,mem,dockerOptions);return {...m,...mem,...docker};}


test('R2 only rebinds diagnostic identity and explicit impossible passfile path while inherited guarded read succeeds',async()=>{
 const original=await readFile(tool+'/stage/scripts/catalog-diagnostic-runner.mjs','utf8');
 assert.equal(sha(original),'2d67cc3f43c15014419fbf9345901c31efada7adcc55e7b0b09458f100810227');
 const replacements=[
  ["from './catalog-diagnostic-sql.mjs'","from '../stage/scripts/catalog-diagnostic-sql.mjs'"],
  ["const OUT='/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a119-oid-contract-20261019-0535';","const OUT='/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a119-oid-contract-20261019-0535/diagnostic-r2';"],
  ["const RUN='1a0ac9dc2c244acd95130114edc28760';","const RUN='d33d27e25254431297e9b69feead5a1d';"],
  ["ROOT+'/stage/scripts/catalog-diagnostic-runner.mjs'","ROOT+'/catalog-diagnostic-r2/catalog-diagnostic-runner.mjs'"],
  ["'PGPASSFILE=/dev/null'","'PGPASSFILE=/dev/null/a224-no-password-file'"]
 ];
 let expected=original;for(const[from,to]of replacements){assert.equal(expected.split(from).length,2);expected=expected.replace(from,to);}assert.equal(runnerSource,expected);
 const f=await fixture(),result=await f.api.executeCatalogDiagnostic({fsIO:f.fsIO,spawnImpl:f.spawnImpl});
 assert.equal(result.ok,true);assert.equal(result.runId,'d33d27e25254431297e9b69feead5a1d');assert.equal(result.claimDurable,true);assert.equal(result.commands.length,7);
 assert.equal(f.t.PATHS.claim.endsWith('/diagnostic-r2/evidence/catalog-diagnostic-claim.json'),true);assert.equal(result.identityBeforeVerified,true);assert.equal(result.identityAfterVerified,true);assert.equal(result.sameContainerIpVerified,true);
 const execs=f.calls.filter(r=>r.args[2]==='exec');assert.equal(execs.length,1);
 assert.deepEqual(plain(execs[0].args.slice(2)),['exec','-i',f.t.CID,'/usr/bin/env','-i','PATH=/usr/local/bin:/usr/bin:/bin','LC_ALL=C','PGPASSFILE=/dev/null/a224-no-password-file','PGSERVICEFILE=/dev/null','PGCONNECT_TIMEOUT=5','psql','-X','-w','-qAt','-h','/var/run/postgresql','-U','jdy','-d','jdy_erp','-v','ON_ERROR_STOP=1','-v','VERBOSITY=sqlstate']);
 assert.ok(result.commands.every(r=>r.closed&&r.exitObserved&&r.exitCode===0&&r.stderrBytes===0));assert.equal(result.acceptanceRequires,'CLOSED_ROOT_LAUNCHER_EXIT_ZERO');assert.deepEqual(plain(result.projection),schemaValue(f.sql.catalogDiagnosticSchema));
 assert.equal(result.resourcesCreated,0);assert.equal(result.cleanupAttempted,false);assert.ok(!JSON.stringify(result).includes('172.28.0.2'));
});
test('R2 still refuses a closed exit-zero SQL command with the exact 55-byte libpq warning',async()=>{
 const f=await fixture({}, {sqlWarning:true}),result=await f.api.executeCatalogDiagnostic({fsIO:f.fsIO,spawnImpl:f.spawnImpl});
 assert.equal(result.ok,false);assert.equal(result.code,'DIAGNOSTIC_STDERR_NONEMPTY');assert.equal(result.commands.length,4);assert.equal(result.projection,null);
 const sql=result.commands[3];assert.equal(sql.phase,'SQL');assert.equal(sql.closed,true);assert.equal(sql.exitObserved,true);assert.equal(sql.exitCode,0);assert.equal(sql.stderrBytes,55);assert.deepEqual(plain(sql.sqlStates),[]);
 assert.ok(!JSON.stringify(result).includes('WARNING:'));assert.equal(f.calls.filter(r=>r.args[2]==='exec').length,1);assert.equal(result.cleanupAttempted,false);assert.equal(result.resourcesCreated,0);
});
