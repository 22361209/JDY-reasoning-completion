import {createHash} from 'node:crypto';
import * as frozen from '../../../a224-a119-java-baseline/stage/scripts/retained-db-contract.mjs';

const sha = value => createHash('sha256').update(value).digest('hex');
const freeze = value => { if (value && typeof value === 'object') { for (const child of Object.values(value)) freeze(child); Object.freeze(value); } return value; };
const literal = value => `'${String(value).replaceAll("'", "''")}'`;
export const catalogDiagnosticSourcePins = freeze({
  module:'tools/a224-a119-java-baseline/stage/scripts/retained-db-contract.mjs',
  moduleSha256:'c54b2da1e5d841773898ee9fe72bace2cdaaca33f04d1899e9274b85f2243a5d',
  metadataSqlSha256:'feb27a3fc2598f8b6ca7f87f75e6f18dd4ffa3c53432cd503030cd18d581f5a5'
});
// An external reviewed launcher verifies exact source/tool pins before Node loads this module; this module performs no IO.
if (sha(frozen.retainedDbProbeSql)!==catalogDiagnosticSourcePins.metadataSqlSha256) throw new Error('CATALOG_DIAGNOSTIC_SOURCE_PIN_REJECTED');
const prefix="BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;\nSET LOCAL search_path = pg_catalog;\nSET LOCAL statement_timeout = '15s';\nSET LOCAL lock_timeout = '5s';\n";
const suffix='\nSELECT value FROM metadata;\nCOMMIT;\n';
if (!frozen.retainedDbProbeSql.startsWith(prefix+'WITH ') || !frozen.retainedDbProbeSql.endsWith(suffix)) throw new Error('CATALOG_DIAGNOSTIC_SOURCE_SHAPE_REJECTED');
// Reuse the exact immutable CTE bytes, including the old raw JSON descriptors.
// No import or read of this package's future retained-db-contract is permitted.
const frozenCtes=frozen.retainedDbProbeSql.slice(prefix.length,-suffix.length);
export const catalogFunctionSlots=Object.freeze(['productSnapshot','tenantSync','tenantSyncV98','passwordGuard']);
export const catalogDescriptorFields=Object.freeze(Object.keys(frozen.EXPECTED_FUNCTION_IDENTITIES[0]));
export const catalogTypeProbes=Object.freeze(['oidScalar','oidArray','oidEmptyArray','oidNullArray','regprocScalar','maximumOid']);
export const catalogSecurityComponents=Object.freeze(['function','column','trigger','check']);
export const catalogJsonTypes=Object.freeze(['missing','mixed','sql-null','null','boolean','number','string','array','object']);
const expectedSlots=catalogFunctionSlots.map((slot,i)=>`(${literal(slot)},${literal(JSON.stringify(frozen.EXPECTED_FUNCTION_IDENTITIES[i]))}::jsonb)`).join(',');
const expectedFields=catalogDescriptorFields.map(field=>`(${literal(field)})`).join(',');
const guardExpected=literal(JSON.stringify(frozen.EXPECTED_FUNCTION_IDENTITIES[3]))+'::jsonb';
const typeValue=(raw,normalized,expected,array=false)=>`jsonb_build_object(
 'rawJsonType',coalesce(jsonb_typeof(${raw}),'sql-null'),
 'rawElementJsonType',${array?`coalesce(jsonb_typeof((${raw})->0),'missing')`:"'missing'"},
 'normalizedJsonType',coalesce(jsonb_typeof(${normalized}),'sql-null'),
 'normalizedElementJsonType',${array?`coalesce(jsonb_typeof((${normalized})->0),'missing')`:"'missing'"},
 'normalizedValueMatches',(${normalized}) IS NOT DISTINCT FROM (${expected}))`;
const typeProjection=`jsonb_build_object(
 'oidScalar',${typeValue('to_jsonb(23::oid)','to_jsonb(23::oid::bigint)',"'23'::jsonb")},
 'oidArray',${typeValue("to_jsonb(ARRAY[25,16]::oid[])","to_jsonb(ARRAY[25,16]::oid[]::bigint[])","'[25,16]'::jsonb",true)},
 'oidEmptyArray',${typeValue("to_jsonb(ARRAY[]::oid[])","to_jsonb(ARRAY[]::oid[]::bigint[])","'[]'::jsonb",true)},
 'oidNullArray',${typeValue('to_jsonb(NULL::oid[])','to_jsonb(NULL::oid[]::bigint[])','NULL::jsonb',true)},
 'regprocScalar',${typeValue('to_jsonb(0::regproc)','to_jsonb(0::regproc::oid::bigint)',"'0'::jsonb")},
 'maximumOid',${typeValue('to_jsonb(4294967295::oid)','to_jsonb(4294967295::oid::bigint)',"'4294967295'::jsonb")})`;
