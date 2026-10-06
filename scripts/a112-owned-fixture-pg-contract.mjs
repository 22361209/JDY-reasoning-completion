import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { A112_CONTEXT_SQL, buildA112CleanupSql, validateA112LockClosure } from './helpers/a112-owned-fixture.mjs';

const root=path.resolve(import.meta.dirname,'..'),hash=value=>createHash('sha256').update(value).digest('hex');
const source=await readFile(import.meta.filename),helper=await readFile(path.join(root,'scripts/helpers/a112-owned-fixture.mjs'));
const plan={kind:'A112 generated cleanup SQL real PostgreSQL contract',scriptSha256:hash(source),helperSha256:hash(helper),
  mutationScope:'Fresh a112_contract_<random> schema only; all 105 original public tables read and protected',
  checks:['empty own set keeps protected sentinels','wrong complete balance version CAS refuses','changed complete owned row CAS refuses',
    'changed owned composite lock and original lock CAS refuse','external exact UUID reference refuses','complete ROLLBACK preserves full graph and metadata',
    'one COMMIT removes seven business rows and two owned composite locks, restores one original expired lock and compensates eight reservation units',
    'numbering and all original/public rows preserved','fresh schema exact metadata/rows CAS and RESTRICT teardown'],
  transport:'existing controlled psql -c, each UTF8 <120KiB; no stdin, credentials, auth/production changes',
  budget:{full:0,selected:0},automaticRetry:false};
