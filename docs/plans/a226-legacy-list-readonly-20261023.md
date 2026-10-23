---
taskKind: governance
roadmapItemIds: []
roadmapGateId: null
taskId: A226
timeBudgetMinutes: unbounded
goalTokenBudget: 100000000
goalTokenAuthorization: user_authorized_20261023_a226_100m_tokens
maxCommits: 10
maxConcurrentSubagents: 3
maxTotalSubagents: unbounded
maxFullGateRuns: 0
outOfScopePolicy: record-and-stop
---
# A226 依赖修复：旧只读列表入口

2026-10-23 23:55上海开始，main基线`c2f76b86`、工作区干净。用户明确授权修复旧列表被512MiB上限阻断的问题，修后检查、验收；A225不动，不重复询问授权。主代理唯一写共享代码/docs/config，子代理只读；本包独立review、验收和本地提交。

时间策略unbounded，预计20–40分钟；沿用100,000,000 token及`user_authorized_20261023_a226_100m_tokens`，历史用量不清零，当前无活动Goal故新增精确值不可读。A226提交上限10、已用3、本包预计1；并发最多3、累计unbounded；ERP full0。70%预算/10提交边界保持，只修本diff和已授权列表故障，不清范围外问题。

## 范围和验收

1. 查明旧`--list`进入执行源码基线的路径，优先使只读选择/帮助在完整manifest及准备校验后、执行基线和有副作用helper前返回；不抬高512MiB上限或缩小真实执行绑定。
2. 保持列表原JSON字段、manifest次序、smoke/area/full/continue及`--only`选择语义。非法参数、未知项、清单/源码漂移仍拒绝；列出full不算运行full。
3. 直接共用只读分支的`--help`/`-h`一并保持可用，不扩展CLI权限。prepare-only、真实执行的人工密码/独占目标/源码体量守卫保留。
4. 一次针对性合同在当前超过512MiB且有本包diff的仓库验证真实CLI：完整/单选/area/continue/list-help边界、拒绝路径及输出一致；通过预加载禁止写入、网络和子进程来证明只读分支没有进入执行基线或业务。不运行业务/full/数据库。
5. 修后独立只读review，P1/P2定点关闭；受影响的现行准备合同、manifest、变更链接、diff及一次文档治理。只因实际修改或失败续验受影响阶段，不重复未改通过项。

允许修改`scripts/run-regression-tier.mjs`、现有准备/选择helper及直接合同（仅确有必要）、使用指南、当前任务/交接、新报告/摘要及索引。禁止改真实执行完整性helper的限制、产品代码、manifest/scope/delivery、历史矩阵、旧验收报告或A143已接纳源码。

## 临时资源与结束条件

复用RunResources，在`verification/runs/A226/<UUID>/`登记有限CLI进程和outputs；预加载探针尽量用内存data URL，输出先登记再创建，结束后证明进程关闭再seal/精确删除。仅保留resources/result/deletion回执及版本控制的最小脱敏摘要，不留raw输出或凭据。禁止/tmp顶层散落、新容器/卷/网络/数据库、旧资源清理、force/prune。

业务合同、独审和清理分别通过才收尾；失败首因不改判。未知归属/身份变化/执行不明保留现场。证据负责人主代理，2026-10-24复核，复核日期不授权自动删除。

明确不做：A225、ERP full、A224/A153重跑、实际回归执行体量扩容或来源集合重构、历史2236缺链修复、共享服务操作、旧保留项清理、push或部署。列表通过只证明列举，不是业务或发布验收。

## 2026-10-24 完成凭据

旧列表/帮助只读分支、保持的执行守卫、38项新合同及12项受影响合同已通过，两位只读子代理分别完成代码复审和精确清理验收。实际范围、治理检查、耗时与预算见[本包验收](../验收报告/验收报告-A226旧列表只读入口修复-20261024.md)及其摘要；本包只做一次本地提交，不push，A225继续未动。
