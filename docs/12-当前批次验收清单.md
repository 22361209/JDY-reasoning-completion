---
taskKind: governance
roadmapItemIds: []
roadmapGateId: null
taskState: in_progress
taskId: A220
title: 读取、录单、审核岗位权限
timeBudgetMinutes: unbounded
goalTokenBudget: unbounded
goalTokenAuthorization: user_authorized_20261003_unbounded_tokens_agents
maxCommits: 11
commitThresholdPolicy: report-without-stop
commitThresholdAuthorization: user_authorized_20261006_commit_threshold_continuation
maxConcurrentSubagents: 3
maxTotalSubagents: unbounded
maxFullGateRuns: 4
fullGateAuthorization: user_authorized_20261007_a220_fourth_full
firstFullGateRunId: feed1155f5d743b3abf9b5a45310daaa
firstFullGateExecutedScripts: 51
firstFullGateSummarySha256: 7b82a931684d8e0495344fffd88c5d912447efc389504b1806829ac1f41fa038
secondFullGateRepairScope: a223-r1-r2-r3-a58-owned-user-and-reset-response
secondFullGateNonRepeat: no_third_full_without_new_authorization
outOfScopePolicy: record-and-package
outOfScopeAuthorization: user_authorized_20261003_out_of_scope_continuation
secondFullGateAuthorization: user_authorized_20261007_a220_second_full
secondFullGateRunId: 5c16e44b2f09466f99f10de69cb26e61
secondFullGateExecutedScripts: 98
secondFullGateSummarySha256: 8c414b227b7c2e2ebca1539c9f998fad5bf86bf344b4900c37b1c5e4af566d1d
thirdFullGateRepairScope: a220-r12-a112-owned-fixture-and-response
thirdFullGateNonRepeat: no_fourth_full_without_new_authorization
fullGateRunsUsedBefore: 3
fullGateTotalScripts: 172
fullGateCommand: node scripts/run-regression-tier.mjs full
commitBudgetAuthorization: user_authorized_20261007_a220_terminal_commit_11
thirdFullGateAuthorization: user_authorized_20261007_a220_third_full
thirdFullGateRunId: fc122319306d4a38a772893b066425ed
thirdFullGateExecutedScripts: 101
thirdFullGateSummarySha256: e19efb147f2273fdff3f2890f1cbc1c2eb277f0080c787c4186b928244c50db9
fourthFullGateRepairScope: a220-r14-a115-owned-column-contract
fourthFullGateRepairCommit: d510a7b7258c17646e317f6047ab567f2d1af0f3
fourthFullGateRepairSourceSha256: dc5e2266625ca24cc23ecc967b58bf1c74346a5ba8f05cfb80d16b5b720c49ca
fourthFullGateNonRepeat: no_fifth_full_without_new_authorization
extraTerminalCommitNonRepeat: no_twelfth_main_commit_without_new_authorization
mainCommitsUsedBefore: 10
mainExtraCommitPurpose: terminal_acceptance_or_failure_checkpoint_only
---

# A220 读取、录单、审核岗位权限

## 当前状态

**唯一活动A220「读取、录单、审核岗位权限」恢复**。第四完整172项full及第11终态保存已获本会话“确认追加”授权。R14专项d510a7b7、第2纯治理关闭；R15精确预算7a99bf78验收关闭。主必要97/97、已提交10/11、已用full3/4，第四尚未运行；第11只实际验收或失败检查点。原三FAIL/18包12/18保持，A210及A221—A224待验收，不push不上线。 [实际授权](plans/erp-remediation-20261007-fourth-full-authorization.md)。

## 本次第四轮精确合同

