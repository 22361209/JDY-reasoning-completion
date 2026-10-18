import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
import {constants} from 'node:fs';
import {createHash,pbkdf2,pbkdf2Sync,timingSafeEqual} from 'node:crypto';

const base=new URL('../stage/scripts/',import.meta.url);
const [nativeSource,seedSource,dbSource]=await Promise.all(['retained-substrate.mjs','seed-credential-verifier.mjs','retained-db-contract.mjs'].map(name=>readFile(new URL(name,base),'utf8')));
const RUN='869ed1a2aa8e460c806f87f20d931f91',PIN='c5c59351c223e7c3fe67e1c44db3369db0a85e9f8641581d5c390f3381d6841f';
const users=['admin','finance','warehouse'],passwords=users.map((_,i)=>'FAKE_ONLY_SOURCE_PASSWORD_'+i),prefix='{pbkdf2-sha256-v1}';
// Synthetic migration material only. The real V20 file and any live database are never read.
const sourceBytes=Buffer.from('INSERT INTO sys_user (username, display_name, password_hash, enabled)\nVALUES\n'+users.map((u,i)=>`('${u}', 'Fake seed', '{noop}${passwords[i]}', TRUE)`).join(',\n')+'\nON CONFLICT (username) DO NOTHING;\n');
function encoded(index,{password=passwords[index],salt=Buffer.alloc(16,index+1)}={}){const key=pbkdf2Sync(password,salt,600000,32,'sha256');try{return prefix+salt.toString('hex')+key.toString('hex');}finally{key.fill(0);}}
const originalRows=users.map((username,i)=>({id:`10000000-0000-4000-8000-00000000000${i}`,username,passwordHash:encoded(i)}));
const freshRows=()=>structuredClone(originalRows),plain=x=>JSON.parse(JSON.stringify(x));
const outcome=()=>({sqlUnknown:false,sqlPending:false,httpUnknown:false,httpPending:0,clientUnknown:false,receiptUnknown:false,retainRequired:false});

