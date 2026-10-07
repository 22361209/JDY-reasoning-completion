---
taskKind: governance
roadmapItemIds: []
roadmapGateId: null
taskState: completed
taskId: A220-R15
title: 第四全量与第11终态提交精确预算校验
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

# A220-R15 第四全量与第11终态提交精确预算校验

## 当前状态

R15已经本地7a99bf788043e655f006fb397561ab2c177c275f验收保存并关闭，独立第1/10、full0/0；156合同/独立review/治理45文档与299报告/11复制7引用归档扫描真实通过。以下为验收保存前快照。

用户本会话直接“确认追加”已批准第四完整172项full累计3→4及恰好第11次主终态保存。记录时间2026-10-07T08:44:34.210682+00:00。本依赖开始0/10、full0/0；主A220仍10/11、已用3/4、未验收，原18包12/18。R14专项已d510a7b7第1提交验收，正式包仅待治理交接；当前仅R15活动，不运行full。[实际授权](erp-remediation-20261007-fourth-full-authorization.md)。

user_authorized_20261003_unbounded_tokens_agents取消Goal和累计代理上限；user_authorized_20261003_unbounded_compactions取消压缩次数，墙钟不限。user_authorized_20261003_out_of_scope_continuation先记录/分包后连续依赖，user_authorized_20261006_commit_threshold_continuation提交70%只报告。本包最多10提交、同时主外3槽；root为源码/docs/config/Git/运行唯一写者，复用既有只读review，不新建代理。预计15—30分钟，置信度高，最大不确定项为通用预算检查和既有第三授权分支的相交；不是墙钟停止预算。

## 目标

JDY仅业务参考，本包不涉及产品能力，仅承接真实用户授权。现行checker只容许有限full0..2或精确3、提交1..10，需支持本次精确A220 full4且主commit11成对例外，不能全局放大默认cap。严格绑定原三run/执行数/SHA、R14修复commit/source、用途、无第五/第12和完整172命令；frontmatter和正文必须相等。原0..3/已有unbounded授权/通用任务预算/标题/安全守卫保持，任意task4/11、不完整成对授权和另一范围仍拒绝。

## 允许路径

scripts/docs-governance-check.mjs及新scripts/docs-governance-fourth-budget-contract.mjs；docs09/12/总表、执行policy、新实际授权和R15计划/报告/assets/README及R14当前包字节归档。原R13合同和结果不改写；新合同复用真实VM检查函数承接原57，并增加实际第四与11边界。root唯一写者。

## 明确不做

不改A115、backend/frontend、权限/runner/auth/preflight/config/manifest/历史报告，不运行full/area/smoke/业务/DB/API/browser；不借治理PASS宣称A220完成，不授其它包11/4或取消全局上限，不自动第五次/第12次，不push上线。

## 验收

一次现行限额baseline取证；修后一次直接node scripts/docs-governance-fourth-budget-contract.mjs，在VM调用真正checkTaskAndSnapshot，两文档读stub，无运行业务。验证精确第四+11接受，所有绑定缺失/正文缺失/错误值拒绝，单独11或单独4拒绝，5/12/noncanonical/selector/continue/假历史/假scope/不相干任务拒绝，原57语义保留。一次独立源码review、当前治理、新归档完整性/通用敏感检查和本地commit；来源未变不重跑门禁。

## 停止条件

本包full0，最多10提交；原数据/安全不变量异常立即收束，新业务/发布取舍直接确认。累计失败数量/提交70%停等已取消，但不在本diff清仓旧问题，不使用主第11作为治理保存。只有本依赖真实验收后按R14包内纯治理交接恢复主A220、冻结新来源/运行身份和一次full；墙钟/Goal/累计代理/压缩不限不等于取消其他有限预算。

## 最终源码验收

当前baseline4/新156直接合同及独立review0阻断；本次第1/10验收保存前0，full0/0。[报告](../验收报告/验收报告-A220-R15-第四全量与第11终态提交精确预算校验-20261007.md)。完成当前治理/归档检查后本地保存，再恢复R14纯治理交接；主第11与第四full都尚未消费，原18包12/18。