taskId=A220
maxFullGateRuns=4
maxCommits=11
fullGateAuthorization=user_authorized_20261007_a220_fourth_full
commitBudgetAuthorization=user_authorized_20261007_a220_terminal_commit_11
firstFullGateRunId=feed1155f5d743b3abf9b5a45310daaa
firstFullGateExecutedScripts=51
firstFullGateSummarySha256=7b82a931684d8e0495344fffd88c5d912447efc389504b1806829ac1f41fa038
secondFullGateAuthorization=user_authorized_20261007_a220_second_full
secondFullGateRunId=5c16e44b2f09466f99f10de69cb26e61
secondFullGateExecutedScripts=98
secondFullGateSummarySha256=8c414b227b7c2e2ebca1539c9f998fad5bf86bf344b4900c37b1c5e4af566d1d
thirdFullGateAuthorization=user_authorized_20261007_a220_third_full
thirdFullGateRunId=fc122319306d4a38a772893b066425ed
thirdFullGateExecutedScripts=101
thirdFullGateSummarySha256=e19efb147f2273fdff3f2890f1cbc1c2eb277f0080c787c4186b928244c50db9
fourthFullGateRepairScope=a220-r14-a115-owned-column-contract
fourthFullGateRepairCommit=d510a7b7258c17646e317f6047ab567f2d1af0f3
fourthFullGateRepairSourceSha256=dc5e2266625ca24cc23ecc967b58bf1c74346a5ba8f05cfb80d16b5b720c49ca
fourthFullGateNonRepeat=no_fifth_full_without_new_authorization
extraTerminalCommitNonRepeat=no_twelfth_main_commit_without_new_authorization
mainCommitsUsedBefore=10
mainExtraCommitPurpose=terminal_acceptance_or_failure_checkpoint_only
fullGateRunsUsedBefore=3
fullGateTotalScripts=172
fullGateCommand=node scripts/run-regression-tier.mjs full

## 第四轮来源、职责和停止条件

R14本次纯治理只写当前docs09/12/总表、R14关闭计划/归档和R15已保存后的状态标签；不改任何产品/源码/config/旧报告。R15此前156与当前45/299治理及11复制7引用归档检查已一次通过，不重复直接门禁。R14本次第2/10，full0/0，主第11仍未消费。

第四full须从新干净HEAD冻结当前源码/原manifest172/旧必要97适用性与全部原三父、R14/R15修复证据，两个既有只读代理分别精确包装器和具体计划独立审查后，再新鲜核对真实监听PID/cwd/lstart/fingerprint、原8容器11卷及canonical不存在。固定node scripts/run-regression-tier.mjs full，无selector/continue/自动重试；父启动即消耗第四，无第五和主第12直接授权不再运行/提交。新的业务取舍/原数据破坏/发布仍需相应授权，累计失败数量不阻断必要依赖分包，其他安全守卫保持。

根为源码/docs/config/Git/DB/运行唯一写者；复用既有只读代理不新增。运行preflight至真实终态期间不手工写tracked/verification，进度只/tmp/commentary。实际父十项与每个失败入口业务清理各自证明；未知close null/safe false先保留，再独立诊断，不借父十项称全库零。第四自己的A58/A112必须独立child绑定、动态锁基线和4/9新图；A220末项自己的run/token/endedAt/22来源、28岗位组合、46PNG/DOM、8列表CSV/8整单CSV/8真实PDF弹窗事实及完整自有清理独立验收，不造PDF文件或旧图。

只在全部172真实PASS及必要97适用、独立岗位/清理/来源终审齐全后最小更新F095追加新报告，保持A3和auditLog/automation未验证，不扩A4/其它feature/effective/manifest。第11实际本地保存后才记A220完成13/18，否则只失败检查点、原12/18。A210加载图等既有未完成义务及A224四链可见验收保持独立；成功后按A221→A222→A223→A210剩余→A224逐包，不提前激活。

## 第三轮及更早历史合同

以下历史状态只表示各自时点；第四当前成对授权及上限以以上新段为准，旧源/FAIL/close/安全补充不改。

**唯一活动A220第三全量失败检查点**。受测e0711b24、run fc122319306d4a38a772893b066425ed，实际36分21秒/exit1：100PASS/A115FAIL/71未执行，full3/3。父十项、本轮A58及A112自有业务清理独立接受；A115旧标题静态合同已独立诊断及另存安全补充，原close null/false及全量FAIL不改。主仍未验收，本检查点第10/10本地保存（保存前9），原18包12/18。下一步独立R14窄修，不自动第四full，不push上线。 [实际检查点](验收报告/验收报告-A220-第三全量失败与A115静态合同检查点-20261007.md)。

