// Exact final closure of A220-R10. Does not publish or change a regression result.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync,readdirSync,lstatSync,mkdirSync,existsSync,openSync,fsyncSync,closeSync} from 'node:fs';
import path from 'node:path';import {pathToFileURL} from 'node:url';
import {C,need,sha,priv,save,verifyClaim,alive,fingerprint} from './a220-r10-context.mjs';
process.umask(0o077);
const out='/tmp/a220-r10-suite-close-01',rootArtifacts=path.join(C.root,'verification'),delta='/tmp/a220-r10-artifact-delta-01';
const mod=n=>import(pathToFileURL(path.join(C.root,'scripts/helpers',n+'.mjs')));
const Docker='/Applications/Docker.app/Contents/Resources/bin/docker',Host='unix://'+process.env.HOME+'/.docker/run/docker.sock';
const json=(p,h)=>JSON.parse(priv(p,h));let stage='startup',v;
const businessSha='5e32daf6c30a48e9e82a470acfff4b9ef2fa41c880475aa054bf7f8700bcfba5';
const identitySha='844e4516df8159cf099fd60710d847c84a94be774323f66d8106af4a37eb9650';
const ledgerSha='4d060594672c7d2418809aa4ad33a3b476ee15869127366bc96a9dd21158cba8';
const expectedContextSha='1591403d638cce97373fc76acb21ebe31bcd5c1b71b67e733dc81645050f12e4';
function sourcePins(){
 need(execFileSync('git',['rev-parse','HEAD'],{cwd:C.root,encoding:'utf8'}).trim()==='48d4db99a5769b59993c92b68b3cfaa3027e4f39'&&execFileSync('git',['status','--porcelain=v1','-z','--untracked-files=all'],{cwd:C.root}).length===0,'CURRENT_HEAD_OR_TREE_DRIFT');
 const b=readFileSync(path.join(C.root,'docs/验收报告/assets/A220/checkpoint-03/plan04.json'));need(sha(b)==='e0b5c83fffc29e62714729d27857079958375481a8a92b9633c88db808de452e','PLAN_DRIFT');
 const p=JSON.parse(b);for(const pin of [...p.currentScriptPins,...p.sharedSourcePins])need(sha(readFileSync(path.join(C.root,pin.path)))===pin.sha256,'SOURCE_BYTES_CHANGED');
 need(sha(readFileSync('/tmp/a220-r10-context.mjs'))===expectedContextSha,'CONTEXT_CHANGED');
}
function command(args){try{return execFileSync(Docker,['--host',Host,...args],{encoding:'utf8',timeout:60000,maxBuffer:32*1024*1024,stdio:['ignore','pipe','pipe']}).trim();}catch(e){save(path.join(out,'docker-failure-private.json'),{status:e.status,signal:e.signal,stdout:e.stdout,stderr:e.stderr,message:e.message});need(false,'FINAL_READ_FAILED');}}
function pg(q){need(Buffer.byteLength(q)<120*1024,'SQL_SIZE');return JSON.parse(command(['exec','-e','PGAPPNAME=a220_r10_final_readonly',v.ownership.containers['jdy-erp-postgres'].id,'psql','-X','-qAt','-v','ON_ERROR_STOP=1','-U','jdy','-d','jdy_erp','-c',`BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SET LOCAL statement_timeout='30s'; SET LOCAL lock_timeout='3s'; ${q}; COMMIT;`]));}
function syncDir(p){const fd=openSync(p,'r');try{fsyncSync(fd);}finally{closeSync(fd);}}
function directory(p){const s=lstatSync(p);need(s.isDirectory()&&!s.isSymbolicLink()&&s.uid===process.getuid()&&(s.mode&0o077)===0,'UNSAFE_PRIVATE_DIRECTORY');return s;}
async function main(){
 need(process.argv.length===3&&/^[a-f0-9]{64}$/.test(process.argv[2]),'PINNED_REVIEW_REQUIRED');
 const programSha=sha(readFileSync('/tmp/a220-r10-close-suite.mjs')),report=readFileSync('/tmp/a220-r10-suite-closure-review.md');
 need(sha(report)===process.argv[2]&&report.includes(programSha)&&report.includes('EXACT_SUITE_CLOSURE_APPROVED'),'FINAL_PROGRAM_REVIEW_REQUIRED');
 sourcePins();need(!existsSync(out),'ONCE_ONLY_FINAL_STAGE');mkdirSync(out,{mode:0o700});v=await verifyClaim();
 const business=json('/tmp/a220-r10-business-commit-01/receipt.json',businessSha),identities=json('/tmp/a220-r10-identities-close-01/receipt.json',identitySha);
 need(business.ok&&business.mode==='commit'&&business.runId===C.run&&business.deletedRows===15&&business.independentReadbackMatches,'BUSINESS_CLOSURE_INCOMPLETE');
 need(identities.ok&&identities.runId===C.run&&identities.closedIdentities===2&&identities.principalDeleted&&identities.runtimeAccessCleaned&&identities.requestFencesClosed&&identities.nonOwnedDataPreserved&&identities.remainingKnownReferences===0&&identities.businessReceiptSha===businessSha,'IDENTITY_CLOSURE_INCOMPLETE');
 const queries=json('/tmp/a220-r10-inspect-01/queries-private.json','2838274acd2c9e27a254af403fb2930cb3c399fcdf2526c51f3b90acd4ccb01a'),post=json('/tmp/a220-r10-identities-close-01/after-private.json',identities.afterSha);
 assert.deepEqual(pg(queries.captureQ),post.global);
 need(Object.values(post.global.business).every(x=>x.length===0)&&Object.values(post.global.references).every(x=>x.length===0),'OWNED_RESIDUE');
 const runtime=json('/tmp/a220-report-test-runtime-state.json','fcd903261cb63dcaec2dbd31e98e396695ed5b04569d33576ae6bda1edde6adf');
 function resources(){
  need(command(['info','--format','{{.ID}}'])===runtime.daemonId,'DAEMON_CHANGED');assert.deepEqual(command(['ps','-aq','--no-trunc']).split('\n').sort(),runtime.baseline.map(x=>x.id).sort());
  const containers=JSON.parse(command(['inspect',...runtime.baseline.map(x=>x.id)])).map(x=>({id:x.Id,name:x.Name,status:x.State.Status,startedAt:x.State.StartedAt,image:x.Image,mounts:x.Mounts}));assert.deepEqual(containers,runtime.baseline);
  const volumes=Object.fromEntries(JSON.parse(command(['volume','inspect',...Object.keys(runtime.volumes)])).map(x=>[x.Name,x]));assert.deepEqual(volumes,runtime.volumes);
 }
 resources();
 const pIndex=json(path.join(C.preserved,'index.json'),'83beda72f59c511f2271282609ae005ad451b7e984f5b7aed67e8a696b329fa7');
 for(const file of pIndex.files)need(priv(path.join(C.preserved,path.basename(file.path)),file.sha256).length===file.bytes,'ORIGINAL_A200_PRESERVATION_CHANGED');
 const dIndex=json(path.join(delta,'index.json'),'8c6760e276d229dbc992ac9e67d34720242863fd47b467032c6a84a73292ea28');
 need(dIndex.runId===C.run&&dIndex.files.length===6&&dIndex.absentBaselineFiles.length===0,'DELTA_SCOPE');
 for(const file of dIndex.files)need(priv(path.join(delta,file.copy),file.sha256).length===file.bytes,'DELTA_PRESERVATION_CHANGED');
 priv('/tmp/a220-01d-preserved-'+C.run+'/suite-lock/private/001.fixtures.jsonl',ledgerSha);
 need(v.ledger.contentDigest===ledgerSha&&!v.ledger.hasPartialRecord&&!v.ledger.sealed&&v.ledger.entries.length===2,'LEDGER_SCOPE_CHANGED');
 const artifact=await mod('regression-artifact-safety'),suite=await mod('regression-suite-lock'),fixtures=await mod('regression-fixture-ledger');
 const baseline=await artifact.readPersistedRegressionArtifactBaseline({lockDir:C.lock,reference:v.owner.artifactBaseline});
 need(dIndex.artifactBaselineSha===v.owner.artifactBaseline.sha256&&baseline.size===v.owner.artifactBaseline.entryCount&&v.owner.latestPublication===null,'ARTIFACT_BASELINE_CHANGED');
 const current=await artifact.snapshotRegressionArtifacts(rootArtifacts);
 for(const [p,m]of current){if(m.kind!=='file')continue;const b=baseline.get(p);if(b?.kind==='file'&&b.sha256===m.sha256&&b.size===m.size)continue;need(dIndex.files.some(f=>f.source===p&&f.sha256===m.sha256&&f.bytes===m.size),'UNPRESERVED_CHANGED_ARTIFACT');}
 // Auth uses environment targets; bind both database and Redis to the verified original resources before importing it.
 Object.assign(process.env,{DOCKER_HOST:Host,JDY_POSTGRES_CONTAINER:v.ownership.containers['jdy-erp-postgres'].id,JDY_POSTGRES_USER:'jdy',JDY_DATABASE_USER:'jdy',JDY_POSTGRES_DATABASE:'jdy_erp',JDY_REDIS_CONTAINER:v.ownership.containers['jdy-erp-redis'].id,JDY_REDIS_DB:'0'});
 const auth=await mod('regression-auth');sourcePins();await verifyClaim();stage='fixture-ledger-close';
 const closed=await auth.closeAndRecoverRegressionFixtureLedger('http://127.0.0.1:8080',{secretDir:v.owner.secretDir,reference:v.ledger.reference,writer:null},C.run,v.claim.token);
 need(closed.closed===true&&closed.registeredCount===2&&closed.identityCount===2&&closed.results.length===2&&closed.results.every(x=>x.closed===true&&x.absent===true&&x.cleaned===true&&x.mode==='run-unique-admin'&&x.forcedRedisSessionCount===0),'LEDGER_CLOSURE_INCOMPLETE');
 assert.deepEqual(closed.results.map(x=>({userId:x.userId,username:x.username,generation:x.generation,registrationId:x.registrationId})),v.ledger.entries.map(x=>({userId:x.userId,username:x.username,generation:x.generation,registrationId:x.registrationId})));
 save(path.join(out,'fixture-ledger-closed-safe.json'),closed);assert.deepEqual(pg(queries.captureQ),post.global);
 stage='artifact-restore';save(path.join(out,'artifact-intent.json'),{runId:C.run,baselineSha:v.owner.artifactBaseline.sha256,baselineEntries:baseline.size,preservedFiles:pIndex.files.length,deltaFiles:dIndex.files.length,createdAt:new Date().toISOString()});
 sourcePins();await verifyClaim();await artifact.restoreRegressionArtifactBaselineBackup({root:rootArtifacts,lockDir:C.lock,baseline});
 await verifyClaim();const purge=await artifact.purgeChangedRegressionArtifacts({root:rootArtifacts,workspaceRoot:C.root,baseline});save(path.join(out,'purge-private.json'),purge);need(purge.cleanupErrors.length===0&&purge.residueFree&&purge.residueFiles.length===0,'ARTIFACT_RESTORE_PURGE_INCOMPLETE');
 await verifyClaim();const secret=await artifact.scanChangedRegressionArtifactsForSecrets({root:rootArtifacts,workspaceRoot:C.root,baseline,password:'',exactSecrets:[v.claim.token,v.owner.childProcessGuardToken]});save(path.join(out,'secret-safe.json'),secret);
 need(secret.ok&&secret.residueFree&&secret.scannedChangedFiles===0&&secret.classificationErrors.length===0&&secret.cleanupErrors.length===0,'FINAL_ARTIFACT_SECRET_RESIDUE');
 // No original destroyed password is claimed to have been scanned. Helpers exclude mutable verification/logs.
 assert.deepEqual(pg(queries.captureQ),post.global);resources();sourcePins();v=await verifyClaim();
 const frozenClaim=JSON.stringify(v.claim),lockBefore=directory(C.lock),secretDir=v.owner.secretDir;
 need(secretDir===path.join(C.lock,'private'),'PRIVATE_DIRECTORY_DRIFT');directory(secretDir);assert.deepEqual(readdirSync(secretDir),['001.fixtures.jsonl']);priv(path.join(secretDir,'001.fixtures.jsonl'),ledgerSha);
 const claimOnly=()=>{
  sourcePins();const lockNow=directory(C.lock);need(lockNow.dev===lockBefore.dev&&lockNow.ino===lockBefore.ino,'LOCK_IDENTITY_CHANGED');
  const owner=json(path.join(C.lock,'owner.json'),C.ownerSha);suite.assertRegressionSuiteOwnerSnapshotMatches(owner,v.owner);
  const names=readdirSync(C.lock).filter(x=>/^recovery\.claim\./.test(x)).sort();need(names.length>0&&names.every(x=>/^recovery\.claim\.\d{6}$/.test(x)),'CLAIM_ROSTER_INVALID');
  const claimDir=path.join(C.lock,names.at(-1));directory(claimDir);const claim=json(path.join(claimDir,'claim.json'));
  need(JSON.stringify(claim)===frozenClaim&&alive(claim.pid)&&fingerprint(claim.pid)===claim.parentProcessFingerprint,'LIVE_FULL_CLAIM_CHANGED');need(!alive(v.owner.pid),'PARENT_REAPPEARED');
 };
 save(path.join(out,'final-intent-private.json'),{runId:C.run,owner:v.owner,claim:v.claim,programSha,reviewSha:process.argv[2],businessReceiptSha:businessSha,identityReceiptSha:identitySha,ledgerSha,lockIdentity:{dev:lockBefore.dev,ino:lockBefore.ino},createdAt:new Date().toISOString()});
 stage='remove-ledger';claimOnly();priv(path.join(secretDir,'001.fixtures.jsonl'),ledgerSha);
 const lastLedger=fixtures.inspectUnreferencedRegressionFixtureLedger({secretDir,file:'001.fixtures.jsonl',runId:C.run,requireSealed:false});need(!lastLedger.hasPartialRecord&&lastLedger.contentDigest===ledgerSha,'LAST_LEDGER_DRIFT');assert.deepEqual(lastLedger.reference,v.ledger.reference);
 fixtures.removeRegressionFixtureLedger({secretDir,reference:v.ledger.reference,requireSealed:false});syncDir(secretDir);save(path.join(out,'ledger-removed.json'),{runId:C.run,sha256:ledgerSha,removed:true,closureReceiptSha:sha(readFileSync(path.join(out,'fixture-ledger-closed-safe.json'))),originalSealed:false});
 need(readdirSync(secretDir).length===0,'UNKNOWN_PRIVATE_REMAINDER');claimOnly();stage='relocate';
 const recovered=await suite.relocateRecoveredRegressionSuiteLock({lockDir:C.lock,staleOwner:v.owner,claim:v.claim});need(recovered===`${C.lock}.recovered-${C.run}-${v.claim.token}`&&!existsSync(C.lock),'CANONICAL_RELEASE_UNPROVEN');
 const moved=directory(recovered);need(moved.dev===lockBefore.dev&&moved.ino===lockBefore.ino,'RELOCATED_DIRECTORY_CHANGED');priv(path.join(recovered,'owner.json'),C.ownerSha);need(readdirSync(path.join(recovered,'private')).length===0,'RELOCATED_PRIVATE_RESIDUE');
 save(path.join(out,'recovered-path-private.json'),{recovered});
 const receipt={ok:true,status:'RECOVERED',runId:C.run,originalParentExitCode:1,originalResultsUnchanged:true,businessReceiptSha:businessSha,identityReceiptSha:identitySha,programSha,reviewSha:process.argv[2],ownedBusinessRowsRemaining:0,ownedEditLocksRemaining:0,fixtureIdentitiesAbsent:2,originalContainersUnchanged:runtime.baseline.length,originalVolumesUnchanged:Object.keys(runtime.volumes).length,protectedTables:105,protectedSequences:7,artifactBaselineEntries:baseline.size,artifactResidueFree:true,artifactChangedFiles:0,secretProofScope:'zero changed verification artifacts plus generic/available exact secret scan; mutable service logs excluded; original destroyed passwords not claimed',fixtureLedgerRemoved:true,originalLedgerSealed:false,canonicalAbsent:true,recoveredDirectoryPresent:true,recoveredPathSha:sha(recovered),claimControllerAlive:alive(v.claim.pid),checkedAt:new Date().toISOString()};
 need(receipt.claimControllerAlive,'CONTROLLER_EXITED_BEFORE_RECEIPT');const receiptSha=save(path.join(out,'receipt.json'),receipt);process.stdout.write(JSON.stringify({...receipt,receiptSha})+'\n');
}
main().catch(e=>{try{save(path.join(out,'failure-private.json'),{stage,code:e.safeCode||'SUITE_RECOVERY_FAILED',message:e.message,stack:e.stack,cleanup:e.cleanup});}catch{}process.stdout.write(JSON.stringify({ok:false,stage,code:e.safeCode||'SUITE_RECOVERY_FAILED',canonicalStateRequiresObservation:true})+'\n');process.exitCode=1;});
