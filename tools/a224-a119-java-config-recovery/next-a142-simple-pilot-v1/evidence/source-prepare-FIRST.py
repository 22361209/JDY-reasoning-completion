from pathlib import Path
import shutil,json,re
T=Path('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository/tools/a224-a119-java-config-recovery');B=T/'next-a142/finance-v6';P=T/'next-a142-simple-pilot-v1';P.mkdir(mode=0o700)
for name in ['scripts','candidate']:shutil.copytree(B/name,P/name)
for name in ['tests','evidence']: (P/name).mkdir(mode=0o700)
# Existing public-only builder, no automatic approval or readiness templates.
p=P/'scripts/build-document-proposals.mjs';s=p.read_text().replace("args.length===8","args.length===10&&args[8]==='--mode'&&['short','full'].includes(args[9])").replace("next-a142/finance-v6","next-a142-simple-pilot-v1")
s=s.replace("await add(fixtureIdsPath);", "await add(root+'/pilot-entry.mjs');await add(root+'/full-contract.json');await add(fixtureIdsPath);")
s=s.replace("inputs={proposalPath,ownedFixtureIds", "inputs={proposalPath,executionMode:args[9],ownedFixtureIds")
a=s.index(' const approval={');b=s.index("process.stdout.write",a);s=s[:a]+'}\n'+s[b:];p.write_text(s)
# Bind short/full to proposal input, approval digest, rebuilt native plan and driver.
p=P/'scripts/document-proposal.mjs';s=p.read_text().replace('backend:18742,frontend:15742,pg:54742,redis:63742','backend:19142,frontend:16142,pg:55142,redis:64142')
s=s.replace(" assert.equal(task,'A142');", " assert.equal(task,'A142');assert(['short','full'].includes(inputs.executionMode),'A142_PILOT_MODE_REQUIRED');")
s=s.replace(" return {schema:", " if(inputs.executionMode==='short')Object.assign(budget,{normalUiLogins:8,originalBusinessUiLogins:7,normalUiPositiveVoids:0,passwordUiSubmissions:8});\n return {executionMode:inputs.executionMode,schema:")
s=s.replace("approvalScope:'A224_'+task+'_ORIGINAL_TARGETED_SINGLE_FUTURE_RUN'", "approvalScope:inputs.executionMode==='short'?'A224_A142_SHORT_DRIVER_PILOT_SINGLE_FUTURE_RUN':'A224_'+task+'_ORIGINAL_TARGETED_SINGLE_FUTURE_RUN'")
s=s.replace("return {task:p.task,runId:p.runId", "return {executionMode:p.executionMode,task:p.task,runId:p.runId")
s=s.replace("originalBusinessUiLogins:10,totalNormalUiLogins:11", "originalBusinessUiLogins:p.budget.originalBusinessUiLogins,totalNormalUiLogins:p.budget.normalUiLogins,normalUiPositiveVoids:p.budget.normalUiPositiveVoids")
p.write_text(s)
# Manual operator retains exactly the old maxima for full; short has smaller exact budget.
p=P/'scripts/document-normal-ui-operator.mjs';s=p.read_text().replace("assert(loginCount<10,'DOCUMENT_UI_LOGIN_BUDGET')", "assert(loginCount<plan.admission.originalBusinessUiLogins,'DOCUMENT_UI_LOGIN_BUDGET')").replace("assert(voidCount<1&&type==='salesReturn'", "assert(voidCount<plan.admission.normalUiPositiveVoids&&type==='salesReturn'");p.write_text(s)
p=P/'scripts/document-manual-sessions.mjs';s=p.read_text().replace("browserExecutable,operator})", "browserExecutable,operator,businessLoginLimit=10,totalLoginLimit=11,voidLimit=1})")
s=s.replace("businessLogins<10", "businessLogins<businessLoginLimit").replace("assert(logins<11", "assert(logins<totalLoginLimit").replace("assert(voids<1&&type", "assert(voids<voidLimit&&type");p.write_text(s)
# Leaf: original 20 business function bodies remain untouched. Only orchestration,
# setup stage instrumentation and safe first-error fields are added.
p=P/'candidate/scripts/a142-sales-return-regression.mjs';s=p.read_text();needle='const rootDir = regressionTarget().repositoryRoot;'
s=s.replace(needle,"const executionMode = regressionTarget().executionMode;\nif (!['short','full'].includes(executionMode)) throw Error('A142_PILOT_MODE_REQUIRED');\nlet currentCheckpoint = 'LEAF_START';\nfunction checkpoint(value) { currentCheckpoint = value; regressionTarget().checkpoint(value); }\nasync function at(value, operation) { checkpoint(value); return operation(); }\n"+needle)
s=s.replace('  failure: null\n};','  failure: null,\n  firstFailure: null,\n  pilot: { mode: executionMode, logoutVerified: false, anonymousVerified: false, reloginVerified: false }\n};')
s=s.replace('    const actor = createIsolatedRoleSessionFixture(apiBase, {', '    checkpoint({admin:"ACTOR_ADMIN_CREATE",warehouse:"ACTOR_WAREHOUSE_CREATE",low:"ACTOR_LOW_CREATE",replayAdmin:"ACTOR_REPLAY_CREATE"}[key]);\n    const actor = createIsolatedRoleSessionFixture(apiBase, {')
s=s.replace('    await ownedAccountSet.registerActor(actor);', '    checkpoint({admin:"ACTOR_ADMIN_REGISTER",warehouse:"ACTOR_WAREHOUSE_REGISTER",low:"ACTOR_LOW_REGISTER",replayAdmin:"ACTOR_REPLAY_REGISTER"}[key]);\n    await ownedAccountSet.registerActor(actor);')
s=s.replace('    persistBusinessRecovery("actor-registered");', '    checkpoint("ACTOR_REGISTERED_RECOVERY_PERSIST");\n    persistBusinessRecovery("actor-registered");')
s=s.replace('  financialBaselines.set("public",', '  checkpoint("FINANCIAL_BASELINE_CAPTURE");\n  financialBaselines.set("public",',1)
s=s.replace('async function run() {','async function runFull() {')
# Preserve every original call but source-bind its checkpoint.
a=s.index('async function runFull() {');b=s.index('\nlet runError = null;',a);block=s[a:b]
for name in ['requireControlledInventoryFixture','setupFixtures','loginFixtures','verifyPermissions','verifyDraftCasNarrowCopy','verifyValidationGuards','verifyZeroAmountAuditRollback','verifyMainCnyChain','verifyUsdFullyReceivedChain','verifyPartiallyReceived','verifyConcurrentReturnAudit','verifyArLockConcurrency','verifyLifoReverseGuard','verifyRedAndSourceGuards','verifyInventoryAndRefundGuards','verifySaveVsSourceConcurrency','verifyVoid','verifyTenantIsolation','verifyListsAndOutput','verifyBrowser','closeMainReturn']:
 block=re.sub(r'await '+name+r'\(([^;\n]*)\);',lambda m:'await at("'+name.upper()+'", () => '+name+'('+m[1]+'));',block)