以下为第三full启动前历史快照。

**唯一活动A220「读取、录单、审核岗位权限」恢复**。用户本会话直接“确认”已批准第三次完整172项full累计2→3及R12第8纯治理交接。R12验收保存376371e3，第8本次仅记录授权/依赖退出和当前合同，保存后关闭；R13独立源码已0010efcc验收，57合同及治理通过。主A220必要97/97、9/10，已用2/3，第三尚未运行，最后第10次仍实际终态。原两full分别50PASS/A58FAIL/121未执行和97PASS/A112FAIL/74未执行保持，原18包12/18，A210及A221—A224待验收，不push不上线。 [实际授权](plans/erp-remediation-20261007-third-full-authorization.md)。

本次精确启动前合同逐行冻结：

taskId=A220
maxFullGateRuns=3
fullGateAuthorization=user_authorized_20261007_a220_third_full
firstFullGateRunId=feed1155f5d743b3abf9b5a45310daaa
firstFullGateExecutedScripts=51
firstFullGateSummarySha256=7b82a931684d8e0495344fffd88c5d912447efc389504b1806829ac1f41fa038
secondFullGateAuthorization=user_authorized_20261007_a220_second_full
secondFullGateRunId=5c16e44b2f09466f99f10de69cb26e61
secondFullGateExecutedScripts=98
secondFullGateSummarySha256=8c414b227b7c2e2ebca1539c9f998fad5bf86bf344b4900c37b1c5e4af566d1d
thirdFullGateRepairScope=a220-r12-a112-owned-fixture-and-response
thirdFullGateNonRepeat=no_fourth_full_without_new_authorization
fullGateRunsUsedBefore=2
fullGateTotalScripts=172
fullGateCommand=node scripts/run-regression-tier.mjs full

fullGateRunsUsedBefore=2只表示本次启动前冻结的已用量；第三次实际启动后如实记录累计已用3，不能据此再启动。旧secondFullGateNonRepeat条件已由新直接授权满足，仍保留首/第二来源和第三无第四次合同。

root为全部源码/docs/config/Git/DB/运行唯一写者；现有两个代理只读，无新增代理。新鲜PID/cwd/应用指纹与原8容器11卷须由新计划/包装器实核，不复用已停止的第二full监听PID。A112第三full须绑定其本次独立child的原锁count/hash、确证恢复、58自有/8预留/actor/105和9图，不能把旧专项37锁当新full基线；未知失败入口不借父十项宣称业务全零。完整来源和readiness审查后恰好一次full；不重跑未变78/PG13或旧区域。

以下为第二full启动前历史合同与状态；两次实际FAIL、R12恢复/修复与本次新授权已按以上接续，以下不能作为当前运行状态。

2026-10-07最新状态：唯一活动A220；必要97/97、提交9/10、标准full已用1/2。用户“批准”已呈现的两项推荐确认，`user_authorized_20261007_a220_second_full`准许恰好追加一次原有序172项最终标准full。R1/R2/R3独立验收及实际A58完整13断言4图/重置200/新密码登录/普通身份精确清理已完成；R1第6验收提交463a91bb，第7纯治理交接恢复本包。旧full原FAIL保留，本次尚未运行，不称A220完成，原18包12/18。A221待办口径按`user_authorized_20261007_a221_actionable_todo`已确认，尚不激活。

本次固定 `node scripts/run-regression-tier.mjs full`，无--only、无continue-on-failure、不跳过先前PASS；父进程启动即消耗第2次，失败也不自动重试。首轮runId=feed1155f5d743b3abf9b5a45310daaa、executed=51、SHA-256=7b82a931684d8e0495344fffd88c5d912447efc389504b1806829ac1f41fa038；repairScope=a223-r1-r2-r3-a58-owned-user-and-reset-response；secondFullGateNonRepeat=no_third_full_without_new_authorization。额外授权只承接上述窄修复，不反推旧失败全部因果，不变更业务/安全验收。

