import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {
 FROZEN_JAR_SHA256, EXPECTED_FLYWAY_MANIFEST, EXPECTED_MANIFEST_SHA256,
 EXPECTED_TABLES, EXPECTED_SEQUENCES, EXPECTED_SEED_COUNTS, EXPECTED_BUSINESS_TABLES,
 retainedDbProbeSql, buildRetainedDataProbe, validateRetainedDbEvidence
} from '../stage/scripts/retained-db-contract.mjs';
const clone = value => structuredClone(value);
function metadata(complete=false) {
 return {contractVersion:1,databaseMatches:true,roleMatches:true,readOnly:true,foreignClients:0,preparedTransactions:0,publicSchemaCount:1,unexpectedSchemas:0,temporaryObjects:0,plpgsqlExtensionCount:1,extensionCount:complete?2:1,unexpectedExtensions:0,cryptoExtensionCount:complete?1:0,tableCount:complete?EXPECTED_TABLES.length:0,missingTables:complete?0:EXPECTED_TABLES.length,unexpectedTables:0,unsafeTables:0,sequenceCount:complete?EXPECTED_SEQUENCES.length:0,unexpectedSequences:0,functionCount:complete?3:0,unexpectedFunctions:0,unexpectedTypes:0,otherObjects:0,applicationObjectCount:complete?500:0,flywayPresent:complete,catalogFingerprint:'a'.repeat(32)};
}
function evidence() {
 const m=metadata(true);
 return {metadata:m,data:{contractVersion:1,metadata:clone(m),flywayCount:EXPECTED_FLYWAY_MANIFEST.length,flywayMismatchCount:0,flywayInvalidCount:0,flywayFingerprint:'b'.repeat(32),seedUsers:3,accountSets:1,seedMismatchCounts:Object.fromEntries(Object.keys(EXPECTED_SEED_COUNTS).map(key=>[key,0])),seedCredentialMismatchCount:0,fixtureUsers:0,activeSessionUsers:0,businessRows:0,businessTableCount:EXPECTED_BUSINESS_TABLES.length,salesOrders:0,salesOrderLines:0,sessionScopes:0,documentLocks:0,accountBackups:0,sequenceMismatchCount:0,seedFingerprint:'c'.repeat(32)}};
}
const rejected = (fn,code) => assert.throws(fn,error=>error instanceof Error && error.message===`RETAINED_DB_${code}`);
test('frozen public JAR bytes, 128 exact names and Flyway signed line CRC32',()=>{
 // Read-only ZIP source extraction; no Java, Maven, DB, Docker or private input.
 const script = String.raw`import zipfile,hashlib,json,re,zlib,pathlib
p=pathlib.Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a223-mac-drill-20261009/project/backend/target/jdy-erp-0.0.1-SNAPSHOT.jar')
b=p.read_bytes();z=zipfile.ZipFile(p);rows=[]
for n in z.namelist():
 if '/db/migration/' not in n or not n.endswith('.sql'):continue
 name=n.rsplit('/',1)[1];s=z.read(n).decode('utf-8');c=zlib.crc32(''.join(re.split(r'\r\n|\n|\r',s.removeprefix('\ufeff'))).encode())
 rows.append({'version':re.match(r'V(\d+)__',name)[1],'script':name,'description':name.split('__',1)[1][:-4].replace('_',' '),'checksum':c if c<2**31 else c-2**32,'sourceSha256':hashlib.sha256(s.encode()).hexdigest()})
print(json.dumps({'sha256':hashlib.sha256(b).hexdigest(),'manifest':sorted(rows,key=lambda r:int(r['version']))}))`;
 const run=spawnSync('python3',['-c',script],{encoding:'utf8',maxBuffer:1000000});
 assert.equal(run.status,0,'public migration extraction failed');
 const actual=JSON.parse(run.stdout);
 assert.equal(actual.sha256,FROZEN_JAR_SHA256);assert.deepEqual(actual.manifest,EXPECTED_FLYWAY_MANIFEST);
 assert.equal(actual.manifest.length,128);assert.deepEqual(Array.from({length:131},(_,i)=>String(i+1)).filter(v=>!actual.manifest.some(row=>row.version===v)),['90','91','124']);
 assert.match(EXPECTED_MANIFEST_SHA256,/^[0-9a-f]{64}$/);
});
test('strictly empty schema is the only pre-Flyway allowance',()=>{
 const m=metadata();assert.equal(buildRetainedDataProbe(m),null);
 const result=validateRetainedDbEvidence({metadata:m,data:null});
 assert.equal(result.state,'EMPTY_PRE_FLYWAY');assert.equal(result.seedUsers,0);assert.equal(result.flywayCount,0);
 for(const [key,value] of [['applicationObjectCount',1],['tableCount',1],['sequenceCount',1],['functionCount',1],['extensionCount',2],['cryptoExtensionCount',1],['missingTables',1]]) {const bad=clone(m);bad[key]=value;rejected(()=>buildRetainedDataProbe(bad),'NOT_EMPTY_PRE_FLYWAY');}
 rejected(()=>validateRetainedDbEvidence({metadata:m,data:{}}),'EMPTY_WITH_DATA');
});
test('complete manifest, identities and default account are seed-only, including inventory seeds',()=>{
 const e=evidence(),probe=buildRetainedDataProbe(e.metadata);assert.equal(probe.key,'complete');
 const result=validateRetainedDbEvidence(e);assert.equal(result.state,'COMPLETE_SEED_ONLY');
 assert.equal(result.migrationSeedInventoryBalances,3);assert.equal(result.migrationSeedSafetySettings,2);
 assert.equal(EXPECTED_SEED_COUNTS.inv_stock_balance,3);assert.equal(EXPECTED_SEED_COUNTS.inv_safety_stock_setting,2);
 assert.equal(EXPECTED_SEED_COUNTS.sys_user,3);assert.equal(EXPECTED_SEED_COUNTS.sys_account_set,1);
 assert.equal(EXPECTED_SEED_COUNTS.sys_tenant_managed_table,92);
 assert.equal(EXPECTED_SEED_COUNTS.sys_permission_catalog,80);
 assert.equal(EXPECTED_SEED_COUNTS.sys_permission,132);
 for (const table of ['sales_order','sales_order_line','sys_session_account_scope','doc_edit_lock','sys_account_set_backup','inv_stock_txn','inv_stock_opening','md_import_batch','md_employee','md_financial_account']) assert(EXPECTED_BUSINESS_TABLES.includes(table),table);
 assert.equal(EXPECTED_TABLES.length,105);assert.equal(new Set([...Object.keys(EXPECTED_SEED_COUNTS),...EXPECTED_BUSINESS_TABLES,'flyway_schema_history']).size,EXPECTED_TABLES.length);
});
test('failed, missing, unexpected, changed-checksum and changed-credential records reject',()=>{
 for(const [key,code] of [['flywayMismatchCount','FLYWAYMISMATCHCOUNT'],['flywayInvalidCount','FLYWAYINVALIDCOUNT'],['seedCredentialMismatchCount','SEEDCREDENTIALMISMATCHCOUNT']]) {const e=evidence();e.data[key]=1;rejected(()=>validateRetainedDbEvidence(e),code);}
 for(const key of ['flywayCount','seedUsers','accountSets','businessTableCount']) {const e=evidence();e.data[key]--;rejected(()=>validateRetainedDbEvidence(e),'DATA_COUNTS');}
});
test('foreign client, prepared transaction, schema/object uncertainty and partial migration reject',()=>{
 for(const key of ['foreignClients','preparedTransactions','unexpectedSchemas','temporaryObjects','unexpectedExtensions','unexpectedTables','unsafeTables','unexpectedSequences','unexpectedFunctions','unexpectedTypes','otherObjects']) for(const complete of [false,true]) {const m=metadata(complete);m[key]=1;rejected(()=>buildRetainedDataProbe(m),key.toUpperCase());}
 for(const key of ['missingTables','tableCount','sequenceCount','functionCount','extensionCount','cryptoExtensionCount']) {const m=metadata(true);m[key]++;rejected(()=>buildRetainedDataProbe(m),'PARTIAL_SCHEMA');}
 for(const key of ['databaseMatches','roleMatches','readOnly']) {const m=metadata();m[key]=false;rejected(()=>buildRetainedDataProbe(m),'READ_ONLY_IDENTITY');}
});
test('every seeded table rejects alteration and every runtime-state counter must be zero',()=>{
 for(const key of Object.keys(EXPECTED_SEED_COUNTS)) {const e=evidence();e.data.seedMismatchCounts[key]=1;rejected(()=>validateRetainedDbEvidence(e),'SEED_MISMATCH');}
 for(const key of ['fixtureUsers','activeSessionUsers','businessRows','salesOrders','salesOrderLines','sessionScopes','documentLocks','accountBackups','sequenceMismatchCount']) {const e=evidence();e.data[key]=1;rejected(()=>validateRetainedDbEvidence(e),key.toUpperCase());}
});
test('second transaction must match the entire catalog and recheck clients',()=>{
 const e=evidence();e.data.metadata.catalogFingerprint='d'.repeat(32);rejected(()=>validateRetainedDbEvidence(e),'CATALOG_DRIFT');
 const client=evidence();client.data.metadata.foreignClients=1;rejected(()=>validateRetainedDbEvidence(client),'FOREIGNCLIENTS');
 const missing=evidence();delete missing.data.metadata;rejected(()=>validateRetainedDbEvidence(missing),'DATA_SHAPE');
});
test('unknown keys, unsafe counts, forged schema and extra data never enter SQL or errors',()=>{
 const e=evidence();e.metadata.schema='public; DROP SCHEMA public';rejected(()=>buildRetainedDataProbe(e.metadata),'METADATA_SHAPE');
 for(const value of ['0',null,NaN,Infinity,-1,Number.MAX_SAFE_INTEGER+1]) {const m=metadata();m.tableCount=value;rejected(()=>buildRetainedDataProbe(m),'METADATA_COUNT');}
 for(const shape of [null,[],Object.create(null)]) rejected(()=>buildRetainedDataProbe(shape),'METADATA_SHAPE');
 const extra=evidence();extra.data.secret='do-not-echo';rejected(()=>validateRetainedDbEvidence(extra),'DATA_SHAPE');
 const unknown=evidence();unknown.data.seedMismatchCounts.unregistered_table=0;rejected(()=>validateRetainedDbEvidence(unknown),'SEED_SHAPE');
 const fingerprint=evidence();fingerprint.metadata.catalogFingerprint='do-not-echo';rejected(()=>buildRetainedDataProbe(fingerprint.metadata),'METADATA_CONTRACT');
});
test('all generated SQL is fixed read-only, no secrets/rows in public projections',()=>{
 const complete=buildRetainedDataProbe(metadata(true)).sql;
 for(const sql of [retainedDbProbeSql,complete]) {
  assert(sql.startsWith('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;'));
  assert(sql.endsWith('COMMIT;\n'));assert(sql.includes("SET LOCAL search_path = pg_catalog;"));
  assert(!/\b(?:INSERT INTO|UPDATE public\.|DELETE FROM|ALTER TABLE|DROP TABLE|CREATE TABLE|COPY |pg_terminate_backend|pg_cancel_backend|dblink|pg_read_file|nextval\(|setval\()/.test(sql));
  assert(!sql.includes('{noop}'));assert(sql.includes('pg_catalog.pg_prepared_xacts'));assert(sql.includes('pg_catalog.pg_stat_activity'));
 }
 assert(complete.includes('EXCEPT ALL'));assert(complete.includes('seedCredentialMismatchCount'));
 assert(complete.includes("'metadata',(SELECT value FROM metadata)"));
 assert(complete.includes("'r_a119_normal_02a626b321de4470bc8be14029a14be3'"));
 assert(complete.includes("'r_a119_fault_f6495bc38a034a308e77a39373bbd214'"));
 assert.equal(buildRetainedDataProbe({...metadata(true),catalogFingerprint:'f'.repeat(32)}).sql,complete);
 for(const result of [validateRetainedDbEvidence(evidence()),validateRetainedDbEvidence({metadata:metadata(),data:null})]) {
  assert.deepEqual(Object.keys(result).sort(),['state','flywayCount','seedUsers','accountSets','businessRows','migrationSeedInventoryBalances','migrationSeedSafetySettings','foreignClients','preparedTransactions','catalogFingerprint','manifestSha256','evidenceFingerprint'].sort());
  assert(!/password|token|session|username|select|admin123|warehouse123|finance123/i.test(JSON.stringify(result)));
  assert(Object.isFrozen(result));
 }
 assert.throws(()=>{EXPECTED_FLYWAY_MANIFEST[0].checksum=0;},TypeError);
 assert.throws(()=>{EXPECTED_TABLES.push('unknown');},TypeError);
 const source=readFileSync(new URL('../stage/scripts/retained-db-contract.mjs',import.meta.url),'utf8');
 assert.deepEqual([...source.matchAll(/from ["']([^"']+)["']/g)].map(m=>m[1]),['node:crypto']);
 assert.match(createHash('sha256').update(complete).digest('hex'),/^[0-9a-f]{64}$/);
});
