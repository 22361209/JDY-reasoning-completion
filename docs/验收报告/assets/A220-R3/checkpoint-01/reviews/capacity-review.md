# A220 岗位回归 Docker intent 容量只读核对

结论：**当前没有已证实的“28 组必然超出 1,024”阻断；估计不确定。** 这不等于证明完整 28 组必定处于限额内。本次不建议改变守卫额度，也不建议省略断言。

- 当前 `scripts/helpers/regression-child-process-guard.mjs:194` 固定 `maximumDockerIntents = 1_024`。同文件 `:1887` 起在 Docker launch 前检查 signer 累计 intent；已完成调用不返还额度，四域同一个子进程并不按域重置。
- `verification/regression-tier-area-security-only-a220-document-role-regression-latest.json` 的 run `2981f62a347249888af82f52fde91291`：公开 invocation evidence `available=true / sealed=true / partial=false`，Docker `intent=624 / completed=624 / aborted=0 / pending=0`。该公开对象仅提供全子进程汇总，没有域或阶段维度，不能把 624 当作一个域的重复成本。
- `scripts/a220-document-role-regression.mjs:636` 起四域入口复用 `fixture.roleActors`；角色身份只在首次出现时创建，随后域复用。账套、主数据、角色建立和最终完整清理同样不是每域重复。因此销售 7 组加采购准备及完整清理的 624，不能乘以 4 推断完整组数。
- 同脚本 `:82` 的业务快照在一条 SQL 内聚合多张表，不能把表数当 Docker 调用数。`deniedWrites`、实际截图前后比对、`setRole`、输出和每组收尾确实会继续增加调用；但锁清理、Redis 会话核对等含状态分支。本次未取得精确阶段计数，也未完成一个超过 1,024 的保守静态下界，故不作必超判断。

只读范围：当前岗位脚本、当前 guard、当前 auth helper 的 login/logout 路径及上述公开父结果。未执行测试、浏览器、DB/API、服务或 Git 操作；未改变仓库文件；未读取大型历史或私有调用明细。本结论只回答是否已有证明充分的必然阻断，不为运行结果或额度充足作保证。
