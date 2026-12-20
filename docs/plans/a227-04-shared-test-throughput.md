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
status: closed
closureReason: user_stopped
completion: incomplete
closedAt: 2026-10-29
automaticContinuation: false
---

> 2026-10-29 用户终止 A227。总目标及 03、04 均关闭且未完成，以下活动和续行安排仅作历史记录。保留原失败、未测项与资源边界，不自动续跑。见[交接清单](../09-交接清单.md#历史边界)。
# A227-04 公共执行路径批量提速与实测

当前活动但停止继续实现、等待范围决定。已提交父包第2/10检查点`564ee0d6`；第二批39类297例14.182秒全绿。第三批10类74例18.729秒，67通过、7失败，清理独审PASS；4类既有原因触发范围外停止规则。本次仅保留失败检查点，以本地提交成功计父包第3/10，不称数据库批次验收通过。全范围治理仍未完成。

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

## 第二批冻结：剩余11个当前Java规则类

基线95b247ea、工作区干净，父包1/10提交、full0。源码只读核实ArchitectureTest、ProductAttachmentValidatorTest、ReportQueryControllerTest、ReportExportArtifactTest、ReportExportCleanupManagerTest、BackupLocationServiceTest、PasswordHashServiceTest、RegressionActiveRequestTrackerTest、RegressionRequestCompletionFilterTest、RegressionSharedAdminLoginGuardTest、RegressionOwnedRuntimeContextTest共62个普通方法可共用现有fast；旧28类235例保持，预期39类297例，真实数仍以JUnit回执为准。文件/链接/权限探针限制在JUnit的本轮tmp，executor和appender有现存关闭，模拟PID/端口不启动服务；不改测试体、生产业务或密码强度。

PasswordHashServiceTest会启动Node子进程，正常路径等待退出，异常路径沿现有进程组关闭/准确清理；其实际执行的`password-hash.mjs`只用内存同步PBKDF2，需加入已有`captureLayerSourceBinding`固定文件列表。已用backend cwd及现有PATH只读核当前Node解析到与主进程相同的`/opt/homebrew/Cellar/node/26.5.1/bin/node`。不新增runner或跳过跨语言格式断言。

Root唯一写manifest fast的11个追加类/关联及覆盖说明、`layered-regression-inputs.mjs`该准确来源绑定、`regression-full-preparation.mjs`新manifest精确摘要、使用说明与当前记录；其他入口/层、完整来源/断言、60秒观察目标及180秒子进程截止保持。门禁冻结为six-fixes `--only 1,3`一次（准确清单及来源集合变更拒绝）、新fast39一次、只读登记/列表检查。继续复用已验收A226每命令一个UUID根；原target全部路径/身份/内容快照前后核对、无外部服务、准确资源独审。当前Maven构建/执行合计边界明确保留，未接完整计时发布前不修改可信measured状态。新增资源相关旧失败单独记录，不删断言换通过。

第二批首轮run`400db305-ab88-400b-9a20-6a693e7bb962`真实39类196方法297例，296PASS/1FAIL/0SKIP；原235例全保留，新增62例执行。内部14954ms、外层15388.45575ms，唯一ArchitectureTest:19失败；1106项删除、562来源/密码helper、Node/JVM进程组/线程/租约/句柄独审PASS，原target1175项不变。sixfix run`71394a41-f760-4080-8360-dcf4d0fd28c7`仅1/3组通过、5项删除准确。结果SHA分别`e4996cf281ae4aeabb41c74c807e7ee2b365ecddff17b949b9bccf21b1b310da`与`39e4f96eaf866a7ca04ff46fa259dd1690893f79d8a14ebb03ad25e06e3d23b6`，失败不覆盖。

当前接入diff的兼容修复冻结：本轮新增ArchitectureTest沿隔离路径执行后，缓存ArchUnit1.4.2字节码证明DoNotIncludeTests只识别`target/test-classes`、Gradle测试路径和`out/test`，当前`build/test-classes`误纳入所有编译测试类；没有证据把它判为既有业务架构违规。仅将`run-layered-regression.mjs`本轮资源名build改为target并刷新入口policy SHA，使新接入路径保留Maven常规后缀；构建参数、JUnit读取、封存/清理均跟随同一资源对象。ArchitectureTest及所有测试体/规则保持，原backend/target不动。一次补验同一fast39确认本次接入修正和完整覆盖，不重跑已通过的纯合同；独立核原输出、准确清理及来源。后续新run生成物路径为`verification/runs/A226/<UUID>/target/`，旧run回执不改。

## 第二批验收：当前39个Java rule类全部接入fast

补验run`93c73ef3-6d02-4ac8-aefa-3079c1b5af5a`：39类196方法297/297、0跳过，案例多重集合与前轮完全相同，Architecture及跨语言密码格式均PASS；本阶段测试体无改动。外层命令14182.217625ms，内部13730ms（Maven构建/执行12381、清理1129）；仍为热依赖/新构建的一次样本，低于60秒观察目标，不宣称稳定分位数或完整可信分阶段发布。

代码/范围独审及资源独审PASS：任务target/test-classes正确登记，1106项封存/能力/删除逐项一致且全缺失，含`target/target/generated-spring-modulith/javadoc.json`；准确PID/PGID、Node/JVM、租约与句柄闭合，原target1175项快照SHA保持。562来源摘要`30bff3e7b27cb44a146e550b03ead3e562f9fba0fc9731e5e22d3f5e8958a866`、manifest及runner登记匹配，result SHA`bf5d7bba8c0cc0632b79f7519ed73d8e0fd98391b7065c104239ebeb48eabaae`。首次失败不掩盖，其他既有/未来测试义务继续，full/push/部署0。

下一批只读已选出10个普通@Transactional数据库整类，可共用专属PG和约两个Spring上下文；需要新增明确db:transactional映射并一次实测，不能把现有CI的单次Maven谎称逐类执行。真实Redis、固定数据库URL、并发/非事务及逐例新账套类别另保留，未执行即未验收。

## 第三批冻结：事务数据库整类批次

第二批已独立提交564ee0d6，本包2/10、full0。新增`db:transactional`，准确10类为CoreBusinessFastIntegrationTest、A210PurchaseCapabilityIntegrationTest、A210SalesCapabilityIntegrationTest、ListFilterPresetCreatorIntegrationTest、SalesReturnFinanceAppServiceIntegrationTest、A209MasterMaintenanceIntegrationTest、MasterDataCreateServiceIntegrationTest、PurchaseOrderRemarkIntegrationTest、ProductCandidatePaginationIntegrationTest、TenantContextInterceptorTest，静态期望74案例；均普通SpringBootTest+Transactional，无DirtiesContext/额外profile/NOT_SUPPORTED/条件跳过或真实Redis，前4类共享session mock、后6类无mock，预计两种Spring上下文。原事务、权限和清理断言全保留；事务内测试不冒称提交/并发/真实浏览器等价。

Root唯一写manifest新层、validator显式层名单、preparation准确manifest摘要、对应登记SHA、guide/任务记录；runner/PG helper/测试体不改。子进程截止沿database的600000ms，不增加现有类预算；总180秒为本批观察目标，不冒称已全程强制。一次既有`node scripts/run-regression-tier.mjs db:transactional`使用一个新专属PG（已有镜像、动态loopback、tmpfs）及本轮target/tmp/private；原PG/Redis身份/运行状态前后保持，不启动/重启原服务、不访问原业务数据、不下载。Docker当前已可用（29.5.3），沿既有授权，不需再启动。沿A226先登记后创建、关闭及准确清理、目标输出前后快照和资源独审。

同时修复本包早先扩大fast引入的历史兼容测试夹具问题：`a227-layer-manifest-compatibility.test.mjs`不能再从不断扩大的current仅删除db:a86来伪造旧A226。以已核e4097b7c的准确旧layers（完整manifest SHA4354b007…3dbe04）构造固定历史夹具，保留原当前/历史兼容及所有变异拒绝断言，补新db层篡改拒绝。该修复归当前manifest接入diff，不放宽生产兼容检查。门禁为这一个纯测试文件一次、只读列表/登记检查、一次真实DB批次；不重复成功fast或原六修门禁。失败保留首错、清理单独验收；既有业务问题另记独立任务，不顺修生产业务。

## 第三批失败检查点与范围停止

run `c044e7ee-386e-4643-96ef-73714cab20cf` 执行10类、45个不同方法、74案例，67 PASS、7 FAIL、0 SKIP。外层命令18728.93125ms；内部18285ms，其中专属PG准备2080、Maven构建/执行14429、清理1512。外层不包含原输出快照及独审尾程，构建与执行未分别计时；这是一次实际运行观察，不是可信全阶段measurement，也不是通过验收。原测试体与生产业务代码均未改动，失败回执保留。

兼容纯测试一次2/2通过（50.588542ms），db:transactional列表10类、原full列表172及1030项登记检查通过；登记仍966未测、64未决、0可信measured。代码独审通过。资源独审另行PASS：1049项准确删除回执逐项闭合，凭据及任务生成物移除，专属容器`5742deadc21d2f014ca0ecb12aee30206c5ec011601e8fff61dcf1a7af00fb49`已不存在，登记PID/PGID、租约和句柄关闭。原PG/Redis身份与状态保持；原backend/target的1175项前后快照相同，SHA `01b40091100fffd2216b07310b87611493e4aa016cb3311cc1497b3b29160ced`。独审不冒称重建了执行前快照。

最小结果证据：result SHA `b4a4fcdbeb17745a2a8b5d8e99ed2c77dd1bde37846cda7a7323ba40b09c0b1f`；resources SHA `5b4fada9ab94a77259d46019b9bdb9ccf4393bebfebd7ed41c36394c63526c42`；deletion SHA `b6bc9af68d016c28857c1fef808bea01be8da4e34b3b0d0b486c50314f2ab53b`。562项来源摘要`a3cd127b71b5fe3eda545d1c1a9b21667394eb55221166da4d0b091d53f7d4e3`，本批manifest SHA `a8f326f3ce06bd43b262f1a5d82ace51695b1c7bdb1ccf69f0f1c886d70b32e2`。

只读源码复核及独审将7个失败归为以下4项独立既有问题；无共享批次顺序污染证据。以下仅为独立待处理项，尚未激活或实现；恢复后仍需逐项冻结任务预算、文件与验收，不在父包顺修。

| 待处理项 | 已有证据与失败数 | 最小候选范围 |
| --- | --- | --- |
| A227-04-D2 商品能力夹具 | Core两例商品没有is_sale，触发ProductSnapshotService能力检查；PurchaseOrderRemark一例找不到is_purchase商品，共3例 | 仅补测试自身事务内的商品能力夹具，保留生产能力校验及断言，不改全局种子 |
| A227-04-D3 tenant夹具 | Core预留/过账两例的TenantContext未带databaseName，激活服务按已登记数据库身份拒绝，共2例 | 仅使夹具携带真实已登记数据库字段，tenant生产守卫保持 |
| A227-04-D4 来源选择器合同 | Core在途详情12已通过，来源选择器在途字段断言失败；A220投影白名单不含stockInTransit，共1例 | 先核已有业务/权限决策；不直接扩白名单或删除断言，若存在业务取舍另行确认 |
| A227-04-D5 价格输入夹具 | A209将合法十进制字符串9.9作为非法输入；当前解析器明确接受合法数字字符串，共1例 | 核对并修测试负例，保留非法输入时价格/引用更新原子性，补合法字符串正例，不改生产解析器 |

AGENTS.md范围外规则仍生效：达到3个范围外失败须停止继续实现并等待决定；本批已有4类。已取消的token和提交70%停等不覆盖该规则，A207—A224的历史豁免不自动扩大至A227。现在只归档现有接线/失败/清理证据，不再实现或补跑；父包full/push/部署0。用户待决定是否允许A227将必要既有问题独立拆包后连续处理；每包10提交、业务/安全/原数据及发布边界保持。
