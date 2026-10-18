import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {constants} from 'node:fs';
import * as fs from 'node:fs/promises';
import {dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {catalogDiagnosticSql,catalogDiagnosticSqlSha256,projectCatalogDiagnostic,catalogDiagnosticSourcePins as sourcePins} from '../stage/scripts/catalog-diagnostic-sql.mjs';

const ROOT='/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository/tools/a224-a119-oid-contract';
const OUT='/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a119-oid-contract-20261019-0535/diagnostic-r2';
const RUN='d33d27e25254431297e9b69feead5a1d';
const NODE='/opt/homebrew/Cellar/node/26.5.1/bin/node',DOCKER='/opt/homebrew/Cellar/docker/29.6.0/bin/docker';
const SOCKET='unix:///Users/linzhenyue/.docker/run/docker.sock',DAEMON='1bce7378-0b88-44f3-b830-75868814963a';
const CID='4b58fdb8c8649bbd0f600f37e2aab127b022863b707ae6a186759c0e09d886c1';
const IMAGE='sha256:081f1bc7bd5e143dbb6e487b710bbc27712cdcfaced4c071b8e47349aa1b4171';
const OWNER='a224-a119_ui-02a626b321de4470bc8be14029a14be3';
const START='2026-10-18T19:33:32.265046086Z',NETWORK='3be730166d2f0db5fd5a4f33a34d675620287ab99ea4010b15f2b4dc1c68bd2a';
const PATHS=Object.freeze({freeze:OUT+'/DIAGNOSTIC-FREEZE.json',review:OUT+'/evidence/DIAGNOSTIC-CODE-REVIEW.json',claim:OUT+'/evidence/catalog-diagnostic-claim.json',result:OUT+'/evidence/catalog-diagnostic-result.json'});
const ENV=Object.freeze({PATH:'/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin',HOME:'/Users/linzhenyue',LANG:'C',LC_ALL:'C',TMPDIR:'/private/tmp'});
const SIGNALS=new Set(['SIGINT','SIGTERM','SIGHUP','SIGKILL','SIGQUIT','SIGABRT','SIGSEGV','SIGPIPE']);
const SQLSTATES=new Set(['08000','08001','08003','08004','08006','08007','08P01','0A000','22003','22012','22023','22P02','25006','25P02','28000','28P01','3D000','3F000','40001','40003','40P01','42000','42501','42601','42602','42703','42803','42804','42809','42846','42883','42P01','42P18','53000','53100','53200','53300','54000','54001','54011','55000','55P03','57000','57014','57P01','57P02','57P03','58000','58030','XX000','XX001','XX002']);
const PHASES=new Set(['BEFORE_DAEMON','BEFORE_CONTAINER','BEFORE_DAEMON_END','SQL','AFTER_DAEMON','AFTER_CONTAINER','AFTER_DAEMON_END']);
const MAX_OUTPUT=131072,TIMEOUT_MS=10000,CLOSE_GRACE_MS=2000;
const failures=new WeakMap();let invoked=false;
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const fileIdentity=s=>[s.dev,s.ino,s.uid,s.mode,s.nlink,s.size,s.mtimeMs,s.ctimeMs];
function need(value,code){if(!value){const e=new Error(code);failures.set(e,code);throw e;}}
function active(signal){need(!signal?.aborted,'DIAGNOSTIC_CANCELLED');}
function exact(value,keys,code){need(value!==null&&typeof value==='object'&&!Array.isArray(value),code);const ds=Object.getOwnPropertyDescriptors(value),actual=Reflect.ownKeys(ds);need(actual.length===keys.length&&actual.every(k=>typeof k==='string'&&keys.includes(k))&&keys.every(k=>Object.hasOwn(ds[k],'value')),code);return Object.fromEntries(keys.map(k=>[k,ds[k].value]));}
async function stableRead(fsIO,path,max){
 let fd,bytes;
 try{const before=await fsIO.lstat(path);need(before.isFile()&&!before.isSymbolicLink()&&before.uid===process.getuid()&&before.nlink===1&&(before.mode&0o022)===0&&before.size>0&&before.size<=max&&await fsIO.realpath(path)===path,'DIAGNOSTIC_INPUT_IDENTITY');fd=await fsIO.open(path,constants.O_RDONLY|constants.O_NOFOLLOW);need(same(fileIdentity(before),fileIdentity(await fd.stat())),'DIAGNOSTIC_INPUT_CHANGED');bytes=await fd.readFile();need(bytes.length===before.size&&same(fileIdentity(before),fileIdentity(await fd.stat()))&&same(fileIdentity(before),fileIdentity(await fsIO.lstat(path)))&&await fsIO.realpath(path)===path,'DIAGNOSTIC_INPUT_CHANGED');return {bytes,sha256:hash(bytes)};}catch(e){bytes?.fill(0);throw e;}finally{if(fd)await fd.close();}
}
async function writeNew(fsIO,path,value,onCreated=()=>{}){
 const parent=dirname(path),before=await fsIO.lstat(parent);need(before.isDirectory()&&!before.isSymbolicLink()&&before.uid===process.getuid()&&(before.mode&0o022)===0&&await fsIO.realpath(parent)===parent,'DIAGNOSTIC_OUTPUT_DIRECTORY');let fd,dir;
 try{fd=await fsIO.open(path,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);onCreated();const created=await fd.stat();need(created.isFile()&&created.uid===process.getuid()&&created.nlink===1&&(created.mode&0o777)===0o600,'DIAGNOSTIC_OUTPUT_IDENTITY');await fd.writeFile(JSON.stringify(value,null,2)+'\n');await fd.sync();await fd.close();fd=null;const after=await fsIO.lstat(parent);need(before.dev===after.dev&&before.ino===after.ino&&before.uid===after.uid&&before.mode===after.mode&&await fsIO.realpath(parent)===parent,'DIAGNOSTIC_OUTPUT_DIRECTORY_CHANGED');dir=await fsIO.open(parent,constants.O_RDONLY|constants.O_NOFOLLOW);await dir.sync();}finally{if(fd)await fd.close();if(dir)await dir.close();}
}
function parse(text,code){try{return JSON.parse(text);}catch{need(false,code);}}
async function admit(fsIO,signal){
 active(signal);need(process.execPath===NODE,'DIAGNOSTIC_NODE_PATH');
 const a=await stableRead(fsIO,PATHS.freeze,65536),b=await stableRead(fsIO,PATHS.review,65536);let freeze,review;
 try{freeze=exact(parse(a.bytes.toString('utf8'),'DIAGNOSTIC_FREEZE_JSON'),['contractVersion','task','runId','mode','statementSha256','sources','tools'],'DIAGNOSTIC_FREEZE_SCHEMA');review=exact(parse(b.bytes.toString('utf8'),'DIAGNOSTIC_REVIEW_JSON'),['contractVersion','decision','freezeSha256','openP1','openP2'],'DIAGNOSTIC_REVIEW_SCHEMA');}finally{a.bytes.fill(0);b.bytes.fill(0);}
 need(freeze.contractVersion===1&&freeze.task==='A119_PG16_OID_CATALOG_CONTRACT'&&freeze.runId===RUN&&freeze.mode==='READ_ONLY_CATALOG_DIAGNOSTIC'&&freeze.statementSha256===catalogDiagnosticSqlSha256&&hash(catalogDiagnosticSql)===catalogDiagnosticSqlSha256,'DIAGNOSTIC_FREEZE_SCOPE');
 need(review.contractVersion===1&&review.decision==='APPROVED'&&review.freezeSha256===a.sha256&&review.openP1===0&&review.openP2===0,'DIAGNOSTIC_REVIEW_NOT_APPROVED');
 const dependencyPath='/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository/'+sourcePins.module;
 need(sourcePins.module==='tools/a224-a119-java-baseline/stage/scripts/retained-db-contract.mjs'&&sourcePins.moduleSha256==='c54b2da1e5d841773898ee9fe72bace2cdaaca33f04d1899e9274b85f2243a5d','DIAGNOSTIC_DEPENDENCY_SCOPE');
 const expectedSources=[ROOT+'/catalog-diagnostic-r2/catalog-diagnostic-runner.mjs',ROOT+'/stage/scripts/catalog-diagnostic-sql.mjs',dependencyPath];
 need(new Set(expectedSources).size===expectedSources.length,'DIAGNOSTIC_DEPENDENCY_DUPLICATE');
 for(const [rows,paths,max]of [[freeze.sources,expectedSources,2*1024*1024],[freeze.tools,[NODE,DOCKER],256*1024*1024]]){
  need(Array.isArray(rows)&&rows.length===paths.length,'DIAGNOSTIC_PIN_SET');const seen=new Set();
  for(const raw of rows){active(signal);const pin=exact(raw,['path','sha256','bytes'],'DIAGNOSTIC_PIN_SCHEMA');need(paths.includes(pin.path)&&!seen.has(pin.path)&&typeof pin.sha256==='string'&&/^[0-9a-f]{64}$/.test(pin.sha256)&&Number.isSafeInteger(pin.bytes)&&pin.bytes>0&&pin.bytes<=max,'DIAGNOSTIC_PIN_SCOPE');seen.add(pin.path);const read=await stableRead(fsIO,pin.path,max);try{need(read.sha256===pin.sha256&&read.bytes.length===pin.bytes,'DIAGNOSTIC_PIN_DRIFT');if(pin.path===dependencyPath)need(pin.sha256===sourcePins.moduleSha256,'DIAGNOSTIC_DEPENDENCY_PIN');}finally{read.bytes.fill(0);}}
 }
 active(signal);return {freezeSha256:a.sha256,reviewSha256:b.sha256};
}
function sqlstates(text){const values=new Set();let unrecognized=false;for(const line of text.split('\n')){const match=/^(?:ERROR|FATAL|PANIC|WARNING|NOTICE|INFO|LOG|DEBUG):  ([0-9A-Z]{5})\r?$/.exec(line);if(match){if(SQLSTATES.has(match[1]))values.add(match[1]);else unrecognized=true;}}return {sqlStates:[...values].sort(),unrecognizedSqlstate:unrecognized};}

// The direct child is never detached. Cancellation/timeout targets that exact
// ChildProcess only. 'close' (not 'error' or 'exit') is the closure evidence.
async function command(args,{stdin='',signal,spawnImpl=spawn,setTimer=setTimeout,clearTimer=clearTimeout,timeoutMs=TIMEOUT_MS,graceMs=CLOSE_GRACE_MS}={}){
 const receipt={dispatched:false,closed:false,exitObserved:false,exitCode:null,signal:null,timedOut:false,cancelled:Boolean(signal?.aborted),spawnError:false,ioError:false,outputExceeded:false,stdoutBytes:0,stderrBytes:0,sqlStates:[],unrecognizedSqlstate:false};
 if(receipt.cancelled)return {receipt,out:'',err:''};
 return new Promise(resolveResult=>{
  let child,finished=false,timer,grace,killTimer;const stdout=[],stderr=[];
  const finish=()=>{if(finished)return;finished=true;for(const t of [timer,grace,killTimer])if(t!==undefined)clearTimer(t);signal?.removeEventListener('abort',abort);const out=Buffer.concat(stdout).toString('utf8'),err=Buffer.concat(stderr).toString('utf8');for(const bytes of [...stdout,...stderr])bytes.fill(0);Object.assign(receipt,sqlstates(err));resolveResult({receipt:Object.freeze({...receipt,sqlStates:Object.freeze([...receipt.sqlStates])}),out,err});};
  const kill=name=>{try{if(child&&!receipt.closed&&!receipt.exitObserved)child.kill(name);}catch{receipt.ioError=true;}};
  const stop=()=>{if(finished)return;kill('SIGTERM');if(finished)return;if(killTimer===undefined)killTimer=setTimer(()=>kill('SIGKILL'),250);if(grace===undefined)grace=setTimer(()=>{kill('SIGKILL');if(!receipt.closed){receipt.ioError=true;finish();for(const stream of [child?.stdin,child?.stdout,child?.stderr]){try{stream?.destroy();}catch{}}try{child?.unref();}catch{}}else finish();},graceMs);};
  const abort=()=>{receipt.cancelled=true;stop();};signal?.addEventListener('abort',abort,{once:true});
  try{child=spawnImpl(DOCKER,['--host',SOCKET,...args],{env:{...ENV},stdio:['pipe','pipe','pipe'],detached:false});receipt.dispatched=true;
   child.once('error',()=>{if(finished)return;receipt.spawnError=true;stop();});child.once('exit',(code,sig)=>{if(finished)return;receipt.exitObserved=true;receipt.exitCode=Number.isInteger(code)&&code>=0&&code<=255?code:null;receipt.signal=sig===null?null:SIGNALS.has(sig)?sig:'UNKNOWN';});
   child.once('close',(code,sig)=>{if(finished)return;receipt.closed=true;receipt.exitCode=Number.isInteger(code)&&code>=0&&code<=255?code:null;receipt.signal=sig===null?null:SIGNALS.has(sig)?sig:'UNKNOWN';finish();});
   const collect=(kind,buffer)=>{if(finished)return;if(!Buffer.isBuffer(buffer)){receipt.ioError=true;stop();return;}receipt[kind==='out'?'stdoutBytes':'stderrBytes']+=buffer.length;if(receipt.stdoutBytes+receipt.stderrBytes>MAX_OUTPUT){receipt.outputExceeded=true;stop();return;}(kind==='out'?stdout:stderr).push(Buffer.from(buffer));};
   child.stdout.on('data',b=>collect('out',b));child.stderr.on('data',b=>collect('err',b));for(const stream of [child.stdin,child.stdout,child.stderr])stream.on('error',()=>{if(finished)return;receipt.ioError=true;stop();});
   timer=setTimer(()=>{receipt.timedOut=true;stop();},timeoutMs);child.stdin.end(stdin);if(signal?.aborted)abort();
  }catch{receipt.spawnError=true;if(child)stop();else finish();}
 });
}
const INSPECT='{"id":{{json .Id}},"image":{{json .Image}},"name":{{json .Name}},"owner":{{json (index .Config.Labels "a224.owner")}},"startedAt":{{json .State.StartedAt}},"running":{{json .State.Running}},"paused":{{json .State.Paused}},"networkMode":{{json .HostConfig.NetworkMode}},"networkCount":{{len .NetworkSettings.Networks}},"networkId":{{json (index .NetworkSettings.Networks "'+OWNER+'-network").NetworkID}},"networkIp":{{json (index .NetworkSettings.Networks "'+OWNER+'-network").IPAddress}},"portKeyCount":{{len .NetworkSettings.Ports}},"bindings":[{{range $i,$p := index .NetworkSettings.Ports "5432/tcp"}}{{if $i}},{{end}}{"hostIp":{{json $p.HostIp}},"hostPort":{{json $p.HostPort}}}{{end}}],"mounts":[{{range $i,$m := .Mounts}}{{if $i}},{{end}}{"type":{{json $m.Type}},"name":{{json $m.Name}},"destination":{{json $m.Destination}},"rw":{{json $m.RW}}}{{end}}]}';
function inspectIdentity(raw){
 const x=exact(raw,['id','image','name','owner','startedAt','running','paused','networkMode','networkCount','networkId','networkIp','portKeyCount','bindings','mounts'],'DIAGNOSTIC_CONTAINER_SCHEMA');
 need(x.id===CID&&x.image===IMAGE&&x.name==='/'+OWNER+'-pg'&&x.owner===OWNER&&x.startedAt===START&&x.running===true&&x.paused===false&&x.networkMode===NETWORK&&x.networkCount===1&&x.networkId===NETWORK,'DIAGNOSTIC_CONTAINER_IDENTITY');
 need(typeof x.networkIp==='string'&&/^(?:[0-9]{1,3}\.){3}[0-9]{1,3}$/.test(x.networkIp),'DIAGNOSTIC_NETWORK_IP');const octets=x.networkIp.split('.').map(Number);need(octets.every(n=>n>=0&&n<=255)&&octets[0]>0&&octets[0]!==127&&octets[0]<224,'DIAGNOSTIC_NETWORK_IP');
 need(x.portKeyCount===1&&Array.isArray(x.bindings)&&x.bindings.length===1&&same(exact(x.bindings[0],['hostIp','hostPort'],'DIAGNOSTIC_PORT_SCHEMA'),{hostIp:'127.0.0.1',hostPort:'54276'}),'DIAGNOSTIC_PORT_IDENTITY');
 need(Array.isArray(x.mounts)&&x.mounts.length===1&&same(exact(x.mounts[0],['type','name','destination','rw'],'DIAGNOSTIC_MOUNT_SCHEMA'),{type:'volume',name:OWNER+'-pg',destination:'/var/lib/postgresql/data',rw:true}),'DIAGNOSTIC_MOUNT_IDENTITY');return x.networkIp;
}
function rejectCancellation(result,signal){if(signal?.aborted){result.cancelled=true;result.ok=false;if(result.code!=='DIAGNOSTIC_RESULT_PERSISTENCE_FAILED')result.code='DIAGNOSTIC_CANCELLED';}}
export async function executeCatalogDiagnostic({fsIO=fs,spawnImpl=spawn,signal}={}){
 const started=Date.now();
 const result={contractVersion:1,kind:'A119_PG16_CATALOG_DIAGNOSTIC_RESULT',runId:RUN,startedAt:new Date(started).toISOString(),finishedAt:null,durationMs:null,ok:false,code:null,cancelled:false,acceptanceRequires:'CLOSED_ROOT_LAUNCHER_EXIT_ZERO',claimConsumed:false,claimDurable:false,freezeSha256:null,reviewSha256:null,statementSha256:catalogDiagnosticSqlSha256,identityBeforeVerified:false,identityAfterVerified:false,sameContainerIpVerified:false,commands:[],projection:null,resourcesCreated:0,cleanupAttempted:false};
 let out='',err='';
 try{
  need(!invoked,'DIAGNOSTIC_PROCESS_ONCE');invoked=true;Object.assign(result,await admit(fsIO,signal));active(signal);
  await writeNew(fsIO,PATHS.claim,{contractVersion:1,kind:'A119_PG16_CATALOG_DIAGNOSTIC_CLAIM',runId:RUN,status:'CONSUMED_NO_AUTOMATIC_RETRY',freezeSha256:result.freezeSha256,reviewSha256:result.reviewSha256,statementSha256:catalogDiagnosticSqlSha256},()=>{result.claimConsumed=true;});result.claimDurable=true;active(signal);
  const run=async(phase,args,stdin='')=>{need(PHASES.has(phase)&&result.commands.length<7,'DIAGNOSTIC_COMMAND_SCOPE');active(signal);const r=await command(args,{stdin,signal,spawnImpl,timeoutMs:phase==='SQL'?20000:TIMEOUT_MS});result.commands.push({sequence:result.commands.length+1,phase,...r.receipt});out=r.out;err=r.err;need(r.receipt.dispatched&&r.receipt.closed&&r.receipt.exitObserved&&!r.receipt.timedOut&&!r.receipt.cancelled&&!r.receipt.spawnError&&!r.receipt.ioError&&!r.receipt.outputExceeded&&r.receipt.exitCode===0&&r.receipt.signal===null,'DIAGNOSTIC_COMMAND_UNPROVEN');active(signal);need(err.trim()==='','DIAGNOSTIC_STDERR_NONEMPTY');return out;};
  const guard=async(prefix)=>{need(parse(await run(prefix+'_DAEMON',['info','--format','{{json .ID}}']),'DIAGNOSTIC_DAEMON_JSON')===DAEMON,'DIAGNOSTIC_DAEMON_IDENTITY');const ip=inspectIdentity(parse(await run(prefix+'_CONTAINER',['container','inspect','--format',INSPECT,CID]),'DIAGNOSTIC_CONTAINER_JSON'));need(parse(await run(prefix+'_DAEMON_END',['info','--format','{{json .ID}}']),'DIAGNOSTIC_DAEMON_JSON')===DAEMON,'DIAGNOSTIC_DAEMON_IDENTITY');return ip;};
  const before=await guard('BEFORE');result.identityBeforeVerified=true;
  const sqlOut=await run('SQL',['exec','-i',CID,'/usr/bin/env','-i','PATH=/usr/local/bin:/usr/bin:/bin','LC_ALL=C','PGPASSFILE=/dev/null/a224-no-password-file','PGSERVICEFILE=/dev/null','PGCONNECT_TIMEOUT=5','psql','-X','-w','-qAt','-h','/var/run/postgresql','-U','jdy','-d','jdy_erp','-v','ON_ERROR_STOP=1','-v','VERBOSITY=sqlstate'],catalogDiagnosticSql);
  const after=await guard('AFTER');result.identityAfterVerified=true;need(before===after,'DIAGNOSTIC_NETWORK_IP_CHANGED');result.sameContainerIpVerified=true;
  const raw=parse(sqlOut,'DIAGNOSTIC_SQL_JSON');try{result.projection=projectCatalogDiagnostic(raw);}catch{need(false,'DIAGNOSTIC_PROJECTION_REJECTED');}active(signal);result.ok=true;
 }catch(error){result.code=failures.get(error)??'DIAGNOSTIC_UNKNOWN';}
 finally{out='';err='';const finished=Date.now();result.finishedAt=new Date(finished).toISOString();result.durationMs=Math.max(0,finished-started);}
 rejectCancellation(result,signal);
 // The immutable disk file is a candidate receipt. Cancellation or persistence
 // failure can happen after serialization; neither permits an in-place rewrite or
 // a claim that the disk candidate was revoked. Root must also verify CLI exit 0
 // and the launcher's complete child/process/descriptor closure evidence.
 if(result.claimConsumed){try{await writeNew(fsIO,PATHS.result,result);}catch{result.ok=false;result.code='DIAGNOSTIC_RESULT_PERSISTENCE_FAILED';}}
 rejectCancellation(result,signal);
 return result;
}
async function main(){
 if(process.argv.length!==3||process.argv[2]!=='--execute-once'){process.stdout.write(JSON.stringify({ok:false,code:'DIAGNOSTIC_ARGUMENTS'})+'\n');process.exitCode=1;return;}
 const controller=new AbortController(),cancel=()=>controller.abort();for(const sig of ['SIGINT','SIGTERM','SIGHUP'])process.on(sig,cancel);
 try{const result=await executeCatalogDiagnostic({signal:controller.signal});rejectCancellation(result,controller.signal);process.stdout.write(JSON.stringify({ok:result.ok,code:result.code,cancelled:result.cancelled,claimConsumed:result.claimConsumed,commands:result.commands.length,resultPersisted:result.claimConsumed&&result.code!=='DIAGNOSTIC_RESULT_PERSISTENCE_FAILED'})+'\n');if(!result.ok)process.exitCode=1;}catch{process.stdout.write('{"ok":false,"code":"DIAGNOSTIC_UNKNOWN"}\n');process.exitCode=1;}finally{for(const sig of ['SIGINT','SIGTERM','SIGHUP'])process.removeListener(sig,cancel);}
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))await main();
