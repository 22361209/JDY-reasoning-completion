import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import * as current from '../stage/scripts/postfailure-state-sql.mjs';
import * as adopted from '../../a224-a119-archive-order/stage/scripts/retained-db-contract.mjs';

const out = '/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a119-postfailure-state-20261019-0636/evidence';
const parserRoot = '/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a119-sql-probe-20261019-0421/parser-runtime';
const sha = value => createHash('sha256').update(value).digest('hex');
const source = readFileSync(new URL('../stage/scripts/postfailure-state-sql.mjs', import.meta.url), 'utf8');
const details = { scope: 'Three new offline contracts only; no actual SQL, resource, private, credential or V20 access', checks: {}, parser: [] };
after(() => {
 details.pins = { moduleSha256: sha(source), testSha256: sha(readFileSync(new URL('./postfailure-state-sql.test.mjs', import.meta.url))), statementSha256: current.postfailureStateSqlSha256, sourcePins: current.postfailureStateSourcePins };
 writeFileSync(`${out}/db-contract-detail-01.json`, JSON.stringify(details, null, 2) + '\n', { flag: 'wx' });
 writeFileSync(`${out}/db-statement-01.sql`, current.postfailureStateSql, { flag: 'wx' });
 writeFileSync(`${out}/db-projection-schema-01.json`, JSON.stringify({ input: current.postfailureStateInputSchema, output: current.postfailureStateSchema }, null, 2) + '\n', { flag: 'wx' });
});
function metadata() { return { contractVersion:1,databaseMatches:true,roleMatches:true,readOnly:true,foreignClients:0,preparedTransactions:0,publicSchemaCount:1,unexpectedSchemas:0,temporaryObjects:0,plpgsqlExtensionCount:1,extensionCount:2,unexpectedExtensions:0,cryptoExtensionCount:1,tableCount:105,missingTables:0,unexpectedTables:0,unsafeTables:0,sequenceCount:7,unexpectedSequences:0,functionCount:4,unexpectedFunctions:0,securityObjectMismatchCount:0,unexpectedTypes:0,otherObjects:0,applicationObjectCount:700,flywayPresent:true,catalogFingerprint:'a'.repeat(32) }; }
test('frozen extraction preserves complete 129 history, catalog security, 21 seed definitions and 83 business tables', () => {
 const pins = current.postfailureStateSourcePins;
 assert.equal(sha(readFileSync(pins.module)), pins.moduleSha256);
 assert.equal(pins.moduleSha256, 'bf31ecb8f3cbb2787d7bf0c1909383baeb55f555a1113ca18e359dcc26231d55');
 assert.equal(sha(adopted.retainedDbProbeSql), pins.metadataSqlSha256);
 const complete = adopted.buildRetainedDataProbe(metadata()).sql;
 assert.equal(sha(complete), pins.completeSqlSha256);
 const embedded = JSON.parse(source.match(/^const baseline = (.*);$/m)[1]);
 const metadataCtes = adopted.retainedDbProbeSql.slice(adopted.retainedDbProbeSql.indexOf('WITH ') + 5, adopted.retainedDbProbeSql.indexOf('\nSELECT value FROM metadata;'));
 const fullCtes = complete.slice(complete.indexOf('WITH ') + 5, complete.indexOf("\nSELECT jsonb_build_object(\n 'contractVersion',1,'metadata'"));
 const seedStart = fullCtes.indexOf(',\nseed_actual_0 AS (') + 2;
 const businessStart = fullCtes.indexOf(',\nbusiness AS (');
 assert.equal(embedded.metadataCtes, metadataCtes);
 assert.equal(embedded.manifestCtes, fullCtes.slice(metadataCtes.length + 2, seedStart - 2));
 assert.equal(embedded.seedCtes, fullCtes.slice(seedStart, businessStart));
 assert.equal(embedded.sequenceClause, complete.match(/'sequenceMismatchCount',([^\n]+),\n/)[1]);
 assert.equal(sha(JSON.stringify(embedded)), pins.extractedConstantsSha256);
 assert.equal(adopted.EXPECTED_FLYWAY_MANIFEST.length, 129);
 assert.equal(pins.manifestSha256, adopted.EXPECTED_MANIFEST_SHA256);
 assert.equal(pins.seedSha256, adopted.EXPECTED_SEED_SHA256);
 assert.equal(pins.jarSha256, adopted.FROZEN_JAR_SHA256);
 assert.deepEqual(embedded.seedKeys, Object.keys(adopted.EXPECTED_SEED_COUNTS));
 assert.deepEqual(embedded.businessTables, adopted.EXPECTED_BUSINESS_TABLES);
 assert.equal(embedded.seedKeys.length, 21); assert.equal(embedded.businessTables.length, 83);
 assert.equal(adopted.EXPECTED_SEED_COUNTS.inv_stock_balance, 3);
 assert.equal(adopted.EXPECTED_SEED_COUNTS.inv_safety_stock_setting, 2);
 const sql = current.postfailureStateSql;
 assert.equal(sha(sql), current.postfailureStateSqlSha256);
 assert(sql.includes(metadataCtes)); assert(sql.includes(embedded.manifestCtes));
 const managed = / WHERE [tu]\.username IN \('admin','warehouse','finance'\)(?=\),\nseed_expected_)/g;
 assert.equal([...sql.matchAll(managed)].length, 3);
 assert(sql.replace(managed, '').includes(embedded.seedCtes));
 assert(sql.includes("'normalOtherCount'")); assert(sql.includes("AND success) IS DISTINCT FROM TRUE"));
 for (const table of embedded.businessTables) assert(sql.includes(`AS table_name,count(*) AS row_count FROM public.${table}`));
 assert.equal((source.match(/^import /gm) || []).length, 2);
 assert(source.startsWith("import { createHash } from 'node:crypto';\nimport { types } from 'node:util';"));
 assert(!source.includes('readFile')); assert(!source.includes('import('));
 assert.equal(sql.includes('credentialRows'), false);
 details.checks.extraction = { exact: true, runtimeSourceDependencies: [], builtinDependencies: ['node:crypto','node:util'], managedSeedSelectors: ['sys_user','sys_user_account_set','sys_user_role'], originalSeedRowsRemainExact: true, migrationCount:129,seedTables:21,businessTables:83,stockBalanceSeeds:3,safetyStockSeeds:2,originalSeedOnlyContractUnchanged:true };
});

