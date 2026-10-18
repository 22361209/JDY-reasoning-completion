import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {constants} from 'node:fs';
import * as fs from 'node:fs/promises';
import {dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {projectBackendInspectSamples,projectBackendInspectContractFailure} from './backend-inspect-contract.mjs';

const ROOT='/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository/tools/a224-a119-archive-order';
const OUT='/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a119-archive-order-20261019-0607/diagnostic';
const RUN='916698aab03342a5af2d21d0d5d43df1';
const NODE='/opt/homebrew/Cellar/node/26.5.1/bin/node',DOCKER='/opt/homebrew/Cellar/docker/29.6.0/bin/docker';
const SOCKET='unix:///Users/linzhenyue/.docker/run/docker.sock',DAEMON='1bce7378-0b88-44f3-b830-75868814963a';
const CID='fe02759e85ffbd120bac76faca51fb23c5a691077593cb6f198921b54fd72228';
const IMAGE='sha256:cff19e6215689161eb6162c11b86b0c60ddf802164f2eaf48d570f8fb79a36c5';
const OWNER='a224-a119_ui-02a626b321de4470bc8be14029a14be3',OLD='/private/tmp/'+OWNER;
const START='2026-10-18T19:33:35.036600254Z',FINISH='2026-10-18T19:33:40.292624965Z';
const NETWORK='3be730166d2f0db5fd5a4f33a34d675620287ab99ea4010b15f2b4dc1c68bd2a';
const VERSION_FORMAT='{"version":{{json .Server.Version}},"gitCommit":{{json .Server.GitCommit}},"apiVersion":{{json .Server.APIVersion}},"os":{{json .Server.Os}},"arch":{{json .Server.Arch}}}';
const REQUESTS=Object.freeze([
 {phase:'BEFORE_DAEMON',args:['info','--format','{{json .ID}}']},
 {phase:'BEFORE_VERSION',args:['version','--format',VERSION_FORMAT]},
 ...[1,2,3,4].map(i=>({phase:'INSPECT_'+i,args:['inspect',CID]})),
 {phase:'AFTER_VERSION',args:['version','--format',VERSION_FORMAT]},
 {phase:'AFTER_DAEMON',args:['info','--format','{{json .ID}}']}
].map(row=>Object.freeze({...row,args:Object.freeze(row.args)})));
export const backendInspectRequestSha256=createHash('sha256').update(JSON.stringify({contractVersion:1,socket:SOCKET,samples:4,containerId:CID,requests:REQUESTS})).digest('hex');
const PATHS=Object.freeze({freeze:OUT+'/DIAGNOSTIC-FREEZE.json',review:OUT+'/evidence/DIAGNOSTIC-CODE-REVIEW.json',claim:OUT+'/evidence/backend-inspect-diagnostic-claim.json',result:OUT+'/evidence/backend-inspect-diagnostic-result.json'});
const ENV=Object.freeze({PATH:'/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin',HOME:'/Users/linzhenyue',LANG:'C',LC_ALL:'C',TMPDIR:'/private/tmp'});
const SIGNALS=new Set(['SIGINT','SIGTERM','SIGHUP','SIGKILL','SIGQUIT','SIGABRT','SIGSEGV','SIGPIPE']);
const SQLSTATES=new Set(['08000','08001','08003','08004','08006','08007','08P01','0A000','22003','22012','22023','22P02','25006','25P02','28000','28P01','3D000','3F000','40001','40003','40P01','42000','42501','42601','42602','42703','42803','42804','42809','42846','42883','42P01','42P18','53000','53100','53200','53300','54000','54001','54011','55000','55P03','57000','57014','57P01','57P02','57P03','58000','58030','XX000','XX001','XX002']);
const PHASES=new Set(REQUESTS.map(x=>x.phase));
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
 try{freeze=exact(parse(a.bytes.toString('utf8'),'DIAGNOSTIC_FREEZE_JSON'),['contractVersion','task','runId','mode','requestSha256','sources','tools'],'DIAGNOSTIC_FREEZE_SCHEMA');review=exact(parse(b.bytes.toString('utf8'),'DIAGNOSTIC_REVIEW_JSON'),['contractVersion','decision','freezeSha256','openP1','openP2'],'DIAGNOSTIC_REVIEW_SCHEMA');}finally{a.bytes.fill(0);b.bytes.fill(0);}
 need(freeze.contractVersion===1&&freeze.task==='A119_BACKEND_ARCHIVE_ORDER_CONTRACT'&&freeze.runId===RUN&&freeze.mode==='READ_ONLY_BACKEND_INSPECT_DIAGNOSTIC'&&freeze.requestSha256===backendInspectRequestSha256,'DIAGNOSTIC_FREEZE_SCOPE');
 need(review.contractVersion===1&&review.decision==='APPROVED'&&review.freezeSha256===a.sha256&&review.openP1===0&&review.openP2===0,'DIAGNOSTIC_REVIEW_NOT_APPROVED');
 const expectedSources=[ROOT+'/stage/scripts/backend-inspect-diagnostic.mjs',ROOT+'/stage/scripts/backend-inspect-contract.mjs'];
 need(new Set(expectedSources).size===expectedSources.length,'DIAGNOSTIC_DEPENDENCY_DUPLICATE');
 for(const [rows,paths,max]of [[freeze.sources,expectedSources,2*1024*1024],[freeze.tools,[NODE,DOCKER],256*1024*1024]]){
  need(Array.isArray(rows)&&rows.length===paths.length,'DIAGNOSTIC_PIN_SET');const seen=new Set();
  for(const raw of rows){active(signal);const pin=exact(raw,['path','sha256','bytes'],'DIAGNOSTIC_PIN_SCHEMA');need(paths.includes(pin.path)&&!seen.has(pin.path)&&typeof pin.sha256==='string'&&/^[0-9a-f]{64}$/.test(pin.sha256)&&Number.isSafeInteger(pin.bytes)&&pin.bytes>0&&pin.bytes<=max,'DIAGNOSTIC_PIN_SCOPE');seen.add(pin.path);const read=await stableRead(fsIO,pin.path,max);try{need(read.sha256===pin.sha256&&read.bytes.length===pin.bytes,'DIAGNOSTIC_PIN_DRIFT');}finally{read.bytes.fill(0);}}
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
// Access only own data descriptors; no field getter or arbitrary exception property is evaluated.
function field(value,key,code){need(value!==null&&typeof value==='object'&&!Array.isArray(value),code);const d=Object.getOwnPropertyDescriptor(value,key);need(d&&Object.hasOwn(d,'value'),code);return d.value;}
function list(value,min,max,code){need(Array.isArray(value),code);const ds=Object.getOwnPropertyDescriptors(value),length=ds.length?.value;need(Number.isSafeInteger(length)&&length>=min&&length<=max&&Reflect.ownKeys(ds).length===length+1,code);return Array.from({length},(_,i)=>{const d=ds[String(i)];need(d&&Object.hasOwn(d,'value'),code);return d.value;});}
function sequence(value,expected,code){const actual=list(value,expected.length,expected.length,code);need(actual.every((x,i)=>x===expected[i]),code);}
function inspectIdentity(raw){
 const identity='DIAGNOSTIC_BACKEND_IDENTITY',terminal='DIAGNOSTIC_BACKEND_TERMINAL',security='DIAGNOSTIC_BACKEND_SECURITY';
 need(field(raw,'Id',identity)===CID&&field(raw,'Image',identity)===IMAGE&&field(raw,'Name',identity)==='/'+OWNER+'-a119-ui',identity);
 const state=field(raw,'State',terminal);for(const [key,value]of Object.entries({Running:false,Paused:false,Restarting:false,Dead:false,ExitCode:1,OOMKilled:false,StartedAt:START,FinishedAt:FINISH}))need(field(state,key,terminal)===value,terminal);
 const config=field(raw,'Config',identity);need(field(field(config,'Labels',identity),'a224.owner',identity)===OWNER&&field(config,'User',identity)==='501',identity);
 sequence(field(config,'Cmd',security),['java','-jar','/app/app.jar','--spring.config.location=/app/backend.properties','--server.port=8080'],security);
 const host=field(raw,'HostConfig',security);for(const[key,value]of Object.entries({NanoCpus:2000000000,Memory:1073741824,PidsLimit:256,ReadonlyRootfs:true}))need(field(host,key,security)===value,security);
 sequence(field(host,'CapDrop',security),['ALL'],security);const options=list(field(host,'SecurityOpt',security),1,1,security);need(['no-new-privileges','no-new-privileges:true'].includes(options[0]),security);
 const network='DIAGNOSTIC_BACKEND_NETWORK';need(field(host,'NetworkMode',network)===NETWORK,network);const networks=field(field(raw,'NetworkSettings',network),'Networks',network);need(Object.keys(networks).length===1&&Object.hasOwn(networks,OWNER+'-network'),network);const networkId=field(field(networks,OWNER+'-network',network),'NetworkID',network);need(networkId===''||networkId===NETWORK,network);
 const ports='DIAGNOSTIC_BACKEND_PORTS',bindings=field(host,'PortBindings',ports);need(Object.keys(bindings).length===1&&Object.hasOwn(bindings,'8080/tcp'),ports);const binding=list(field(bindings,'8080/tcp',ports),1,1,ports)[0];need(field(binding,'HostIp',ports)==='127.0.0.1'&&field(binding,'HostPort',ports)==='18276',ports);
 const mounts='DIAGNOSTIC_BACKEND_MOUNTS',expected=new Map([['/app/app.jar',[OLD+'/project/backend.jar',false]],['/app/backend.properties',[OLD+'/a119-ui/backend.properties',false]],['/app/control',[OLD+'/control',false]],['/run/a112',[OLD+'/backend-tmp',true]],['/tmp',[OLD+'/backend-tmp',true]]]);
 for(const m of list(field(raw,'Mounts',mounts),5,5,mounts)){const destination=field(m,'Destination',mounts);need(expected.has(destination),mounts);const [source,rw]=expected.get(destination);need(field(m,'Type',mounts)==='bind'&&field(m,'Source',mounts)===source&&field(m,'RW',mounts)===rw,mounts);expected.delete(destination);}need(expected.size===0,mounts);
 return true;
}
function versionIdentity(raw){const x=exact(raw,['version','gitCommit','apiVersion','os','arch'],'DIAGNOSTIC_VERSION_SCHEMA');need(same(x,{version:'29.5.3',gitCommit:'285b471',apiVersion:'1.54',os:'linux',arch:'arm64'}),'DIAGNOSTIC_VERSION_IDENTITY');}
function rejectCancellation(result,signal){if(signal?.aborted){result.cancelled=true;result.ok=false;if(result.code!=='DIAGNOSTIC_RESULT_PERSISTENCE_FAILED')result.code='DIAGNOSTIC_CANCELLED';}}
export async function executeBackendInspectDiagnostic({fsIO=fs,spawnImpl=spawn,signal}={}){
 const started=Date.now();
 const result={contractVersion:1,kind:'A119_BACKEND_INSPECT_DIAGNOSTIC_RESULT',runId:RUN,startedAt:new Date(started).toISOString(),finishedAt:null,durationMs:null,ok:false,code:null,cancelled:false,acceptanceRequires:'CLOSED_ROOT_LAUNCHER_EXIT_ZERO',claimConsumed:false,claimDurable:false,freezeSha256:null,reviewSha256:null,requestSha256:backendInspectRequestSha256,daemonBeforeVerified:false,daemonAfterVerified:false,versionBeforeVerified:false,versionAfterVerified:false,samplesVerified:0,commands:[],projection:null,contractFailure:null,resourcesCreated:0,cleanupAttempted:false};
 const samples=[];let out='',err='';
 try{
  need(!invoked,'DIAGNOSTIC_PROCESS_ONCE');invoked=true;Object.assign(result,await admit(fsIO,signal));active(signal);
  await writeNew(fsIO,PATHS.claim,{contractVersion:1,kind:'A119_BACKEND_INSPECT_DIAGNOSTIC_CLAIM',runId:RUN,status:'CONSUMED_NO_AUTOMATIC_RETRY',freezeSha256:result.freezeSha256,reviewSha256:result.reviewSha256,requestSha256:backendInspectRequestSha256},()=>{result.claimConsumed=true;});result.claimDurable=true;active(signal);
  for(const request of REQUESTS){
   const {phase,args}=request;need(PHASES.has(phase)&&result.commands.length<REQUESTS.length&&REQUESTS[result.commands.length]===request,'DIAGNOSTIC_COMMAND_SCOPE');active(signal);
   const r=await command(args,{signal,spawnImpl});const {sqlStates,unrecognizedSqlstate,...receipt}=r.receipt;result.commands.push({sequence:result.commands.length+1,phase,...receipt});out=r.out;err=r.err;
   need(receipt.dispatched&&receipt.closed&&receipt.exitObserved&&!receipt.timedOut&&!receipt.cancelled&&!receipt.spawnError&&!receipt.ioError&&!receipt.outputExceeded&&receipt.exitCode===0&&receipt.signal===null,'DIAGNOSTIC_COMMAND_UNPROVEN');active(signal);need(err.trim()==='','DIAGNOSTIC_STDERR_NONEMPTY');
   if(phase==='BEFORE_DAEMON'||phase==='AFTER_DAEMON'){need(parse(out,'DIAGNOSTIC_DAEMON_JSON')===DAEMON,'DIAGNOSTIC_DAEMON_IDENTITY');result[phase==='BEFORE_DAEMON'?'daemonBeforeVerified':'daemonAfterVerified']=true;}
   else if(phase==='BEFORE_VERSION'||phase==='AFTER_VERSION'){versionIdentity(parse(out,'DIAGNOSTIC_VERSION_JSON'));result[phase==='BEFORE_VERSION'?'versionBeforeVerified':'versionAfterVerified']=true;}
   else {const raw=list(parse(out,'DIAGNOSTIC_INSPECT_JSON'),1,1,'DIAGNOSTIC_INSPECT_COUNT')[0];inspectIdentity(raw);samples.push(raw);result.samplesVerified++;}
   out='';err='';
  }
  need(samples.length===4&&result.commands.length===8&&result.daemonBeforeVerified&&result.daemonAfterVerified&&result.versionBeforeVerified&&result.versionAfterVerified,'DIAGNOSTIC_SAMPLE_SET_UNPROVEN');
  try{result.projection=projectBackendInspectSamples(samples);}catch(error){result.contractFailure=projectBackendInspectContractFailure(error);need(false,'DIAGNOSTIC_COMPARISON_REJECTED');}
  active(signal);need(result.projection.allMountPermutationOnlyEqual&&result.projection.allOtherFieldsEqual&&result.projection.unknownChangedCount===0&&['MOUNT_ORDER_ONLY','NOT_REPRODUCED'].includes(result.projection.status),'DIAGNOSTIC_UNEXPLAINED_DRIFT');result.ok=true;
 }catch(error){result.code=failures.get(error)??'DIAGNOSTIC_UNKNOWN';}
 finally{out='';err='';samples.length=0;const finished=Date.now();result.finishedAt=new Date(finished).toISOString();result.durationMs=Math.max(0,finished-started);}
 rejectCancellation(result,signal);
 // This immutable file is only a candidate. Post-serialization cancellation or
 // fsync failure cannot revoke it; acceptance also requires the closed root
 // launcher receipt and CLI exit zero. No rewrite or automatic retry is allowed.
 if(result.claimConsumed){try{await writeNew(fsIO,PATHS.result,result);}catch{result.ok=false;result.code='DIAGNOSTIC_RESULT_PERSISTENCE_FAILED';}}
 rejectCancellation(result,signal);return result;
}
async function main(){
 if(process.argv.length!==3||process.argv[2]!=='--execute-once'){process.stdout.write(JSON.stringify({ok:false,code:'DIAGNOSTIC_ARGUMENTS'})+'\n');process.exitCode=1;return;}
 const controller=new AbortController(),cancel=()=>controller.abort();for(const sig of ['SIGINT','SIGTERM','SIGHUP'])process.on(sig,cancel);
 try{const result=await executeBackendInspectDiagnostic({signal:controller.signal});rejectCancellation(result,controller.signal);process.stdout.write(JSON.stringify({ok:result.ok,code:result.code,cancelled:result.cancelled,claimConsumed:result.claimConsumed,commands:result.commands.length,samplesVerified:result.samplesVerified,status:result.projection?.status??null,resultPersisted:result.claimConsumed&&result.code!=='DIAGNOSTIC_RESULT_PERSISTENCE_FAILED'})+'\n');if(!result.ok)process.exitCode=1;}catch{process.stdout.write('{"ok":false,"code":"DIAGNOSTIC_UNKNOWN"}\n');process.exitCode=1;}finally{for(const sig of ['SIGINT','SIGTERM','SIGHUP'])process.removeListener(sig,cancel);}
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))await main();
