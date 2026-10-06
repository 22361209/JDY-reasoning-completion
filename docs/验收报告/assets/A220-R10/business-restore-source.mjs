import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync,mkdirSync,existsSync} from 'node:fs';
import path from 'node:path';
import {C,need,sha,priv,save,verifyClaim} from './a220-r10-context.mjs';
process.umask(0o077);
const mode=process.argv[2],out=`/tmp/a220-r10-business-${mode}-${mode==='bind'?'03':'01'}`,basis='/tmp/a220-r10-inspect-01';
const snapshotSha='e69ee998b45cddc6a32da49ac56ab36b649ca74099c392c5d870161090598413',queriesSha='2838274acd2c9e27a254af403fb2930cb3c399fcdf2526c51f3b90acd4ccb01a';
const lit=x=>"'"+String(x).replaceAll("'","''")+"'",qi=x=>'"'+String(x).replaceAll('"','""')+'"';
const docker='/Applications/Docker.app/Contents/Resources/bin/docker',host='unix://'+process.env.HOME+'/.docker/run/docker.sock';
let ctx;
function sql(q){need(Buffer.byteLength(q)<120*1024,'ORIGINAL_120K_SQL_BOUND_EXCEEDED');try{return execFileSync(docker,['--host',host,'exec','-e','PGAPPNAME=a220_r10_exact_recovery',ctx.ownership.containers['jdy-erp-postgres'].id,'psql','-X','-qAt','-v','ON_ERROR_STOP=1','-U','jdy','-d','jdy_erp','-c',q],{encoding:'utf8',timeout:60000,maxBuffer:24*1024*1024,stdio:['ignore','pipe','pipe']}).trim();}catch(e){save(path.join(out,'command-failure-private.json'),{status:e.status,signal:e.signal,stdout:e.stdout,stderr:e.stderr,message:e.message});need(false,'RECOVERY_COMMAND_FAILED_OUTCOME_REQUIRES_INSPECT');}}
const jsonFile=(p,h)=>JSON.parse(priv(p,h));
function assertCurrentExecutionPins(){
 need(execFileSync('git',['rev-parse','HEAD'],{cwd:C.root,encoding:'utf8'}).trim()==="48d4db99a5769b59993c92b68b3cfaa3027e4f39",'CURRENT_HEAD_DRIFT');
 need(execFileSync('git',['status','--porcelain=v1','-z','--untracked-files=all'],{cwd:C.root}).length===0,'CURRENT_TREE_NOT_CLEAN');
 const p=readFileSync(path.join(C.root,'docs/验收报告/assets/A220/checkpoint-03/plan04.json'));need(sha(p)==='e0b5c83fffc29e62714729d27857079958375481a8a92b9633c88db808de452e','FROZEN_SOURCE_PLAN_DRIFT');
 const plan=JSON.parse(p);need(plan.currentScriptPins.length===172&&plan.sharedSourcePins.length===867,'SOURCE_ROSTER_DRIFT');
 for(const pin of [...plan.currentScriptPins,...plan.sharedSourcePins])need(sha(readFileSync(path.join(C.root,pin.path)))===pin.sha256,'EXECUTION_SOURCE_BYTES_CHANGED');
 for(const [file,digest] of [["/tmp/a220-r10-context.mjs","1591403d638cce97373fc76acb21ebe31bcd5c1b71b67e733dc81645050f12e4"],["/tmp/a220-r10-inspect.mjs","cba11bb4af09b771c70be0052dc486b52f2d9372050ab6dd0406b026d86928c9"],["/tmp/a220-r10-close-fences-02.mjs","378848d7e6a95559f8bfdad27c2b9e12216d72f1209ccd8af2d61ff920d632bd"]])need(sha(readFileSync(file))===digest,'RECOVERY_DEPENDENCY_CHANGED');
}
async function main(){
 assertCurrentExecutionPins();
 need(['bind','rollback','commit'].includes(mode),'INVALID_MODE');need(process.argv.length===({bind:3,rollback:5,commit:6})[mode]&&process.argv.slice(3).every(x=>/^[a-f0-9]{64}$/.test(x)),'EXACT_STAGE_SHAS_REQUIRED');need(!existsSync(out),'ONCE_ONLY_STAGE_OUTPUT_ALREADY_EXISTS');mkdirSync(out,{mode:0o700});ctx=await verifyClaim();
 const snapshot=jsonFile(path.join(basis,'snapshot-private.json'),snapshotSha),queries=jsonFile(path.join(basis,'queries-private.json'),queriesSha);
 need(snapshot.metadata.tables.length===105&&snapshot.metadata.tables.every(t=>!t.rls&&!t.forceRls&&t.kind==='r'&&t.rules.length===0&&t.inherited===0&&t.triggers.every(g=>(g.type&8)===0))&&snapshot.metadata.eventTriggers.length===0,'UNSAFE_DELETE_TOPOLOGY');
 const owned=queries.ownedIds;need(Object.values(owned).flat().length===13&&snapshot.business.locks.length===2,'OWNED_ROSTER_DRIFT');
 const capture=`WITH captured AS MATERIALIZED (SELECT (${queries.captureQ}) AS s) SELECT jsonb_build_object('snapshot',s,'canonicalSha256',encode(public.digest(s::text,'sha256'),'hex')) FROM captured`;
 const readCurrent=()=>JSON.parse(sql(`BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SET LOCAL statement_timeout='30s'; SET LOCAL lock_timeout='3s'; ${capture}; COMMIT;`));
 const current=readCurrent();
 if(mode==='bind'){
  assert.deepEqual(current.snapshot,snapshot);need(/^[a-f0-9]{64}$/.test(current.canonicalSha256),'PG_DIGEST_INVALID');
  const binding={runId:C.run,claimEpoch:ctx.claim.epoch,controllerPid:ctx.claim.pid,snapshotSha,queriesSha,canonicalSha256:current.canonicalSha256,programSha:sha(readFileSync('/tmp/a220-r10-restore-business.mjs')),checkedAt:new Date().toISOString(),scope:'exact13businessRowsAnd2Locks; protected identities/logs/sequence unchanged'};
  const bindingSha=save(path.join(out,'binding.json'),binding);save(path.join(out,'safe-summary.json'),{ok:true,mode,bindingSha,...binding});process.stdout.write(JSON.stringify({ok:true,mode,bindingSha,canonicalSha256:binding.canonicalSha256,programSha:binding.programSha})+'\n');return;
 }
 const bindFile='/tmp/a220-r10-business-bind-03/binding.json';const binding=jsonFile(bindFile,process.argv[3]);
 need(binding.runId===C.run&&binding.controllerPid===ctx.claim.pid&&binding.claimEpoch===ctx.claim.epoch&&binding.snapshotSha===snapshotSha&&binding.queriesSha===queriesSha&&binding.programSha===sha(readFileSync('/tmp/a220-r10-restore-business.mjs')),'BINDING_SOURCE_OR_OWNER_CHANGED');
 assert.deepEqual(current.snapshot,snapshot);need(current.canonicalSha256===binding.canonicalSha256,'FULL_CURRENT_SNAPSHOT_DRIFT');
 const reviewFile='/tmp/a220-r10-recovery-review.md',reviewSha=process.argv[4];need(/^[a-f0-9]{64}$/.test(reviewSha||'')&&sha(readFileSync(reviewFile))===reviewSha,'REVIEW_PIN_REQUIRED');
 // The supplied review is an independent technical review, not a new human approval gate.
 const reviewText=readFileSync(reviewFile,'utf8');need(reviewText.includes(binding.programSha)&&reviewText.includes(snapshotSha)&&reviewText.includes('RECOVERY_PROGRAM_APPROVED'),'REVIEW_DOES_NOT_APPROVE_EXACT_PROGRAM');
 if(mode==='commit'){
  const rollback=jsonFile('/tmp/a220-r10-business-rollback-01/receipt.json',process.argv[5]);
  need(rollback.ok&&rollback.mode==='rollback'&&rollback.bindingSha===process.argv[3]&&rollback.reviewSha===reviewSha&&rollback.programSha===binding.programSha&&rollback.independentReadbackMatches===true&&rollback.deletedRows===15,'SUCCESSFUL_EXACT_ROLLBACK_REQUIRED');
 }
 await verifyClaim();assertCurrentExecutionPins();
 const order=['inv_stock_txn','inv_stock_balance','production_material_return_line','production_material_return','production_material_issue_line','production_material_issue','production_task_material_snapshot','production_task','production_plan','prod_bom','md_product','md_warehouse'];
 need(order.length===Object.keys(owned).length&&order.every(t=>Object.hasOwn(owned,t)),'DELETE_ROSTER_CHANGED');
 const lockSql=`LOCK TABLE ${queries.tables.map(x=>x.split('.').map(qi).join('.')).join(',')} IN SHARE ROW EXCLUSIVE MODE;`;
 const deleteLocks=`DELETE FROM public.doc_edit_lock WHERE ${queries.lockPredicate}; GET DIAGNOSTICS n=ROW_COUNT; IF n<>2 THEN RAISE EXCEPTION 'EXACT_LOCK_ROWCOUNT_CHANGED'; END IF;`;
 const expectedRemainingReferences=Object.fromEntries(Object.keys(snapshot.references).map(k=>[k,queries.protectedIdentityReferences[k]||[]]));
 const deletes=order.map(t=>`DELETE FROM public.${qi(t)} WHERE id IN(${owned[t].map(id=>lit(id)+'::uuid').join(',')}); GET DIAGNOSTICS n=ROW_COUNT; IF n<>${owned[t].length} THEN RAISE EXCEPTION 'EXACT_ROWCOUNT_CHANGED'; END IF;`).join('\n');
 const block=`DO $r10_owned$ DECLARE b jsonb; a jsonb; n integer; capture_statement constant text := ${lit(queries.captureQ)}; BEGIN EXECUTE capture_statement INTO b;
 IF encode(public.digest(b::text,'sha256'),'hex')<>${lit(binding.canonicalSha256)} THEN RAISE EXCEPTION 'FULL_BEFORE_CAS_FAILED'; END IF;
 ${deleteLocks}
 ${deletes}
 EXECUTE capture_statement INTO a;
 IF EXISTS(SELECT 1 FROM jsonb_each(a->'business') WHERE jsonb_array_length(value)<>0) OR (a->'references') IS DISTINCT FROM ${lit(JSON.stringify(expectedRemainingReferences))}::jsonb THEN RAISE EXCEPTION 'OWNED_OR_REFERENCE_RESIDUE'; END IF;
 IF (a->'protected') IS DISTINCT FROM (b->'protected') OR (a->'metadata') IS DISTINCT FROM (b->'metadata') OR (a->'sequences') IS DISTINCT FROM (b->'sequences') THEN RAISE EXCEPTION 'PROTECTED_STATE_CHANGED'; END IF;
 END $r10_owned$;`;
 const statement=`BEGIN ISOLATION LEVEL SERIALIZABLE; SET LOCAL statement_timeout='30s'; SET LOCAL lock_timeout='3s'; ${lockSql}\n${block}\n${mode==='rollback'?'ROLLBACK':'COMMIT'}; SELECT jsonb_build_object('mode',${lit(mode)},'deletedRows',15,'transactionReceipt',true);`;
 need(Buffer.byteLength(statement)<120*1024,'TRANSACTION_EXCEEDS_ORIGINAL_BOUND');
 save(path.join(out,'intent.json'),{runId:C.run,mode,bindingSha:process.argv[3],reviewSha,programSha:binding.programSha,sqlSha:sha(statement),sqlBytes:Buffer.byteLength(statement),claimEpoch:ctx.claim.epoch,controllerPid:ctx.claim.pid,createdAt:new Date().toISOString()});
 const receipt=JSON.parse(sql(statement));need(receipt.transactionReceipt===true&&receipt.mode===mode&&receipt.deletedRows===15,'TRANSACTION_RECEIPT_MISSING');
 const after=readCurrent();if(mode==='rollback'){assert.deepEqual(after.snapshot,snapshot);need(after.canonicalSha256===binding.canonicalSha256,'ROLLBACK_READBACK_DRIFT');}
 else{need(Object.values(after.snapshot.business).every(r=>r.length===0),'COMMIT_OWNED_RESIDUE');assert.deepEqual(after.snapshot.references,expectedRemainingReferences);for(const k of ['metadata','protected','sequences'])assert.deepEqual(after.snapshot[k],snapshot[k]);}
 await verifyClaim();const afterSha=save(path.join(out,'after-private.json'),after);
 const final={ok:true,mode,runId:C.run,bindingSha:process.argv[3],reviewSha,programSha:binding.programSha,snapshotSha,queriesSha,sqlBytes:Buffer.byteLength(statement),deletedRows:15,independentReadbackMatches:true,protectedTables:105,protectedSequences:7,afterSha,canonicalRetained:true,checkedAt:new Date().toISOString()};const receiptSha=save(path.join(out,'receipt.json'),final);process.stdout.write(JSON.stringify({...final,receiptSha})+'\n');
}
main().catch(e=>{try{save(path.join(out,'failure-private.json'),{code:e.safeCode||'EXACT_RECOVERY_FAILED',message:e.message,stack:e.stack});}catch{}process.stdout.write(JSON.stringify({ok:false,mode,code:e.safeCode||'EXACT_RECOVERY_FAILED',out,canonicalRetained:true})+'\n');process.exitCode=1;});