root是repo/docs/config/Git/DB/运行唯一写入负责人；现有两review代理只读，不新增代理。第10次提交只保存实际最终验收或失败检查点，业务源码不再变更；full全部终态清理前不手工改tracked/verification。墙钟/Goal/累计代理/压缩不限沿user_authorized_20261003_unbounded_tokens_agents和user_authorized_20261003_unbounded_compactions；3范围外停止取消沿user_authorized_20261003_out_of_scope_continuation，提交70%报告继续沿user_authorized_20261006_commit_threshold_continuation，每包10提交及无第三full保持。详情见[实际授权](plans/erp-remediation-20261007-authorization.md)。

以下为首轮冻结合同和历史进度，只保留历史事实；当时未授权第二full及残留待恢复的状态已由以上新授权、R1真实恢复与独立验收接续，不改写旧报告。

2026-10-06最新检查点：必要97/97；唯一全量run feed1155f5d743b3abf9b5a45310daaa实际50PASS/A58 FAIL/121未执行，full1/1。十项父级收尾通过但自建用户仍待精确恢复，不称零业务残留。当前已8/10提交，本检查点计划第9/10；A220未验收，原18包12/18。独立依赖A223-R1负责用户管理验证身份与阶段诊断，额外full未授权。以下为先前冻结合同。

2026-10-06恢复：用户明确“取消这个阈值继续执行”，以`user_authorized_20261006_commit_threshold_continuation`取消本轮提交达到70%的停等确认。主A220检查点`9f44dc73`已保存第7/10次提交，必要95/97、full0/1；本次只记录授权与新验收冻结顺序，计划第8/10本地提交后保持干净来源。原系统批08 FAIL、静态修复review及已承接95的边界不变。新plan10只执行失败的`a119-full-isolation-regression.mjs`及未执行`a140-employee-financial-account-regression.mjs`，其后必要97/直接证据和独立review齐全才运行最终172项full一次。每包10提交上限与原业务/数据/发布边界保持；以下70%停等记录为当时状态，不再阻断本轮。

2026-10-06 plan09续验：A217/A218、生命周期2、打印2及账套切换1已通过独立审查，必要95/97。系统批08父`9661f4ec33a443948d990ed06eec8ab7`保持1PASS/1FAIL/1未执行，十项收尾通过；失败隔离入口实际34测试、2断言失败，A140未执行。两处旧断言分别要求生产领料用途预览返回完整任务上下文、发货通知来源返回未消费的库存字段，与本包已冻结最小投影不一致。root唯一补写`backend/src/test/java/com/jdy/erp/system/tenant/TenantProductionChainIsolationTest.java`和`TenantSalesChainIsolationTest.java`：任务上下文/两账套库存原等值断言改由完整详情验证，来源保留身份/剩余量并增加字段不泄露断言；不改生产代码、白名单、数量算法或清理规范，不删除既有生命周期守恒断言。修复独立review后仅补隔离入口及未执行A140，95项无变化不重跑；最终172项full仍0/1。当前主包提交6/10，第7次将触发70%提交预算报告，未经后续授权不继续实现或扩配额。

2026-10-06 续跑：主包第5/10提交为`4030eeec`。plan07的A151迁移已补验通过并独立review，必要83/97；随后05b父`54f527e6123248b59787db6ec8baaea4`为5PASS/A217 FAIL/A218未执行，十项收尾全通过，五项PASS独立审查已通过，合计必要88/97，剩余9。A217实际收到产品入库来源200/1行，任务10/已领8/完工4/可完工4均在，但缺`remainingProductQty`导致NaN不等于6。本包新增投影白名单遗漏，原查询仍计算该字段；已补该用途字段和精确合同，单测5/5及独立review通过，真实补验待执行；不扩大范围，不改业务数量算法或A217期望。冻结前检查点及历史失败保留，full仍0/1，整体12/18。

本次root唯一改动路径补充`backend/src/main/java/com/jdy/erp/shared/application/DocumentSourceProjection.java`及既有`DocumentSourceProjectionTest.java`。针对性5项单测已一次通过，字段范围和既有88项业务证据适用性独立审查完成；准备本地第6/10检查点，按新来源仅补失败A217与未执行A218及生命周期2/打印2/系统3，不重跑无变化PASS。最终full仍完整172一次。整个suite从preflight到清理结束均不手写`verification/`或tracked文件，进度用commentary和`/tmp`；原plan06在业务入口前被artifact保护拒绝的事实保留，不算A151业务执行。

