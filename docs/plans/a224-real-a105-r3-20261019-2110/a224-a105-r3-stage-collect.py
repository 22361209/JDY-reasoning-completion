import datetime,hashlib,json,os,pathlib,shutil,stat
R=pathlib.Path('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository');T=R/'tools/a224-a119-java-config-recovery';C=json.loads(pathlib.Path('/private/tmp/a224-current-a105-r3.json').read_text());O=pathlib.Path(C['outputRoot']);D=pathlib.Path(C['docRoot']);E=O/'evidence';A=R/'docs/plans/assets'/O.name;P=pathlib.Path(C['package'])
def need(v,c):
 if not v:raise RuntimeError(c)
def pin(q):
 q=pathlib.Path(q);s=q.lstat();need(stat.S_ISREG(s.st_mode) and not q.is_symlink() and q.resolve()==q,'PIN_PATH');b=q.read_bytes();return {'path':str(q),'sha256':hashlib.sha256(b).hexdigest(),'bytes':len(b)}
def read(q):return json.loads(q.read_text())
def put(q,v):
 q.parent.mkdir(parents=True,exist_ok=True);fd=os.open(q,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
 with os.fdopen(fd,'w') as f:json.dump(v,f,ensure_ascii=False,indent=2);f.write('\n');f.flush();os.fsync(f.fileno())
def overwrite(q,v):q.write_text(json.dumps(v,ensure_ascii=False,indent=2)+'\n')
outer=read(E/'A105-OUTER-EXECUTION.json');post=read(E/'POSTFLIGHT.json');review=read(E/'ACTUAL-REVIEW.json');f=review['finiteResult'];run=outer['runId'];duration=outer['elapsedSeconds']
need(outer['childClosed'] and outer['childExitCode']==1 and not outer['watchdogTimedOut'] and not outer['outerCancelled'],'OUTER');need(review['recordAccepted'] and not review['wholeOrdinalAccepted'] and f['bodyFailureCode']=='A105_AGGREGATE_SNAPSHOT_CHAIN','RECORD');need(post['nodeProcessGroupEmpty'] and post['outputDescriptorsClosed'] and post['sourceFilesVerified']==6343 and post['frozenFilesVerified']==1267 and post['counts']=={'containers':33,'volumes':33,'networks':17},'PROTECTION')
lookup={x['path']:x for x in read(O/'SOURCE-FREEZE.json')['files']};preserved=[]
for q in [R/'docs/09-交接清单.md',R/'docs/12-当前批次验收清单.md',O/'CURRENT-14-STATUS.json']:
 need(pin(q)=={k:lookup[str(q)][k] for k in ['path','sha256','bytes']},'FROZEN_PRE_UPDATE_DRIFT');dest=E/'frozen-public-inputs'/(q.relative_to(R) if q.is_relative_to(R) else pathlib.Path('external')/q.name);dest.parent.mkdir(parents=True,exist_ok=True);need(not dest.exists(),'PRESERVATION_EXISTS');shutil.copyfile(q,dest);os.chmod(dest,0o600);preserved.append({'originalFrozenPin':lookup[str(q)],'preservedPin':pin(dest)})
put(E/'FROZEN-PUBLIC-INPUTS-PRESERVATION.json',{'task':'A105','runId':run,'files':preserved,'otherFrozenInputsUnchanged':1264,'historicalUnknownsPreserved':True})
failure={'task':'A105','ordinal':93,'runId':run,'status':'FAILED_AGGREGATE_SNAPSHOT_CHAIN_RETAINED','wholeOrdinalAccepted':False,'businessAccepted':False,'fullBusinessRestorationAccepted':False,'resourceCleanupAccepted':False,'reuseApproved':False,'oldUnknownCleared':False,'a224AcceptedItems':8,'a224PendingItems':6,'totalActualBusinessInvocations':34,'stageActualInvocations':1,'actualSeconds':duration,'original13AssertionsAccepted':False,'assertionCount':None,'normalUiLoginSubmissions':1,'normalSensitiveVoidSubmissions':3,'normalHttpLogoutReceiptCount':1,'databasePositiveCredentialProbes':1,'databaseWrongPasswordProbes':1,'requestsCompleted':45,'requestsConsumed':44,'transportUnknown':False,'restoreCommitAttempted':False,'restoreCommitSucceeded':False,'postRestoreVerified':False,'retainedNativeIdentities':post['additions'],'nativeCounts':post['counts'],'retainedPrivateInputs':4,'ownerBytes':post['ownerFileMetadataOnly']['bytes'],'ownerProjectionUpperBound':483363,'ownerWithinOriginal1MiB':True,'original6343Preserved':True,'frozen1267PreservedViaThreeFileMap':True,'processGroupAndDescriptorsClosed':True,'nativeTestBrowserProcesses':0,'frontendAndBackendClosed':True,'databaseAndRedisRetained':True,'resultPin':pin(E/'A105-EXECUTION-RESULT.json'),'outerPin':pin(E/'A105-OUTER-EXECUTION.json'),'actualReviewPin':pin(E/'ACTUAL-REVIEW.json'),'postflightPin':pin(E/'POSTFLIGHT.json'),'fullRuns':0,'newBuilds':0,'pushMergeDeploy':0,'next':'A142 P6/Wr5 first real acceptance after fresh admission; A136 P6/W5 source accepted. A105 bounded aggregate-chain projection; A119 two-arm minimum; A220 finite compact-owner fence diagnosis. No blind original rerun.'};put(O/'ROOT-FAILURE.json',failure)
ledger=read(O/'CURRENT-14-STATUS.json');ledger['createdAt']=datetime.datetime.now(datetime.timezone.utc).isoformat();ledger['counts']['newRealRuns']=34;ledger['priorCurrentAttempts'].append(ledger['latestCurrentAttempt']);ledger['latestCurrentAttempt']=pin(E/'A105-OUTER-EXECUTION.json');ledger['currentActualInvocationAccounting']='Prior33 + A105r3 original13 native1 =34. Synthetic A119 pair and file-only/source/readonly diagnostics are not original business invocations or whole acceptance.'
x=next(x for x in ledger['items'] if x['ordinal']==93);old={k:x[k] for k in ['runId','wholeItemStatus','failureReceipt','independentReview','currentResourceProposal','bootstrapOnlyEvidence','latestFiniteDiagnostic'] if k in x};x.setdefault('priorAttempts',[]).append(old)
for k in ['bootstrapOnlyEvidence','latestFiniteDiagnostic']:x.pop(k,None)
x.update(wholeItemStatus=failure['status'],wholeOrdinalAccepted=False,businessAccepted=False,resourceCleanupAccepted=False,fullBusinessRestorationAccepted=False,newRealRuns=x.get('newRealRuns',0)+1,runId=run,entry=pin(P/'launch.py'),receiver=pin(P/'entry.mjs'),failureReceipt=pin(O/'ROOT-FAILURE.json'),independentReview=pin(E/'ACTUAL-REVIEW.json'),postflight=pin(E/'POSTFLIGHT.json'),actualAgentLogins=1,actualSensitiveSubmissions=3,actualNormalHttpLogouts=1,actualHumanLogins=0,oldUnknownCleared=False,nextStep=failure['next'])
ledger['activeStage']={'task':'A105','ordinal':93,'status':'FAILED_STAGE_SAVE_A142_NEXT','failureReceipt':pin(O/'ROOT-FAILURE.json')}
for q in [O/'CURRENT-14-STATUS.json',D/'CURRENT-14-STATUS.json']:overwrite(q,ledger)
status={'task':'A105','status':'FAILED_STAGE_SAVE_PENDING','wholeOrdinalAccepted':False,'a224AcceptedItems':8,'pending':6,'actualBusinessCalls':34,'failureReceipt':pin(O/'ROOT-FAILURE.json'),'resourceCleanupAccepted':False,'oldUnknownCleared':False}
for q in [O/'STATUS.json',D/'STATUS.json']:put(q,status)
result=f'''A105 ordinal93 r3 未通过；A224仍8/14，剩余6项，累计34次实际原条目调用。

本次耗时{duration:.6f}秒，无watchdog超时或取消。正常UI登录1、敏感VOID表单3、HTTP注销receipt1及PG正确/错误密码探针各1已记录；夹具verified=true。公开失败码A105_AGGREGATE_SNAPSHOT_CHAIN，具体聚合、receipt边界和差异字段尚未定位，不能沿用旧NUMBER_DELTA/UTF8结论。原13断言数组未完整形成，不能把已操作数量算作验收通过。

请求completed45/consumed44、transport unknown=false；恢复COMMIT未尝试、未成功、未做postverify，业务恢复和清理均未通过。进程组/输出FD/backend18505/frontend15505及测试浏览器已闭合；新增2容器2卷1网、4个0600私密输入和失败证据保留。PG54505/Redis63505仍运行；原31C31V16N保持，当前33C33V17N。原6343文件与1267冻结输入经3个可变公开输入保存映射完整保全。owner实际483317、预测483363，均小于原1MiB，未放宽检查。

下一主线A142 P6/Wr5正常准入和原20组真实验收，其会话断言修复已过最小验证及独立源码审查；A136 P6/W5通知模板修复也已独立审查，随后安排。A105转有限聚合快照链只读投影，A119只做双臂最小复现，A220维持完整owner/身份有限诊断；不盲目重复原条目。共享DB、权限、浏览器真实操作串行。A153只预检，A225未激活。

阶段只归档/本地commit/bundle/bare-tree恢复核验一次；业务验收中的真实备份恢复没有省略。新构建/full/push/合并/部署均0。
'''
for q in [O/'RESULT.md',D/'RESULT.md']:q.write_text(result)
q=R/'docs/09-交接清单.md';s=q.read_text();end=s.index('\n---\n',4)+5;q.write_text((s[:end]+'\n**A105 r3失败检查点：A224仍8/14、调用34。** 聚合快照链不连续，COMMIT未尝试，恢复/清理未过；新2C2V1N/4输入保留，global33C33V17N，原31C31V16N/6343/1267保全，进程/浏览器/backend/frontend闭合。下一A142 P6/Wr5，A136 P6/W5候选已审查；A105/A119/A220最小诊断独立。见 `plans/'+O.name+'/RESULT.md`。以下为历史事实。\n'+s[end:]).rstrip()+'\n')
q=R/'docs/12-当前批次验收清单.md';s=q.read_text();s=s.replace('title: A224 A105 r3真实验收准备','title: A224 A105 r3失败检查点',1).replace('# A224 A105 r3真实验收准备','# A224 A105 r3失败检查点',1);s+='\n## A105 r3失败检查点\n\n'+result;q.write_text(s.rstrip()+'\n')
# Only this stage public records. Unrelated future candidates remain excluded.
sources=[O/n for n in ['TASK.json','SOURCE-FREEZE.json','CONTINUATION-AUTHORIZATION.json','CURRENT-14-STATUS.json','ROOT-FAILURE.json','RESULT.md','STATUS.json']]
sources += [q for q in E.rglob('*') if q.is_file() and q.suffix in ['.json','.md'] and not q.name.startswith(('A142-','A136-','A153-','A220-'))]
sources.append(pathlib.Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-real-a136-20261019-2049/evidence/A105-FRESH-INDEPENDENT-REVIEW.json'))
origins=[]
for q in sorted(set(sources)):
 need(q.exists(),'PUBLIC_SOURCE_MISSING');relative=q.relative_to(O) if q.is_relative_to(O) else pathlib.Path('inherited')/q.name;dest=A/relative;dest.parent.mkdir(parents=True,exist_ok=True);need(not dest.exists(),'ARCHIVE_EXISTS');shutil.copyfile(q,dest);os.chmod(dest,0o600);origins.append({'sourcePin':pin(q),'archiveRelative':str(dest.relative_to(R))})
put(O/'ARCHIVE-ORIGINS.json',{'task':'A105','publicOnly':True,'rawJournalsPrivateStreamsAndCredentialsCopied':False,'files':origins})
stage=set()
for root in [P,D,A]:stage.update(q for q in root.rglob('*') if q.is_file())
for q in [pathlib.Path('/private/tmp/a224-a105-r3-public-preparation.py'),pathlib.Path('/private/tmp/a224-a105-r3-protection.py'),pathlib.Path('/private/tmp/a224-a105-r3-process-observer.py'),pathlib.Path(__file__).resolve()]:
 dest=D/q.name;need(not dest.exists(),'HELPER_EXISTS');shutil.copyfile(q,dest);stage.add(dest)
stage.update([R/'docs/09-交接清单.md',R/'docs/12-当前批次验收清单.md'])
for q in stage:need('__pycache__' not in q.parts and not q.is_symlink(),'STAGE_PATH')
manifest={'task':'A105','status':'EXACT_FAILED_STAGE_CHECKPOINT_FILES','baseCommit':C['baseCommit'],'files':[{'relative':str(q.relative_to(R)),**pin(q)} for q in sorted(stage)],'publicArchiveFiles':len(origins),'archiveOriginsPin':pin(O/'ARCHIVE-ORIGINS.json'),'acceptedItems':8,'pendingItems':6,'actualBusinessCalls':34,'stageActualCalls':1,'wholeOrdinalAccepted':False,'futureSourceCandidatesExcluded':True,'privateStreamsCredentialsAndNativePlanExcluded':True};put(O/'CHECKPOINT-FILES.json',manifest);print(json.dumps({'files':len(stage),'publicArchiveFiles':len(origins),'manifestPin':pin(O/'CHECKPOINT-FILES.json'),'accepted':8,'calls':34,'actualSeconds':duration}))