block=block.replace('  captureSharedStockBaseline();','  checkpoint("STOCK_BASELINE_CAPTURE"); captureSharedStockBaseline();').replace('  verifyOperationLogs();','  checkpoint("VERIFYOPERATIONLOGS"); verifyOperationLogs();')
short='''\nasync function runShort() {
  await mkdir(screenshotDir, { recursive: true });
  await at("REQUIRECONTROLLEDINVENTORYFIXTURE", () => requireControlledInventoryFixture());
  await at("SETUPFIXTURES", () => setupFixtures());
  await at("LOGINFIXTURES", () => loginFixtures());
  checkpoint("STOCK_BASELINE_CAPTURE"); captureSharedStockBaseline();
  const chain = await at("SHORT_CNY_SOURCE_CHAIN", () => createSalesChain("CNY"));
  await at("VERIFYMAINCNYCHAIN", () => verifyMainCnyChain(chain));
  checkpoint("SHORT_NORMAL_LOGOUT");
  const logout = await trackLogoutRequest(actorFixtures.admin.logout(cookies.admin));
  assert(logout.status === 200 && logout.bodyFinished === true && !manual.actorHandles.has(actorFixtures.admin.username), "A142_SHORT_NORMAL_LOGOUT_REQUIRED");
  evidence.pilot.logoutVerified = true;
  checkpoint("SHORT_ANONYMOUS_SESSION");
  const anonymous = await request("", "/api/system/session");
  assert(anonymous.status === 200 && anonymous.data?.authenticated === false, "A142_SHORT_ANONYMOUS_SESSION_REQUIRED");
  evidence.pilot.anonymousVerified = true;
  checkpoint("SHORT_NORMAL_RELOGIN");
  cookies.admin = await trackRequest(actorFixtures.admin.login("BLD-TEST"));
  await trackRequest(adminSessionReuse.remember({ actor: actorFixtures.admin, handle: cookies.admin, accountSetCode: "BLD-TEST" }));
  evidence.pilot.reloginVerified = true;
  await at("CLOSEMAINRETURN", () => closeMainReturn());
}
'''
s=s[:a]+block+short+s[b:]
s=s.replace('  await run();','  if (executionMode === "short") await runShort(); else await runFull();')
s=s.replace('evidence.failure = { message: controlledError(error), code: controlledError(error) };','evidence.failure = { message: controlledError(error), code: controlledError(error), checkpoint: currentCheckpoint };\n  evidence.firstFailure ??= { checkpoint: currentCheckpoint, code: controlledError(error), sqlState: null };')
s=s.replace('  const recordError = (phase, error) => errors.push({','  const recordError = (phase, error) => { evidence.firstFailure ??= { checkpoint: "CLEANUP_" + phase.toUpperCase().replaceAll(/[^A-Z0-9]+/g,"_"), code: controlledError(error), sqlState: null }; return errors.push({').replace('  });\n  let recoverySucceeded', '  }); };\n  let recoverySucceeded')
s=s.replace('      await recoverFailureSafeState();','      checkpoint("RESTORE_API");\n      await recoverFailureSafeState();')
s=s.replace('  await cleanup();','  checkpoint("LEAF_CLEANUP");\n  await cleanup();')
p.write_text(s)
# Fixed public report vocabulary. Codes are exact literals from public source,
# never a regex acceptance of arbitrary exception messages.
checkpoints={'UNCLASSIFIED','INITIALIZE','LOAD_BROWSER','NATIVE_ENTRY','NATIVE_CLEANUP','PRIVATE_INPUT_CLEANUP','LEAF_START','FINANCE_PRODUCER','FINANCE_RETAINED_VERIFY','FENCE_SCOPE','FENCE_OWNER_PUBLICATION','FENCE_CONTROL_COMMAND','FENCE_RESPONSE_PROOF','FENCE_COMPLETION_JOURNAL','ACTOR_CREATE_VALIDATE','ACTOR_CREATE_ACCOUNT_QUERY','ACTOR_CREATE_SQL','ACTOR_CREATE_CAS_CAPTURE','ACTOR_CREATE_JOURNAL','FULL_NORMAL_UI_COUNTS','SHORT_NORMAL_UI_COUNTS','RESTORE_API','RESTORE_STOCK'}
for m in re.finditer(r'(?:checkpoint|at)\("([A-Z0-9_]+)"',s):checkpoints.add(m[1])
for m in re.finditer(r'(?:admin|warehouse|low|replayAdmin):"([A-Z0-9_]+)"',s):checkpoints.add(m[1])
for phase in ['browser closure','before cleanup recovery persistence','recovery','logout','owned account request drain and ownership resolution','replay schema cleanup','public schema cleanup','fixture identity cleanup','fixture low role cleanup','residue assertion','residue count','owned account cleanup','after cleanup recovery persistence']:
 checkpoints.add('CLEANUP_'+re.sub('[^A-Z0-9]+','_',phase.upper()))
