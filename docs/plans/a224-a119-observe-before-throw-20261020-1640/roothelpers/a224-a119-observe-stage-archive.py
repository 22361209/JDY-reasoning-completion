"""Fixed R5 phase archive: selected public evidence only, no native IO."""
from pathlib import Path
import json,hashlib,datetime,os,shutil
R=Path('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository');T=R/'tools/a224-a119-java-config-recovery'
F=Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a119-observe-before-throw-20261020-1640');O=F/'execution';E=O/'evidence';A=O/'short';D=A/'admission';P=T/'next-a119-observe-before-throw-r5';DOC=R/'docs/plans'/F.name
PREVIOUS=Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a119-ordinary-get-closure-20261020-1535')
def read(q):return json.loads(q.read_text())
def pin(q):
 b=q.read_bytes();return {'path':str(q),'sha256':hashlib.sha256(b).hexdigest(),'bytes':len(b)}
def put(q,v):
 with q.open('x') as f:json.dump(v,f,ensure_ascii=False,indent=2);f.write('\n');f.flush();os.fsync(f.fileno())
def copy(q,to):
 assert q.is_file() and not q.is_symlink() and not to.exists();to.parent.mkdir(parents=True,exist_ok=True);shutil.copy2(q,to);assert pin(q)['sha256']==pin(to)['sha256']