function minimum(schema) { if (Object.hasOwn(schema,'const')) return schema.const; if (schema.type==='boolean') return true; if (schema.type==='integer') return schema.minimum; return Object.fromEntries(Object.entries(schema.properties).map(([key,value])=>[key,minimum(value)])); }
function seedFixture() {
 const v=minimum(current.postfailureStateInputSchema);
 Object.assign(v.catalog, metadata()); delete v.catalog.catalogFingerprint; v.catalog.matchesAdoptedCatalog=true;
 v.serverVersionNumber=160014; v.flyway.count=129; v.seed.originalUserCount=3; v.seed.totalUsers=3; v.business.tableCount=83; v.tenants.accountSetCount=1;
 return v;
}
function candidateFixture() {
 const v=seedFixture();Object.assign(v.seed,{totalUsers:5,candidateUserCount:2,distinctCandidateIds:2});
 for (const slot of ['normal','fault']) Object.assign(v.actors[slot],{matchCount:1,publishedIdMatchCount:slot==='normal'?1:0,expectedShapeCount:1,credentialFormatCount:1,roleLinkCount:1,adminRoleCount:1,baseGrantCount:1,grantCount:1});
 v.actors.normal.lastLoginCount=1;v.actors.normal.versionTotal=2;Object.assign(v.audit,{totalCount:2,normalLoginCount:1,normalLogoutCount:1});v.business.allBusinessRows=2;
 return v;
}
const clone = value => structuredClone(value);
function deeplyFrozen(value) { assert(Object.isFrozen(value)); for(const child of Object.values(value)) if(child&&typeof child==='object') deeplyFrozen(child); }
test('finite projection classifies current candidates without adoption or cleanup and rejects hostile JSON without reading getters', () => {
 const seed=seedFixture(),candidate=candidateFixture(),before=JSON.stringify(candidate);
 for (const [raw,expected] of [[seed,'SEED_SHAPE_ONLY'],[candidate,'FAILED_RUN_CANDIDATES_ONLY'],[minimum(current.postfailureStateInputSchema),'UNEXPECTED_STATE']]) {
  const projected=current.projectPostfailureState(raw); assert.equal(projected.classification,expected);assert.equal(projected.diagnosticComplete,true);
  for(const key of ['seedOnlyAcceptance','cleanupAuthorized','faultOwnershipProven','credentialsVerified'])assert.equal(projected[key],false);
  assert.deepEqual(Object.keys(projected),current.postfailureStateSchema.required);deeplyFrozen(projected);assert.notEqual(projected.actors,raw.actors);
 }
 assert.equal(JSON.stringify(candidate),before);
 const paths=['catalog.foreignClients','catalog.preparedTransactions','catalog.unexpectedSchemas','catalog.unexpectedFunctions','catalog.securityObjectMismatchCount','flyway.mismatchCount','flyway.invalidCount','seed.unknownUserCount','seed.unknownRoleLinkCount','seed.unknownGrantCount','seed.tableMismatchCounts.sys_user','seed.tableMismatchCounts.sys_user_role','seed.tableMismatchCounts.sys_user_account_set','seed.tableMismatchCounts.inv_stock_balance','seed.tableMismatchCounts.inv_safety_stock_setting','actors.normal.activeSessionCount','actors.normal.failedLoginTotal','actors.fault.lastLoginCount','actors.fault.lockedCount','activity.sessionScopeCount','activity.documentLockCount','activity.accountBackupCount','business.salesOrderCount','business.salesOrderLineCount','business.downstreamRowCount','business.documentNumberingRowCount','business.otherBusinessRows','audit.normalOtherCount','audit.faultCount','audit.candidateIdentityMismatchCount','audit.unknownActorCount','audit.failedCount','tenants.normalPlannedAccountCount','tenants.faultPlannedSchemaCount','tenants.extraAccountSetCount','sequences.mismatchCount'];
 for(const path of paths){const v=clone(candidate),parts=path.split('.');let item=v;for(const key of parts.slice(0,-1))item=item[key];item[parts.at(-1)]++;assert.equal(current.projectPostfailureState(v).classification,'UNEXPECTED_STATE',path);}
 for(const [path,newValue] of [['catalog.matchesAdoptedCatalog',false],['catalog.tableCount',104],['catalog.functionCount',3],['flyway.count',128],['actors.normal.publishedIdMatchCount',0],['actors.fault.publishedIdMatchCount',1],['actors.normal.adminRoleCount',0],['actors.fault.baseGrantCount',0],['seed.originalUserCount',2]]){const v=clone(candidate),parts=path.split('.');let item=v;for(const key of parts.slice(0,-1))item=item[key];item[parts.at(-1)]=newValue;assert.equal(current.projectPostfailureState(v).classification,'UNEXPECTED_STATE',path);}
 let reads=0;const getters=clone(candidate);Object.defineProperty(getters.seed,'totalUsers',{enumerable:true,get(){reads++;throw Error('SECRET');}});
 assert.throws(()=>current.projectPostfailureState(getters),/^Error: POSTFAILURE_PROJECTION_REFUSED$/);assert.equal(reads,0);
 const poisoned=new Proxy(candidate,{ownKeys(){reads++;throw Error('SECRET');},getPrototypeOf(){reads++;throw Error('SECRET');},get(){reads++;throw Error('SECRET');}});
 assert.throws(()=>current.projectPostfailureState(poisoned),/^Error: POSTFAILURE_PROJECTION_REFUSED$/);assert.equal(reads,0);
 const malformed=[];
 let v=clone(candidate);v.seed.passwordHash='PRIVATE-SENTINEL';malformed.push(v);
 v=clone(candidate);v.seed.totalUsers=NaN;malformed.push(v);
 v=clone(candidate);v.seed.totalUsers=Number.MAX_SAFE_INTEGER+1;malformed.push(v);
 v=clone(candidate);v.seed.totalUsers=-0;malformed.push(v);
 v=clone(candidate);v.seed.totalUsers=undefined;malformed.push(v);
 v=clone(candidate);v.actors=[];malformed.push(v);
 v=clone(candidate);v.seed=v;malformed.push(v);
 v=clone(candidate);Object.setPrototypeOf(v.seed,{polluted:true});malformed.push(v);
 v=clone(candidate);Object.defineProperty(v.seed,'secret',{value:'PRIVATE-SENTINEL'});malformed.push(v);
 v=clone(candidate);v[Symbol('secret')]='PRIVATE-SENTINEL';malformed.push(v);
 v=clone(candidate);v.serverVersionNumber=170000;malformed.push(v);
 for(const raw of malformed)assert.throws(()=>current.projectPostfailureState(raw),/^Error: POSTFAILURE_PROJECTION_REFUSED$/);
 details.checks.projection={syntheticOnly:true,statuses:['SEED_SHAPE_ONLY','FAILED_RUN_CANDIDATES_ONLY','UNEXPECTED_STATE'],unexpectedPerturbations:paths.length+9,malformedCases:malformed.length+2,getterOrProxyTrapReads:reads,inputUnchanged:true,outputDeepFrozen:true,seedOnlyAcceptance:false,cleanupAuthorized:false,faultOwnershipProven:false,credentialsVerified:false};
});