const triggerExact=`t.tgname='trg_sys_user_secure_password'
 AND t.tgfoid IN (SELECT oid FROM function_descriptors WHERE proname='jdy_require_secure_user_password' AND value->'argumentCount'='0'::jsonb)
 AND NOT t.tgisinternal AND t.tgenabled='O' AND t.tgtype=23 AND t.tgattr::text=a.attnum::text
 AND t.tgnargs=0 AND t.tgargs=''::bytea AND t.tgqual IS NULL AND t.tgoldtable IS NULL AND t.tgnewtable IS NULL
 AND t.tgconstraint=0 AND t.tgconstrrelid=0 AND t.tgconstrindid=0 AND NOT t.tgdeferrable AND NOT t.tginitdeferred AND t.tgparentid=0
 AND (SELECT count(*) FROM pg_catalog.pg_trigger x JOIN secure_user_table r2 ON r2.oid=x.tgrelid WHERE NOT x.tgisinternal)=1`;
const checkExact=`c.contype='c' AND c.convalidated AND c.conislocal AND c.coninhcount=0
 AND NOT c.connoinherit AND NOT c.condeferrable AND NOT c.condeferred AND c.conkey=ARRAY[a.attnum]::smallint[]
 AND pg_catalog.pg_get_expr(c.conbin,c.conrelid,false)=${literal(frozen.EXPECTED_V124_CHECK_EXPRESSION)}`;
const guardBody=`prosrc=${literal(frozen.EXPECTED_V124_FUNCTION_BODY)} AND prosqlbody IS NULL`;
export const catalogDiagnosticSql=`${prefix}${frozenCtes},
normalized_functions AS (SELECT f.*,f.value || jsonb_build_object(
 'argumentTypeOids',to_jsonb(p.proargtypes::oid[]::bigint[]),'returnTypeOid',p.prorettype::bigint,
 'allArgumentTypes',p.proallargtypes::bigint[],'support',p.prosupport::oid::bigint) AS normalized_value
 FROM function_descriptors f JOIN public_functions p ON p.oid=f.oid),
diagnostic_slots(slot,expected) AS (VALUES ${expectedSlots}),
diagnostic_fields(field) AS (VALUES ${expectedFields}),
diagnostic_function_fields AS (SELECT s.slot,k.field,jsonb_build_object(
 'rawMatches',count(p.oid)=1 AND count(p.oid) FILTER (WHERE p.value->k.field=s.expected->k.field)=1,
 'actualJsonType',CASE WHEN count(p.oid)=0 THEN 'missing' WHEN count(DISTINCT jsonb_typeof(p.value->k.field))=1 THEN min(jsonb_typeof(p.value->k.field)) ELSE 'mixed' END,
 'expectedJsonType',jsonb_typeof(s.expected->k.field),
 'normalizedMatches',count(p.oid)=1 AND count(p.oid) FILTER (WHERE p.normalized_value->k.field=s.expected->k.field)=1,
 'normalizedJsonType',CASE WHEN count(p.oid)=0 THEN 'missing' WHEN count(DISTINCT jsonb_typeof(p.normalized_value->k.field))=1 THEN min(jsonb_typeof(p.normalized_value->k.field)) ELSE 'mixed' END) AS value
 FROM diagnostic_slots s CROSS JOIN diagnostic_fields k LEFT JOIN normalized_functions p ON p.proname=s.expected->>'name'
 GROUP BY s.slot,k.field,s.expected),
diagnostic_function_summary AS (SELECT s.slot,jsonb_build_object(
 'candidateCount',count(p.oid),'rawExactMatchCount',count(p.oid) FILTER (WHERE p.value=s.expected),
 'normalizedExactMatchCount',count(p.oid) FILTER (WHERE p.normalized_value=s.expected),
 'fields',(SELECT jsonb_object_agg(f.field,f.value ORDER BY f.field) FROM diagnostic_function_fields f WHERE f.slot=s.slot)) AS value
 FROM diagnostic_slots s LEFT JOIN normalized_functions p ON p.proname=s.expected->>'name' GROUP BY s.slot,s.expected),
diagnostic_security AS (
 SELECT 'function'::text AS component,count(*) AS candidate_count,
 count(*) FILTER (WHERE value=${guardExpected} AND ${guardBody}) AS raw_match_count,
 count(*) FILTER (WHERE normalized_value=${guardExpected} AND ${guardBody}) AS normalized_match_count
 FROM normalized_functions WHERE proname='jdy_require_secure_user_password'
 UNION ALL
 SELECT 'column',count(*),count(*) FILTER (WHERE attnotnull AND atttypid='pg_catalog.varchar'::regtype AND atttypmod=259),count(*) FILTER (WHERE attnotnull AND atttypid='pg_catalog.varchar'::regtype AND atttypmod=259) FROM secure_password_column
 UNION ALL
 SELECT 'trigger',count(*),count(*) FILTER (WHERE ${triggerExact}),count(*) FILTER (WHERE ${triggerExact})
 FROM pg_catalog.pg_trigger t JOIN secure_user_table r ON r.oid=t.tgrelid JOIN secure_password_column a ON a.attrelid=t.tgrelid WHERE t.tgname='trg_sys_user_secure_password'
 UNION ALL
 SELECT 'check',count(*),count(*) FILTER (WHERE ${checkExact}),count(*) FILTER (WHERE ${checkExact})
 FROM pg_catalog.pg_constraint c JOIN secure_user_table r ON r.oid=c.conrelid JOIN secure_password_column a ON a.attrelid=c.conrelid WHERE c.conname='ck_sys_user_secure_password'
)
SELECT jsonb_build_object(
 'contractVersion',1,'serverVersionNumber',current_setting('server_version_num')::int,
 'types',${typeProjection},
 'functions',(SELECT jsonb_object_agg(slot,value ORDER BY slot) FROM diagnostic_function_summary),
 'security',(SELECT jsonb_object_agg(component,jsonb_build_object('candidateCount',candidate_count,'rawExactMatchCount',raw_match_count,'normalizedExactMatchCount',normalized_match_count) ORDER BY component) FROM diagnostic_security)
);
COMMIT;
`;
export const catalogDiagnosticSqlSha256=sha(catalogDiagnosticSql);