以下为第5次提交前的冻结状态，当前进度以上段及后续新计划为准。

唯一活动主包A220，必要覆盖82/97、剩余15，full0/1。原18包完成12/18；A210仍待验收，A211—A219完成，A221—A224未激活。现有4/10主包提交，本次V131兼容修复与区域证据检查点计划为第5/10，不标主包完成。

plan05绑定39f51af5，原42承接加01e A202 1、02销售11、03采购9、04库存13、05生产首6，共82个不同入口。各父安全收尾和独立审查完成；05父3e10d9ac93144b92ba1d3d2a63905825仍为6PASS/A151迁移FAIL/7未执行。实际V131迁移成功，失败是本包未同步旧备份精确版本名单。helper及两直接合同已完成窄修，独立源码审查、离线22组、真实PG29项均通过；真实库/Redis/临时后端清理及原8容器/11卷/8080/5173保持。A151历史恢复/fresh仍待单独补验，不能用PG helper通过替代。

已承接82项均不调用本次helper；实际调用者为未通过的A151迁移及最终full-only的A141迁移，后者不能与已承接A141正式结算混同。来源适用性及原限制保留：A198旧固定图不算本轮图、A162六图仍加载中不关闭A210页面验收、A167迁移签名pending9未逐ID归因但资源已闭合；旧A153非当前fresh、旧A186/A199产物限制等不升级。

R10已验收5993b0de，R11已验收b1721b5a/41e05a8c；旧01d失败及最早退出原因未知保持。R5真实四业务岗位28组97断言、46PNG/DOM、8CSV/8打印及原后端/迁移/HTTP/前端证据按已核适用性承接，未改动不重跑。A115仅属最终full，不能提前称实际入口通过。

本次检查点见[报告](验收报告/验收报告-A220-V131备份兼容与区域验收检查点-20261006.md)及[逐项承接](验收报告/assets/A220/checkpoint-04/coverage.json)。提交后建立plan06绑定新HEAD/docs12与全部输入，仅补余15；旧plan05与FAIL原样保留，最终full仍一次完整172。

## 目标与冻结业务规则

JDY仅作为业务术语、常用权限交互与视觉基线参考；当前ERP的已确认业务规则、tenant/安全/生命周期优先，不因参考产品存在某功能扩大本包范围。

1. 采购/销售/仓库/简单生产分别允许只读、录单、审核；反审核及删除为独立显式动作。列表、详情、旧/通用CSV/打印、直链与恢复标签页同权，服务端先鉴权再读取或写入。隐藏菜单不能替代接口拒绝，未知类型/动作/用途不默认放行。
2. 读者只能查看现有可读数据；录单员新增/编辑草稿但不能审核；审核人可审核已有草稿而不必拥有录单权限；反审、红冲、删除独立，原状态/下游/数量约束继续相交。批量/行菜单/表单handler一致，撤权后原打开页面不能继续发未授权写请求。
3. 目标录单员能取得固定用途的必要来源投影，不强迫授予完整源单读权；完整源单详情、CSV/打印仍要求源读权。来源真实性、剩余量、必要价格/税默认值保持，不新增字段权限产品。
4. 旧有效授权一次等价迁移，不按角色名自动提权，不把旧audit永久当通配；新角色空授权，各动作可独立勾选，撤销后立即生效且不在启动/登录时补回。平台权限迁移不改业务tenant表、业务单据或原数据。
5. tenant继续独立隔离，拒绝操作不改库存余额/流水、来源累计或单据。能力注册、编辑锁、生命周期、输出支持集合分开，鉴权映射不得顺带新增业务动作。

## 权限码与动作合同

沿用13组：sales.order（报价/订单）、sales.out（通知/出库/退货）、purchase.order（申请/计划/订单）、purchase.in、purchase.return、production.task（计划/任务）、production.document（领料/退料/报废/产品入库及既有委外借用范围）、inventory.other_stock_in、inventory.other_stock_out、inventory.stock_transfer、inventory.stock_count、inventory.stock_count_gain、inventory.stock_count_loss。

