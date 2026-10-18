import test, {after} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import * as current from '../stage/scripts/retained-db-contract.mjs';
import * as frozen from '../../a224-a119-db-diagnostics/stage/scripts/retained-db-contract.mjs';
const out='/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a119-java-baseline-20261019-0518/evidence';
const jar='/Users/linzhenyue/Documents/Codex/2026-10-05/task/a223-mac-drill-20261009/project/backend/target/jdy-erp-0.0.1-SNAPSHOT.jar';
const sha=value=>createHash('sha256').update(value).digest('hex');
const clone=value=>structuredClone(value);
const details={scope:'Pure module and synthetic projections, public pinned JAR ZIP/class bytes only; no database/SQL/Java/Maven/Docker/auth/private reads',passedClaims:[],historyRejections:[],identityRejections:[],securityRejections:[]};
const source=readFileSync(new URL('../stage/scripts/retained-db-contract.mjs',import.meta.url),'utf8');
function metadata(complete=false) {
 return {contractVersion:1,databaseMatches:true,roleMatches:true,readOnly:true,foreignClients:0,preparedTransactions:0,publicSchemaCount:1,unexpectedSchemas:0,temporaryObjects:0,plpgsqlExtensionCount:1,extensionCount:complete?2:1,unexpectedExtensions:0,cryptoExtensionCount:complete?1:0,tableCount:complete?105:0,missingTables:complete?0:105,unexpectedTables:0,unsafeTables:0,sequenceCount:complete?7:0,unexpectedSequences:0,functionCount:complete?4:0,unexpectedFunctions:0,securityObjectMismatchCount:0,unexpectedTypes:0,otherObjects:0,applicationObjectCount:complete?700:0,flywayPresent:complete,catalogFingerprint:'a'.repeat(32)};
}
function evidence() {
 const m=metadata(true);
 return {metadata:m,data:{contractVersion:1,metadata:clone(m),flywayCount:129,flywayMismatchCount:0,flywayInvalidCount:0,flywayFingerprint:'b'.repeat(32),seedUsers:3,accountSets:1,seedMismatchCounts:Object.fromEntries(Object.keys(current.EXPECTED_SEED_COUNTS).map(key=>[key,0])),seedCredentialMismatchCount:0,seedCredentialFormatValidCount:3,seedCredentialVerifiedCount:3,fixtureUsers:0,activeSessionUsers:0,businessRows:0,businessTableCount:83,salesOrders:0,salesOrderLines:0,sessionScopes:0,documentLocks:0,accountBackups:0,sequenceMismatchCount:0,seedFingerprint:'c'.repeat(32)}};
}
const complete=current.buildRetainedDataProbe(metadata(true)).sql;
function reject(action,code,stage='VALIDATE_EVIDENCE') {
 let caught;try{action();}catch(error){caught=error;}assert(caught,'must reject');
 const p=current.projectRetainedDbFailure(caught);assert.equal(p?.code,`RETAINED_DB_${code}`);assert.equal(p.stage,stage);return p;
}
function seedsFromSql(sql) {
 const rows=[];
 for(const m of sql.matchAll(/seed_expected_(\d+)\(value\) AS \(SELECT value FROM jsonb_array_elements\(('(?:[^']|'')*')::jsonb\)\)/g))rows[Number(m[1])]=JSON.parse(m[2].slice(1,-1).replaceAll("''","'"));
 return rows;
}
function historyRows(manifest) {return manifest.map(({installedRank,version,description,type,script,checksum})=>({installed_rank:installedRank,version,description,type,script,checksum}));}
// Model only the SQL EXCEPT ALL projection; no SQL is executed by this test.
function exceptAllCount(actual,expected) {
 const counts=new Map();for(const row of actual){const k=JSON.stringify(row);counts.set(k,(counts.get(k)||0)+1);}for(const row of expected){const k=JSON.stringify(row);counts.set(k,(counts.get(k)||0)-1);}return [...counts.values()].reduce((a,b)=>a+Math.abs(b),0);
}
after(()=>{
 details.pins={sourceSha256:sha(source),testSha256:sha(readFileSync(new URL('./db-java-baseline-contract.test.mjs',import.meta.url))),metadataSqlSha256:sha(current.retainedDbProbeSql),completeSqlSha256:sha(complete),manifestSha256:current.EXPECTED_MANIFEST_SHA256,seedSha256:current.EXPECTED_SEED_SHA256};
 writeFileSync(`${out}/db-java-detail-01.json`,JSON.stringify(details,null,2)+'\n');
 writeFileSync(`${out}/db-java-metadata-01.sql`,current.retainedDbProbeSql);
 writeFileSync(`${out}/db-java-complete-01.sql`,complete);
});

test('complete manifest binds all 128 actual SQL resources and the pinned V124 class without Java execution',()=>{
 const py=String.raw`import sys,zipfile,hashlib,zlib,json,struct
p=sys.argv[1]
with open(p,'rb') as f: jarsha=hashlib.sha256(f.read()).hexdigest()
with zipfile.ZipFile(p) as z:
 rows=[]
 for n in z.namelist():
  if n.startswith('BOOT-INF/classes/db/migration/V') and n.endswith('.sql'):
   b=z.read(n);name=n.rsplit('/',1)[-1];version=name[1:].split('__')[0]
   crc=zlib.crc32(''.join(b.decode('utf-8-sig').splitlines()).encode('utf-8'));crc=crc if crc<2**31 else crc-2**32
   rows.append(dict(version=version,script=name,description=name.split('__',1)[1][:-4].replace('_',' '),checksum=crc,sourceSha256=hashlib.sha256(b).hexdigest()))
 classes=sorted(n for n in z.namelist() if n.startswith('BOOT-INF/classes/db/migration/') and n.endswith('.class'))
 b=z.read('BOOT-INF/classes/db/migration/V124__secure_user_passwords.class');classsha=hashlib.sha256(b).hexdigest()
 count=struct.unpack_from('>H',b,8)[0];pos=10;i=1;strings=[];ints={}
 while i<count:
  tag=b[pos];pos+=1
  if tag==1:
   size=struct.unpack_from('>H',b,pos)[0];pos+=2;strings.append(b[pos:pos+size].decode('utf-8','replace'));pos+=size
  elif tag==3:ints[i]=struct.unpack_from('>i',b,pos)[0];pos+=4
  elif tag in (4,9,10,11,12,17,18):pos+=4
  elif tag in (5,6):pos+=8;i+=1
  elif tag in (7,8,16,19,20):pos+=2
  elif tag==15:pos+=3
  else:raise ValueError('unrecognized constant')
  i+=1
 ddl=next(s for s in strings if s.startswith('CREATE FUNCTION public.jdy_require_secure_user_password'))
 print(json.dumps(dict(jarSha256=jarsha,sql=sorted(rows,key=lambda r:int(r['version'])),classes=classes,v124ClassSha256=classsha,v124Checksum=ints[7],v124Body=ddl.split('$guard$')[1])))`;
 const actual=JSON.parse(execFileSync('python3',['-c',py,jar],{encoding:'utf8',maxBuffer:1024*1024}));
 assert.equal(actual.jarSha256,current.FROZEN_JAR_SHA256);assert.equal(actual.sql.length,128);assert.equal(actual.classes.length,2);
 const sql=current.EXPECTED_FLYWAY_MANIFEST.filter(r=>r.type==='SQL');
 assert.deepEqual(sql.map(({type,installedRank,...r})=>r),actual.sql);
 assert.equal(current.EXPECTED_FLYWAY_MANIFEST.length,129);
 assert.deepEqual(current.EXPECTED_FLYWAY_MANIFEST.map(r=>r.installedRank),Array.from({length:129},(_,i)=>i+1));
 assert.deepEqual([90,91].filter(v=>current.EXPECTED_FLYWAY_MANIFEST.some(r=>r.version===String(v))),[]);
 const java=current.EXPECTED_FLYWAY_MANIFEST.find(r=>r.version==='124');
 assert.deepEqual({version:java.version,script:java.script,description:java.description,type:java.type,checksum:java.checksum,rank:java.installedRank},{version:'124',script:'db.migration.V124__secure_user_passwords',description:'secure user passwords',type:'JDBC',checksum:124196001,rank:122});
 assert.equal(java.classSha256,actual.v124ClassSha256);assert.equal(java.checksum,actual.v124Checksum);
 assert.equal(current.EXPECTED_V124_FUNCTION_BODY,actual.v124Body);
 assert.equal(java.sourceSha256,sha(readFileSync(new URL('../../../backend/src/main/java/db/migration/V124__secure_user_passwords.java',import.meta.url))));
 details.publicSource={jarSha256:actual.jarSha256,v124ClassSha256:actual.v124ClassSha256,v124BodySha256:sha(actual.v124Body),sqlCount:128,jdbcCount:1};
 details.passedClaims.push('actual pinned JAR SQL CRC32 and V124 class/source complete 129-row baseline');
});

test('exact history projection rejects omitted, extra, duplicate, failed and wrong V124 type/checksum/script/description/rank',()=>{
 const expected=historyRows(current.EXPECTED_FLYWAY_MANIFEST),base=evidence();assert.equal(exceptAllCount(expected,expected),0);
 assert.match(complete,/\(122,'124','secure user passwords','JDBC','db\.migration\.V124__secure_user_passwords',124196001\)/);
 assert.match(complete,/SELECT \* FROM flyway_actual EXCEPT ALL SELECT \* FROM expected_flyway/);
 assert.match(complete,/SELECT \* FROM expected_flyway EXCEPT ALL SELECT \* FROM flyway_actual/);
 for(const [label,edit] of [
  ['missing-java',r=>r.splice(121,1)],['extra-version',r=>r.push({...r[121],version:'132'})],['duplicate-java',r=>r.push({...r[121]})],
  ['wrong-type',r=>r[121].type='SQL'],['wrong-checksum',r=>r[121].checksum=0],['wrong-script',r=>r[121].script='V124__secure_user_passwords.java'],['wrong-description',r=>r[121].description='secure_user_passwords'],['wrong-rank',r=>r[121].installed_rank=124]
 ]) {
  const rows=clone(expected);edit(rows);const e=clone(base);e.data.flywayMismatchCount=exceptAllCount(rows,expected);assert(e.data.flywayMismatchCount>0);
  reject(()=>current.validateRetainedDbEvidence(e),'FLYWAYMISMATCHCOUNT');details.historyRejections.push(label);
 }
 const e=clone(base);e.data.flywayInvalidCount=1;reject(()=>current.validateRetainedDbEvidence(e),'FLYWAYINVALIDCOUNT');
 const old=clone(base);old.data.flywayCount=128;reject(()=>current.validateRetainedDbEvidence(old),'DATA_COUNTS');
 details.passedClaims.push('129-row history exact projection and failed-row rejection');
});

test('all four function identities use exact descriptors, and every signature/security property mutation rejects in the synthetic projection',()=>{
 assert.equal(current.EXPECTED_FUNCTION_IDENTITIES.length,4);
 assert.match(current.retainedDbProbeSql,/WHERE NOT EXISTS \(SELECT 1 FROM expected_functions e WHERE e.value=p.value\)/);
 for(const row of current.EXPECTED_FUNCTION_IDENTITIES){const literal=JSON.stringify(row).replaceAll("'","''");assert(current.retainedDbProbeSql.includes(`'${literal}'::jsonb`));}
 for(const [index,original] of current.EXPECTED_FUNCTION_IDENTITIES.entries())for(const key of Object.keys(original)) {
  const changed=clone(original);changed[key]=original[key]===null?'unexpected':Array.isArray(original[key])?['unexpected']:typeof original[key]==='boolean'?!original[key]:typeof original[key]==='number'?original[key]+1:`${original[key]}_changed`;
  assert.notDeepEqual(changed,original);const m=metadata(true);m.unexpectedFunctions=1;
  reject(()=>current.buildRetainedDataProbe(m),'UNEXPECTEDFUNCTIONS','BUILD_DATA_PROBE');details.identityRejections.push(`${index}:${key}`);
 }
 for(const count of [3,5]){const m=metadata(true);m.functionCount=count;reject(()=>current.buildRetainedDataProbe(m),'PARTIAL_SCHEMA','BUILD_DATA_PROBE');}
 details.passedClaims.push('four exact signature descriptors; extra, missing and changed identities reject');
});

test('V124 body, enabled BEFORE ROW trigger, validated check and non-null varchar attributes are fixed catalog predicates',()=>{
 const sql=current.retainedDbProbeSql;
 assert(sql.includes(`prosrc='${current.EXPECTED_V124_FUNCTION_BODY.replaceAll("'","''")}' AND prosqlbody IS NULL`));
 const predicates=['attnotnull',"atttypid='pg_catalog.varchar'::regtype",'atttypmod=259',"t.tgname='trg_sys_user_secure_password'",'t.tgfoid IN (SELECT oid FROM secure_password_function)',"t.tgenabled='O'",'t.tgtype=23','t.tgattr::text=a.attnum::text','t.tgnargs=0',"t.tgargs=''::bytea",'t.tgqual IS NULL','t.tgoldtable IS NULL','t.tgnewtable IS NULL','t.tgconstraint=0','t.tgconstrrelid=0','t.tgconstrindid=0','NOT t.tgdeferrable','NOT t.tginitdeferred','t.tgparentid=0',"c.conname='ck_sys_user_secure_password'","c.contype='c'",'c.convalidated','c.conislocal','c.coninhcount=0','NOT c.connoinherit','NOT c.condeferrable','NOT c.condeferred','c.conkey=ARRAY[a.attnum]::smallint[]','pg_catalog.pg_get_expr(c.conbin,c.conrelid,false)'];
 for(const predicate of predicates)assert(sql.includes(predicate),predicate);
 assert(sql.includes(`'${current.EXPECTED_V124_CHECK_EXPRESSION.replaceAll("'","''")}'`));
 for(const label of ['body-altered','security-definer','owner-changed','search-path-changed','trigger-disabled','trigger-wrong-column','trigger-wrong-function','trigger-extra','check-unvalidated','check-weakened','column-nullable']) {
  const m=metadata(true);m.securityObjectMismatchCount=1;reject(()=>current.buildRetainedDataProbe(m),'SECURITYOBJECTMISMATCHCOUNT','BUILD_DATA_PROBE');details.securityRejections.push(label);
 }
 for(const predicate of ['jsonb_agg(to_jsonb(p)','jsonb_agg(to_jsonb(t)','jsonb_agg(to_jsonb(k)','a.attnotnull'])assert(sql.includes(predicate));
 details.passedClaims.push('fixed V124 class body and security-object predicates; expanded full catalog binding');
});

test('only sys_user seed version changes; all other 21 seeded table expectations, inventory and 83 zero-business tables remain exact',()=>{
 const oldMeta=metadata(true);delete oldMeta.securityObjectMismatchCount;oldMeta.functionCount=3;
 const oldSeeds=seedsFromSql(frozen.buildRetainedDataProbe(oldMeta).sql),newSeeds=seedsFromSql(complete);
 assert.equal(oldSeeds.length,21);assert.equal(newSeeds.length,21);
 const expected=clone(oldSeeds);for(const row of expected[0]){assert.equal(row.version,0);row.version=1;}
 assert.deepEqual(newSeeds,expected);assert.equal(newSeeds[0].length,3);
 for(const key of ['EXPECTED_TABLES','EXPECTED_SEQUENCES','EXPECTED_SEED_COUNTS','EXPECTED_BUSINESS_TABLES'])assert.deepEqual(current[key],frozen[key]);
 assert.equal(current.EXPECTED_TABLES.length,105);assert.equal(current.EXPECTED_SEQUENCES.length,7);assert.equal(current.EXPECTED_BUSINESS_TABLES.length,83);
 assert.equal(current.EXPECTED_SEED_COUNTS.inv_stock_balance,3);assert.equal(current.EXPECTED_SEED_COUNTS.inv_safety_stock_setting,2);
 for(const table of Object.keys(current.EXPECTED_SEED_COUNTS)){const e=evidence();e.data.seedMismatchCounts[table]=1;reject(()=>current.validateRetainedDbEvidence(e),'SEED_MISMATCH');}
 const extra=evidence();extra.data.seedUsers=4;reject(()=>current.validateRetainedDbEvidence(extra),'DATA_COUNTS');
 for(const key of ['activeSessionUsers','sessionScopes','documentLocks','businessRows','salesOrders','salesOrderLines','accountBackups','sequenceMismatchCount','fixtureUsers']){const e=evidence();e.data[key]=1;reject(()=>current.validateRetainedDbEvidence(e),key.toUpperCase());}
 details.passedClaims.push('sys_user version 1 only; original stock samples, sessions and all business-zero criteria preserved');
});

test('single snapshot credential rows are username-limited, private transport is rejected by pure validator and no credential-derived public fingerprint remains',()=>{
 assert.equal(current.RETAINED_CREDENTIAL_ROWS_KEY,'credentialRows');assert.deepEqual(current.RETAINED_CREDENTIAL_ROW_KEYS,['id','username','passwordHash']);
 assert.deepEqual(current.RETAINED_SEED_USERNAMES,['admin','finance','warehouse']);
 assert.match(complete,/'credentialRows',\(SELECT coalesce\(jsonb_agg\(jsonb_build_object\('id',id::text,'username',username,'passwordHash',password_hash\) ORDER BY username COLLATE "C"\),'\[\]'::jsonb\) FROM public.sys_user WHERE username IN \('admin','warehouse','finance'\)\)/);
 assert(!complete.includes("'seedCredentialMismatchCount'"));assert(!source.includes('SEED_PASSWORD_DIGESTS'));assert(!/md5\(password_hash\)/.test(complete));
 assert.match(complete,/jsonb_agg\(to_jsonb\(t\)-'password_hash'-'active_session_token' ORDER BY \(to_jsonb\(t\)-'password_hash'-'active_session_token'\)::text\)/);
 const e=evidence();e.data.credentialRows=[{id:'synthetic',username:'admin',passwordHash:'PRIVATE_SENTINEL'}];
 const proof=reject(()=>current.validateRetainedDbEvidence(e),'DATA_SHAPE');assert(!JSON.stringify(proof).includes('PRIVATE_SENTINEL'));
 assert(!JSON.stringify(current.validateRetainedDbEvidence(evidence())).includes('credentialRows'));
 details.passedClaims.push('private same-transaction rows; no unknown username credential reads or public credential hash/order dependency');
});

test('real-verifier count contract is 0/3/3 and missing, forged shape or inconsistent counts cannot pass',()=>{
 for(const key of ['seedCredentialFormatValidCount','seedCredentialVerifiedCount'])for(const value of [0,2,4]){const e=evidence();e.data[key]=value;reject(()=>current.validateRetainedDbEvidence(e),'SEED_CREDENTIAL_COUNTS');}
 const mismatch=evidence();mismatch.data.seedCredentialMismatchCount=1;reject(()=>current.validateRetainedDbEvidence(mismatch),'SEEDCREDENTIALMISMATCHCOUNT');
 for(const key of ['seedCredentialMismatchCount','seedCredentialFormatValidCount','seedCredentialVerifiedCount']){const e=evidence();delete e.data[key];reject(()=>current.validateRetainedDbEvidence(e),'DATA_SHAPE');}
 const e=evidence();e.data.seedCredentialVerifiedCount='3';reject(()=>current.validateRetainedDbEvidence(e),'DATA_COUNT');
 const p=current.validateRetainedDbEvidence(evidence());assert.deepEqual([p.seedCredentialMismatchCount,p.seedCredentialFormatValidCount,p.seedCredentialVerifiedCount],[0,3,3]);
 details.passedClaims.push('strict trusted-native result shape and 0/3/3 completed verification counters');
});

test('empty and full seed-only states remain valid, catalog drift and hostile diagnostic input remain fail closed',()=>{
 const empty=metadata();assert.equal(current.buildRetainedDataProbe(empty),null);const ep=current.validateRetainedDbEvidence({metadata:empty,data:null});assert.equal(ep.state,'EMPTY_PRE_FLYWAY');assert.deepEqual([ep.seedCredentialMismatchCount,ep.seedCredentialFormatValidCount,ep.seedCredentialVerifiedCount],[0,0,0]);
 const full=current.validateRetainedDbEvidence(evidence());assert.equal(full.state,'COMPLETE_SEED_ONLY');assert.equal(full.flywayCount,129);assert.equal(full.migrationSeedInventoryBalances,3);assert.equal(full.migrationSeedSafetySettings,2);
 const drift=evidence();drift.data.metadata.catalogFingerprint='d'.repeat(32);reject(()=>current.validateRetainedDbEvidence(drift),'CATALOG_DRIFT');
 let reads=0;const m=metadata(true);Object.defineProperty(m,'securityObjectMismatchCount',{enumerable:true,get(){reads++;throw Error('private sentinel');}});const proof=reject(()=>current.buildRetainedDataProbe(m),'METADATA_SHAPE','BUILD_DATA_PROBE');assert.equal(reads,0);assert.equal(proof.metadata.counts.securityObjectMismatchCount,null);
 assert.equal(current.projectRetainedDbFailure(new Error('RETAINED_DB_SECURITYOBJECTMISMATCHCOUNT')),null);
 for(const sql of [current.retainedDbProbeSql,complete]){assert(sql.startsWith('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;\n'));assert(sql.endsWith('\nCOMMIT;\n'));assert(sql.includes("SET LOCAL search_path = pg_catalog;"));}
 assert(complete.includes('869ed1a2aa8e460c806f87f20d931f91'));assert(complete.includes('02a626b321de4470bc8be14029a14be3'));assert(!complete.includes('d153b44a087f43ae99fce6b434a37607'));
 details.passedClaims.push('EMPTY and COMPLETE valid; repeatable-read structure, run binding, catalog drift and diagnostic trust preserved');
});