def main():
 os.umask(0o077);outer=read(D/'OUTER-RESULT.json');actual=read(D/'ACTUAL-REVIEW.json');post=read(D/'POSTFLIGHT.json');life=outer['lifecycle'];ab=read(F/'evidence/PURE-AB-REVIEW.json');business=read(A/'evidence/business-result.json');result=read(A/'evidence/result.json');close=read(A/'evidence/closeout.json')
 assert actual['recordAccepted'] is True and actual['wholeOrdinalAccepted'] is False and actual['nextPhaseApproved'] is False and actual['openP1']==actual['openP2']==0
 assert life['exitCode']==1 and all(life[k] for k in ['childClosed','processGroupEmpty','outputDescriptorsClosed'])
 assert business['firstFailure']==result['firstFailure']==read(A/'evidence/first-failure.json')=={'stage':'LATE_RELEASE','code':'A119_LATE_READ_SINGLE_REQUEST'}
 assert post['counts']=={'containers':60,'volumes':55,'networks':28} and post['preexistingResourcesPreserved'] is True and post['ownedResourcesAndCredentialsRemoved'] is False
 assert result['reportErrors']==result['entryCleanupErrors']==[] and len(outer['publicResultPins'])==4 and outer['collectionErrors']==[]
 assert ab['recordAccepted'] is True and ab['orderingDefectProven'] is True and business['snapshotPsqlCalls']==2 and len(business['cases'])==1
 assert not (O/'full/EXECUTION-SPEC.json').exists();task=read(F/'TASK.json');duration=(life['endedNs']-life['startedNs'])/1e9
 root={'task':'A224_A119_OBSERVE_BEFORE_LATCHED_THROW','ordinal':105,'status':'FAILED_SHORT_FIRST_CAUSE_RECORDED_SINGLE_REQUEST_ATTRIBUTION_PENDING','runId':outer['runId'],'baseCommit':task['baseCommit'],'sourceDelivery':pin(P/'RUNTIME-DELIVERY.json'),'sourceReview':pin(E/'RUNTIME-SOURCE-REVIEW.json'),'controllerReview':pin(F/'evidence/ROOT-CONTROLLER-REVIEW.json'),'pureABReview':pin(F/'evidence/PURE-AB-REVIEW.json'),'outerResult':pin(D/'OUTER-RESULT.json'),'actualReview':pin(D/'ACTUAL-REVIEW.json'),'postflight':pin(D/'POSTFLIGHT.json'),'nativeElapsedSeconds':duration,'firstFailure':business['firstFailure'],'failureReportsComplete':True,'reportErrors':[],'entryCleanupErrors':[],'observed':{'normalUiLogin':1,'normalLogout200AndUnauthenticatedSessionObserved':True,'completedFixtureOperations':5,'ordinaryOldGetCaptured':True,'ordinaryUpstreamValidated':True,'mainFrameNavigated':True,'lateSequences':9,'responseReleaseStarted':True,'responseReleaseSettled':False,'originalRequestTerminal':'NONE','snapshotPsqlCalls':2,'requiredShortSnapshotPsqlCalls':4,'originalPNGs':0,'requiredShortPNGs':2},'secondaryErrors':{'late':business['cases'][0]['cleanup']['lateErrors'],'manualClient':business['cases'][0]['cleanup']['manualClients']['errors'],'fixture':business['cases'][0]['cleanup']['errors'],'entry':close['errors']},'failureClassification':{'known':'Driver onRequest saw a second Context candidate matching path+view before candidate method/origin/Page/frame/resource checks. Source failure observation-order defect is corrected and actual first-failure/result/closeout persist.','notProven':['second candidate method/origin/Page/frame/tenant or document identity','product duplicate request','second candidate is deliberate TARGET_EMPTY verification GET; this stage was never reached','unique network/product first cause'],'privateLogReads':0},'businessAccepted':False,'driverUsable':False,'wholeOrdinalAccepted':False,'normalLogoutObserved':True,'fullRestoreAccepted':False,'resourceCleanupAccepted':False,'nextPhaseApproved':False,'fullExecuted':False,'a224AcceptedItems':11,'a224PendingItems':3,'retained':{'newContainers':2,'newVolumes':2,'newNetworks':1,'privateCredentialAndConfigurationFiles':2,'actorRemaining':None,'sharedClientAndReceiptUnknown':True,'oldUnknownCleared':False},'protected':{'originalFiles':6343,'originalPreserved':True,'allPrior58Containers53Volumes27NetworksPreserved':True,'frozenPublicInputs':1268,'childGroupDescriptorsClosed':True,'nativeTestBrowserProcesses':0},'versions':{'runtimeFiles':24,'sameR4':20,'deltaR4':4,'boundedABSpanExact':True,'newProductBuilds':0,'newJavaCompiles':0,'projectFullRuns':0},'owner':{'completePinCount':1241,'fields':23,'upperUtf8Bytes':486098,'actualBytes':post['ownerFileMetadataOnly']['bytes'],'originalLimit':1048576,'limitUnchanged':True,'contentsRead':False},'boundedNextStep':'Keep all guards and retained scene. Finite read-only diagnosis must distinguish second candidate attribution from established failure code; any future observation only fixed allowlisted public booleans/enums, source-reviewed separately. Do not ignore second request, relax uniqueness, mutate frozen sources or automatically retry/full. Avoid another general wrapper.','a153FormalStarted':False,'a225Started':False,'push':False,'merge':False,'deploy':False}
 put(F/'ROOT-FAILURE.json',root)
 previous=PREVIOUS/'CURRENT-14-STATUS.json';ledger=read(previous);before=json.loads(json.dumps(ledger));now=datetime.datetime.now(datetime.timezone.utc).isoformat()
 for item in ledger['items']:
  if item['ordinal']!=105:continue
  item['priorCurrentStatusBeforeObserveShort']={'wholeItemStatus':item['wholeItemStatus'],'failureReceipt':item['failureReceipt']}
  item.update({'wholeItemStatus':root['status'],'wholeOrdinalAccepted':False,'businessAccepted':False,'resourceCleanupAccepted':False,'failureReceipt':pin(F/'ROOT-FAILURE.json'),'currentObserveFirstShort':{'runId':outer['runId'],'result':pin(A/'evidence/result.json'),'outerResult':pin(D/'OUTER-RESULT.json'),'actualReview':pin(D/'ACTUAL-REVIEW.json'),'nativeElapsedSeconds':duration,'firstFailure':business['firstFailure'],'actualNormalUiLogins':1,'actualNormalLogouts':1,'fullRestoreAccepted':False,'resourceCleanupAccepted':False,'wholeOrdinalAccepted':False},'nextStep':root['boundedNextStep']})
 assert all(x==y for x,y in zip(before['items'],ledger['items']) if x['ordinal']!=105)
 counts=ledger['counts'];counts['pilotShortBusinessRuns']+=1;counts['totalActualBusinessInvocationsIncludingPilots']+=1
 assert counts['newRealRuns']==43 and counts['pilotShortBusinessRuns']==9 and counts['totalActualBusinessInvocationsIncludingPilots']==52 and counts['wholeItemsNewlyAccepted']==11 and counts['pendingWholeItems']==3
 ledger.setdefault('priorCurrentAttempts',[]).append(ledger['latestCurrentAttempt']);ledger['latestCurrentAttempt']=pin(D/'OUTER-RESULT.json');ledger.setdefault('priorCurrentDiagnostics',[]).append(ledger['latestCurrentDiagnostic']);ledger['latestCurrentDiagnostic']=pin(F/'ROOT-FAILURE.json');ledger['currentActualInvocationAccounting']='43 original targeted +9 pilot short =52 genuine business invocations. R5 one normal short failed with first code SINGLE_REQUEST preserved plus separate cleanup; original full not run. Source-bound two synthetic children are diagnosis only.'
 ledger['activeStage']={'task':root['task'],'ordinal':105,'status':root['status'],'receipt':pin(F/'ROOT-FAILURE.json'),'phase':'FAILED_SHORT_SAVED_PENDING_FINITE_ATTRIBUTION_DIAGNOSIS'};ledger['priorStageDelivery']=pin(PREVIOUS/'DELIVERY-RECEIPT.json');ledger['updatedAt']=now;ledger['createdAt']=now
 assert ledger['latestCurrentAcceptance']==before['latestCurrentAcceptance'];put(F/'CURRENT-14-STATUS.json',ledger)
 text='''---
taskKind: governance
roadmapItemIds: []
roadmapGateId: null
---

A119观察先于抛错的最小修复已验证；原normal短流程仍失败，A224维持11/14。

源绑定A/B的一次门禁运行两个固定Node子进程，0.177093秒：原顺序exit1在首因catch后cleanup started即被二次fatal中断；唯一observe-first变更保持同一首因并完成cleanup及下一事件循环，exit0。这仅证明测试驱动的Promise观察顺序缺陷，不证明真实业务根因。24份runtime相对r4为20份相同、4份最小差异，另外三处仅新输出根/四端口接线；旧SQL、业务/权限、单请求/正文/源/身份、恢复/CAS与清理保护保持。

单次真实原normal短流程约66.458386秒，自然exit1，完整保留first-failure、business-result、closeout、result四报告。首错为LATE_RELEASE/A119_LATE_READ_SINGLE_REQUEST；后续TRANSPORT_CLOSE、clients和proxy错误各自另记，没有覆盖首因。正常UI登录、五个夹具HTTP、旧GET真实上游校验、账套切换/页面导航和正常注销200及未认证session已观察；原Request终态仍NONE，response release未settle，snapshot仅2/4、原PNG0/2。不能把准确报告或正常注销当作业务、恢复、身份/清理或整项通过，full未运行。

SINGLE仅证明Context第二个path+view匹配候选，因为该检查在method/origin/Page/frame/resource校验之前。第二候选属于哪个document/Page/tenant尚未证明，TARGET_EMPTY阶段尚未执行；不能当成合法新请求忽略，也不能因此认定产品重复。后续只做有限归属诊断，保持唯一性要求；不再用整包重跑发现工具问题，不另造通用框架。

完整owner1241pins/23字段估算486098B，实际486072B，原双1MiB限制不变。原58C53V27N、原工作树6343文件与1268冻结输入全部保留；本次残留2C2V1N及2个0600凭据/配置，当前60C55V28N。backend/frontend已闭，PG/Redis留存，child/group/FD/CFT已闭；client/receipt仍UNKNOWN，恢复、精确资源清理未证，现场不得复用或盲清。没有读取私有stderr、owner、DB或Docker日志，未复制私密输入/streams/业务行。

A136、A142和A105原检查已经分别通过并保存；原有13条记录及latestAcceptance完整保持。阶段仅一次本地commit/bundle/bare-tree核验，产品构建、Java编译、项目full、push/merge/deploy均0。A153仅证据缺口预检，A225关闭；继承文档门禁2236 missing links本轮未重跑，不称全绿。详细版本、结果和后续边界见本目录ROOT-FAILURE.json、CURRENT-14-STATUS.json及execution；墙钟/保存耗时见外部DELIVERY-RECEIPT。
'''
 DOC.mkdir(parents=True);(DOC/'RESULT.md').write_text(text)
 preserved=E/'PRE-STAGE-CURRENT-DOCUMENTS';preserved.mkdir();preserve=[]
 notice='**A119准确首因已落定，A224仍11/14。** 见 `plans/'+F.name+'/RESULT.md`。最小Promise顺序修复后四报告完整；真实normal首错LATE_RELEASE/A119_LATE_READ_SINGLE_REQUEST，后续清理错误另记，正常注销已观察；第二候选归属/恢复/清理未证。残留2C2V1N与2输入保留，full未跑，不放宽single。以下历史保持。\n\n'
 for name in ['docs/09-交接清单.md','docs/12-当前批次验收清单.md']:
  q=R/name;copy(q,preserved/(q.name+'.txt'));preserve.append(pin(preserved/(q.name+'.txt')));old=q.read_text();at=old.find('\n---\n',4)+5;assert old.startswith('---\n') and at>5;q.write_text(old[:at]+'\n'+notice+old[at:])
 put(E/'CURRENT-DOCUMENTS-PRESERVATION.json',{'task':'A119_UI','previousLedgerPin':pin(previous),'historicalDocumentsPreserved':preserve,'appendCurrentNoticeOnly':True})
 for q in sorted(F.glob('*.json')):copy(q,DOC/q.name)
 for q in sorted((F/'evidence').glob('*.json')):copy(q,DOC/'evidence'/q.name)
 for q in sorted(E.rglob('*')):
  if q.is_file():copy(q,DOC/'execution/evidence'/q.relative_to(E))
 for q in sorted(A.glob('*.json')):copy(q,DOC/'execution/short'/q.name)
 for directory in ['admission','evidence']:
  for q in sorted((A/directory).glob('*.json')):copy(q,DOC/'execution/short'/directory/q.name)
 helpers=DOC/'roothelpers';helpers.mkdir()
 for name in ['a224-a119-observe-control.py','a224-current-a119-observe-execution.json','a224-current-a119-observe.json','a224-a119-observe-stage-archive.py']:copy(Path('/private/tmp')/name,helpers/name)
 files=[R/'docs/09-交接清单.md',R/'docs/12-当前批次验收清单.md']+[q for base in [P,DOC] for q in base.rglob('*') if q.is_file()]
 rows=[{**pin(q),'relative':str(q.relative_to(R))} for q in sorted(files)];put(F/'CHECKPOINT-FILES.json',{'task':'A119_UI','status':'PUBLIC_FAILED_STAGE_FOR_INDEPENDENT_ARCHIVE_REVIEW','files':rows,'privateArtifactsCopied':0,'sourceRuntime24UnchangedFromActual':True,'wholeOrdinalAccepted':False,'firstFailureNowPreserved':True})
 print(json.dumps({'task':'A119_UI','status':'FAILED_STAGE_PUBLIC_ARCHIVE_PREPARED','files':len(rows),'acceptedItems':11,'pendingItems':3,'originalCalls':43,'shortCalls':9,'totalCalls':52,'nativeElapsedSeconds':duration,'privateCopied':0}))
if __name__=='__main__':main()
