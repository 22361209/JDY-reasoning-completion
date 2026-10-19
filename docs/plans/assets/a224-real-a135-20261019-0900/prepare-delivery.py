from pathlib import Path
import json,hashlib,datetime,shutil,re
R=Path('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository')
O=Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-real-a135-20261019-0900')
D=R/'docs/plans/a224-real-a135-20261019';T=R/'tools/a224-real-a135';E=O/'evidence'
def read(p):return json.loads(p.read_text())
def pin(p):return {'path':str(p),'sha256':hashlib.sha256(p.read_bytes()).hexdigest(),'bytes':p.stat().st_size}
def put(p,v):
 with p.open('x') as f:json.dump(v,f,ensure_ascii=False,indent=2);f.write('\n')
now=datetime.datetime.now(datetime.timezone.utc).isoformat();review=read(E/'ACTUAL-REVIEW.json')
assert review['wholeOrdinalAccepted'] and review['businessAccepted'] and review['cleanupAccepted'] and review['openP1']==0 and review['openP2']==0
x=read(E/'A135-EXECUTION-RESULT.json');outer=read(E/'A135-OUTER-EXECUTION.json');body=x['body'];old=read(E/'HISTORICAL-SECTION-ADOPTION.json')
assert x['status']=='HUMAN_ONLY_PASS' and not x['retainData'] and body['ok'] and outer['childClosed'] and outer['childExitCode']==0 and not outer['waitError'] and not outer['outerCancelled']
assert len({r['sourceLine'] for r in body['assertionReceipts']})==22 and len(body['assertionReceipts'])==72
receipt={'schemaVersion':'A224_A135_CUMULATIVE_ACCEPTANCE_V1','createdAt':now,'ordinal':111,'task':'A135_AGENT_COMPANION','runId':'03bda800209b','status':'ACCEPTED','wholeOrdinalAccepted':True,'businessAccepted':True,'cleanupAccepted':True,'wholeA135Accepted':True,'a224Closed':False,'acceptedA224Items':6,'pendingA224Items':8,'actualAttempts':1,'actualElapsedSeconds':outer['elapsedSeconds'],'originalAssertionSites':22,'actualAssertionCalls':72,'agentNormalUiLogins':4,'humanLogins':0,'screenshots':2,'databasePositiveCredentialConnections':1,'databaseWrongPasswordConnections':1,'wrongPasswordRejected':True,'negativeSqlstateObserved':False,'normalLogouts':4,'browserContextsClosed':4,'ownedCleanup':{'containers':3,'volumes':2,'networks':1,'ports':4,'credentialFiles':4,'configurationFiles':1},'oldResetResponsesAdopted':167,'oldProfileGuardsAdopted':3,'oldWholeA135Accepted':False,'oldHistoryModified':False,'newResetRequests':0,'newProfileGuardRuns':0,'newHostIsolationJvms':0,'newDistinctOfflineContracts':26,'fullRuns':0,'originalWorktreeModified':False,'oldRetainedResourcesModified':False,'push':False,'merge':False,'deployment':False,'a153Started':False,'a225Started':False,'nextPackage':'A105 independent targeted acceptance','evidence':{name:pin(E/name) for name in ['A135-EXECUTION-RESULT.json','A135-OUTER-EXECUTION.json','ROOT-OUTER-EXIT-ATTESTATION.json','ACTUAL-REVIEW.json','INDEPENDENT-POSTFLIGHT.json','SCREENSHOT-VISUAL-REVIEW.json','a135-public-close-receipts.json','HISTORICAL-SECTION-ADOPTION.json','RETAINED-AUDIT-METADATA.json','OFFLINE-VALIDATION-SUMMARY.json']},'frozenSources':pin(O/'SOURCE-FREEZE.json'),'candidateConclusionNote':'Frozen body and execution artifacts retain wholeA135Accepted:false by design. This new independent cumulative receipt joins their accepted current result with verified historical reset/profile sections; it does not rewrite old conclusions.'}
put(O/'A135-ROOT-ACCEPTANCE.json',receipt)
previous=Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a119-browser-handoff-20261019-0801/CURRENT-14-STATUS.json');ledger=read(previous);ledger['createdAt']=now;ledger['counts'].update(wholeItemsNewlyAccepted=6,pendingWholeItems=8,newRealRuns=20);ledger['latestCurrentAcceptance']=pin(O/'A135-ROOT-ACCEPTANCE.json')
item=next(i for i in ledger['items'] if i['ordinal']==111)
item.update(wholeItemStatus='ACCEPTED_WITH_VERIFIED_HISTORICAL_RESET_AND_PROFILE_SECTIONS',wholeOrdinalAccepted=True,newRealRuns=1,runId='03bda800209b',entry=pin(T/'stage/scripts/human-only-run.mjs'),receiver=pin(T/'stage/scripts/human-only-run.mjs'),currentResourceProposal=pin(E/'A135-PLAN.json'),rootAcceptance=pin(O/'A135-ROOT-ACCEPTANCE.json'),independentReview=pin(E/'ACTUAL-REVIEW.json'),authenticationOperator='codex',historicalManualSuccessfulLoginsEstimate=4,manualSuccessfulLogins=0,actualSuccessfulAgentLogins=4,actualNormalLogouts=4,staticCountsOnly=False,cleanupAccepted=True)
next(i for i in ledger['items'] if i['ordinal']==136)['eligibleReceiptsAvailable']=6
put(O/'CURRENT-14-STATUS.json',ledger)
for n in ['A135-ROOT-ACCEPTANCE.json','CURRENT-14-STATUS.json','SOURCE-FREEZE.json']:shutil.copy2(O/n,D/n)
bodytext='''# A224 A135 公共安全边界累计验收通过

A135（ordinal111）已接纳，A224累计6/14，仍有8项待验。2026-10-19本轮使用冻结版本正常登录与执行，未改原22处断言；72次断言调用全部通过，ADMIN/WAREHOUSE/FINANCE/WAREHOUSE四次Codex表单登录、四次正常注销和两张1366×768实际截图均有对应证据。

新PG在自有bridge上完成一次正确密码连接与一次错误密码连接；错误密码实际被拒绝，未声称观察到SQLSTATE。当前ADMIN权限200、仓库管理权限403、匿名字段边界、仓库可见账套和退出后匿名状态通过。截图经PNG摘要/尺寸/解码及独立目视检查，公开登录提供BLD-TEST，仓库菜单只有BLD-TEST。

本轮执行耗时92.08122579194605秒，外层及子进程exit0且已关闭。业务、登录、注销与截图证据先fsync，再删除本轮3容器/2卷/1网络；4端口关闭、4凭据文件和1配置文件删除。四context、browser、API客户端和proxy关闭回执公开归档。原6343文件及Git状态不变，既有14容器/17卷/9网络原状，旧A119失败现场未改。运行journal和一次性claim保留，未输出原始凭据或日志。

历史63af78924118的167条密码重置响应、3个profile guard及恢复/清理证据经固定SHA复核后沿用；本轮不重复reset/profile/JVM。旧整项false与本轮底层候选wholeA135Accepted:false均原样保留，新的根回执在独立审查后作累计接纳。26个不同新增离线合同仅用于工具验证；builder抄录错误与两次fixture失败、受影响复验全部保留，不能替代真实验收。

修复范围仅本任务隔离工具与当前交接资料：真实Codex准入、固定账号UUID、正常UI登录、17配置字段、PG认证证明、同步取消保护、先持久化后清理，以及外层退出回执。未改产品/原工作树，full/push/合并/部署均0。时间、Goal token、提交停止阈值按用户授权不设限，计划1本地提交、并发子代理最多3；实际总耗时、commit与bundle恢复核验见DELIVERY-RECEIPT。Goal服务旧计数不代表本包实际使用量。

剩余8项：A105、A119 UI/Java、A126、A136、A142业务、A220、最终A153。下一步单独推进A105；A119保留现场及原请求终态缺口继续登记，A153须待其余前置，A225须待A224全部完成。

- [根接纳回执](A135-ROOT-ACCEPTANCE.json)
- [14项状态](CURRENT-14-STATUS.json)
- [冻结执行源码](SOURCE-FREEZE.json)
- [任务及预算](TASK.md)
- [独立实际审查](../assets/a224-real-a135-20261019-0900/evidence/ACTUAL-REVIEW.json)
- [公开注销与关闭回执](../assets/a224-real-a135-20261019-0900/evidence/a135-public-close-receipts.json)
'''
(D/'RESULT.md').write_text(bodytext);(O/'README.md').write_text(bodytext.replace('../assets/a224-real-a135-20261019-0900/',''))
reports=R/'docs/验收报告';name='验收报告-A224-A135公共安全边界累计验收-20261019.md'
report=bodytext
for n in ['A135-ROOT-ACCEPTANCE.json','CURRENT-14-STATUS.json','SOURCE-FREEZE.json','TASK.md']:report=report.replace('('+n+')','(../plans/a224-real-a135-20261019/'+n+')')
report=report.replace('(../assets/','(../plans/assets/');(reports/name).write_text(report)
p=reports/'README.md';s=p.read_text();names=sorted(f.name for f in reports.glob('*.md') if f.name!='README.md');s=re.sub(r'reportCount: \d+',f'reportCount: {len(names)}',s);s=re.sub(r'reportFileListSha256: [0-9a-f]+','reportFileListSha256: '+hashlib.sha256('\n'.join(names).encode()).hexdigest(),s);s=s.replace('## 优先阅读\n','## 优先阅读\n\n- [A224 A135公共安全边界累计验收]('+name+')：四次正常登录、22原位点、两图及清理通过，A224累计6/14。\n',1);p.write_text(s)
p=R/'docs/09-交接清单.md';s=p.read_text();marker='**当前唯一活动：A135正常认证补充验收。**';i=s.index(marker);s=s[:i]+'**A135累计验收通过，A224已接纳6/14。** 四次正常登录/注销、22原位点、两张实际截图及本轮精确清理完成；历史reset/profile分段证据原样沿用。见[结果](plans/a224-real-a135-20261019/RESULT.md)。本包封存提交后单独推进A105，旧A119现场保持。以下为历史事实。\n\n'+s[i:];p.write_text(s)
p=R/'docs/12-当前批次验收清单.md';s=p.read_text();s=s.replace('title: A224 A135正常认证补充验收','title: A224 A135累计验收通过与剩余八项');s=s.replace('[当前任务包](plans/a224-real-a135-20261019/TASK.md)。A224仍5/14；本包以Codex正常UI完成四次登录、22原位点、两图和精确清理。A119失败现场保持。','[A135验收结果](plans/a224-real-a135-20261019/RESULT.md)：本包通过，A224累计6/14、8项待验。四次Codex正常登录/注销、22原位点、两图及清理完成；下一包A105。A119失败现场保持。');p.write_text(s)
print(json.dumps({'rootReceipt':pin(O/'A135-ROOT-ACCEPTANCE.json'),'counts':ledger['counts'],'reportCount':len(names)}))
