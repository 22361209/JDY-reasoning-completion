---
taskKind: governance
roadmapItemIds: []
roadmapGateId: null
taskId: A227-02-D2
timeBudgetMinutes: unbounded
goalTokenBudget: 15000000
maxCommits: 10
maxConcurrentSubagents: 3
maxTotalSubagents: unbounded
maxFullGateRuns: 0
outOfScopePolicy: record-and-stop
---
# A227-02-D2 缓存PostgreSQL镜像完整引用

状态in_progress。2026-10-26开始，基线7e76861f。A227-02恢复后的run70cd878b-8ece-4942-944c-1ed2cbba0ac2在准备阶段失败，JUnit及容器创建均0；其三个空目录清理PASS。该既有平台依赖独立处理，不改父包测试语义。

## 预算、范围与验收

墙钟/累计代理unbounded，Goal规划15,000,000持续累计；工具卡片仍blocked、最后计数1,067,957，不声称恢复计量。最多10提交，目标1，并发3；独审只读，root唯一写入。full0。沿用用户全测试治理与Docker启动授权。父包11路径已保全至准确stash de72b9b02b5f1f0667f06b33313da117463d2e49，验收提交后逐项恢复并仅移除此引用。

范围仅scripts/helpers/layered-regression-postgres.mjs中的镜像inspect实参、本包及最小报告/索引、docs09/12和总计划的当前依赖状态。把postgres:16规范为docker.io/library/postgres:16；返回同一缓存镜像ID，后续create继续使用该准确ID和--pull=never，所有权、tmpfs、端口、关闭与原服务保护保持。

验收复用已取得的只读同窗口证据：短引用失败，完整引用和准确ID成功且一致；一次独立diff及失败run清理核验。仅确认当前环境的缓存解析，真实创建/DB在父包恢复后由db:a86验证。单一常量修正不添加镜像源码的测试，不重复原成功fast或全量门禁。

不做：拉取/重标记/移除镜像，创建容器，修改或启动原服务/原数据，改变超时/断言/runner错误处理，full、历史清理、push、部署。没有新临时脚本/文件或外部资源，保全stash交接单独核验。

## 已有观察

Docker29.5.3、context desktop-linux。docker image inspect postgres:16返回exit1 No such image；完整引用与准确ID均exit0并返回sha256:081f1bc7bd5e143dbb6e487b710bbc27712cdcfaced4c071b8e47349aa1b4171。docker image ls同样列出postgres:16，原PG Config.Image为postgres:16且Image为上述ID；不能据此断言daemon内部原因。Redis短引用可查。原PG/Redis仍exited且准确ID保持。

## 验收检查点

一行diff与父包失败run清理获独立复核，无P1/P2；解析只读证据复用，不重复镜像查询或业务。代码/只读验收通过，本包无运行资源。实际45秒，见[报告](../验收报告/验收报告-A227-02-D2缓存镜像完整引用-20261026.md)；父包Git保全交接在独立提交后完成。
