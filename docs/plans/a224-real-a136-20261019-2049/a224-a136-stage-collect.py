import datetime,hashlib,json,os,pathlib,shutil,stat
R=pathlib.Path('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository');T=R/'tools/a224-a119-java-config-recovery';P=T/'next-a136/integration-v4'
O=pathlib.Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-real-a136-20261019-2049');N=O/'revision-r2';E=N/'evidence';D=R/'docs/plans'/O.name;A=R/'docs/plans/assets'/O.name
def require(v,c):
 if not v:raise RuntimeError(c)
def pin(q):
 q=pathlib.Path(q);s=q.lstat();require(stat.S_ISREG(s.st_mode) and not q.is_symlink() and q.resolve()==q,'PIN_PATH');b=q.read_bytes();return {'path':str(q),'sha256':hashlib.sha256(b).hexdigest(),'bytes':len(b)}
def put(q,v):
 q.parent.mkdir(parents=True,exist_ok=True)
 fd=os.open(q,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
 with os.fdopen(fd,'w') as f:json.dump(v,f,ensure_ascii=False,indent=2);f.write('\n');f.flush();os.fsync(f.fileno())
def overwrite(q,v):q.write_text(json.dumps(v,ensure_ascii=False,indent=2)+'\n')
post=json.loads((E/'POSTFLIGHT.json').read_text());outer=json.loads((E/'A136-OUTER-RESULT.json').read_text());actual=json.loads((E/'ACTUAL-REVIEW.json').read_text());life=outer['lifecycle']
require(outer['status']=='FAILED_RETAIN' and life['closed'] and actual['wholeOrdinalAccepted'] is False,'FAILED_FACT_BINDING')
require(post['preexistingResourcesPreserved'] and post['sourceFilesVerified']==6343 and post['frozenFilesVerified']==1287,'PROTECTION_BINDING')
preserve=[]
for current in [R/'docs/09-交接清单.md',R/'docs/12-当前批次验收清单.md',O/'CURRENT-14-STATUS.json',N/'CURRENT-14-STATUS.json']:
 b=current.read_bytes();frozen=[]
 for revision in [O,N]:
  for row in json.loads((revision/'SOURCE-FREEZE.json').read_text())['files']:
   if row['path']==str(current):require(row['sha256']==hashlib.sha256(b).hexdigest() and row['bytes']==len(b),'PRE_UPDATE_FROZEN_DRIFT');frozen.append(str(revision/'SOURCE-FREEZE.json'))
 q=E/'frozen-public-inputs'/('r2-' if current.parent==N else 'r1-' if current.parent==O else 'docs-')/current.name;q.parent.mkdir(parents=True,exist_ok=True);require(not q.exists(),'PRESERVE_EXISTS');shutil.copyfile(current,q);preserve.append({'originalPath':str(current),'preservedPin':pin(q),'referencingFreezes':frozen})
put(E/'FROZEN-PUBLIC-INPUTS-PRESERVATION.json',{'task':'A136','runId':outer['runId'],'files':preserve,'historicalUnknownsPreserved':True})
duration=(life['endedNs']-life['startedNs'])/1e9
failure={'task':'A136','ordinal':112,'runId':outer['runId'],'status':'FAILED_ASSEMBLY_UNRETURNED_RETAINED','wholeOrdinalAccepted':False,'businessAccepted':False,'fullBusinessRestorationAccepted':False,'resourceCleanupAccepted':False,'reuseApproved':False,'historicalUnknownCleared':False,'a224AcceptedItems':8,'a224PendingItems':6,'totalActualBusinessInvocations':31,'stageActualInvocations':1,'actualSeconds':duration,'firstPreAttemptRefusal':pin(O/'evidence/OUTER-FIRST-REFUSAL.json'),'minimumAdmissionRetest':pin(E/'READONLY-ADMISSION-RETEST.json'),'interpretation':'The fixed frontend metadata admission passed before the single actual native call. The actual assembly threw before returning a body; default false/null projections do not establish that business cases or logins never ran. No business/restore/cleanup pass inferred.','actualNormalUiLogins':None,'actualSensitiveForms':None,'actualActorCount':None,'currentNineCaseReceiptsReturned':False,'originalSevenClauseReceiptsReturned':False,'retainedContainers':2,'retainedVolumes':2,'retainedNetworks':1,'retainedPrivateInputs':6,'retainedNativeIdentities':post['additions'],'nativeCounts':post['counts'],'ownerFileBytes':post['ownerFileMetadataOnly']['bytes'],'ownerWithinOriginal1MiB':True,'ownerWithinCompleteProjection':True,'original6343Preserved':True,'frozen1287Preserved':True,'preexisting24C25V13NPreserved':True,'processGroupAndDescriptorsClosed':True,'nativeTestBrowserProcesses':0,'frontendAndBackendListenersClosed':True,'databaseAndRedisRetained':True,'journalInventory':pin(E/'JOURNAL-FILE-INVENTORY.json'),'actualReviewPin':pin(E/'ACTUAL-REVIEW.json'),'resultPin':pin(E/'A136-RESULT.json'),'outerPin':pin(E/'A136-OUTER-RESULT.json'),'postflightPin':pin(E/'POSTFLIGHT.json'),'fullRuns':0,'builds':0,'pushes':0,'merges':0,'deployments':0,'next':'Bounded file-only journal stage projection continues independently; next main real item A142 v5/Wr4 after fresh formal admission. No immediate original9+7 rerun.'};put(O/'ROOT-FAILURE.json',failure)
ledger=json.loads((O/'CURRENT-14-STATUS.json').read_text());ledger['createdAt']=datetime.datetime.now(datetime.timezone.utc).isoformat();ledger['counts']['newRealRuns']=31;ledger['priorCurrentAttempts'].append(ledger['latestCurrentAttempt']);ledger['latestCurrentAttempt']=pin(E/'A136-OUTER-RESULT.json');ledger['currentActualInvocationAccounting']='Prior30 + A136 native original current9+technical7 item1 =31. Pre-ATTEMPT refusal, readonly admission retest, file projections and native metadata checks are not business invocations or passes.'
item=next(x for x in ledger['items'] if x['ordinal']==112);item.update(wholeItemStatus=failure['status'],wholeOrdinalAccepted=False,newRealRuns=1,entry=pin(T/'next-a136-execution-r3/launch.py'),receiver=pin(P/'stage/scripts/assembled-entry.mjs'),currentResourceProposal=pin(E/'A136-PROPOSAL.json'),runId=outer['runId'],failureReceipt=pin(O/'ROOT-FAILURE.json'),independentReview=pin(E/'ACTUAL-REVIEW.json'),businessAccepted=False,resourceCleanupAccepted=False,actualAgentLogins=None,actualSensitiveSubmissions=None,actualHumanLogins=None,nextStep=failure['next']);ledger['activeStage']={'task':'A136','ordinal':112,'status':'FAILED_STAGE_ARCHIVE_A142_NEXT','failureReceipt':pin(O/'ROOT-FAILURE.json')}
for q in [O/'CURRENT-14-STATUS.json',N/'CURRENT-14-STATUS.json',D/'CURRENT-14-STATUS.json']:overwrite(q,ledger)
status={'task':'A136','status':'FAILED_STAGE_SAVE_PENDING','wholeOrdinalAccepted':False,'a224AcceptedItems':8,'pending':6,'actualBusinessCalls':31,'failureReceipt':pin(O/'ROOT-FAILURE.json'),'nativeCleanupAccepted':False,'oldUnknownCleared':False};put(O/'STATUS.json',status);put(D/'STATUS.json',status)
result='''A136 ordinal112 本次未通过，A224仍8/14、剩余6项，实际条目调用累计31次。

原Wr2在ATTEMPT前因frontend relative元数据误传给严格pin校验而拒绝，未创建资源；Wr3只修调用端，独审0P1/P2，完整只读admission最小复验通过0.843448秒，再进入一次真实执行。

真实执行55.664087秒失败；原当前9用例及7技术条款未返回业务body，有限投影false/null不证明这些业务或登录未发生。整项、业务恢复、清理、复用均未通过，历史UNKNOWN不清。source53闭包已证；原1MiB限制未改，完整owner上界499632、实际499585字节，均未超限。

child/process group/FD与测试浏览器、backend/frontend监听闭合；新增2容器2卷1网、6个600私有输入保留，PG/Redis仍运行。旧24容器25卷13网/原6343及冻结输入保全；当前26容器27卷14网。48journal仅完成文件元数据保全，首因待有限投影，不能把它写成已诊断或通过。

本阶段仅一次本地commit/bundle/bare tree恢复校验，业务验收的备份恢复没有省略或降标，当前是未通过。完整回执见外部DELIVERY-RECEIPT.json。新构建/full/push/合并/部署均0。下一main为已独审新端口A142 v5/Wr4，A136诊断独立推进；A153正式组合最后、A225未激活。
'''
for q in [O/'RESULT.md',D/'RESULT.md']:q.write_text(result)
q=R/'docs/09-交接清单.md';text=q.read_text();end=text.index('\n---\n',4)+5;note='\n**A136首native实际失败，A224仍8/14、调用31。** Wr3已消除frontend relative准入误拒，最小admission通过后原9+7执行55.664087s失败，业务body未返回，null不当0。2容器2卷1网/6输入保留、global26C27V14N；old24C25V13N/原6343/冻结保全，进程/浏览器/backend/frontend闭合，owner499585未超原1MiB。48journal有限投影独立推进；阶段封存后下一已独审A142 v5/Wr4新端口，不直接重跑A136。见 `plans/'+O.name+'/RESULT.md`。以下为历史事实。\n';q.write_text((text[:end]+note+text[end:]).rstrip()+'\n')
q=R/'docs/12-当前批次验收清单.md';text=q.read_text().replace('A224 A142失败检查点与A136准备','A224 A136失败检查点与A142准备');text=text.replace('当前唯一活动A136 ordinal112：','以下为A136启动前历史准备：A136 ordinal112：',1);text+='\n## A136失败检查点\n\n'+result;q.write_text(text.rstrip()+'\n')
sources=[O/'TASK.json',O/'SOURCE-FREEZE.json',O/'EXECUTION-SPEC.json',O/'CURRENT-14-STATUS.json',O/'ROOT-FAILURE.json',O/'STATUS.json',O/'RESULT.md',N/'TASK.json',N/'SOURCE-FREEZE.json',N/'EXECUTION-SPEC.json',N/'CURRENT-14-STATUS.json']
excluded={'A142-V5-WR4-INDEPENDENT-REVIEW.json','A105-FRESH-WIRING-PRECHECK.json','A105-NEXT-MINIMAL-CONTRACT.json','A105-FRESH-INDEPENDENT-REVIEW.json'}
old_names=['A136-APPROVAL.json','PRE-ATTEMPT-ADMISSION-FAILURE.json','OWNER-PAYLOAD-PREFLIGHT.json','OUTER-FIRST-REFUSAL.json','protection-before-path-fix.py','EXECUTION-SPEC-before-path-fix.json','SOURCE-FREEZE-before-path-fix.json','FINAL-PREFLIGHT-REVIEW.json','A136-PROPOSAL.json','PREFLIGHT-FIRST-FAILURE.json','NATIVE-BASELINE.json','A136-READY.json']
new_names=['JOURNAL-FILE-INVENTORY.json','A136-APPROVAL.json','READONLY-ADMISSION-RETEST.json','OWNER-PAYLOAD-PREFLIGHT.json','A136-RESULT.json','POSTFLIGHT.json','A136-ATTEMPT.json','ACTUAL-REVIEW.json','FINAL-PREFLIGHT-REVIEW.json','A136-PROPOSAL.json','A136-OUTER-RESULT.json','NATIVE-BASELINE.json','A136-READY.json','FROZEN-PUBLIC-INPUTS-PRESERVATION.json']
sources += [O/'evidence'/n for n in old_names]+[E/n for n in new_names]+[q for q in (E/'frozen-public-inputs').rglob('*') if q.is_file()]
oldE=pathlib.Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-real-a142-20261019-1958/evidence')
for name in ['a136-integration-v4-DELIVERY.json','a136-integration-v4-INDEPENDENT-REVIEW.json','a136-WR2-INDEPENDENT-REVIEW.json','A136-PUBLIC-CLOSURE-PREPARATION.json','A136-V4-PUBLIC-CLOSURE-PREPARATION.json','A136-PORT-PREPARATION.json']:sources.append(oldE/name)
origins=[]
for q in sorted(set(sources)):
 relative=q.relative_to(O) if q.is_relative_to(O) else pathlib.Path('inherited')/q.name;dest=A/relative;dest.parent.mkdir(parents=True,exist_ok=True);require(not dest.exists(),'ARCHIVE_EXISTS');shutil.copyfile(q,dest);origins.append({'sourcePin':pin(q),'archiveRelative':str(dest.relative_to(R))})
put(O/'ARCHIVE-ORIGINS.json',{'task':'A136','publicOnly':True,'privateStreamsOrCredentialsCopied':False,'files':origins})
stage=set(q for q in P.rglob('*') if q.is_file())
for w in [T/'next-a136-execution',T/'next-a136-execution-r2',T/'next-a136-execution-r3']:stage.update(q for q in w.rglob('*') if q.is_file() and q.suffix in ['.py','.mjs','.json'])
for q in [pathlib.Path('/private/tmp/a224-a136-public-preparation.py'),pathlib.Path('/private/tmp/a224-a136-protection.py'),pathlib.Path('/private/tmp/a224-a136-r2-public-preparation.py'),pathlib.Path('/private/tmp/a224-a136-r2-protection.py'),pathlib.Path('/private/tmp/a224-a136-r2-admission-retest.py'),pathlib.Path(__file__).resolve()]:
 dest=D/q.name;require(not dest.exists(),'HELPER_COPY_EXISTS');shutil.copyfile(q,dest)
stage.update(q for q in D.rglob('*') if q.is_file());stage.update(q for q in A.rglob('*') if q.is_file());stage.update([R/'docs/09-交接清单.md',R/'docs/12-当前批次验收清单.md'])
manifest={'task':'A136','status':'EXACT_FAILED_STAGE_CHECKPOINT_FILES','baseCommit':'e5e1b4a5fb9e3915dc061bf5926e86d22ef7541b','files':[{'relative':str(q.relative_to(R)),**pin(q)} for q in sorted(stage)],'publicArchiveFiles':len(origins),'archiveOriginsPin':pin(O/'ARCHIVE-ORIGINS.json'),'acceptedItems':8,'pendingItems':6,'actualBusinessCalls':31,'stageActualCalls':1,'wholeOrdinalAccepted':False,'futureSourceCandidatesExcluded':True,'privateStreamsCredentialsAndNativePlanExcluded':True};put(O/'CHECKPOINT-FILES.json',manifest)
print(json.dumps({'files':len(stage),'publicArchiveFiles':len(origins),'manifestPin':pin(O/'CHECKPOINT-FILES.json'),'accepted':8,'calls':31,'actualStageCalls':1}))