const count={type:'integer',minimum:0,maximum:Number.MAX_SAFE_INTEGER};
const bool={type:'boolean'};
const jsonType={type:'string',enum:[...catalogJsonTypes]};
const object=properties=>({type:'object',properties,required:Object.keys(properties),additionalProperties:false});
const counts={candidateCount:count,rawExactMatchCount:count,normalizedExactMatchCount:count};
const typeSchema=object({rawJsonType:jsonType,rawElementJsonType:jsonType,normalizedJsonType:jsonType,normalizedElementJsonType:jsonType,normalizedValueMatches:bool});
const jsonTypeOf=value=>value===null?'null':Array.isArray(value)?'array':typeof value;
export const catalogDiagnosticSchema=freeze({$schema:'https://json-schema.org/draft/2020-12/schema',...object({
 contractVersion:{const:1},serverVersionNumber:{type:'integer',minimum:160000,maximum:169999},
 types:object(Object.fromEntries(catalogTypeProbes.map(key=>[key,typeSchema]))),
 functions:object(Object.fromEntries(catalogFunctionSlots.map((slot,i)=>[slot,object({...counts,
  fields:object(Object.fromEntries(catalogDescriptorFields.map(field=>[field,object({rawMatches:bool,actualJsonType:jsonType,expectedJsonType:{const:jsonTypeOf(frozen.EXPECTED_FUNCTION_IDENTITIES[i][field])},normalizedMatches:bool,normalizedJsonType:jsonType})])))})]))),
 security:object(Object.fromEntries(catalogSecurityComponents.map(key=>[key,object(counts)])))
})});
// This projector reports mismatches; it does not turn a diagnostic into acceptance.
// It constructs a detached safe object only from own data descriptors and fixed keys.
export function projectCatalogDiagnostic(value) {
 const reject=()=>{throw new Error('CATALOG_DIAGNOSTIC_SCHEMA_REJECTED');};
 function walk(input,schema) {
  if (Object.hasOwn(schema,'const')) {if (input!==schema.const)reject();return input;}
  if (schema.type==='integer') {if(!Number.isSafeInteger(input)||input<schema.minimum||input>schema.maximum)reject();return input;}
  if (schema.type==='boolean') {if(typeof input!=='boolean')reject();return input;}
  if (schema.type==='string') {if(typeof input!=='string'||!schema.enum.includes(input))reject();return input;}
  if(input===null||typeof input!=='object'||Array.isArray(input)||Object.getPrototypeOf(input)!==Object.prototype)reject();
  const keys=Reflect.ownKeys(input),expected=schema.required,descriptors=Object.getOwnPropertyDescriptors(input);
  if(keys.length!==expected.length||keys.some(key=>typeof key!=='string'||!expected.includes(key)))reject();
  const output={};for(const key of expected){const d=descriptors[key];if(!d||!Object.hasOwn(d,'value'))reject();output[key]=walk(d.value,schema.properties[key]);}return output;
 }
 try{return walk(value,catalogDiagnosticSchema);}catch{reject();}
}
