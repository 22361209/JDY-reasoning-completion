"""A105 contract stage only. Root runs once after natural closure and actual review."""
import copy,datetime,hashlib,json,os,pathlib,shutil,stat,time

R=pathlib.Path('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository')
CP=pathlib.Path('/private/tmp/a224-current-a105-contract-execution-r4.json')
C=json.loads(CP.read_text());F=pathlib.Path(C['formalOutputRoot']);D=pathlib.Path(C['docRoot']);A=R/'docs/plans/assets'/F.name;T=R/'tools/a224-a119-java-config-recovery'
P3=T/'next-a105-simple-path-r3';P4=T/'next-a105-simple-path-r4'
def need(v,c):
 if not v:raise RuntimeError(c)
def obj(v):return v if type(v) is dict else {}
def pin(q):
 q=pathlib.Path(q);s=q.lstat();need(stat.S_ISREG(s.st_mode) and not q.is_symlink() and q.resolve()==q,'PUBLIC_PIN_PATH');h=hashlib.sha256()
 with q.open('rb') as f:
  for b in iter(lambda:f.read(1048576),b''):h.update(b)
 z=q.lstat();need(all(getattr(s,k)==getattr(z,k) for k in ['st_dev','st_ino','st_size','st_mtime_ns','st_ctime_ns']),'PUBLIC_PIN_DRIFT')
 return {'path':str(q),'sha256':h.hexdigest(),'bytes':s.st_size}
def read(q):return json.loads(pathlib.Path(q).read_text())
def check(row):
 need(type(row) is dict and all(k in row for k in ['path','sha256','bytes']),'PUBLIC_PIN_SCHEMA');actual=pin(row['path']);need(actual=={k:row[k] for k in actual},'PUBLIC_PIN_CHANGED');need('realpath' not in row or row['realpath']==row['path'],'PUBLIC_REALPATH');return actual