function fakeSourceIO({pinDrift=false,symlink=false,canonical=true,identityDrift=false,thrown=null,closeFailure=false,onRead=()=>{}}={}){
 let opened=0,closed=0,statCalls=0;
 const state=()=>({dev:1,ino:2,uid:501,mode:0o100644,nlink:1,size:sourceBytes.length,mtimeMs:1,ctimeMs:1,isFile:()=>true,isSymbolicLink:()=>symlink});
 return {get opened(){return opened;},get closed(){return closed;},
  async lstat(){if(thrown)throw thrown;return state();},async realpath(path){return canonical?path:path+'/changed';},
  async open(path,flags){assert.equal(flags,constants.O_RDONLY|constants.O_NOFOLLOW);opened++;return {
   async stat(){const s=state();if(identityDrift&&++statCalls>1)s.ino++;return s;},
   async readFile(){onRead();const bytes=Buffer.from(sourceBytes);if(pinDrift)bytes[0]^=1;return bytes;},async close(){closed++;if(closeFailure)throw Object.create(null);}
  };}
 };
}
async function modules({fsIO=fakeSourceIO(),native=false}={}){
 const context=vm.createContext({Buffer,structuredClone,process:{getuid:()=>501}}),derivations=[];
 const synthetic=entries=>new vm.SyntheticModule(Object.keys(entries),function(){for(const[k,v]of Object.entries(entries))this.setExport(k,v);},{context});
 const crypto=synthetic({createHash});
 // Only the source pin check is replaced for the synthetic V20 bytes. Actual
 // PBKDF2 and constant-time comparisons run unchanged at all production parameters.
 const seedCrypto=synthetic({createHash(algorithm){const parts=[];const hash=createHash(algorithm);const wrapper={update(value){parts.push(Buffer.from(value));hash.update(value);return wrapper;},digest(format){const actual=hash.digest(format);return Buffer.concat(parts).equals(sourceBytes)?PIN:actual;}};return wrapper;},pbkdf2(password,salt,iterations,keylen,digest,callback){derivations.push({iterations,keylen,digest,saltBytes:salt.length,passwordBytes:password.length});return pbkdf2(password,salt,iterations,keylen,digest,callback);},timingSafeEqual});
 const seed=new vm.SourceTextModule(seedSource,{context});
 await seed.link(spec=>({'node:crypto':seedCrypto,'node:fs':synthetic({constants}),'node:fs/promises':synthetic({})}[spec]));await seed.evaluate();
 const result={seed:seed.namespace,fsIO,derivations,context};
 if(!native)return result;
 const db=new vm.SourceTextModule(dbSource+'\nexport const testOnly={metaCountKeys,metaBooleanKeys,dataCountKeys,seeds};',{context});
 await db.link(spec=>{assert.equal(spec,'node:crypto');return crypto;});await db.evaluate();
 const dependencies={'node:crypto':crypto,'node:fs':synthetic({constants}),'node:fs/promises':synthetic({}),'./seed-credential-verifier.mjs':seed,'./retained-db-contract.mjs':db,
  './local-runtime.mjs':synthetic(Object.fromEntries(['parseDockerInspect','exactContainerIdentity','allocationMatches','startedContainerMatchesCreated','stoppedContainerMatchesRunning','backendSecurityMatches'].map(k=>[k,()=>{throw Error('LIVE_RESOURCE_FORBIDDEN');}])))};
 const mod=new vm.SourceTextModule(nativeSource+'\nexport const testOnly={dbState,verifiedSeedData,safeFailure};',{context});
 await mod.link(spec=>{assert.ok(dependencies[spec]);return dependencies[spec];});await mod.evaluate();return {...result,native:mod.namespace,db:db.namespace};
}
async function rejected(m,rows,code){let caught;try{await m.seed.verifySeedCredentials(rows,{fsIO:m.fsIO});}catch(error){caught=error;}assert.ok(caught);assert.deepEqual(plain(m.seed.projectSeedCredentialFailure(caught)),{code});const publicText=JSON.stringify(m.seed.projectSeedCredentialFailure(caught));for(const p of passwords)assert.ok(!publicText.includes(p));for(const row of originalRows)assert.ok(!publicText.includes(row.passwordHash));return caught;}
async function nativeFixture({rows=freshRows(),fsIO=fakeSourceIO()}={}){
 const m=await modules({fsIO,native:true}),t=m.db.testOnly;
 const meta={...Object.fromEntries(t.metaCountKeys.map(k=>[k,0])),...Object.fromEntries(t.metaBooleanKeys.map(k=>[k,true])),contractVersion:1,publicSchemaCount:1,plpgsqlExtensionCount:1,extensionCount:2,cryptoExtensionCount:1,tableCount:105,sequenceCount:7,functionCount:4,applicationObjectCount:116,catalogFingerprint:'a'.repeat(32)};
 const data={...Object.fromEntries(t.dataCountKeys.filter(k=>!k.startsWith('seedCredential')).map(k=>[k,0])),metadata:meta,contractVersion:1,flywayCount:m.db.EXPECTED_FLYWAY_MANIFEST.length,seedUsers:3,accountSets:1,businessTableCount:m.db.EXPECTED_BUSINESS_TABLES.length,seedMismatchCounts:Object.fromEntries(Object.keys(t.seeds).map(k=>[k,0])),flywayFingerprint:'b'.repeat(32),seedFingerprint:'c'.repeat(32),credentialRows:rows};
 const calls=[],runDir='/private/tmp/a224-a119_ui-'+RUN;
 const c={plan:{task:'A119_UI',runId:RUN,runDir,claimDirectory:runDir+'-approval',owner:m.native.RESOURCE_OWNER,outcome:outcome()},phase:'DB_CONTRACT',sqlRound:'PREPARE',sqlProbes:[],fsIO,external:{toolPath:'/fake/frozen/path'},signal:{aborted:false},io:{async command(executable,args,options){assert.equal(executable,'docker');if(args[2]==='info')return {out:'1bce7378-0b88-44f3-b830-75868814963a',err:'',code:0,signal:null,closed:true,timedOut:false};assert.ok(args.includes('psql'));calls.push(options.stdin);return {out:JSON.stringify(options.stdin===m.db.retainedDbProbeSql?meta:data),err:'',code:0,signal:null,closed:true,timedOut:false};}}};
 async function failure(){let error;try{await m.native.testOnly.dbState(c);}catch(e){error=e;}assert.ok(error);return m.native.projectRetainedFailure(m.native.testOnly.safeFailure(c,error));}
 return {...m,c,meta,data,calls,failure};
}

