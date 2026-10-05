# A219-R2 第三轮真实验收独立复核

复核时间：2026-10-05T14:20:24.822003+00:00。唯一活动A219-R2，基线9faa7f08。仅只读本轮原始文件、冻结源码身份、直接审查材料和root归档草稿；另委派独立只读视觉检查指定PNG。未重跑任何测试、API、DB、Docker、浏览器或门禁，未改仓库，仅写本/tmp报告；未执行最终归档扫描。

## 结论

**本轮规定的真实业务/受控故障验收及证据复核通过，未发现P1/P2或验收阻断。** 父run `a3e7de6580ef42aeafcee9878ab8d71e` 为2/2 PASS、0 skipped，A172正常/故障收据与清理完整，A186四值/后续流程/成功图及关闭完整。可由root继续本包一次新证据检查、治理和本地提交；在这些收尾尚未完成时，本报告不单独宣称R2已提交关闭。

主包两项必要缺口有新的通过证据，恢复主包时可据来源适用性核对26/28→28/28；这不等于A219整体验收。R2 full0/0、主包full0/1，主包full未跑，原18包仍11/18；不关闭A210/R17，不push、不上线。首两轮R2 FAIL及主包历史A172/A186 FAIL完整保留，不能倒推历史根因。

## 1. 最终来源和父子关联

| 文件 | 实查最终SHA-256 |
|---|---|
| A172主脚本 | f7e8d3f5eeb2b563c50016c06f9ab6182c83a4d8096aae07ad978bd0d0a59244 |
| A186主脚本 | a59c9f103a0a386353813669d69ca217f2d94e1c2b9e9576bf8008e3adee0bac |
| A172直接离线测试 | cd8183debeac0c13f2c458b72c068c731b64ffa918863114b1ac82a81a0462f5 |

以上与targeted-03 intent及归档source-provenance一致。A172 result自身另记录两份Java来源，实查全部匹配当前文件。先前helper内联及reverse显式null XID修正有独立交接/审查记录；不再使用早期be476…/6ee0…作为本轮全部源码未变的说法。A186原7项离线及原88 assert保留证据通过独立保存补审按窄差异承接，原离线JSON中的6ee0…不改写为a59c…；88仍只称原源码assert调用数。A172最终9/9离线和来源静态分类承接负责人同SHA交接记录，本审查未重跑。

`verification/a219-r2/targeted-03/safe-summary.json`的intent/result/parent-result三SHA与原文件逐一一致，八收尾投影与raw parent一致。A172独立结果SHA `a92fe06e8f943ef79dceb680c59551fdc974277e5ee467838b62157bbb0db450`；A186独立结果SHA `45117ffa0e68ec8aa0310499ff9c780e62d6265c0ddd400eab7d4191c43fe72f`均与摘要和实际文件一致。

A172父stdout尾没有完整结果路径，本次独立确认：在该script精确执行区间14:10:36.331Z—14:13:28.909Z内，仅存在当前run `5e477d97f4e34535` 的完整result（子14:10:38.135Z—14:13:24.648Z），来源pins匹配、标准suite串行隔离；关联依据如实为“唯一精确时间区间＋来源＋串行”，不捏造父中不存在的直接run标记。A186父stdout明确含独立resultPath，run `005840ae-5465-4d44-aafa-3336743e718b`、时间及完整原文一致；本run独立文件在父收尾后仍存在，不依赖通用旧文件。

## 2. 父运行和资源收束

- wrapper：14:09:52.410Z—14:13:57.566Z，code0、signal=null、publishedCurrent=true、staleLatest=false，耗时245.156秒。
- 父：14:09:53.510Z—14:13:56.839Z，ok=true、total=expectedTotal=2、badCount=scriptBadCount=skipped=0；setup.ok=true，无terminationSignal。
- A172 status0/172578ms，A186 status0/11341ms；两项sharedStateInvariantError=null。
- 父八项auxiliaryFixtures、processOwnership、dockerLease、executionIntegrity、suiteIdentity.cleanup、secretScan.ok、secretScan.residueFree、postflight全部true。suiteLock.releasePrepared/releaseCommitted均true。canonical临时锁消失由root在14:14:08.490623Z摘要中记录，本审查未重复运行现场探测。
- A172 invocation封存available/sealed=true、partial=false：Docker147 intent/147 completed，aborted0/pending0（psql123、Redis24）；spawn1/1，failed0/pending0。A186 Docker0、spawn1/1，failed0/pending0，同样完整封存。active147是累计事件计数，不代表147活动进程。
- 父身份runtimeAccessCleaned/closed/retainedDisabled=true，principalDeleted/cleaned=false；准确为禁用墓碑与访问收束。strictClean=false，未冒称干净HEAD的full验收。业务隔离seed按原合同保留，不声称逐单物理清空。

## 3. A172 正常业务与winner收据

本run顶层ok=true、无failure；派发集合79项全部fulfilled。原12次普通并发均为audit409/reverse200，申请/订单DRAFT、orderedQty0；不能误写成12次内两种赢家都出现。单独的强制winner证明反向顺序下audit200/reverse409；超量[200,409]、已审核订单草稿保存409、计划取消/反审释放及多行串行化[200,409]均有当前结果。

winner-barrier.json SHA `e22b5e53d4a97f89dd08adcd8afab2c0e2b0dfcbb85c0823293907753a7818af`：

