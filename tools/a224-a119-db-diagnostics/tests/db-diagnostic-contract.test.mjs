import test, {after} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import * as current from '../stage/scripts/retained-db-contract.mjs';
import * as frozen from '../../a224-a119-sql-probe/stage/scripts/retained-db-contract.mjs';

const out='/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a119-db-diagnostics-20261019-0445/evidence/db-diagnostic-detail-01.json';
const sha=value=>createHash('sha256').update(value).digest('hex');
const results={scope:'Synthetic inputs and pure module calls only; no SQL/parser/DB/Docker/auth/private IO',diagnosticCases:[],getterReads:0};
const clone=value=>structuredClone(value);
function metadata(complete=false) {
 return {contractVersion:1,databaseMatches:true,roleMatches:true,readOnly:true,foreignClients:0,preparedTransactions:0,publicSchemaCount:1,unexpectedSchemas:0,temporaryObjects:0,plpgsqlExtensionCount:1,extensionCount:complete?2:1,unexpectedExtensions:0,cryptoExtensionCount:complete?1:0,tableCount:complete?current.EXPECTED_TABLES.length:0,missingTables:complete?0:current.EXPECTED_TABLES.length,unexpectedTables:0,unsafeTables:0,sequenceCount:complete?current.EXPECTED_SEQUENCES.length:0,unexpectedSequences:0,functionCount:complete?3:0,unexpectedFunctions:0,unexpectedTypes:0,otherObjects:0,applicationObjectCount:complete?500:0,flywayPresent:complete,catalogFingerprint:'a'.repeat(32)};
}
function evidence() {
 const m=metadata(true);
 return {metadata:m,data:{contractVersion:1,metadata:clone(m),flywayCount:current.EXPECTED_FLYWAY_MANIFEST.length,flywayMismatchCount:0,flywayInvalidCount:0,flywayFingerprint:'b'.repeat(32),seedUsers:3,accountSets:1,seedMismatchCounts:Object.fromEntries(Object.keys(current.EXPECTED_SEED_COUNTS).map(key=>[key,0])),seedCredentialMismatchCount:0,fixtureUsers:0,activeSessionUsers:0,businessRows:0,businessTableCount:current.EXPECTED_BUSINESS_TABLES.length,salesOrders:0,salesOrderLines:0,sessionScopes:0,documentLocks:0,accountBackups:0,sequenceMismatchCount:0,seedFingerprint:'c'.repeat(32)}};
}
const booleanKeys=['databaseMatches','roleMatches','readOnly','flywayPresent'];
const countKeys=Object.keys(metadata()).filter(key=>!booleanKeys.includes(key)&&key!=='catalogFingerprint');
const allKeys=[...countKeys,...booleanKeys,'catalogFingerprint'];
function caught(action) { let thrown=false,error;try{action();}catch(e){thrown=true;error=e;}assert(thrown,'expected rejection');return error; }
function failure(action,code,stage) {
 const error=caught(action),proof=current.projectRetainedDbFailure(error);
 assert(proof);assert.equal(proof.contractVersion,1);assert.equal(proof.code,`RETAINED_DB_${code}`);assert.equal(proof.stage,stage);
 assert.deepEqual(Object.keys(proof).sort(),['code','contractVersion','metadata','stage']);
 assert.deepEqual(Object.keys(proof.metadata).sort(),['available','booleans','counts','fingerprintValid','invalidFields','missingFields','shapeValid','unknownKeyCount']);
 assert.deepEqual(Object.keys(proof.metadata.counts).sort(),[...countKeys].sort());
 assert.deepEqual(Object.keys(proof.metadata.booleans).sort(),[...booleanKeys].sort());
 for(const value of Object.values(proof.metadata.counts))assert(value===null||Number.isSafeInteger(value)&&value>=0);
 for(const value of Object.values(proof.metadata.booleans))assert(value===null||typeof value==='boolean');
 for(const field of [...proof.metadata.missingFields,...proof.metadata.invalidFields])assert(allKeys.includes(field));
 assert(!JSON.stringify(proof).includes('a'.repeat(32)));
 return {error,proof};
}
after(()=>writeFileSync(out,JSON.stringify(results,null,2)+'\n'));

