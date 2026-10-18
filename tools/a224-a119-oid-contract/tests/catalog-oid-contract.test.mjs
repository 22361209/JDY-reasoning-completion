import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import * as current from '../stage/scripts/retained-db-contract.mjs';
import * as frozen from '../../a224-a119-java-baseline/stage/scripts/retained-db-contract.mjs';
import {projectCatalogDiagnostic,catalogFunctionSlots,catalogDescriptorFields,catalogDiagnosticSqlSha256} from '../stage/scripts/catalog-diagnostic-sql.mjs';
const out='/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a119-oid-contract-20261019-0535/evidence';
const safeR2='/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a119-oid-contract-20261019-0535/diagnostic-r2/evidence';
const parserRoot='/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a119-sql-probe-20261019-0421/parser-runtime';
const sha=value=>createHash('sha256').update(value).digest('hex');
const provenance=JSON.parse(readFileSync(`${parserRoot}/provenance.json`,'utf8'));
const source=readFileSync(new URL('../stage/scripts/retained-db-contract.mjs',import.meta.url),'utf8');
const oldSource=readFileSync(new URL('../../a224-a119-java-baseline/stage/scripts/retained-db-contract.mjs',import.meta.url),'utf8');
const changes=[['to_jsonb(p.proargtypes::oid[])','to_jsonb(p.proargtypes::oid[]::bigint[])'],["'returnTypeOid',p.prorettype,","'returnTypeOid',p.prorettype::bigint,"],["'allArgumentTypes',p.proallargtypes,","'allArgumentTypes',p.proallargtypes::bigint[],"],["'support',p.prosupport::oid) AS value","'support',p.prosupport::oid::bigint) AS value"]];
const fix=value=>changes.reduce((s,[a,b])=>{assert.equal(s.split(a).length-1,1);return s.replace(a,b);},value);
const newRun=value=>value.replaceAll('869ed1a2aa8e460c806f87f20d931f91','1a0ac9dc2c244acd95130114edc28760');
// Synthetic metadata selects the complete SQL text only. This is not simulated runtime evidence.
function metadata(){return {contractVersion:1,databaseMatches:true,roleMatches:true,readOnly:true,foreignClients:0,preparedTransactions:0,publicSchemaCount:1,unexpectedSchemas:0,temporaryObjects:0,plpgsqlExtensionCount:1,extensionCount:2,unexpectedExtensions:0,cryptoExtensionCount:1,tableCount:105,missingTables:0,unexpectedTables:0,unsafeTables:0,sequenceCount:7,unexpectedSequences:0,functionCount:4,unexpectedFunctions:0,securityObjectMismatchCount:0,unexpectedTypes:0,otherObjects:0,applicationObjectCount:700,flywayPresent:true,catalogFingerprint:'a'.repeat(32)};}
const complete=current.buildRetainedDataProbe(metadata()).sql;
const details={scope:'Pinned accepted R2 public safety projection, exact four-cast source difference, and two offline PG16 AST parses; no actual SQL/resource/private access and no V20 read',claims:[],parser:[]};
after(()=>{
 details.pins={sourceSha256:sha(source),testSha256:sha(readFileSync(new URL('./catalog-oid-contract.test.mjs',import.meta.url))),metadataSqlSha256:sha(current.retainedDbProbeSql),completeSqlSha256:sha(complete),manifestSha256:current.EXPECTED_MANIFEST_SHA256,seedSha256:current.EXPECTED_SEED_SHA256};
 writeFileSync(`${out}/db-oid-detail-02.json`,JSON.stringify(details,null,2)+'\n',{flag:'wx'});
 writeFileSync(`${out}/db-oid-metadata-02.sql`,current.retainedDbProbeSql,{flag:'wx'});
 writeFileSync(`${out}/db-oid-complete-02.sql`,complete,{flag:'wx'});
});

