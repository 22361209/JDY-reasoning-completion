---
taskKind: governance
roadmapItemIds: []
roadmapGateId: null
taskState: in_progress
taskId: A223-R2
title: A58安全依赖静态审核登记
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

# A223-R2 A58安全依赖静态审核登记

## 当前状态与来源

唯一活动必要依赖。A223-R1已完成旧A58精确身份恢复与安全源码review、离线5反例，独立旧恢复验收PASS；源码/恢复检查点已提交08035ce1、0b101682。其一次targeted launcher于2026-10-06 22:10终结exit1、47.451秒，仅在静态预检拒绝，A58实际业务执行0，未发布父/child正式结果；canonical/parent资源已收尾，拒绝事实保留。R1禁止共享helper改动，故独立本包，不顺手扩大原diff。

本轮18主包仍12/18；A220必要97/97、原唯一full50PASS/A58 FAIL/121未执行、1/1及主提交9/10保持。R1未验收，不提前激活A223备份主包。登记缺口来自R1新增导入；不能据此次拒绝诊断旧密码重置业务根因。

## 目标与冻结范围

JDY仅作术语参考；此包保证当前项目预检边界与经审查源码一致，不增加业务能力或安全豁免。

1. 在既有captureUserSessionInvariant受限集合仅追加精确A58入口；登记a58-owned-user-fixture.mjs且只允许精确A58导入，保持真实源码递归审计，不按前缀、复制文件或任意helper准入。
2. 从regression-artifact-safety抽出原regressionArtifactPayloadContainsSecret及必要纯secretVariants/unique到无I/O/process/auth能力模块。原模块复用同一实现并保持原导出、扫描器变体语义；A58仅改纯检测模块import。不改正则、阈值、编码、实际删除/恢复逻辑。
3. 新纯模块登记只允许A58/原artifact-safety必要静态导入；整个父级artifact-safety不加入manifest准入，不增Python/git/child-process豁免。原auth/runner/guard/manifest/角色/生产认证不改。
4. 一次现有regression-admin-credential-contract与一次regression-artifact-safety-contract，加入必要兼容、精确importer/伪路径/转导/动态导入拒绝正负例；现有全部负例保留，实际172源码和audited helper闭包通过。仅静态/离线临时文件直接合同，绝不执行full或真实A58。
5. 一次独立源码/结果review、完整性与敏感扫描、证据归档、治理和本地commit。完成后恢复A223-R1按新来源进行尚未实际执行的唯一A58业务验证，原预检拒绝保持。

## 允许路径与负责人

root唯一repo/docs/config/Git写入负责人。允许scripts/helpers/regression-preflight.mjs、scripts/helpers/regression-artifact-safety.mjs、必要纯检测模块scripts/helpers/regression-artifact-secret-detection.mjs、A58单一import行、现有scripts/regression-admin-credential-contract.mjs及scripts/regression-artifact-safety-contract.mjs；本包治理/证据/归档。a58-owned-user-fixture只读登记审计，不改其实现。现有两代理只读，可写指定/tmp报告，禁止实际API/DB/浏览器/suite/进程动作。所有源码先冻结，再各合同一次；运行阶段不写手工verification进度。

## 验收

原纯函数/必要依赖逐字迁移及公开导出兼容；真实A58和新增helper闭包通过同一预检classifier，伪entry/未知依赖/转导/动态加载/父级artifact-safety继续拒绝；两现有直接合同保持全量通过，原172归属与7个既有隔离例外不变。独立review及本地归档提交完成。本包不计A58实际业务通过、A220全量或原18完成数。

## 时间、预算与停止条件

预计25—45分钟、低置信，主要不确定是AST审核对纯模块闭包的精确限制。墙钟不设上限；Goal tokens不限沿user_authorized_20261003_unbounded_tokens_agents；压缩不限沿user_authorized_20261003_unbounded_compactions。提交0/10；主代理外并发最多3槽、累计代理不限，默认只读；full0/0。提交70%按user_authorized_20261006_commit_threshold_continuation报告继续，10次上限与原full额度保持。沿user_authorized_20261003_out_of_scope_continuation必要范围外问题先留证分包连续处理，不因3个问题停止；新业务取舍、原数据破坏、发布仍需单独确认。

## 明确不做

不全局放行整个artifact-safety或auth导出，不降低AST拒绝/密码检测，不复制不同规则实现，不绕过递归审计；不改runner/运行时guard/生产认证/manifest/迁移/权限/旧helper实现，不运行API/DB/浏览器/真实业务或新增标准full，不重跑无变化97项、不改历史FAIL、不push不上线。