if(process.argv[2]!=='--execute-reviewed') {console.log(JSON.stringify(plan,null,2));process.exit(0);}
assert.equal(process.argv[3],plan.scriptSha256,'PG contract reviewed source changed');
assert.equal(process.argv[4],plan.helperSha256,'PG contract reviewed helper changed');
const run=process.env.JDY_A112_PG_CONTRACT_RUN;assert.match(run??'',/^[0-9a-f]{32}$/);
const claim=JSON.parse(await readFile(path.join(tmpdir(),'jdy-erp-regression-suite.lock/owner.json')));
assert.equal(claim.operationId,run);assert.equal(claim.kind,'A220-R12-PG');
assert.equal(claim.workspace,root);assert.equal(claim.pid,process.ppid);
const suffix=randomBytes(8).toString('hex'),schema=`a112_contract_${suffix}`,quoted=`"${schema}"`;
const ownMetadataSql=A112_CONTEXT_SQL.replaceAll("nspname='public'",`nspname='${schema}'`);
const privateDirectory=path.join(tmpdir(),`jdy-a112-pg-${run}`),artifactDirectory=path.join(root,'verification/a220-r12',`pg-${run}`);
await mkdir(privateDirectory,{recursive:true,mode:0o700});await mkdir(artifactDirectory,{recursive:true});
let journalIndex=0,unknown=false,created=false,commitAttempted=false,removed=false;
const checks=[];const journal=async(stage,data)=>writeFile(path.join(privateDirectory,`${String(journalIndex++).padStart(4,'0')}-${stage}.json`),JSON.stringify(data,null,2)+'\n',{flag:'wx',mode:0o600});
const literal=value=>`'${String(value).replaceAll("'","''")}'`;
function sql(statement) {
  assert(Buffer.byteLength(statement)<120*1024);
  try{return execFileSync('docker',['exec','jdy-erp-postgres','psql','-X','-qAt','-v','ON_ERROR_STOP=1','-U','jdy','-d','jdy_erp','-c',statement],
    {encoding:'utf8',stdio:['ignore','pipe','pipe'],maxBuffer:32*1024*1024}).trim();}
  catch(error){error.contractSqlFailure=true;throw error;}
}
const jsonSql=statement=>JSON.parse(sql(statement));
const graphTables=['sales_quote','sales_quote_line','sales_order','sales_order_line','delivery_notice','delivery_notice_line','inv_stock_txn','doc_edit_lock'];
const tables=[...graphTables,'inv_stock_balance','document_number_sequence','sys_operation_log','protected_sentinel'];
const actorId=randomUUID(),ids=Object.fromEntries(tables.map(table=>[table,randomUUID()]));
const nullSourceSentinelId=randomUUID();
const originalTables=jsonSql("SELECT jsonb_agg(tablename ORDER BY tablename) FROM pg_tables WHERE schemaname='public'");assert.equal(originalTables.length,105);
function digest(table,predicate,owner='public') {
  assert.match(table,/^[a-z][a-z0-9_]{0,62}$/);assert.match(owner,/^[a-z][a-z0-9_]{0,62}$/);
  return `(SELECT jsonb_build_object('count',count(*),'sha256',encode(public.digest(COALESCE(string_agg(to_jsonb(r)::text,E'\n' ORDER BY to_jsonb(r)::text),''),'sha256'),'hex')) FROM "${owner}"."${table}" r WHERE ${predicate})`;
}
const original=()=>jsonSql(`SELECT jsonb_object_agg(name,state) FROM (VALUES ${originalTables.map(table=>`(${literal(table)},${digest(table,'TRUE')})`).join(',')}) s(name,state)`);
const rows=(table,predicate)=>`(SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY to_jsonb(r)::text),'[]'::jsonb) FROM ${quoted}."${table}" r WHERE ${predicate})`;
const graphPredicates=Object.fromEntries(graphTables.map(table=>[table,table==='doc_edit_lock'?`r.holder_user_id=${literal(actorId)}::uuid`:`r.id=${literal(ids[table])}::uuid`]));
graphPredicates.inv_stock_txn=`r.source_bill_id=${literal(ids.delivery_notice)}::uuid`;
const predicates=Object.fromEntries(tables.map(table=>[table,graphTables.includes(table)?`NOT (${graphPredicates[table]})`:table==='protected_sentinel'?'TRUE':'FALSE']));
predicates.inv_stock_txn=`NOT COALESCE((${graphPredicates.inv_stock_txn}),FALSE)`;
const capture=()=>jsonSql(`BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SET LOCAL timezone TO 'UTC'; SELECT jsonb_build_object(
  'context',${A112_CONTEXT_SQL},'protected',(SELECT jsonb_object_agg(name,state) FROM (VALUES ${tables.map(table=>`(${literal(table)},${digest(table,predicates[table],schema)})`).join(',')}) p(name,state)),
  'originalLocks',${rows('doc_edit_lock',predicates.doc_edit_lock)},
  'graph',(SELECT jsonb_object_agg(name,state) FROM (VALUES ${graphTables.map(table=>`(${literal(table)},${rows(table,graphPredicates[table])})`).join(',')}) p(name,state)),
  'graphDigests',(SELECT jsonb_object_agg(name,state) FROM (VALUES ${graphTables.map(table=>`(${literal(table)},${digest(table,graphPredicates[table],schema)})`).join(',')}) p(name,state)),
  'balance',(SELECT to_jsonb(r) FROM ${quoted}.inv_stock_balance r),
  'numbers',${rows('document_number_sequence','TRUE')},'actorLogs',${rows('sys_operation_log',`r.operated_by=${literal(actorId)}::uuid`)}); COMMIT;`);