test('accepted real R2 evidence binds PG16.14 and exactly ten raw OID discrepancies across all 88 fields',()=>{
 function pinned(name,expected){const bytes=readFileSync(`${safeR2}/${name}`);assert.equal(sha(bytes),expected);return JSON.parse(bytes);}
 const candidate=pinned('catalog-diagnostic-result.json','1cc28e62f3ac30ce6fa8f0c7c2093c35821d09b0f616118f10100b25e31dd165');
 const execution=pinned('catalog-diagnostic-execution.json','138913e8e607620b8bd07c8ab5d2b2304e3fedf73c65fdb0787695b0b923b7d5');
 const root=pinned('ROOT-DIAGNOSTIC-PROJECTION.json','0363201f8b07174a685a2ca34e0cc5ef6103d8f1543e73287c327ede3091855a');
 const review=pinned('DIAGNOSTIC-ACTUAL-REVIEW.json','dd0206f0e07d7108404702bd01e99951b0b453f098bd46449029e0d3220ee172');
 assert.equal(review.diagnosticAccepted,true);assert.equal(review.openP1,0);assert.equal(review.openP2,0);for(const key of ['businessAccepted','dbTakeoverAccepted','resourceCleanupAccepted','wholeOrdinalAccepted'])assert.equal(review[key],false);
 assert.equal(review.bindings.candidate.sha256,root.candidate.sha256);assert.equal(review.bindings.execution.sha256,root.execution.sha256);assert.equal(review.bindings.rootProjection.sha256,'0363201f8b07174a685a2ca34e0cc5ef6103d8f1543e73287c327ede3091855a');
 assert.equal(candidate.kind,'A119_PG16_CATALOG_DIAGNOSTIC_RESULT');assert.equal(candidate.ok,true);assert.equal(candidate.code,null);assert.equal(candidate.cancelled,false);assert.equal(candidate.acceptanceRequires,'CLOSED_ROOT_LAUNCHER_EXIT_ZERO');assert.equal(candidate.claimConsumed,true);assert.equal(candidate.claimDurable,true);
 for(const key of ['identityBeforeVerified','identityAfterVerified','sameContainerIpVerified'])assert.equal(candidate[key],true);
 assert.equal(candidate.resourcesCreated,0);assert.equal(candidate.cleanupAttempted,false);assert.equal(candidate.statementSha256,catalogDiagnosticSqlSha256);
 assert.equal(execution.runId,candidate.runId);assert.equal(execution.exitCode,0);assert.equal(execution.childWaitCompleted,true);assert.equal(execution.cancelled,false);assert.deepEqual(execution.signals,[]);assert.equal(execution.actualRuns,1);assert.equal(execution.automaticRetry,false);
 assert.equal(execution.binding.freeze.sha256,candidate.freezeSha256);assert.equal(execution.binding.review.sha256,candidate.reviewSha256);
 assert.equal(root.outerLauncherExitCode,0);assert.equal(root.candidate.sha256,'1cc28e62f3ac30ce6fa8f0c7c2093c35821d09b0f616118f10100b25e31dd165');assert.equal(root.execution.sha256,'138913e8e607620b8bd07c8ab5d2b2304e3fedf73c65fdb0787695b0b923b7d5');assert.equal(root.businessAccepted,false);
 assert.equal(candidate.commands.length,7);
 for(const command of candidate.commands){for(const key of ['dispatched','closed','exitObserved'])assert.equal(command[key],true);for(const key of ['timedOut','cancelled','spawnError','ioError','outputExceeded','unrecognizedSqlstate'])assert.equal(command[key],false);assert.equal(command.exitCode,0);assert.equal(command.stderrBytes,0);assert.equal(command.signal,null);assert.deepEqual(command.sqlStates,[]);}
 const projection=projectCatalogDiagnostic(candidate.projection);assert.equal(projection.serverVersionNumber,160014);
 assert.deepEqual(projection.types,root.types);assert.deepEqual(projection.security,root.security);
 for(const probe of Object.values(projection.types))assert.equal(probe.normalizedValueMatches,true);
 assert.deepEqual([projection.types.oidScalar.rawJsonType,projection.types.oidScalar.normalizedJsonType],['string','number']);
 assert.deepEqual([projection.types.oidArray.rawElementJsonType,projection.types.oidArray.normalizedElementJsonType],['string','number']);
 assert.deepEqual([projection.types.maximumOid.rawJsonType,projection.types.maximumOid.normalizedJsonType],['string','number']);
 assert.deepEqual([projection.types.regprocScalar.rawJsonType,projection.types.regprocScalar.normalizedJsonType],['string','number']);
 assert.deepEqual([projection.types.oidNullArray.rawJsonType,projection.types.oidNullArray.normalizedJsonType],['sql-null','sql-null']);
 assert.deepEqual([projection.types.oidEmptyArray.rawJsonType,projection.types.oidEmptyArray.normalizedJsonType],['array','array']);
 let fields=0,rawMismatch=0;const mismatches={};
 for(const slot of catalogFunctionSlots){const f=projection.functions[slot];assert.equal(f.candidateCount,1);assert.equal(f.rawExactMatchCount,0);assert.equal(f.normalizedExactMatchCount,1);assert.deepEqual(Object.keys(f.fields),catalogDescriptorFields);
  const expected=['returnTypeOid','support'];if(['tenantSync','tenantSyncV98'].includes(slot))expected.unshift('argumentTypeOids');
  const actual=Object.entries(f.fields).filter(([,v])=>!v.rawMatches).map(([key])=>key);assert.deepEqual(actual,expected);assert.deepEqual(actual,root.functions[slot].rawMismatches);
  for(const [field,value] of Object.entries(f.fields)){fields++;assert.equal(value.normalizedMatches,true);assert.equal(value.normalizedJsonType,value.expectedJsonType);if(!value.rawMatches)rawMismatch++;if(['returnTypeOid','support'].includes(field)){assert.equal(value.actualJsonType,'string');assert.equal(value.expectedJsonType,'number');}}
  assert.equal(f.fields.allArgumentTypes.actualJsonType,'null');assert.equal(f.fields.allArgumentTypes.normalizedJsonType,'null');mismatches[slot]=actual;
 }
 assert.equal(fields,88);assert.equal(rawMismatch,10);
 assert.deepEqual(projection.security.function,{candidateCount:1,rawExactMatchCount:0,normalizedExactMatchCount:1});
 for(const key of ['column','trigger','check'])assert.deepEqual(projection.security[key],{candidateCount:1,rawExactMatchCount:1,normalizedExactMatchCount:1});
 details.acceptedR2={actualReviewSha256:'dd0206f0e07d7108404702bd01e99951b0b453f098bd46449029e0d3220ee172',diagnosticOnlyAcceptance:true,candidateSha256:root.candidate.sha256,executionSha256:root.execution.sha256,rootProjectionSha256:'0363201f8b07174a685a2ca34e0cc5ef6103d8f1543e73287c327ede3091855a',diagnosticRunId:candidate.runId,serverVersionNumber:projection.serverVersionNumber,closedZeroNoStderrCommands:7,normalizedFieldMatches:fields,rawMismatchCount:rawMismatch,mismatches,security:projection.security};
 details.claims.push('actual accepted R2, not fabricated descriptor fixtures, proves exactly the authorized OID type differences');
});

