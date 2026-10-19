import datetime,hashlib,json,os,pathlib,shutil,stat,struct
R=pathlib.Path('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository');T=R/'tools/a224-a119-java-config-recovery'
C=json.loads(pathlib.Path('/private/tmp/a224-current-a142-r2.json').read_text());O=pathlib.Path(C['outputRoot']);E=O/'evidence';D=pathlib.Path(C['docRoot']);A=R/'docs/plans/assets'/O.name
def require(v,c):
 if not v:raise RuntimeError(c)
def pin(q):
 q=pathlib.Path(q);s=q.lstat();require(stat.S_ISREG(s.st_mode) and not q.is_symlink() and q.resolve()==q,'PIN_PATH');b=q.read_bytes();return {'path':str(q),'sha256':hashlib.sha256(b).hexdigest(),'bytes':len(b)}
def put(q,v):
 q.parent.mkdir(parents=True,exist_ok=True);fd=os.open(q,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
 with os.fdopen(fd,'w') as f:json.dump(v,f,ensure_ascii=False,indent=2);f.write('\n');f.flush();os.fsync(f.fileno())
def overwrite(q,v):q.write_text(json.dumps(v,ensure_ascii=False,indent=2)+'\n')
def read(q):return json.loads(q.read_text())
post=read(E/'POSTFLIGHT.json');outer=read(E/'A142-OUTER-RESULT.json');finite=read(E/'A142-RESULT.json');review=read(E/'ACTUAL-REVIEW.json');life=outer['lifecycle'];run=outer['runId']
require(outer['status']=='FAILED_RETAIN' and life['closed'] and finite['ok'] is False and finite['unknown'] is True,'FAILED_FACTS')
require(review['wholeOrdinalAccepted'] is False and review['recordAccepted'] is True and review['openP1']==0 and review['openP2']==1 and review['exactProjectionFailure']['observed']==4 and review['exactProjectionFailure']['limit']==0,'ACTUAL_REVIEW')
require(post['preexistingResourcesPreserved'] and post['sourceFilesVerified']==6343 and post['frozenFilesVerified']==1510 and not post['ownedResourcesAndCredentialsRemoved'],'PROTECTION')
require(finite['cleanupPhaseErrors']==4 and finite['businessRestored'] is False and len(finite['groups'])==20 and all(x['passed'] is True for x in finite['groups']) and finite['assertionCount']==403,'FINITE_FAILED_FACTS')
require(finite['normalUiLogins']==11 and finite['normalUiVoids']==1 and finite['actorsRemaining']==5 and finite['screenshotCount']==2,'FINITE_COUNTS')
freeze=read(O/'SOURCE-FREEZE.json');lookup={x['path']:x for x in freeze['files']};preserve=[]
for current in [R/'docs/09-交接清单.md',R/'docs/12-当前批次验收清单.md',O/'CURRENT-14-STATUS.json']:
 require(pin(current)==lookup[str(current)],'FROZEN_PRE_UPDATE_DRIFT');relative=current.relative_to(R) if current.is_relative_to(R) else pathlib.Path('external')/current.name;q=E/'frozen-public-inputs'/relative;q.parent.mkdir(parents=True,exist_ok=True);require(not q.exists(),'PRESERVED_EXISTS');shutil.copyfile(current,q);os.chmod(q,0o600);preserve.append({'originalFrozenPin':lookup[str(current)],'preservedPin':pin(q)})
put(E/'FROZEN-PUBLIC-INPUTS-PRESERVATION.json',{'task':'A142','runId':run,'status':'THREE_MUTABLE_PUBLIC_INPUTS_PRESERVED','files':preserve,'otherFrozenFilesRemainUnchanged':1507,'historicalUnknownsPreserved':True})
duration=(life['endedNs']-life['startedNs'])/1e9
failure={'task':'A142','ordinal':121,'runId':run,'status':'FAILED_CLEANUP_PHASES_AND_FINITE_RECEIPT_VALIDATION_RETAINED','wholeOrdinalAccepted':False,'businessAccepted':False,'fullBusinessRestorationAccepted':False,'resourceCleanupAccepted':False,'reuseApproved':False,'oldUnknownCleared':False,'a224AcceptedItems':8,'a224PendingItems':6,'totalActualBusinessInvocations':32,'stageActualInvocations':1,'actualSeconds':duration,'passedCoverageGroups':20,'totalCoverageGroups':20,'successfulAssertionRecords':403,'screenshotCount':2,'normalUiLogins':11,'seedUiLogins':1,'businessUiLogins':10,'normalUiVoids':1,'humanLogins':0,'actorsRemaining':5,'cleanupPhaseErrors':4,'outerFiniteValidationFailure':'FAILED receipt cleanupPhaseErrors4 exceeded PASS-only maximum0; outer kept resultPin/finiteResult null. Original result remains separately pinned and no PASS inferred.','producerErrorIsNotProvenFirstCause':True,'leafBodyWholePass':False,'nativeCounts':post['counts'],'retainedNativeIdentities':post['additions'],'retainedPrivateInputs':5,'ownerBytes':post['ownerFileMetadataOnly']['bytes'],'ownerWithinOriginal1MiB':True,'ownerWithinProjection':True,'original6343Preserved':True,'frozen1510PreservedViaThreeFileMap':True,'processGroupAndDescriptorsClosed':True,'nativeTestBrowserProcesses':0,'resultPin':pin(E/'A142-RESULT.json'),'outerPin':pin(E/'A142-OUTER-RESULT.json'),'actualReviewPin':pin(E/'ACTUAL-REVIEW.json'),'postflightPin':pin(E/'POSTFLIGHT.json'),'sourceFreezePin':pin(O/'SOURCE-FREEZE.json'),'fullRuns':0,'newBuilds':0,'pushMergeDeploy':0,'next':'A136 old49/new39 typed-receiver minimum and fresh P5/W4 admission; A142 fixed finite leaf-only cleanup diagnosis independently, no original20 blind rerun.'};put(E/'ROOT-FAILURE.json',failure)
ledger=read(O/'CURRENT-14-STATUS.json');ledger['createdAt']=datetime.datetime.now(datetime.timezone.utc).isoformat();ledger['counts']['newRealRuns']=32;ledger['priorCurrentAttempts'].append(ledger['latestCurrentAttempt']);ledger['latestCurrentAttempt']=pin(E/'A142-OUTER-RESULT.json');ledger['currentActualInvocationAccounting']='Prior31 + current A142 original20 actual1 =32. Source prep, file projections and readonly diagnoses do not count as business invocations or whole passes.'
item=next(x for x in ledger['items'] if x['ordinal']==121);item.setdefault('priorAttempts',[]).append({k:item[k] for k in ['runId','wholeItemStatus','failureReceipt','independentReview','currentResourceProposal'] if k in item});item.update(wholeItemStatus=failure['status'],wholeOrdinalAccepted=False,businessAccepted=False,resourceCleanupAccepted=False,fullBusinessRestorationAccepted=False,newRealRuns=item.get('newRealRuns',0)+1,runId=run,entry=pin(T/'next-a142-execution-r4/launch.py'),currentResourceProposal=outer['proposalPin'],failureReceipt=pin(E/'ROOT-FAILURE.json'),independentReview=pin(E/'ACTUAL-REVIEW.json'),postflight=pin(E/'POSTFLIGHT.json'),passedGroups=20,totalGroups=20,successfulAssertionRecords=403,screenshotCount=2,actualAgentLogins=11,actualSensitiveSubmissions=1,actualHumanLogins=0,retainedActors=5,retainedNativeContainers=3,retainedVolumes=2,retainedNetworks=1,oldUnknownCleared=False,nextStep=failure['next'])
ledger['activeStage']={'task':'A142','ordinal':121,'status':'FAILED_STAGE_SAVE_A136_NEXT','failureReceipt':pin(E/'ROOT-FAILURE.json')}
for q in [O/'CURRENT-14-STATUS.json',D/'CURRENT-14-STATUS.json']:overwrite(q,ledger)
status={'task':'A142','status':'FAILED_STAGE_SAVE_PENDING','wholeOrdinalAccepted':False,'a224AcceptedItems':8,'pending':6,'actualBusinessCalls':32,'failureReceipt':pin(E/'ROOT-FAILURE.json'),'resourceCleanupAccepted':False,'oldUnknownCleared':False}
for q in [O/'STATUS.json',D/'STATUS.json']:put(q,status)
result=f'''A142 ordinal121 r2 未通过。A224仍8/14、剩余6项，实际条目调用累计32次。

本次原20组覆盖均有成功记录、403条成功断言和2张截图；正常UI登录11次(seed1+业务10)、正常作废密码1次。原条目耗时{duration:.6f}秒。完整业务恢复和身份清理未闭合，cleanup.phaseErrors=4，leaf.ok=false，不能用覆盖组或断言数量替代整项验收。

外层失败回执校验另有具体缺口：把失败清理错误数4与PASS要求0比较，故拒收有限结果，outer保留resultPin/finiteResult=null。原有限结果单独冻结；随后producer.verifyRetained抛出的通用代码不能当作完整首因。下一有限诊断只投影固定叶结果的清理phase/固定token，不读私流、SQL或业务行正文；不立即重跑原20。

运行owner实际735051字节，完整预测上界735090，原1MiB未放宽。原6343和1510冻结文件经3个可变公开输入映射保全；进程/组/输出FD、测试浏览器和frontend15542闭合。新增3容器2卷1网、5身份及5个600私密输入保留，backend18542/PG54542/Redis63542仍运行，global29C29V15N。历史UNKNOWN不清，清理/复用/恢复均不批准。

下一主线A136：先用一个只读typed receiver最小验证旧49字符与新39字符，再新P5/W4准入；其源独审0P1/P2，9+7、身份和原恢复标准保留。A105新owner预测483363在原限制内，A119双臂最小诊断已准备，A220仅继续完整owner准备核，A153正式组合最后；A225未激活。

当前阶段只做一次本地commit/bundle/bare tree恢复校验。新构建/full/push/合并/部署均0；业务验收本身的恢复验证未省略。
'''
for q in [O/'RESULT.md',D/'RESULT.md']:q.write_text(result)
q=R/'docs/09-交接清单.md';text=q.read_text();end=text.index('\n---\n',4)+5;q.write_text((text[:end]+'\n**A142 r2仍失败，A224 8/14、调用32。** 20/20覆盖、403断言和2截图不替代整项；清理4phase错误/完整业务恢复未过，outer又因PASS-only零错误计数拒收有限结果。新3C2V1N/5身份/5输入保留，global29C29V15N；原6343/1510冻结经映射保全，进程/浏览器/frontend闭合，owner735051未超1MiB。下一A136先49→39字段最小验证后新准入，A142有限叶清理诊断独立。见 `plans/'+O.name+'/RESULT.md`。以下为历史事实。\n'+text[end:]).rstrip()+'\n')
q=R/'docs/12-当前批次验收清单.md';text=q.read_text();text+='\n## A142 r2失败检查点\n\n'+result;q.write_text(text.rstrip()+'\n')
# Copy only already reviewed finite public artifacts. The original raw leaf is excluded.
contract=read(T/'next-a142-execution-r4/contract.json');require(finite['publicArtifacts']==[],'FAILED_PUBLIC_ARTIFACTS_NOT_EMPTY');artifacts=[]
for row in contract['sourceModules']:
 q=pathlib.Path('/private/tmp/a142-'+run+'/project')/row['relative'];artifacts.append({'relative':row['relative'],**pin(q)})
for kind,dimensions in [('', '1366x768'),('-list','1920x1080')]:
 relative=f'verification/a142-sales-return/{run}/screenshots/a142-sales-return{kind}-{dimensions}-{run}.png';artifacts.append({'relative':relative,**pin(pathlib.Path('/private/tmp/a142-'+run+'/project')/relative)})
artifact_pins=[]
for i,row in enumerate(artifacts):
 require(set(row)=={'relative','path','sha256','bytes'} and pin(row['path'])=={k:row[k] for k in ['path','sha256','bytes']},'ARTIFACT_PIN');q=pathlib.Path(row['path']);st=q.lstat();require(st.st_uid==os.getuid() and st.st_nlink==1 and not st.st_mode&0o022,'ARTIFACT_MODE')
 require(str(q)==f'/private/tmp/a142-{run}/project/'+row['relative'],'ARTIFACT_ROOT')
 if i<6:require(all(row[k]==contract['sourceModules'][i][k] for k in ['relative','sha256','bytes']),'MODULE_PIN')
 else:
  expected=f'verification/a142-sales-return/{run}/screenshots/a142-sales-return'+('' if i==6 else '-list')+('-1366x768-' if i==6 else '-1920x1080-')+run+'.png';require(row['relative']==expected,'PNG_PATH');b=q.read_bytes();require(b[:8]==b'\x89PNG\r\n\x1a\n' and struct.unpack('>II',b[16:24])==((1366,768) if i==6 else (1920,1080)),'PNG_DIMENSIONS')
 dest=E/'public-artifacts'/row['relative'];dest.parent.mkdir(parents=True,exist_ok=True);require(not dest.exists(),'ARTIFACT_COPY_EXISTS');shutil.copyfile(q,dest);os.chmod(dest,0o600);artifact_pins.append({'originalPin':pin(q),'copyPin':pin(dest)})
put(E/'PUBLIC-ARTIFACTS-PRESERVATION.json',{'task':'A142','runId':run,'files':artifact_pins,'originalRawLeafOrPrivateStreamsCopied':False,'wholeOrdinalAccepted':False})
excluded={'A136-V5-W4-INDEPENDENT-REVIEW.json','A220-COMPACT-COMPLETE-OWNER-READINESS.json'}
sources=[O/n for n in ['TASK.json','SOURCE-FREEZE.json','EXECUTION-SPEC.json','CURRENT-14-STATUS.json','RESULT.md','STATUS.json']]+[q for q in E.rglob('*') if q.is_file() and q.name not in excluded and q.suffix in ['.json','.md','.png']]
sources += [E/'collector-before-failed-record-fix.py',T/'next-a142-diagnostics/ACTUAL-REVIEW-FIRST-CLASSIFICATION.json',T/'next-a142-diagnostics/ACTUAL-REVIEW-INTERIM-RECLASSIFICATION.json']
origins=[]
for q in sorted(set(sources)):
 relative=q.relative_to(O) if q.is_relative_to(O) else pathlib.Path('review-history')/q.name;dest=A/relative;dest.parent.mkdir(parents=True,exist_ok=True);require(not dest.exists(),'ARCHIVE_EXISTS');shutil.copyfile(q,dest);os.chmod(dest,0o600);origins.append({'sourcePin':pin(q),'archiveRelative':str(dest.relative_to(R))})
put(O/'ARCHIVE-ORIGINS.json',{'task':'A142','publicOnly':True,'originalRawLeafCredentialsPrivateStreamsCopied':False,'files':origins})
stage=set()
for root in [T/'next-a142/finance-v4',T/'next-a142/finance-v5',T/'next-a142-execution-r3',T/'next-a142-execution-r4',D,A]:
 for q in root.rglob('*'):
  if q.is_file():require(not q.is_symlink() and '__pycache__' not in q.parts,'SOURCE_PATH');stage.add(q)
for src in [pathlib.Path('/private/tmp/a224-a142-r2-public-preparation.py'),pathlib.Path('/private/tmp/a224-a142-r2-protection.py'),pathlib.Path('/private/tmp/a224-a142-r2-admission-retest.py'),pathlib.Path(__file__).resolve()]:
 dest=D/src.name;require(not dest.exists(),'HELPER_EXISTS');shutil.copyfile(src,dest);stage.add(dest)
stage.update([R/'docs/09-交接清单.md',R/'docs/12-当前批次验收清单.md'])
m={'task':'A142','status':'EXACT_FAILED_STAGE_CHECKPOINT_FILES','baseCommit':C['baseCommit'],'files':[{'relative':str(q.relative_to(R)),**pin(q)} for q in sorted(stage)],'publicArchiveFiles':len(origins),'archiveOriginsPin':pin(O/'ARCHIVE-ORIGINS.json'),'acceptedItems':8,'pendingItems':6,'actualBusinessCalls':32,'stageActualCalls':1,'wholeOrdinalAccepted':False,'futureSourceCandidatesExcluded':True,'privateStreamsCredentialsAndOriginalRawLeafExcluded':True};put(O/'CHECKPOINT-FILES.json',m)
print(json.dumps({'status':'FAILED_STAGE_COLLECTED','files':len(stage),'publicArchiveFiles':len(origins),'actualSeconds':duration,'accepted':8,'calls':32,'manifestPin':pin(O/'CHECKPOINT-FILES.json')}))
