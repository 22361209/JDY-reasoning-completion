import datetime,hashlib,json,os,pathlib,re,shutil,stat,subprocess,time
R=pathlib.Path('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository');T=R/'tools/a224-a119-java-config-recovery';C=json.loads(pathlib.Path('/private/tmp/a224-current-a142.json').read_text());O=pathlib.Path(C['outputRoot']);E=O/'evidence';D=pathlib.Path(C['docRoot']);A=R/'docs/plans/assets'/O.name
def pin(q):
 q=pathlib.Path(q);s=q.lstat();assert stat.S_ISREG(s.st_mode) and not q.is_symlink() and q.resolve()==q;b=q.read_bytes();return {'path':str(q),'sha256':hashlib.sha256(b).hexdigest(),'bytes':len(b)}
def put(q,v):
 fd=os.open(q,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
 with os.fdopen(fd,'w') as f:json.dump(v,f,ensure_ascii=False,indent=2);f.write('\n');f.flush();os.fsync(f.fileno())
def overwrite_json(q,v):q.write_text(json.dumps(v,ensure_ascii=False,indent=2)+'\n')
freeze=json.loads((O/'SOURCE-FREEZE.json').read_text());lookup={r['path']:r for r in freeze['files']};spec=json.loads((O/'EXECUTION-SPEC.json').read_text());run=spec['runId'];post=json.loads((E/'POSTFLIGHT.json').read_text());leaf=json.loads((E/'ORIGINAL-LEAF-FINITE.json').read_text());outer=json.loads((E/'A142-OUTER-RESULT.json').read_text());alias=json.loads((E/'A142-ALIAS-MINIMAL-RESULT.json').read_text())
assert not leaf['ok'] and sum(x['passed'] for x in leaf['coverage'])==13 and leaf['assertionCount']==314 and not post['ownedResourcesAndCredentialsRemoved'] and alias['aliasAmbiguityReproduced']
life=outer['lifecycle'];duration=(life['endedNs']-life['startedNs'])/1e9
assert life['closed'] and post['nativeTestBrowserProcesses']==0 and post['sourceFilesVerified']==6343 and post['frozenFilesVerified']==1513

# Preserve every mutable frozen input before updating the current handoff state.
saved=E/'frozen-public-inputs';saved.mkdir(mode=0o700);preserved=[]
for q in [R/'docs/09-交接清单.md',R/'docs/12-当前批次验收清单.md',O/'CURRENT-14-STATUS.json']:
 old=lookup[str(q)];assert pin(q)['sha256']==old['sha256'];relative=q.relative_to(R) if q.is_relative_to(R) else pathlib.Path('external')/q.name;dest=saved/relative;dest.parent.mkdir(parents=True,mode=0o700,exist_ok=True);shutil.copyfile(q,dest);os.chmod(dest,0o600);assert pin(dest)['sha256']==old['sha256'];preserved.append({'originalFrozenPin':old,'preservedPin':pin(dest),'relative':str(relative)})
put(E/'FROZEN-PUBLIC-INPUTS-PRESERVATION.json',{'task':'A142','runId':run,'status':'PRE_CURRENT_STATE_UPDATE_BYTES_PRESERVED','files':preserved,'otherFrozenFilesRemainUnchanged':1510,'historicalAcceptanceUnchanged':True})

failure={'task':'A142','ordinal':121,'runId':run,'status':'FAILED_VOID_COMPLETE_SQL_GUARD_RETAINED','wholeOrdinalAccepted':False,'businessAccepted':False,'resourceCleanupAccepted':False,'fullBusinessRestorationAccepted':False,'a224AcceptedItems':8,'a224PendingItems':6,'a224ActualBusinessCalls':30,'stageOriginalBusinessCalls':1,'originalActualSeconds':duration,'passedOriginalCoverageGroups':13,'originalCoverageGroups':20,'successfulAssertionRecords':314,'originalScreenshotCount':0,'authentication':{'operator':'codex','actualNormalUiLogins':6,'seedNormalUiLogins':1,'businessNormalUiLogins':5,'normalUiVoidSubmissions':1,'actualVoidHttp200AndDbVoidAndBodyFinishedProven':True,'humanLogins':0,'apiPasswordSubmissions':0},'failureWindow':'Original verifyVoid complete SQL guard after success assertions313/314; original detailed error was normalized, retained as historical unknown.','minimumEvidence':{'currentReadonlyPredicates':pin(E/'A142-VOID-READONLY-RESULT.json'),'valuesOnlyAliasReproduction':pin(E/'A142-ALIAS-MINIMAL-RESULT.json'),'interpretation':'PLpgSQL h variable and embedded whole-row alias h ambiguity reproduced as42702; only alias rename passes. No original before image reconstructed or original DO replay.','entireOriginalItemAccepted':False},'wrapperProjectionDefects':['completed leaf hidden by post-verifyRetained exception before outcome assignment','future PNG required on failure, replacing original code','FAILED remainingActors5 rejected against PASS expected0'],'ownerPublication':{'actualBytes':post['ownerFileMetadataOnly']['bytes'],'limit':1048576,'withinOriginalLimit':True,'guardRelaxed':False},'retainedResources':post['additions'],'retainedPrivateInputCount':5,'actorsRemaining':5,'processGroupAndOutputClosed':True,'nativeTestBrowserProcesses':0,'frontendProxyClosed':True,'preexistingResourcesPreserved':True,'original6343Preserved':True,'frozen1513PreservedViaThreeFileMap':True,'oldUnknownCleared':False,'builds':0,'fullRuns':0,'pushes':0,'merges':0,'deployments':0,'resultPin':pin(E/'A142-RESULT.json'),'outerPin':pin(E/'A142-OUTER-RESULT.json'),'originalLeafFinitePin':pin(E/'ORIGINAL-LEAF-FINITE.json'),'actualReviewPin':pin(E/'ACTUAL-REVIEW.json'),'postflightPin':pin(E/'POSTFLIGHT.json'),'sourceFreezePin':pin(O/'SOURCE-FREEZE.json'),'next':'Stage-save once; next actual A136 after minimal UTF8 source fix, final metadata/owner-size/fresh admission. A142 fixed candidate stays source-only until independent review/new real admission.'}
put(E/'ROOT-FAILURE.json',failure)
ledger=json.loads((O/'CURRENT-14-STATUS.json').read_text());ledger['createdAt']=datetime.datetime.now(datetime.timezone.utc).isoformat();ledger['counts']['newRealRuns']=30
ledger['counts'].update(a105HistoricalDurableReceiptProjections=1,a105HistoricalNumberFieldProjections=1,a105HistoricalDescriptionBooleanProjections=1,a142CurrentVoidReadonlyPredicateDiagnostics=1,a142ValuesOnlySqlAliasPairs=1)
item=next(x for x in ledger['items'] if x['ordinal']==121);item.update(wholeItemStatus='FAILED_VOID_COMPLETE_SQL_GUARD_RETAINED',wholeOrdinalAccepted=False,businessAccepted=False,resourceCleanupAccepted=False,fullBusinessRestorationAccepted=False,newRealRuns=item.get('newRealRuns',0)+1,entry=pin(T/'next-a142-execution/launch.py'),currentResourceProposal=spec['proposalPin'],runId=run,authenticationOperator='codex',actualObservedNormalUiLogins=6,actualObservedNormalUiVoids=1,failureReceipt=pin(E/'ROOT-FAILURE.json'),independentReview=pin(E/'ACTUAL-REVIEW.json'),postflight=pin(E/'POSTFLIGHT.json'),normalVoidSucceededButCompleteVoidSqlGuardFailed=True,passedGroups=13,totalGroups=20,retainedActors=5,retainedNativeContainers=3,retainedVolumes=2,retainedNetworks=1,oldUnknownCleared=False)
ledger['activeStage']={'task':'A142','ordinal':121,'status':'FAILED_STAGE_ARCHIVE_A136_NEXT','failureReceipt':pin(E/'ROOT-FAILURE.json')};overwrite_json(O/'CURRENT-14-STATUS.json',ledger);overwrite_json(D/'CURRENT-14-STATUS.json',ledger)
status={'task':'A142','status':'FAILED_STAGE_SAVE_PENDING','wholeOrdinalAccepted':False,'a224AcceptedItems':8,'pending':6,'actualBusinessCalls':30,'failureReceipt':pin(E/'ROOT-FAILURE.json'),'nativeCleanupAccepted':False,'oldUnknownCleared':False};put(O/'STATUS.json',status);put(D/'STATUS.json',status)
result=f'''A142 ordinal121 本次未通过，A224仍8/14、剩余6项，实际业务调用累计30次。

原单项耗时{duration:.6f}秒，原20组已有13组和314条成功断言，但完整业务恢复、tenant replay、截图和5身份清理未闭合。Codex执行6次正常UI登录（seed1、原业务5）及1次正常作废密码提交；原断言313/314证明HTTP200、数据库VOID及完整响应JSON，首失败窗口为随后完整VOID SQL guard。

最小只读观察24个当前header/log谓词全部满足；该观察没有原before前像，不能替代原guard或恢复。随后两个仅VALUES的PG16匿名DO分别实测同名h变量/查询别名报42702、只改内部别名后通过。原DO及业务没有重放。原UNKNOWN和失败不改写；新候选只修技术别名及失败投影，尚无真实修复通过结论。

运行owner实际735044字节，在原1MiB内，未放宽鉴权/身份/恢复/尺寸限制。外层进程、组、输出FD、测试浏览器和15442代理已关闭；原6343文件及1513源版本经3文件保全映射保持。新增3容器2卷1网、5身份和5个0600私密输入保留；global24容器25卷13网。业务/stock/财务原始恢复没有省略或记为通过。

A105最小历史投影已从13durable/12consumed定位到description替换字符；计数与version不变，原全105/CAS/编号标准未改。A136在启动前拦下保留A119端口冲突和逐Buffer UTF8解码缺陷，最小源修正与独立准入准备并行。A153只做证据缺口预检；正式组合最后，A225未激活。

当前阶段统一一次本地commit/bundle/bare恢复tree核验，回执见外部DELIVERY-RECEIPT.json。新构建/full/push/合并/部署均0；下一真实优先修正工具后的A136，A142不直接整包重试。
'''
(O/'RESULT.md').write_text(result);(D/'RESULT.md').write_text(result)
q=R/'docs/09-交接清单.md';text=q.read_text();end=text.index('\n---\n',4)+5;note=f'\n**A142原单项未通过，A224仍8/14、业务调用30。** 正常作废HTTP200/DBVOID已证，失败缩至完整VOID SQL guard；仅VALUES最小PG16复现同名别名42702，改名通过。原13/20和314断言不代替整项，业务恢复/回放未过，3容器2卷1网/5身份/5输入保留，旧UNKNOWN不清。进程/浏览器/代理闭合、owner735044在1MiB内、原6343/1513保护。阶段封存后下一A136；其启动前已拦端口冲突和UTF8逐Buffer解码共同缺陷，先最小修正/准入。见 `plans/{O.name}/RESULT.md`。以下为历史事实。\n';q.write_text((text[:end]+note+text[end:]).rstrip()+'\n')
q=R/'docs/12-当前批次验收清单.md';text=q.read_text().replace('title: A224 A142真实业务验收准备','title: A224 A142失败检查点与A136准备',1).replace('# A224 A142真实业务验收准备','# A224 A142失败检查点与A136准备',1);text+='\n## A142失败检查点\n\n'+result;q.write_text(text.rstrip()+'\n')

# The original public leaf is copied only after recursive key/string checks.
raw_path=pathlib.Path(leaf['originalResultPin']['path']);raw_bytes=raw_path.read_bytes();value=json.loads(raw_bytes);sensitive=0
pattern=re.compile(r'^(password(?:_?hash)?|cookie|authorization|(?:session|access|refresh)[_-]?token|scope_token|active_session_token|suppliedCredentials)$',re.I)
def scan(v,depth=0):
 global sensitive
 if isinstance(v,dict):
  for k,x in v.items():
   if pattern.fullmatch(k):sensitive+=1
   scan(x,depth)
 elif isinstance(v,list):
  for x in v:scan(x,depth)
 elif isinstance(v,str) and depth<4 and v.lstrip().startswith(('{','[')):
  try:w=json.loads(v)
  except (ValueError,TypeError):return
  scan(w,depth+1)
scan(value);markers=any(x in raw_bytes for x in [b'{pbkdf2-sha256-v1}',b'Initial password:',b'X-JDY-Regression-Fence-Capability'])
check={'task':'A142','originalLeafPin':pin(raw_path),'sensitiveKeyCount':sensitive,'credentialMarkerPresent':markers,'copiedPublicExactBytes':sensitive==0 and not markers,'rawRowContentExportedToModel':False}
if check['copiedPublicExactBytes']:
 dest=E/'original-public-result.json';dest.write_bytes(raw_bytes);os.chmod(dest,0o600);check['publicCopyPin']=pin(dest)
put(E/'PUBLIC-ORIGINAL-ARTIFACT-CHECK.json',check)

A.mkdir(parents=True,mode=0o700);origins=[]
source_items=[O/'TASK.json',O/'SOURCE-FREEZE.json',O/'EXECUTION-SPEC.json',O/'CURRENT-14-STATUS.json',O/'RESULT.md',O/'STATUS.json']
source_items += sorted(q for q in E.rglob('*') if q.is_file() and q.suffix in ('.json','.md','.png'))
for q in source_items:
 rel=q.relative_to(O);to=A/rel;to.parent.mkdir(parents=True,mode=0o700,exist_ok=True);shutil.copyfile(q,to);os.chmod(to,0o600);assert pin(q)['sha256']==pin(to)['sha256'];origins.append({'sourcePin':pin(q),'archiveRelative':str(to.relative_to(R))})
put(O/'ARCHIVE-ORIGINS.json',{'task':'A142','publicOnly':True,'privateStreamsAndCredentialsCopied':False,'files':origins})
stage=set()
for root in [T/'next-a142/finance-v3',T/'next-a142-execution',T/'next-a142-void-readonly',D,A]:
 for q in root.rglob('*'):
  if q.is_file():assert not q.is_symlink() and '__pycache__' not in q.parts;stage.add(q)
stage.update([R/'docs/09-交接清单.md',R/'docs/12-当前批次验收清单.md'])
# Save the two root read-only preparation/postflight sources as ordinary public evidence.
for src in [pathlib.Path('/private/tmp/a224-a142-public-preparation.py'),pathlib.Path('/private/tmp/a224-a142-postflight.py'),pathlib.Path('/private/tmp/a224-a142-void-readonly-prepare.py'),pathlib.Path(__file__).resolve()]:
 dest=D/src.name;shutil.copyfile(src,dest);stage.add(dest)
manifest={'task':'A142','status':'EXACT_FAILED_STAGE_CHECKPOINT_FILES','baseCommit':'639cd9d829bc72fac2c2096613ad51b3f948e93b','files':[{'relative':str(q.relative_to(R)),**pin(q)} for q in sorted(stage)],'publicArchiveFiles':len(origins),'archiveOriginsPin':pin(O/'ARCHIVE-ORIGINS.json'),'acceptedItems':8,'pendingItems':6,'actualBusinessCalls':30,'stageActualCalls':1,'wholeOrdinalAccepted':False,'futureSourceCandidatesExcluded':True,'privateStreamsCredentialsAndNativePlanExcluded':True}
put(O/'CHECKPOINT-FILES.json',manifest)
print(json.dumps({'status':'FAILED_STAGE_COLLECTED','files':len(stage),'publicArchiveFiles':len(origins),'wholeAccepted':False,'accepted':8,'pending':6,'actualCalls':30,'originalPublicLeafCopied':check['copiedPublicExactBytes'],'actualSeconds':duration,'manifestPin':pin(O/'CHECKPOINT-FILES.json')}))
