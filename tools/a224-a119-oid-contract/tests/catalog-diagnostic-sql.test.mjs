import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import * as diagnostic from '../stage/scripts/catalog-diagnostic-sql.mjs';
import * as frozen from '../../a224-a119-java-baseline/stage/scripts/retained-db-contract.mjs';
const out='/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a119-oid-contract-20261019-0535/evidence';
const attempt=process.env.CATALOG_SQL_GATE_SUFFIX??'01';
assert(/^(01|02)$/.test(attempt));
const parserRoot='/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a119-sql-probe-20261019-0421/parser-runtime';
const provenance=JSON.parse(readFileSync(`${parserRoot}/provenance.json`,'utf8'));
const sha=value=>createHash('sha256').update(value).digest('hex');
const source=readFileSync(new URL('../stage/scripts/catalog-diagnostic-sql.mjs',import.meta.url),'utf8');
const results={scope:'Public source pins, synthetic projection shape and one offline PostgreSQL16 grammar/AST parse only; no SQL execution or resource/private access',claims:[]};
function fixture(schema) {
 if(Object.hasOwn(schema,'const'))return schema.const;
 if(schema.type==='integer')return schema.minimum;
 if(schema.type==='boolean')return false;
 if(schema.type==='string')return schema.enum[0];
 return Object.fromEntries(Object.entries(schema.properties).map(([k,v])=>[k,fixture(v)]));
}
function rejected(value) {assert.throws(()=>diagnostic.projectCatalogDiagnostic(value),{message:'CATALOG_DIAGNOSTIC_SCHEMA_REJECTED'});}
after(()=>{
 results.pins={sourceSha256:sha(source),testSha256:sha(readFileSync(new URL('./catalog-diagnostic-sql.test.mjs',import.meta.url))),sqlSha256:diagnostic.catalogDiagnosticSqlSha256,schemaSha256:sha(JSON.stringify(diagnostic.catalogDiagnosticSchema)),frozenSourcePins:diagnostic.catalogDiagnosticSourcePins};
 writeFileSync(`${out}/catalog-sql-detail-${attempt}.json`,JSON.stringify(results,null,2)+'\n',{flag:'wx'});
 if(attempt==='01')writeFileSync(`${out}/catalog-sql-expanded-01.sql`,diagnostic.catalogDiagnosticSql,{flag:'wx'});
 if(attempt==='01')writeFileSync(`${out}/catalog-sql-schema-01.json`,JSON.stringify(diagnostic.catalogDiagnosticSchema,null,2)+'\n',{flag:'wx'});
});

test('diagnostic reuses pinned immutable CTEs and independently binds V124 trigger while exposing only fixed projection keys',()=>{
 assert.equal(sha(readFileSync(new URL('../../a224-a119-java-baseline/stage/scripts/retained-db-contract.mjs',import.meta.url))),diagnostic.catalogDiagnosticSourcePins.moduleSha256);
 assert.equal(sha(frozen.retainedDbProbeSql),diagnostic.catalogDiagnosticSourcePins.metadataSqlSha256);
 const fixed=frozen.retainedDbProbeSql.slice(frozen.retainedDbProbeSql.indexOf('WITH '),frozen.retainedDbProbeSql.lastIndexOf('\nSELECT value FROM metadata;'));
 assert(diagnostic.catalogDiagnosticSql.includes(fixed+',\nnormalized_functions AS'));
 assert(!source.includes("from 'node:fs'"));assert(!source.includes('readFileSync'));
 assert(!source.includes("from './retained-db-contract"));assert(!source.includes("from '../retained-db-contract"));
 assert.deepEqual(diagnostic.catalogDescriptorFields,Object.keys(frozen.EXPECTED_FUNCTION_IDENTITIES[0]));assert.equal(diagnostic.catalogDescriptorFields.length,22);
 assert.equal(diagnostic.catalogFunctionSlots.length,4);assert.equal(diagnostic.catalogTypeProbes.length,6);
 const appended=diagnostic.catalogDiagnosticSql.slice(diagnostic.catalogDiagnosticSql.indexOf(',\nnormalized_functions AS'));
 assert(appended.includes("t.tgfoid IN (SELECT oid FROM function_descriptors WHERE proname='jdy_require_secure_user_password' AND value->'argumentCount'='0'::jsonb)"));
 assert(!appended.includes('FROM secure_password_function'));
 for(const expression of ['p.proargtypes::oid[]::bigint[]','p.prorettype::bigint','p.proallargtypes::bigint[]','p.prosupport::oid::bigint','4294967295::oid::bigint','0::regproc::oid::bigint',"current_setting('server_version_num')::int"])assert(appended.includes(expression));
 const finalSelect=appended.slice(appended.lastIndexOf('\nSELECT jsonb_build_object('));
 for(const forbidden of ['prosrc','password_hash','credentialRows','proname'])assert(!finalSelect.includes(forbidden));
 assert.deepEqual(diagnostic.catalogDiagnosticSchema.required,['contractVersion','serverVersionNumber','types','functions','security']);
 results.claims.push('frozen CTE bytes and source/SQL pins; numeric casts, max OID, independent trigger lookup and fixed safe schema');
});

