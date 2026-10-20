"""A220 single-stage collector candidate; root executes only after all three modes naturally close."""
import datetime,hashlib,json,os,pathlib,shutil,stat,subprocess,time
R=pathlib.Path('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository');CP=pathlib.Path('/private/tmp/a224-current-a220-simple.json');C=json.loads(CP.read_text());O=pathlib.Path(C['outputRoot']);D=pathlib.Path(C['docRoot']);P=pathlib.Path(C['package']);A=R/'docs/plans/assets'/O.name
MODES=('publication','short','full');BASE={'containers':45,'volumes':43,'networks':22}
def need(v,c):
 if not v:raise RuntimeError(c)
def pin(p):
 p=pathlib.Path(p);s=p.lstat();need(stat.S_ISREG(s.st_mode) and not p.is_symlink() and p.resolve()==p,'PIN_PATH');h=hashlib.sha256()
 with p.open('rb') as f:
  for b in iter(lambda:f.read(1048576),b''):h.update(b)
 z=p.lstat();need(all(getattr(s,k)==getattr(z,k) for k in ['st_dev','st_ino','st_size','st_mtime_ns','st_ctime_ns']),'PIN_DRIFT');return {'path':str(p),'sha256':h.hexdigest(),'bytes':s.st_size}
def read(p):return json.loads(p.read_text())
def put(p,v):
 p.parent.mkdir(parents=True,exist_ok=True);fd=os.open(p,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
 with os.fdopen(fd,'w') as f:json.dump(v,f,ensure_ascii=False,indent=2);f.write('\n');f.flush();os.fsync(f.fileno())
def overwrite(p,v):p.write_text(json.dumps(v,ensure_ascii=False,indent=2)+'\n')
need(O.name=='a224-a220-simple-execution-20261020-1031' and P==R/'tools/a224-a119-java-config-recovery/next-a220-simple-path-r2' and C['expectedNativeCounts']==BASE,'CONTEXT')
phase=[];lookups=[]
for mode in MODES:
 Q=pathlib.Path(C['modes'][mode]['reportingRoot']);E=Q/'evidence';outer=read(E/'A220-OUTER-RESULT.json');finite=read(E/'A220-RESULT.json');post=read(E/'POSTFLIGHT.json');review=read(E/'ACTUAL-REVIEW.json');collection=read(E/'RESULT-COLLECTION.json');life=outer['lifecycle'];freeze=read(Q/'SOURCE-FREEZE.json');rows={x['path']:x for x in freeze['files']};lookups.append(rows)
 need(Q==O/mode and outer['runId']==finite['runId']==C['modes'][mode]['runId'] and outer['mode']==finite['mode']==mode,'MODE_BINDING')
 need(all(life[k] is True for k in ['childStarted','closed','childClosed','processGroupEmpty','outputDescriptorsClosed']) and not life['cancelled'] and not life['failureCode'] and life['exitCode'] in [0,1],'CLOSED_NATURALLY')
 need(outer['resultPin']==pin(E/'A220-RESULT.json') and not outer['collectionErrors'] and review['recordAccepted'] is True and review['resultPin']==pin(E/'A220-RESULT.json') and review['outerPin']==pin(E/'A220-OUTER-RESULT.json') and review['collectionPin']==pin(E/'RESULT-COLLECTION.json') and review['postflightPin']==pin(E/'POSTFLIGHT.json'),'RESULT_REVIEW_BINDING')
 need(post['sourceFilesVerified']==6343 and post['frozenFilesVerified']==len(rows) and post['preexistingResourcesPreserved'] is True and not post['originalWritten'],'PROTECTION')
 if mode=='publication':need(review['publicationAccepted'] is True and review['resourceCleanupAccepted'] is True and finite['publicationOpenProven'] is True,'PUBLICATION_NOT_ACCEPTED')
 if mode=='short':need(review['driverUsableAccepted'] is True and review['normalLogoutClosureAccepted'] is True and review['resourceCleanupAccepted'] is True and finite['driverUsable'] is True,'SHORT_NOT_ACCEPTED')
 phase.append({'mode':mode,'runId':finite['runId'],'durationSeconds':(life['endedNs']-life['startedNs'])/1e9,'resultPin':pin(E/'A220-RESULT.json'),'outerPin':pin(E/'A220-OUTER-RESULT.json'),'reviewPin':pin(E/'ACTUAL-REVIEW.json'),'collectionPin':pin(E/'RESULT-COLLECTION.json'),'postflightPin':pin(E/'POSTFLIGHT.json'),'specPin':pin(Q/'EXECUTION-SPEC.json'),'freezePin':pin(Q/'SOURCE-FREEZE.json'),'frozenFiles':len(rows),'counts':finite.get('counts'),'firstFailure':finite.get('firstFailure'),'restorationErrors':finite.get('restorationErrors'),'cleanupErrors':finite.get('cleanupErrors'),'postNativeCounts':post['counts'],'retainedNative':post['additions'],'retainedPrivateInputs':sum(x['exists'] for x in post['privateFileMetadata'])})
full=phase[-1];E=O/'full/evidence';outer=read(E/'A220-OUTER-RESULT.json');finite=read(E/'A220-RESULT.json');post=read(E/'POSTFLIGHT.json');review=read(E/'ACTUAL-REVIEW.json')
reviewActual={k:review.get(k) if type(review.get(k)) is bool else None for k in ['businessAccepted','fullBusinessRestorationAccepted','resourceCleanupAccepted']}
observedCounts=finite.get('counts') if type(finite.get('counts')) is dict else {}
passed=all(review.get(k) is True for k in ['wholeOrdinalAccepted','businessAccepted','fullBusinessRestorationAccepted','resourceCleanupAccepted'])
if passed:
 need(review['openP1']==review['openP2']==0 and finite['ok'] is True and finite['original28Accepted'] is True and outer['original28Accepted'] is True and not finite['firstFailure'] and not finite['restorationErrors'] and not finite['cleanupErrors'],'FULL_CONJUNCTION')
 need(finite['counts']['createdActors']==8 and observedCounts.get('actorsRemaining')==0 and observedCounts.get('normalUiLogins')==26 and observedCounts.get('normalUiVoidSubmissions')==3 and observedCounts.get('matrix')==28 and post['ownedResourcesAndCredentialsRemoved'] is True and post['inventoryExactlyBaseline'] is True and post['counts']==BASE,'FULL_CLEAN_CONJUNCTION')
need(all(x['frozenFiles']>=3 for x in phase),'FREEZE_EMPTY');preserved=[]
for q in [R/'docs/09-交接清单.md',R/'docs/12-当前批次验收清单.md',O/'CURRENT-14-STATUS.json']:
 actual=pin(q);need(all(str(q) in rows and actual=={k:rows[str(q)][k] for k in ['path','sha256','bytes']} for rows in lookups),'FROZEN_BEFORE_UPDATE')
 rel=q.relative_to(R) if q.is_relative_to(R) else pathlib.Path('external')/q.name;dest=O/'evidence/frozen-public-inputs'/rel
 if dest.suffix=='.md':dest=dest.with_name(dest.name+'.txt')
 dest.parent.mkdir(parents=True,exist_ok=True);need(not dest.exists(),'PRESERVATION_EXISTS');shutil.copyfile(q,dest);dest.chmod(0o600);preserved.append({'originalFrozenPin':actual,'preservedPin':pin(dest)})
put(O/'evidence/FROZEN-PUBLIC-INPUTS-PRESERVATION.json',{'task':'A220','files':preserved,'modeFrozenCounts':{x['mode']:x['frozenFiles'] for x in phase},'originalMarkdownBytesPreservedWithMdTxtSuffix':True,'historicalUnknownsPreserved':True})
accepted=11 if passed else 10;state='ACCEPTED_ORIGINAL28_AND_COMPLETE_RECOVERY' if passed else 'FAILED_FULL_AFTER_ACCEPTED_PUBLICATION_AND_USABLE_SHORT';name='ROOT-ACCEPTANCE.json' if passed else 'ROOT-FAILURE.json'
receipt={'task':'A220','ordinal':172,'status':state,'runId':full['runId'],'wholeOrdinalAccepted':passed,'businessAccepted':reviewActual['businessAccepted'],'fullBusinessRestorationAccepted':reviewActual['fullBusinessRestorationAccepted'],'resourceCleanupAccepted':reviewActual['resourceCleanupAccepted'],'publicationAccepted':True,'driverUsableAccepted':True,'a224AcceptedItems':accepted,'a224PendingItems':14-accepted,'totalOriginalBusinessInvocations':40,'pilotShortBusinessInvocations':4,'totalActualBusinessInvocationsIncludingPilots':44,'stageOriginalInvocations':1,'stageShortInvocations':1,'stagePublicationDiagnostics':1,'stageActualBusinessInvocations':2,'phaseReceipts':phase,'actualBusinessSeconds':phase[1]['durationSeconds']+phase[2]['durationSeconds'],'actualPublicationDiagnosticSeconds':phase[0]['durationSeconds'],'actualAllNativeSeconds':sum(x['durationSeconds'] for x in phase),'firstFailure':finite.get('firstFailure'),'restorationErrors':finite.get('restorationErrors'),'cleanupErrors':finite.get('cleanupErrors'),'nativeCounts':post['counts'],'newRetainedNative':post['additions'],'retainedPrivateInputs':full['retainedPrivateInputs'],'retainedActorCount':observedCounts.get('actorsRemaining'),'original6343Preserved':True,'historical45C43V22NPreserved':True,'oldUnknownCleared':False,'original28Required':True,'fullRuns':0,'newBuilds':0,'pushMergeDeploy':0,'sourceDeliveryPin':pin(P/'DELIVERY.json'),'actualReviewPin':pin(E/'ACTUAL-REVIEW.json')};put(O/name,receipt)
ledger=read(O/'CURRENT-14-STATUS.json');need(ledger['counts']['wholeItemsNewlyAccepted']==10,'PRIOR_ACCEPTED_COUNT');ledger['createdAt']=datetime.datetime.now(datetime.timezone.utc).isoformat();ledger['counts'].update(wholeItemsNewlyAccepted=accepted,pendingWholeItems=14-accepted,newRealRuns=40,pilotShortBusinessRuns=4,totalActualBusinessInvocationsIncludingPilots=44,a220PublicationBoundaryDiagnostics=1)
ledger.setdefault('priorCurrentAttempts',[]).append(ledger['latestCurrentAttempt']);ledger['latestCurrentAttempt']=full['outerPin']
if passed:ledger.setdefault('priorCurrentAcceptances',[]).append(ledger['latestCurrentAcceptance']);ledger['latestCurrentAcceptance']=pin(O/name)
ledger['currentActualInvocationAccounting']='Prior39 original targeted + A220 original28 once =40; prior3 shorts + A220 short once =4;44 actual business invocations. Publication1 is a diagnostic, not business. No project full regression.'
x=next(x for x in ledger['items'] if x['ordinal']==172);history=x.get('priorAttempts',[]);history.append({k:v for k,v in x.items() if k!='priorAttempts'});runs=x.get('newRealRuns',0)+1;keep={'ordinal','name','batch','manualSuccessfulLogins','additionalSensitivePasswordForms','staticCountsOnly','existingPartialEvidence','authenticationOperator'}
for k in list(x):
 if k not in keep:x.pop(k)
x.update(priorAttempts=history,newRealRuns=runs,pilotShortRuns=1,publicationDiagnosticRuns=1,wholeItemStatus=state,wholeOrdinalAccepted=passed,businessAccepted=reviewActual['businessAccepted'],fullBusinessRestorationAccepted=reviewActual['fullBusinessRestorationAccepted'],resourceCleanupAccepted=reviewActual['resourceCleanupAccepted'],runId=full['runId'],entry=pin(P/'simple-entry.mjs'),receiver=pin(P/'simple-entry.mjs'),currentResourceProposal=pin(C['modes']['full']['proposalPath']),independentReview=full['reviewPin'],postflight=full['postflightPin'],actualAgentLogins=observedCounts.get('normalUiLogins'),actualSensitiveSubmissions=observedCounts.get('normalUiVoidSubmissions'),actualHumanLogins=0,coverageGroupsPassed=observedCounts.get('matrix'),retainedActors=observedCounts.get('actorsRemaining'),oldUnknownCleared=False)
x['acceptanceReceipt' if passed else 'failureReceipt']=pin(O/name);ledger['activeStage']={'task':'A220','ordinal':172,'status':state,'receipt':pin(O/name),'phase':'STAGE_SAVE_PENDING'}
for q in [O/'CURRENT-14-STATUS.json',D/'CURRENT-14-STATUS.json']:overwrite(q,ledger)
for q in [O/'STATUS.json',D/'STATUS.json']:put(q,{'task':'A220','status':state+'_STAGE_SAVE_PENDING','wholeOrdinalAccepted':passed,'acceptedItems':accepted,'pendingItems':14-accepted,'rootReceipt':pin(O/name),'historicalUnknownsPreserved':True})
text=f'''A220简化执行路径阶段：{state}。A224 {accepted}/14，剩余{14-accepted}项。

publication为独立诊断：原publication→OPEN→CLOSE→精确actor/native/private清理，耗时{phase[0]['durationSeconds']:.6f}秒，不能算业务调用。short完成原sales ADMIN真实审计、2次正常UI登录及正常注销/匿名验证、原业务/身份/CAS与精确清理，耗时{phase[1]['durationSeconds']:.6f}秒，只证明driver可用。随后原28组仅执行一次，耗时{phase[2]['durationSeconds']:.6f}秒；整项只认full独审whole/business/fullrestore/resourceCleanup全部true及原成功合取。当前full独审整项结论为{passed}，不以诊断或短流程替代。

原业务函数、28顺序/权限、8actor/26正常UI/3VOID、全量恢复/CAS与身份/资源/私文件清理标准保持。完整23字段owner、path==realpath前置后仅省重复字段、双1MiB及N+251完整pins保持。UTF8仅原异步双流完整字节合并解码。首错/恢复错/清理错分栏；READY字符串调用旧错误、未持久版本与correct direct Path调用记录原样保留，不改冻结helper。无原始私密日志、凭据、journal、SQL或业务行归档。

原6343与历史45C43V22N保全；当前库存{post['counts']}，新增保留{post['additions']}，私密输入剩余{full['retainedPrivateInputs']}，actor剩余{observedCounts.get('actorsRemaining')}。旧UNKNOWN不清。各mode冻结数量动态记录为{dict((x['mode'],x['frozenFiles']) for x in phase)}，3个可变公开文件原bytes另存，历史MD以.md.txt归档而不改内容。原业务累计40、短累计4、合计44；publication诊断1单列。新build/项目full/push/merge/deploy均0。

只归本package、显式公开证据/任务文档与本阶段roothelpers。图像仅复制finite显式声明publicArtifacts中的精确文件；未声明则不捏造public截图。docs-governance继承2236 missing links必须如实记录，不能记全部门禁通过。独审后仅一次本地commit/bundleverify/bare恢复tree对齐；实际运行时长与保存脚本耗时单列，任务墙钟空档不计为实际工作。
'''
for q in [O/'RESULT.md',D/'RESULT.md']:q.write_text(text)
q=R/'docs/09-交接清单.md';s=q.read_text();end=s.index('\n---\n',4)+5;q.write_text(s[:end]+f'\n**A220本阶段：{state}，累计{accepted}/14。** 见 `plans/{O.name}/RESULT.md`。诊断、短与原28分开，历史UNKNOWN保持。以下历史保持。\n'+s[end:])
q=R/'docs/12-当前批次验收清单.md';q.write_text(q.read_text()+'\n## A220简化执行路径阶段结果\n\n'+text)
t0=time.monotonic();g=subprocess.run(['/opt/homebrew/Cellar/node/26.5.1/bin/node','scripts/docs-governance-check.mjs'],cwd=R,capture_output=True,text=True)
for n,s in [('GOVERNANCE-STDOUT.txt',g.stdout),('GOVERNANCE-STDERR.txt',g.stderr)]:need(not (O/n).exists(),'GOVERNANCE_EXISTS');(O/n).write_text(s)
# Exact checker report extraction, not an inference that historical2236 was measured again.
observedMissingLinks=observedNewStageErrors=observedGovernanceErrors=None
reportLines=g.stderr.splitlines();prefix='Documentation governance check failed:'
if g.returncode==0:
 try:
  if json.loads(g.stdout).get('ok') is True:observedMissingLinks=observedNewStageErrors=observedGovernanceErrors=0
 except (ValueError,AttributeError):pass
elif reportLines and reportLines[0]==prefix and all(x.startswith('- ') for x in reportLines[1:]):
 errors=[x[2:] for x in reportLines[1:]];observedGovernanceErrors=len(errors)
 observedMissingLinks=sum(bool(__import__('re').fullmatch(r'.+:[0-9]+ links to missing .+',x)) for x in errors)
 currentPaths=('docs/plans/'+O.name+'/','docs/plans/assets/'+O.name+'/')
 observedNewStageErrors=sum(any(prefix in x for prefix in currentPaths) for x in errors)
put(O/'GOVERNANCE-CHECK.json',{'task':'A220','exitCode':g.returncode,'passed':g.returncode==0,'elapsedSeconds':time.monotonic()-t0,'knownInheritedMissingLinks':2236,'knownInheritedMissingLinksIsHistoricalBaseline':True,'observedMissingLinkErrors':observedMissingLinks,'observedGovernanceErrors':observedGovernanceErrors,'observedErrorsMentioningNewStagePaths':observedNewStageErrors,'newStageCountMeaning':'Fixed checker bullets mentioning this stage docs/assets path; not a baseline-diff or causal attribution. Null means unrecognized report.','stdoutPin':pin(O/'GOVERNANCE-STDOUT.txt'),'stderrPin':pin(O/'GOVERNANCE-STDERR.txt'),'notAProductOrBusinessGate':True})
# Closed public basenames only. Never recurse O/run directories, private streams, credentials or native journals.
rootnames=['TASK.json','CONTINUATION-AUTHORIZATION.json','CURRENT-14-STATUS.json','STATUS.json','RESULT.md',name,'GOVERNANCE-CHECK.json','GOVERNANCE-STDOUT.txt','GOVERNANCE-STDERR.txt']
evidencenames=['A220-FAILED-FENCE-METADATA.json','A220-FENCE-STATIC-DIAGNOSIS.json','ROOT-EXECUTION-REVIEW.json','PREPARATION-BASELINE.json','NEXT-A119-READINESS.json','A153-EVIDENCE-GAP-PRECHECK.json','SOURCE-REVIEW.json','ROOT-SUPERVISOR-REVIEW.json','ROOT-THIN-PATH-REVIEW.json','ROOT-HELPER-REVIEW.json','FROZEN-PUBLIC-INPUTS-PRESERVATION.json']
modenames=['A220-APPROVAL.json','A220-READY.json','A220-READY-v1-UNDURABLE.json','READY-CALLER-FAILURE.json','A220-OUTER-ATTEMPT.json','A220-OUTER-RESULT.json','A220-RESULT.json','A220-FIRST-FAILURE.json','ACTUAL-REVIEW.json','RESULT-COLLECTION.json','POSTFLIGHT.json','FINAL-PREFLIGHT-REVIEW.json','NATIVE-BASELINE.json','OWNER-PAYLOAD-PREFLIGHT.json','FILE-ONLY-PLANNING.json','FILE-ONLY-BUILDER.json','FILE-ONLY-FORECAST.json']
sources=[]
for n in rootnames:
 q=O/n
 if q.is_file():sources.append((q,pathlib.Path(n)))
for n in evidencenames:
 q=O/'evidence'/n
 if q.is_file():sources.append((q,pathlib.Path('evidence')/n))
for p in preserved:sources.append((pathlib.Path(p['preservedPin']['path']),pathlib.Path(p['preservedPin']['path']).relative_to(O)))
images=0
for mode in MODES:
 Q=O/mode
 for n in ['EXECUTION-SPEC.json','SOURCE-FREEZE.json']:
  q=Q/n;sources.append((q,pathlib.Path(mode)/n))
 for n in modenames:
  q=Q/'evidence'/n
  if q.is_file():sources.append((q,pathlib.Path(mode)/'evidence'/n))
 for row in read(Q/'evidence/A220-RESULT.json').get('publicArtifacts',[]):
  if str(row.get('relative','')).endswith('.png'):
   q=pathlib.Path(row['path']);need(pin(q)=={k:row[k] for k in ['path','sha256','bytes']},'PUBLIC_IMAGE_PIN');need(q.read_bytes()[:8]==b'\x89PNG\r\n\x1a\n','PUBLIC_IMAGE_PNG');sources.append((q,pathlib.Path(mode)/'public-images'/q.name));images+=1
origins=[]
for q,rel in sorted(sources,key=lambda x:str(x[1])):
 dest=A/rel
 if dest.suffix=='.md':dest=dest.with_name(dest.name+'.txt')
 dest.parent.mkdir(parents=True,exist_ok=True);need(not dest.exists(),'ARCHIVE_EXISTS');shutil.copyfile(q,dest);dest.chmod(0o600);origins.append({'sourcePin':pin(q),'archiveRelative':str(dest.relative_to(R))})
put(O/'ARCHIVE-ORIGINS.json',{'task':'A220','publicOnly':True,'files':origins,'publicImages':images,'noDeclaredPublicImages':images==0,'privateStreamsCredentialsNativeJournalsSqlRowsCopied':False})
for n in ['a224-current-a220-simple.json','a224-a220-simple-baseline.py','a224-a220-simple-prepare.py','a224-a220-simple-protection.py','a224-a220-simple-launch.py','a224-a220-simple-stage-collect.py','a224-a220-simple-checkpoint-save.py']:
 q=pathlib.Path('/private/tmp')/n;dest=D/n;need(q.is_file() and not dest.exists(),'HELPER');shutil.copyfile(q,dest)
stage=set()
for root in [P,D,A]:
 for q in root.rglob('*'):
  rel=q.relative_to(root)
  need(not q.is_symlink(),'STAGE_SYMLINK')
  if q.is_file():
   need(not any(x.startswith('.') or x in ['private','journal','credentials','node_modules','__pycache__'] for x in rel.parts),'STAGE_PRIVATE_PATH');need(q.suffix in ['.json','.md','.txt','.mjs','.py','.patch','.png'],'STAGE_FILE_TYPE');stage.add(q)
stage.update([R/'docs/09-交接清单.md',R/'docs/12-当前批次验收清单.md'])
manifest={'task':'A220','status':'EXACT_SINGLE_STAGE_CHECKPOINT_FILES','baseCommit':C['baseCommit'],'files':[{'relative':str(q.relative_to(R)),**pin(q)} for q in sorted(stage)],'publicArchiveFiles':len(origins),'archiveOriginsPin':pin(O/'ARCHIVE-ORIGINS.json'),'acceptedItems':accepted,'pendingItems':14-accepted,'actualBusinessCalls':44,'originalBusinessCalls':40,'pilotShortBusinessCalls':4,'stagePublicationDiagnostics':1,'stageActualCalls':2,'stageOriginalCalls':1,'stageShortCalls':1,'wholeOrdinalAccepted':passed,'rootReceiptPin':pin(O/name),'documentationGovernancePassed':g.returncode==0,'knownInheritedMissingLinks':2236,'knownInheritedMissingLinksIsHistoricalBaseline':True,'observedMissingLinkErrors':observedMissingLinks,'observedGovernanceErrors':observedGovernanceErrors,'observedErrorsMentioningNewStagePaths':observedNewStageErrors,'newStageCountMeaning':'Fixed checker bullets mentioning this stage docs/assets path; not a baseline-diff or causal attribution. Null means unrecognized report.','allStageChecksPassed':False,'futureSourceCandidatesExcluded':True,'privateStreamsCredentialsNativePlansJournalsSqlRowsExcluded':True}
put(O/'CHECKPOINT-FILES.json',manifest);print(json.dumps({'files':len(stage),'publicArchiveFiles':len(origins),'manifestPin':pin(O/'CHECKPOINT-FILES.json'),'accepted':accepted,'totalBusinessInvocations':44,'governanceExitCode':g.returncode}))
