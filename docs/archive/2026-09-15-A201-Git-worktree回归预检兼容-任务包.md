---
taskKind: governance
roadmapItemIds: []
roadmapGateId: null
taskState: archived
taskId: A201
title: Git worktree 回归预检兼容
implementationAuthorization: user_authorized_20260915_worktree_then_local_backup
timeBudgetMinutes: unbounded
goalTokenBudget: 15000000
maxCommits: 10
maxConcurrentSubagents: 0
maxTotalSubagents: unbounded
maxFullGateRuns: 0
outOfScopePolicy: record-and-stop
---

# A201 Git worktree 回归预检兼容

用户2026-09-15授权先修复Git worktree回归门禁，再验证项目内新建的备份目录；两项依序独立验收、本地commit，不push、不运行full。当前仅激活A201，后续A202在A201提交后启动。A202追加要求：可以设置备份文件默认位置，未显式提供目录时使用该位置。原五项已各自本地提交，基线81f3f273，分支codex/erp-five-improvements，起始工作区干净。

起始2026-09-15 18:09:17 Asia/Shanghai。墙钟unbounded；Goal未启用/token未计量，声明上限15,000,000；最多10提交（已0）；并发子代理0、累计策略unbounded（已0）；full0/0、压缩0、范围外失败0。主执行者独占所有写入。

## 目标

修复当前Git worktree预检兼容，安全检查保持fail-closed；本项为回归基础设施，不适用JDY业务参考。

当前公共Git配置启用extensions.worktreeconfig，worktree配置仅有codex.localenvironmentconfigpath；预检将该扩展开关直接视为可执行配置而拒绝。修改预检，同时检查common/local与worktree配置、将两者计入操作前后摘要，允许正常扩展开关；原有include、fsmonitor、hooks、core.worktree、filter、diff和自定义submodule命令等拒绝规则对两层配置均生效。不得修改用户Git配置或关闭安全检查。

## 允许路径

精确写入白名单：scripts/helpers/regression-execution-integrity.mjs；scripts/regression-execution-integrity-contract.mjs；docs/09-交接清单.md；本任务包；docs/archive/2026-09-15-A201-Git-worktree回归预检兼容-任务包.md；docs/验收报告/验收报告-A201-Git-worktree回归预检兼容-20260915.md；docs/验收报告/README.md。verification/a201/**仅为忽略的证据。临时Git夹具位于系统临时目录，独有目录在finally清理。

## 验收和顺序

1. 实现后运行一次定向合同：普通仓库、扩展关闭、真实linked worktree及主worktree合法配置成功；common/worktree恶意设置在Git执行前拒绝；配置中途变化拒绝；保留内容/索引/硬链接/持久化等原合同。
2. 独立阶段review当前diff，修复当前diff引入的问题后仅验证受影响检查。
3. 在当前真实worktree捕获并复核执行基线，以及运行smoke --list，证明原bootstrap配置阻塞消失；不启动数据库业务回归，不把--list称为smoke通过。本项仅回归框架兼容，完整smoke/area及A153历史证据仍属后续发布验收。
4. docs治理与git diff --check；报告归档、本地commit，完成后自动激活已授权的项目内备份目录验证及默认位置配置。

## 明确不做与停止条件

不改ERP业务、迁移、manifest成员、用户Git配置；不修A153历史证据、不运行full、不push、不启动/覆盖原数据卷、不在本项制作备份。有限预算达到70%、3个范围外失败、3次上下文压缩或10提交时停止实现；0配额表示禁止，墙钟/累计代理不触发停止。范围外问题record-and-stop，不扩修。

## 收尾

实现、独立阶段review、定向合同与真实bootstrap验证已通过；24组危险配置、4组变动拒绝，smoke --list列出13项。详情见[报告](../验收报告/验收报告-A201-Git-worktree回归预检兼容-20260915.md)。提交后自动启动已授权的A202，full0、不push。
