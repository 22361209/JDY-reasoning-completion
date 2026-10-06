---
taskKind: governance
roadmapItemIds: []
roadmapGateId: null
taskState: in_progress
taskId: A220-R13
title: 第三全量授权的文档预算校验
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

# A220-R13 第三全量授权的文档预算校验

## 来源与当前状态

**唯一活动仍A220-R13「第三全量授权的文档预算校验」**。当前源精确第三轮合同57项PASS，旧2项/初版45及实际首轮预检shortcut缺口保留；第三专用分支现固定两次真实full来源及15字段正文，其他任务3/4拒绝，原0/1/2及通用守卫保持。独立最终源review、当前治理和归档扫描齐全后本次仅第1/10验收保存，full0。用户“确认”第三full累计2→3及R12第8纯治理交接已成立；R12第7验收376371e3保持，主A2209/10、已用2/3、第三未运行，原18包12/18，不push上线。 [本次验收](../验收报告/验收报告-A220-R13-第三全量授权预算治理-20261007.md)。

以下为初始激活快照，以上为当前状态。

用户本会话于2026-10-07回复“确认”，承接第三次完整172项标准full（累计2→3）和R12第8次纯治理交接的具体确认卡片，记为user_authorized_20261007_a220_third_full。不是把此前批准第二轮的回复重新解释为第三轮。R12验收已本地保存第7/10提交376371e30aa0356f383192827d54d881972e69cc，原9图/58自有行/37原锁/8预留/actor及105后验/父十项已通过；此包不重做该验收。

root只读发现scripts/docs-governance-check.mjs的有限maxFullGateRuns范围0..2，会拒绝正确声明的3；不能以虚假2或unbounded通过校验。必要依赖按user_authorized_20261003_out_of_scope_continuation先独立分包，当前唯一活动A220-R13；R12已验收但第8纯治理交接尚未执行，待本包收口后恢复。主A220仍9/10、标准full已用2/3、原18包12/18，第三full未运行。

## 目标

JDY仅校准术语，本包只使治理校验能表达并严格检查当前明确的第三轮授权，不增加ERP业务功能或重跑额度。保留0/1/原2和既有首轮绑定、第二窄scope及不自动第三次合同。仅A220的本次精确第三授权可声明3：绑定第二full实际run5c16e44b2f09466f99f10de69cb26e61、执行98、SHA8c414b227b7c2e2ebca1539c9f998fad5bf86bf344b4900c37b1c5e4af566d1d，第三窄修复scope、已用2、完整172和无自动第四次规则。4及其他未授权3仍拒绝。

## 允许路径

root唯一写入scripts/docs-governance-check.mjs、新scripts/docs-governance-full-budget-contract.mjs、docs09/12、本包plan、新报告/证据/报告索引和总表。新增纯合同不进入172 manifest。既有两个代理只读并只写指定/tmp review；不新建代理。R12第8仅纯治理的安排保持，当前源码修复独立计R13，不移转主A220业务或最终验收成本。

## 明确不做

不改业务/auth/权限/库存/tenant/迁移、manifest/effective scope/交付状态、fullrunner和历史结果；不执行smoke/area/selected/标准full/DB/API/浏览器；不push不上线不覆盖原数据，不自动第四full。不用新的治理PASS冒充业务172项通过。

## 验收

精确当前函数的离线合同一次：0/1/原2保持，完整第三合同接受；缺新授权/旧run绑定/正文对应、错误已用量/总量/窄scope/无第四次，其他包和4拒绝。保留原首轮/第二合同反例。独立实际源码及合同review一次，当前文档治理一次，新增证据完整性/敏感扫描一次，报告归档与本地commit；源码不改时不重复门禁。

## 时间策略、预算与停止条件

预计20—40分钟，置信度中；墙钟、Goal tokens、累计代理、压缩不限，沿user_authorized_20261003_unbounded_tokens_agents和user_authorized_20261003_unbounded_compactions。实际只复用两代理、主外最多3槽。maxCommits10，计划1次最终保存；full0/0。提交70%报告继续沿user_authorized_20261006_commit_threshold_continuation；10提交硬边界不变。范围外必要问题先留证分包沿user_authorized_20261003_out_of_scope_continuation，仍一次一包。新业务取舍、原数据破坏、push/上线及第四full须相应新授权。

验收保存后恢复R12，仅记录已确认的新授权和第8纯治理交接，再恢复A220并冻结第三全量计划。当前只准治理修复，第三full仍不得在本包启动。