每组保留.audit，新增.read/.create/.reverse/.delete；下文R/C/A/V/D分别表示五码。C用户文案为“录单（新增/编辑草稿）”。读需要R，写需要R加动作码；勾A不隐式勾C/V/D，UI明确读依赖。不存在的业务动作不会因组权限码出现而新增API。

| 现有入口/动作 | 必需权限与边界 |
| --- | --- |
| 列表/明细/别名/详情/源单追溯/既有CSV、HTML、PDF、打印 | 本单据R；鉴权早于服务调用，存在与不存在单号均不能旁路 |
| create/save/copy及编辑草稿、盘点基准录单读取/重盘preview与提交 | 本单据R+C；复制整单另需源R，保存不动账 |
| audit、材料报废stock-in、报价valid/invalid、close/unclose/freeze/unfreeze及行状态 | 本单据R+A；保留既有状态和过账规则，状态管理不授反审 |
| reverse、材料报废reverse-stock-in、现有red-reverse | 本单据R+V；红冲只生成原负数草稿，后续审核另需A |
| delete、既有草稿void | 本单据R+D；原密码/原因/下游/状态检查保持 |
| 普通push、任务issue/complete、领料push-product-in/push-material-scrap | 目标R+C；源页面展示本身另需源R，按真实来源只生成目标草稿 |
| 生产计划复合push-down | production.task的R+C限定真实计划用途，维持同时生成任务/采购申请草稿；不授通用采购录单或全量读取 |
| A219复核preview/详情摘要；replenishment-review | 前者purchase.return.R，后者R+A；可操作提示对应实际A，版本/token/原因/锁保持 |
| 编辑锁status/acquire/release/override | status=R；acquire=R且有任一该单据已有写动作；撤权后仍仅可释放本人锁；override保持独立码且不增加业务权限 |

receipt/payment等现有finance.settle语义保持，不扩财务产品。现有委外15条有效写入口同组收紧为C5/A5/V5（四push只造DRAFT归C），只读/普通列表CSV归production.document.R，现有2直接来源GET与4selector归同组R+C；不为委外注册新增生命周期/锁/通用单据输出/删除能力，3条退役surface写入口仍410，scrap未批准范围例外保持。此处只防共享audit残留旁路，不新增委外流程。

## 固定来源投影

| 现有固定listKey/对应旧selectable-lines或preview | 授权目标 |
| --- | --- |
| sales-quote-source-selector | sales.order.R+C |
| sales-order-source-selector / delivery-notice-source-selector / sales-out-return-source-selector | sales.out.R+C |
| purchase-requisition-source-selector | purchase.order.R+C |
| purchase-order-source-selector | purchase.in.R+C |
| purchase-in-source-selector及采购退货旧来源 | purchase.return.R+C |
| production-task-source-selector / product-in-task-source-selector / material-return-source-selector / material-scrap-source-selector及对应preview | production.document.R+C |

服务端固定用途，不能让客户端自报target/type换权。输出字段按实际消费者冻结白名单：真实来源UUID/单号/行号、物料/单位/仓库、必要往来/资格/精确剩余量和目标必须承接的价格/税默认字段；不输出无关源单头/累计/人员字段。搜索/筛选/排序受同一白名单限制，旧来源GET与新selector同权。selector通用CSV拒绝，完整源单导出走源R正式入口。供应商/客户/物料/仓库/价格等录单辅助lookup保留既有必要用途，专门资料维护、库存查看、期初、BOM和报表专门码保持。

## 迁移与能力边界

新增且仅新增V131权限迁移，旧迁移/checksum不改。仅当sys_role.enabled、sys_permission.enabled、sys_permission_catalog.enabled三者都为true且精确旧组.audit有效，才同组新增R/C/V/D。角色缺失/禁用、旧权限缺失/禁用、旧目录禁用均不补；ADMIN/WAREHOUSE/FINANCE/自定义角色使用同一实际有效性规则，不按名字恢复被撤权。预存新码/新目录明确禁用保持，冲突不覆盖用户已有选择；幂等，撤权后再migrate或登录不重授。新建角色仍空权限。