test('projector accepts negative diagnostic facts but rejects extra keys, unsafe types, getters and non-PG16 versions without disclosure',()=>{
 const base=fixture(diagnostic.catalogDiagnosticSchema);base.serverVersionNumber=160001;
 const projected=diagnostic.projectCatalogDiagnostic(base);assert.deepEqual(projected,base);assert.notEqual(projected,base);
 base.types.oidScalar.rawJsonType='string';assert.equal(projected.types.oidScalar.rawJsonType,'missing');
 for(const version of [160000,160001,169999]){const x=structuredClone(base);x.serverVersionNumber=version;assert.equal(diagnostic.projectCatalogDiagnostic(x).serverVersionNumber,version);}
 for(const version of [159999,170000,'160001',null,NaN]){const x=structuredClone(base);x.serverVersionNumber=version;rejected(x);}
 for(const path of [['extra'],['types','extra'],['functions','extra'],['functions','productSnapshot','fields','extra'],['security','extra']]){
  const x=structuredClone(base);let at=x;for(const k of path.slice(0,-1))at=at[k];at[path.at(-1)]='PRIVATE_SENTINEL';rejected(x);
 }
 for(const value of [-1,1.5,Number.MAX_SAFE_INTEGER+1,'0',null,{},[]]){const x=structuredClone(base);x.security.function.candidateCount=value;rejected(x);}
 for(const value of ['secret','NUMBER',0,null,{},[]]){const x=structuredClone(base);x.types.oidScalar.rawJsonType=value;rejected(x);}
 const badExpected=structuredClone(base);badExpected.functions.passwordGuard.fields.support.expectedJsonType='string';rejected(badExpected);
 let reads=0;const getter=()=>{reads++;throw Error('PRIVATE_SENTINEL');};
 const top=structuredClone(base);Object.defineProperty(top,'PRIVATE_KEY',{enumerable:true,get:getter});rejected(top);
 const nested=structuredClone(base);Object.defineProperty(nested.functions.passwordGuard.fields.support,'rawMatches',{enumerable:true,get:getter});rejected(nested);
 assert.equal(reads,0);
 for(const x of [null,[],Object.create(base),'raw SQL error'])rejected(x);
 const facts=structuredClone(base);facts.functions.passwordGuard.candidateCount=2;facts.functions.passwordGuard.fields.support.actualJsonType='mixed';facts.functions.passwordGuard.fields.support.normalizedMatches=false;
 assert.deepEqual(diagnostic.projectCatalogDiagnostic(facts),facts);
 results.projector={getterReads:reads,negativeFactsRemainDiagnostic:true,unknownNamesOrValuesExposed:false,pg16VersionRange:[160000,169999]};results.claims.push('detached descriptor-only projection, fixed fields/types/counts and PG16 version boundary');
});

