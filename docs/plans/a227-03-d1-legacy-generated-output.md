---
taskKind: governance
roadmapItemIds: []
roadmapGateId: null
taskId: A227-03-D1
timeBudgetMinutes: unbounded
goalTokenBudget: 15000000
maxCommits: 10
maxConcurrentSubagents: 3
maxTotalSubagents: unbounded
maxFullGateRuns: 0
outOfScopePolicy: record-and-stop
---
# A227-03-D1 旧分层入口的生成物输出隔离

状态 planned，未激活；当前唯一活动包仍为 A227-03。本记录不授权并行实施、重跑历史门禁或修改历史验收。

A227-03 实测发现 Spring Modulith 1.4.12 注解处理器不读取 Maven 的 build.directory，而以 cwd 的 pom.xml 判断后固定写 target/generated-spring-modulith/javadoc.json。缓存字节码已核实；旧 scripts/run-layered-regression.mjs 同样只传 jdy.build.directory，静态上存在同一输出路径问题。未核查全部历史运行，不能倒推历史产物是否改写。

后续激活时先冻结准确基线和受影响入口，复用已建立的显式 Maven profile 或等价的处理器参数，将生成物放入登记的任务 build 树，保持注解处理与业务断言。必须有原输出 metadata/内容摘要前后证据、准确临时资源清理和独立审查；只运行一次所需定向门禁，失败或新 diff 仅补受影响项。

墙钟和累计子代理 unbounded；沿用全目标 15,000,000 tokens 累计计量、不重置，单包最多 10 提交、同时 3 个子代理、full 0，70% 停止规则保持。激活前另冻具体实现路径、命令、资源和验收集合。原服务/原数据、历史报告/保留资源、其他业务、push、部署、全量回归不在范围。

当前未实施、未测试、未提交独立修复。A227-03 的 owned 显式 profile 已修本包路径，不将它冒充旧分层入口已完成迁移。第三次试运行留下的既有生成文件保留记录和恢复未证实状态，仍见 A227-03 任务包，不在本计划中自动删除或重写。