test('SQL is byte-identical except the new fixture run and all frozen business manifests are unchanged',()=>{
 assert.equal(current.retainedDbProbeSql,frozen.retainedDbProbeSql);
 const complete=current.buildRetainedDataProbe(metadata(true)).sql;
 assert.equal(complete,frozen.buildRetainedDataProbe(metadata(true)).sql.replaceAll('ce9001a5bcd14a4e88e1b2942146a4bd','d153b44a087f43ae99fce6b434a37607'));
 for(const key of ['FROZEN_JAR_SHA256','EXPECTED_FLYWAY_MANIFEST','EXPECTED_MANIFEST_SHA256','EXPECTED_SEED_SHA256','EXPECTED_SEED_COUNTS','EXPECTED_TABLES','EXPECTED_SEQUENCES','EXPECTED_BUSINESS_TABLES'])assert.deepEqual(current[key],frozen[key]);
 const frozenSource=readFileSync(new URL('../../a224-a119-sql-probe/stage/scripts/retained-db-contract.mjs',import.meta.url));
 assert.equal(sha(frozenSource),'d238987835270f58428ca74c7ca7bfe2184c2bb8d6971a3cff2fc8e6c33a89ff');
 results.identity={frozenSourceSha256:sha(frozenSource),currentSourceSha256:sha(readFileSync(new URL('../stage/scripts/retained-db-contract.mjs',import.meta.url))),metadataSqlSha256:sha(current.retainedDbProbeSql),completeSqlSha256:sha(complete),manifestSha256:current.EXPECTED_MANIFEST_SHA256,seedSha256:current.EXPECTED_SEED_SHA256,metadataByteIdentical:true,completeOnlyRunSubstitution:true,oldParserGateRerun:false};
});
test('all 41 existing rejection codes retain their exact identity and fixed validation stage',()=>{
 const cases=[];
 const metaCase=(code,edit,complete=false)=>{const value=metadata(complete);edit(value);cases.push({code,stage:'BUILD_DATA_PROBE',value});};
 metaCase('METADATA_SHAPE',m=>delete m.catalogFingerprint);
 metaCase('METADATA_COUNT',m=>m.tableCount='0');
 metaCase('METADATA_BOOLEAN',m=>m.readOnly='true');
 metaCase('METADATA_CONTRACT',m=>m.contractVersion=2);
 metaCase('READ_ONLY_IDENTITY',m=>m.databaseMatches=false);
 metaCase('PUBLIC_SCHEMA',m=>m.publicSchemaCount=0);
 metaCase('PLPGSQL_EXTENSION',m=>m.plpgsqlExtensionCount=0);
 for(const key of ['foreignClients','preparedTransactions','unexpectedSchemas','temporaryObjects','unexpectedExtensions','unexpectedTables','unsafeTables','unexpectedSequences','unexpectedFunctions','unexpectedTypes','otherObjects'])metaCase(key.toUpperCase(),m=>m[key]=1);
 metaCase('NOT_EMPTY_PRE_FLYWAY',m=>m.applicationObjectCount=1);
 metaCase('PARTIAL_SCHEMA',m=>m.tableCount--,true);
 const dataCase=(code,edit)=>{const value=evidence();edit(value);cases.push({code,stage:'VALIDATE_EVIDENCE',value});};
 dataCase('EVIDENCE_SHAPE',e=>e.extra=true);
 cases.push({code:'EMPTY_WITH_DATA',stage:'VALIDATE_EVIDENCE',value:{metadata:metadata(),data:{}}});
 dataCase('DATA_SHAPE',e=>delete e.data.businessRows);
 dataCase('CATALOG_DRIFT',e=>e.data.metadata.catalogFingerprint='d'.repeat(32));
 dataCase('DATA_COUNT',e=>e.data.flywayCount='128');
 dataCase('DATA_COUNTS',e=>e.data.flywayCount--);
 for(const key of ['flywayMismatchCount','flywayInvalidCount','seedCredentialMismatchCount','fixtureUsers','activeSessionUsers','businessRows','salesOrders','salesOrderLines','sessionScopes','documentLocks','accountBackups','sequenceMismatchCount'])dataCase(key.toUpperCase(),e=>e.data[key]=1);
 dataCase('SEED_SHAPE',e=>e.data.seedMismatchCounts.extra=0);
 dataCase('SEED_MISMATCH',e=>e.data.seedMismatchCounts.sys_user=1);
 dataCase('DATA_FINGERPRINT',e=>e.data.seedFingerprint='bad');
 assert.equal(cases.length,41);assert.equal(new Set(cases.map(c=>c.code)).size,41);
 for(const c of cases) {
  const fn=c.stage==='BUILD_DATA_PROBE'?'buildRetainedDataProbe':'validateRetainedDbEvidence';
  // Known frozen module exceptions only: compatibility comparison, not arbitrary-error projection.
  assert.throws(()=>frozen[fn](clone(c.value)),error=>error instanceof Error&&error.message===`RETAINED_DB_${c.code}`);
  failure(()=>current[fn](c.value),c.code,c.stage);
  results.diagnosticCases.push({code:`RETAINED_DB_${c.code}`,stage:c.stage,frozenRejectsSame:true});
 }
});
test('projector requires private error identity and ignores forged or poisoned error properties',()=>{
 const m=metadata();m.foreignClients=1;
 const {error,proof}=failure(()=>current.buildRetainedDataProbe(m),'FOREIGNCLIENTS','BUILD_DATA_PROBE');
 let reads=0;const getter=()=>{reads++;throw new Error('should never be read');};
 for(const key of ['message','code','stack','toString'])Object.defineProperty(error,key,{get:getter,configurable:true});
 assert.deepEqual(current.projectRetainedDbFailure(error),proof);
 proof.metadata.counts.foreignClients=999;proof.code='FORGED';
 assert.equal(current.projectRetainedDbFailure(error).metadata.counts.foreignClients,1);
 assert.equal(current.projectRetainedDbFailure(error).code,'RETAINED_DB_FOREIGNCLIENTS');
 const hostile=Object.create(null);for(const key of ['message','code','stack','toString'])Object.defineProperty(hostile,key,{get:getter});
 const proxy=new Proxy({}, {get:getter,ownKeys:getter,getPrototypeOf:getter,getOwnPropertyDescriptor:getter});
 for(const forged of [null,undefined,0,'RETAINED_DB_FOREIGNCLIENTS',new Error('RETAINED_DB_FOREIGNCLIENTS'),Object.create(error),hostile,proxy])assert.equal(current.projectRetainedDbFailure(forged),null);
 assert.equal(reads,0);results.errorPropertyReads=reads;
});
test('metadata, evidence, seed and fingerprint getters are never invoked',()=>{
 let reads=0;const getter=()=>{reads++;throw new Error('private getter sentinel');};
 const m=metadata();Object.defineProperty(m,'foreignClients',{get:getter,enumerable:true});
 const p=failure(()=>current.buildRetainedDataProbe(m),'METADATA_SHAPE','BUILD_DATA_PROBE').proof;
 assert.equal(p.metadata.counts.foreignClients,null);assert(p.metadata.invalidFields.includes('foreignClients'));assert.equal(p.metadata.shapeValid,false);
 const e=evidence();Object.defineProperty(e,'metadata',{get:getter,enumerable:true});
 assert.equal(failure(()=>current.validateRetainedDbEvidence(e),'EVIDENCE_SHAPE','VALIDATE_EVIDENCE').proof.metadata.available,false);
 const seed=evidence();Object.defineProperty(seed.data.seedMismatchCounts,'sys_user',{get:getter,enumerable:true});
 failure(()=>current.validateRetainedDbEvidence(seed),'SEED_SHAPE','VALIDATE_EVIDENCE');
 const fingerprint=metadata();fingerprint.catalogFingerprint=Object.defineProperty({},'toString',{get:getter});
 failure(()=>current.buildRetainedDataProbe(fingerprint),'METADATA_CONTRACT','BUILD_DATA_PROBE');
 assert.equal(reads,0);results.getterReads=reads;
});
test('unknown keys only yield counts; fixed typed projection redacts malformed values and fingerprint bytes',()=>{
 let reads=0;const m=metadata();
 Object.defineProperty(m,'UNKNOWN_SECRET_KEY',{enumerable:true,get(){reads++;return 'UNKNOWN_SECRET_VALUE';}});
 m.tableCount='PRIVATE_NON_NUMBER';m.readOnly='PRIVATE_NON_BOOLEAN';delete m.sequenceCount;
 const p=failure(()=>current.buildRetainedDataProbe(m),'METADATA_SHAPE','BUILD_DATA_PROBE').proof;
 assert.equal(p.metadata.unknownKeyCount,1);assert(p.metadata.missingFields.includes('sequenceCount'));
 assert.deepEqual(p.metadata.invalidFields.sort(),['readOnly','tableCount']);
 assert.equal(p.metadata.counts.tableCount,null);assert.equal(p.metadata.counts.sequenceCount,null);assert.equal(p.metadata.booleans.readOnly,null);
 assert.equal(p.metadata.fingerprintValid,true);assert.equal(reads,0);
 assert(!/UNKNOWN_SECRET|PRIVATE_NON|aaaaaaaa/.test(JSON.stringify(p)));
 for(const key of countKeys)for(const value of [-1,NaN,Infinity,Number.MAX_SAFE_INTEGER+1]) {
  const invalid=metadata();invalid[key]=value;
  const projected=failure(()=>current.buildRetainedDataProbe(invalid),'METADATA_COUNT','BUILD_DATA_PROBE').proof;
  assert.equal(projected.metadata.counts[key],null);assert(projected.metadata.invalidFields.includes(key));
 }
 const invalidShape=failure(()=>current.buildRetainedDataProbe([]),'METADATA_SHAPE','BUILD_DATA_PROBE').proof;
 assert.equal(invalidShape.metadata.available,false);assert.equal(invalidShape.metadata.unknownKeyCount,null);
 assert(Object.values(invalidShape.metadata.counts).every(v=>v===null));
 results.metadataProjection={fixedCountKeys:countKeys.length,fixedBooleanKeys:booleanKeys.length,unknownNamesAndValuesExposed:false,fingerprintValueExposed:false};
});
test('inner metadata rejection identifies its own counts and both valid database states remain unchanged',()=>{
 const inner=evidence();inner.data.metadata.foreignClients=1;
 const p=failure(()=>current.validateRetainedDbEvidence(inner),'FOREIGNCLIENTS','VALIDATE_EVIDENCE').proof;
 assert.equal(p.metadata.counts.foreignClients,1);assert.equal(inner.metadata.foreignClients,0);
 const empty={metadata:metadata(),data:null},complete=evidence();
 assert.equal(current.buildRetainedDataProbe(empty.metadata),null);
 assert.deepEqual(current.validateRetainedDbEvidence(empty),frozen.validateRetainedDbEvidence(empty));
 assert.deepEqual(current.validateRetainedDbEvidence(complete),frozen.validateRetainedDbEvidence(complete));
 assert.equal(current.validateRetainedDbEvidence(complete).migrationSeedInventoryBalances,3);
 assert.equal(current.validateRetainedDbEvidence(complete).migrationSeedSafetySettings,2);
 for(const invalid of [['a'.repeat(32)],{}, {toString:'not a function'}]) {
  const m=metadata();m.catalogFingerprint=invalid;
  const p=failure(()=>current.buildRetainedDataProbe(m),'METADATA_CONTRACT','BUILD_DATA_PROBE').proof;
  assert.equal(p.metadata.fingerprintValid,false);
 }
 results.allowedStates=['EMPTY_PRE_FLYWAY','COMPLETE_SEED_ONLY'];
 results.fingerprintHardening='Require the existing contract type (32-character lowercase MD5 string); arrays/objects no longer undergo implicit coercion';
});
