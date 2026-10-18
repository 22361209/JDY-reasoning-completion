import {createHash} from 'node:crypto';
import {constants} from 'node:fs';
import * as fs from 'node:fs/promises';
import {parseDockerInspect,exactContainerIdentity,allocationMatches,startedContainerMatchesCreated,stoppedContainerMatchesRunning,backendSecurityMatches} from './local-runtime.mjs';
import {retainedDbProbeSql,buildRetainedDataProbe,validateRetainedDbEvidence,projectRetainedDbFailure,RETAINED_CREDENTIAL_ROWS_KEY} from './retained-db-contract.mjs';
import {verifySeedCredentials,assertSameSeedCredentials,projectSeedCredentialFailure} from './seed-credential-verifier.mjs';
import {archiveEquivalent} from './backend-inspect-contract.mjs';
// Fixed, public pins from the accepted failure packet. No private bytes were read to author this module.
export const SOURCE_RUN='02a626b321de4470bc8be14029a14be3';
export const RECOVERY_RUN='0f86beeba0ad445a89a1dff4f38ab3c3';
export const RESOURCE_OWNER='a224-a119_ui-'+SOURCE_RUN;
export const OLD_DIRECTORY='/private/tmp/'+RESOURCE_OWNER;
const NEW_DIRECTORY='/private/tmp/a224-a119_ui-'+RECOVERY_RUN;
const SOCKET='unix:///Users/linzhenyue/.docker/run/docker.sock';
const DAEMON='1bce7378-0b88-44f3-b830-75868814963a';
export const RETAINED_IDS=Object.freeze({pg:'4b58fdb8c8649bbd0f600f37e2aab127b022863b707ae6a186759c0e09d886c1',redis:'206db98752433f4e1eacf7b49cd5cfd5acba77157f564ec43a5434412a269ecf',network:'3be730166d2f0db5fd5a4f33a34d675620287ab99ea4010b15f2b4dc1c68bd2a',backend:'fe02759e85ffbd120bac76faca51fb23c5a691077593cb6f198921b54fd72228'});
const IMAGES=Object.freeze({pg:'sha256:081f1bc7bd5e143dbb6e487b710bbc27712cdcfaced4c071b8e47349aa1b4171',redis:'sha256:33d7c9a245edd95e6703a0addbeaa48fe40c3b3b4783627a72085155462ebfdb',backend:'sha256:cff19e6215689161eb6162c11b86b0c60ddf802164f2eaf48d570f8fb79a36c5'});
const JAR_SHA='daa37ae4174339d7ea0caed281cb0b835712a68726e289554aab8499007e65f1';
const JOURNAL_PINS=Object.freeze([
 {
  "file": "00000000.json",
  "sha256": "1f326f471360ef26c70119fdde96f0a59996f476b68e7af95560c45966d4254e",
  "bytes": 379
 },
 {
  "file": "00000001.json",
  "sha256": "2ff4ed2da49f622c1129899525aa6b16dfa6a6ef55a0f8aa916a39e771fea0dc",
  "bytes": 787
 },
 {
  "file": "00000002.json",
  "sha256": "3bfb39af0226d655f690fcb57be520ff2f55de90e3da6fcccc7aa11bf127961d",
  "bytes": 1201
 },
 {
  "file": "00000003.json",
  "sha256": "97771c4bb75097c0429f703f3db801ccc71f32bd2dbf7b5fa2b75b65e2600616",
  "bytes": 1406
 },
 {
  "file": "00000004.json",
  "sha256": "ef055bc7e4c3379205ae1f7a19b7e041d53da5a3a2d8a7673ca5b1d1e66b9f26",
  "bytes": 1405
 },
 {
  "file": "00000005.json",
  "sha256": "4cc347aa5dd0f47a192a7eab0a641cfa0e86b256a8062bb3449ceeea7efbb0e0",
  "bytes": 1781
 },
 {
  "file": "00000006.json",
  "sha256": "8a9fcafb8bfb72e0fd8cf07d10e65d5cd48ecdbc9e7392d239b712522cdd31d4",
  "bytes": 1765
 },
 {
  "file": "00000007.json",
  "sha256": "bd70ef7b8ad5a2778b03d6fd5362f6523bb048d49f699b02dfeaa152119addd3",
  "bytes": 1976
 },
 {
  "file": "00000008.json",
  "sha256": "95535747fe35baf504d2f9b5d207e7b7a086a97ecc65be2510dcac6d270d72fe",
  "bytes": 1975
 },
 {
  "file": "00000009.json",
  "sha256": "cb631205f08e6267ba54e78443bebbed97469d6d145fb885556c37dc23aa5bf8",
  "bytes": 2357
 },
 {
  "file": "00000010.json",
  "sha256": "eed1ccc723739cf30e6d1eaac6d250ada50fa600e7861a933acea9a9e26d3fa4",
  "bytes": 2345
 },
 {
  "file": "00000011.json",
  "sha256": "296b75f060191ed14dbc639bf0f18321b79b406e6ee9b425346aa3a136e6343d",
  "bytes": 2889
 },
 {
  "file": "00000012.json",
  "sha256": "7ce7dd3ec9d83acd7054ff355860ef26c7f305dbbb3c47d49474ca687fbb844a",
  "bytes": 2888
 },
 {
  "file": "00000013.json",
  "sha256": "2fa19c682d74a07f77b668e6ff4be0d33f8945072e100262dbf65caf17225115",
  "bytes": 3299
 },
 {
  "file": "00000014.json",
  "sha256": "8797c6aa7c80e4c26e5faa7867a8f09c77069be41327b054a4059d406db49705",
  "bytes": 3542
 },
 {
  "file": "00000015.json",
  "sha256": "dc8669dd431f657f8c2546caa0009d9ff8cf5d8c9e64feed4023480e5801450d",
  "bytes": 4097
 },
 {
  "file": "00000016.json",
  "sha256": "ff6fb0837aa5158bc1dadc0457d8ba8729b7f67509a5c62c1cf1d8392b4bc932",
  "bytes": 4096
 },
 {
  "file": "00000017.json",
  "sha256": "b18909e1f725a42f541a9308e61a05d71f33131fef0649510db1a3b22d2e7f52",
  "bytes": 4507
 },
 {
  "file": "00000018.json",
  "sha256": "7e90cd9bf0bbbbe9b7b404a45b44a450d8d8dc8045354ef7e0095ca5f4e7c378",
  "bytes": 4814
 },
 {
  "file": "00000019.json",
  "sha256": "95159e9188e02a3c77ca8813a3e08a1e8c3318d99f2217d1a6815eab02819bb6",
  "bytes": 4960
 },
 {
  "file": "00000020.json",
  "sha256": "c7aa1b6c003f304b88ca8bd6f238733b3dc1314d672a2c5074e2349f12788b66",
  "bytes": 85
 },
 {
  "file": "00000021.json",
  "sha256": "dfab80d0d3005a0a8b9d37b05beb05a8bacfb8321391eb3fa00ed1d2f94c259d",
  "bytes": 497
 },
 {
  "file": "00000022.json",
  "sha256": "d95cd114b163d327f8408a45e344cfe79cee650899ac06955d27d8af2333e198",
  "bytes": 88
 },
 {
  "file": "00000023.json",
  "sha256": "69119309731fb2cdd5780aab513d3e62b10577d6657e3689c4836794231348b2",
  "bytes": 198
 },
 {
  "file": "00000024.json",
  "sha256": "9d60985038fa3dae78da83301b20415222e13d94cf17b60461ea86587433c436",
  "bytes": 55
 },
 {
  "file": "00000025.json",
  "sha256": "74ec6c3a5b897fbdb15ae4b29c7f4c08f9be022fb2ed8c91279f0e314c634996",
  "bytes": 163
 },
 {
  "file": "00000026.json",
  "sha256": "59708a16f2a902f4067138fcd613fc3c4b99dd35dda6f3bf4eabaf619217bafd",
  "bytes": 281
 },
 {
  "file": "00000027.json",
  "sha256": "02e806fc2f57b6536ac7249aac221b3ae7e95cf9500041e7a61e774e9d5e9510",
  "bytes": 2605
 },
 {
  "file": "00000028.json",
  "sha256": "9608b5a4a7605fde923be141c118d610946b2dcf3bc68e66c0b2cb598c53946a",
  "bytes": 2377
 },
 {
  "file": "00000029.json",
  "sha256": "761ffd6f58741050592db1faf7d02f24e212aa2978e5a10478d6bdb4bfb027fe",
  "bytes": 145
 }
]);
const capabilities=new WeakMap(), ownErrors=new WeakMap(),failureProofs=new WeakMap(),dbContractErrors=new WeakMap(),seedCredentialErrors=new WeakMap();
const FAILURE_PHASES=new Set(['CLAIM','JOURNAL','CONFIG','RESOURCE_IDENTITIES','POSITIVE_AUTH','NEGATIVE_AUTH','DB_CONTRACT','REDIS','PRIVATE_DRIFT','SNAPSHOT','ADOPT','ARCHIVE','REMOVE']);let preparationStarted=false;
const sha=b=>createHash('sha256').update(b).digest('hex');
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const need=(v,code)=>{if(!v){const e=Object.assign(new Error(code),{code});ownErrors.set(e,code);throw e;}};
const identity=s=>[s.dev,s.ino,s.uid,s.mode,s.nlink,s.size,s.mtimeMs,s.ctimeMs];
const dirIdentity=s=>[s.dev,s.ino,s.uid,s.mode];
function retain(plan,key='retainRequired'){if(plan.outcome){plan.outcome[key]=true;plan.outcome.retainRequired=true;}}
function clean(plan){const o=plan.outcome;need(o&&['sqlUnknown','sqlPending','httpUnknown','clientUnknown','receiptUnknown','retainRequired'].every(k=>o[k]===false)&&o.httpPending===0,'RETAINED_SHARED_OUTCOME_UNSAFE');}
function active(c){need(c.plan.task==='A119_UI'&&c.plan.runId===RECOVERY_RUN&&c.plan.runDir===NEW_DIRECTORY&&c.plan.claimDirectory===NEW_DIRECTORY+'-approval'&&(!c.plan.owner||c.plan.owner===RESOURCE_OWNER)&&(!c.plan.docker||(c.plan.docker.socket===SOCKET&&c.plan.docker.daemonId===DAEMON)),'RETAINED_ACTIVE_SCOPE_DRIFT');need(!c.signal?.aborted,'RETAINED_CANCELLED');clean(c.plan);}
function safeFailure(c,error){retain(c.plan);const code=ownErrors.get(error)??'RETAINED_VERIFICATION_UNKNOWN';const source=dbContractErrors.get(error);const dbContract=source?projectRetainedDbFailure(source):null;const seedSource=seedCredentialErrors.get(error);const seedCredential=seedSource?projectSeedCredentialFailure(seedSource):null;const e=Object.assign(new Error(code),{code});ownErrors.set(e,code);failureProofs.set(e,{code,phase:FAILURE_PHASES.has(c.phase)?c.phase:'CLAIM',round:c.sqlRound==='CONSUME'?'CONSUME':'PREPARE',sqlProbes:publicSqlProbes(c),dbContract,seedCredential});return e;}
export function projectRetainedFailure(error){const p=failureProofs.get(error);return p?structuredClone(p):null;}
async function directory(c,path){const s=await c.fsIO.lstat(path);need(s.isDirectory()&&!s.isSymbolicLink()&&s.uid===process.getuid()&&(s.mode&0o777)===0o700&&await c.fsIO.realpath(path)===path,'RETAINED_PRIVATE_DIRECTORY');return s;}
// Only exact old inputs and exact new-claim files are admitted. Contents never leave this module.
async function privateRead(c,path,{max=1024*1024,pin}={}){
 active(c);need(c.readable.has(path),'RETAINED_PRIVATE_PATH');
 const parent=path.slice(0,path.lastIndexOf('/')),ds=await directory(c,parent),s=await c.fsIO.lstat(path);
 need(s.isFile()&&!s.isSymbolicLink()&&s.nlink===1&&s.uid===process.getuid()&&(s.mode&0o777)===0o600&&s.size>0&&s.size<=max&&await c.fsIO.realpath(path)===path,'RETAINED_PRIVATE_FILE');
 let fd,bytes;try{fd=await c.fsIO.open(path,constants.O_RDONLY|constants.O_NOFOLLOW);need(same(identity(s),identity(await fd.stat())),'RETAINED_PRIVATE_IDENTITY');bytes=await fd.readFile();const result={identity:identity(s),sha256:sha(bytes),bytes:bytes.length};need(bytes.length===s.size&&same(identity(s),identity(await fd.stat()))&&same(identity(s),identity(await c.fsIO.lstat(path)))&&same(dirIdentity(ds),dirIdentity(await directory(c,parent)))&&await c.fsIO.realpath(path)===path,'RETAINED_PRIVATE_CHANGED');if(pin)need(result.sha256===pin.sha256&&result.bytes===pin.bytes,'RETAINED_PRIVATE_PIN');active(c);return {text:bytes.toString('utf8'),pin:result};}finally{bytes?.fill(0);if(fd)await fd.close();}
}
async function writeClaim(c,name,value){
 need(/^(retained-takeover-snapshot|retained-backend-archive|retained-backend-removal-intent|retained-backend-removed)\.json$/.test(name),'RETAINED_WRITE_PATH');active(c);const dir=await directory(c,c.plan.claimDirectory),path=c.plan.claimDirectory+'/'+name;let fd;
 try{fd=await c.fsIO.open(path,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);const text=JSON.stringify(value)+'\n';await fd.writeFile(text);await fd.sync();const s=await fd.stat();need(s.isFile()&&s.nlink===1&&s.uid===process.getuid()&&(s.mode&0o777)===0o600&&s.size===Buffer.byteLength(text),'RETAINED_RECEIPT_IDENTITY');await fd.close();fd=null;const after=await directory(c,c.plan.claimDirectory);need(same(dirIdentity(dir),dirIdentity(after)),'RETAINED_CLAIM_CHANGED');const dh=await c.fsIO.open(c.plan.claimDirectory,constants.O_RDONLY|constants.O_NOFOLLOW);try{await dh.sync();}finally{await dh.close();}const pin={path,sha256:sha(text),bytes:Buffer.byteLength(text)};c.readable.add(path);const verified=await privateRead(c,path,{pin,max:3*1024*1024});return {...pin,identity:verified.pin.identity};}catch(e){retain(c.plan,'receiptUnknown');throw e;}finally{if(fd)await fd.close();}
}
async function command(c,args,{stdin='',env={},acceptFailure=false}={}){
 active(c);let r;try{r=await c.io.command('docker',['--host',SOCKET,...args],{stdin,env:{PATH:c.external.toolPath,LANG:'C',...env},timeout:10000});}catch(e){retain(c.plan);throw e;}
 need(r?.closed===true&&!r.timedOut&&typeof r.out==='string'&&typeof r.err==='string','RETAINED_COMMAND_UNCLOSED');active(c);need(acceptFailure||r.code===0,'RETAINED_COMMAND_FAILED');return r;
}
async function daemon(c){const r=await command(c,['info','--format','{{.ID}}']);need(r.out.trim()===DAEMON&&r.err.trim()==='','RETAINED_DAEMON_CHANGED');}
async function rawInspect(c,kind,id){const r=await command(c,[...(kind==='container'?['inspect']:[kind,'inspect']),id]);need(r.err.trim()==='','RETAINED_INSPECT_STDERR');const rows=JSON.parse(r.out);need(Array.isArray(rows)&&rows.length===1,'RETAINED_INSPECT_COUNT');return rows[0];}
const networkCore=x=>({Id:x.Id,Name:x.Name,Created:x.Created,Driver:x.Driver,Scope:x.Scope,Internal:x.Internal,EnableIPv6:x.EnableIPv6,Attachable:x.Attachable,Ingress:x.Ingress,IPAM:x.IPAM,Options:x.Options,Labels:x.Labels});
const volumeCore=x=>({Name:x.Name,CreatedAt:x.CreatedAt,Driver:x.Driver,Scope:x.Scope,Mountpoint:x.Mountpoint,Options:x.Options,Labels:x.Labels});
function bridge(raw){const n=raw.NetworkSettings?.Networks;need(n&&Object.keys(n).length===1&&n[RESOURCE_OWNER+'-network']?.NetworkID===RETAINED_IDS.network,'RETAINED_NETWORK_ATTACHMENT');const ip=n[RESOURCE_OWNER+'-network'].IPAddress;need(typeof ip==='string'&&ip.split('.').length===4&&ip.split('.').every(v=>/^\d{1,3}$/.test(v)&&Number(v)<256)&&!ip.startsWith('127.')&&ip!=='0.0.0.0','RETAINED_BRIDGE_IP');return ip;}
function terminal(raw){const s=raw.State;need(raw.Id===RETAINED_IDS.backend&&s?.Running===false&&s.Paused===false&&s.Restarting===false&&s.Dead===false&&s.ExitCode===1&&s.OOMKilled===false&&s.StartedAt==='2026-10-18T19:33:35.036600254Z'&&s.FinishedAt==='2026-10-18T19:33:40.292624965Z','RETAINED_BACKEND_TERMINAL');}
async function resources(c,{backend=true}={}){
 c.phase='RESOURCE_IDENTITIES'; await daemon(c);const rawNetwork=await rawInspect(c,'network',RETAINED_IDS.network);
 need(same(networkCore(rawNetwork),networkCore(c.recorded.network))&&rawNetwork.Internal===false&&rawNetwork.Driver==='bridge'&&rawNetwork.Scope==='local'&&rawNetwork.Labels?.['a224.owner']===RESOURCE_OWNER,'RETAINED_NETWORK_DRIFT');
 const members=Object.keys(rawNetwork.Containers??{});need(members.includes(RETAINED_IDS.pg)&&members.includes(RETAINED_IDS.redis)&&members.every(id=>[RETAINED_IDS.pg,RETAINED_IDS.redis,...(backend?[RETAINED_IDS.backend]:[])].includes(id)),'RETAINED_NETWORK_FOREIGN_MEMBER');
 const volumes=[];for(const role of ['pg','redis']){const raw=await rawInspect(c,'volume',RESOURCE_OWNER+'-'+role),old=c.recorded.volumes.find(x=>x.role===role);need(old&&same(volumeCore(raw),volumeCore(old))&&raw.Driver==='local'&&raw.Scope==='local'&&raw.Labels?.['a224.owner']===RESOURCE_OWNER,'RETAINED_VOLUME_DRIFT');volumes.push({...raw,id:raw.Name,role});}
 const containers=[],hosts={};for(const role of ['pg','redis']){const raw=await rawInspect(c,'container',RETAINED_IDS[role]),now=parseDockerInspect(JSON.stringify([raw])),old=c.recorded.containers.find(x=>x.role===role);need(old&&exactContainerIdentity(old,now)&&now.running&&!now.paused&&now.image===IMAGES[role]&&now.labels['a224.owner']===RESOURCE_OWNER,'RETAINED_CONTAINER_DRIFT');need(raw.State.Restarting===false&&raw.State.Dead===false,'RETAINED_CONTAINER_NOT_READY');if(role==='pg'){const env=raw.Config.Env;need(Array.isArray(env)&&['POSTGRES_DB=jdy_erp','POSTGRES_USER=jdy','POSTGRES_PASSWORD='+c.dbPassword].every(v=>env.filter(x=>x.startsWith(v.split('=')[0]+'=')).length===1&&env.includes(v)),'RETAINED_CONTAINER_CREDENTIAL');}hosts[role]=bridge(raw);containers.push({...now,role});}
 let rawBackend=null;if(backend){rawBackend=await rawInspect(c,'container',RETAINED_IDS.backend);terminal(rawBackend);const now=parseDockerInspect(JSON.stringify([rawBackend]));need(stoppedContainerMatchesRunning(c.oldBackend,now)&&now.startedAt===c.oldBackend.startedAt&&backendSecurityMatches(now.securityConfig,501),'RETAINED_BACKEND_IDENTITY');}
 await daemon(c);return {network:{...rawNetwork,id:rawNetwork.Id},volumes,containers,hosts,rawBackend};
}
async function readJournal(c){
 c.phase='JOURNAL'; const jd=OLD_DIRECTORY+'/journal';await directory(c,OLD_DIRECTORY);await directory(c,jd);need(same((await c.fsIO.readdir(jd)).sort(),JOURNAL_PINS.map(x=>x.file)),'RETAINED_JOURNAL_SET');const rows=[];
 for(const p of JOURNAL_PINS){const file=jd+'/'+p.file;c.readable.add(file);const r=await privateRead(c,file,{pin:p});c.privatePins.set(file,r.pin);rows.push(JSON.parse(r.text));}
 for(let i=0;i<=19;i++)need(rows[i].unknown===false&&!rows[i].verificationFailure,'RETAINED_JOURNAL_UNKNOWN');
 const old=rows[19];need(old.pending.length===0&&old.containers.length===2&&old.volumes.length===2&&old.network?.id===RETAINED_IDS.network,'RETAINED_JOURNAL_FINAL_STATE');
 need(rows[21].kind==='ASSEMBLY_SUBSTRATE_READY'&&rows[21].state==='READY'&&rows[21].cid===RETAINED_IDS.pg&&rows[21].daemonId===DAEMON&&rows[23].kind==='ASSEMBLY_SUBSTRATE_READY'&&rows[23].state==='READY'&&rows[23].cid===RETAINED_IDS.redis,'RETAINED_JOURNAL_READY');
 need(rows[28].kind==='backend-started'&&rows[28].identity?.id===RETAINED_IDS.backend&&rows[29].kind==='A119_SUBSTRATE_RETAINED'&&rows[29].runId===SOURCE_RUN&&rows[29].actualAcceptance===false,'RETAINED_OLD_FAILURE_REQUIRED');
 const expected=[['network',0],['volume',3],['volume',7],['container',11],['container',15]];const specs=expected.map(([kind,index])=>{const p=rows[index].pending?.at(-1);need(p?.kind===kind,'RETAINED_JOURNAL_ORDER');return structuredClone(p.spec);});
 const [network,...other]=specs;const volumes=other.slice(0,2),containers=other.slice(2);network.id=RETAINED_IDS.network;need(network.name===RESOURCE_OWNER+'-network','RETAINED_SPEC_NETWORK');
 const scope={owner:RESOURCE_OWNER,network};for(const role of ['pg','redis']){const spec=containers.find(x=>x.role===role),v=volumes.find(x=>x.role===role),created=rows[role==='pg'?14:18].containers.find(x=>x.role===role),started=old.containers.find(x=>x.role===role);need(spec&&v&&spec.name===RESOURCE_OWNER+'-'+role&&spec.image===IMAGES[role]&&v.name===RESOURCE_OWNER+'-'+role&&started.id===RETAINED_IDS[role]&&allocationMatches('container',spec,started,scope)&&startedContainerMatchesCreated(created,started),'RETAINED_SPEC_CONTAINER');need(same(spec.ports,[{host:'127.0.0.1',port:role==='pg'?54276:63276,containerPort:role==='pg'?5432:6379}])&&same(spec.mounts,[{volume:RESOURCE_OWNER+'-'+role,target:role==='pg'?'/var/lib/postgresql/data':'/data'}]),'RETAINED_SPEC_BINDING');}
 c.recorded=old;c.oldBackend=rows[28].identity;c.pgReadiness=Object.fromEntries(['cid','image','startedAt','daemonId','databaseProof'].map(k=>[k,rows[21][k]]));c.specs={network,volumes,containers};return rows;
}
function parseProperties(text){const p={};for(const line of text.trimEnd().split('\n')){const i=line.indexOf('=');need(i>0&&!Object.hasOwn(p,line.slice(0,i)),'RETAINED_PROPERTY_FORMAT');p[line.slice(0,i)]=line.slice(i+1);}return p;}
async function credentials(c){
 c.phase='CONFIG'; const oldClaim=OLD_DIRECTORY+'-approval/claim.json',config=OLD_DIRECTORY+'/a119-ui/backend.properties',owner=OLD_DIRECTORY+'/backend-tmp/jdy-erp-regression-suite.lock/owner.json';for(const f of [oldClaim,config,owner])c.readable.add(f);
 const claimRead=await privateRead(c,oldClaim,{max:4096}),claim=JSON.parse(claimRead.text);need(same(claim,{status:'CONSUMED_NO_AUTOMATIC_RETRY',runId:SOURCE_RUN,approvalId:'A224_CODEX_A119_UI_20261019',scopeDigest:'cafee08dcef95674c586c00f6dbf099167cc52124dbab0a4c72bed9a5ac3686f'}),'RETAINED_OLD_CLAIM');c.privatePins.set(oldClaim,claimRead.pin);
 const configRead=await privateRead(c,config,{max:16384}),p=parseProperties(configRead.text),ownerRead=await privateRead(c,owner),o=JSON.parse(ownerRead.text);
 need(o.runId===SOURCE_RUN&&o.tier==='A119_UI'&&o.state==='running-child'&&o.ownerRevision===1&&o.username==='r_a119_normal_'+SOURCE_RUN&&o.requestFenceGeneration===0&&o.secretDir==='/tmp/jdy-erp-regression-suite.lock/private'&&o.childScript==='/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository/tools/a224-real-a119-ui/stage/scripts/assembled-entry.mjs','RETAINED_OLD_OWNER');
 const cfg=o.executionBaseline?.filter(x=>x.path===config);need(cfg?.length===1&&cfg[0].realpath===config&&cfg[0].sha256===configRead.pin.sha256,'RETAINED_OWNER_CONFIG_PIN');
 need(p['spring.datasource.url']==='jdbc:postgresql://'+RESOURCE_OWNER+'-pg:5432/jdy_erp'&&p['spring.datasource.username']==='jdy'&&p['spring.data.redis.host']===RESOURCE_OWNER+'-redis'&&p['spring.data.redis.port']==='6379'&&p['spring.profiles.active']==='local'&&p['jdy.security.dev-open-api']==='false'&&p['spring.session.redis.namespace']==='jdy:a224:'+SOURCE_RUN+':sessions'&&p['jdy.security.password-reset.redis-key-prefix']==='jdy:a224:{'+SOURCE_RUN+'-reset}'&&/^[A-Za-z0-9_-]{43}$/.test(p['spring.datasource.password']),'RETAINED_PRIVATE_CONFIG_BINDING');
 c.privatePins.set(config,configRead.pin);c.privatePins.set(owner,ownerRead.pin);c.dbPassword=p['spring.datasource.password'];
}
async function unchangedPrivate(c){c.phase='PRIVATE_DRIFT';for(const [file,pin]of c.privatePins){const r=await privateRead(c,file,{pin});need(same(r.pin.identity,pin.identity),'RETAINED_PRIVATE_IDENTITY_CHANGED');}}
const PROBE_LABELS=new Set(['METADATA_BEFORE','COMPLETE_SEED','METADATA_AFTER']);
const PROBE_SIGNALS=new Set(['SIGINT','SIGTERM','SIGHUP','SIGKILL','SIGQUIT','SIGABRT','SIGSEGV','SIGPIPE']);
// Deliberately finite PostgreSQL 16 Appendix A subset. Unlisted codes never pass through.
const PROBE_SQLSTATES=new Set(['01000','08000','08001','08003','08004','08006','08007','08P01','0A000','22003','22012','22023','22P02','25006','25P02','28000','28P01','3D000','3F000','40001','40003','40P01','42000','42501','42601','42602','42703','42803','42804','42809','42846','42883','42P01','42P18','53000','53100','53200','53300','54000','54001','54011','55000','55P03','57000','57014','57P01','57P02','57P03','58000','58030','XX000','XX001','XX002']);
const PROBE_PUBLIC_FIELDS=Object.freeze(['round','probeLabel','sequence','statementSha256','commandDispatched','closed','exitCode','signal','timedOut','stdoutBytes','stderrBytes','jsonParseReached','jsonParseSucceeded','category','sqlStateUnrecognized']);
function publicSqlProbes(c){return (c.sqlProbes??[]).map(r=>({...Object.fromEntries(PROBE_PUBLIC_FIELDS.map(k=>[k,r[k]])),sqlStates:[...r.sqlStates]}));}
function publicProof(c){return {...structuredClone(c.publicProof),sqlProbes:publicSqlProbes(c)};}
// Accessors and arbitrary error objects are not inspected, even when the IO result is malformed.
function ownValue(value,key){if(value===null||typeof value!=='object')return undefined;const d=Object.getOwnPropertyDescriptor(value,key);return d&&Object.hasOwn(d,'value')?d.value:undefined;}
function probeSqlStates(err){
 const states=new Set();let unrecognized=false;
 for(const line of err.split('\n')){const match=/^(?:ERROR|FATAL|PANIC|WARNING|NOTICE|INFO|LOG|DEBUG):  ([0-9A-Z]{5})\r?$/.exec(line);if(match){if(PROBE_SQLSTATES.has(match[1]))states.add(match[1]);else unrecognized=true;}}
 return {sqlStates:[...states].sort(),sqlStateUnrecognized:unrecognized};
}
async function sql(c,statement,probeLabel){
 need(PROBE_LABELS.has(probeLabel)&&['PREPARE','CONSUME'].includes(c.sqlRound)&&Array.isArray(c.sqlProbes)&&c.sqlProbes.length<6&&typeof statement==='string','RETAINED_SQL_PROBE_SCOPE');
 const record={round:c.sqlRound,probeLabel,sequence:c.sqlProbes.length+1,statementSha256:sha(statement),commandDispatched:false,closed:null,exitCode:null,signal:null,timedOut:null,stdoutBytes:null,stderrBytes:null,jsonParseReached:false,jsonParseSucceeded:false,category:'PRE_COMMAND_GUARD_REJECTED',sqlStates:[],sqlStateUnrecognized:false};
 let r,out='',err='';
 try{
  active(c);await daemon(c);c.plan.outcome.sqlPending=true;record.commandDispatched=true;record.category='COMMAND_THROW';
  r=await c.io.command('docker',['--host',SOCKET,'exec','-i','--env','LC_ALL=C',RETAINED_IDS.pg,'psql','-X','-qAt','-v','ON_ERROR_STOP=1','-v','VERBOSITY=sqlstate','-U','jdy','-d','jdy_erp'],{stdin:statement,env:{PATH:c.external.toolPath,LANG:'C'},timeout:10000});
  record.category='COMMAND_RECEIPT_INVALID';
  const closed=ownValue(r,'closed'),code=ownValue(r,'code'),signal=ownValue(r,'signal'),timedOut=ownValue(r,'timedOut');out=ownValue(r,'out');err=ownValue(r,'err');
  record.closed=typeof closed==='boolean'?closed:null;record.exitCode=Number.isInteger(code)&&code>=0&&code<=255?code:null;record.signal=signal===null?null:PROBE_SIGNALS.has(signal)?signal:'UNKNOWN';record.timedOut=typeof timedOut==='boolean'?timedOut:null;
  record.stdoutBytes=typeof out==='string'?Buffer.byteLength(out):null;record.stderrBytes=typeof err==='string'?Buffer.byteLength(err):null;
  if(typeof err==='string'&&record.stderrBytes<=1024*1024)Object.assign(record,probeSqlStates(err));
  need(record.closed!==null&&record.timedOut!==null&&(code===null||record.exitCode!==null)&&(signal===null||PROBE_SIGNALS.has(signal)),'RETAINED_SQL_UNKNOWN');
  record.category='COMMAND_TIMEOUT';need(!timedOut,'RETAINED_SQL_UNKNOWN');
  record.category='COMMAND_UNCLOSED';need(closed,'RETAINED_SQL_UNKNOWN');
  record.category='COMMAND_NONZERO';need(code===0&&signal===null,'RETAINED_SQL_UNKNOWN');
  record.category='COMMAND_OUTPUT_INVALID';need(typeof out==='string'&&typeof err==='string'&&record.stdoutBytes+record.stderrBytes<=1024*1024,'RETAINED_SQL_UNKNOWN');
  record.category='STDERR_NONEMPTY';need(err.trim()==='','RETAINED_SQL_UNKNOWN');
  c.plan.outcome.sqlPending=false;record.category='POST_COMMAND_GUARD_REJECTED';active(c);await daemon(c);
  record.jsonParseReached=true;record.category='JSON_PARSE_FAILED';let parsed;try{parsed=JSON.parse(out.trim());}catch{need(false,'RETAINED_SQL_JSON_INVALID');}
  record.jsonParseSucceeded=true;record.category='SUCCESS';return parsed;
 }catch(e){if(record.commandDispatched)retain(c.plan,'sqlUnknown');throw e;}
 finally{r=null;out='';err='';Object.freeze(record.sqlStates);c.sqlProbes.push(Object.freeze(record));}
}
function dbContract(c,stage,validate){
 try{return validate();}catch(error){
  // Only the frozen contract's private error identity can create this bridge.
  // Its projector returns a new, fully allowlisted record; error properties are never read.
  const proof=projectRetainedDbFailure(error);if(proof===null||proof.stage!==stage)throw error;
  const wrapped=Object.assign(new Error('RETAINED_DB_CONTRACT_REJECTED'),{code:'RETAINED_DB_CONTRACT_REJECTED'});
  ownErrors.set(wrapped,'RETAINED_DB_CONTRACT_REJECTED');dbContractErrors.set(wrapped,error);retain(c.plan);throw wrapped;
 }
}
async function verifiedSeedData(c,data){
 try{
  active(c);need(data!==null&&typeof data==='object'&&!Array.isArray(data),'RETAINED_SEED_DATA_SHAPE');
  const descriptors=Object.getOwnPropertyDescriptors(data),keys=Reflect.ownKeys(descriptors);
  need(keys.every(k=>typeof k==='string'&&Object.hasOwn(descriptors[k],'value'))&&Object.hasOwn(descriptors,RETAINED_CREDENTIAL_ROWS_KEY)&&!['seedCredentialMismatchCount','seedCredentialFormatValidCount','seedCredentialVerifiedCount'].some(k=>Object.hasOwn(descriptors,k)),'RETAINED_SEED_DATA_SHAPE');
  const verified=await verifySeedCredentials(descriptors[RETAINED_CREDENTIAL_ROWS_KEY].value,{fsIO:c.fsIO});active(c);
  if(c.sqlRound==='CONSUME'){need(c.seedCredentialCapability,'RETAINED_SEED_PREPARE_BINDING');assertSameSeedCredentials(c.seedCredentialCapability,verified.capability);}
  else need(c.sqlRound==='PREPARE'&&!c.seedCredentialCapability,'RETAINED_SEED_PREPARE_ONCE');
  c.seedCredentialCapability=verified.capability;
  return Object.assign(Object.fromEntries(keys.filter(k=>k!==RETAINED_CREDENTIAL_ROWS_KEY).map(k=>[k,descriptors[k].value])),verified.counts);
 }catch(error){
  const proof=projectSeedCredentialFailure(error);if(proof===null)throw error;
  const wrapped=Object.assign(new Error('RETAINED_SEED_CREDENTIAL_REJECTED'),{code:'RETAINED_SEED_CREDENTIAL_REJECTED'});
  ownErrors.set(wrapped,'RETAINED_SEED_CREDENTIAL_REJECTED');seedCredentialErrors.set(wrapped,error);retain(c.plan);throw wrapped;
 }
}
async function dbState(c){
 c.phase='DB_CONTRACT';let raw=null,data=null;
 try{
  const metadata=await sql(c,retainedDbProbeSql,'METADATA_BEFORE'),probe=dbContract(c,'BUILD_DATA_PROBE',()=>buildRetainedDataProbe(metadata));
  if(probe){raw=await sql(c,probe.sql,'COMPLETE_SEED');data=await verifiedSeedData(c,raw);raw=null;}
  const proof=dbContract(c,'VALIDATE_EVIDENCE',()=>validateRetainedDbEvidence({metadata,data}));need(same(await sql(c,retainedDbProbeSql,'METADATA_AFTER'),metadata),'RETAINED_DATABASE_METADATA_DRIFT');return proof;
 }finally{raw=null;data=null;}
}
async function redisEmpty(c){c.phase='REDIS';const r=await command(c,['exec',RETAINED_IDS.redis,'redis-cli','--raw','INFO','keyspace']);need(r.err.trim()===''&&r.out.replace(/\r/g,'').split('\n').every(x=>x===''||x==='# Keyspace'),'RETAINED_REDIS_NOT_EMPTY');return true;}
const DATABASE_PROOF_SQL="SELECT json_build_object('database',current_database(),'user',current_user,'owner',(SELECT r.rolname FROM pg_database d JOIN pg_roles r ON r.oid=d.datdba WHERE d.datname=current_database()),'databaseOid',(SELECT oid::text FROM pg_database WHERE datname=current_database()),'serverPort',inet_server_port(),'serverVersion',current_setting('server_version_num')::int,'systemIdentifier',(SELECT system_identifier::text FROM pg_control_system()));";
async function authenticate(c,host){
 const args=['exec','-i','--env','PGPASSWORD','--env','PGCONNECT_TIMEOUT=5','--env','PGSSLMODE=disable','--env','LC_ALL=C',RETAINED_IDS.pg,'psql','-X','-w','-qAt','-h',host,'-p','5432','-U','jdy','-d','jdy_erp','-v','ON_ERROR_STOP=1'];
 c.phase='POSITIVE_AUTH';const positive=await command(c,args,{stdin:DATABASE_PROOF_SQL,env:{PGPASSWORD:c.dbPassword}});need(positive.err.trim()===''&&same(JSON.parse(positive.out),c.pgReadiness.databaseProof),'RETAINED_POSITIVE_AUTH_OR_DATABASE');
 c.phase='NEGATIVE_AUTH';const negative=await command(c,args,{stdin:'SELECT 1;',env:{PGPASSWORD:c.dbPassword+'__a119_recovery_negative'},acceptFailure:true});
 const expected='psql: error: connection to server at '+JSON.stringify(host)+', port 5432 failed: FATAL:  password authentication failed for user \"jdy\"';
 need(negative.code===2&&negative.out.trim()===''&&negative.err.trim()===expected,'RETAINED_NEGATIVE_AUTH_NOT_CONFIRMED');
 c.negativeAuthentication={category:'PASSWORD_AUTHENTICATION_REJECTED',exitCode:2,sqlstateObserved:false};
}
export async function prepareRetainedSubstrate({plan,external,io,signal,fsIO=fs}){
 const c={plan,external,io,signal,fsIO,phase:'CLAIM',sqlRound:'PREPARE',sqlProbes:[],readable:new Set(),privatePins:new Map()};
 try{need(!preparationStarted,'RETAINED_PREPARATION_ONCE');preparationStarted=true;need(plan.task==='A119_UI'&&plan.runId===RECOVERY_RUN&&plan.runDir===NEW_DIRECTORY&&plan.claimDirectory===NEW_DIRECTORY+'-approval'&&plan.approvedDriver===true&&plan.admission?.approved===true,'RETAINED_RECOVERY_SCOPE');need(same(external.docker,{socket:SOCKET,daemonId:DAEMON})&&external.jar.sha256===JAR_SHA&&external.images['postgres:16']===IMAGES.pg&&external.images['redis:7']===IMAGES.redis&&external.images['eclipse-temurin:21-jre']===IMAGES.backend,'RETAINED_EXTERNAL_BINDING');active(c);
  c.readable.add(plan.claimDirectory+'/claim.json');const newClaim=JSON.parse((await privateRead(c,plan.claimDirectory+'/claim.json',{max:4096})).text);need(newClaim.status==='CONSUMED_NO_AUTOMATIC_RETRY'&&newClaim.runId===RECOVERY_RUN&&newClaim.approvalId===plan.admission.futureApprovalId&&newClaim.scopeDigest===plan.scopeDigest,'RETAINED_NEW_CLAIM');
  await readJournal(c);await credentials(c);const observed=await resources(c);c.hosts=observed.hosts;await authenticate(c,observed.hosts.pg);const database=await dbState(c);await redisEmpty(c);await unchangedPrivate(c);const after=await resources(c);need(same(after.hosts,observed.hosts),'RETAINED_BRIDGE_CHANGED');need(await io.fixedPortEmpty(18276)&&await io.fixedPortEmpty(15276),'RETAINED_REPLACEMENT_PORT_BUSY');
  c.phase='SNAPSHOT';c.snapshot={kind:'TAKEOVER_TIME_SNAPSHOT',runId:RECOVERY_RUN,sourceRunId:SOURCE_RUN,resourceOwner:RESOURCE_OWNER,observedAt:new Date().toISOString(),originalCreationContinuityClaimed:false,oldFailurePreserved:true,oldSecretsRetained:true,recorded:{network:after.network,volumes:after.volumes,containers:after.containers},database,oldBackendTerminal:{id:RETAINED_IDS.backend,exitCode:1,oomKilled:false,startedAt:c.oldBackend.startedAt,finishedAt:'2026-10-18T19:33:40.292624965Z'}};
  c.snapshotPin=await writeClaim(c,'retained-takeover-snapshot.json',c.snapshot);
  c.publicProof=Object.freeze({kind:'A119_RETAINED_SUBSTRATE',runId:RECOVERY_RUN,sourceRunId:SOURCE_RUN,resourceOwner:RESOURCE_OWNER,snapshotKind:'TAKEOVER_TIME_SNAPSHOT',snapshotSha256:c.snapshotPin.sha256,originalCreationContinuityClaimed:false,oldFailurePreserved:true,oldSecretsRetained:true,journalFiles:30,journalPinsVerified:true,exactResourcesVerified:true,pgPositiveAuthentications:1,pgNegativeAuthentications:1,negativeAuthentication:structuredClone(c.negativeAuthentication),database,redisAllDatabasesEmpty:true,newBaseResourcesCreated:0});
  const adoption=Object.freeze({kind:'A119_RETAINED_ADOPTION'});capabilities.set(adoption,{c,consumed:false,removalStarted:false,removed:false});return adoption;
 }catch(e){throw safeFailure(c,e);}
}
export function assertRetainedAdoption(adoption,{runId,resourceOwner}){const a=capabilities.get(adoption);need(a&&runId===RECOVERY_RUN&&resourceOwner===RESOURCE_OWNER&&a.c.plan.runId===runId,'RETAINED_ADOPTION_CAPABILITY');active(a.c);return {runId,sourceRunId:SOURCE_RUN,resourceOwner,dbPassword:a.c.dbPassword,...structuredClone(a.c.specs),pgReadiness:structuredClone(a.c.pgReadiness),publicProof:publicProof(a.c)};}
export function retainedPublicProof(adoption){const a=capabilities.get(adoption);need(a,'RETAINED_ADOPTION_CAPABILITY');return publicProof(a.c);}
// Called only by createRuntime's explicit entry; never expose a mutable internal state object to the root.
export async function consumeVerifiedSubstrate(adoption,{plan,io}){
 const a=capabilities.get(adoption);need(a&&!a.consumed,'RETAINED_ADOPTION_ONCE');a.consumed=true;const c={...a.c,plan,io,phase:'ADOPT',sqlRound:'CONSUME'};
 try{assertRetainedAdoption(adoption,{runId:plan.runId,resourceOwner:plan.owner});need(same(plan.network,a.c.specs.network)&&same(plan.volumes,a.c.specs.volumes)&&same(plan.containers,a.c.specs.containers)&&same(plan.pgReadiness,a.c.pgReadiness)&&plan.privateInitialEnv?.POSTGRES_PASSWORD===a.c.dbPassword,'RETAINED_ADOPTION_PLAN_DRIFT');await unchangedPrivate(c);const current=await resources(c);need(same(current.hosts,a.c.hosts),'RETAINED_ADOPTION_BINDING');need(same(await dbState(c),a.c.snapshot.database),'RETAINED_DATABASE_ADOPTION_DRIFT');await redisEmpty(c);a.c=c;return {network:current.network,volumes:current.volumes,containers:current.containers,proof:publicProof(a.c)};}catch(e){throw safeFailure(c,e);}
}
export async function archiveAndRemoveRetainedBackend(adoption,{plan,io,signal,fsIO=fs}){
 const a=capabilities.get(adoption);need(a?.consumed&&!a.removalStarted,'RETAINED_BACKEND_REMOVE_ONCE');a.removalStarted=true;const c={...a.c,plan,io,signal,fsIO};
 try{active(c);await unchangedPrivate(c);const before=await resources(c);c.phase='ARCHIVE';const logs=await command(c,['logs','--timestamps',RETAINED_IDS.backend]);const after=await resources(c);need(archiveEquivalent(before.rawBackend,after.rawBackend),'RETAINED_BACKEND_ARCHIVE_DRIFT');c.phase='ARCHIVE';const archive=await writeClaim(c,'retained-backend-archive.json',{kind:'A119_OLD_EXITED_BACKEND_PRIVATE_ARCHIVE',sourceRunId:SOURCE_RUN,runId:RECOVERY_RUN,rawInspect:after.rawBackend,stdout:logs.out,stderr:logs.err,originalFailurePreserved:true});
  // Durably preserve both the full private evidence and exact removal intent before issuing the one rm.
  await writeClaim(c,'retained-backend-removal-intent.json',{kind:'EXACT_OLD_BACKEND_REMOVE_INTENT',id:RETAINED_IDS.backend,archiveSha256:archive.sha256,archiveBytes:archive.bytes,originalFailurePreserved:true});const beforeRemoval=await resources(c);need(archiveEquivalent(after.rawBackend,beforeRemoval.rawBackend),'RETAINED_BACKEND_REMOVAL_DRIFT');active(c);c.phase='REMOVE';const removed=await command(c,['rm',RETAINED_IDS.backend]);need(removed.out.trim()===RETAINED_IDS.backend&&removed.err.trim()==='','RETAINED_BACKEND_REMOVE_RESPONSE');await daemon(c);const absence=await command(c,['inspect',RETAINED_IDS.backend],{acceptFailure:true});need(absence.code===1&&absence.err.includes(RETAINED_IDS.backend)&&/No such (?:object|container)/i.test(absence.err),'RETAINED_BACKEND_ABSENCE_UNKNOWN');need(await io.fixedPortEmpty(18276),'RETAINED_BACKEND_PORT_REMAINS');await resources(c,{backend:false});const receipt={kind:'A119_OLD_BACKEND_REMOVED',runId:RECOVERY_RUN,sourceRunId:SOURCE_RUN,id:RETAINED_IDS.backend,archiveSha256:archive.sha256,archiveBytes:archive.bytes,exitCode:1,oomKilled:false,exactAbsenceVerified:true,originalFailurePreserved:true};await writeClaim(c,'retained-backend-removed.json',receipt);a.removed=true;return receipt;
 }catch(e){throw safeFailure(c,e);}
}