const schemaIdentitySql=`SELECT jsonb_build_object('oid',n.oid::text,'owner',n.nspowner::text,'tables',(SELECT jsonb_agg(c.relname ORDER BY c.relname) FROM pg_class c WHERE c.relnamespace=n.oid AND c.relkind='r')) FROM pg_namespace n WHERE n.nspname=${literal(schema)}`;
let originalLockBaseline, lockRestore=[];
function build(current,terminal='COMMIT') {
  let statement=buildA112CleanupSql({tables,current,predicates,graphPredicates,reservation:8,actorId,
    needles:[actorId,...graphTables.filter(table=>table!=='doc_edit_lock').map(table=>ids[table])],terminal,
    lockRestore,protectedAfter:originalLockBaseline?.protected ?? current.protected});
  // Only the contract-owned table qualifiers change. The exact production
  // generator, JSON/digest/CAS/deletion/compensation/terminal code is exercised.
  statement=statement.replaceAll('public.%I',`${quoted}.%I`);
  for(const table of tables){statement=statement.replaceAll(`public."${table}"`,`${quoted}."${table}"`);statement=statement.replaceAll(`public.${table} `,`${quoted}.${table} `);statement=statement.replaceAll(`NULL::public.${table},`,`NULL::${quoted}.${table},`);}
  return statement;
}
async function refuse(name,statement,expected,before) {
  await journal(`${name}-intent`,{statementSha256:hash(statement),before});let rejected=false;
  try{sql(statement);}catch(error){
    await journal(`${name}-error`,{status:error.status,signal:error.signal,stderr:String(error.stderr??'')});
    assert.equal(error.status,1);assert.equal(error.signal,null);assert.equal(String(error.stderr).split(/\r?\n/)[0],`ERROR:  ${expected}`);rejected=true;
  }
  assert(rejected,'expected actual CAS refusal');assert.deepEqual(capture(),before);checks.push(name);
}
const publicBefore=original();await journal('intent',{plan,run,schema,actorId,ids,publicBefore});
try {
  assert.equal(sql(`SELECT count(*) FROM pg_namespace WHERE nspname=${literal(schema)}`),'0');
  const common=graphTables.filter(table=>table!=='doc_edit_lock').map(table=>`CREATE TABLE ${quoted}."${table}"(id uuid PRIMARY KEY,note text,reference text${table==='inv_stock_txn'?',source_bill_id uuid':''});`);
  const setup=`SET statement_timeout TO '30s'; BEGIN; CREATE SCHEMA ${quoted};
    ${common.join('\n')}
    CREATE TABLE ${quoted}.doc_edit_lock(document_type varchar(80),bill_no varchar(80),holder_user_id uuid NOT NULL,holder_username varchar(80) NOT NULL,holder_display_name varchar(120) NOT NULL,acquired_at timestamptz NOT NULL,expires_at timestamptz NOT NULL,PRIMARY KEY(document_type,bill_no));
    CREATE TABLE ${quoted}.inv_stock_balance(id uuid PRIMARY KEY,qty_on_hand numeric,qty_available numeric,qty_reserved numeric,version bigint,updated_at timestamptz,created_at timestamptz);
    CREATE TABLE ${quoted}.document_number_sequence(id uuid PRIMARY KEY,document_type text,last_number bigint,version bigint,updated_at timestamptz);
    CREATE TABLE ${quoted}.sys_operation_log(id uuid PRIMARY KEY,operated_by uuid,target_id uuid,action_code text);
    CREATE TABLE ${quoted}.protected_sentinel(id uuid PRIMARY KEY,note text,reference text);
    ${graphTables.filter(table=>table!=='doc_edit_lock').map(table=>`INSERT INTO ${quoted}."${table}"(id,note,reference) VALUES(${literal(ids[table])}::uuid,'owned exact ${table}',NULL);`).join('\n')}
    UPDATE ${quoted}.inv_stock_txn SET source_bill_id=${literal(ids.delivery_notice)}::uuid WHERE id=${literal(ids.inv_stock_txn)}::uuid;
    INSERT INTO ${quoted}.inv_stock_txn(id,note,reference,source_bill_id) VALUES(${literal(nullSourceSentinelId)}::uuid,'protected original NULL source sentinel',NULL,NULL);
    INSERT INTO ${quoted}.inv_stock_balance VALUES(${literal(ids.inv_stock_balance)}::uuid,100,82,18,8,transaction_timestamp(),transaction_timestamp());
    INSERT INTO ${quoted}.document_number_sequence VALUES(${literal(ids.document_number_sequence)}::uuid,'salesOrder',11,11,transaction_timestamp());
    INSERT INTO ${quoted}.sys_operation_log VALUES(${literal(ids.sys_operation_log)}::uuid,${literal(actorId)}::uuid,${literal(ids.delivery_notice)}::uuid,'AUDIT');
    INSERT INTO ${quoted}.protected_sentinel VALUES(${literal(ids.protected_sentinel)}::uuid,'original test sentinel',NULL);
    INSERT INTO ${quoted}.doc_edit_lock VALUES('salesOrder','ORIGINAL-EXPIRED',${literal(ids.doc_edit_lock)}::uuid,'original','original expired',transaction_timestamp()-interval '2 hours',transaction_timestamp()-interval '1 hour'),
      ('salesOrder','ORIGINAL-LIVE',${literal(ids.doc_edit_lock)}::uuid,'original','original live',transaction_timestamp(),transaction_timestamp()+interval '1 hour');
    COMMIT; SELECT jsonb_build_object('created',true,'schema',${literal(schema)});`;
  await journal('create-intent',{sqlSha256:hash(setup)});const creation=jsonSql(setup);created=true;assert.deepEqual(creation,{created:true,schema});await journal('create-receipt',creation);
  const emptyLocks=capture();assert.equal(emptyLocks.graph.doc_edit_lock.length,0);assert.equal(emptyLocks.protected.doc_edit_lock.count,2);
  checks.push('empty owned set preserves original protected sentinel');
  sql(`BEGIN; INSERT INTO ${quoted}.doc_edit_lock VALUES('salesOrder','XSDD000011',${literal(actorId)}::uuid,'owned','owned lock',transaction_timestamp(),transaction_timestamp()+interval '30 minutes'),
    ('deliveryNotice','FHTZD000001',${literal(actorId)}::uuid,'owned','owned lock',transaction_timestamp(),transaction_timestamp()+interval '30 minutes'); COMMIT;`);
  originalLockBaseline=capture();
  sql(`BEGIN; DELETE FROM ${quoted}.doc_edit_lock WHERE document_type='salesOrder' AND bill_no='ORIGINAL-EXPIRED' AND holder_user_id=${literal(ids.doc_edit_lock)}::uuid AND expires_at<=transaction_timestamp(); COMMIT;`);
  const initial=capture(),ownMetadata=jsonSql(`SELECT ${ownMetadataSql}`),metadata=jsonSql(schemaIdentitySql);await journal('initial',{initial,originalLockBaseline,ownMetadata,metadata});
  lockRestore=validateA112LockClosure({baseline:originalLockBaseline,current:initial,locks:initial.graph.doc_edit_lock.map(row=>({state:'ACQUIRED',row}))});
  assert.equal(lockRestore.length,1);checks.push('only exact frozen expired original lock is admitted for restoration');
  assert.deepEqual(metadata.tables,[...tables].sort());
  assert.equal(initial.graph.doc_edit_lock.length,2);assert.equal(initial.protected.doc_edit_lock.count,1);assert.equal(initial.protected.protected_sentinel.count,1);
  assert.equal(initial.protected.inv_stock_txn.count,1);assert.equal(initial.graph.inv_stock_txn.length,1);
  const wrong=structuredClone(initial);wrong.balance.version+=1;await refuse('wrong full balance version',build(wrong),'A112_CONTEXT_CAS_REFUSAL',initial);
  const wrongRow=structuredClone(initial);wrongRow.graphDigests.sales_order.sha256='0'.repeat(64);await refuse('wrong complete owned row',build(wrongRow),'A112_EXACT_ROW_CAS_REFUSAL',initial);
  const wrongLock=structuredClone(initial);wrongLock.graphDigests.doc_edit_lock.sha256='0'.repeat(64);await refuse('wrong complete owned composite lock',build(wrongLock),'A112_EXACT_ROW_CAS_REFUSAL',initial);
  sql(`BEGIN; INSERT INTO ${quoted}.doc_edit_lock VALUES('salesOrder','ORIGINAL-ADDED',${literal(ids.doc_edit_lock)}::uuid,'original','unexpected added',transaction_timestamp(),transaction_timestamp()+interval '1 hour'); COMMIT;`);
  const added=capture();assert.throws(()=>validateA112LockClosure({baseline:originalLockBaseline,current:added,locks:initial.graph.doc_edit_lock.map(row=>({state:'ACQUIRED',row}))}));
  await refuse('unexpected new original composite lock',build(initial),'A112_EXACT_ROW_CAS_REFUSAL',added);
  sql(`BEGIN; DELETE FROM ${quoted}.doc_edit_lock WHERE document_type='salesOrder' AND bill_no='ORIGINAL-ADDED' AND holder_user_id=${literal(ids.doc_edit_lock)}::uuid AND holder_display_name='unexpected added'; COMMIT;`);
  assert.deepEqual(capture(),initial);
  sql(`BEGIN; UPDATE ${quoted}.doc_edit_lock SET holder_display_name='unexpected replacement' WHERE document_type='salesOrder' AND bill_no='ORIGINAL-LIVE' AND holder_display_name='original live'; COMMIT;`);
  const replaced=capture();assert.throws(()=>validateA112LockClosure({baseline:originalLockBaseline,current:replaced,locks:initial.graph.doc_edit_lock.map(row=>({state:'ACQUIRED',row}))}));
  await refuse('same key replaced original composite lock',build(initial),'A112_EXACT_ROW_CAS_REFUSAL',replaced);
  sql(`BEGIN; UPDATE ${quoted}.doc_edit_lock SET holder_display_name='original live' WHERE document_type='salesOrder' AND bill_no='ORIGINAL-LIVE' AND holder_display_name='unexpected replacement'; COMMIT;`);
  assert.deepEqual(capture(),initial);
  sql(`BEGIN; DELETE FROM ${quoted}.doc_edit_lock WHERE document_type='salesOrder' AND bill_no='ORIGINAL-LIVE' AND holder_user_id=${literal(ids.doc_edit_lock)}::uuid AND holder_display_name='original live'; COMMIT;`);
  const illegallyMissing=capture();assert.throws(()=>validateA112LockClosure({baseline:originalLockBaseline,current:illegallyMissing,locks:initial.graph.doc_edit_lock.map(row=>({state:'ACQUIRED',row}))}));
  await refuse('nonexpired original composite lock lost',build(initial),'A112_EXACT_ROW_CAS_REFUSAL',illegallyMissing);
  const live=initial.originalLocks.filter(row=>row.bill_no==='ORIGINAL-LIVE');assert.equal(live.length,1);
  sql(`BEGIN; INSERT INTO ${quoted}.doc_edit_lock SELECT r.* FROM jsonb_populate_recordset(NULL::${quoted}.doc_edit_lock,${literal(JSON.stringify(live))}::jsonb) r; COMMIT;`);
  assert.deepEqual(capture(),initial);
  sql(`BEGIN; UPDATE ${quoted}.protected_sentinel SET reference=${literal(ids.sales_order)} WHERE id=${literal(ids.protected_sentinel)}::uuid AND reference IS NULL; COMMIT;`);
  const external=capture();await refuse('external exact owned UUID',build(external),'A112_EXTERNAL_REFERENCE_REFUSAL',external);
  sql(`BEGIN; UPDATE ${quoted}.protected_sentinel SET reference=NULL WHERE id=${literal(ids.protected_sentinel)}::uuid AND reference=${literal(ids.sales_order)}; COMMIT;`);
  assert.deepEqual(capture(),initial);
  const expectedReceipt={runOwnedRowsDeleted:9,businessRowsDeleted:7,ownedLocksDeleted:2,originalExpiredLocksRestored:1,reservationReleased:8,protectedTables:tables.length};
  const rollback=jsonSql(build(initial,'ROLLBACK'));assert.deepEqual(rollback,{terminal:'ROLLBACK',...expectedReceipt});assert.deepEqual(capture(),initial);
  checks.push('complete generated ROLLBACK unchanged');
  await journal('commit-intent',{before:initial,sqlSha256:hash(build(initial))});commitAttempted=true;
  const receipt=jsonSql(build(initial));await journal('commit-receipt',receipt);
  assert.deepEqual(receipt,{terminal:'COMMIT',...expectedReceipt});
  const after=capture();await journal('after',after);assert(Object.values(after.graph).every(rows=>rows.length===0));
  assert.deepEqual(after.protected,originalLockBaseline.protected);assert.deepEqual(after.originalLocks,originalLockBaseline.originalLocks);
  assert.deepEqual(after.context,initial.context);assert.deepEqual(after.numbers,initial.numbers);assert.deepEqual(after.actorLogs,initial.actorLogs);
  assert.equal(Number(after.balance.qty_on_hand),100);assert.equal(Number(after.balance.qty_available),90);assert.equal(Number(after.balance.qty_reserved),10);assert.equal(after.balance.version,9);
  assert(Date.parse(after.balance.updated_at)>=Date.parse(initial.balance.updated_at));checks.push('one COMMIT exact graph absent and reservation compensated');
  assert.deepEqual(original(),publicBefore);checks.push('all 105 original public tables unchanged');
  assert.deepEqual(jsonSql(schemaIdentitySql),metadata);
  assert.deepEqual(jsonSql(`SELECT ${ownMetadataSql}`),ownMetadata);
  const expected=Object.fromEntries(tables.map(table=>[table,jsonSql(`SELECT ${digest(table,'TRUE',schema)}`)]));
  await journal('teardown-intent',{metadata,ownMetadata,expected});
  const teardown=`SET lock_timeout TO '5s'; BEGIN; LOCK TABLE ${tables.map(table=>`${quoted}."${table}"`).join(',')} IN ACCESS EXCLUSIVE MODE;
    DO $guard$ DECLARE actual jsonb; BEGIN
      IF (SELECT oid::text FROM pg_namespace WHERE nspname=${literal(schema)}) IS DISTINCT FROM ${literal(metadata.oid)} OR (SELECT nspowner::text FROM pg_namespace WHERE nspname=${literal(schema)}) IS DISTINCT FROM ${literal(metadata.owner)} THEN RAISE EXCEPTION 'A112_CONTRACT_SCHEMA_REFUSAL'; END IF;
      IF ${ownMetadataSql} IS DISTINCT FROM ${literal(JSON.stringify(ownMetadata))}::jsonb THEN RAISE EXCEPTION 'A112_CONTRACT_SCHEMA_METADATA_REFUSAL'; END IF;
      ${tables.map(table=>`IF ${digest(table,'TRUE',schema)} IS DISTINCT FROM ${literal(JSON.stringify(expected[table]))}::jsonb THEN RAISE EXCEPTION 'A112_CONTRACT_TEARDOWN_CAS_REFUSAL'; END IF;`).join('\n')}
    END $guard$; DROP TABLE ${tables.map(table=>`${quoted}."${table}"`).join(',')} RESTRICT; DROP SCHEMA ${quoted} RESTRICT; COMMIT;
    SELECT jsonb_build_object('removed',true,'schema',${literal(schema)});`;
  const teardownReceipt=jsonSql(teardown);assert.deepEqual(teardownReceipt,{removed:true,schema});removed=true;
  assert.equal(sql(`SELECT count(*) FROM pg_namespace WHERE nspname=${literal(schema)}`),'0');assert.deepEqual(original(),publicBefore);checks.push('exact owned schema removed and public preserved');
  await writeFile(path.join(artifactDirectory,'result.json'),JSON.stringify({ok:true,run,plan,checks,created,commitAttempted,removed,unknown,originalTables:105,privateDirectory},null,2)+'\n');
  console.log(JSON.stringify({ok:true,run,checks:checks.length,originalTables:105,ownedSchemaRemoved:true}));
} catch(error) {
  unknown=true;await journal('failure',{created,commitAttempted,removed,error:{name:error.name,status:error.status,signal:error.signal,message:String(error.message),stderr:String(error.stderr??'')}});
  await writeFile(path.join(artifactDirectory,'result.json'),JSON.stringify({ok:false,run,plan,checks,created,commitAttempted,removed,unknown,privateDirectory},null,2)+'\n');
  throw new Error('A112 PG contract failed; private candidate retained, no automatic replay/cleanup');
}
