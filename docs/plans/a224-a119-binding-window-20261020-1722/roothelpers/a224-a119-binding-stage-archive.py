"""Fixed R6 public failed-stage archive; no private/native IO or original writes."""
from pathlib import Path
import json,hashlib,datetime,os,shutil
R=Path('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository');T=R/'tools/a224-a119-java-config-recovery'
F=Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a119-binding-window-20261020-1722');O=F/'execution';E=O/'evidence';A=O/'short';D=A/'admission';P=T/'next-a119-binding-window-r6';DOC=R/'docs/plans'/F.name
PREV=F.parent/'a224-a119-observe-before-throw-20261020-1640'
def read(q):return json.loads(q.read_text())
def pin(q):
 b=q.read_bytes();return {'path':str(q),'sha256':hashlib.sha256(b).hexdigest(),'bytes':len(b)}
def put(q,v):
 with q.open('x') as f:json.dump(v,f,ensure_ascii=False,indent=2);f.write('\n');f.flush();os.fsync(f.fileno())
def copy(q,to):
 assert q.is_file() and not q.is_symlink() and not to.exists();to.parent.mkdir(parents=True,exist_ok=True);shutil.copy2(q,to);assert pin(q)['sha256']==pin(to)['sha256']
def main():
 os.umask(0o077);outer=read(D/'OUTER-RESULT.json');actual=read(D/'ACTUAL-REVIEW.json');post=read(D/'POSTFLIGHT.json');life=outer['lifecycle'];business=read(A/'evidence/business-result.json');result=read(A/'evidence/result.json');case=business['cases'][0];protocol=read(F/'protocol/OUTER-RESULT.json');pr=read(F/'protocol/ACTUAL-REVIEW.json');pp=read(F/'protocol/POSTFLIGHT.json');pure=read(E/'PURE-GATE-REVIEW.json')
 assert actual['recordAccepted'] is True and actual['wholeOrdinalAccepted'] is False and actual['nextPhaseApproved'] is False and actual['openP1']==actual['openP2']==0
 assert life['exitCode']==1 and all(life[k] for k in ['childClosed','processGroupEmpty','outputDescriptorsClosed']) and outer['collectionErrors']==[] and len(outer['publicResultPins'])==4
 assert business['firstFailure']==result['firstFailure']==read(A/'evidence/first-failure.json')=={'stage':'LATE_RELEASE','code':'A119_LATE_READ_TIMEOUT'}
 assert business['snapshotPsqlCalls']==4 and all(case['cleanup'][k] is True for k in ['clientsClosed','requestsDrained','ownershipVerified','identityClosed','otherAccountsUnchanged','sharedAdminDatabaseUnchanged']) and case['cleanup']['remaining']==0 and case['cleanup']['lateErrors']==[]
 assert all(result['finalSharedOutcome'][k] in [False,0] for k in result['finalSharedOutcome']) and post['counts']=={'containers':62,'volumes':57,'networks':29} and post['preexistingResourcesPreserved'] is True and post['ownedResourcesAndCredentialsRemoved'] is False
 assert result['reportErrors']==result['entryCleanupErrors']==[] and pure['smallGateAccepted'] is True and pr['recordAccepted'] is True and pr['diagnosisCompleted'] is True and pp['allNativeClosed'] is True and pp['inventory']==post['inventory']
 arms=protocol['publicResult']['arms'];assert len(arms)==2 and all(a['pageTerminal']==a['contextTerminal']=='NONE' and a['pageTerminalCount']==a['contextTerminalCount']==0 for a in arms)
 assert not (O/'full/EXECUTION-SPEC.json').exists();task=read(F/'TASK.json');duration=(life['endedNs']-life['startedNs'])/1e9
 root={'task':task['task'],'ordinal':105,'status':'FAILED_SHORT_ORIGINAL_TERMINAL_UNOBSERVED_DATABASE_RESTORED','runId':outer['runId'],'baseCommit':task['baseCommit'],'sourceDeliveryR2':pin(P/'RUNTIME-DELIVERY-R2.json'),'canonicalCorrection':pin(P/'RUNTIME-CANONICAL-CORRECTION.json'),'sourceReview':pin(E/'RUNTIME-SOURCE-REVIEW.json'),'smallGateReview':pin(E/'PURE-GATE-REVIEW.json'),'outerResult':pin(D/'OUTER-RESULT.json'),'actualReview':pin(D/'ACTUAL-REVIEW.json'),'postflight':pin(D/'POSTFLIGHT.json'),'nativeElapsedSeconds':duration,'firstFailure':business['firstFailure'],'failureReportsComplete':True,'reportErrors':[],'entryCleanupErrors':[],'observed':{'normalUiLogin':1,'normalLogout200AndUnauthenticatedSession':True,'fixtureHTTPCompleted':5,'ordinaryOwnedUpstreamValidated':True,'bindingFrozenOnePair':True,'mainFrameNavigated':True,'responseReleaseSettledMs':340,'deadlineMs':15001,'originalRequestTerminal':'NONE','snapshotPsqlCalls':4,'originalPublicPNGs':0,'requiredPublicPNGs':2},'failedNormalRunDatabaseRestoreAccepted':True,'failedNormalRunIdentityAndBusinessCleanupAccepted':True,'sharedOutcomeKnownClean':True,'businessAccepted':False,'driverUsable':False,'wholeOrdinalAccepted':False,'nativeResourceCleanupAccepted':False,'privateCredentialCleanupAccepted':False,'resourceCleanupAccepted':False,'fullOriginalSuiteExecuted':False,'fullOriginalRestoreAccepted':False,'nextPhaseApproved':False,'protocolDiagnostic':{'result':pin(F/'protocol/OUTER-RESULT.json'),'review':pin(F/'protocol/ACTUAL-REVIEW.json'),'postflight':pin(F/'protocol/POSTFLIGHT.json'),'elapsedSeconds':protocol['lifecycle']['elapsedSeconds'],'recordComplete':True,'browserLaunches':1,'contexts':2,'peakContexts':1,'bothArmsPageAndContextTerminal':'NONE','bothArmsNaturalClientClose':True,'socketAcceptedAndClosed':5,'allNativeClosed':True,'ERPBusinessInvocations':0,'DB':0,'actualR6TerminalProven':False,'productFirstCauseProven':False,'limits':'Each observation is3s in synthetic contexts with identical dual subscription. No support for merely switching toContext or route-only cause; no inference of actualR6params.page or browserterminal, no thirdcase/CDP/ERP retry.'},'retained':{'newContainers':2,'newVolumes':2,'newNetworks':1,'privateCredentialAndConfigurationFiles':2,'businessIdentitiesRemaining':0,'sharedStateUnknown':False,'reason':'native teardown is gated by body.ok even after database and identity recovery; no deletion/reuse approved in this stage','oldScenesAndUnknownsPreserved':True},'protected':{'originalFiles':6343,'frozenPublicInputs':1274,'allPrior60Containers55Volumes28NetworksPreserved':True,'nativeTestBrowserProcessesAfterBothRuns':0},'owner':{'completePins':1241,'fields':23,'upperBytes':485804,'actualBytes':post['ownerFileMetadataOnly']['bytes'],'originalLimit':1048576,'limitUnchanged':True,'contentsRead':False},'versions':{'runtimeFiles':24,'sameR5':19,'logicModules':2,'wiringModules':3,'originalBusinessSecuritySQLCASRestoreCleanupExact':True,'newProductBuilds':0,'newJavaCompiles':0,'projectFullRuns':0},'a224AcceptedItems':11,'a224PendingItems':3,'boundedNextStep':'Stop A119 business reruns. Prioritize A220 finite full-prefix OWNER_IO subtype diagnosis. A119 needs a bounded independent feasibility review for an equivalent original-request terminal proof, not further wrapper patching or a waived assertion. Known restored R6 scene requires separate precise owned cleanup admission before reuse/deletion.','a153FormalStarted':False,'a225Started':False,'push':False,'merge':False,'deploy':False}
 put(F/'ROOT-FAILURE.json',root)
 previous=PREV/'CURRENT-14-STATUS.json';ledger=read(previous);before=json.loads(json.dumps(ledger));now=datetime.datetime.now(datetime.timezone.utc).isoformat()
 for item in ledger['items']:
  if item['ordinal']!=105:continue
  item['priorCurrentStatusBeforeBindingShort']={'wholeItemStatus':item['wholeItemStatus'],'failureReceipt':item['failureReceipt']}
  item.update({'wholeItemStatus':root['status'],'wholeOrdinalAccepted':False,'businessAccepted':False,'resourceCleanupAccepted':False,'failureReceipt':pin(F/'ROOT-FAILURE.json'),'currentBindingWindowShort':{'runId':outer['runId'],'result':pin(A/'evidence/result.json'),'outerResult':pin(D/'OUTER-RESULT.json'),'actualReview':pin(D/'ACTUAL-REVIEW.json'),'nativeElapsedSeconds':duration,'firstFailure':business['firstFailure'],'actualNormalUiLogins':1,'actualNormalLogouts':1,'failedNormalDatabaseRestoreAccepted':True,'failedNormalIdentityAndBusinessCleanupAccepted':True,'nativeResourceAndCredentialCleanupAccepted':False,'fullOriginalSuiteExecuted':False,'wholeOrdinalAccepted':False},'protocolDiagnostic':root['protocolDiagnostic'],'nextStep':root['boundedNextStep']})
 assert all(x==y for x,y in zip(before['items'],ledger['items']) if x['ordinal']!=105);counts=ledger['counts'];counts['pilotShortBusinessRuns']+=1;counts['totalActualBusinessInvocationsIncludingPilots']+=1
 assert counts['newRealRuns']==43 and counts['pilotShortBusinessRuns']==10 and counts['totalActualBusinessInvocationsIncludingPilots']==53 and counts['wholeItemsNewlyAccepted']==11 and counts['pendingWholeItems']==3
 counts['standaloneSyntheticProtocolRuns']=counts.get('standaloneSyntheticProtocolRuns',0)+1;ledger.setdefault('priorCurrentAttempts',[]).append(ledger['latestCurrentAttempt']);ledger['latestCurrentAttempt']=pin(D/'OUTER-RESULT.json');ledger.setdefault('priorCurrentDiagnostics',[]).append(ledger['latestCurrentDiagnostic']);ledger['latestCurrentDiagnostic']=pin(F/'ROOT-FAILURE.json');ledger['currentActualInvocationAccounting']='43 original targeted +10 pilot short =53 genuine business invocations. This stage normal short1 fails terminal while database/identity restored. Synthetic9vectors+one2case protocol probe count0ERP.'
 ledger['activeStage']={'task':root['task'],'ordinal':105,'status':root['status'],'receipt':pin(F/'ROOT-FAILURE.json'),'phase':'FAILED_STAGE_SAVE_STOP_A119_REAL_RERUNS_NEXT_A220_DIAGNOSIS'};ledger['priorStageDelivery']=pin(PREV/'DELIVERY-RECEIPT.json');ledger['createdAt']=now;ledger['updatedAt']=now;assert ledger['latestCurrentAcceptance']==before['latestCurrentAcceptance'];put(F/'CURRENT-14-STATUS.json',ledger)
 DOC.mkdir(parents=True);(DOC/'RESULT.md').write_text('''---
taskKind: governance
roadmapItemIds: []
roadmapGateId: null
---

A119仍未通过；A224维持11/14。单次normal真实短流程99.341815秒，首错LATE_RELEASE/A119_LATE_READ_TIMEOUT。停止继续A119业务重跑，先推进A220有限诊断。

本次只在2个既有模块纠正新绑定生命周期：已验真实owned200且Browser/proxy配对1/1后freeze，原Request终态监听独立保留；另3处仅固定root/ports接线。24源19同、2逻辑、3接线，原leaf/SQL/CAS/权限/恢复/精确清理和observe-first修复保持。纯检查9个窄向量一次0.071344秒通过，只说明内存协议符合预期。

实际绑定窗口已走过，旧响应release在340ms settle，原Request终态仍NONE直到15001ms截止；target空列表及原2PNG未完成，full未运行。四份失败/业务/closeout/result报告完整，首因未被后错覆盖。正常UI登录与注销、clientsClosed、4psql独立快照/数据库恢复、ownership/identityClosed/remaining0/其他账套及shared-admin不变均已证实，sharedOutcome全部已知clean；这些失败清理结果不等于业务或整项通过。

为避免再重建ERP猜工具，做一次7.409857秒独立真实浏览器协议对照：1个浏览器、2串行新Context、1个本地合成HTTPserver，无ERP、DB、登录、令牌或产品写入。A无route/B装native形非匹配function route，两边都捕获同一原Request并见服务器自然断开，但各3秒窗口Page和Context终态均NONE。该结果不支持单换Context或route唯一成因，不推实际R6 params.page。无第三case/CDP/新增业务重跑；协议自身2Context/浏览器/5socket/server/group/FD/CFT/端口全部闭合，原6343与1274冻结输入及62C57V29N保持。

失败normal的DB与身份清理已通过；native teardown由body.ok门禁未attempt，故仍保留新2C2V1N与2个0600credential/config。当前62C57V29N，原60C55V28N完整保留，backend/frontend关闭而PG/Redis保留。这是已恢复但尚未native清理的场景，不能混写为shared UNKNOWN，也未准删除或复用。完整owner1241pins/23fields估算485804、实际485778，原双1MiB未改。

A136/A142/A105原检查此前已通过保存；另13条与latestAcceptance完整保全。当前总43原targeted+10pilot=53业务调用；合成检查/协议不计业务通过。阶段只保存一次本地commit/bundle/bare-tree核验；产品构建/Java编译/项目full/push/merge/deploy均0。A153仅缺口预检，A225关闭。继承文档门禁2236 missing links本轮未重跑，不称全绿。

下一步：A220保留原full前R前缀，有限投影OWNER_IO具体类而不重复28组发现工具问题；A119另做原Request终态等价证据可行性评估，不能靠服务器断开替代、砍断言或无限加包装器。精确版本、逐项状态、恢复/清理及协议边界见ROOT-FAILURE.json、CURRENT-14-STATUS.json、execution与protocol；阶段墙钟和预算见外部DELIVERY-RECEIPT。
''')
 preserved=E/'PRE-STAGE-CURRENT-DOCUMENTS';preserved.mkdir();priorDocs=[];notice='**A119终态观测仍阻塞，A224仍11/14。** 见 `plans/'+F.name+'/RESULT.md`。真实normal99.34秒首错LATE_RELEASE/TIMEOUT；DB/身份/注销已恢复，native2C2V1N及2输入保留。7.41秒独立协议两侧终态均NONE，不据合成结果补通过。停止A119业务重跑，先A220有限诊断；full未跑。以下历史保持。\n\n'
 for name in ['docs/09-交接清单.md','docs/12-当前批次验收清单.md']:
  q=R/name;copy(q,preserved/(q.name+'.txt'));priorDocs.append(pin(preserved/(q.name+'.txt')));old=q.read_text();at=old.find('\n---\n',4)+5;assert old.startswith('---\n') and at>5;q.write_text(old[:at]+'\n'+notice+old[at:])
 put(E/'CURRENT-DOCUMENTS-PRESERVATION.json',{'task':'A119_UI','previousLedgerPin':pin(previous),'historicalDocumentsPreserved':priorDocs,'appendCurrentNoticeOnly':True})
 for q in sorted(F.glob('*.json')):copy(q,DOC/q.name)
 for q in sorted((F/'evidence').glob('*.json')):copy(q,DOC/'evidence'/q.name)
 for q in sorted(E.rglob('*')):
  if q.is_file():copy(q,DOC/'execution/evidence'/q.relative_to(E))
 for q in sorted(A.glob('*.json')):copy(q,DOC/'execution/short'/q.name)
 for directory in ['admission','evidence']:
  for q in sorted((A/directory).glob('*.json')):copy(q,DOC/'execution/short'/directory/q.name)
 for q in sorted((F/'protocol').rglob('*')):
  if q.is_file():assert q.suffix in ['.json','.mjs'];copy(q,DOC/'protocol'/q.relative_to(F/'protocol'))
 helpers=DOC/'roothelpers';helpers.mkdir()
 for name in ['a224-a119-binding-control.py','a224-current-a119-binding-execution.json','a224-current-a119-binding.json','a224-a119-binding-stage-archive.py']:copy(Path('/private/tmp')/name,helpers/name)
 rows=[{**pin(q),'relative':str(q.relative_to(R))} for q in sorted([R/'docs/09-交接清单.md',R/'docs/12-当前批次验收清单.md']+[q for b in [P,DOC] for q in b.rglob('*') if q.is_file()])];put(F/'CHECKPOINT-FILES.json',{'task':'A119_UI','status':'FAILED_SHORT_AND_BOUNDED_PROTOCOL_PUBLIC_ARCHIVE_FOR_REVIEW','files':rows,'sourceRuntime24UnchangedFromActual':True,'privateArtifactsCopied':0,'wholeOrdinalAccepted':False,'failedRunDatabaseRestoreAccepted':True,'nativeResourceCleanupAccepted':False})
 print(json.dumps({'files':len(rows),'acceptedItems':11,'pendingItems':3,'originalCalls':43,'shortCalls':10,'totalCalls':53,'nativeElapsedSeconds':duration,'protocolElapsedSeconds':protocol['lifecycle']['elapsedSeconds'],'privateCopied':0}))
if __name__=='__main__':main()
