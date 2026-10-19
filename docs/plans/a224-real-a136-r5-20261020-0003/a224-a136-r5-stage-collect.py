import datetime,hashlib,json,os,pathlib,shutil,stat
R=pathlib.Path('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository');T=R/'tools/a224-a119-java-config-recovery';C=json.loads(pathlib.Path('/private/tmp/a224-current-a136-r5.json').read_text());O=pathlib.Path(C['outputRoot']);D=pathlib.Path(C['docRoot']);E=O/'evidence';A=R/'docs/plans/assets'/O.name;P=pathlib.Path(C['package']);W=pathlib.Path(C['wrapper'])
def need(v,c):
 if not v:raise RuntimeError(c)
def pin(q):
 q=pathlib.Path(q);s=q.lstat();need(stat.S_ISREG(s.st_mode) and not q.is_symlink() and q.resolve()==q,'PIN_PATH');b=q.read_bytes();return {'path':str(q),'sha256':hashlib.sha256(b).hexdigest(),'bytes':len(b)}
def read(q):return json.loads(q.read_text())
def put(q,v):
 q.parent.mkdir(parents=True,exist_ok=True);fd=os.open(q,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
 with os.fdopen(fd,'w') as f:json.dump(v,f,ensure_ascii=False,indent=2);f.write('\n');f.flush();os.fsync(f.fileno())
def overwrite(q,v):q.write_text(json.dumps(v,ensure_ascii=False,indent=2)+'\n')
outer=read(E/'A136-OUTER-RESULT.json');finite=read(E/'A136-RESULT.json');post=read(E/'POSTFLIGHT.json');review=read(E/'ACTUAL-REVIEW.json');life=outer['lifecycle'];run=outer['runId'];duration=(life['endedNs']-life['startedNs'])/1e9
need(life['closed'] and life['childClosed'] and life['processGroupEmpty'] and life['outputDescriptorsClosed'],'PROCESS_CLOSURE');need(outer['resultPin']==pin(E/'A136-RESULT.json'),'RESULT_PIN');need(review['recordAccepted'] and post['sourceFilesVerified']==6343 and post['frozenFilesVerified']==1290 and post['preexistingResourcesPreserved'],'PROTECTION_OR_REVIEW')
passed=review['wholeOrdinalAccepted'] is True
need(not passed or (finite['ok'] and outer['status']=='CURRENT_NINE_PLUS_SEVEN_PASSED' and review['businessAccepted'] and review['fullBusinessRestorationAccepted'] and review['resourceCleanupAccepted'] and post['ownedResourcesAndCredentialsRemoved'] and post['inventoryExactlyBaseline']),'PASS_CONJUNCTION')
lookup={x['path']:x for x in read(O/'SOURCE-FREEZE.json')['files']};preserved=[]
for q in [R/'docs/09-交接清单.md',R/'docs/12-当前批次验收清单.md',O/'CURRENT-14-STATUS.json']:
 need(pin(q)=={k:lookup[str(q)][k] for k in ['path','sha256','bytes']},'FROZEN_PRE_UPDATE_DRIFT');dest=E/'frozen-public-inputs'/(q.relative_to(R) if q.is_relative_to(R) else pathlib.Path('external')/q.name);dest.parent.mkdir(parents=True,exist_ok=True);need(not dest.exists(),'PRESERVATION_EXISTS');shutil.copyfile(q,dest);os.chmod(dest,0o600);preserved.append({'originalFrozenPin':lookup[str(q)],'preservedPin':pin(dest)})
put(E/'FROZEN-PUBLIC-INPUTS-PRESERVATION.json',{'task':'A136','runId':run,'files':preserved,'otherFrozenInputsUnchanged':1287,'historicalUnknownsPreserved':True})
accepted=9 if passed else 8;pending=14-accepted;state='ACCEPTED_CURRENT_NINE_PLUS_ORIGINAL_SEVEN' if passed else 'FAILED_RETAINED'
receipt={'task':'A136','ordinal':112,'runId':run,'status':state,'wholeOrdinalAccepted':passed,'businessAccepted':review['businessAccepted'],'fullBusinessRestorationAccepted':review['fullBusinessRestorationAccepted'],'resourceCleanupAccepted':review['resourceCleanupAccepted'],'oldUnknownCleared':False,'a224AcceptedItems':accepted,'a224PendingItems':pending,'totalActualBusinessInvocations':37,'stageActualInvocations':1,'actualSeconds':duration,'currentCasesPassed':finite['caseCount'],'currentCasesRequired':9,'originalTechnicalClausesObserved':finite['clauseCount'],'originalTechnicalClausesRequired':7,'normalUiLogins':finite['normalUiLoginCompletions'],'localPasswordForms':finite['localFormCompletions'],'normalHttpLogouts':finite['normalLogoutCompletions'],'businessCompletions':finite['businessCompletions'],'failureObservation':{k:finite[k] for k in ['firstFailure','restorationErrors','cleanupErrors','phaseAbort','actionObservationBounds']},'nativeCounts':post['counts'],'newRetainedNative':post['additions'],'retainedPrivateInputs':sum(x['exists'] for x in post['privateFileMetadata']),'retainedActorCount':0 if passed else None,'original6343Preserved':True,'frozen1290PreservedViaThreeFileMap':True,'processGroupAndDescriptorsClosed':True,'nativeTestBrowserProcesses':post['nativeTestBrowserProcesses'],'resultPin':pin(E/'A136-RESULT.json'),'outerPin':pin(E/'A136-OUTER-RESULT.json'),'actualReviewPin':pin(E/'ACTUAL-REVIEW.json'),'postflightPin':pin(E/'POSTFLIGHT.json'),'sourceReviewPin':pin(O.parent/'a224-real-a136-r4-20261019-2325/evidence/P7-WR7-INDEPENDENT-REVIEW.json'),'fullRuns':0,'newBuilds':0,'pushMergeDeploy':0,'hardStopUtc':'2026-10-19T16:20:33Z','next':'A142 first-cause and short real closure before original20; A153 last, A225 not started.' if passed else 'Preserve first failure and independent diagnosis only; if A136 not accepted by16:20:33Z pause all task work. No other actual item before then.'}
name='ROOT-ACCEPTANCE.json' if passed else 'ROOT-FAILURE.json';put(O/name,receipt)
ledger=read(O/'CURRENT-14-STATUS.json');ledger['createdAt']=datetime.datetime.now(datetime.timezone.utc).isoformat();ledger['counts'].update(wholeItemsNewlyAccepted=accepted,pendingWholeItems=pending,newRealRuns=37);ledger['priorCurrentAttempts'].append(ledger['latestCurrentAttempt']);ledger['latestCurrentAttempt']=pin(E/'A136-OUTER-RESULT.json')
if passed:
 ledger['priorCurrentAcceptances'].append(ledger['latestCurrentAcceptance']);ledger['latestCurrentAcceptance']=pin(O/name)
ledger['currentActualInvocationAccounting']='Prior36 + A136 fixed original9+7 native1 =37. Public preparation context error and pure seams are not native/business attempts.'
x=next(x for x in ledger['items'] if x['ordinal']==112);keep={'ordinal','name','batch','manualSuccessfulLogins','additionalSensitivePasswordForms','staticCountsOnly','existingPartialEvidence','authenticationOperator','priorAttempts','newRealRuns'};old={k:v for k,v in x.items() if k!='priorAttempts'};history=x.get('priorAttempts',[]);history.append(old);runs=x.get('newRealRuns',0)+1
for k in list(x):
 if k not in keep:x.pop(k)
x.update(priorAttempts=history,newRealRuns=runs,wholeItemStatus=state,wholeOrdinalAccepted=passed,businessAccepted=review['businessAccepted'],resourceCleanupAccepted=review['resourceCleanupAccepted'],fullBusinessRestorationAccepted=review['fullBusinessRestorationAccepted'],runId=run,entry=pin(W/'launch.py'),receiver=pin(W/'bootstrap.mjs'),currentResourceProposal=pin(E/'A136-PROPOSAL.json'),independentReview=pin(E/'ACTUAL-REVIEW.json'),postflight=pin(E/'POSTFLIGHT.json'),actualAgentLogins=finite['normalUiLoginCompletions'],actualSensitiveSubmissions=finite['localFormCompletions'],actualNormalHttpLogouts=finite['normalLogoutCompletions'],actualHumanLogins=0,currentCasesPassed=finite['caseCount'],originalTechnicalClausesObserved=finite['clauseCount'],retainedActorCount=0 if passed else None,oldUnknownCleared=False,nextStep=receipt['next'])
x['acceptanceReceipt' if passed else 'failureReceipt']=pin(O/name)
ledger['activeStage']={'task':'A136','ordinal':112,'status':state,'receipt':pin(O/name),'deadlineUtc':'2026-10-19T16:20:33Z','pauseIfWholeNotAccepted':not passed}
for q in [O/'CURRENT-14-STATUS.json',D/'CURRENT-14-STATUS.json']:overwrite(q,ledger)
status={'task':'A136','status':state+'_STAGE_SAVE_PENDING','wholeOrdinalAccepted':passed,'a224AcceptedItems':accepted,'pending':pending,'actualBusinessCalls':37,'rootReceipt':pin(O/name),'resourceCleanupAccepted':review['resourceCleanupAccepted'],'oldUnknownCleared':False,'hardStopUtc':'2026-10-19T16:20:33Z'}
for q in [O/'STATUS.json',D/'STATUS.json']:put(q,status)
result=f'''A136修复后r5：{state}。A224 {accepted}/14、剩余{pending}项；原条目真实调用累计37。

本次自然进程耗时{duration:.6f}秒，exit{life['exitCode']}。用例{finite['caseCount']}/9、原技术条款{finite['clauseCount']}/7；正常UI登录{finite['normalUiLoginCompletions']}、本地密码表单{finite['localFormCompletions']}、正常注销{finite['normalLogoutCompletions']}，业务完成{finite['businessCompletions']}。业务、恢复、清理和整项接受分开记录，全部条件须同时满足。原始originalScriptPass/fullPass/originalCoverageComplete依约仍false，本包只验当前9+原技术7。

首错、恢复错、清理错、phaseAbort和动作不确定界限均见ROOT及A136-RESULT。FAILED不能因清理报错丢首错，UNKNOWN不算通过。源修复仅创建备份响应guard、最小报告接收和P7绑定，4请求纯验证已过、首harness失败原证据保留。正常鉴权、密码校验、105表备份恢复/fullCAS、身份和精确清理条件未变。

原6343与1290冻结输入以3可变公开文件原字节映射保全；旧39C37V19N全部保留，新残留及6路径元数据见POSTFLIGHT。旧UNKNOWN不被清除。private原文/令牌/SQL/行/日志消息均未输出或归档。已验证构建复用，无full/新build/push/合并/部署。

用户硬截止2026-10-19T16:20:33Z（北京时间00:20:33）：A136若届时未整项接纳，暂停任务，不启其他项。下一步：{receipt['next']}。A153最后，A225未启动。
'''
for q in [O/'RESULT.md',D/'RESULT.md']:q.write_text(result)
q=R/'docs/09-交接清单.md';s=q.read_text();end=s.index('\n---\n',4)+5;q.write_text((s[:end]+'\n**A136修复复验：'+state+'，累计'+str(accepted)+'/14。** 见 `plans/'+O.name+'/RESULT.md`。截止00:20:33未整项通过则按用户暂停。以下历史保留。\n'+s[end:]).rstrip()+'\n')
q=R/'docs/12-当前批次验收清单.md';s=q.read_text();q.write_text((s+'\n## A136修复后r5阶段结果\n\n'+result).rstrip()+'\n')
sources=[O/n for n in ['TASK.json','SOURCE-FREEZE.json','EXECUTION-SPEC.json','CURRENT-14-STATUS.json',name,'RESULT.md','STATUS.json']]+[q for q in E.rglob('*') if q.is_file() and q.suffix in ['.json','.md','.py']]
sources += [O.parent/'a224-real-a136-r4-20261019-2325/evidence/P7-WR7-INDEPENDENT-REVIEW.json',O.parent/'a224-real-a136-r4-20261019-2325/evidence/FAILURE-REPORT-WR6-INDEPENDENT-REVIEW.json',pathlib.Path('/private/tmp/a224-current-a136-r5.json')];origins=[]
for q in sorted(set(sources)):
 relative=q.relative_to(O) if q.is_relative_to(O) else pathlib.Path('inherited')/q.name;dest=A/relative;dest.parent.mkdir(parents=True,exist_ok=True);need(not dest.exists(),'ARCHIVE_EXISTS');shutil.copyfile(q,dest);os.chmod(dest,0o600);origins.append({'sourcePin':pin(q),'archiveRelative':str(dest.relative_to(R))})
put(O/'ARCHIVE-ORIGINS.json',{'task':'A136','publicOnly':True,'rawJournalsPrivateStreamsAndCredentialsCopied':False,'files':origins})
stage=set()
for root in [P,W,T/'next-a136-execution-r6',D,A]:stage.update(q for q in root.rglob('*') if q.is_file())
for q in [pathlib.Path('/private/tmp/a224-a136-r5-'+n+'.py') for n in ['activate','activate-resume','public-preparation','protection','checkpoint-save']]+[pathlib.Path(__file__).resolve()]:
 dest=D/q.name;need(not dest.exists(),'HELPER_EXISTS');shutil.copyfile(q,dest);stage.add(dest)
stage.update([R/'docs/09-交接清单.md',R/'docs/12-当前批次验收清单.md'])
for q in stage:need('__pycache__' not in q.parts and not q.is_symlink(),'STAGE_PATH')
manifest={'task':'A136','status':'EXACT_STAGE_CHECKPOINT_FILES','baseCommit':C['baseCommit'],'files':[{'relative':str(q.relative_to(R)),**pin(q)} for q in sorted(stage)],'publicArchiveFiles':len(origins),'archiveOriginsPin':pin(O/'ARCHIVE-ORIGINS.json'),'acceptedItems':accepted,'pendingItems':pending,'actualBusinessCalls':37,'stageActualCalls':1,'wholeOrdinalAccepted':passed,'futureSourceCandidatesExcluded':True,'privateStreamsCredentialsAndNativePlanExcluded':True};put(O/'CHECKPOINT-FILES.json',manifest);print(json.dumps({'files':len(stage),'publicArchiveFiles':len(origins),'manifestPin':pin(O/'CHECKPOINT-FILES.json'),'accepted':accepted,'calls':37,'actualSeconds':duration}))
