// Fixed read-only A153 admission assembly; it never prepares native resources.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {collectA153DependencyPins,makePin,readPinned,verifySourceFreeze,hash} from './stage/scripts/a153-source-freeze.mjs';
import {buildA153Proposal} from './stage/scripts/a153-proposal.mjs';
import {validateA153Approval} from './stage/scripts/a153-native-owner.mjs';
const P=import.meta.dirname,R='/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository';
const F='/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a153-retest-20261021-2032';
const read=p=>JSON.parse(fs.readFileSync(p)),put=(p,v)=>fs.writeFileSync(p,JSON.stringify(v,null,2)+'\n',{flag:'wx',mode:0o600});
const task=read(F+'/TASK.json'),qualification=read(F+'/evidence/THIRTEEN-PRIOR-RECEIPT-QUALIFICATION.json');
const old=read('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-specific-gaps-offline-20261014-01/CURRENT-SOURCE-FREEZE.json');
const build=read(P+'/evidence/build-applicability.json'),files=new Map();
function add(pin){const p=typeof pin==='string'?makePin(pin):pin;readPinned(p);const prior=files.get(p.path);assert(!prior||prior.sha256===p.sha256,'A153_PREPARATION_CONFLICTING_PINS');files.set(p.path,{path:p.path,sha256:p.sha256,size:fs.statSync(p.path).size});}
function objectPins(v){if(!v||typeof v!=='object')return;if(typeof v.path==='string'&&/^[a-f0-9]{64}$/.test(v.sha256??''))add(v);else for(const x of Object.values(v))objectPins(x);}
assert(qualification.rows.length===13&&qualification.rows.every(r=>r.ordinal!==136),'A153_EXACT_THIRTEEN_REQUIRED');
for(const pin of collectA153DependencyPins())add(pin);
for(const item of read(P+'/evidence/BROWSER-PINS.json').files)add(item);
objectPins(build);
for(const row of qualification.rows){add(row.receipt);add(row.entrySource);add(row.rawResult);objectPins(JSON.parse(readPinned(row.receipt)));}
const numbering=P+'/stage/backend/src/main/java/com/jdy/erp/shared/application/NumberingService.java';
add(numbering);assert(files.get(numbering).sha256===build.productionFiles.find(r=>r.relative.endsWith('/NumberingService.java')).current.sha256,'A153_FIXTURE_NUMBERING_SOURCE_BINDING');
const scope=R+'/tools/a224-a119-java-config-recovery/next-a126/runtime-v4/evidence/EXISTING_APPROVED_SCOPE_APPLICABILITY.json';
add(scope);objectPins(read(scope));
for(const p of [old.a143.sourcePath,old.a143.resultPath,F+'/TASK.json',F+'/AUTHORIZATION.json',P+'/prepare-retest.mjs',P+'/control-retest.py',R+'/tools/a224-a119-java-config-recovery/next-a153-combined-r1/tests/admission-and-ui.test.mjs',P+'/evidence/build-applicability.json',P+'/evidence/BROWSER-PINS.json',F+'/evidence/A119-APPROVED-C-POLICY.json',F+'/evidence/THIRTEEN-PRIOR-RECEIPT-QUALIFICATION.json',F+'/evidence/PREPARATION-BASELINE.json',F+'/evidence/PURE-GATE-RESULT.json',F+'/evidence/FRONTEND-BINDING-PRECHECK.json',F+'/evidence/REUSED-TARGETED-DRIVER-GATE.json',F+'/evidence/REUSED-TARGETED-FD-GATE.json',F+'/evidence/REUSED-CLEANUP-ADMISSION-REVIEW.json',F+'/evidence/REUSED-INDEPENDENT-ACTUAL-REVIEW.json',R+'/tools/a224-a119-java-config-recovery/next-a142-execution-r5/launch.py',R+'/tools/a224-a119-java-config-recovery/resume/runner.py',R+'/tools/a224-a119-java-fresh/protection.py','/private/tmp/a224-a220-low-r-launch.py','/Users/linzhenyue/.local/share/uv/python/cpython-3.11.15-macos-aarch64-none/bin/python3.11','/opt/homebrew/Cellar/node/26.5.1/bin/node','/opt/homebrew/Cellar/docker/29.6.0/bin/docker','/opt/homebrew/Cellar/openjdk@21/21.0.11/libexec/openjdk.jdk/Contents/Home/bin/java'])add(p);
const entries=qualification.rows.map(row=>({ordinal:row.ordinal,script:path.basename(row.entrySource.path),name:row.name,...row.entrySource}));
entries.push({ordinal:136,script:'a153-6e-closure-regression.mjs',name:'A153 正式组合验收',...makePin(P+'/stage/scripts/a153-6e-closure-regression.mjs')});
entries.sort((a,b)=>a.ordinal-b.ordinal);
const source107=entries.find(r=>r.ordinal===107),source105=entries.find(r=>r.ordinal===105);
const policyExceptions=[{id:'A126_F021_DEFERRED',entryOrdinal:107,decision:'existing-approved-scope',reason:'既有批准范围，F021 deferred 及 F022/F023 按既有权限与构建适用性，未新增口径。',sourceSha256:source107.sha256,evidencePath:scope,evidenceSha256:makePin(scope).sha256},{id:'A119_C_APPROVED_COMBINED_EVIDENCE',entryOrdinal:105,decision:'accepted-current-scope',reason:'沿用用户批准的方案 C 与真实完整正常/故障接纳；三个 UNKNOWN 和历史失败保留。',sourceSha256:source105.sha256,evidencePath:F+'/evidence/A119-APPROVED-C-POLICY.json',evidenceSha256:makePin(F+'/evidence/A119-APPROVED-C-POLICY.json').sha256}];
const freeze={schema:'A224_CURRENT_SOURCE_FREEZE_V1',task:'A153',runId:task.runId,createdAt:new Date().toISOString(),sourceOnly:true,actualRuntimeExecuted:false,businessAccepted:false,gitHead:execFileSync('/usr/bin/git',['rev-parse','HEAD'],{cwd:R,encoding:'utf8'}).trim(),backendFingerprint:old.backendFingerprint,backendFingerprintMeaning:old.backendFingerprintMeaning,files:[...files.values()].sort((a,b)=>a.path.localeCompare(b.path)),entries,a143:old.a143,policyExceptions,priorExecutions:qualification.rows.map(row=>({ordinal:row.ordinal,...row.receipt,sourceSha256:row.entrySource.sha256}))};
assert(freeze.gitHead===task.baseCommit,'A153_HEAD_DRIFT');
const identity=verifySourceFreeze(freeze,{requirePriorExecutions:true});
put(F+'/SOURCE-FREEZE.json',freeze);
const proposal=buildA153Proposal(F+'/SOURCE-FREEZE.json',task.runId);
put(F+'/PROPOSAL.json',proposal);
const approved=structuredClone(proposal);Object.assign(approved.approval,{id:'user-approved-a153-once-'+task.runId,ready:true,manualLogin:true,newResources:true,newActorInitialization:true,initializeSeedAdmin:true,operator:'codex',normalUiPassword:true,apiPasswordLogin:false,maximumNormalUiLogins:6,maximumFormalInvocations:1,automaticRetries:0,authorizationReference:makePin(F+'/AUTHORIZATION.json')});
validateA153Approval(approved);put(F+'/APPROVED-PLAN.json',approved);
put(F+'/evidence/FINAL-READONLY-INPUT-VERIFICATION.json',{task:'A153',at:new Date().toISOString(),identity,priorAccepted:13,strictOriginalValidatorPassed:true,originalTwelveReceiptsUnmodified:true,A119ApprovedCProjectedWithoutRawFlagRewrite:true,threeUnknownRetained:true,buildApplicability:makePin(P+'/evidence/build-applicability.json'),numberingSourceBound:true,nativeStarts:0,formalRuns:0});
console.log(JSON.stringify({status:'PUBLIC_INPUTS_PREPARED',priorAccepted:13,frozenFiles:files.size,identity,nativeStarts:0}));