test('pinned PostgreSQL16 parser accepts exactly one read-only catalog SELECT without nested writes, row locks or application-table reads',()=>{
 assert.equal(provenance.commit,'fce106abf41205e5d0db47bea7de44ad1e36f7a5');assert.equal(provenance.postgresVersionNumber,160001);
 assert.equal(provenance.parserBinarySha256,'eb12945aa2214615b4b6b7e3f9e510be4963ccecbd100d0e3dc14bd028d37d0a');assert.equal(sha(readFileSync(provenance.parserBinary)),provenance.parserBinarySha256);
 const p=spawnSync(provenance.parserBinary,[],{input:diagnostic.catalogDiagnosticSql,encoding:'utf8',timeout:15000,maxBuffer:8*1024*1024,env:{PATH:'/usr/bin:/bin',LANG:'C'}});
 assert.equal(p.error,undefined);assert.equal(p.signal,null);assert.equal(p.stderr,'');
 const tree=JSON.parse(p.stdout);results.parser={binary:provenance.parserBinary,binarySha256:provenance.parserBinarySha256,inputSha256:sha(diagnostic.catalogDiagnosticSql),exitCode:p.status,postgresVersion:tree.version,accepted:p.status===0};
 if(tree.error)results.parser.error=tree.error;
 assert.equal(p.status,0);assert.equal(tree.version,160001);
 const statements=tree.stmts.map(s=>s.stmt);const kinds=statements.map(s=>Object.keys(s)[0]);
 assert.deepEqual(kinds,['TransactionStmt','VariableSetStmt','VariableSetStmt','VariableSetStmt','SelectStmt','TransactionStmt']);
 const constant=v=>v.A_Const.sval?.sval??v.A_Const.ival?.ival??0;
 assert.equal(statements[0].TransactionStmt.kind,'TRANS_STMT_BEGIN');
 assert.deepEqual(Object.fromEntries(statements[0].TransactionStmt.options.map(({DefElem:d})=>[d.defname,constant(d.arg)])),{transaction_isolation:'repeatable read',transaction_read_only:1});
 for(const [i,name,value] of [[1,'search_path','pg_catalog'],[2,'statement_timeout','15s'],[3,'lock_timeout','5s']]){const s=statements[i].VariableSetStmt;assert.equal(s.is_local,true);assert.equal(s.kind,'VAR_SET_VALUE');assert.equal(s.name,name);assert.equal(constant(s.args[0]),value);}
 assert.equal(statements[5].TransactionStmt.kind,'TRANS_STMT_COMMIT');assert.equal(statements[4].SelectStmt.targetList.length,1);
 const allowed=new Set(['count','current_database','current_setting','jsonb_agg','jsonb_array_elements','jsonb_build_array','jsonb_build_object','jsonb_object_agg','jsonb_typeof','md5','min','sum','to_jsonb','pg_catalog.pg_backend_pid','pg_catalog.pg_get_constraintdef','pg_catalog.pg_get_expr']);
 const functions=new Set(),ctes=new Set(),relations=[];let selects=0;
 function walk(v){if(!v||typeof v!=='object')return;if(Array.isArray(v)){v.forEach(walk);return;}for(const [key,item] of Object.entries(v)){
  if(key.endsWith('Stmt'))assert.equal(key,'SelectStmt');
  if(key==='SelectStmt'){selects++;assert.equal(item.intoClause,undefined);assert.equal(item.lockingClause,undefined);}
  if(key==='CommonTableExpr'){assert(item.ctequery?.SelectStmt);ctes.add(item.ctename);}
  if(key==='FuncCall'){const name=item.funcname.map(x=>x.String.sval).join('.');assert(allowed.has(name),name);functions.add(name);}
  if(key==='RangeVar')relations.push(item);
  walk(item);
 }}walk(statements[4]);
 for(const r of relations){if(r.schemaname)assert.equal(r.schemaname,'pg_catalog');else assert(ctes.has(r.relname),`non-CTE unqualified relation ${r.relname}`);}
 Object.assign(results.parser,{statementKinds:kinds,readOnly:true,repeatableRead:true,singleResultColumn:true,selectNodes:selects,cteNodes:ctes.size,functionNames:[...functions].sort(),applicationTableReads:false,nestedWrites:false});
 results.claims.push('one real offline PG16 AST parse; only catalog relations, built-in read functions and read-only transaction');
});
