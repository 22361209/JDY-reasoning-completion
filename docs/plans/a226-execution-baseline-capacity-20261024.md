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
# A226 依赖修复：真实执行基线体量

2026-10-24 00:14上海开始，main基线`721516f9`、工作区干净。用户明确授权修复真实执行被512MiB上限阻断的问题并复查验收，不重复询问；A225先别动。本包只修该执行基线依赖，不启动其他产品任务。

墙钟unbounded，预计30–60分钟；沿用100,000,000 token与user_authorized_20261023_a226_100m_tokens，累计不清零，当前无活动Goal故本轮精确消耗不可读。A226上限10提交、已用4、本包预计1；并发3、累计子代理unbounded，主代理唯一写共享代码/docs/config，子代理只读。ERP full额度0；70%token/10提交停止边界保持，不因时间/压缩次数停止。

## 范围与验收合同

1. 保留完整跟踪文件集合、HEAD/index/配置/源码字节/身份检查，不通过删历史、排除文档或放宽来源/所有权校验解决体量阻断。查清512MiB在捕获、验证、持久化、子进程capability各路径的用途，区分整仓I/O预算、单文件及内存限制。
2. 优先采用有界分块哈希和独立总量预算：拟整仓2GiB、单文件512MiB、每次读取最多1MiB，保留20,000文件及8MiB元数据限制；基于当前约515MiB规模提供有限增长余量，不设环境变量/CLI绕过。实施前由只读建议校核，确有必要的同目标细节选择由主代理负责。
3. 针对性合同覆盖超过旧512MiB的真实仓库完整捕获/复核/持久化/capability，原负例（内容/身份/链接/配置/HEAD/roster/未跟踪源码）及新增分块、边界、超限、读中漂移拒绝。真实runner非list路径通过原基线守卫后，在服务/锁/业务前由探针停止，证明解除本问题，不冒充smoke/area/full业务通过。
4. 现有完整性合同必要适配到登记临时根再执行；必要只读入口/准备兼容验证按实际影响选择，不运行共享服务、ERP full或无关业务。每阶段一次目标门禁，失败或代码修正仅补验受影响项。
5. 一次独立代码review、独立清理验收、manifest/文档治理/diff/源码绑定检查，本地独立commit。历史2236缺链保留，不因治理旧错扩大任务。

允许路径：execution-integrity helper及直接合同、必要入口合同适配、当前指南/计划/交接/验收及索引；子进程守卫仅在直接兼容确有必要时可改并补验。禁止更改产品逻辑、manifest/scope/delivery、历史矩阵、已接纳业务脚本/报告，禁止A225、push、部署、full、共享服务或旧资源操作。

## 资源与清理

创建前登记意图，复用RunResources，临时脚本/合成Git仓库/稀疏数据/持久化基线/私有capability/日志与有限子进程集中在verification/runs/A226/<UUID>/，内存探针优先。证明关闭后seal并精确清理，只保留最小resources/result/deletion及版本控制的脱敏摘要；不在/tmp顶层散落。失败首因不改判，未知归属或活动身份保留现场，不force/prune或清旧残留。主代理负责，2026-10-25复核日期不授权自动删除。业务合同和清理分别通过后才收尾。

## 2026-10-24 完成凭据

容量20项、原完整性合同及列表38项一次通过；真实约540MB仓库完整往返及非列表入口基线已实际验证，未进入服务/业务阶段。独立代码review和精确清理分别通过；细项、预算、治理及耗时见[本包验收](../验收报告/验收报告-A226真实执行基线体量修复-20261024.md)。仅本地独立提交，A225不动，不push。