test('source and both SQL probes differ only by the four casts plus the already authorized new run, preserving every acceptance standard',()=>{
 assert.equal(sha(oldSource),'c54b2da1e5d841773898ee9fe72bace2cdaaca33f04d1899e9274b85f2243a5d');
 assert.equal(sha(newRun(oldSource)),'366aa73e94ca5d52aa127f5ea8c876e729c45dcb4b1d8c93046e27a41e92af3c');
 assert.equal(source,fix(newRun(oldSource)));
 assert.equal(current.retainedDbProbeSql,fix(frozen.retainedDbProbeSql));
 assert.equal(complete,fix(newRun(frozen.buildRetainedDataProbe(metadata()).sql)));
 for(const key of ['FROZEN_JAR_SHA256','EXPECTED_FLYWAY_MANIFEST','EXPECTED_MANIFEST_SHA256','EXPECTED_TABLES','EXPECTED_SEQUENCES','EXPECTED_SEED_COUNTS','EXPECTED_SEED_SHA256','EXPECTED_BUSINESS_TABLES','EXPECTED_FUNCTION_IDENTITIES','EXPECTED_V124_FUNCTION_BODY','EXPECTED_V124_CHECK_EXPRESSION','RETAINED_CREDENTIAL_ROWS_KEY','RETAINED_CREDENTIAL_ROW_KEYS','RETAINED_SEED_USERNAMES'])assert.deepEqual(current[key],frozen[key]);
 assert.equal(current.EXPECTED_FLYWAY_MANIFEST.length,129);assert.equal(current.EXPECTED_TABLES.length,105);assert.equal(Object.keys(current.EXPECTED_SEED_COUNTS).length,21);assert.equal(current.EXPECTED_BUSINESS_TABLES.length,83);assert.equal(current.EXPECTED_SEQUENCES.length,7);assert.equal(current.EXPECTED_SEED_COUNTS.inv_stock_balance,3);assert.equal(current.EXPECTED_SEED_COUNTS.inv_safety_stock_setting,2);
 details.exactDifference={expressionCount:4,changes,newRun:'1a0ac9dc2c244acd95130114edc28760',expectedObjectsAndSeedsUnchanged:true,metadataOnlyFourCasts:true,completeOnlyFourCastsAndRun:true};
 details.claims.push('four exact SQL casts; no weakened V124 body/check/trigger, manifest, seed, credential or business criteria');
});

