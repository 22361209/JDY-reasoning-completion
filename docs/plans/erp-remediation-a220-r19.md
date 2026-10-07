---
taskKind: governance
roadmapItemIds: []
roadmapGateId: null
taskState: completed
taskId: A220-R19
title: A210真实粘贴与500兼容阈值测试合同对齐
timeBudgetMinutes: unbounded
goalTokenBudget: unbounded
goalTokenAuthorization: user_authorized_20261003_unbounded_tokens_agents
maxCommits: 10
commitThresholdPolicy: report-without-stop
commitThresholdAuthorization: user_authorized_20261006_commit_threshold_continuation
maxConcurrentSubagents: 3
maxTotalSubagents: unbounded
maxFullGateRuns: 0
outOfScopePolicy: record-and-package
outOfScopeAuthorization: user_authorized_20261003_out_of_scope_continuation
---

# A220-R19 A210真实粘贴与500兼容阈值测试合同对齐

## 当前状态与授权

**A220-R19实际专项和独立验收通过，准备本次第2/10保存关闭。** 修后A210 1/1/166.433秒、8API/12表单+5UI/2HTTP、48图来源与17变化状态、完整自有清理及父十项0阻断。生产规则保持、源码55f9a090；原R18 FAIL与四fullFAIL不改。保存后恢复R18仅补原余10，不重复162来源候选；主11/11/full4/4与18包12/18保持，不push上线。

以下为源码检查点状态。

**唯一活动仍A220-R19，源码静态接受、准备第1/10实现检查点。** 最终A210源55f9a090、独立review0阻断，既有候选直接合同23/23PASS、最终syntax通过；治理首轮FAIL已保留并修正任务元数据/链接后49/303PASS。真实A210 selected尚未启动，不称业务通过；源码检查点形成干净来源后只跑失败1项，随后余10。原R18 FAIL/41PASS、主11/11/full4/4与18包12/18保持，不push上线。

以下为激活合同。

唯一活动A220-R19，激活2026-10-07T12:56:33.922975+00:00，起点HEAD b6901c5e620276cecac46762ba7e5e48bc9bbc83干净；R18差集失败检查点第2/10已保存。主A220仍11/11提交、full4/4，原18包12/18；第四119PASS、修后A163 1PASS和本轮41PASS均先保留来源适用性，A210FAIL与10未执行不升级。R18等待本必要依赖，不同时实现。[失败原证据](../验收报告/验收报告-A220-R18-差集补验失败与A210阈值检查点-20261007.md)。

用户最新要求只跑失败及未执行项；本包修复失败A210，标准selected恰好1项、新完整full0；通过及安全清理后，恢复R18仅补原余10。用户已授权必要依赖record-and-package连续处理、不因3范围外失败停等，墙钟/Goal tokens/累计子代理/上下文压缩不限，70%提交只报告。每包最多10提交仍保持；主第12终态提交尚未授权、第五full不启动，无push/上线/原数据破坏。本包0/10提交/full0/0，预计45—90分钟、置信度中；主要不确定是12真实表单的完整观察闭包。root外同时最多3代理、累计不限；复用既有只读代理，不另spawn，root是源码/docs/Git/证据/DB/runtime唯一写者。

授权token：user_authorized_20261003_unbounded_tokens_agents、user_authorized_20261003_out_of_scope_continuation、user_authorized_20261003_unbounded_compactions、user_authorized_20261006_commit_threshold_continuation。

## 目标与业务边界

只对齐既有产品合同：≤500完整候选域允许大小写兼容，>500明确拒绝兼容查询且不改原分录，准确大小写唯一编码仍可粘贴。上轮真实other-in候选547，旧脚本无条件要求小写成功而超时；不得把timeout或任意错误当预期拒绝。当前ERP数据和安全规范优先；JDY不决定本测试边界，无应收应付产品扩展或新业务取舍。

## 允许路径与唯一负责人

root只改`scripts/a210-material-capability-regression.mjs`和本包docs09/12/总表/新plan/archive/report/assets/README、ignored verification/a220-r19与原脚本本run目录、本轮/tmp。禁止改生产frontend/backend、shared/auth/runner、manifest/catalog/权限/config、500上限、已关闭包或旧报告。已有12表单、全分页、精确选择、能力/未审核/禁用/缺失负例、3生产选择器、字典、同名车间和HTTP单据守卫全部保留。禁止mock浏览器、改Vue状态、增加产品测试钩子、缩小兼容候选域、增加timeout、重跑已通过119/41/无变化A163或重做整轮full。

## 验收

1. 观察本动作真正新Request对象，GET精确当前frontend origin、产品/仓库list path与本用途mandatory过滤，HTTP200完整body、真实分页/total及ID/eligibility；compat扫描keyword空、100/page、code升序且无任何额外缩窄。只为实际请求登记有界终态，响应关联Request并finished/body读取，requestfailed/异常形状/其它状态必须FAIL。不存在的warehouse response不得预先挂等待；收束所有登记操作且监听移除后无遗漏。
2. 从可见商品输入实际Vue parent链只读定位DocumentForm.props.form.lines，并与EntryTable.props.lines同一数组核实。盘点选择旧pending/error先收束。完整own-field递归规范快照保留undefined/缺字段/数组顺序/数据类型，并核组件/form/lines及每行对象身份；不能按固定字段白名单删列或赋值制造证据。
3. ≤500仍要求原小写商品及仓库的真实两行粘贴成功；>500只有本动作完整合法全域响应及精确total错误全文同时成立才能进入拒绝分支，UI/message与完整分录/身份全部不变、无成功回执。然后独立实际原大小写两行paste：商品及UUID/仓库/数量2和3/单价10和11强断言。超时、冲突、分页漂移等不得转精确重试当PASS。native按每表单真实mode保留两动作/请求摘要/拒绝和成功事实；不再统一假称小写已成功。
4. 既有实际源码候选直接合同没有本轮可信执行回执时一次运行`node scripts/tests/a210-master-candidates.test.mjs`；只转译真实生产module，不增加复制实现测试。新增脚本语法检查、一次独立源码review及当前治理。实现检查点本地commit形成干净HEAD，冻结实际source/evidence/执行器/任务/运行时原8容器11卷/监听cwd与fingerprint。
5. 唯一真实门禁`node scripts/run-regression-tier.mjs full --only scripts/a210-material-capability-regression.mjs`，selection=selected/newFull0，无自动retry。原parent/intent/terminal/complete native本run和所有新图原字节保留；父十项及所有source/runtime、脚本8API/12表单+5其它UI/HTTP守卫、原完整自有夹具和fence CLOSED0/客户端/响应/身份清理独立验收。失败保留原记录，未知写先收束，不凭parent十项升级业务。
6. 一次新归档字节/敏感检查和独立实际review、本地验收commit；主预算/原FAIL不改。R19真正关闭后才恢复R18补原剩余10，随后本轮独立四域岗位28/46图/实际导出与清理审查，不能借旧截图提前13/18。

## 明确不做与停止条件

不改生产规则/500上限，不新建候选后台机制、不合法化或删除旧数据/孤立日志、不扩大AR/AP，不重跑161已过来源，不自动第五full/主12，不push上线。新业务决定/原数据破坏/发布仍另确认；unknownWrite/归属或cleanup异常先保全恢复。R19提交最多10/full0，墙钟/Goal/累计代理/压缩无限、70%与3范围外阈值豁免不改变有限cap；额度耗尽不伪报完成。交付报告实际耗时、预算、直接门禁与其边界、已知独立缺口、下一仅余10。