新增采购申请/计划/生产计划鉴权登记时，不改变原21类锁集合或通用生命周期/输出集合；委外使用已有production.document组的显式动作声明，不为授权便利扩能力。A124与BillLifecyclePermissionIntegrationTest原“所有权限类型等于锁/生命周期类型”合同改为明确能力子集，保留覆盖并增加不支持动作的拒绝检查，不能删断言造通过。

## 允许路径与唯一写入负责人

root独占共享策略DocumentPermissionPolicy、权限注解/拦截器及声明扫描、BillLifecycleController/DocumentLockController与锁能力集、通用输出、ListStubController及system/application/list授权/固定投影合同、V131、平台权限目录/角色服务必要小改、前端统一动作helper/catalog/App/DataListPage/useDocumentModule/metadata、共享测试、manifest/交付状态、docs/证据、Git及全部门禁/运行/清理。effective scope和历史迁移不得手改；F095只在真实验收后更新交付证据，不改变F096/F097。

后端模块代理在root明确接口和逐文件授权后，只写sales/purchase/inventory/production/outsourcing已指定controllers及必要用途投影/相应模块测试；不改共享策略、迁移、过账/数量/来源算法。前端模块代理在明确授权后，只写指定独立表单/composable/按钮及其直接合同，不写root共享文件、不复制权限映射。未收到明确写入分工的代理只读。独立复核代理只读；可复用已完成的准备材料，禁止重复全历史审查。一个文件只有一个写者，真实门禁运行期间冻结全部被测输入。

本次恢复root是全部源码/docs/config/Git和实际运行的唯一写入负责人；两代理仅做当前直接证据适用性及独立只读review，可写指定/tmp报告。运行期间冻结所有tracked文件，不运行第二套suite或修改数据库。

本次V131直接兼容窄修追加root唯一写入路径：`scripts/helpers/legacy-backup-material-return-compatibility.mjs`、`scripts/legacy-backup-material-return-contract.mjs`、`scripts/legacy-backup-material-return-pg-contract.mjs`。仅精确纳入V131脚本/checksum/source SHA及继承已审V129/V130两nullable metadata列边界；保留完整安装顺序、独立来源、恰缺退料两表、数据/身份/事务/回执约束，未知V132继续拒绝。不修改V131或旧迁移、不把兼容扩为任意未来版本、不改变备份业务能力。相关增量证据/报告/当前进度由root维护；旧已关闭报告保持。

## 验收与门禁

- 后端独立预期矩阵覆盖13组的空、R、R+C、R+A、R+V、R+D、全权及无R的单动作拒绝；真实注册HTTP覆盖范围内读/写/旧输出/别名/selector，无声明GET旁路按清单关闭，拒绝校验业务/库存/来源状态不变。不能从实现自动生成测试的正确答案。
- 真实迁移覆盖旧有效/缺失/三类禁用、内置与自定义角色、新空角色、预存新码禁用、撤权后不重补、全新库/升级/失败原子性，平台与业务tenant/备份保持。复用既有隔离PG/运行规范，不修改原业务库来测试。
- V131旧备份窄修只运行一次修后离线直接合同和一次现有独立PG直接合同（与其他suite串行），审查后新冻结来源再单独补验失败A151；保留原FAIL，不重复已过6项。负向覆盖未知版本/缺失倒序/校验和及两metadata形状拒绝，真实PG保留第二目标故障整事务回滚、重复回执及完整清理。共享helper受影响的既有证据逐项注明承接边界，新计划仅运行剩余15项；最终172项唯一full额度不变。
- 来源投影逐listKey和旧GET验证仅目标R+C可录单、无源R不能读整单或输出、字段及搜索/过滤/排序白名单、伪造用途拒绝；复合生产计划与现有委外动作不留下audit通配旁路。锁验证读者不抢写锁、审核人可取得操作锁、撤权本人release、override不提权。
- 前端真实session响应式合同覆盖各动作与既有状态交集、直接handler拒绝、撤权后已开tab/批量动作/在途上下文；角色矩阵勾R+A不克隆C/V/D。真实页面用本run自有角色/用户/单据/账套，四业务各覆盖R、R+C、R+A、R+V、R+D及空/管理员对照；关键变化截图、CSV/打印和直接接口拒绝同时验证。不得mock权限或改共享角色造通过。
- 前端构建、针对性后端/迁移/合同、真实A220角色脚本、必要区域按实际最终改动冻结。当前冻结必要97=六区域含角色入口并集90+直接生命周期/输出/tenant增补6+A140录单lookup1。来源未变的既有PASS可按风险分层明确承接，执行前逐项冻结，标准suite差集串行且只计一次，不能仅看这组数字称覆盖。
- 直接证据齐全、独立review后，最终一次标准full；当前manifest全量172，全部172在最终干净HEAD使用无--only的标准full；其中75仅无需提前区域单跑，仍属本次full。maxFullGateRuns1，不因失败自动重跑；普通已安全收尾失败按授权分包/最小续跑，未知写入或清理先收束。A219原full及其135未执行不改写为A220通过。
- 独立review、真实可见验收、一次新增证据完整性/敏感检查、报告索引/文档治理、本地commit。全部义务成立才计13/18；不先标F095更高级、A210完成或整体交付。