def put(q,v):
 q.parent.mkdir(parents=True,exist_ok=True);fd=os.open(q,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
 with os.fdopen(fd,'w') as f:json.dump(v,f,ensure_ascii=False,indent=2);f.write('\n');f.flush();os.fsync(f.fileno())
def overwrite(q,v):q.write_text(json.dumps(v,ensure_ascii=False,indent=2)+'\n')
def declared_pins(v):
 if type(v) is dict:
  if all(k in v for k in ['path','sha256','bytes']):yield v
  else:
   for x in v.values():yield from declared_pins(x)
 elif type(v) is list:
  for x in v:yield from declared_pins(x)
need(F.name=='a224-a105-recovery-contract-20261020-1139' and C['package']==str(P4) and pathlib.Path(C['outputRoot'])==F/'execution-r4','STAGE_CONTEXT')
need(not (F/'CHECKPOINT-FILES.json').exists() and not (F/'evidence/STAGE-COLLECT-ATTEMPT.json').exists(),'STAGE_ALREADY_CONSUMED')
stage=set();sources={};freezes=[];phase=[];raw={}
def source(q,rel):
 q=pathlib.Path(q);rel=pathlib.Path(rel);need(not rel.is_absolute() and '..' not in rel.parts,'ARCHIVE_RELATIVE');p=pin(q)
 need(rel not in sources or sources[rel]==p,'ARCHIVE_COLLISION');sources[rel]=p
def public_optional(root,names,prefix=pathlib.Path()):
 for name in names:
  q=root/name
  if q.is_file():source(q,prefix/name)
def phase_record(label,root,mode):
 e=root/'evidence';outerfile=e/'A105-OUTER-RESULT.json'
 if not outerfile.exists():
  need(not (e/'A105-OUTER-ATTEMPT.json').exists(),'ATTEMPT_WITHOUT_CLOSURE');return {'label':label,'mode':mode,'status':'NOT_RUN','entryAttempted':False,'bodyEntered':False}
 outer=read(outerfile);finite=read(e/'A105-EXECUTION-RESULT.json');review=read(e/'ACTUAL-REVIEW.json');post=read(e/'POSTFLIGHT.json');collection=read(e/'RESULT-COLLECTION.json');life=outer['lifecycle'];spec=read(root/'EXECUTION-SPEC.json');fr=read(root/'SOURCE-FREEZE.json')
 need(all(life.get(k) is True for k in ['childStarted','childClosed','closed','processGroupEmpty','outputDescriptorsClosed']) and life.get('exitCode') in [0,1] and life.get('cancelled') is False and life.get('failureCode') is None and life.get('signal') is None,'PHASE_NOT_NATURALLY_CLOSED')
 need(outer['task']==finite['task']==review['task']=='A105' and outer['runId']==finite['runId']==review['runId']==spec['runId'] and outer['mode']==finite['mode']==review['mode']==mode,'PHASE_BINDING')
 need(outer['resultPin']==pin(e/'A105-EXECUTION-RESULT.json') and not outer['collectionErrors'] and not collection['collectionErrors'] and review.get('recordAccepted') is True,'PHASE_RECORD_NOT_ACCEPTED')
 for key,name in [('resultPin','A105-EXECUTION-RESULT.json'),('outerPin','A105-OUTER-RESULT.json'),('collectionPin','RESULT-COLLECTION.json'),('postflightPin','POSTFLIGHT.json')]:need(review[key]==pin(e/name),'ACTUAL_REVIEW_DRIFT')
 need(post['sourceFilesVerified']==6343 and post['frozenFilesVerified']==len(fr['files']) and post['preexistingResourcesPreserved'] is True and post['originalWritten'] is False,'PHASE_PROTECTION')
 for row in fr['files']:check(row)
 freezes.append((label,fr));evidence=obj(finite.get('evidence'));body=obj(finite.get('body'));execution=obj(review.get('execution'));entered=evidence.get('bodyEntered')
 if type(entered) is not bool:entered=execution.get('bodyEntered') if type(execution.get('bodyEntered')) is bool else None
 flags={k:review.get(k) if type(review.get(k)) is bool else None for k in ['driverUsableAccepted','wholeOrdinalAccepted','businessAccepted','fullBusinessRestorationAccepted','resourceCleanupAccepted','nextPhaseApproved']}
 raw[label]=(finite,review,post,outer)
 return {'label':label,'mode':mode,'status':'PASS' if outer['ok'] is True else 'FAILED','entryAttempted':True,'bodyEntered':entered,'runId':finite['runId'],'durationSeconds':(life['endedNs']-life['startedNs'])/1e9,'reviewFlags':flags,'resultPin':pin(e/'A105-EXECUTION-RESULT.json'),'outerPin':pin(outerfile),'actualReviewPin':pin(e/'ACTUAL-REVIEW.json'),'postflightPin':pin(e/'POSTFLIGHT.json'),'specPin':pin(root/'EXECUTION-SPEC.json'),'freezePin':pin(root/'SOURCE-FREEZE.json'),'frozenFiles':len(fr['files']),'firstFailure':finite.get('firstFailure'),'restorationErrors':finite.get('restorationErrors'),'cleanupErrors':finite.get('cleanupErrors'),'operatorCounters':evidence.get('operator'),'requestCounters':evidence.get('requests'),'restoration':evidence.get('restoration'),'native':evidence.get('native'),'fixture':evidence.get('fixture'),'normalLogoutCount':evidence.get('normalLogoutCount'),'nativeCounts':post['counts'],'retainedNative':post['additions'],'retainedPrivateInputs':sum(x['exists'] for x in post['privateFileMetadata'])}
roots=[('P3_SHORT',F/'execution/short','short'),('R4_SHORT',F/'execution-r4/short','short'),('R4_FULL',F/'execution-r4/original','full')]
for label,root,mode in roots:phase.append(phase_record(label,root,mode))
need(phase[0]['entryAttempted'] and phase[0]['status']=='FAILED' and phase[0]['bodyEntered'] is False,'P3_PREBODY_HISTORY')
p3finite,p3review,p3post,_=raw['P3_SHORT'];need(obj(p3finite['evidence'].get('native')).get('unknown') is False and obj(p3finite['evidence'].get('fixture')).get('verified') is True,'P3_KNOWN_SETUP')
need([len(p3post['additions'][k]) for k in ['containers','volumes','networks']]==[2,2,1] and phase[0]['retainedPrivateInputs']==4,'P3_RETAINED_HISTORY')
short=phase[1];full=phase[2]
if full['entryAttempted']:
 need(short['entryAttempted'] and all(short['reviewFlags'].get(k) is True for k in ['driverUsableAccepted','fullBusinessRestorationAccepted','resourceCleanupAccepted','nextPhaseApproved']),'FULL_SHORT_PREDECESSOR')
 need(raw['R4_SHORT'][2]['inventoryExactlyBaseline'] is True and raw['R4_SHORT'][2]['ownedResourcesAndCredentialsRemoved'] is True,'FULL_SHORT_NOT_CLEAN')
passed=full['entryAttempted'] and all(full['reviewFlags'].get(k) is True for k in ['wholeOrdinalAccepted','businessAccepted','fullBusinessRestorationAccepted','resourceCleanupAccepted'])
if passed:
 finite,review,post,outer=raw['R4_FULL'];ev=obj(finite.get('evidence'));body=obj(finite.get('body'));proof=obj(ev.get('pgCredentialProof'));operator=obj(ev.get('operator'));restore=obj(body.get('businessRestore'));mapping=read(P3/'evidence/ORIGINAL-13-MAPPING.json')
 need(full['status']=='PASS' and review['openP1']==review['openP2']==0 and finite['ok'] is True and finite['original13Accepted'] is True and outer['wholeOrdinalAccepted'] is True and finite['retainData'] is False and finite.get('firstFailure') is None and finite.get('restorationErrors')==[] and finite.get('cleanupErrors')==[],'FULL_ORIGINAL_CONJUNCTION')
 need(body.get('ok') is True and body.get('assertions')==[x['label'] for x in mapping['rows']] and restore.get('ok') is True and restore.get('commitAttempts')==1,'FULL_13_AND_RESTORE')
 need(operator.get('agentLoginSubmissions')==1 and operator.get('sensitiveVoidSubmissions')==3 and operator.get('failed') is False and ev.get('normalLogoutCount')==1 and proof=={'positiveCount':1,'negativeCount':1,'wrongPasswordRejected':True},'FULL_AUTH_CONJUNCTION')
 need(post['inventoryExactlyBaseline'] is True and post['ownedResourcesAndCredentialsRemoved'] is True and post['counts']==C['expectedNativeCounts'],'FULL_OWNER_NOT_CLEAN')
# Every public frozen input is checked before the only three mutable documents are saved.
for row in read(F/'SOURCE-FREEZE.json')['files']:check(row)
need(any(label=='R4_SHORT' and len(fr['files'])==1299 for label,fr in freezes),'R4_1299_FREEZE_REQUIRED')
ledger=read(F/'CURRENT-14-STATUS.json');need(ledger['counts']['wholeItemsNewlyAccepted']==10 and ledger['counts']['totalActualBusinessInvocationsIncludingPilots']==44,'PRIOR_LEDGER_ACCOUNTING');olditems=copy.deepcopy(ledger['items'])
mutable=[R/'docs/09-交接清单.md',R/'docs/12-当前批次验收清单.md',F/'CURRENT-14-STATUS.json']
for q in mutable:
 for label,fr in freezes:
  rows={x['path']:x for x in fr['files']};need(str(q) in rows and pin(q)=={k:rows[str(q)][k] for k in ['path','sha256','bytes']},'MUTABLE_NOT_ORIGINAL_FROZEN_BYTES')
put(F/'evidence/STAGE-COLLECT-ATTEMPT.json',{'task':'A105_RECOVERY_CONTRACT','sourcePin':pin(pathlib.Path(__file__).resolve()),'onceOnly':True,'at':datetime.datetime.now(datetime.timezone.utc).isoformat()})
preserved=[]
for q in mutable:
 rel=q.relative_to(R) if q.is_relative_to(R) else pathlib.Path('external')/q.name;dest=F/'evidence/contract-stage-frozen-public-inputs'/rel
 if dest.suffix=='.md':dest=dest.with_name(dest.name+'.txt')
 dest.parent.mkdir(parents=True,exist_ok=True);need(not dest.exists(),'PRESERVATION_COLLISION');shutil.copyfile(q,dest);dest.chmod(0o600);preserved.append({'originalFrozenPin':pin(q),'preservedPin':pin(dest)})
put(F/'evidence/CONTRACT-STAGE-FROZEN-PUBLIC-INPUTS-PRESERVATION.json',{'task':'A105_RECOVERY_CONTRACT','files':preserved,'priorPreservationMapsUnmodified':True,'allOtherFrozenInputsUnchanged':True,'freezeCounts':{label:len(fr['files']) for label,fr in freezes}})
executed=[x for x in phase if x['entryAttempted']];latest=executed[-1];known=all(type(x['bodyEntered']) is bool for x in executed);newshort=sum(x['mode']=='short' and x['bodyEntered'] is True for x in executed);newfull=sum(x['mode']=='full' and x['bodyEntered'] is True for x in executed)
original=ledger['counts']['newRealRuns']+newfull if known else None;shorttotal=ledger['counts']['pilotShortBusinessRuns']+newshort if known else None;total=44+newshort+newfull if known else None;accepted=11 if passed else 10
retained={k:sorted(set(v for x in executed for v in x['retainedNative'][k])) for k in ['containers','volumes','networks']};private=sum(x['retainedPrivateInputs'] for x in executed)
status='ACCEPTED_ORIGINAL13_WITH_P3_KNOWN_PREBODY_OWNER_RETAINED' if passed else 'FAILED_OR_NOT_RUN_ORIGINAL13_PRESERVED_STAGE';rootname='ROOT-ACCEPTANCE.json' if passed else 'ROOT-FAILURE.json'
record={'task':'A105_RECOVERY_CONTRACT','ordinal':93,'status':status,'recordAccepted':True,'wholeOrdinalAccepted':bool(passed),'businessAccepted':full.get('reviewFlags',{}).get('businessAccepted') if full['entryAttempted'] else False,'fullBusinessRestorationAccepted':latest['reviewFlags']['fullBusinessRestorationAccepted'],'resourceCleanupAccepted':latest['reviewFlags']['resourceCleanupAccepted'],'resourceCleanupScope':'Latest attempted owner only; P3 known retained owner remains separately listed.','stageAllResourcesClean':False,'phaseReceipts':phase,'currentAttemptLabel':latest['label'],'plannedOnlyP3Original':True,'stageEntryAttempts':len(executed),'stagePrebodyEntryAttempts':sum(x['bodyEntered'] is False for x in executed),'stageBodyEntries':newshort+newfull,'stageBodyEntryCountKnown':known,'stageShortBusinessInvocations':newshort if known else None,'stageOriginalBusinessInvocations':newfull if known else None,'totalOriginalBusinessInvocations':original,'pilotShortBusinessInvocations':shorttotal,'totalActualBusinessInvocationsIncludingPilots':total,'priorBusinessInvocations':44,'offlineDiagnosticInvocations':1,'a224AcceptedItems':accepted,'a224PendingItems':14-accepted,'stageNativeSeconds':sum(x['durationSeconds'] for x in executed),'firstFailure':latest.get('firstFailure'),'restorationErrors':latest.get('restorationErrors'),'cleanupErrors':latest.get('cleanupErrors'),'newRetainedNative':retained,'retainedPrivateInputs':private,'retainedActorCount':None,'retainedActorsNotReobserved':True,'nativeCounts':latest['nativeCounts'],'P3KnownAllocationRetained':True,'P3NativeUnknown':False,'original6343Preserved':True,'oldUnknownCleared':False,'fullRuns':0,'newBuilds':0,'pushMergeDeploy':0,'actualReviewPin':latest['actualReviewPin']}
record.update(nativeAcceptanceAttemptCount=len(executed),prebodyInitializationAttemptCount=sum(x['bodyEntered'] is False for x in executed),businessBodyInvocationCount=(newshort+newfull if known else None),legacyAccountingSource='Frozen prior ledger:40 original targeted attempts +4 historical short business invocations =44; preserved as history, not a pass count. Only new explicit bodyEntered=true increments the legacy business totals.')
put(F/rootname,record)
ledger['createdAt']=datetime.datetime.now(datetime.timezone.utc).isoformat();ledger['counts'].update(wholeItemsNewlyAccepted=accepted,pendingWholeItems=14-accepted,newRealRuns=original,pilotShortBusinessRuns=shorttotal,totalActualBusinessInvocationsIncludingPilots=total,a105RecoveryContractEntryAttempts=len(executed),a105RecoveryContractPrebodyAttempts=sum(x['bodyEntered'] is False for x in executed),a105RecoveryContractNativeAcceptanceAttemptCount=len(executed),a105RecoveryContractPrebodyInitializationAttemptCount=sum(x['bodyEntered'] is False for x in executed),a105RecoveryContractBusinessBodyInvocationCount=(newshort+newfull if known else None),a105RecoveryContractOfflineProjectionRuns=1)
oldattempt=ledger.get('latestCurrentAttempt');history=ledger.setdefault('priorCurrentAttempts',[])
for p in [oldattempt]+[x['outerPin'] for x in executed[:-1]]:
 if p and p not in history:history.append(p)
ledger['latestCurrentAttempt']=latest['outerPin']
if passed:
 prior=ledger.get('latestCurrentAcceptance')
 if prior:ledger.setdefault('priorCurrentAcceptances',[]).append(prior)
 ledger['latestCurrentAcceptance']=pin(F/rootname)
item=next(x for x in ledger['items'] if x['ordinal']==93);prior=item.get('priorAttempts',[])+[{k:v for k,v in item.items() if k!='priorAttempts'}];keep={k:v for k,v in item.items() if k in ['ordinal','name','batch','manualSuccessfulLogins','additionalSensitivePasswordForms','staticCountsOnly','existingPartialEvidence','authenticationOperator']};item.clear();item.update(keep);item.update(priorAttempts=prior,wholeItemStatus=status,wholeOrdinalAccepted=bool(passed),businessAccepted=record['businessAccepted'],fullBusinessRestorationAccepted=record['fullBusinessRestorationAccepted'],resourceCleanupAccepted=record['resourceCleanupAccepted'],resourceCleanupScope=record['resourceCleanupScope'],currentAttempts=phase,runId=latest['runId'],entry=pin((P4 if latest['label'].startswith('R4_') else P3)/'entry.mjs'),receiver=pin((P4 if latest['label'].startswith('R4_') else P3)/'stage/scripts/a105-mode.mjs'),currentResourceProposal=pin((F/'execution-r4'/('original' if latest['mode']=='full' else 'short') if latest['label'].startswith('R4_') else F/'execution/short')/'evidence/A105-PLAN.json'),independentReview=latest['actualReviewPin'],postflight=latest['postflightPin'],oldUnknownCleared=False,stageEntryAttempts=len(executed),stageBodyEntries=newshort+newfull,retainedActors=None,P3KnownAllocationRetained=True)
item['acceptanceReceipt' if passed else 'failureReceipt']=pin(F/rootname)
need(all(a==b for a,b in zip(olditems,ledger['items']) if a['ordinal']!=93),'OTHER_13_LEDGER_CHANGED')
ledger['activeStage']={'task':'A105_RECOVERY_CONTRACT','ordinal':93,'status':status,'receipt':pin(F/rootname),'phase':'STAGE_SAVE_PENDING'};ledger['currentActualInvocationAccounting']=record['legacyAccountingSource']+' New native acceptance attempts, prebody failures and business body invocations are separate. Unknown body evidence remains null.'
for q in [F/'CURRENT-14-STATUS.json',D/'CURRENT-14-STATUS.json']:q.parent.mkdir(parents=True,exist_ok=True);overwrite(q,ledger)
statusrow={'task':'A105_RECOVERY_CONTRACT','status':status,'wholeOrdinalAccepted':bool(passed),'a224AcceptedItems':accepted,'pendingItems':14-accepted,'rootReceiptPin':pin(F/rootname),'P3KnownAllocationRetained':True,'oldUnknownCleared':False}
for q in [F/'STATUS.json',D/'STATUS.json']:overwrite(q,statusrow)
result=f'''A105恢复合同阶段：{status}。A224 {accepted}/14，剩余{14-accepted}项。

先前离线有限投影证明onlyFailureIsNullStatePair；仅原LOGIN分支两处JSON空对象改为JSON null，其他身份/receipt条件、37guards、原13与105表raw-row/metadata/编号/库存CAS/一次COMMIT及postverify全部保持。P3因固定UI origin参数冲突在body前失败；nativeunknown=false、fixtureverified=true已知，不冒称分配UNKNOWN。P4仅对齐固定参数和新run/output，未经actual独审不得宣称通过。

本阶段entry尝试{len(executed)}，prebody失败{record['stagePrebodyEntryAttempts']}，真实body进入{record['stageBodyEntries']}（精确性{known}）；原条目业务累计{original}、短累计{shorttotal}、合计{total}。原full13状态{full['status']}；short不能替代整项。各次首错/恢复错/清理错、正常UI/表单/logout、PG proof、restoration和模式状态见ROOT phaseReceipts，null不当0。自然原生进程合计{record['stageNativeSeconds']:.6f}秒；离线诊断另列1次，不计业务。

P3已知2容器2卷1网及4私密输入保留；即使R4成功也只表示R4 owner清理通过，不能写整个阶段零残留。当前库存{record['nativeCounts']}；本阶段保留{dict((k,len(v)) for k,v in retained.items())}、私密输入{private}，身份余数未fresh核对为null。旧UNKNOWN不清除，不覆盖旧before/CAS。原6343和各冻结源保全，三件当前公开文档先另存原bytes再更新；既有历史映射及TASK原bytes保持。

阶段只一次显式归档、独审、本地commit/bundle verify/bare-tree核验；归档脚本不触发业务调用/构建/项目full/push/merge/deploy。只复制已审公共输入/finite和ACTUAL所绑PRECLOSE明确PNG；私密日志/SQL/行/凭据/streams/journal不归档。文档治理本次未重跑；继承结果单列来源，不称PASS。A153正式及A225未启动。最终保存真实耗时另见DELIVERY-RECEIPT。
'''
for q in [F/'RESULT.md',D/'RESULT.md']:q.write_text(result)
q=R/'docs/09-交接清单.md';s=q.read_text();end=s.index('\n---\n',4)+5;q.write_text(s[:end]+'\n**A105恢复合同阶段：'+status+'，累计'+str(accepted)+'/14。** 见 `plans/'+F.name+'/RESULT.md`。原13与恢复/清理单独判定，P3已知准备现场保留、旧UNKNOWN不清。以下历史保持。\n'+s[end:])
q=R/'docs/12-当前批次验收清单.md';q.write_text(q.read_text()+'\n## A105恢复合同阶段结果\n\n'+result)
# Explicit names only: no F recursion and no candidate-directory walk.
rootnames=['TASK.json','CONTINUATION-AUTHORIZATION.json','SOURCE-CORRECTION-ADDENDUM.json','NATIVE-PHASE-PLAN.json','PORT-BINDING-CORRECTION-PHASE.json','SOURCE-FREEZE.json','CURRENT-14-STATUS.json','STATUS.json','RESULT.md',rootname]
evidencenames=['ROOT-EXECUTION-REVIEW.json','OFFLINE-EXECUTION-RECEIPT.json','CANDIDATE-PORT-PRECHECK.json','CURRENT-PREBODY-METADATA.json','SOURCE-CORRECTION-REVIEW.json','R4-SOURCE-CORRECTION-REVIEW.json','R4-ROOT-EXECUTION-REVIEW.json','R4-ROOT-HELPER-DELIVERY.json','PARAMETER-BINDING-AUDIT.json','RETAINED-ENVIRONMENT-REUSE-REVIEW.json','LOG-GUARD-PROJECTION.json','LOG-GUARD-SCOPE.json','LOG-GUARD-REVIEW.json','LOG-GUARD-ATTEMPT.json','LOG-GUARD-ACTUAL-REVIEW.json','STAGE-HELPER-DELIVERY.json','STAGE-HELPER-REVIEW.json','STAGE-COLLECT-ATTEMPT.json','CONTRACT-STAGE-FROZEN-PUBLIC-INPUTS-PRESERVATION.json']
modenames=['A105-PLAN.json','A105-MANIFEST.json','A105-APPROVAL.json','A105-READY.json','A105-OUTER-ATTEMPT.json','A105-EXECUTION-RESULT.json','A105-FIRST-FAILURE.json','A105-OUTER-RESULT.json','A105-PRECLOSE-PROOF.json','OWNER-PAYLOAD-PREFLIGHT.json','FINAL-PREFLIGHT-REVIEW.json','NATIVE-BASELINE.json','RESULT-COLLECTION.json','POSTFLIGHT.json','ACTUAL-REVIEW.json','FILE-ONLY-BUILDER.json']
evidencenames+=['R4-PSQL-READER-DELIVERY.json','STAGE-ARCHIVE-ADDENDUM.json','STAGE-ARCHIVE-ADDENDUM-REVIEW.json']
modenames+=['PSQL-RECEIPT-SCOPE.json','PSQL-RECEIPT-REVIEW.json','PSQL-RECEIPT-ATTEMPT.json','PSQL-RECEIPT-PROJECTION.json','PSQL-RECEIPT-EXECUTION.json','PSQL-RECEIPT-ACTUAL-REVIEW.json']
public_optional(F,rootnames);public_optional(F/'evidence',evidencenames,pathlib.Path('evidence'))
for r in preserved:source(r['preservedPin']['path'],pathlib.Path(r['preservedPin']['path']).relative_to(F))
images=[]
for label,root,mode in roots:
 prefix=root.relative_to(F);public_optional(root,['EXECUTION-SPEC.json','SOURCE-FREEZE.json'],prefix);public_optional(root/'evidence',modenames,prefix/'evidence')
 if label not in raw:continue
 finite,review,post,outer=raw[label];proofpath=root/'evidence/A105-PRECLOSE-PROOF.json'
 if not proofpath.is_file():continue
 actual=pin(proofpath);bound=any({k:r[k] for k in ['path','sha256','bytes']}==actual for r in declared_pins(review))
 if not bound:continue
 proof=read(proofpath);need(proof.get('bodyAccepted') is True and proof.get('businessRestoreVerified') is True,'PUBLIC_PRECLOSE_NOT_ACCEPTED');plan=read(root/'evidence/A105-PLAN.json');allowed=pathlib.Path(plan['sourceRoot'])/'verification/playwright'
 for row in proof['files']:
  q=pathlib.Path(row['path'])
  if q.suffix!='.png':continue
  need(q.parent==allowed and q.name.startswith('a105-') and not q.is_symlink(),'PUBLIC_IMAGE_SCOPE');check(row);header=q.open('rb')
  with header as f:h=f.read(24)
  need(h[:8]==b'\x89PNG\r\n\x1a\n' and int.from_bytes(h[16:20],'big')==row['width']>0 and int.from_bytes(h[20:24],'big')==row['height']>0,'PUBLIC_PNG_HEADER');source(q,pathlib.Path('screenshots')/label/q.name);images.append(actual)
for prefix in ['execution','execution-r4']:
 public_optional(F/prefix,['CONTINUATION-AUTHORIZATION.json'],pathlib.Path(prefix))
 public_optional(F/prefix/'evidence',['PREPARATION-BASELINE.json','FILE-ONLY-BUILDER-PREPARATION-ERROR.json'],pathlib.Path(prefix)/'evidence')
need(not (F/'execution/original/evidence/A105-OUTER-ATTEMPT.json').exists(),'P3_ORIGINAL_MUST_REMAIN_UNADMITTED')
public_optional(F/'execution/original/evidence',['A105-PLAN.json','A105-MANIFEST.json','FILE-ONLY-BUILDER.json'],pathlib.Path('execution/original/evidence'))
# Public package files are selected only from explicit pinned metadata, including .java/.class.
for package in [P3,P4]:
 for name in ['DELIVERY.json','SOURCE-PINS.json']:
  q=package/name;stage.add(q)
  for row in declared_pins(read(q)):
   p=pathlib.Path(row['path'])
   if p.is_relative_to(package):check(row);stage.add(p)
helpers=['a224-current-a105-recovery-contract.json','a224-a105-r2-logguard.py','a224-current-a105-contract-execution.json','a224-current-a105-contract-execution-r4.json']+[f'a224-a105-contract-{prefix}{n}.py' for prefix in ['', 'r4-'] for n in ['baseline','prepare','protection','launch']]+['a224-a105-contract-stage-collect.py','a224-a105-contract-checkpoint-save.py']
reader=read(pathlib.Path('/private/tmp/a224-current-a105-contract-execution.json'))['reader'];check(reader);helpers.append(pathlib.Path(reader['path']).name)
helpers+=['a224-a105-r4-psql-receipt.py','a224-a105-contract-stage-collect-r2.py']
for name in helpers:
 q=pathlib.Path('/private/tmp')/name;dest=D/name;need(not dest.exists(),'HELPER_DEST_EXISTS');shutil.copyfile(q,dest);stage.add(dest)
gov=pathlib.Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a220-simple-execution-20261020-1031/GOVERNANCE-CHECK.json');governance={'freshRun':False,'passed':False,'priorObservationPin':pin(gov),'priorObservedMissingLinkErrors':read(gov).get('observedMissingLinkErrors'),'historicalKnownInheritedBaseline':2236,'notCurrentMeasurement':True}
put(F/'GOVERNANCE-INHERITANCE.json',governance);source(F/'GOVERNANCE-INHERITANCE.json',pathlib.Path('GOVERNANCE-INHERITANCE.json'))
origins=[]
for rel,p in sorted(sources.items(),key=lambda x:str(x[0])):
 if rel.suffix=='.md':rel=rel.with_name(rel.name+'.txt')
 dest=A/rel;dest.parent.mkdir(parents=True,exist_ok=True);need(not dest.exists(),'ARCHIVE_DEST_EXISTS');check(p);shutil.copyfile(p['path'],dest);dest.chmod(0o600);need(pin(dest)['sha256']==p['sha256'],'ARCHIVE_COPY_CHANGED');stage.add(dest);origins.append({'sourcePin':p,'archiveRelative':str(dest.relative_to(R))})
put(F/'ARCHIVE-ORIGINS.json',{'task':'A105_RECOVERY_CONTRACT','files':origins,'publicOnly':True,'privateStreamsJournalsCredentialsSqlRowsCopied':False,'reviewBoundPublicPngCount':len(images),'undeclaredScreenshotsCopied':False})
for n in ['TASK.json','SOURCE-CORRECTION-ADDENDUM.json','NATIVE-PHASE-PLAN.json','PORT-BINDING-CORRECTION-PHASE.json','CURRENT-14-STATUS.json','STATUS.json','RESULT.md']:
 q=D/n
 if n not in ['CURRENT-14-STATUS.json','STATUS.json','RESULT.md']:
  need(not q.exists(),'DOC_COPY_EXISTS');shutil.copyfile(F/n,q)
 stage.add(q)
stage.update(mutable[:2])
for q in stage:
 need(q.is_relative_to(R) and not any(x.startswith('.') or x in ['private','journal','credentials','node_modules','__pycache__'] for x in q.relative_to(R).parts),'STAGE_PATH_SCOPE');pin(q)
manifest={'task':'A105_RECOVERY_CONTRACT','status':'EXACT_SINGLE_STAGE_CHECKPOINT_FILES','baseCommit':C['baseCommit'],'files':[{'relative':str(q.relative_to(R)),**pin(q)} for q in sorted(stage)],'archiveOriginsPin':pin(F/'ARCHIVE-ORIGINS.json'),'publicArchiveFiles':len(origins),'rootReceiptPin':pin(F/rootname),'wholeOrdinalAccepted':bool(passed),'acceptedItems':accepted,'pendingItems':14-accepted,'originalBusinessCalls':original,'pilotShortBusinessCalls':shorttotal,'actualBusinessCalls':total,'stageEntryAttempts':len(executed),'stageBodyEntries':newshort+newfull,'stageBodyEntryCountKnown':known,'P3KnownAllocationRetained':True,'documentationGovernancePassed':False,'governance':governance,'allStageChecksPassed':False,'privateAndOtherCandidatesExcluded':True,'taskBytesUnchanged':True}
put(F/'CHECKPOINT-FILES.json',manifest);print(json.dumps({'task':manifest['task'],'files':len(stage),'publicArchiveFiles':len(origins),'wholeOrdinalAccepted':bool(passed),'manifestPin':pin(F/'CHECKPOINT-FILES.json')}))
