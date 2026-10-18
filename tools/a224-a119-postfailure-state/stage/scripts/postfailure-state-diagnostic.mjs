import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {constants} from 'node:fs';
import * as fs from 'node:fs/promises';
import {dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {postfailureStateSql,postfailureStateSqlSha256,projectPostfailureState} from './postfailure-state-sql.mjs';

const ROOT='/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository/tools/a224-a119-postfailure-state';
const OUT='/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a119-postfailure-state-20261019-0636';
const RUN='f0ab8cdc198a491d9a7bead8a8fb7e6e';
const NODE='/opt/homebrew/Cellar/node/26.5.1/bin/node',DOCKER='/opt/homebrew/Cellar/docker/29.6.0/bin/docker';
const SOCKET='unix:///Users/linzhenyue/.docker/run/docker.sock',DAEMON='1bce7378-0b88-44f3-b830-75868814963a';
const OWNER='a224-a119_ui-02a626b321de4470bc8be14029a14be3';
const NETWORK='3be730166d2f0db5fd5a4f33a34d675620287ab99ea4010b15f2b4dc1c68bd2a';
const OLD_BACKEND_ID='fe02759e85ffbd120bac76faca51fb23c5a691077593cb6f198921b54fd72228',BACKEND_NAME=OWNER+'-a119-ui';
const RESOURCES=Object.freeze({
 pg:Object.freeze({id:'4b58fdb8c8649bbd0f600f37e2aab127b022863b707ae6a186759c0e09d886c1',image:'sha256:081f1bc7bd5e143dbb6e487b710bbc27712cdcfaced4c071b8e47349aa1b4171',startedAt:'2026-10-18T19:33:32.265046086Z',port:5432,hostPort:'54276',target:'/var/lib/postgresql/data'}),
 redis:Object.freeze({id:'206db98752433f4e1eacf7b49cd5cfd5acba77157f564ec43a5434412a269ecf',image:'sha256:33d7c9a245edd95e6703a0addbeaa48fe40c3b3b4783627a72085155462ebfdb',startedAt:'2026-10-18T19:33:32.536354836Z',port:6379,hostPort:'63276',target:'/data'})
});
const VERSION_FORMAT='{"version":{{json .Server.Version}},"gitCommit":{{json .Server.GitCommit}},"apiVersion":{{json .Server.APIVersion}},"os":{{json .Server.Os}},"arch":{{json .Server.Arch}}}';
const PATHS=Object.freeze({freeze:OUT+'/DIAGNOSTIC-FREEZE.json',review:OUT+'/evidence/DIAGNOSTIC-CODE-REVIEW.json',claim:OUT+'/evidence/postfailure-state-claim.json',result:OUT+'/evidence/postfailure-state-result.json'});
const ENV=Object.freeze({PATH:'/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin',HOME:'/Users/linzhenyue',LANG:'C',LC_ALL:'C',TMPDIR:'/private/tmp'});
const SIGNALS=new Set(['SIGINT','SIGTERM','SIGHUP','SIGKILL','SIGQUIT','SIGABRT','SIGSEGV','SIGPIPE']);
const SQLSTATES=new Set(['08000','08001','08003','08004','08006','08007','08P01','0A000','22003','22012','22023','22P02','25006','25P02','28000','28P01','3D000','3F000','40001','40003','40P01','42000','42501','42601','42602','42703','42803','42804','42809','42846','42883','42P01','42P18','53000','53100','53200','53300','54000','54001','54011','55000','55P03','57000','57014','57P01','57P02','57P03','58000','58030','XX000','XX001','XX002']);
const GUARD_PHASES=['DAEMON','VERSION','BACKEND_ABSENCE','CONTAINER_SET','NETWORK_SET','VOLUME_SET','NETWORK','PG_VOLUME','REDIS_VOLUME','PG','REDIS','DAEMON_END'];
const PHASES=new Set([...GUARD_PHASES.map(x=>'BEFORE_'+x),'SQL','REDIS_KEYSPACE',...GUARD_PHASES.map(x=>'AFTER_'+x)]);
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
 need(freeze.contractVersion===1&&freeze.task==='A119_POSTFAILURE_STATE_CONTRACT'&&freeze.runId===RUN&&freeze.mode==='READ_ONLY_POSTFAILURE_STATE_DIAGNOSTIC'&&freeze.statementSha256===postfailureStateSqlSha256&&hash(postfailureStateSql)===postfailureStateSqlSha256,'DIAGNOSTIC_FREEZE_SCOPE');
 need(review.contractVersion===1&&review.decision==='APPROVED'&&review.freezeSha256===a.sha256&&review.openP1===0&&review.openP2===0,'DIAGNOSTIC_REVIEW_NOT_APPROVED');
 const expectedSources=[ROOT+'/stage/scripts/postfailure-state-diagnostic.mjs',ROOT+'/stage/scripts/postfailure-state-sql.mjs'];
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
// Only selected identity metadata is requested; Docker Config.Env, credentials,
// raw keys, backend logs and private filesystem inputs are never requested.
const NETWORK_FORMAT='{"id":{{json .Id}},"name":{{json .Name}},"owner":{{json (index .Labels "a224.owner")}},"created":{{json .Created}},"driver":{{json .Driver}},"scope":{{json .Scope}},"internal":{{json .Internal}},"ipv6":{{json .EnableIPv6}},"attachable":{{json .Attachable}},"ingress":{{json .Ingress}},"members":{{json .Containers}}}';
const VOLUME_FORMAT='{"name":{{json .Name}},"owner":{{json (index .Labels "a224.owner")}},"created":{{json .CreatedAt}},"driver":{{json .Driver}},"scope":{{json .Scope}},"mountpoint":{{json .Mountpoint}},"options":{{json .Options}}}';
function containerFormat(role){const r=RESOURCES[role];return '{"id":{{json .Id}},"image":{{json .Image}},"name":{{json .Name}},"owner":{{json (index .Config.Labels "a224.owner")}},"startedAt":{{json .State.StartedAt}},"running":{{json .State.Running}},"paused":{{json .State.Paused}},"restarting":{{json .State.Restarting}},"dead":{{json .State.Dead}},"oomKilled":{{json .State.OOMKilled}},"networkMode":{{json .HostConfig.NetworkMode}},"networkCount":{{len .NetworkSettings.Networks}},"networkId":{{json (index .NetworkSettings.Networks "'+OWNER+'-network").NetworkID}},"networkIp":{{json (index .NetworkSettings.Networks "'+OWNER+'-network").IPAddress}},"ports":{{json .NetworkSettings.Ports}},"bindings":{{json .HostConfig.PortBindings}},"mounts":[{{range $i,$m := .Mounts}}{{if $i}},{{end}}{"type":{{json $m.Type}},"name":{{json $m.Name}},"source":{{json $m.Source}},"destination":{{json $m.Destination}},"rw":{{json $m.RW}}}{{end}}]}';}
function guardRequests(prefix){return [
 {phase:prefix+'_DAEMON',args:['info','--format','{{json .ID}}']},
 {phase:prefix+'_VERSION',args:['version','--format',VERSION_FORMAT]},
 {phase:prefix+'_BACKEND_ABSENCE',args:['ps','-a','--no-trunc','--format','{"id":{{json .ID}},"name":{{json .Names}}}']},
 {phase:prefix+'_CONTAINER_SET',args:['ps','-a','--no-trunc','--filter','label=a224.owner='+OWNER,'--format','{{json .ID}}']},
 {phase:prefix+'_NETWORK_SET',args:['network','ls','--no-trunc','--filter','label=a224.owner='+OWNER,'--format','{{json .ID}}']},
 {phase:prefix+'_VOLUME_SET',args:['volume','ls','--filter','label=a224.owner='+OWNER,'--format','{{json .Name}}']},
 {phase:prefix+'_NETWORK',args:['network','inspect','--format',NETWORK_FORMAT,NETWORK]},
 ...['pg','redis'].map(role=>({phase:prefix+'_'+role.toUpperCase()+'_VOLUME',args:['volume','inspect','--format',VOLUME_FORMAT,OWNER+'-'+role]})),
 ...['pg','redis'].map(role=>({phase:prefix+'_'+role.toUpperCase(),args:['container','inspect','--format',containerFormat(role),RESOURCES[role].id]})),
 {phase:prefix+'_DAEMON_END',args:['info','--format','{{json .ID}}']}
];}
const REQUESTS=Object.freeze([
 ...guardRequests('BEFORE'),
 {phase:'SQL',args:['exec','-i',RESOURCES.pg.id,'/usr/bin/env','-i','PATH=/usr/local/bin:/usr/bin:/bin','LC_ALL=C','PGPASSFILE=/dev/null/a224-no-password-file','PGSERVICEFILE=/dev/null','PGCONNECT_TIMEOUT=5','psql','-X','-w','-qAt','-h','/var/run/postgresql','-U','jdy','-d','jdy_erp','-v','ON_ERROR_STOP=1','-v','VERBOSITY=sqlstate'],stdin:postfailureStateSql},
 {phase:'REDIS_KEYSPACE',args:['exec','-i',RESOURCES.redis.id,'/usr/bin/env','-i','PATH=/usr/local/bin:/usr/bin:/bin','LC_ALL=C','redis-cli','--raw','INFO','keyspace']},
 ...guardRequests('AFTER')
].map(x=>Object.freeze({...x,args:Object.freeze(x.args)})));
function lines(text,expected){const values=text.trim()===''?[]:text.trim().split(/\r?\n/).map(x=>parse(x,'DIAGNOSTIC_INVENTORY_JSON'));need(values.length===expected.length&&values.every(v=>typeof v==='string')&&new Set(values).size===values.length&&same(values.sort(),[...expected].sort()),'DIAGNOSTIC_OWNER_RESOURCE_SET');}
function backendAbsent(text){const rows=text.trim()===''?[]:text.trim().split(/\r?\n/);need(rows.length<=1024,'DIAGNOSTIC_BACKEND_INVENTORY_BOUNDS');const ids=new Set();for(const row of rows){const x=exact(parse(row,'DIAGNOSTIC_BACKEND_INVENTORY_JSON'),['id','name'],'DIAGNOSTIC_BACKEND_INVENTORY_SCHEMA');need(typeof x.id==='string'&&/^[a-f0-9]{64}$/.test(x.id)&&!ids.has(x.id)&&typeof x.name==='string'&&/^[A-Za-z0-9][A-Za-z0-9_.-]{0,255}$/.test(x.name),'DIAGNOSTIC_BACKEND_INVENTORY_SCHEMA');ids.add(x.id);need(x.id!==OLD_BACKEND_ID&&x.name!==BACKEND_NAME,'DIAGNOSTIC_BACKEND_STILL_PRESENT');}}
function versionIdentity(raw){const x=exact(raw,['version','gitCommit','apiVersion','os','arch'],'DIAGNOSTIC_VERSION_SCHEMA');need(same(x,{version:'29.5.3',gitCommit:'285b471',apiVersion:'1.54',os:'linux',arch:'arm64'}),'DIAGNOSTIC_VERSION_IDENTITY');}
function networkIdentity(raw){
 const x=exact(raw,['id','name','owner','created','driver','scope','internal','ipv6','attachable','ingress','members'],'DIAGNOSTIC_NETWORK_SCHEMA');
 need(x.id===NETWORK&&x.name===OWNER+'-network'&&x.owner===OWNER&&typeof x.created==='string'&&x.created.length<=64&&Number.isFinite(Date.parse(x.created))&&x.driver==='bridge'&&x.scope==='local'&&x.internal===false&&x.ipv6===false&&x.attachable===false&&x.ingress===false,'DIAGNOSTIC_NETWORK_IDENTITY');
 exact(x.members,[RESOURCES.pg.id,RESOURCES.redis.id],'DIAGNOSTIC_NETWORK_MEMBERS');
 // Endpoint internals remain private; membership and separately inspected IPs bind ownership.
 return {id:x.id,name:x.name,owner:x.owner,created:x.created,driver:x.driver,scope:x.scope,internal:x.internal,ipv6:x.ipv6,attachable:x.attachable,ingress:x.ingress};
}
function volumeIdentity(raw,role){
 const x=exact(raw,['name','owner','created','driver','scope','mountpoint','options'],'DIAGNOSTIC_VOLUME_SCHEMA');
 need(x.name===OWNER+'-'+role&&x.owner===OWNER&&typeof x.created==='string'&&x.created.length<=64&&Number.isFinite(Date.parse(x.created))&&x.driver==='local'&&x.scope==='local'&&typeof x.mountpoint==='string'&&x.mountpoint.startsWith('/')&&x.mountpoint.length<=1024&&(x.options===null||same(exact(x.options,[],'DIAGNOSTIC_VOLUME_OPTIONS'),{})),'DIAGNOSTIC_VOLUME_IDENTITY');return x;
}
function portIdentity(raw,role){const expected=RESOURCES[role],x=exact(raw,[expected.port+'/tcp'],'DIAGNOSTIC_PORT_SCHEMA'),bindings=x[expected.port+'/tcp'];need(Array.isArray(bindings)&&bindings.length===1,'DIAGNOSTIC_PORT_IDENTITY');need(same(exact(bindings[0],['HostIp','HostPort'],'DIAGNOSTIC_PORT_SCHEMA'),{HostIp:'127.0.0.1',HostPort:expected.hostPort}),'DIAGNOSTIC_PORT_IDENTITY');}
function containerIdentity(raw,role,volume){
 const x=exact(raw,['id','image','name','owner','startedAt','running','paused','restarting','dead','oomKilled','networkMode','networkCount','networkId','networkIp','ports','bindings','mounts'],'DIAGNOSTIC_CONTAINER_SCHEMA'),r=RESOURCES[role];
 need(x.id===r.id&&x.image===r.image&&x.name==='/'+OWNER+'-'+role&&x.owner===OWNER&&x.startedAt===r.startedAt&&x.running===true&&x.paused===false&&x.restarting===false&&x.dead===false&&x.oomKilled===false&&x.networkMode===NETWORK&&x.networkCount===1&&x.networkId===NETWORK,'DIAGNOSTIC_CONTAINER_IDENTITY');
 need(typeof x.networkIp==='string'&&/^(?:[0-9]{1,3}\.){3}[0-9]{1,3}$/.test(x.networkIp),'DIAGNOSTIC_NETWORK_IP');const octets=x.networkIp.split('.').map(Number);need(octets.every(n=>n>=0&&n<=255)&&octets[0]>0&&octets[0]!==127&&octets[0]<224,'DIAGNOSTIC_NETWORK_IP');
 portIdentity(x.ports,role);portIdentity(x.bindings,role);need(Array.isArray(x.mounts)&&x.mounts.length===1,'DIAGNOSTIC_MOUNT_IDENTITY');need(same(exact(x.mounts[0],['type','name','source','destination','rw'],'DIAGNOSTIC_MOUNT_SCHEMA'),{type:'volume',name:OWNER+'-'+role,source:volume.mountpoint,destination:r.target,rw:true}),'DIAGNOSTIC_MOUNT_IDENTITY');return x;
}
function projectRedisKeyspace(text){
 need(typeof text==='string'&&Buffer.byteLength(text)<=8192,'DIAGNOSTIC_REDIS_FORMAT');const rows=text.split(/\r?\n/);need(rows.shift()==='# Keyspace','DIAGNOSTIC_REDIS_FORMAT');const databases=[],seen=new Set();
 for(const line of rows){if(line==='')continue;const m=/^db([0-9]|1[0-5]):keys=(0|[1-9][0-9]*),expires=(0|[1-9][0-9]*),avg_ttl=(0|[1-9][0-9]*)$/.exec(line);need(m,'DIAGNOSTIC_REDIS_FORMAT');const [database,keys,expires,averageTtlMs]=m.slice(1).map(Number);need(!seen.has(database)&&[keys,expires,averageTtlMs].every(n=>Number.isSafeInteger(n)&&n>=0)&&keys<=1000000000&&expires<=keys,'DIAGNOSTIC_REDIS_BOUNDS');seen.add(database);databases.push({database,keys,expires,averageTtlMs});}
 databases.sort((a,b)=>a.database-b.database);const totalKeys=databases.reduce((n,x)=>n+x.keys,0);need(Number.isSafeInteger(totalKeys),'DIAGNOSTIC_REDIS_BOUNDS');return {databaseCount:databases.length,totalKeys,databases,classification:totalKeys===0?'EMPTY':'KEYS_PRESENT_OWNERSHIP_UNKNOWN',namespacesInspected:false,keyOwnershipProven:false};
}
function rejectCancellation(result,signal){if(signal?.aborted){result.cancelled=true;result.ok=false;if(result.code!=='DIAGNOSTIC_RESULT_PERSISTENCE_FAILED')result.code='DIAGNOSTIC_CANCELLED';}}
export async function executePostfailureStateDiagnostic({fsIO=fs,spawnImpl=spawn,signal}={}){
 const started=Date.now();
 const result={contractVersion:1,kind:'A119_POSTFAILURE_STATE_DIAGNOSTIC_RESULT',runId:RUN,startedAt:new Date(started).toISOString(),finishedAt:null,durationMs:null,ok:false,code:null,cancelled:false,acceptanceRequires:'CLOSED_ROOT_LAUNCHER_EXIT_ZERO',claimConsumed:false,claimDurable:false,freezeSha256:null,reviewSha256:null,statementSha256:postfailureStateSqlSha256,identityBeforeVerified:false,identityAfterVerified:false,currentObservationContinuityVerified:false,originalCreationContinuityClaimed:false,ownerResourceSet:{containers:2,volumes:2,networks:1,backends:0,verified:false},commands:[],projection:null,redis:null,limitations:{sqlAndRedisAtomicSnapshot:false,redisNamespaceOrKeyOwnershipProven:false,seedPasswordsVerifiedThisDiagnostic:false,priorPasswordVerificationInherited:false},cleanupAuthorized:false,resourcesCreated:0,cleanupAttempted:false};
 const snapshots={BEFORE:{},AFTER:{}};let out='',err='',sqlOut='',redisOut='';
 try{
  need(!invoked,'DIAGNOSTIC_PROCESS_ONCE');invoked=true;Object.assign(result,await admit(fsIO,signal));active(signal);
  await writeNew(fsIO,PATHS.claim,{contractVersion:1,kind:'A119_POSTFAILURE_STATE_DIAGNOSTIC_CLAIM',runId:RUN,status:'CONSUMED_NO_AUTOMATIC_RETRY',freezeSha256:result.freezeSha256,reviewSha256:result.reviewSha256,statementSha256:postfailureStateSqlSha256},()=>{result.claimConsumed=true;});result.claimDurable=true;active(signal);
  for(const request of REQUESTS){
   const {phase,args}=request;need(PHASES.has(phase)&&result.commands.length<REQUESTS.length&&REQUESTS[result.commands.length]===request,'DIAGNOSTIC_COMMAND_SCOPE');active(signal);
   const r=await command(args,{stdin:request.stdin??'',signal,spawnImpl,timeoutMs:phase==='SQL'?20000:TIMEOUT_MS});result.commands.push({sequence:result.commands.length+1,phase,...r.receipt});out=r.out;err=r.err;
   need(r.receipt.dispatched&&r.receipt.closed&&r.receipt.exitObserved&&!r.receipt.timedOut&&!r.receipt.cancelled&&!r.receipt.spawnError&&!r.receipt.ioError&&!r.receipt.outputExceeded&&r.receipt.exitCode===0&&r.receipt.signal===null,'DIAGNOSTIC_COMMAND_UNPROVEN');active(signal);need(err==='','DIAGNOSTIC_STDERR_NONEMPTY');
   if(phase==='SQL'){sqlOut=out;}else if(phase==='REDIS_KEYSPACE'){redisOut=out;}else{
    const prefix=phase.startsWith('BEFORE_')?'BEFORE':'AFTER',part=phase.slice(prefix.length+1),snapshot=snapshots[prefix];
    if(part==='DAEMON'||part==='DAEMON_END'){need(parse(out,'DIAGNOSTIC_DAEMON_JSON')===DAEMON,'DIAGNOSTIC_DAEMON_IDENTITY');if(part==='DAEMON_END'){need(snapshot.pg&&snapshot.redis&&snapshot.pg.networkIp!==snapshot.redis.networkIp,'DIAGNOSTIC_NETWORK_IP');result[prefix==='BEFORE'?'identityBeforeVerified':'identityAfterVerified']=true;}}
    else if(part==='VERSION')versionIdentity(parse(out,'DIAGNOSTIC_VERSION_JSON'));
    else if(part==='BACKEND_ABSENCE')backendAbsent(out);
    else if(part==='CONTAINER_SET')lines(out,[RESOURCES.pg.id,RESOURCES.redis.id]);
    else if(part==='NETWORK_SET')lines(out,[NETWORK]);
    else if(part==='VOLUME_SET')lines(out,[OWNER+'-pg',OWNER+'-redis']);
    else if(part==='NETWORK')snapshot.network=networkIdentity(parse(out,'DIAGNOSTIC_NETWORK_JSON'));
    else if(part.endsWith('_VOLUME')){const role=part==='PG_VOLUME'?'pg':'redis';snapshot[role+'Volume']=volumeIdentity(parse(out,'DIAGNOSTIC_VOLUME_JSON'),role);}
    else {const role=part==='PG'?'pg':'redis';snapshot[role]=containerIdentity(parse(out,'DIAGNOSTIC_CONTAINER_JSON'),role,snapshot[role+'Volume']);}
   }
   out='';err='';
  }
  need(result.commands.length===26&&result.identityBeforeVerified&&result.identityAfterVerified,'DIAGNOSTIC_COMMAND_SET_UNPROVEN');need(same(snapshots.BEFORE,snapshots.AFTER),'DIAGNOSTIC_RESOURCE_OBSERVATION_DRIFT');result.currentObservationContinuityVerified=true;result.ownerResourceSet.verified=true;
  try{result.projection=projectPostfailureState(parse(sqlOut,'DIAGNOSTIC_SQL_JSON'));}catch{need(false,'DIAGNOSTIC_PROJECTION_REJECTED');}result.redis=projectRedisKeyspace(redisOut);active(signal);result.ok=true;
 }catch(error){result.code=failures.get(error)??'DIAGNOSTIC_UNKNOWN';}
 finally{out='';err='';sqlOut='';redisOut='';snapshots.BEFORE=null;snapshots.AFTER=null;const finished=Date.now();result.finishedAt=new Date(finished).toISOString();result.durationMs=Math.max(0,finished-started);}
 rejectCancellation(result,signal);
 // A disk candidate alone proves no success: serialization may precede a
 // cancellation or fsync failure. Root's closed exit-zero receipt is also required.
 if(result.claimConsumed){try{await writeNew(fsIO,PATHS.result,result);}catch{result.ok=false;result.code='DIAGNOSTIC_RESULT_PERSISTENCE_FAILED';}}
 rejectCancellation(result,signal);return result;
}
async function main(){
 if(process.argv.length!==3||process.argv[2]!=='--execute-once'){process.stdout.write(JSON.stringify({ok:false,code:'DIAGNOSTIC_ARGUMENTS'})+'\n');process.exitCode=1;return;}
 const controller=new AbortController(),cancel=()=>controller.abort();for(const sig of ['SIGINT','SIGTERM','SIGHUP'])process.on(sig,cancel);
 try{const result=await executePostfailureStateDiagnostic({signal:controller.signal});rejectCancellation(result,controller.signal);process.stdout.write(JSON.stringify({ok:result.ok,code:result.code,cancelled:result.cancelled,claimConsumed:result.claimConsumed,commands:result.commands.length,classification:result.projection?.classification??null,redisClassification:result.redis?.classification??null,cleanupAuthorized:false,resultPersisted:result.claimConsumed&&result.code!=='DIAGNOSTIC_RESULT_PERSISTENCE_FAILED'})+'\n');if(!result.ok)process.exitCode=1;}catch{process.stdout.write('{"ok":false,"code":"DIAGNOSTIC_UNKNOWN"}\n');process.exitCode=1;}finally{for(const sig of ['SIGINT','SIGTERM','SIGHUP'])process.removeListener(sig,cancel);}
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))await main();
