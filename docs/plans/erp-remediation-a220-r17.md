---
taskKind: governance
roadmapItemIds: []
roadmapGateId: null
taskState: completed
taskId: A220-R17
title: A210-R8模型与既有生命周期闭包对齐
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

# A220-R17 A210-R8模型与既有生命周期闭包对齐

## 当前状态、授权与预算

第1验收保存74e03150已提交并干净；本次第2/10仅关闭及恢复R16纯治理，142来源不变，无门禁重跑、full0。


R17源码与本次142离线合同独立审查通过，当前治理/新归档检查后准备第1/10验收保存；真实selected未执行，R16未验收，主full4/4/11提交及18包12/18保持。

以下为本包激活时点。

唯一活动A220-R17，2026-10-07T10:49:37.745720+00:00激活。R16未验收源码检查点6274e222已提交干净，第1/10；首次实际源码VM合同FAIL，在第一原正常case停止，未selected。其A163 source与39增量保持；当前独立补两个既有helper闭包模型绑定，不将该失败包装成业务失败。[R16检查点](../archive/2026-10-07-A220-R16-未验收源码检查点.md)。

主A220第11失败终态9a69d929、119PASS/A163FAIL/52未执行、full4/4及主11/11耗尽、原18包12/18保持，无自动第五full/主第12。本依赖不计主完成，不更改历史FAIL/close未知边界。

沿user_authorized_20261003_unbounded_tokens_agents、user_authorized_20261003_out_of_scope_continuation、user_authorized_20261003_unbounded_compactions及user_authorized_20261006_commit_threshold_continuation，墙钟/Goal/累计代理/压缩不限，主外3槽，只复用既有只读代理；root唯一源码/docs/config/Git写者。本包0/10、full0/0，预计15—30分钟、置信度高；提交70%只报告、3范围外失败不停止，原数据/安全/发布边界不变。

## 目标

JDY仅作为参考；本依赖按当前项目的已接受生命周期与安全诊断合同校准模型，不因JDY扩大功能。

旧R8 VM抽取shared drain/cleanupIdentities时没有当前helper声明的lifecycleIntent和sanitizeOwnedCleanupDiagnostic。真实helper本身两者存在；模型context遗漏不改生产实现迎合测试。

## 允许路径

root写范围只有scripts/a210-r8-cleanup-contract.mjs及本包当前docs09/12/计划/总表/新archive/report/assets/README。A163 main、shared helper/auth/runner/preflight、生产源码、config/manifest和旧报告证据禁止修改。

## 验收

1. 模型明确无未决生命周期意图为null，注入pending意图时真实drain必须拒绝创建归属复核/不得删除owned账套；不删或绕过真实helper守卫。
2. 从真实shared源码抽取完整纯sanitizeOwnedCleanupDiagnostic函数，置于与真实cleanupIdentities相同VM闭包，不复制一份实现或加载live auth模块；structured诊断失败路径必须保留FAIL、actor/账套不当删除被拒绝、getter/任意原始诊断正文不进入公开结果。
3. 保留R16及原101主体，新两条直接场景与整个实际源码VM合同一次验证；预计142=原101+R16新增39+本包新增2，按实际计数报告。一次独立最终源review，当前文档治理、新归档字节与通用敏感检查后独立本地commit。
4. 完整合同中的R16场景只能按最终精确A163/VM/helper来源承接为该直接门禁，不称R16实际业务验收，不因为交接再重跑未变化合同。R17关闭后恢复唯一R16，继续其原一次standard selected。

## 明确不做与停止条件

本包纯离线，不运行DB/API/服务/浏览器/suite/smoke/area/full/selected，不改任何helper语义或A163/资金/库存/权限规则，不删除历史孤立日志，不更改目录范围/交付状态，不追加full/主提交额度，不push上线。只修两个精确闭包接口和必要反例；其他既有失败保留证据另包，安全未知先收束。max10提交、full0保持，新的业务取舍/原数据破坏/发布须另外直接确认。收尾报告实际耗时、预算使用、实际合同与模型局限及仍待R16的真实验证。
