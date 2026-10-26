---
taskKind: governance
roadmapItemIds: []
roadmapGateId: null
taskId: A227-04
timeBudgetMinutes: unbounded
goalTokenBudget: unbounded
goalTokenAuthorization: user_authorized_20261026_a227_unbounded_tokens
maxCommits: 10
maxConcurrentSubagents: 2
maxTotalSubagents: unbounded
maxFullGateRuns: 0
outOfScopePolicy: record-and-stop
---
# A227-04 公共执行路径批量提速与实测

当前活动（以A227-04-D1独立提交成功为恢复条件），本包已提交第1/10检查点`b6f9a59e`。首批28类235例13.367秒全绿及清理独审PASS，直接复用依赖回执，不无改动重跑；全范围治理仍未完成。

前置输出隔离依赖A227-03-D1已提交34ffe5cd，通过原32例及输出/清理验收。公共读取诊断已淘汰：同一15452文件/542971327字节的baseline完全相同，原4次verify平均791.695ms、候选746.158ms，节省45.537ms（5.752%）；capture原首次2135ms与后续788ms有缓存顺序偏差，不用于收益宣称。生产helper未修改。现有测试按批接入，不将3类与28类不同工作量比较提速。

用户指出十小时投入仍未完成一个完整测试改造，逐项重造无法推广到千余入口；本包依原总计划A227-04方向改为公共瓶颈与批量收益优先，保留全部现有和未来测试目标。A227-03未完成，挂起其深度平台扩建，不把其剩余计时/写后取消义务删除或称验收通过，也不再以它作为全部分类治理的前置。

## 当前基线与保全

基线8c5ae95368d9004b65cbac2e8607dc3a2306247b。阶段九14个未验收文件已在限定pathspec Git stash `4a17575ee4c9a6bf107a430435971c9c5a0f394f` 保全，逐文件SHA与保存前相同，工作区恢复HEAD字节且干净；未新增主线提交、未删除原run证据。该stash未测试，禁止直接作为已验收实现消费。A227-03保持9/10提交，已有A86单次内部观察186.285→146.195秒仅证明试点路径收益，不能证明立项前旧体系或全项目提速。原服务/数据保持，当前无活动A227-03租约。

## 预算、范围与停止规则

墙钟和Goal tokens沿用户授权unbounded，但执行方式以每次可验证的批量收益约束；最多10次本地提交、2个并发子代理、累计子代理unbounded、full0。只激活本包；Root唯一写docs/config和最终公共接线，子代理第一阶段只读。每轮候选先冻结准确文件、受影响集合、同口径旧新命令及各一次采样，单次代表性结果不冒称稳定分位数。没有实际批量收益，不以新增规则/守卫/合同/文档数量充抵交付。每包10提交、原数据/安全/发布边界保持；不push、不部署。

第一阶段仅有界读当前测试登记、CI/package命令、公共runner及已有运行回执，按真实共享执行路径找覆盖最大的1–2个重复执行/构建/环境/等待瓶颈。不能执行未知入口来探用途，不重读全部历史报告。仅允许修改本包/总计划/09/12的任务切换记录；实现路径与实测集合确认后补充冻结再写生产代码。

明确不做：继续A86专用FD/取消/身份平台建设、重造通用验证框架、删除业务/安全/tenant/事务/清理断言、抬高timeout、读取或修改原业务数据、启停原服务、全量ERP smoke/area/full、历史清理或改写、A225、隐式下载。

## 交付与全范围义务

1. 当前清单按共享执行路径/适用条件归组，覆盖未解决入口而非逐项重造，重复入口不能误算独立工作量；分类和来源真相继续用现有三份config及测试时间登记。
2. 至少一个公共改动以同批、同断言和相同工作量的真实旧新执行证明净节省，明确覆盖哪些入口、所需环境和未覆盖边界；证明不能仅来自列表条数或理论省时。
3. 改动对应的一批测试业务与清理通过，新增/修改入口继续受登记、时间预算及来源规则约束。真实运行只用一个本任务根（或明确复用已证明runner根的理由），先登记后创建、准确清理、独审。
4. 分别报告批量总耗时、首次有效反馈、准备/构建/执行/恢复/清理/落盘边界，测不到的如实列未测，不把受限边界回执升级为可信measurement。
5. 本包只接纳实测覆盖范围；全部现有测试未闭合、未来准入/可信计时仍有缺口时，全Goal继续活动。A227-03余项作为明确未完成义务保留，按是否影响批量落地再安排。

