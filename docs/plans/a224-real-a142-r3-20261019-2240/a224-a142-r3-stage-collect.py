import datetime,hashlib,json,os,pathlib,shutil,stat
R=pathlib.Path('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository');T=R/'tools/a224-a119-java-config-recovery';C=json.loads(pathlib.Path('/private/tmp/a224-current-a142-r3.json').read_text());O=pathlib.Path(C['outputRoot']);D=pathlib.Path(C['docRoot']);E=O/'evidence';A=R/'docs/plans/assets'/O.name;P=pathlib.Path(C['package']);W=T/'next-a142-execution-r5'
def need(v,c):
 if not v:raise RuntimeError(c)
def pin(q):
 q=pathlib.Path(q);s=q.lstat();need(stat.S_ISREG(s.st_mode) and not q.is_symlink() and q.resolve()==q,'PIN_PATH');b=q.read_bytes();return {'path':str(q),'sha256':hashlib.sha256(b).hexdigest(),'bytes':len(b)}
def read(q):return json.loads(q.read_text())
def put(q,v):
 q.parent.mkdir(parents=True,exist_ok=True);fd=os.open(q,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
 with os.fdopen(fd,'w') as f:json.dump(v,f,ensure_ascii=False,indent=2);f.write('\n');f.flush();os.fsync(f.fileno())
def overwrite(q,v):q.write_text(json.dumps(v,ensure_ascii=False,indent=2)+'\n')
outer=read(E/'A142-OUTER-RESULT.json');finite=read(E/'A142-RESULT.json');post=read(E/'POSTFLIGHT.json');review=read(E/'ACTUAL-REVIEW.json');life=outer['lifecycle'];run=outer['runId'];duration=(life['endedNs']-life['startedNs'])/1e9
need(outer['status']=='FAILED_RETAIN' and life['closed'] and life['exitCode']==1 and outer['resultPin'] is None and finite['unknown'] and not finite['ok'],'FAILED_FACTS');need(review['recordAccepted'] and not review['wholeOrdinalAccepted'] and review['openP2']==1,'FAILED_REVIEW');need(finite['assertionCount']==11 and not any(r['passed'] for r in finite['groups']) and finite['actorsRemaining']==2 and finite['recoveryErrors']==1,'FINITE_COUNTS');need(post['sourceFilesVerified']==6343 and post['frozenFilesVerified']==1514 and post['preexistingResourcesPreserved'] and post['counts']=={'containers':36,'volumes':35,'networks':18},'PROTECTION')
lookup={x['path']:x for x in read(O/'SOURCE-FREEZE.json')['files']};preserved=[]
for q in [R/'docs/09-交接清单.md',R/'docs/12-当前批次验收清单.md',O/'CURRENT-14-STATUS.json']:
 need(pin(q)=={k:lookup[str(q)][k] for k in ['path','sha256','bytes']},'FROZEN_PRE_UPDATE_DRIFT');dest=E/'frozen-public-inputs'/(q.relative_to(R) if q.is_relative_to(R) else pathlib.Path('external')/q.name);dest.parent.mkdir(parents=True,exist_ok=True);need(not dest.exists(),'PRESERVATION_EXISTS');shutil.copyfile(q,dest);os.chmod(dest,0o600);preserved.append({'originalFrozenPin':lookup[str(q)],'preservedPin':pin(dest)})
put(E/'FROZEN-PUBLIC-INPUTS-PRESERVATION.json',{'task':'A142','runId':run,'files':preserved,'otherFrozenInputsUnchanged':1511,'historicalUnknownsPreserved':True})
failure={'task':'A142','ordinal':121,'runId':run,'status':'FAILED_EARLY_CONTROLLED_OPERATION_RETAINED','wholeOrdinalAccepted':False,'businessAccepted':False,'fullBusinessRestorationAccepted':False,'resourceCleanupAccepted':False,'reuseApproved':False,'oldUnknownCleared':False,'a224AcceptedItems':8,'a224PendingItems':6,'totalActualBusinessInvocations':35,'stageActualInvocations':1,'actualSeconds':duration,'coverageGroupsPassed':0,'coverageGroupsRequired':20,'successfulAssertionRecords':11,'normalUiLogins':2,'seedUiLogins':1,'businessUiLogins':1,'normalUiVoids':0,'humanLogins':0,'apiPasswordSubmissions':0,'actorsCreated':2,'actorsRemaining':2,'cleanupPhaseErrors':5,'recoveryErrors':1,'firstBusinessFailureCauseProven':False,'outerFiniteResultAccepted':False,'knownRuntimeP2':'FAILED recoveryErrors1 rejected by shared PASS limit0; null fields permitted. Historical outer/refusal unchanged.','retainedNativeIdentities':post['additions'],'nativeCounts':post['counts'],'retainedPrivateInputs':5,'ownerBytes':735068,'ownerUpperBound':735114,'ownerWithinOriginal1MiB':True,'original6343Preserved':True,'frozen1514PreservedViaThreeFileMap':True,'processGroupAndDescriptorsClosed':True,'nativeTestBrowserProcesses':0,'frontendClosed':True,'backendDatabaseRedisRetained':True,'resultPin':pin(E/'A142-RESULT.json'),'outerPin':pin(E/'A142-OUTER-RESULT.json'),'actualReviewPin':pin(E/'ACTUAL-REVIEW.json'),'postflightPin':pin(E/'POSTFLIGHT.json'),'fullRuns':0,'newBuilds':0,'pushMergeDeploy':0,'next':'A136 P6/W5 source accepted, fresh proposal prepared; next original9+7 after current baseline and independent admission. A142 limited early leaf projection, no blind original20 retry. A105 nested UI-boundary minimum source; A119 guard categories; A220 compact-owner limited diagnosis.'};put(O/'ROOT-FAILURE.json',failure)
ledger=read(O/'CURRENT-14-STATUS.json');ledger['createdAt']=datetime.datetime.now(datetime.timezone.utc).isoformat();ledger['counts']['newRealRuns']=35;ledger['priorCurrentAttempts'].append(ledger['latestCurrentAttempt']);ledger['latestCurrentAttempt']=pin(E/'A142-OUTER-RESULT.json');ledger['currentActualInvocationAccounting']='Prior34 + A142r3 original20 native1 =35. Minimum source seams, file-only projections and A119 synthetic arm are not original business invocations or whole acceptance.'
x=next(x for x in ledger['items'] if x['ordinal']==121);keep={'ordinal','name','batch','manualSuccessfulLogins','additionalSensitivePasswordForms','staticCountsOnly','existingPartialEvidence','authenticationOperator','priorAttempts','newRealRuns'};old={k:v for k,v in x.items() if k not in ['priorAttempts']};history=x.get('priorAttempts',[]);history.append(old);runs=x.get('newRealRuns',0)+1
for k in list(x):
 if k not in keep:x.pop(k)
x.update(priorAttempts=history,newRealRuns=runs,wholeItemStatus=failure['status'],wholeOrdinalAccepted=False,businessAccepted=False,resourceCleanupAccepted=False,fullBusinessRestorationAccepted=False,runId=run,entry=pin(W/'launch.py'),receiver=pin(W/'bootstrap.mjs'),currentResourceProposal=pin(pathlib.Path(C['proposalDir'])/'A142-PROPOSAL.json'),failureReceipt=pin(O/'ROOT-FAILURE.json'),independentReview=pin(E/'ACTUAL-REVIEW.json'),postflight=pin(E/'POSTFLIGHT.json'),actualAgentLogins=2,actualSensitiveSubmissions=0,actualHumanLogins=0,coverageGroupsPassed=0,assertionRecordsSuccessful=11,retainedActors=2,oldUnknownCleared=False,knownRuntimeP2=failure['knownRuntimeP2'],nextStep=failure['next'])
ledger['activeStage']={'task':'A142','ordinal':121,'status':'FAILED_STAGE_SAVE_A136_NEXT','failureReceipt':pin(O/'ROOT-FAILURE.json')}
for q in [O/'CURRENT-14-STATUS.json',D/'CURRENT-14-STATUS.json']:overwrite(q,ledger)
status={'task':'A142','status':'FAILED_STAGE_SAVE_PENDING','wholeOrdinalAccepted':False,'a224AcceptedItems':8,'pending':6,'actualBusinessCalls':35,'failureReceipt':pin(O/'ROOT-FAILURE.json'),'resourceCleanupAccepted':False,'knownRuntimeP2':1,'oldUnknownCleared':False}
for q in [O/'STATUS.json',D/'STATUS.json']:put(q,status)
result=f'''A142 ordinal121 r3未通过。A224仍8/14、剩余6项，实际原条目调用累计35次。

本次耗时{duration:.6f}秒、exit1，非watchdog超时/取消，child/group/输出FD已闭合。仅11成功断言记录、0/20coverage、1seed+1business正常UI登录、VOID0；2身份创建并保留。原20/截图/完整财务stock编号回放/身份恢复及清理均未通过。

主失败归一为A142_CONTROLLED_OPERATION_FAILED，完整业务首因尚未定位；sessionClosure=true不能代替requestsDrained/恢复。cleanup阶段错误5、恢复错误1。Wr5有限结果接收器又将FAILED恢复错误1与PASS上限0比较，确定P2使outer resultPin/finiteResult=null；FAILED null字段本来允许，root先前null猜测撤回。公开有限结果另存并独立接纳失败记录，不篡改原outer或降低PASS标准。

完整owner实际735068、上界735114，在原1MiB内；载荷不是本次已证明首因。原6343/1514经3可变公开输入保存映射保全。原33C33V17N全留；新增3容器2卷1网、5个0600私密输入保留，当前36C35V18N。backend18742/PG54742/Redis63742运行；frontend15742、测试浏览器和进程组FD闭合，失败状态不复用。

下一主线已具备源码审查与fresh提案的A136 P6/W5，核新基线/完整owner/正式准入后执行原9+7。A142有限早期叶投影；A105外UI快照包装最小修正已pure证明但业务未重跑；A119修空marker并分类11拒绝；A220仅有限compact owner诊断。共享DB/权限/browser真实串行；A153只预检，A225未激活。

阶段归档、本地commit、bundle/bare-tree恢复核验各一次；原业务验收恢复要求不省略。新构建/full/push/合并/部署均0。
'''
for q in [O/'RESULT.md',D/'RESULT.md']:q.write_text(result)
q=R/'docs/09-交接清单.md';s=q.read_text();end=s.index('\n---\n',4)+5;q.write_text((s[:end]+'\n**A142 r3失败检查点：仍8/14、调用35。** 117.908951秒早期失败，11断言/0of20/2UI/2身份留，业务首因未明；另FAILED recoveryErrors1被PASS0接收上限拒绝P2保留。新3C2V1N/5输入保留，global36C35V18N，原33/33/17与6343/1514保全，进程/浏览器/frontend闭合。下一A136 P6/W5；A142转有限诊断。见 `plans/'+O.name+'/RESULT.md`。以下为历史。\n'+s[end:]).rstrip()+'\n')
q=R/'docs/12-当前批次验收清单.md';s=q.read_text().replace('title: A224 A142 r3真实验收准备','title: A224 A142 r3失败检查点',1).replace('# A224 A142 r3真实验收准备','# A224 A142 r3失败检查点',1).replace('A142 ordinal121 r3当前准入准备：','以下为A142 r3启动前历史准备，已由末尾失败检查点取代：A142 ordinal121 r3：',1);q.write_text((s+'\n## A142 r3失败检查点\n\n'+result).rstrip()+'\n')
sources=[O/n for n in ['TASK.json','SOURCE-FREEZE.json','EXECUTION-SPEC.json','CURRENT-14-STATUS.json','ROOT-FAILURE.json','RESULT.md','STATUS.json']]+[q for q in E.rglob('*') if q.is_file() and q.suffix in ['.json','.md']]
sources.append(O.parent/'a224-real-a105-r3-20261019-2110/evidence/A142-V6-WR5-INDEPENDENT-REVIEW.json');origins=[]
for q in sorted(set(sources)):
 relative=q.relative_to(O) if q.is_relative_to(O) else pathlib.Path('inherited')/q.name;dest=A/relative;dest.parent.mkdir(parents=True,exist_ok=True);need(not dest.exists(),'ARCHIVE_EXISTS');shutil.copyfile(q,dest);os.chmod(dest,0o600);origins.append({'sourcePin':pin(q),'archiveRelative':str(dest.relative_to(R))})
put(O/'ARCHIVE-ORIGINS.json',{'task':'A142','publicOnly':True,'rawJournalsPrivateStreamsAndCredentialsCopied':False,'files':origins})
stage=set()
for root in [P,W,D,A]:stage.update(q for q in root.rglob('*') if q.is_file())
for q in [pathlib.Path('/private/tmp/a224-a142-r3-activate.py'),pathlib.Path('/private/tmp/a224-a142-r3-public-preparation.py'),pathlib.Path('/private/tmp/a224-a142-r3-protection.py'),pathlib.Path(__file__).resolve()]:
 dest=D/q.name;need(not dest.exists(),'HELPER_EXISTS');shutil.copyfile(q,dest);stage.add(dest)
stage.update([R/'docs/09-交接清单.md',R/'docs/12-当前批次验收清单.md'])
for q in stage:need('__pycache__' not in q.parts and not q.is_symlink(),'STAGE_PATH')
manifest={'task':'A142','status':'EXACT_FAILED_STAGE_CHECKPOINT_FILES','baseCommit':C['baseCommit'],'files':[{'relative':str(q.relative_to(R)),**pin(q)} for q in sorted(stage)],'publicArchiveFiles':len(origins),'archiveOriginsPin':pin(O/'ARCHIVE-ORIGINS.json'),'acceptedItems':8,'pendingItems':6,'actualBusinessCalls':35,'stageActualCalls':1,'wholeOrdinalAccepted':False,'knownRuntimeP2':1,'futureSourceCandidatesExcluded':True,'privateStreamsCredentialsAndNativePlanExcluded':True};put(O/'CHECKPOINT-FILES.json',manifest);print(json.dumps({'files':len(stage),'publicArchiveFiles':len(origins),'manifestPin':pin(O/'CHECKPOINT-FILES.json'),'accepted':8,'calls':35,'actualSeconds':duration}))
