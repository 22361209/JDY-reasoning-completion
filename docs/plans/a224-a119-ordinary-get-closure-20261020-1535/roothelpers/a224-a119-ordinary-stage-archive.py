"""Archive only this failed A119 stage's reviewed public evidence; no native IO."""
from pathlib import Path
import json,hashlib,datetime,os,shutil,subprocess
R=Path('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository');T=R/'tools/a224-a119-java-config-recovery'
F=Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a119-ordinary-get-closure-20261020-1535');O=F/'execution';E=O/'evidence';A=O/'short';D=A/'admission';P=T/'next-a119-ordinary-closure-r4';DOC=R/'docs/plans'/F.name
def read(q):return json.loads(q.read_text())
def pin(q):
 b=q.read_bytes();return {'path':str(q),'sha256':hashlib.sha256(b).hexdigest(),'bytes':len(b)}
def put(q,v):
 with q.open('x') as f:json.dump(v,f,ensure_ascii=False,indent=2);f.write('\n');f.flush();os.fsync(f.fileno())
def copy(q,to):
 assert q.is_file() and not q.is_symlink() and not to.exists();to.parent.mkdir(parents=True,exist_ok=True);shutil.copy2(q,to);assert pin(q)['sha256']==pin(to)['sha256']
def main():
 os.umask(0o077);diag=read(E/'DIAGNOSTIC-REVIEW.json');assert diag['recordAccepted'] is True and diag['firstBusinessCauseProven'] is False
 outer=read(D/'OUTER-RESULT.json');actual=read(D/'ACTUAL-REVIEW.json');post=read(D/'POSTFLIGHT.json');life=outer['lifecycle'];assert life['exitCode']==1 and all(life[k] for k in ['childClosed','processGroupEmpty','outputDescriptorsClosed'])
 assert actual['wholeOrdinalAccepted'] is False and actual['nextPhaseApproved'] is False and post['counts']=={'containers':58,'volumes':53,'networks':27}
 assert not (O/'full/EXECUTION-SPEC.json').exists();task=read(F/'TASK.json');duration=(life['endedNs']-life['startedNs'])/1e9
 root={'task':'A224_A119_ORDINARY_GET_CLOSURE','ordinal':105,'status':'FAILED_SHORT_AFTER_SWITCH_FATAL_FIRST_CAUSE_UNRECORDED','runId':outer['runId'],'baseCommit':task['baseCommit'],'sourceDelivery':pin(P/'DELIVERY.json'),'sourceReview':pin(E/'SOURCE-REVIEW.json'),'pureQualification':pin(E/'PURE-GATE-QUALIFICATION.json'),'outerResult':pin(D/'OUTER-RESULT.json'),'actualReview':pin(D/'ACTUAL-REVIEW.json'),'postflight':pin(D/'POSTFLIGHT.json'),'finiteDiagnostic':pin(E/'STDERR-FINITE-RESULT.json'),'diagnosticReview':pin(E/'DIAGNOSTIC-REVIEW.json'),'nativeElapsedSeconds':duration,'observed':{'normalUiLogin':1,'completedWrites':{'CREATE_MASTER_DATA':201,'AUDIT_MASTER_DATA':200,'CREATE_OLD_ORDER':201,'CREATE_ACCOUNT_SET':200,'SWITCH_ACCOUNT_SET':200},'ordinaryOldGetCaptured':True,'ordinaryUpstreamValidated':True,'mainFrameNavigated':True,'lastLateSequence':5,'terminal':'NONE','releaseRequested':False},'fatalClassification':{'code':'A119_GATE_HANDLE_ONCE','notNecessarilyFirstBusinessCause':True,'rawPrivateContentExported':False},'firstFailure':{'stage':'UNRECORDED_AFTER_SWITCH_NAVIGATION','code':None,'unknown':True},'missingRecords':['first-failure.json','business-result.json','closeout.json','result.json'],'businessAccepted':False,'driverUsable':False,'wholeOrdinalAccepted':False,'normalLogoutAccepted':False,'fullRestoreAccepted':False,'resourceCleanupAccepted':False,'nextPhaseApproved':False,'fullExecuted':False,'a224AcceptedItems':11,'a224PendingItems':3,'retained':{'newContainers':3,'newVolumes':2,'newNetworks':1,'privateCredentialAndConfigurationFiles':2,'actorRemaining':None,'originalRequestTerminalUnknown':True,'oldUnknownCleared':False},'protected':{'originalFiles':6343,'originalPreserved':True,'all55PriorContainersPreserved':True,'all51PriorVolumesPreserved':True,'all26PriorNetworksPreserved':True,'frozenPublicInputs':1279},'versions':{'runtimeFiles':24,'sameExplicitDonor':17,'changedExplicitDonor':7,'ordinarySixExact':True,'ownedSaleFixtureTwoExact':True,'newProductBuilds':0,'newJavaCompiles':0,'projectFullRuns':0},'boundedNextStep':'Separate one small source-bound two-child A/B proof for observe-before-latched-throw Promise ordering. No global unhandled handler, no single-request guard change, no current-scene reuse/cleanup or full retry. Only after proof decide another short.','a153FormalStarted':False,'a225Started':False,'push':False,'merge':False,'deploy':False}
 put(F/'ROOT-FAILURE.json',root)
 previous=Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a220-low-r-closure-20261020-1422/CURRENT-14-STATUS.json');ledger=read(previous);before=json.loads(json.dumps(ledger));now=datetime.datetime.now(datetime.timezone.utc).isoformat()
 for item in ledger['items']:
  if item['ordinal']!=105:continue
  item['priorCurrentStatusBeforeOrdinaryShort']={'wholeItemStatus':item['wholeItemStatus'],'failureReceipt':item['failureReceipt'],'entry':item['entry'],'receiver':item['receiver']}
  item.update({'wholeItemStatus':root['status'],'wholeOrdinalAccepted':False,'businessAccepted':False,'resourceCleanupAccepted':False,'failureReceipt':pin(F/'ROOT-FAILURE.json'),'currentOrdinaryShort':{'runId':outer['runId'],'result':pin(D/'OUTER-RESULT.json'),'actualReview':pin(D/'ACTUAL-REVIEW.json'),'nativeElapsedSeconds':duration,'actualNormalUiLogins':1,'actualNormalLogouts':None,'fullRestoreAccepted':False,'resourceCleanupAccepted':False,'wholeOrdinalAccepted':False},'nextStep':root['boundedNextStep']})
 assert all(x==y for x,y in zip(before['items'],ledger['items']) if x['ordinal']!=105)
 counts=ledger['counts'];counts['pilotShortBusinessRuns']+=1;counts['totalActualBusinessInvocationsIncludingPilots']+=1;counts['a119FiniteStderrClassifications']=counts.get('a119FiniteStderrClassifications',0)+1
 assert counts['newRealRuns']==43 and counts['pilotShortBusinessRuns']==8 and counts['totalActualBusinessInvocationsIncludingPilots']==51 and counts['wholeItemsNewlyAccepted']==11 and counts['pendingWholeItems']==3
 ledger.setdefault('priorCurrentAttempts',[]).append(ledger['latestCurrentAttempt']);ledger['latestCurrentAttempt']=pin(D/'OUTER-RESULT.json');ledger.setdefault('priorCurrentDiagnostics',[]).append(ledger['latestCurrentDiagnostic']);ledger['latestCurrentDiagnostic']=pin(F/'ROOT-FAILURE.json');ledger['currentActualInvocationAccounting']='43 original targeted +8 pilot short =51 genuine business invocations. This stage normal short1 failed after real5HTTP/upstreamReady/switch; full not run. Two harness failures preserved; finite stderr one-read is diagnosis, not business.'
 ledger['activeStage']={'task':root['task'],'ordinal':105,'status':root['status'],'receipt':pin(F/'ROOT-FAILURE.json'),'phase':'FAILED_STAGE_SAVE_PENDING_SEPARATE_MINIMAL_DIAGNOSIS'};ledger['priorStageDelivery']=pin(Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a220-low-r-closure-20261020-1422/DELIVERY-RECEIPT.json'));ledger['updatedAt']=now;ledger['createdAt']=now
 assert ledger['latestCurrentAcceptance']==before['latestCurrentAcceptance'];put(F/'CURRENT-14-STATUS.json',ledger)
 text='''---
taskKind: governance
roadmapItemIds: []
roadmapGateId: null
---

A119普通GET短流程失败；A224仍11/14。

单次原normal真实闭环运行64.250108秒，自然exit1。已观察正常UI登录200、商品create201/audit200、订单draft201、账套create200/switch200，以及旧普通GET捕获、真实上游200完整校验与页面导航。随后未产出first-failure/business-result/closeout/result，原Request终态NONE、releaseRequested=false。不能把局部HTTP成功或源代码预期当作整项、注销、恢复或清理通过；full原normal→fault未运行。

唯一有限stderr投影识别致退出代码A119_GATE_HANDLE_ONCE，未导出原文、消息、stack、凭据、HTTP或SQL。它可能是派生错误，最早business首因仍UNKNOWN。另有确定source缺口：bounded先抛已闩锁failure才观察传入Promise，可能留下未观察拒绝；本轮仅只读定位，未在冻结源补丁或追加真实重跑。

真实前置先集中复用既有字节解码、17配置与SALE夹具2模块，24 runtime明确donor17相同7变更。原业务SQL/CAS/full成功合取/恢复/cleanup原字节保持；owner完整1241pins/23字段估算485902，实际485876，原双1MiB未改。原截图合同normal2/fault0已以源事实addendum纠正初估4。纯门禁原9向量覆盖齐，漏manual/assert的两次内存夹具失败及最小续验均保留，未修改runtime迁就测试；不把纯检查计作业务验收。

进程/group/FD/CFT已闭合；原55C51V26N与原工作树6343文件、1279冻结公开输入保持。新增3C2V1N及2credential/config保留，当前58C53V27N；业务、身份、normalLogout、恢复及资源清理均未证，未知现场不得复用或清理。阶段只保存一次本地commit/bundle/bare-tree核验，无私密streams/journal/SQL/业务行归档。已知继承文档门禁2236 missing links本轮未重跑，不称allgreen。

下一独立小包仅评估一组原/observe-first bounded的两个合成Node子进程A/B；无candidate导入/native/HTTP/DB/全局unhandled吞错/单请求保护放宽。证明后再决定一条真实短流程，不在本包无限追加包装。A153仅前置预检，A225不启动。项目full、新产品构建、push、merge、deploy均0。

详细公开证据与精确版本见同目录ROOT-FAILURE.json、CURRENT-14-STATUS.json及execution/；实际阶段墙钟和保存耗时见外部DELIVERY-RECEIPT。
'''
 DOC.mkdir(parents=True);(DOC/'RESULT.md').write_text(text)
 preserved=E/'PRE-STAGE-CURRENT-DOCUMENTS';preserved.mkdir();preserve=[]
 notice='**A119普通GET短流程失败，A224仍11/14。** 见 `plans/'+F.name+'/RESULT.md`。真实5HTTP、旧GET上游就绪与切换已观察；导航后fatal A119_GATE_HANDLE_ONCE，首因/终态/注销/恢复未证。新增3C2V1N与2输入保留，不重试full；下一步仅独立最小Promise诊断。以下历史保持。\n\n'
 for name in ['docs/09-交接清单.md','docs/12-当前批次验收清单.md']:
  q=R/name;copy(q,preserved/(q.name+'.txt'));preserve.append(pin(preserved/(q.name+'.txt')));old=q.read_text();at=old.find('\n---\n',4)+5;assert old.startswith('---\n') and at>5;q.write_text(old[:at]+'\n'+notice+old[at:])
 put(E/'CURRENT-DOCUMENTS-PRESERVATION.json',{'task':'A119_UI','previousLedgerPin':pin(previous),'historicalDocumentsPreserved':preserve,'appendCurrentNoticeOnly':True})
 for q in sorted(F.glob('*.json')):copy(q,DOC/q.name)
 for q in sorted(E.rglob('*')):
  if q.is_file():copy(q,DOC/'execution/evidence'/q.relative_to(E))
 for q in sorted(A.glob('*.json')):copy(q,DOC/'execution/short'/q.name)
 for directory in ['admission','evidence']:
  for q in sorted((A/directory).glob('*.json')):copy(q,DOC/'execution/short'/directory/q.name)
 helpers=DOC/'roothelpers';helpers.mkdir()
 for name in ['a224-a119-ordinary-control.py','a224-current-a119-ordinary.json','a224-a119-stderr-finite-reader.py','a224-a119-stderr-finite-reader-r2.py','a224-a119-ordinary-stage-archive.py']:copy(Path('/private/tmp')/name,helpers/name)
 files=[R/'docs/09-交接清单.md',R/'docs/12-当前批次验收清单.md']+[q for base in [P,DOC] for q in base.rglob('*') if q.is_file()]
 rows=[{**pin(q),'relative':str(q.relative_to(R))} for q in sorted(files)];put(F/'CHECKPOINT-FILES.json',{'task':'A119_UI','status':'PUBLIC_FAILED_STAGE_FOR_INDEPENDENT_ARCHIVE_REVIEW','files':rows,'privateArtifactsCopied':0,'sourceRuntime24UnchangedFromActual':True,'wholeOrdinalAccepted':False,'actualReviewKnownReportingP2Preserved':True})
 print(json.dumps({'task':'A119_UI','status':'FAILED_STAGE_PUBLIC_ARCHIVE_PREPARED','files':len(rows),'acceptedItems':11,'pendingItems':3,'originalCalls':43,'shortCalls':8,'totalCalls':51,'nativeElapsedSeconds':duration,'privateCopied':0}))
if __name__=='__main__':main()