## 第一轮只读核对结论

两路只读核对已结束，未运行测试、启停服务或创建测试资源。当前1030条登记对应1029个路径、878个源码摘要，含历史工具与多层入口，不能按1030个独立测试逐一重造；相同摘要也不构成删减断言或登记的依据。当前CI前后端各构建/执行一次，smoke与area选择已有去重，未找到可直接消除的大量重复CI执行。登记扫描和公共静态解析的既有总耗时仅约2秒，不作为主要提速交付。最近现有fast批次32/32、总8.359秒；不能拿已经修复的64.175秒历史记录充当本包旧基线。

公共执行期来源复核、Maven构建/JVM准备仍是待测候选，尚无已验证的批量净收益。不得将覆盖172个入口的潜力表述为172个测试已提速，不得人为拆分本来批量执行的旧命令来制造收益。下一次实施前必须冻结一个真实使用批次、完整断言集合和同口径旧新命令；先证明净收益，再决定推广。当前本包仅完成路线切换和有界核对，生产代码改动为零，实测提速交付为零，不以这些文档计作性能收益。

## 公共读取候选的有界诊断

先只读实测`regression-execution-integrity.mjs`：原实现与内存候选读取同一未改动工作区，分别capture一次并对同一baseline按ABBA顺序各完整verify四次。候选仅将每文件读缓冲改成每次capture/verify私有1MiB缓冲复用；所有文件、完整字节、Git/元数据/上限/EOF检查和检查点保持。命令以Node标准输入执行、模块只在内存载入，不落临时脚本、不创建持久资源、不调用业务或服务；逐次输出耗时及同一rootDigest，核对baseline完全相同。此诊断只决定是否值得修改公共helper，不能作为业务批次或全部测试已达标的证据。无明显收益即淘汰，不新增框架。Root为唯一写入人；两路子代理仅核后端批次和候选语义/受影响合同。

## 第一批现有JUnit接入冻结

依赖已独立提交`34ffe5cd`，恢复本包，0/10提交、full0。当前批次目的为一次证明一批原测试可以在合理时间执行，不宣称比旧3类同工作量提速，也不替代本包尚未取得的公共净节省证据。Root唯一写`config/regression-manifest.json`的fast选择/关联说明/执行截止、`scripts/helpers/regression-full-preparation.mjs`的新增准确manifest摘要、`config/test-execution-policy.json`的BillLifecycle纯mock分类更正及本包/09/12/使用说明。原smoke/area/full、其它层、所有测试体及断言保持。fast总耗时观察目标沿rule的60000ms，子进程受控收尾截止由300000收紧至180000ms（不是总墙钟硬保证）。

准确28类：CashTransferControllerPermissionTest、InventoryDirectWriteBoundaryIntegrationTest、ProductAttachmentControllerTest、MasterDataImportWorkbookServiceTest、MaterialReturnControllerIntegrationTest、MaterialScrapControllerIntegrationTest、PurchaseReturnReplenishmentPermissionTest、ReportQueryParserPlannerTest、ReportQuerySpecRegistryTest、SalesReturnControllerIntegrationTest、DocumentActionPermissionIntegrationTest、DocumentSourceProjectionTest、PostingPipelineTest、TaxAmountCalculatorTest、BillLifecyclePermissionIntegrationTest、BomListPermissionTest、ListFilterPresetAuthorizationIntegrationTest、ListStubControllerTest、SystemHealthControllerTest、AccountSetInventoryActivationPermissionTest、DocumentListActionPermissionTest、ListQueryContractRegistryTest、ListQueryServiceTest、SnapshotPagingListQueryAdapterTest、PublicSessionEndpointPolicyTest、SessionAuthenticationAuthorizationManagerTest、WriteAccessPolicyContractTest、WriteEndpointAuthorizationIntegrationTest。共有133个测试方法声明，参数展开后的实际数以JUnit为准；源码核对为纯对象/Mockito/进程内MockMvc，未发现真实DB/Redis/监听/子进程，现有线程上下文清理保持。