## 时间策略、预算、停止条件与不做事项

预计实现和直接验收6—12小时，置信度低，主要不确定为120余现存路由/共享前端授权耦合、迁移旧夹具以及必要区域耗时；墙钟不设上限。每约60分钟核对是否形成业务实现或直接验收证据，必要时调整执行次序并说明。Goal与累计代理无上限沿user_authorized_20261003_unbounded_tokens_agents，压缩无上限沿user_authorized_20261003_unbounded_compactions；并发主代理外最多3槽，累计无上限。当前已提交4/10，本检查点计划5/10，full0/1；有限提交70%及10次按规范报告，不擅加full额度。

沿user_authorized_20261003_out_of_scope_continuation必要依赖先留证、分包连续处理，不因3个范围外问题等待，仍每次只激活一包。新的业务取舍、原数据破坏、push/上线需明确授权。当前码命名、动作归属、固定用途投影和等价迁移属于已授权权限整改，无需重复询问。

## 明确不做

不新建RBAC框架、多级审批、多角色合并、字段ACL/部门数据范围；不新增财务/委外功能、单据动作或成本能力，不重构数量/过账算法，不覆盖原数据、不改历史失败、不push、不上线。


## 本次续跑冻结顺序

1. root独占源码/docs/config/Git及实际运行；子代理只读、只写指定/tmp，最多3槽。真实门禁期间冻结全部tracked输入，不并发suite或其他数据库写入。
2. 本地第5/10检查点提交且干净后生成plan06，绑定实际HEAD/docs12、172入口/868共享来源及当前独立证据；固定必要97=已承接82+剩15。原plan05的05 FAIL、安全闭合及未执行事实保持。
3. 默认fail-fast串行标准差集：05a仅A151迁移1项，05b生产原未执行7项，06生命周期2项，07输出2项，08系统3项。首批精确绑定旧05 safeToContinue=true/allPassed=false和新offline22/PG29正式通过；后续须前批精确run/plan及全部收尾、allPassed。任何失败先核安全闭合再决定最小续验，不重复已过82项。
4. 保全实际terminal、私有stdout/stderr与latest前后字节/runId，单项only-basename和多项selected-N-digest沿既有合同。诊断pending-closure不冒充正式PASS；未知写入/身份/清理异常先精确收束，不自动重跑。
5. 必要97、全部直接义务与独立review齐全后，在最终干净HEAD执行唯一无--only的172项full。75个full-only入口仍全跑，不以分区或历史PASS替代。全部义务真实成立才计13/18；主A220、A210及整体验收目前均未完成。

剩余区域预估20—50分钟，最终full另1—3小时，低置信度；墙钟/Goal/累计代理/压缩无限，主外最多3并发。当前4/10，本检查点计划5/10；full0/1。不因3个范围外问题停等，必要依赖按已授权分包连续处理；新的业务取舍、原数据破坏和发布授权仍分别确认。不push、不上线、不覆盖原数据。
