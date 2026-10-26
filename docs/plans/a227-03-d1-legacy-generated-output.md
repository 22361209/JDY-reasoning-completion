---
taskKind: governance
roadmapItemIds: []
roadmapGateId: null
taskId: A227-03-D1
timeBudgetMinutes: unbounded
goalTokenBudget: unbounded
goalTokenAuthorization: user_authorized_20261026_a227_unbounded_tokens
maxCommits: 10
maxConcurrentSubagents: 2
maxTotalSubagents: unbounded
maxFullGateRuns: 0
outOfScopePolicy: record-and-stop
---
# A227-03-D1 旧分层入口的生成物输出隔离

状态 accepted（2026-10-26，以本轮独立本地提交成功为生效条件），第1/10提交、full0；验收后恢复A227-04。A227-03仍挂起，不恢复其未验收stash。此次提交一并保留用户纠偏后的任务切换记录，不计父包性能交付。

本次冻结：基线8c5ae953；Root只改`scripts/run-layered-regression.mjs`的Maven参数，增加现有`-Powned-regression-runtime`，以及该入口在`config/test-execution-policy.json`中的源码摘要。注解处理器、测试体、fast原3类32例、manifest及超时不改。复用现有runner的一处`verification/runs/A226/<UUID>/`登记与清理，不为此扩展资源scope或新造runner；该根由runner先记意图再创建，Maven输出、私有日志与tmp均归其准确清理。实际门禁仅`node scripts/run-regression-tier.mjs fast`一次，外层内存快照核`backend/target`全部已有路径/身份/内容摘要前后相同；核本轮删除清单包含任务build内的Modulith生成物。并行子代理只读独审，不运行第二批。

本包最多10次本地提交（当前0）、full0、不push/部署；墙钟、token与累计子代理unbounded，最多同时2个子代理。沿`user_authorized_20261026_a227_unbounded_tokens`及提交70%取消授权，取消对应停等，保持每包10提交和原安全边界。范围外失败记录独立事项，不在此包顺修。验收为原32例及清理通过、原target无新变化、独审通过；这仅使旧入口可安全用于后续批次，不计性能优化或全测试完成。下面历史立项说明保留，旧预算由本次授权覆盖。

A227-03 实测发现 Spring Modulith 1.4.12 注解处理器不读取 Maven 的 build.directory，而以 cwd 的 pom.xml 判断后固定写 target/generated-spring-modulith/javadoc.json。缓存字节码已核实；旧 scripts/run-layered-regression.mjs 同样只传 jdy.build.directory，静态上存在同一输出路径问题。未核查全部历史运行，不能倒推历史产物是否改写。

后续激活时先冻结准确基线和受影响入口，复用已建立的显式 Maven profile 或等价的处理器参数，将生成物放入登记的任务 build 树，保持注解处理与业务断言。必须有原输出 metadata/内容摘要前后证据、准确临时资源清理和独立审查；只运行一次所需定向门禁，失败或新 diff 仅补受影响项。

墙钟和累计子代理 unbounded；沿用全目标 15,000,000 tokens 累计计量、不重置，单包最多 10 提交、同时 3 个子代理、full 0，70% 停止规则保持。激活前另冻具体实现路径、命令、资源和验收集合。原服务/原数据、历史报告/保留资源、其他业务、push、部署、全量回归不在范围。

当前未实施、未测试、未提交独立修复。A227-03 的 owned 显式 profile 已修本包路径，不将它冒充旧分层入口已完成迁移。第三次试运行留下的既有生成文件保留记录和恢复未证实状态，仍见 A227-03 任务包，不在本计划中自动删除或重写。

## 本次验收（上段为历史立项状态）

唯一生产改动为Maven增加现有输出隔离profile，入口登记SHA同步；测试体、注解处理、断言、选择及timeout均未改。代码独审PASS。一次原fast运行`b1a83265-6a97-4159-bbd3-8fc4a03042ca`：32/32，首错null，business/cleanup PASS；内部setup0、Maven执行8604ms、清理1325ms、总10236ms，外层Node命令至退出10684.551583ms。原`backend/target`1175项的路径/身份/元数据/文件内容前后完全相同，快照SHA256为`01b40091100fffd2216b07310b87611493e4aa016cb3311cc1497b3b29160ced`。这是输出隔离验收，不宣称提速。

独立资源验收PASS：1033项删除计划/回执路径、身份及顺序一致且全缺失；本轮`build/target/generated-spring-modulith/javadoc.json` inode157838713已准确删除，三个生产树及临时凭据/日志无残留；5个登记PID及2个PGID均缺失，最终根lsof无句柄，lease准确释放，561来源复核匹配。原javadoc inode117843849、SHA`92e150c9b41d7e7d420cb97f030359f073cb565b9b898d6ff2f3b55dd6be13dd`保持，旧历史恢复未证状态不变。独审未重建主执行者运行前快照。

最小回执留在准确run根：resources SHA`1c304a99741592417a5e71fcf833618a95335c305b12e20f02be8e780a8ad9fe`，result SHA`a55c305df1979bec1747676ae73b654786d37605021ab4db097fd8c46042ce8f`，deletion SHA`76688886621f9e73a78a6c3435ed73390696cafec9c7a626f661c9367a5dc8df`。登记检查1030项通过，仍966未测/64未决/0可信measured；当前任务快照检查和diff空白检查通过。无新增范围外失败，不运行full、不push、不部署；下一步恢复A227-04的28类现有JUnit批次。