test('pinned PostgreSQL16 parser accepts the single fixed repeatable read read-only diagnostic with no nested writes', () => {
 const provenance=JSON.parse(readFileSync(`${parserRoot}/provenance.json`,'utf8'));
 assert.equal(provenance.commit,'fce106abf41205e5d0db47bea7de44ad1e36f7a5');assert.equal(provenance.postgresVersionNumber,160001);assert.equal(provenance.parserBinarySha256,'eb12945aa2214615b4b6b7e3f9e510be4963ccecbd100d0e3dc14bd028d37d0a');assert.equal(sha(readFileSync(provenance.parserBinary)),provenance.parserBinarySha256);
 const sql=current.postfailureStateSql;
 const r=spawnSync(provenance.parserBinary,[],{input:sql,encoding:'utf8',timeout:15000,maxBuffer:8*1024*1024,env:{PATH:'/usr/bin:/bin',LANG:'C'}});
 assert.equal(r.error,undefined);assert.equal(r.signal,null);assert.equal(r.stderr,'');
 const tree=JSON.parse(r.stdout),record={inputSha256:sha(sql),inputBytes:Buffer.byteLength(sql),exitCode:r.status,postgresVersion:tree.version,accepted:r.status===0};details.parser.push(record);if(tree.error)record.error=tree.error;
 assert.equal(r.status,0);assert.equal(tree.version,160001);
 const statements=tree.stmts.map(s=>s.stmt),kinds=statements.map(s=>Object.keys(s)[0]);assert.deepEqual(kinds,['TransactionStmt','VariableSetStmt','VariableSetStmt','VariableSetStmt','SelectStmt','TransactionStmt']);
 const constant=v=>v.A_Const.sval?.sval??v.A_Const.ival?.ival??0;
 assert.equal(statements[0].TransactionStmt.kind,'TRANS_STMT_BEGIN');assert.deepEqual(Object.fromEntries(statements[0].TransactionStmt.options.map(({DefElem:d})=>[d.defname,constant(d.arg)])),{transaction_isolation:'repeatable read',transaction_read_only:1});
 for(const [i,name,value]of [[1,'search_path','pg_catalog'],[2,'statement_timeout','15s'],[3,'lock_timeout','5s']]){const s=statements[i].VariableSetStmt;assert.equal(s.is_local,true);assert.equal(s.kind,'VAR_SET_VALUE');assert.equal(s.name,name);assert.equal(constant(s.args[0]),value);}
 assert.equal(statements[5].TransactionStmt.kind,'TRANS_STMT_COMMIT');assert.equal(statements[4].SelectStmt.targetList.length,1);
 const allowed=new Set(['count','current_database','current_setting','jsonb_agg','jsonb_array_elements','jsonb_build_array','jsonb_build_object','md5','sum','to_jsonb','pg_catalog.pg_backend_pid','pg_catalog.pg_get_constraintdef','pg_catalog.pg_get_expr']);
 const functions=new Set();let selects=0,ctes=0;
 function walk(v){if(!v||typeof v!=='object')return;if(Array.isArray(v)){v.forEach(walk);return;}for(const[key,item]of Object.entries(v)){if(key.endsWith('Stmt'))assert.equal(key,'SelectStmt');if(key==='SelectStmt'){selects++;assert.equal(item.intoClause,undefined);assert.equal(item.lockingClause,undefined);}if(key==='CommonTableExpr'){ctes++;assert(item.ctequery?.SelectStmt);}if(key==='FuncCall'){const name=item.funcname.map(x=>x.String.sval).join('.');assert(allowed.has(name),name);functions.add(name);}walk(item);}}
 walk(statements[4]);Object.assign(record,{statementKinds:kinds,readOnly:true,repeatableRead:true,selectNodes:selects,cteNodes:ctes,functionNames:[...functions].sort(),nestedWrites:false,parserBinary:provenance.parserBinary,parserBinarySha256:provenance.parserBinarySha256,parserCommit:provenance.commit,actualSqlExecutions:0});
 details.checks.syntax={fixedTransaction:true,singleJsonSelect:true,pinnedParserInvocations:1,actualSqlExecutions:0};
});
