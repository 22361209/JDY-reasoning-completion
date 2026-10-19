import datetime,hashlib,json,os,pathlib,shutil,stat
R=pathlib.Path('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository');C=json.loads(pathlib.Path('/private/tmp/a224-current-a142-simple-pilot.json').read_text());O=pathlib.Path(C['outputRoot']);F=O.parent/(O.name+'-full');E=F/'evidence';D=pathlib.Path(C['docRoot']);P=pathlib.Path(C['package']);A=R/'docs/plans/assets'/O.name
def need(v,c):
 if not v:raise RuntimeError(c)
def pin(q):
 q=pathlib.Path(q);s=q.lstat();need(stat.S_ISREG(s.st_mode) and not q.is_symlink() and q.resolve()==q,'PIN_PATH');b=q.read_bytes();return {'path':str(q),'sha256':hashlib.sha256(b).hexdigest(),'bytes':len(b)}
def read(q):return json.loads(q.read_text())
def put(q,v):
 q.parent.mkdir(parents=True,exist_ok=True);fd=os.open(q,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
 with os.fdopen(fd,'w') as f:json.dump(v,f,ensure_ascii=False,indent=2);f.write('\n');f.flush();os.fsync(f.fileno())
def overwrite(q,v):q.write_text(json.dumps(v,ensure_ascii=False,indent=2)+'\n')
outer=read(E/'A142-OUTER-RESULT.json');finite=read(E/'A142-RESULT.json');post=read(E/'POSTFLIGHT.json');review=read(E/'ACTUAL-REVIEW.json');short=read(O/'evidence/SHORT-ACTUAL-REVIEW.json');life=outer['lifecycle'];run=outer['runId'];duration=(life['endedNs']-life['startedNs'])/1e9
need(life['closed'] and life['childClosed'] and life['processGroupEmpty'] and life['outputDescriptorsClosed'],'PROCESS_CLOSURE');need(outer['resultPin']==pin(E/'A142-RESULT.json'),'RESULT_PIN');need(review['recordAccepted'] and post['sourceFilesVerified']==6343 and post['frozenFilesVerified']==1522 and post['preexistingResourcesPreserved'] and short['driverUsableAccepted'],'PROTECTION_OR_REVIEW')
passed=review['wholeOrdinalAccepted'] is True
need(not passed or (finite['ok'] and finite['original20Accepted'] and outer['wholeOrdinalAccepted'] and review['businessAccepted'] and review['fullBusinessRestorationAccepted'] and review['resourceCleanupAccepted'] and post['ownedResourcesAndCredentialsRemoved'] and post['inventoryExactlyBaseline'] and all(g['passed'] for g in finite['groups'])),'PASS_CONJUNCTION')
lookups=[{r['path']:r for r in read(q/'SOURCE-FREEZE.json')['files']} for q in [O,F]];preserved=[]
for q in [R/'docs/09-交接清单.md',R/'docs/12-当前批次验收清单.md',O/'CURRENT-14-STATUS.json']:
 actual=pin(q);need(all(actual=={k:rows[str(q)][k] for k in ['path','sha256','bytes']} for rows in lookups),'FROZEN_PRE_UPDATE_DRIFT');dest=O/'evidence/frozen-public-inputs'/(q.relative_to(R) if q.is_relative_to(R) else pathlib.Path('external')/q.name);dest.parent.mkdir(parents=True,exist_ok=True);need(not dest.exists(),'PRESERVATION_EXISTS');shutil.copyfile(q,dest);os.chmod(dest,0o600);preserved.append({'originalFrozenPin':actual,'preservedPin':pin(dest)})
put(O/'evidence/FROZEN-PUBLIC-INPUTS-PRESERVATION.json',{'task':'A142','files':preserved,'shortFrozenFiles':1520,'fullFrozenFiles':1522,'unchangedShortOtherFiles':1517,'unchangedFullOtherFiles':1519,'historicalUnknownsPreserved':True})
accepted=10 if passed else 9;pending=14-accepted;state='ACCEPTED_ORIGINAL20_AND_COMPLETE_RECOVERY' if passed else 'FAILED_RETAINED_AFTER_USABLE_SHORT_PILOT'
receipt={'task':'A142','ordinal':121,'runId':run,'status':state,'wholeOrdinalAccepted':passed,'businessAccepted':review['businessAccepted'],'fullBusinessRestorationAccepted':review['fullBusinessRestorationAccepted'],'resourceCleanupAccepted':review['resourceCleanupAccepted'],'driverUsableAccepted':True,'oldUnknownCleared':False,'a224AcceptedItems':accepted,'a224PendingItems':pending,'totalOriginalBusinessInvocations':39,'pilotShortBusinessInvocations':1,'totalActualBusinessInvocationsIncludingPilots':40,'stageActualInvocations':2,'stageOriginalInvocations':1,'stageShortInvocations':1,'actualFullSeconds':duration,'actualShortSeconds':301.654762,'groupsPassed':sum(g['passed'] for g in finite['groups']),'groupsRequired':20,'successfulAssertionRecords':finite['assertionCount'],'assertionRecordsSuccessful':finite['assertionRecordsSuccessful'],'screenshotCount':finite['screenshotCount'],'normalUiLogins':finite['normalUiLogins'],'normalUiVoids':finite['normalUiVoids'],'firstFailure':finite['firstFailure'],'restorationErrors':finite['restorationErrors'],'cleanupErrors':finite['cleanupErrors'],'nativeCounts':post['counts'],'newRetainedNative':post['additions'],'retainedPrivateInputs':sum(x['exists'] for x in post['privateFileMetadata']),'retainedActorCount':finite['actorsRemaining'],'original6343Preserved':True,'frozenInputsPreservedViaThreeFileMap':True,'processGroupAndDescriptorsClosed':True,'resultPin':pin(E/'A142-RESULT.json'),'outerPin':pin(E/'A142-OUTER-RESULT.json'),'actualReviewPin':pin(E/'ACTUAL-REVIEW.json'),'shortReviewPin':pin(O/'evidence/SHORT-ACTUAL-REVIEW.json'),'postflightPin':pin(E/'POSTFLIGHT.json'),'checkpointMappingPin':pin(P/'ORIGINAL20-MAPPING.json'),'sourceDeliveryPin':pin(P/'DELIVERY.json'),'fullRuns':0,'newBuilds':0,'pushMergeDeploy':0}
name='ROOT-ACCEPTANCE.json' if passed else 'ROOT-FAILURE.json';put(O/name,receipt)
ledger=read(O/'CURRENT-14-STATUS.json');ledger['createdAt']=datetime.datetime.now(datetime.timezone.utc).isoformat();ledger['counts'].update(wholeItemsNewlyAccepted=accepted,pendingWholeItems=pending,newRealRuns=39,pilotShortBusinessRuns=1,totalActualBusinessInvocationsIncludingPilots=40);ledger['priorCurrentAttempts'].append(ledger['latestCurrentAttempt']);ledger['latestCurrentAttempt']=pin(E/'A142-OUTER-RESULT.json')
if passed:ledger['priorCurrentAcceptances'].append(ledger['latestCurrentAcceptance']);ledger['latestCurrentAcceptance']=pin(O/name)
ledger['currentActualInvocationAccounting']='Prior38 original targeted invocations + A142 original20 once =39 original; plus one real short pilot =40 total native business invocations. Pure/read-only diagnostics remain separate.'
x=next(x for x in ledger['items'] if x['ordinal']==121);history=x.get('priorAttempts',[]);history.append({k:v for k,v in x.items() if k!='priorAttempts'});runs=x.get('newRealRuns',0)+1;keep={'ordinal','name','batch','manualSuccessfulLogins','additionalSensitivePasswordForms','staticCountsOnly','existingPartialEvidence','authenticationOperator'}
for k in list(x):
 if k not in keep:x.pop(k)
x.update(priorAttempts=history,newRealRuns=runs,pilotShortRuns=1,wholeItemStatus=state,wholeOrdinalAccepted=passed,businessAccepted=review['businessAccepted'],resourceCleanupAccepted=review['resourceCleanupAccepted'],fullBusinessRestorationAccepted=review['fullBusinessRestorationAccepted'],runId=run,entry=pin(P/'pilot-entry.mjs'),receiver=pin(P/'scripts/pilot-report.mjs'),currentResourceProposal=pin(pathlib.Path(read(F/'EXECUTION-SPEC.json')['proposalPin']['path'])),independentReview=pin(E/'ACTUAL-REVIEW.json'),postflight=pin(E/'POSTFLIGHT.json'),actualAgentLogins=finite['normalUiLogins'],actualSensitiveSubmissions=finite['normalUiVoids'],actualHumanLogins=0,coverageGroupsPassed=sum(g['passed'] for g in finite['groups']),retainedActors=finite['actorsRemaining'],oldUnknownCleared=False)
x['acceptanceReceipt' if passed else 'failureReceipt']=pin(O/name);ledger['activeStage']={'task':'A142','ordinal':121,'status':state,'receipt':pin(O/name),'driverUsableAccepted':True}
for q in [O/'CURRENT-14-STATUS.json',D/'CURRENT-14-STATUS.json']:overwrite(q,ledger)
status={'task':'A142','status':state+'_STAGE_SAVE_PENDING','wholeOrdinalAccepted':passed,'a224AcceptedItems':accepted,'pending':pending,'totalOriginalInvocations':39,'shortInvocations':1,'totalActualBusinessInvocations':40,'rootReceipt':pin(O/name),'historicalUnknownsPreserved':True}
for q in [O/'STATUS.json',D/'STATUS.json']:put(q,status)
result=f'''A142简化执行路径试点：{state}。A224 {accepted}/14、剩余{pending}项。

最短真实业务→正常注销→匿名核对→正常UI重新登录→原反审/恢复→身份/CAS→精确清理，301.654762秒通过并独审接受；8次正常UI、VOID0，只证明driver可用。随后同份源码执行原20组一次，耗时{duration:.6f}秒、通过{sum(g['passed'] for g in finite['groups'])}/20、正常UI{finite['normalUiLogins']}、原VOID{finite['normalUiVoids']}。两原截图、全部原业务/权限/一致性/全量finance和stock CAS/tenant/编号/身份/恢复与精确资源和5私密输入清理标准由原合同判定，未以短通过替代整项。

原25业务/恢复函数及5helpers字节不变，逐项映射见ORIGINAL20-MAPPING.json。只简化独立入口/调用/收集，保留旧驱动；一个受pin的成功合取与结果pin先保存，首错/恢复错/清理错分栏，FAILED不套PASS零计数。完整23字段owner/1911 prepared pins/原1MiB限值及资源归属保护保持。root据实际闭环在PROMOTION-DECISION.json评价是否值得推广，不创建通用框架。

原6343与历史41C39V20N保全。short1520/full1522冻结以3个可变公开文件原字节映射保全。旧UNKNOWN不被新通过清除。原条目调用累计39，另短试点1，实际业务调用合计40。所有私密原文、令牌、业务行与运行journal未归档。构建复用、full回归/新build/push/合并/部署均0。A153最后，A225未启动。精确结果、独审、首错及清理见ROOT与两阶段证据；最终commit/bundle/恢复tree见外部DELIVERY-RECEIPT。
'''
for q in [O/'RESULT.md',D/'RESULT.md']:q.write_text(result)
q=R/'docs/09-交接清单.md';s=q.read_text();end=s.index('\n---\n',4)+5;q.write_text(s[:end]+'\n**A142简化路径试点：'+state+'，累计'+str(accepted)+'/14。** 见 `plans/'+O.name+'/RESULT.md`。短闭环与原20分开验收，旧证据/UNKNOWN保留。以下历史保持。\n'+s[end:])
q=R/'docs/12-当前批次验收清单.md';q.write_text(q.read_text()+'\n## A142简化执行路径试点结果\n\n'+result)
sources=[]
for root in [O,F]:
 for q in root.rglob('*'):
  if q.is_file() and q.suffix in ['.json','.md'] and not any(p.startswith('.') for p in q.relative_to(root).parts):sources.append((q,pathlib.Path('short' if root==O else 'full')/q.relative_to(root)))
sources.extend((pathlib.Path('/private/tmp')/n,pathlib.Path('root-helpers')/n) for n in ['a224-current-a142-simple-pilot.json','a224-current-a142-simple-full.json'])
pngs=[r for r in finite['publicArtifacts'] if r['relative'].endswith('.png')];need(not passed or len(pngs)==2,'ORIGINAL_TWO_SCREENSHOTS')
for row in pngs:
 q=pathlib.Path(row['path']);need(pin(q)=={k:row[k] for k in ['path','sha256','bytes']},'SCREENSHOT_PIN');sources.append((q,pathlib.Path('screenshots')/q.name))
origins=[]
for q,relative in sorted(sources,key=lambda r:str(r[1])):
 dest=A/relative;dest.parent.mkdir(parents=True,exist_ok=True);need(not dest.exists(),'ARCHIVE_EXISTS');shutil.copyfile(q,dest);os.chmod(dest,0o600);origins.append({'sourcePin':pin(q),'archiveRelative':str(dest.relative_to(R))})
put(O/'ARCHIVE-ORIGINS.json',{'task':'A142','publicOnly':True,'rawJournalsPrivateStreamsAndCredentialsCopied':False,'files':origins})
for n in ['a224-a142-pilot-launch.py','a224-a142-pilot-protection.py','a224-a142-pilot-public-preparation.py','a224-a142-full-protection.py','a224-a142-full-public-preparation.py','a224-a142-pilot-checkpoint-save.py',pathlib.Path(__file__).name]:
 q=pathlib.Path('/private/tmp')/n;dest=D/n;need(not dest.exists(),'HELPER_EXISTS');shutil.copyfile(q,dest)
stage=set()
for root in [P,D,A]:stage.update(q for q in root.rglob('*') if q.is_file())
stage.update([R/'docs/09-交接清单.md',R/'docs/12-当前批次验收清单.md'])
for q in stage:need('__pycache__' not in q.parts and not q.is_symlink(),'STAGE_PATH')
manifest={'task':'A142','status':'EXACT_STAGE_CHECKPOINT_FILES','baseCommit':C['baseCommit'],'files':[{'relative':str(q.relative_to(R)),**pin(q)} for q in sorted(stage)],'publicArchiveFiles':len(origins),'archiveOriginsPin':pin(O/'ARCHIVE-ORIGINS.json'),'acceptedItems':accepted,'pendingItems':pending,'actualBusinessCalls':40,'originalBusinessCalls':39,'pilotShortBusinessCalls':1,'stageActualCalls':2,'wholeOrdinalAccepted':passed,'futureSourceCandidatesExcluded':True,'privateStreamsCredentialsAndNativePlanExcluded':True};put(O/'CHECKPOINT-FILES.json',manifest);print(json.dumps({'files':len(stage),'publicArchiveFiles':len(origins),'manifestPin':pin(O/'CHECKPOINT-FILES.json'),'accepted':accepted,'totalBusinessInvocations':40,'fullPhaseSeconds':duration}))
