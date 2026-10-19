import datetime,hashlib,json,os,pathlib,shutil,stat
R=pathlib.Path('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository');T=R/'tools/a224-a119-java-config-recovery';C=json.loads(pathlib.Path('/private/tmp/a224-current-a136-r3.json').read_text());O=pathlib.Path(C['outputRoot']);D=pathlib.Path(C['docRoot']);E=O/'evidence';A=R/'docs/plans/assets'/O.name;P=pathlib.Path(C['package']);W=pathlib.Path(C['wrapper']);N=O.parent/'a224-real-a136-20261019-2049/revision-r2/evidence'
def need(v,c):
 if not v:raise RuntimeError(c)
def pin(q):
 q=pathlib.Path(q);s=q.lstat();need(stat.S_ISREG(s.st_mode) and not q.is_symlink() and q.resolve()==q,'PIN_PATH');b=q.read_bytes();return {'path':str(q),'sha256':hashlib.sha256(b).hexdigest(),'bytes':len(b)}
def read(q):return json.loads(q.read_text())
def put(q,v):
 q.parent.mkdir(parents=True,exist_ok=True);fd=os.open(q,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
 with os.fdopen(fd,'w') as f:json.dump(v,f,ensure_ascii=False,indent=2);f.write('\n');f.flush();os.fsync(f.fileno())
def overwrite(q,v):q.write_text(json.dumps(v,ensure_ascii=False,indent=2)+'\n')
outer=read(E/'A136-OUTER-RESULT.json');finite=read(E/'A136-RESULT.json');post=read(E/'POSTFLIGHT.json');review=read(E/'ACTUAL-REVIEW.json');life=outer['lifecycle'];run=outer['runId']
need(outer['status']=='FAILED_RETAIN' and life['closed'] and finite['unknown'] is True and finite['ok'] is False,'FAILED_FACTS');need(review['wholeOrdinalAccepted'] is False and review['recordAccepted'] is True,'FAILED_RECORD_REVIEW')
need(finite['caseCount']==3 and finite['clauseCount']==5 and finite['normalUiLoginCompletions']==6 and finite['localFormCompletions']==4 and finite['normalLogoutCompletions']==5 and finite['businessCompletions']==16,'FINITE_COUNTS')
need(post['sourceFilesVerified']==6343 and post['frozenFilesVerified']==1283 and post['preexistingResourcesPreserved'] and post['counts']=={'containers':31,'volumes':31,'networks':16} and not post['ownedResourcesAndCredentialsRemoved'],'PROTECTION')
lookup={x['path']:x for x in read(O/'SOURCE-FREEZE.json')['files']};preserved=[]
for q in [R/'docs/09-交接清单.md',R/'docs/12-当前批次验收清单.md',O/'CURRENT-14-STATUS.json']:
 need(pin(q)==lookup[str(q)],'FROZEN_PRE_UPDATE_DRIFT');dest=E/'frozen-public-inputs'/(q.relative_to(R) if q.is_relative_to(R) else pathlib.Path('external')/q.name);dest.parent.mkdir(parents=True,exist_ok=True);need(not dest.exists(),'PRESERVATION_EXISTS');shutil.copyfile(q,dest);os.chmod(dest,0o600);preserved.append({'originalFrozenPin':lookup[str(q)],'preservedPin':pin(dest)})
put(E/'FROZEN-PUBLIC-INPUTS-PRESERVATION.json',{'task':'A136','runId':run,'files':preserved,'otherFrozenInputsUnchanged':1280,'historicalUnknownsPreserved':True})
duration=(life['endedNs']-life['startedNs'])/1e9
failure={'task':'A136','ordinal':112,'runId':run,'status':'FAILED_SYSTEM_RETRY_BOUNDARY_RETAINED','wholeOrdinalAccepted':False,'businessAccepted':False,'fullBusinessRestorationAccepted':False,'resourceCleanupAccepted':False,'reuseApproved':False,'oldUnknownCleared':False,'a224AcceptedItems':8,'a224PendingItems':6,'totalActualBusinessInvocations':33,'stageActualInvocations':1,'actualSeconds':duration,'currentCasesPassed':3,'currentCasesTotal':9,'originalTechnicalClausesObserved':5,'originalTechnicalClausesTotal':7,'normalUiLogins':6,'localPasswordForms':4,'normalHttpLogouts':5,'businessActionsCompleted':16,'executionReturnedFalseDoesNotProveFunctionDidNotReturn':True,'firstUncompletedCase':'A136-CURRENT-SYSTEM-RETRY','historicalFailureCauseNotProven':True,'retainedActorCount':None,'initialActorCountBySource':5,'retainedNativeIdentities':post['additions'],'nativeCounts':post['counts'],'retainedPrivateInputs':6,'ownerBytes':post['ownerFileMetadataOnly']['bytes'],'ownerWithinOriginal1MiB':True,'ownerWithinCompleteProjection':True,'original6343Preserved':True,'frozen1283PreservedViaThreeFileMap':True,'processGroupAndDescriptorsClosed':True,'nativeTestBrowserProcesses':0,'frontendAndBackendClosed':True,'databaseAndRedisRetained':True,'minimumUnitProof':pin(N/'UNIT-TYPEMOD-MINIMAL-r2-RESULT.json'),'resultPin':pin(E/'A136-RESULT.json'),'outerPin':pin(E/'A136-OUTER-RESULT.json'),'actualReviewPin':pin(E/'ACTUAL-REVIEW.json'),'postflightPin':pin(E/'POSTFLIGHT.json'),'fullRuns':0,'newBuilds':0,'pushMergeDeploy':0,'next':'A105 fresh original after current baseline/final admission; A136 oneRR current notification/outbox/log predicates independently. No original9+7 blind retry.'};put(O/'ROOT-FAILURE.json',failure)
ledger=read(O/'CURRENT-14-STATUS.json');ledger['createdAt']=datetime.datetime.now(datetime.timezone.utc).isoformat();ledger['counts']['newRealRuns']=33;ledger['counts']['a136UnitTypemodReadonlyMinimalRuns']=1;ledger['priorCurrentAttempts'].append(ledger['latestCurrentAttempt']);ledger['latestCurrentAttempt']=pin(E/'A136-OUTER-RESULT.json');ledger['currentActualInvocationAccounting']='Prior32 + A136r3 original9+7 native1 =33. Unit typed-receiver readonly, file projections and preparation do not count as business runs or whole acceptance.'
x=next(x for x in ledger['items'] if x['ordinal']==112);x.setdefault('priorAttempts',[]).append({k:x[k] for k in ['runId','wholeItemStatus','failureReceipt','independentReview','currentResourceProposal'] if k in x});x.update(wholeItemStatus=failure['status'],wholeOrdinalAccepted=False,businessAccepted=False,resourceCleanupAccepted=False,fullBusinessRestorationAccepted=False,newRealRuns=x.get('newRealRuns',0)+1,runId=run,entry=pin(W/'launch.py'),receiver=pin(P/'stage/scripts/assembled-entry.mjs'),currentResourceProposal=pin(E/'A136-PROPOSAL.json'),failureReceipt=pin(O/'ROOT-FAILURE.json'),independentReview=pin(E/'ACTUAL-REVIEW.json'),postflight=pin(E/'POSTFLIGHT.json'),actualAgentLogins=6,actualSensitiveSubmissions=4,actualNormalHttpLogouts=5,actualHumanLogins=0,currentCasesPassed=3,originalTechnicalClausesObserved=5,retainedActorCount=None,oldUnknownCleared=False,nextStep=failure['next'])
ledger['activeStage']={'task':'A136','ordinal':112,'status':'FAILED_STAGE_SAVE_A105_NEXT','failureReceipt':pin(O/'ROOT-FAILURE.json')}
for q in [O/'CURRENT-14-STATUS.json',D/'CURRENT-14-STATUS.json']:overwrite(q,ledger)
status={'task':'A136','status':'FAILED_STAGE_SAVE_PENDING','wholeOrdinalAccepted':False,'a224AcceptedItems':8,'pending':6,'actualBusinessCalls':33,'failureReceipt':pin(O/'ROOT-FAILURE.json'),'resourceCleanupAccepted':False,'oldUnknownCleared':False}
for q in [O/'STATUS.json',D/'STATUS.json']:put(q,status)
result=f'''A136 ordinal112 r3 本次未通过。A224仍8/14、剩余6项，实际条目调用累计33次。

本次耗时{duration:.6f}秒。前3/9用例和5/7技术条款有完成记录；6次正常UI登录、4次本地密码表单、5次正常HTTP注销及16个业务动作均完成，自动API密码登录0。首个未完成用例是SYSTEM_RETRY；公开有限结果将错误归一，未证明完整首因，executionReturned=false不能反推函数没有返回。备份恢复/全行CAS/最终身份保护仍未通过，未用已有断言代替验收。

先前49字符夹具编码问题已通过2.591415秒的一次RR READ ONLY真实字段最小验证：两个旧值均22001，新39字符均精确接收。之后才以P5/W4新四端口执行原条目；这项最小证明没有重放原fixture SQL或清除旧UNKNOWN。完整1290 owner上界499632、当前实际{post['ownerFileMetadataOnly']['bytes']}字节，均在原1MiB内。

原6343和1283冻结输入经3个可变公开输入映射保全。原29C29V15N完整保留；新增2容器2卷1网、6个600私密输入保留，当前31C31V16N。PG54636/Redis63636仍监听；backend18636/frontend15636、进程/组/输出FD及测试浏览器均已闭合。当前留存身份数未另查，不写成0或已清理。历史失败/UNKNOWN保持。

下一主线A105独立fresh原条目，复用已验证构建与UTF8解码修复；完整owner预测483363已核，尚需当前native基线与正式准入。A136转一次只读SYSTEM通知/outbox/log谓词诊断，A142已有限投影定位首清理阶段LOGOUT；两者不继续占用主线。A119最小双臂与A220完整owner准备继续；A153只预检，正式组合最后，A225未激活。

本阶段统一一次本地commit/bundle/bare tree恢复核验；业务验收恢复本身未省略。新构建/full/push/合并/部署均0。
'''
for q in [O/'RESULT.md',D/'RESULT.md']:q.write_text(result)
q=R/'docs/09-交接清单.md';s=q.read_text();end=s.index('\n---\n',4)+5;q.write_text((s[:end]+'\n**A136 r3失败检查点：A224仍8/14、调用33。** 新39字符已过最小验证并推进到3/9用例、5/7条款、6UI/4表单/5注销；首未完成SYSTEM_RETRY，完整首因/恢复/清理未过。新2C2V1N/6输入保留，global31C31V16N；原29C29V15N/6343/1283保全，进程/浏览器/backend/frontend闭合。下一A105fresh原条目，A136系统重试谓词与A142注销源诊断独立。见 `plans/'+O.name+'/RESULT.md`。以下为历史事实。\n'+s[end:]).rstrip()+'\n')
q=R/'docs/12-当前批次验收清单.md';s=q.read_text().replace('title: A224 A136 r3新隔离验收准备','title: A224 A136 r3失败检查点',1).replace('# A224 A136 r3新隔离验收准备','# A224 A136 r3失败检查点',1).replace('当前唯一活动A136 ordinal112 r3：','以下为A136 r3启动前历史准备，已由末尾失败检查点取代：A136 ordinal112 r3：',1);s+='\n## A136 r3失败检查点\n\n'+result;q.write_text(s.rstrip()+'\n')
sources=[O/n for n in ['TASK.json','SOURCE-FREEZE.json','EXECUTION-SPEC.json','CURRENT-14-STATUS.json','ROOT-FAILURE.json','RESULT.md','STATUS.json']]+[q for q in E.rglob('*') if q.is_file() and q.suffix in ['.json','.md']]
for n in ['JOURNAL-STAGE-SCOPE.json','JOURNAL-STAGE-REVIEW.json','JOURNAL-STAGE-RESULT.json','UNIT-TYPEMOD-MINIMAL-SCOPE.json','UNIT-TYPEMOD-MINIMAL-REVIEW.json','UNIT-TYPEMOD-MINIMAL-FIRST-REFUSAL.json','UNIT-TYPEMOD-MINIMAL-r2-SCOPE.json','UNIT-TYPEMOD-MINIMAL-r2-REVIEW.json','UNIT-TYPEMOD-MINIMAL-r2-RESULT.json']:sources.append(N/n)
sources.append(O.parent/'a224-real-a142-r2-20261019-2128/evidence/A136-V5-W4-INDEPENDENT-REVIEW.json')
origins=[]
for q in sorted(set(sources)):
 relative=q.relative_to(O) if q.is_relative_to(O) else pathlib.Path('inherited')/q.name;dest=A/relative;dest.parent.mkdir(parents=True,exist_ok=True);need(not dest.exists(),'ARCHIVE_EXISTS');shutil.copyfile(q,dest);os.chmod(dest,0o600);origins.append({'sourcePin':pin(q),'archiveRelative':str(dest.relative_to(R))})
put(O/'ARCHIVE-ORIGINS.json',{'task':'A136','publicOnly':True,'rawJournalsPrivateStreamsAndCredentialsCopied':False,'files':origins})
stage=set()
for root in [P,W,D,A]:stage.update(q for q in root.rglob('*') if q.is_file())
for q in [T/'next-a136-diagnostics/project_stages.py',T/'next-a136-diagnostics/DELIVERY.json',T/'next-a136-diagnostics/unit_typemod_minimal.sql',T/'next-a136-diagnostics/UNIT-TYPEMOD-DELIVERY.json']:
 if q.exists():stage.add(q)
for q in [pathlib.Path('/private/tmp/a224-a136-r3-public-preparation.py'),pathlib.Path('/private/tmp/a224-a136-r3-protection.py'),pathlib.Path('/private/tmp/a224-a136-unit-minimal.py'),pathlib.Path('/private/tmp/a224-a136-unit-minimal-r2.py'),pathlib.Path(__file__).resolve()]:
 dest=D/q.name;need(not dest.exists(),'HELPER_EXISTS');shutil.copyfile(q,dest);stage.add(dest)
stage.update([R/'docs/09-交接清单.md',R/'docs/12-当前批次验收清单.md'])
for q in stage:need('__pycache__' not in q.parts and not q.is_symlink(),'STAGE_PATH')
manifest={'task':'A136','status':'EXACT_FAILED_STAGE_CHECKPOINT_FILES','baseCommit':C['baseCommit'],'files':[{'relative':str(q.relative_to(R)),**pin(q)} for q in sorted(stage)],'publicArchiveFiles':len(origins),'archiveOriginsPin':pin(O/'ARCHIVE-ORIGINS.json'),'acceptedItems':8,'pendingItems':6,'actualBusinessCalls':33,'stageActualCalls':1,'wholeOrdinalAccepted':False,'futureSourceCandidatesExcluded':True,'privateStreamsCredentialsAndNativePlanExcluded':True};put(O/'CHECKPOINT-FILES.json',manifest)
print(json.dumps({'files':len(stage),'publicArchiveFiles':len(origins),'manifestPin':pin(O/'CHECKPOINT-FILES.json'),'accepted':8,'calls':33,'actualSeconds':duration}))