定向验证：`node scripts/layered-regression-six-fixes-contract.mjs --only 1`一次检查当前准确manifest兼容及全部原变异拒绝；`node scripts/run-regression-tier.mjs fast`一次运行28类，记录JUnit逐例结果、内部阶段及外层命令起止、原backend/target前后快照和准确清理。另只读manifest/list/登记检查。复用现有runner各自一处`verification/runs/A226/<UUID>/`意图/身份/清理机制，理由为不扩资源平台、该机制刚经独审；不造通用测量框架、不启动Docker或任何原服务。成功只接纳此批实测，可信计时发布和其他所有测试继续未完成。

## 第一批实测检查点：耗时已观察，业务未通过

本包第1/10本地检查点提交只接纳接线及失败证据，不表示业务验收通过。28类/133个不同测试方法/参数展开234例全部执行，233 PASS、1 FAIL、0 SKIP。run`1926bb0a-f49b-47fb-ac4a-82b55d0c041d`内部总14324ms（Maven12803、清理1238），外层Node命令至退出14780.160042ms；原target1175项身份/元数据/内容快照前后相同，SHA仍为`01b40091100fffd2216b07310b87611493e4aa016cb3311cc1497b3b29160ced`。仅为该工作量的一次实际耗时，不能把FAIL记为时间治理整体验收或可信measured。

首错`PurchaseReturnReplenishmentPermissionTest.detailPreviewAndReviewRequirePurchaseReturnPermissionBeforeServiceOrLock`第46行AssertionError。独审定位既有夹具漂移：A220提交fd985f82将控制器改为READ/READ/AUDIT文档权限，但测试仍注入默认不校验的mock policy；该源码不是本次diff改动。按规则拆[A227-04-D1独立依赖](a227-04-d1-purchase-permission-fixture.md)，不删除/跳过该类、不改生产权限、不猜未保留的实际HTTP状态。

代码独审PASS；兼容合同仅case1 run`6e93da9e-823f-4a47-b45c-cb1928bd37c9` PASS，旧投影及原变异拒绝保持；fast/full只读列表及1030项登记通过。两run资源独审PASS：fast1084项和case1的1项删除准确，任务生成物、PID/PGID/句柄及lease闭合，561来源一致。fast result SHA`caf8779460bafa81862442fc75f8edc379b8ade5e984053931739c5b1ed9df48`，case1 result SHA`5565519e76f6db5b1b5d5d2023c538f3a87ce8d5d9a59ecccec4ad1ca21dc567`。保留原失败回执；现有全量及未来准入、计时义务不变，full/push/部署0。

## 首批接纳：28类235例可在公共fast入口运行

A227-04-D1仅修既有权限夹具并补一项只读负例，原234案例全保留。最终run`32bf098b-e8bd-4981-807f-2e54e95b6199`的28类235/235、0跳过，外层13.367秒，内部12.901秒（Maven构建/执行11.429、清理1.230），低于本批60秒观察目标。原target1175项不变，1084项精确删除及来源/进程/租约/句柄独审PASS，详细摘要和边界见[依赖验收](a227-04-d1-purchase-permission-fixture.md)。本包复用该实测，不另重跑；前次233/234失败不覆盖。

这一交付是现有测试批量可用及时间证据，不是旧同工作量提速比例。登记仍1030项、966未测/64未决/0可信measured；完整公共计时发布、其余现有测试、未来准入执行及公共净节省证明继续未完成。下一步有界核余下11个当前rule分类的Java类（架构、附件验证、导出/备份、密码与回归控制等资源边界），选择能复用同一公共路径的下一批；不逐项重造平台。A227-03剩余义务、原历史恢复未证及2236历史文档缺链保持。