codes={'UNCLASSIFIED','A142_CONTROLLED_OPERATION_FAILED','A142_ASSERTION_FAILED','A142_SIMPLE_ENTRY_REFUSED'}
for f in list((B/'scripts').glob('*.mjs'))+list((P/'candidate/scripts').rglob('*.mjs')):
 for m in re.finditer(r'''["']((?:DOCUMENT_|A142_)[A-Z0-9_]+)["']''',f.read_text()):codes.add(m[1])
meta={'schemaVersion':1,'checkpoints':sorted(checkpoints),'codes':sorted(codes)};(P/'scripts/pilot-contract.json').write_text(json.dumps(meta,ensure_ascii=False,indent=2)+'\n')
(P/'scripts/pilot-contract.mjs').write_text('''import policy from './pilot-contract.json' with {type:'json'};
export const own=(v,k)=>{const d=v&&typeof v==='object'?Object.getOwnPropertyDescriptor(v,k):null;return d&&Object.hasOwn(d,'value')?d.value:undefined;};
export const safeCheckpoint=value=>policy.checkpoints.includes(value)?value:'UNCLASSIFIED';
export const safeCode=value=>value==='ERR_ASSERTION'?'A142_ASSERTION_FAILED':policy.codes.includes(value)?value:'UNCLASSIFIED';
export function safeFailure(error,checkpoint='UNCLASSIFIED'){return {checkpoint:safeCheckpoint(checkpoint),code:safeCode(own(error,'code')??own(error,'message')),sqlState:null};}
''')
# Driver retains original native safety APIs; this adds diagnostic checkpoints and
# mode-specific counts, never a new receiver or a second native engine.
p=P/'scripts/document-native-driver.mjs';s=p.read_text();s=s.replace("import assert from 'node:assert/strict';", "import assert from 'node:assert/strict';\nimport {safeFailure,safeCheckpoint} from './pilot-contract.mjs';")
s=s.replace("assert.equal(p.admission.originalBusinessUiLogins,10);assert.equal(p.admission.totalNormalUiLogins,11);", "assert(['short','full'].includes(p.executionMode));assert.equal(p.admission.originalBusinessUiLogins,p.executionMode==='short'?7:10);assert.equal(p.admission.totalNormalUiLogins,p.executionMode==='short'?8:11);assert.equal(p.admission.normalUiPositiveVoids,p.executionMode==='short'?0:1);")
s=s.replace("for(const key of ['ownedFixtureIds'", "for(const key of ['executionMode','ownedFixtureIds'")
s=s.replace("let financeProducer,fixtureRoute", "let checkpoint='NATIVE_ENTRY',firstFailure=null;const markCheckpoint=value=>{checkpoint=safeCheckpoint(value);};const captureFailure=error=>{firstFailure??=safeFailure(error,checkpoint);return firstFailure;};\n let financeProducer,fixtureRoute")
s=s.replace("await manual.closeAll()).resourcesRemaining", "await manual.closeAll()).resourcesRemaining")
s=s.replace("const temporary=root+`/owner-${ownerRevision}.pending`;", "const ownerText=JSON.stringify(o)+'\\n';assert.equal(Object.keys(o).length,23,'A142_OWNER_SCHEMA');assert(Buffer.byteLength(ownerText)<=1048576&&ownerText.length<=1048576,'A142_OWNER_ONE_MIB');\n const temporary=root+`/owner-${ownerRevision}.pending`;")
s=s.replace("await fd.writeFile(JSON.stringify(o)+'\\n')", "await fd.writeFile(ownerText)")
a=s.index(' async function fence(actor,action)');b=s.index(' async function frontend()',a);f=s[a:b]
f=f.replace('await scope();',"markCheckpoint('FENCE_SCOPE');await scope();",1).replace('await writeOwner(actor);',"markCheckpoint('FENCE_OWNER_PUBLICATION');await writeOwner(actor);").replace("const r=await io.command('docker'", "markCheckpoint('FENCE_CONTROL_COMMAND');const r=await io.command('docker'").replace('const e=JSON.parse(r.out);',"markCheckpoint('FENCE_RESPONSE_PROOF');const e=JSON.parse(r.out);").replace("journal({kind:'DOCUMENT_SERVER_FENCE'", "markCheckpoint('FENCE_COMPLETION_JOURNAL');journal({kind:'DOCUMENT_SERVER_FENCE'")
s=s[:a]+f+s[b:]
s=s.replace("browserExecutable:plan.browser.executablePath,onReceipt:", "browserExecutable:plan.browser.executablePath,businessLoginLimit:plan.admission.originalBusinessUiLogins,totalLoginLimit:plan.admission.totalNormalUiLogins,voidLimit:plan.admission.normalUiPositiveVoids,onReceipt:")
s=s.replace("persistSync:journal});", "persistSync:journal,markCheckpoint});")
s=s.replace("try{fixtureRoute=await financeProducer.prepare();const value=await leaf();await financeProducer.verifyRetained();", "try{markCheckpoint('FINANCE_PRODUCER');fixtureRoute=await financeProducer.prepare();const value=await leaf();if(value.firstFailure)firstFailure??={checkpoint:safeCheckpoint(value.firstFailure.checkpoint),code:safeFailure({code:value.firstFailure.code}).code,sqlState:null};markCheckpoint('FINANCE_RETAINED_VERIFY');await financeProducer.verifyRetained();")
s=s.replace("assert(c.normalUiLoginCount===11&&c.baselineSeedAdminUiLogins===1&&c.originalBusinessUiLogins===10", "markCheckpoint(plan.executionMode==='short'?'SHORT_NORMAL_UI_COUNTS':'FULL_NORMAL_UI_COUNTS');assert(c.normalUiLoginCount===plan.admission.totalNormalUiLogins&&c.baselineSeedAdminUiLogins===1&&c.originalBusinessUiLogins===plan.admission.originalBusinessUiLogins")
s=s.replace("c.normalUiVoidCount===1&&op.normalUiLoginSubmissions===10&&op.normalUiVoidSubmissions===1", "c.normalUiVoidCount===plan.admission.normalUiPositiveVoids&&op.normalUiLoginSubmissions===plan.admission.originalBusinessUiLogins&&op.normalUiVoidSubmissions===plan.admission.normalUiPositiveVoids")
s=s.replace("return {run,cleanup,get leafResult()", "return {run,cleanup,captureFailure,get leafResult()")
s=s.replace("evidence:()=>({task:plan.task,", "evidence:()=>({checkpoint,firstFailure,executionMode:plan.executionMode,task:plan.task,")
s=s.replace("ownedFixtureRoute:fixtureRoute,containerId:", "ownedFixtureRoute:fixtureRoute,markCheckpoint,containerId:")
s=s.replace("ownedFixtureRoute,containerId,fsIO=fs}", "ownedFixtureRoute,markCheckpoint=()=>{},containerId,fsIO=fs}")
s=s.replace("const target={apiOrigin:", "const target={executionMode:plan.executionMode,checkpoint:markCheckpoint,apiOrigin:")
p.write_text(s)
# Actor boundary subphases, keeping every SQL/CAS unchanged.
p=P/'scripts/document-owned-actors.mjs';s=p.read_text().replace('actorRecords,persistSync})','actorRecords,persistSync,markCheckpoint=()=>{}})')
s=s.replace("function create(apiBase,options){assert.equal", "function create(apiBase,options){markCheckpoint('ACTOR_CREATE_VALIDATE');assert.equal")
s=s.replace('const accounts=JSON.parse(sql(', "markCheckpoint('ACTOR_CREATE_ACCOUNT_QUERY');const accounts=JSON.parse(sql(")
s=s.replace(" sql(s);const stable=sql(", " markCheckpoint('ACTOR_CREATE_SQL');sql(s);markCheckpoint('ACTOR_CREATE_CAS_CAPTURE');const stable=sql(")
s=s.replace("created.set(pin.label,actor);persistSync(", "created.set(pin.label,actor);markCheckpoint('ACTOR_CREATE_JOURNAL');persistSync(")
p.write_text(s)
# Always return the available leaf and independent cleanup error. No generic catch
# can overwrite the first source checkpoint.
p=P/'scripts/run-document-native.mjs';s=p.read_text().replace("import assert from 'node:assert/strict';", "import assert from 'node:assert/strict';\nimport {safeFailure} from './pilot-contract.mjs';")
a=s.index('export async function runDocumentPlan');b=s.index('\nif(process.argv',a)
s=s[:a]+'''export async function runDocumentPlan(plan,{chromium,signal}={}){assertDocumentRuntime();validateDocumentPlan(plan);const driver=createDocumentNativeDriver(plan,{chromium,signal});let error,outcome=null,cleanup;const cleanupErrors=[];try{outcome=await driver.run();}catch(e){error=e;driver.captureFailure(e);}finally{try{cleanup=await driver.cleanup();}catch(e){cleanupErrors.push(safeFailure(e,'NATIVE_CLEANUP'));error??=e;}outcome??=driver.leafResult;}return {ok:!error&&outcome?.ok===true,kind:'ACTUAL_TARGETED_RESULT',task:plan.task,outcome,cleanup,evidence:driver.evidence(),cleanupErrors,...(error?{error:driver.evidence().firstFailure??safeFailure(error,'NATIVE_ENTRY')}:{})};}
''' +s[b:];p.write_text(s)
# Existing private cleanup remains original. Preserve returned body if private file
# closure fails after business/native completion rather than throwing it away.
p=P/'scripts/run-approved-document.mjs';s=p.read_text().replace("import assert from 'node:assert/strict';", "import assert from 'node:assert/strict';\nimport {safeFailure} from './pilot-contract.mjs';")
s=s.replace(" }catch(error){\n  if(initialized", " }catch(error){\n  if(result){result.ok=false;result.privateInputsRetained=true;result.error??=safeFailure(error,'PRIVATE_INPUT_CLEANUP');(result.cleanupErrors??=[]).push(safeFailure(error,'PRIVATE_INPUT_CLEANUP'));return result;}\n  if(initialized")
p.write_text(s)
# Reuse exact full success projection/artifact verifier, without old entry/receiver.
s=(T/'next-a142-execution-r5/bootstrap.mjs').read_text();s=s[:s.index('async function writeResult')];s=s.replace("import contract from './contract.json'", "import contract from '../full-contract.json'");s=s.replace("import {runApprovedDocument} from '../next-a142/finance-v6/scripts/run-approved-document.mjs';", "import {safeFailure,own as dataOwn} from './pilot-contract.mjs';")
s=s.replace("new URL('../next-a142/finance-v6/',import.meta.url)","new URL('../',import.meta.url)")
(P/'scripts/pilot-report.mjs').write_text(s)
contract=json.loads((T/'next-a142-execution-r5/contract.json').read_text())
for x in contract['sourceModules']:
 f=P/'candidate'/x['relative'];b=f.read_bytes();import hashlib;x['sha256']=hashlib.sha256(b).hexdigest();x['bytes']=len(b)
(P/'full-contract.json').write_text(json.dumps(contract,indent=2)+'\n')
print('PILOT_SOURCE_DRAFT_WRITTEN_NO_SOURCE_EXECUTION')
