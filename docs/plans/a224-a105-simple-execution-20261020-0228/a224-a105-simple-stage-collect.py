import datetime,hashlib,json,os,pathlib,shutil,stat,subprocess,time,re
R=pathlib.Path('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository');O=pathlib.Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a105-simple-execution-20261020-0228');D=R/'docs/plans'/O.name;A=R/'docs/plans/assets'/O.name;T=R/'tools/a224-a119-java-config-recovery';P1=T/'next-a105-simple-path-v1';P2=T/'next-a105-simple-path-r2';E1=O/'short/evidence';E2=O/'r2/short/evidence'
def need(v,c):
 if not v:raise RuntimeError(c)
def pin(p):
 p=pathlib.Path(p);s=p.lstat();need(stat.S_ISREG(s.st_mode) and not p.is_symlink() and p.resolve()==p,'PIN_PATH');h=hashlib.sha256()
 with p.open('rb') as f:
  for b in iter(lambda:f.read(1048576),b''):h.update(b)
 return {'path':str(p),'sha256':h.hexdigest(),'bytes':s.st_size}
def read(p):return json.loads(p.read_text())
def put(p,v):
 p.parent.mkdir(parents=True,exist_ok=True);fd=os.open(p,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
 with os.fdopen(fd,'w') as f:json.dump(v,f,ensure_ascii=False,indent=2);f.write('\n');f.flush();os.fsync(f.fileno())
def overwrite(p,v):p.write_text(json.dumps(v,ensure_ascii=False,indent=2)+'\n')
status='FAILED_TWO_SHORTS_RESTORE_GUARD_RETAINED_INDEPENDENT_DIAGNOSIS';attempts=[]
for E in [E1,E2]:
 outer=read(E/'A105-OUTER-RESULT.json');finite=read(E/'A105-EXECUTION-RESULT.json');post=read(E/'POSTFLIGHT.json');review=read(E/'ACTUAL-REVIEW.json');life=outer['lifecycle']
 need(outer['status']=='FAILED_RETAIN' and not outer['ok'] and not outer['wholeOrdinalAccepted'] and not finite['original13Accepted'],'FAILED_EXPECTED');need(all(life[k] for k in ['closed','childClosed','processGroupEmpty','outputDescriptorsClosed']) and life['exitCode']==1 and not life['cancelled'] and not life['failureCode'],'CLOSED_NATURALLY');need(outer['resultPin']==pin(E/'A105-EXECUTION-RESULT.json') and not outer['collectionErrors'],'RESULT_PIN');need(review['recordAccepted'] and not review['wholeOrdinalAccepted'] and post['sourceFilesVerified']==6343 and post['preexistingResourcesPreserved'],'REVIEW_PROTECTION')
 need(not post['ownedResourcesAndCredentialsRemoved'] and len(post['additions']['containers'])==len(post['additions']['volumes'])==2 and len(post['additions']['networks'])==1 and sum(x['exists'] for x in post['privateFileMetadata'])==4,'EXPECTED_RETAIN');need(finite['firstFailure']['stage']=='BUSINESS_RESTORE' and finite['evidence']['normalLogoutCount']==1,'FIRST_RESTORE_LOGOUT')
 attempts.append({'mode':'short','runId':finite['runId'],'resultPin':pin(E/'A105-EXECUTION-RESULT.json'),'outerPin':pin(E/'A105-OUTER-RESULT.json'),'actualReviewPin':pin(E/'ACTUAL-REVIEW.json'),'postflightPin':pin(E/'POSTFLIGHT.json'),'firstFailure':finite['firstFailure'],'restorationErrors':finite['restorationErrors'],'cleanupErrors':finite['cleanupErrors'],'durationSeconds':(life['endedNs']-life['startedNs'])/1e9,'normalUiLogins':finite['evidence']['operator']['agentLoginSubmissions'],'sensitiveVoidSubmissions':finite['evidence']['operator']['sensitiveVoidSubmissions'],'normalLogouts':finite['evidence']['normalLogoutCount'],'requestsCompleted':finite['evidence']['requests']['completed'],'requestsConsumed':finite['evidence']['requests']['consumed'],'counts':post['counts'],'retainedNative':post['additions'],'retainedPrivateInputs':4,'restorationCommitOutcome':'UNKNOWN','wholeOrdinalAccepted':False})
need(attempts[0]['counts']=={'containers':43,'volumes':41,'networks':21} and attempts[1]['counts']=={'containers':45,'volumes':43,'networks':22},'COUNTS')
need(read(E2/'PSQL-RECEIPT-PROJECTION.json')['originalGuard']=='A105_NEW_OWN_ACTOR_LOGS_ONLY' and read(E2/'LOG-GUARD-PROJECTION.json')['status']=='A105_LOG_GUARD_REFUSED','DIAGNOSTIC_SCOPE')
lookups=[{x['path']:x for x in read(E.parent/'SOURCE-FREEZE.json')['files']} for E in [E1,E2]];preserved=[]
for q in [R/'docs/09-交接清单.md',R/'docs/12-当前批次验收清单.md',O/'CURRENT-14-STATUS.json']:
 actual=pin(q);need(all(actual=={k:x[str(q)][k] for k in ['path','sha256','bytes']} for x in lookups),'FROZEN_BEFORE_UPDATE');relative=q.relative_to(R) if q.is_relative_to(R) else pathlib.Path('external')/q.name;dest=O/'evidence/frozen-public-inputs'/relative
 if dest.suffix=='.md':dest=dest.with_name(dest.name+'.txt')
 dest.parent.mkdir(parents=True,exist_ok=True);need(not dest.exists(),'PRESERVATION_EXISTS');shutil.copyfile(q,dest);dest.chmod(0o600);preserved.append({'originalFrozenPin':actual,'preservedPin':pin(dest)})
put(O/'evidence/FROZEN-PUBLIC-INPUTS-PRESERVATION.json',{'task':'A105','files':preserved,'shortFreezeFiles':[len(x) for x in lookups],'allOtherFrozenBytesUnchanged':True,'frozenMarkdownArchivedAsTextWithoutByteChanges':True})
receipt={'task':'A105','ordinal':93,'status':status,'wholeOrdinalAccepted':False,'businessAccepted':False,'fullBusinessRestorationAccepted':False,'resourceCleanupAccepted':False,'driverUsableAccepted':False,'a224AcceptedItems':10,'a224PendingItems':4,'totalOriginalBusinessInvocations':39,'pilotShortBusinessInvocations':3,'totalActualBusinessInvocationsIncludingPilots':42,'stageActualInvocations':2,'stageOriginalInvocations':0,'stageShortInvocations':2,'attempts':attempts,'stageNativeBusinessSeconds':sum(x['durationSeconds'] for x in attempts),'firstFailureRetained':True,'cleanupNeverReplacesPrimary':True,'newRetainedNative':{k:sum((x['retainedNative'][k] for x in attempts),[]) for k in ['containers','volumes','networks']},'retainedPrivateInputs':8,'retainedActorCount':None,'retainedActorCountReason':'not reobserved after failed restoration; no invented cleanup conclusion','nativeCounts':attempts[-1]['counts'],'original6343Preserved':True,'frozenPublicInputsPreserved':True,'historicalUnknownsPreserved':True,'oldUnknownCleared':False,'restorationCommitOutcome':'UNKNOWN','fullRuns':0,'newBuilds':0,'pushMergeDeploy':0,'sourceFix':'Original restore naked CASE repaired by two parentheses; actual constant READ ONLY contrast confirmed. Subsequent actual reaches original ownership guard.','currentRootCause':'Original A105_NEW_OWN_ACTOR_LOGS_ONLY guard refused; exact subpredicate unproven.','staticContractConflict':'Product LOGIN empty Map becomes SQL NULL / JSON null while old guard requires empty objects; do not change until finite case qualified.','failedDiagnosticPin':pin(E2/'LOG-GUARD-PROJECTION.json'),'diagnosticAttemptPin':pin(E2/'LOG-GUARD-ATTEMPT.json'),'privateReadCompletionUnknown':True,'rawPrivateExported':False,'nextStep':'Independent A105 diagnosis only; stop wrapper patching. Next formal stage A220 after checkpoint save. A153 last; A225 not started.'}
put(O/'ROOT-FAILURE.json',receipt)
ledger=read(O/'CURRENT-14-STATUS.json');ledger['createdAt']=datetime.datetime.now(datetime.timezone.utc).isoformat();ledger['counts'].update(wholeItemsNewlyAccepted=10,pendingWholeItems=4,newRealRuns=39,pilotShortBusinessRuns=3,totalActualBusinessInvocationsIncludingPilots=42,a105RetainedPgLogClassificationRuns=2,a105ConstantReadOnlyParserDiagnosticRuns=1,a105ConstantReadOnlyParserConnections=3,a105OfflinePsqlReceiptProjectionRuns=1,a105OfflineGuardProjectionAttempts=1)
ledger['priorCurrentAttempts']+=[ledger['latestCurrentAttempt'],pin(E1/'A105-OUTER-RESULT.json')];ledger['latestCurrentAttempt']=pin(E2/'A105-OUTER-RESULT.json');ledger['currentActualInvocationAccounting']='39 original targeted business invocations remain unchanged; prior A142 short1 + A105 failed short2 =3 shorts;42 total. Readonly diagnostics and offline projections are separate.';ledger['latestCurrentAuxiliaryDiagnostic']=pin(E2/'LOG-GUARD-PROJECTION.json')
x=next(x for x in ledger['items'] if x['ordinal']==93);old={k:v for k,v in x.items() if k!='priorAttempts'};x.setdefault('priorAttempts',[]).append(old);x.update(wholeItemStatus=status,wholeOrdinalAccepted=False,businessAccepted=False,fullBusinessRestorationAccepted=False,resourceCleanupAccepted=False,pilotShortRuns=2,stageOriginalInvocations=0,stageActualInvocations=2,currentShortAttempts=attempts,runId=attempts[-1]['runId'],failureReceipt=pin(O/'ROOT-FAILURE.json'),independentReview=pin(E2/'ACTUAL-REVIEW.json'),postflight=pin(E2/'POSTFLIGHT.json'),entry=pin(P2/'entry.mjs'),receiver=pin(P2/'stage/scripts/a105-mode.mjs'),currentResourceProposal=pin(E2/'A105-PLAN.json'),actualAgentLogins=1,actualSensitiveSubmissions=0,actualHumanLogins=0,actualNormalHttpLogouts=1,oldUnknownCleared=False,restorationCommitAttempts=None,restorationCommitAttemptObserved=True,restorationCommitOutcome='UNKNOWN',restorationCommitCountReason='Each short observed commitAttempted=true; exact count and COMMIT/ROLLBACK not proven.',nextStep=receipt['nextStep'])
ledger['activeStage']={'task':'A105','ordinal':93,'status':status,'receipt':pin(O/'ROOT-FAILURE.json'),'phase':'STAGE_SAVE_PENDING','nextEligibleItem':'A220'}
for q in [O/'CURRENT-14-STATUS.json',D/'CURRENT-14-STATUS.json']:overwrite(q,ledger)
for n in ['TASK-AMENDMENT-R2.json','PHASE1-ASSESSMENT.json']:
 q=D/n;need(not q.exists(),'DOC_EXISTS');shutil.copyfile(O/n,q)
statusrecord={'task':'A105','status':status+'_STAGE_SAVE_PENDING','wholeOrdinalAccepted':False,'a224AcceptedItems':10,'pending':4,'rootReceipt':pin(O/'ROOT-FAILURE.json'),'historicalUnknownsPreserved':True,'next':'A220 after local checkpoint; A105 independent diagnosis'}
for q in [O/'STATUS.json',D/'STATUS.json']:put(q,statusrecord)
result='''A105简化执行路径阶段：FAILED_TWO_SHORTS_RESTORE_GUARD_RETAINED_INDEPENDENT_DIAGNOSIS。A224仍10/14，原13项实际调用0次。

P1短流程完成真实库存调整、订单建审、正常UI和注销，但在恢复SQL裸CASE处失败。两括号最小修复先经实际只读常量对照确认；R2短流程随后触发原A105_NEW_OWN_ACTOR_LOGS_ONLY保护断言，命令code3、closed=true、timedOut=false。两个首错与恢复/清理错误分别完整保留，不能判短流程或整项通过。

产品LOGIN空状态NULL与旧guard要求{}的源码合同冲突已独立确认；现有现场有限布尔投影返回REFUSED，仅能证明越过公共准入，不能断言私有正文未读，也未得到onlyFailure结论。停止追加外围包装器修补，A105转独立诊断，后续不得盲跑或放宽保护。下一主线A220，A153最后，A225未启动。

两轮父子进程、组、FD、后端/前端/浏览器均闭合；恢复COMMIT/ROLLBACK持续UNKNOWN。新增4容器/4卷/2网络和8份私密输入保留。旧41C39V20N与原6343文件保全，当前45C43V22N。两个冻结集的3个可变公开文件原字节已另存，旧MD只改归档后缀为.md.txt以免重解释链接；其他冻结输入字节不变。没有清理或覆盖旧未知现场。

累计原条目业务调用39；A142短1加A105短2共3次短调用，实际业务调用合计42。恢复断言、权限、105表raw-row/编号/库存CAS、身份、原1MiB上限与精确清理要求均保留；离线检查不替代业务验收。复用既有构建，项目full/新build/push/merge/deploy均0。阶段仅一次归档、本地commit、bundle与bare恢复tree核对；最终receipt在外部交付目录。
'''
for q in [O/'RESULT.md',D/'RESULT.md']:q.write_text(result)
q=R/'docs/09-交接清单.md';s=q.read_text();end=s.index('\n---\n',4)+5;q.write_text(s[:end]+'\n**A105阶段未通过，累计仍10/14。** 两次短流程恢复失败，原13未运行；停止外围修补，A105独立诊断，下一主线A220。见 `plans/'+O.name+'/RESULT.md`。历史证据和未知现场保留。\n'+s[end:])
q=R/'docs/12-当前批次验收清单.md';q.write_text(q.read_text()+'\n## A105简化执行路径阶段结果\n\n'+result)
started=time.monotonic();p=subprocess.run(['/opt/homebrew/Cellar/node/26.5.1/bin/node','scripts/docs-governance-check.mjs'],cwd=R,capture_output=True,text=True)
for n,s in [('GOVERNANCE-STDOUT.txt',p.stdout),('GOVERNANCE-STDERR.txt',p.stderr)]:(O/n).write_text(s)
put(O/'GOVERNANCE-CHECK.json',{'task':'A105','exitCode':p.returncode,'passed':p.returncode==0,'elapsedSeconds':time.monotonic()-started,'stdoutPin':pin(O/'GOVERNANCE-STDOUT.txt'),'stderrPin':pin(O/'GOVERNANCE-STDERR.txt'),'inheritedKnownErrors':2236,'classificationPendingIndependentReview':True})
# Only approved public artifact roots; never credentials, native journals, private stdout/stderr or business rows.
sources=[]
for q in O.rglob('*'):
 if q.is_file() and q.suffix in ['.json','.md','.txt','.py','.patch'] and not any(x.startswith('.') for x in q.relative_to(O).parts):sources.append((q,q.relative_to(O)))
for E,label in [(E1,'p1'),(E2,'r2')]:
 plan=read(E/'A105-PLAN.json');root=pathlib.Path(plan['sourceRoot'])/'verification/playwright';shots=sorted(root.glob('a105-lifecycle-danger-dialog-*.png'));need(len(shots)==1,'MASKED_SCREENSHOT_EXACT')
 q=shots[0];need(q.read_bytes()[:8]==b'\x89PNG\r\n\x1a\n','PNG');sources.append((q,pathlib.Path('screenshots')/label/q.name))
origins=[]
for q,rel in sorted(sources,key=lambda r:str(r[1])):
 dest=A/rel;dest.parent.mkdir(parents=True,exist_ok=True);need(not dest.exists(),'ARCHIVE_EXISTS');shutil.copyfile(q,dest);dest.chmod(0o600);origins.append({'sourcePin':pin(q),'archiveRelative':str(dest.relative_to(R))})
put(O/'ARCHIVE-ORIGINS.json',{'task':'A105','publicOnly':True,'rawJournalsPrivateStreamsCredentialsAndSqlRowsCopied':False,'files':origins})
helpers=['a224-current-a105-simple.json','a224-current-a105-simple-r2.json','a224-a105-simple-baseline.py','a224-a105-simple-prepare.py','a224-a105-simple-protection.py','a224-a105-simple-launch.py','a224-a105-simple-r2-baseline.py','a224-a105-simple-r2-prepare.py','a224-a105-simple-r2-protection.py','a224-a105-simple-r2-launch.py','a224-a105-pg-log-classifier.py','a224-a105-pg-log-words.py','a224-a105-constant-case-parser.py','a224-a105-r2-psql-receipt.py','a224-a105-r2-logguard.py',pathlib.Path(__file__).name,'a224-a105-simple-checkpoint-save.py']
for n in helpers:
 q=pathlib.Path('/private/tmp')/n;dest=D/n;need(q.is_file() and not dest.exists(),'HELPER');shutil.copyfile(q,dest)
stage=set()
for root in [P1,P2,D,A]:stage.update(q for q in root.rglob('*') if q.is_file())
stage.update([R/'docs/09-交接清单.md',R/'docs/12-当前批次验收清单.md'])
for q in stage:need('__pycache__' not in q.parts and not q.is_symlink(),'STAGE_SCOPE')
manifest={'task':'A105','status':'EXACT_FAILED_STAGE_CHECKPOINT_FILES','baseCommit':read(O/'TASK.json')['baseCommit'],'files':[{'relative':str(q.relative_to(R)),**pin(q)} for q in sorted(stage)],'publicArchiveFiles':len(origins),'archiveOriginsPin':pin(O/'ARCHIVE-ORIGINS.json'),'acceptedItems':10,'pendingItems':4,'actualBusinessCalls':42,'originalBusinessCalls':39,'pilotShortBusinessCalls':3,'stageActualCalls':2,'stageOriginalCalls':0,'wholeOrdinalAccepted':False,'documentationGovernancePassed':p.returncode==0,'allStageChecksPassed':False,'privateInputsExcluded':True,'futureA220CandidateExcluded':True}
put(O/'CHECKPOINT-FILES.json',manifest);print(json.dumps({'files':len(stage),'publicArchiveFiles':len(origins),'manifestPin':pin(O/'CHECKPOINT-FILES.json'),'governanceExitCode':p.returncode,'accepted':10,'totalBusinessInvocations':42}))
