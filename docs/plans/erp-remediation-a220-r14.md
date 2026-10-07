---
taskKind: governance
roadmapItemIds: []
roadmapGateId: null
taskState: completed
taskId: A220-R14
title: A115采购数量列静态合同对齐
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

# A220-R14 A115采购数量列静态合同对齐

## 当前状态与来源

R14第1专项验收d510a7b7保持；本次第2/10仅纯治理交接关闭，无源码或业务运行。用户直接“确认追加”已批准第四full3→4和第11主终态保存，R15已独立7a99bf78第1验收，主仍10/11、已用3/4、第四未运行，原18包12/18。[实际授权](erp-remediation-20261007-fourth-full-authorization.md)。此段替代下列未授权的历史时点；主第11不用于本次治理成本。

以下为原专项保存前快照。

唯一活动A220-R14，静态实现/直接03/独立review已通过，本次第1/10验收保存后正式包保留至纯治理交接。主A220第三full真实100PASS/A115FAIL/71未执行、full3/3及第10失败检查点保持，主未验收，原18包12/18。R14本包开始0/10、full0/0；只处理已证明的既有静态标题合同缺口，不消耗/转移主A220 full。用户record-and-package持续授权必要独立依赖，未授权第四full或主第11提交。

父run fc122319306d4a38a772893b066425ed、受测HEAD e0711b24219dd116cb8b74a8728318693906d6ad，原entry与静态安全补充已独立绑定；原close null/false与full FAIL不改。实施起点为已提交的第三失败检查点e0b695b818547a8a48845c0489b997272208090d；不改变受测原件。[失败检查点](../验收报告/验收报告-A220-第三全量失败与A115静态合同检查点-20261007.md)。

授权来源user_authorized_20261003_unbounded_tokens_agents、user_authorized_20261003_unbounded_compactions、user_authorized_20261003_out_of_scope_continuation、user_authorized_20261006_commit_threshold_continuation保持；墙钟/Goal/累计代理/压缩不设上限，主外并发最多3槽；root唯一源码/docs/config/Git/运行写者，复用现有只读代理一次独立review，不新增代理。提交上限10；无full；提交70%只报告不停止，范围外问题先证据/分包，不在当前diff顺手修。新的业务决策/原数据破坏/发布仍单独确认。

激活时间：2026-10-07T00:05:48.139683+00:00。预计20—45分钟，置信度高；最大不确定项是A115实际执行到后续断言才暴露的独立旧合同问题。估计不构成墙钟停止预算。

## 目标

JDY仅作为业务术语参考，本次按已确认A219业务口径修静态验收，不因参考产品扩大范围。

1. A115采购订单主表与明细静态合同对齐已批准A219标题“订单净已入库”“可继续入库”，receivedQty/remainingQty仍精确，qty/amount/priceTaxTotal仍强制显示。
2. 采购入库、退货仍分别要求对应数量/金额/含税金额，精确绑定实际rawDefinitions[listKey].columns；不从拼接文件其他列表借同名列。
3. 明细检查只取useDataListDefinition的detailColumnsForList真实fallback return，精确绑定listKey()===purchase-order-form-list分支；主表/其他分支有列不能代替本分支。原实现的metadata provider优先返回不在此窄合同动态运行证明范围，保留其既有独立验收。
4. 复用既有TS AST只读解析与unwrap/static属性机制，不执行Vue/module/eval。必要反例覆盖缺列、隐藏、错误字段/标题、跨列表借列、明细错分支、重复字段和金额/含税金额缺失；本次修复不能删断言或接受任意旧新标题。

## 允许路径

允许源码仅scripts/a115-metadata-definition-regression.mjs；允许当前docs09/12/总表、R14计划、独立验收报告/新assets/README及主旧任务包字节归档。不改product/backend/frontend/权限/config/runner/preflight/manifest，不修改旧报告或证据。

## 验收

修改后恰好一次直接`node scripts/a115-metadata-definition-regression.mjs`，保留原所有静态断言及本次必要反例。主脚本只读，不使用suite/fixtures/HTTP/DB/服务/浏览器；不运行smoke/area/full，不为纯测试改动机械构建截图。独立review检查旧断言义务保留、精确AST归属和反例对错误源码确实拒绝，review发现应落实到窄修并必要验证。

一次文档治理及新归档字节/hash/通用敏感模式检查；历史parent及close SHA必须不变，产品元数据及交付状态不变。专项/独立review/归档/本地提交完整才可验收本依赖，不计原18包完成数。

## 明确不做

不做应收应付、数量算法/产品改名、前端能力扩张、TypeScript库审计、全库业务零残留声明、历史full追溯改PASS、选择器续跑、第四次full、主第11提交、push或上线。

## 停止条件

本包不运行full；最多10提交，任何未知写入/安全不变量异常先收束。既有数量阈值的用户豁免保持，新业务取舍/原数据破坏/发布仍须直接确认，不突破主full3/3与10/10额度。

收尾报告实际耗时、专项计数、Goal无上限/提交/full用量与已知独立缺口。本依赖完成后呈现主A220真实剩余71项和新全量/保存额度的具体申请，取得直接授权前不开始额外full。

## 最终验收与待决预算

最终整脚本静态PASS，16列/39合法AST反例、源码dc5e2266625ca24cc23ecc967b58bf1c74346a5ba8f05cfb80d16b5b720c49ca、0.373005秒及独立review0阻断。两次本地实现FAIL和各次受测源码保持。本次第1/10本地验收保存，full0/0；[报告](../验收报告/验收报告-A220-R14-A115采购数量列静态合同对齐-20261007.md)。主A220未验收、原18包12/18、full3/3和提交10/10保持。

尚未授权的具体提案：恰好第四次完整原有序172项标准full，累计3→4，无selector/continue/自动重试/第五次；恰好一次主最终验收或失败检查点保存，累计10→11，无第12次。必要治理校验小包仅支持本次有来源的例外，R14在包内一次纯治理交接即可退出。确认前不实施该治理源码或执行额外full。原业务、数据安全、push/上线边界保持。