- 单来源行/订单均数量1、零初始占用、无计划来源；fixtureHash可从同一fixture重算匹配。marker与receipt一致，main.barrierCases中的winner与独立文件逐字段一致。
- observationDelayMs=2501；receipt version1、PASS/CHAIN_CONFIRMED、sqlState=null；snapshot恰好1 holder/1 audit/1 reverse，otherHolderWaiters0。
- holderIdentity/auditIdentity/pinnedAudit与receipt身份匹配；audit阻塞PID/XID指向holder，reverse阻塞PID/XID指向同一audit。三PID不同，reverse active/Lock、完整backendStart/transactionStart/queryStart；reverse自身transactionId=null如实保留，未放宽两条目标事务硬等待边。单帧及精确SQL证明还依赖冻结脚本parseReceipt/源形状断言成功，不冒称另外读取了未归档的原SQL stderr全量。
- holder code0、signal=null、overflow=false、spawnError=false；audit200/3486ms，reverse409/88ms；chainAndResponsesVerified/businessPass均true。
- finalSnapshot申请AUDITED、orderedQty1/plannedQty0/qty1；订单AUDITED及权威量1由该run冻结源码的最终原业务断言通过证明，不凭空新增原结果中没有的独立字段。
- 场景ledger11项fulfilled；CLOSED/activeCount0、holderAbsent=true、actorClosed=true、cleanup.errors=[]/ok=true。

## 4. A172 故障保持与收束

fault-barrier.json SHA `40100951070d752a4c38acebf28d4017ed1e82086cae17958a71a4df336cea0e`：

- phase=audit-wait-confirmed，primaryError准确保留`A172_INJECTED_AFTER_AUDIT_WAIT_BEFORE_REVERSE`。
- receipt为FAIL/BARRIER_DEADLINE、sqlState=null；1 holder/1 audit/0 reverse/0其他holder等待者，marker/fixtureHash及被固定holder/audit身份一致；ledger无reverse操作，record无reverse响应，未派发反审核证据一致。
- holder正常code0，无signal/spawnError/overflow，耗时20627ms；audit最终200/18828ms。expectedFailureVerified=true、businessPass=false，准确表示受控故障验证成功，绝非把故障改写成正常业务PASS。
- finalSnapshot申请AUDITED、orderedQty1/plannedQty0/qty1；原断言另证明订单AUDITED、权威数量1。场景11项fulfilled，私有actor fence CLOSED/0，holderAbsent、actorClosed与cleanup.ok均true，errors为空。
- 两场景main.barrierCases与独立文件一致，故障fixture不同于正常fixture。私有actor fence与父suite收束分别有证据，没有混用父清理替代场景证明。

## 5. A186 真实四值、流程与清理

当前独立result：ok=true、error为空、browserClosed=true，子14:13:31.033Z—14:13:39.352Z，父status0。pasteRace.actual为原物料`A186-P-005840ae5465`、仓库CK-002、qty字符串2、price字符串66，与expected逐一一致；olderBulkCompleted/productResponseCompleted/warehouseResponseCompleted/formApplied均true，原四断言和后续业务执行完整。

原延迟选择器、手改价、旧批量/新粘贴、新批量取消旧粘贴、保存后脏标记、销售出库异步取价、委外取消、BOM错误/空/成功/逆序/并行两行等当前checks通过。requests仅记录批准的两个mock POST：sales-orders/draft与production/plans；blockedUnexpectedWrites=[]。不是mockwrites0，也没有证据把这些mock写称为真实业务落库。

mockGateCleanup.beforeClose/afterClose均空对象与成功路径逐个清空完成gate引用一致；不机械要求末尾仍保存warehouse对象。三body完成/实际四值/完整原断言/browserClosed共同证明该成功路径。异常取证分支本轮未触发，不因本轮成功便声称每种异常采集都已真实演练；其静态/离线适用性承接原审查。

## 6. 独立成功图复核

图片`verification/playwright/a186-selector-bom-005840ae5465.png`，1803×960、118144字节，SHA `5679258c41f9250899c1e570723602c38df8a5b77d55031ff8a81d49fb93b8bf`。归档副本与原图字节一致，runShort与本run一致。

独立视觉检查确认画面是生产计划草稿、“有未保存改动”、自发计划；两行物料A/B及对应BOM A/B可区分，版本V1，完工仓库CK-001/CK-003、车间SCBM-001、数量各1；关键字段清晰，无弹窗遮挡、叠字或可见错误。长物料名称/BOM编码在列内截断，因此图不用于核验完整编码。此图不是CK-002/2/66竞争截图，不能替代pasteRace实际值，也不单独证明后台保存或整项PASS。这一限制与root报告草稿已表述一致，无本包新增视觉阻断。

## 7. 历史与归档草稿边界

- targeted-01原exit1、scriptsExecuted0/notExecuted2、currentParentResultPublished=false保持；不虚构业务执行或八收尾。
- targeted-02原ok=false、total1/expected2、badCount1/skipped1保持；新reverse空XID校验修正后的本轮PASS不改旧businessPass=false、原错误或主包最早超时根因未知结论。
- 已核对root草稿`docs/验收报告/验收报告-A219-R2-采购回归异步屏障与失败证据-20261005.md`：正确区分两项新PASS、本包待治理提交、主包未full/A210待验收；成功图没有错标为四值截图。
- 归档A186结果/图、既有A186离线和两份审查副本与来源一致；A172归档result-summary主要业务/来源字段与当前原文逐字段一致，sourceResultSha匹配、派发79/pending0一致。receipt中私有fence公开字段仅state/activeCount；本审查没有进行或代替最终全包敏感/完整性扫描。

root可纳入本终审报告后执行既定一次新证据扫描与文档治理、本地commit，并按正式合同恢复A219主包；不追加已通过项重跑，不提前标主包/full/A210完成。