test('real PBKDF2 verifies three source-bound seeds and exports only fixed counts plus opaque capability',async()=>{
 const m=await modules(),verified=await m.seed.verifySeedCredentials(freshRows(),{fsIO:m.fsIO});assert.deepEqual(plain(verified),{capability:{},counts:{seedCredentialMismatchCount:0,seedCredentialFormatValidCount:3,seedCredentialVerifiedCount:3}});
 assert.equal(m.derivations.length,3);for(const d of m.derivations)assert.deepEqual(d,{iterations:600000,keylen:32,digest:'sha256',saltBytes:16,passwordBytes:passwords[0].length});assert.equal(m.fsIO.opened,1);assert.equal(m.fsIO.closed,1);
});
test('wrong password and format-valid wrong derived key are rejected by cryptographic comparison',async()=>{
 const m=await modules(),wrong=freshRows();wrong[0].passwordHash=encoded(0,{password:'FAKE_WRONG_PASSWORD'});await rejected(m,wrong,'RETAINED_SEED_PASSWORD_MISMATCH');
 const wrongKey=freshRows();wrongKey[0].passwordHash=prefix+'01'.repeat(16)+'00'.repeat(32);await rejected(m,wrongKey,'RETAINED_SEED_PASSWORD_MISMATCH');
});
test('username swaps, missing or duplicate identities and unknown users cannot become verified seeds',async()=>{
 const m=await modules(),swap=freshRows();[swap[0].username,swap[1].username]=[swap[1].username,swap[0].username];await rejected(m,swap,'RETAINED_SEED_PASSWORD_MISMATCH');
 await rejected(m,freshRows().slice(0,2),'RETAINED_SEED_ROWS_SHAPE');
 for(const mutate of [r=>r[1].id=r[0].id,r=>r[1].username=r[0].username,r=>r[0].username='unknown',r=>r[0].id='invalid']){const rows=freshRows();mutate(rows);await rejected(m,rows,'RETAINED_SEED_IDENTITY');}
});
test('noop, disabled, null and uppercase encodings are refused before source or PBKDF2 access',async()=>{
 const m=await modules();for(const value of ['{noop}FAKE','{disabled}',null,prefix+'AB'.repeat(48)]){const rows=freshRows();rows[0].passwordHash=value;await rejected(m,rows,'RETAINED_SEED_FORMAT');}assert.equal(m.fsIO.opened,0);assert.equal(m.derivations.length,0);
});
test('source pin, canonical path, symlink and stable file identity are required',async()=>{
 for(const [options,code]of [[{pinDrift:true},'RETAINED_SEED_SOURCE_PIN'],[{canonical:false},'RETAINED_SEED_SOURCE_IDENTITY'],[{symlink:true},'RETAINED_SEED_SOURCE_IDENTITY'],[{identityDrift:true},'RETAINED_SEED_SOURCE_IDENTITY']]){const m=await modules({fsIO:fakeSourceIO(options)});await rejected(m,freshRows(),code);assert.equal(m.derivations.length,0);assert.equal(m.fsIO.closed,m.fsIO.opened);}
});
test('source close failure refuses before any PBKDF2 and does not retry the handle',async()=>{
 const m=await modules({fsIO:fakeSourceIO({closeFailure:true})});await rejected(m,freshRows(),'RETAINED_SEED_VERIFICATION_UNKNOWN');assert.equal(m.fsIO.opened,1);assert.equal(m.fsIO.closed,1);assert.equal(m.derivations.length,0);
});
test('same password re-salted and exchanged UUID bindings are rejected across verified capabilities',async()=>{
 const m=await modules(),old=await m.seed.verifySeedCredentials(freshRows(),{fsIO:m.fsIO});
 for(const mutate of [r=>r[0].passwordHash=encoded(0,{salt:Buffer.alloc(16,9)}),r=>[r[0].id,r[1].id]=[r[1].id,r[0].id]]){const rows=freshRows();mutate(rows);const current=await m.seed.verifySeedCredentials(rows,{fsIO:m.fsIO});let caught;try{m.seed.assertSameSeedCredentials(old.capability,current.capability);}catch(e){caught=e;}assert.equal(m.seed.projectSeedCredentialFailure(caught).code,'RETAINED_SEED_CREDENTIAL_DRIFT');}
 let forged;try{m.seed.assertSameSeedCredentials({},old.capability);}catch(e){forged=e;}assert.equal(m.seed.projectSeedCredentialFailure(forged).code,'RETAINED_SEED_CAPABILITY');
});
test('row getters and arbitrary error fields are never read or publicly projected',async()=>{
 let touched=0;const rows=freshRows();Object.defineProperty(rows[0],'passwordHash',{get(){touched++;throw Error(passwords[0]);},enumerable:true});const m=await modules();await rejected(m,rows,'RETAINED_SEED_ROW_SHAPE');
 const unknown={};for(const key of ['code','message','stack','toJSON','toString'])Object.defineProperty(unknown,key,{get(){touched++;throw Error(passwords[0]);}});
 assert.equal(m.seed.projectSeedCredentialFailure(unknown),null);const broken=await modules({fsIO:fakeSourceIO({thrown:unknown})});const trusted=await rejected(broken,freshRows(),'RETAINED_SEED_VERIFICATION_UNKNOWN');for(const key of ['code','message','stack'])Object.defineProperty(trusted,key,{configurable:true,get(){touched++;throw Error(passwords[0]);}});assert.equal(broken.seed.projectSeedCredentialFailure(trusted).code,'RETAINED_SEED_VERIFICATION_UNKNOWN');assert.equal(touched,0);
});
test('native uses one complete snapshot per round, strips credentials before real validator and keeps exactly six SQL probes',async()=>{
 const f=await nativeFixture(),before=await f.native.testOnly.dbState(f.c);f.c.sqlRound='CONSUME';const after=await f.native.testOnly.dbState(f.c);assert.deepEqual(plain(before),plain(after));assert.equal(before.state,'COMPLETE_SEED_ONLY');assert.equal(f.calls.length,6);assert.deepEqual(plain(f.c.sqlProbes.map(r=>r.probeLabel)),['METADATA_BEFORE','COMPLETE_SEED','METADATA_AFTER','METADATA_BEFORE','COMPLETE_SEED','METADATA_AFTER']);assert.deepEqual(f.c.plan.outcome,outcome());
 const publicText=JSON.stringify({before,after,probes:f.c.sqlProbes});for(const row of originalRows){assert.ok(!publicText.includes(row.id));assert.ok(!publicText.includes(row.passwordHash));}assert.ok(!publicText.includes('credentialRows'));assert.equal(f.derivations.length,6);
});
test('native bridges verified credential drift safely before metadata-after or any backend operation',async()=>{
 const f=await nativeFixture();await f.native.testOnly.dbState(f.c);f.c.sqlRound='CONSUME';f.data.credentialRows[0].passwordHash=encoded(0,{salt:Buffer.alloc(16,10)});const p=await f.failure();assert.equal(p.code,'RETAINED_SEED_CREDENTIAL_REJECTED');assert.deepEqual(plain(p.seedCredential),{code:'RETAINED_SEED_CREDENTIAL_DRIFT'});assert.equal(p.dbContract,null);assert.equal(p.sqlProbes.length,5);assert.equal(f.c.plan.outcome.sqlUnknown,false);assert.equal(f.c.plan.outcome.sqlPending,false);assert.equal(f.c.plan.outcome.retainRequired,true);assert.ok(!JSON.stringify(p).includes(f.data.credentialRows[0].passwordHash));
});
test('native checks cancellation and sticky unsafe outcomes after private verification and before validator acceptance',async()=>{
 let current;const fsIO=fakeSourceIO({onRead(){if(current)current.signal.aborted=true;}}),f=await nativeFixture({fsIO});current=f.c;const p=await f.failure();assert.equal(p.code,'RETAINED_CANCELLED');assert.equal(p.sqlProbes.length,2);assert.equal(f.c.plan.outcome.sqlUnknown,false);assert.equal(f.c.plan.outcome.retainRequired,true);
 const unsafe=await nativeFixture();unsafe.c.plan.outcome.sqlUnknown=true;const refused=await unsafe.failure();assert.equal(refused.code,'RETAINED_SHARED_OUTCOME_UNSAFE');assert.equal(unsafe.calls.length,0);assert.equal(unsafe.fsIO.opened,0);assert.equal(unsafe.c.plan.outcome.sqlUnknown,true);
});
test('native data getters cannot reach verifier or leak through a forged failure',async()=>{
 const f=await nativeFixture();let touched=0;const raw={};Object.defineProperty(raw,'credentialRows',{enumerable:true,get(){touched++;throw Error(passwords[0]);}});let error;try{await f.native.testOnly.verifiedSeedData(f.c,raw);}catch(e){error=e;}const p=f.native.projectRetainedFailure(f.native.testOnly.safeFailure(f.c,error));assert.equal(p.code,'RETAINED_SEED_DATA_SHAPE');assert.equal(touched,0);assert.equal(f.fsIO.opened,0);assert.ok(!JSON.stringify(p).includes(passwords[0]));
});
test('inherited private reads, resource/auth/SQL guards, preparation, consumption and exact backend removal remain byte-identical',async()=>{
 const old=await readFile(new URL('../../a224-a119-db-diagnostics/stage/scripts/retained-substrate.mjs',import.meta.url),'utf8');
 const between=(source,start,end)=>{const begin=source.indexOf(start),finish=end?source.indexOf(end,begin):source.length;assert.ok(begin>=0&&finish>begin);return source.slice(begin,finish);};
 for(const [start,end]of [['async function directory(','const PROBE_LABELS='],['async function sql(','function dbContract('],['async function redisEmpty(',null]])assert.equal(between(nativeSource,start,end),between(old,start,end));
});