test('fixed PostgreSQL16 parser accepts the two changed probes once as read-only catalog/seed SELECTs',()=>{
 assert.equal(provenance.commit,'fce106abf41205e5d0db47bea7de44ad1e36f7a5');assert.equal(provenance.postgresVersionNumber,160001);assert.equal(provenance.parserBinarySha256,'eb12945aa2214615b4b6b7e3f9e510be4963ccecbd100d0e3dc14bd028d37d0a');assert.equal(sha(readFileSync(provenance.parserBinary)),provenance.parserBinarySha256);
 const allowed=new Set(['count','current_database','current_setting','jsonb_agg','jsonb_array_elements','jsonb_build_array','jsonb_build_object','md5','sum','to_jsonb','pg_catalog.pg_backend_pid','pg_catalog.pg_get_constraintdef','pg_catalog.pg_get_expr']);
 for(const [label,sql] of [['metadata',current.retainedDbProbeSql],['complete',complete]]){
  const r=spawnSync(provenance.parserBinary,[],{input:sql,encoding:'utf8',timeout:15000,maxBuffer:8*1024*1024,env:{PATH:'/usr/bin:/bin',LANG:'C'}});assert.equal(r.error,undefined);assert.equal(r.signal,null);assert.equal(r.stderr,'');
  const tree=JSON.parse(r.stdout),record={label,inputSha256:sha(sql),inputBytes:Buffer.byteLength(sql),exitCode:r.status,postgresVersion:tree.version,accepted:r.status===0};details.parser.push(record);if(tree.error)record.error=tree.error;
  assert.equal(r.status,0);assert.equal(tree.version,160001);const statements=tree.stmts.map(s=>s.stmt),kinds=statements.map(s=>Object.keys(s)[0]);assert.deepEqual(kinds,['TransactionStmt','VariableSetStmt','VariableSetStmt','VariableSetStmt','SelectStmt','TransactionStmt']);
  const constant=v=>v.A_Const.sval?.sval??v.A_Const.ival?.ival??0;
  assert.equal(statements[0].TransactionStmt.kind,'TRANS_STMT_BEGIN');assert.deepEqual(Object.fromEntries(statements[0].TransactionStmt.options.map(({DefElem:d})=>[d.defname,constant(d.arg)])),{transaction_isolation:'repeatable read',transaction_read_only:1});
  for(const [i,name,value] of [[1,'search_path','pg_catalog'],[2,'statement_timeout','15s'],[3,'lock_timeout','5s']]){const s=statements[i].VariableSetStmt;assert.equal(s.is_local,true);assert.equal(s.kind,'VAR_SET_VALUE');assert.equal(s.name,name);assert.equal(constant(s.args[0]),value);}
  assert.equal(statements[5].TransactionStmt.kind,'TRANS_STMT_COMMIT');assert.equal(statements[4].SelectStmt.targetList.length,1);
  const functions=new Set();let selects=0,ctes=0;
  function walk(v){if(!v||typeof v!=='object')return;if(Array.isArray(v)){v.forEach(walk);return;}for(const [key,item] of Object.entries(v)){if(key.endsWith('Stmt'))assert.equal(key,'SelectStmt');if(key==='SelectStmt'){selects++;assert.equal(item.intoClause,undefined);assert.equal(item.lockingClause,undefined);}if(key==='CommonTableExpr'){ctes++;assert(item.ctequery?.SelectStmt);}if(key==='FuncCall'){const name=item.funcname.map(x=>x.String.sval).join('.');assert(allowed.has(name),name);functions.add(name);}walk(item);}}walk(statements[4]);
  Object.assign(record,{statementKinds:kinds,readOnly:true,repeatableRead:true,selectNodes:selects,cteNodes:ctes,functionNames:[...functions].sort(),nestedWrites:false});
 }
 details.claims.push('new metadata and complete SQL each parsed once by pinned PG16 parser; no actual SQL execution');
});
