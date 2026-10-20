"""Save public two-blocker evidence and truthful current ledger; no execution or git mutation."""
from pathlib import Path
import copy,datetime,hashlib,json,os,shutil,stat,subprocess
R=Path('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository')
T=R/'tools/a224-a119-java-config-recovery';S=T/'next-a220-owner-read-r4'
F=Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a220-owner-read-diagnostic-20261020-1820')
OLD=Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a119-binding-window-20261020-1722')
A=F/'original28-execution/full/evidence';Q=F/'prefix-observation-execution/prefix/evidence';W=F/'terminal-wire-diagnostic'
DOC=R/'docs/plans'/F.name
BASE='ce23d0a319d2e84e39a80e99acbfbc7a0d12caf6'
def read(p):return json.loads(p.read_text())
def pin(p):
 b=p.read_bytes();return {'path':str(p),'sha256':hashlib.sha256(b).hexdigest(),'bytes':len(b)}
def put(p,d):
 fd=os.open(p,os.O_CREAT|os.O_EXCL|os.O_WRONLY|os.O_NOFOLLOW,0o600)
 with os.fdopen(fd,'w') as f:json.dump(d,f,ensure_ascii=False,indent=2);f.write('\n');f.flush();os.fsync(f.fileno())
def git(*args):return subprocess.check_output(['/usr/bin/git',*args],cwd=R,text=True).strip()
def main():
 os.umask(0o077);assert git('rev-parse','HEAD')==BASE and not git('diff','--cached','--name-only') and not git('diff','--name-only')
 result=read(A/'A220-RESULT.json');outer=read(A/'A220-OUTER-RESULT.json');review=read(A/'ACTUAL-REVIEW.json');prefix=read(Q/'ACTUAL-REVIEW.json');wire=read(W/'ACTUAL-REVIEW.json');post=read(A/'POSTFLIGHT.json')
 assert outer['lifecycle']['closed'] and review['recordAccepted'] and not review['wholeOrdinalAccepted'] and review['currentUnknown']
 assert prefix['prefixAccepted'] and prefix['prefixRestorationAccepted'] and prefix['identityClosureAccepted'] and prefix['resourceCleanupAccepted']
 assert wire['recordAccepted'] and wire['diagnosticCleanupAccepted'] and not wire['wholeOrdinalAccepted']
 assert result['fenceFailure']['actorLabel']=='a220_roles_ra' and result['counts']['matrix']==2 and len(result['restorationErrors'])==2 and len(result['cleanupErrors'])==8
 now=datetime.datetime.now(datetime.timezone.utc).isoformat()
 root={'task':'A224_TWO_BLOCKER_FINITE_CHECKPOINT','at':now,'status':'BLOCKED_BUSINESS_ACCEPTANCE_11_OF_14','baseCommit':BASE,'acceptedItems':11,'pendingItems':3,'newWholeItemsAccepted':0,
 'A119':{'wholeOrdinalAccepted':False,'erpBusinessRunsThisStage':0,'wireDiagnosticReview':pin(W/'ACTUAL-REVIEW.json'),'wireResult':pin(W/'OUTER-RESULT.json'),'conclusion':pin(W/'BLOCKER-CONCLUSION.json'),'strictSameRequestBinding':True,'rawTerminal':'NONE','pageTerminal':'NONE','contextTerminal':'NONE','limitedExclusion':'This synthetic window does not support raw terminal arrived then only PW mapping lost it. It does not prove global browser non-emission or the ERP root cause.','alternativeTerminalProofEstablished':False,'unchangedRequirements':'Original15s finished or switch-window ERR_ABORTED, target session/list/DOM/old bill nonleak, original state and recovery/cleanup all remain required.','newDiagnosticCleanupAccepted':True,'oldUnknownsCleared':False},
 'A220':{'wholeOrdinalAccepted':False,'prefixReview':pin(Q/'ACTUAL-REVIEW.json'),'prefixElapsedSeconds':401.855615,'prefixRestoreAndCleanupAccepted':True,'original28RunId':result['runId'],'original28ElapsedSeconds':(outer['lifecycle']['endedNs']-outer['lifecycle']['startedNs'])/1e9,'result':pin(A/'A220-RESULT.json'),'outer':pin(A/'A220-OUTER-RESULT.json'),'actualReview':pin(A/'ACTUAL-REVIEW.json'),'postflight':pin(A/'POSTFLIGHT.json'),'firstFailure':result['firstFailure'],'fenceFailure':result['fenceFailure'],'restorationErrors':result['restorationErrors'],'cleanupErrors':result['cleanupErrors'],'partialCounts':result['counts'],'sameCall403Observation':pin(A/'SAME-CALL-403-OBSERVATION.json'),'serverCategory':'SERVER_403_CONTROL_UNAVAILABLE','clientReadCategory':'OWNER_NO_SUCH_FILE','sameCallBound':True,'actualFailedRole':'RA','oldFailedRole':'R','currentVisibility':pin(A/'CURRENT-OWNER-VISIBILITY-RESULT.json'),'currentPersistentAbsenceExcluded':True,'historicalPublicationVisibilityProven':False,'guardLogProjection':pin(A/'CURRENT-SERVER-REJECTION-RESULT.json'),'guardLogProjectionStatus':'UNKNOWN_POST_INSPECT_OR_IDENTITY_REJECTION','guardExceptionClassProven':False,'uniqueRootCauseProven':False,'restorationAccepted':False,'identityCleanupAccepted':False,'resourceCleanupAccepted':False,'unknownWrite':True,'retainedActors':5,'retainedNewResources':{'containers':3,'volumes':2,'networks':1,'sensitiveInputs':4},'priorResourcesPreserved':True,'automaticRetry':False},
 'A153':{'formalStarted':False,'acceptedPredecessors':11,'requiredPredecessorReceipts':13,'qualifiedStandardDtos':5,'customAcceptedResultsRequiringLosslessQualification':6,'priorSixReceiptEstimateConfirmed':False,'evidenceQualification':pin(F/'evidence/A153-EVIDENCE-GAP-RESULT.json'),'A126ScopeCorrection':pin(F/'evidence/A153-PRECHECK-CORRECTION-A126.json'),'rules':'Keep actual receiver source SHA and launcher closure, A126 approved exclusion and A135 cumulative history. No PASS DTO synthesized or count padded.'},
 'accounting':{'newOriginalBusinessInvocations':1,'newPilotShortBusinessInvocations':0,'newFirstROpenPrefixBusinessInvocations':1,'originalBusinessInvocations':44,'pilotShortBusinessInvocations':10,'firstROpenPrefixBusinessInvocations':1,'totalGenuineBusinessInvocations':55,'newSyntheticWireProbes':1,'newWholeItemsAccepted':0,'normalUiLoginSubmissionsThisStage':6,'sensitivePasswordSubmissionsThisStage':0,'humanLoginsThisStage':0,'backendBuilds':0,'frontendBuilds':0,'javaControlOrDiagnosticCompiles':3,'pureGateProcesses':4,'firstPureDeltaFailurePreserved':True,'projectFullRuns':0,'commitsBeforeCheckpointSave':0,'goalBudget':'unbounded','goalUsageMeasured':False},
 'preservation':{'originalProjectWritten':False,'originalProtectedFilesVerified':6343,'fullFrozenFilesVerified':3508,'oldUnknownCleared':False,'currentUnknownRetained':True,'currentInventoryCounts':post['counts'],'rawPrivateArtifactsArchived':False,'rawBrowserLogsExported':False,'rawServerLogsExported':False},'A225Started':False,'A226Started':False,'push':False,'merge':False,'deploy':False}
 put(F/'ROOT-DIAGNOSTIC-RESULT.json',root)
 gaps={'task':'A224_NEXT_EVIDENCE_GAPS','at':now,'automaticNewBusinessRuns':0,'A119':{'missing':'Auditable terminal fact for original ordinary UI request within original switch window, followed by every original isolation/assertion.','notEquivalent':['socket close','reload complete','proxy released','networkidle','new list empty alone','unmapped NetLog cancel code'],'nextMethod':'Only a source-backed same-request network-terminal equivalence design, including CDP/session/frame/request identity and original timing. No ERP rerun, timeout increase, forced cancellation, or product navigation change without new evidence.'},'A220':{'missing':'Failure-adjacent host publication and both guest path identities/visibility; current metadata cannot reconstruct that instant. Server generic403 and later client ENOENT remain distinct.','nextMethod':'A separately bounded synthetic filesystem publication/visibility reproduction or a reviewed publication-neighbor observation, keeping original identity/CAS/auth checks. Do not use original28 to discover tool behavior.','notApprovedByThisCheckpoint':['another original28','current or old UNKNOWN reuse/cleanup','privilege elevation','owner protection relaxation']},'A153':{'missing':'Six existing accepted custom receipts need lossless standard field projection with full source closure; two predecessors are still unaccepted.','standardDtoOrdinals':[119,122,124,129,134],'customOrdinals':[93,106,107,111,112,121],'A126':'Existing approved F021 exclusion proof already exists; source must bind actual leaf, preserve scoped acceptance.','A135':'22current+167historical-reset+3historical-profile are cumulative, not one all-green process.','formalAcceptanceStarted':False},'secondaryLogDiagnostic':{'firstUnknownPreserved':True,'knownCollectorLimit':'Classification was not persisted before the third inspect/strict equality check. Current evidence cannot distinguish inspect error, real identity difference, or harmless Mounts order.','nextDesignOnly':'Persist finite categories UNQUALIFIED before postcheck; compare complete mount multisets by unique Destination. No reread consumed in this checkpoint.'}}
 put(F/'NEXT-EVIDENCE-GAPS.json',gaps)
 ledger=read(OLD/'CURRENT-14-STATUS.json');prior=copy.deepcopy(ledger);ledger['inheritedCreatedAt']=ledger['createdAt'];ledger['createdAt']=now;ledger['updatedAt']=now;ledger['priorCurrentLedger']=pin(OLD/'CURRENT-14-STATUS.json')
 ledger['counts'].update(newRealRuns=44,totalActualBusinessInvocationsIncludingPilots=55,standaloneSyntheticProtocolRuns=2,a220FirstROpenPrefixBusinessRuns=1,a220CurrentOwnerVisibilityMetadataRuns=1,a220CurrentServerLogCategoryAttempts=1)
 item=next(x for x in ledger['items'] if x['ordinal']==172)
 item.setdefault('priorAttempts',[]).append({k:copy.deepcopy(v) for k,v in item.items() if k!='priorAttempts'})
 item.update(wholeItemStatus='FAILED_ORIGINAL28_RA_OPEN_AFTER_ACCEPTED_FIRST_R_PREFIX',wholeOrdinalAccepted=False,businessAccepted=False,fullBusinessRestorationAccepted=False,resourceCleanupAccepted=False,runId=result['runId'],newRealRuns=item['newRealRuns']+1,firstROpenPrefixBusinessRuns=1,entry=pin(S/'prefix/simple-entry.mjs'),receiver=pin(S/'prefix/simple-entry.mjs'),currentResourceProposal=pin(S/'prefix/evidence/codex-ui-original28-after-prefix-20261020-1820/A220-PROPOSAL.json'),independentReview=pin(A/'ACTUAL-REVIEW.json'),postflight=pin(A/'POSTFLIGHT.json'),failureReceipt=pin(F/'ROOT-DIAGNOSTIC-RESULT.json'),actualAgentLogins=4,actualSensitiveSubmissions=0,actualHumanLogins=0,coverageGroupsPassed=2,retainedActors=5,oldUnknownCleared=False,firstFailure=result['firstFailure'],fenceFailure=result['fenceFailure'],uniqueRootCauseProven=False,firstROpenPrefixAccepted=True,firstROpenPrefixReview=pin(Q/'ACTUAL-REVIEW.json'),currentSameCall403Observation=pin(A/'SAME-CALL-403-OBSERVATION.json'),currentVisibilityDiagnostic=pin(A/'CURRENT-OWNER-VISIBILITY-RESULT.json'),currentServerLogProjection=pin(A/'CURRENT-SERVER-REJECTION-RESULT.json'),latestStageOriginalBusinessInvocations=1,latestStagePilotShortBusinessInvocations=0,latestStagePublicationDiagnosticRuns=0,nextStep='No repeat original28. Capture publication-adjacent three-view visibility in an independently bounded diagnostic; current paths exist, historical cause UNKNOWN. Retain unknown scene.')
 a119=next(x for x in ledger['items'] if x['ordinal']==105);a119['latestOriginalWireDiagnostic']={'result':pin(W/'OUTER-RESULT.json'),'review':pin(W/'ACTUAL-REVIEW.json'),'conclusion':pin(W/'BLOCKER-CONCLUSION.json'),'erpBusinessRuns':0,'originalTerminalProven':False};a119['nextStep']=gaps['A119']['nextMethod']
 a153=next(x for x in ledger['items'] if x['ordinal']==136);a153['priorReceiptAvailabilityEstimate']={'value':a153['eligibleReceiptsAvailable'],'source':pin(OLD/'CURRENT-14-STATUS.json'),'currentQualificationConfirmed':False};a153['eligibleReceiptsAvailable']=5;a153['currentAcceptedCustomReceiptsRequiringQualification']=6;a153['qualificationEvidence']=pin(F/'evidence/A153-EVIDENCE-GAP-RESULT.json');a153['A126ScopeCorrection']=pin(F/'evidence/A153-PRECHECK-CORRECTION-A126.json');a153['formalStarted']=False
 ledger['currentActualInvocationAccounting']='44 original targeted +10 pilot short +1 first-R-OPEN prefix =55 genuine business invocations. Current synthetic wire probe is0 ERP business.'
 ledger['priorCurrentAttempts'].append(prior['latestCurrentAttempt']);ledger['latestCurrentAttempt']=pin(A/'A220-OUTER-RESULT.json');ledger['priorCurrentDiagnostics'].append(prior['latestCurrentDiagnostic']);ledger['latestCurrentDiagnostic']=pin(F/'ROOT-DIAGNOSTIC-RESULT.json');ledger['latestDiagnosticCheckpoint']=pin(F/'ROOT-DIAGNOSTIC-RESULT.json');ledger['priorStageDelivery']=pin(OLD/'DELIVERY-RECEIPT.json');ledger['activeStage']={'task':root['task'],'ordinal':172,'status':root['status'],'receipt':pin(F/'ROOT-DIAGNOSTIC-RESULT.json'),'phase':'BOUNDED_DIAGNOSIS_COMPLETE_SAVE_CHECKPOINT_NO_AUTOMATIC_RERUN'}
 assert sum(x.get('wholeOrdinalAccepted') is True for x in ledger['items'])==11
 put(F/'CURRENT-14-STATUS.json',ledger)
 text='''# A224 当前检查点：11/14，两个业务阻塞仍未通过

本阶段仅处理 A119 同请求终态观测、A220 同调用拒绝/读取分栏及 A153 回执资格。A119 ERP 不重跑；已通过11项不重跑；A153 正式组合验收、A225/A226、项目 full、push/merge/deploy 均未启动。历史记录不改写。

## A220 实际结果

首次 R OPEN 最短前缀运行401.855615秒，通过正常身份流程、注销、恢复、身份核对和精确清理；它不是原28通过。随后唯一一次原28运行261.344464秒，R/RC两组完成后在 RA OPEN 失败：FENCE_OPEN / DOCUMENT_FENCE_UNKNOWN。相同请求摘要绑定的响应为403 CONTROL_UNAVAILABLE，129字节完整；其后客户端读取返回 OWNER_NO_SUCH_FILE。这不是岗位权限不足的证明，也不是旧R失败的原因已查明。

首因已持久化，2个恢复错误、8个清理错误独立保存。5个身份及本轮3容器、2卷、1网络和4个敏感输入仍按UNKNOWN隔离保留；旧62/57/29资源全部保全。进程组/输出句柄已关闭，浏览器为0，前端端口关闭，保留后台/数据库/Redis仍监听。不能将恢复、清理或整项记为通过。

一次当前metadata观测显示host与容器/tmp、/run/a112路径均存在，guest双alias同inode，只排除当前持续缺失。失败瞬间的三视图可见性仍缺。一次有界日志类别投影在第三inspect/严等后检处拒绝，保存UNKNOWN；无法证明是mount换序、命令异常或真实identity差异，没有补读或用它认定首因。

## A119 与 A153

A119 一个最小受控请求严格绑定原始PW连接/session/request、同Page和Context。原始协议、Page、Context均无终态，抓取120条/50446字节。仅本窗口不支持“raw终态已到、单纯PW映射丢失”；不能断言浏览器全局不发事件或ERP根因。新诊断资源全部关闭。原15秒终态、目标session/list/DOM、旧bill不泄漏、恢复/身份/精确清理全部保留。连接关闭不是通过；NetLog候选尚无同请求映射与固定版本语义证明，不替代原要求。

A153 当前11项接纳对应5份标准DTO（119/122/124/129/134）与6份自定义接纳结果（93/106/107/111/112/121），不是6份已核准标准DTO。最新账本将旧估计6连同来源保留，按真实资格更正为5；没有凑成11或生成PASS回执。六份可做无损字段投影，实际receiver的源码摘要与launcher依赖闭包须保持。A126的F021排除证据已存在，保留scoped范围；A135累计覆盖不能写成一次全绿。尚有两个前置未通过，正式组合验收不能启动。

## 版本、核验与后续

基础ce23d0a3，改动仅独立tools候选与本阶段公开证据。原项目6343文件、完整执行3508冻结输入保持；原业务/权限/恢复断言不改。3次Java控制/诊断编译、4次有限pure进程（含已保留的夹具失败）均属于工具核验，不算新增验收。产品构建0、项目full0；本阶段业务原28一次、最短R前缀一次，原43+新增1=44 original、10short、1prefix，共55真实调用。墙钟/Goal token按用户授权无上限，token用量没有可用精确计量；最多10提交，本阶段只做一个保存提交。未重跑既有2236个历史文档链接问题。

下一步仅按NEXT-EVIDENCE-GAPS.json解决缺失事实，不重复原28发现工具问题，不自动扩建框架，不清除未知现场。各回执、首因、分栏错误、源码冻结、独立审查及资格映射见ROOT-DIAGNOSTIC-RESULT.json和CURRENT-14-STATUS.json。repository.bundle及DELIVERY-RECEIPT.json在一次阶段保存后生成。
'''
 with (F/'README.md').open('x') as f:f.write(text)
 assert not DOC.exists();DOC.mkdir(parents=True)
 allowed={'.json','.md','.patch','.py','.mjs','.java','.png'};copied=[]
 for src in sorted(F.rglob('*')):
  if not src.is_file() or src.suffix not in allowed or any(x.startswith('.') or x.lower()=='private' for x in src.relative_to(F).parts):continue
  assert not src.is_symlink();dst=DOC/src.relative_to(F);dst.parent.mkdir(parents=True,exist_ok=True);shutil.copy2(src,dst);assert pin(src)['sha256']==pin(dst)['sha256'];copied.append(dst)
 helpers={Path(__file__),Path('/private/tmp/a224-current-owner-visibility.py'),Path('/private/tmp/a224-current-server-rejection.py')}
 for freeze in [F/'original28-execution/full/SOURCE-FREEZE.json',F/'prefix-observation-execution/prefix/SOURCE-FREEZE.json',W/'SOURCE-FREEZE.json']:
  for row in read(freeze)['files']:
   p=Path(row['path'])
   if str(p).startswith('/private/tmp/a224') and p.suffix in ('.py','.mjs','.json'):helpers.add(p)
 hdir=DOC/'roothelpers';hdir.mkdir()
 for src in sorted(helpers):
  assert src.is_file() and not src.is_symlink();dst=hdir/src.name;assert not dst.exists();shutil.copy2(src,dst);assert pin(src)['sha256']==pin(dst)['sha256'];copied.append(dst)
 sources=[]
 for src in sorted(S.rglob('*')):
  if not src.is_file():continue
  assert not src.is_symlink() and not any(x.startswith('.') or x.lower()=='private' for x in src.relative_to(S).parts)
  assert src.suffix in {'.java','.class','.json','.mjs','.md','.patch'};sources.append(src)
 files=[]
 for p in sorted(set(copied+sources)):
  assert not git('ls-files','--',str(p.relative_to(R)))
  files.append({**pin(p),'relative':str(p.relative_to(R))})
 put(F/'CHECKPOINT-FILES.json',{'task':root['task'],'baseCommit':BASE,'createdAt':now,'files':files,'count':len(files),'publicEvidenceCopyCount':len(copied),'sourceFileCount':len(sources),'rawPrivateArtifactsIncluded':False,'acceptedWholeCount':11,'fullResultAccepted':False,'rootResultPin':pin(F/'ROOT-DIAGNOSTIC-RESULT.json'),'ledgerPin':pin(F/'CURRENT-14-STATUS.json')})
 print(json.dumps({'status':'PUBLIC_CHECKPOINT_PREPARED','files':len(files),'sourceFiles':len(sources),'publicEvidenceFiles':len(copied),'accepted':11,'pending':3,'wholeAccepted':False,'checkpointPin':pin(F/'CHECKPOINT-FILES.json')}))
if __name__=='__main__':main()
