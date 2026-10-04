# A214 / A167 docker.pending=9 只读复核

结论：本次 `pending=9` 可由既有 guard 对 9 次预期 SQL 拒绝的记账方式完整解释；它不是“仍有 9 个活动进程”的计数。父级闭合协议独立核对这些未完成标记的 lease，本轮已发布 5/5 PASS、Docker/process 闭合和锁释放均通过。现有证据没有显示真实未闭合残留，不需要为这个计数重跑、清理或修改 guard；原 pending=9 必须保留。

精确逐 intent ID 对应仍没有事后证据：当前可用的是原结果内嵌的拒绝日志与已验签 ledger 的安全摘要，没有保留可供本次重验的逐调用原 ledger/ACK。因此结论是源码路径、负例数量和已发布闭合证据一致，不声称已逐 ID 重放核验。

- 父 run：`fc194b70d2504bd1bbd32eb7bb29eec1`；A167 token：`fcc3a99570e3`。
- 原父文件：`verification/a214/system-remaining-05/parent-summary.json`；SHA256：d2b0c3ec83386e6ab42dc141192b4c96722f286b8ff60296e2e65dd431a4837a。
- 原 A167 文件：`verification/a167-migration-isolation/a167-migration-fcc3a99570e3-result.json`；SHA256：6dd4ecf143438d13463386f49a560a13b1617ca8a19aaf8ecde2495581fc9992。
- 父保存的 A167 ledger 摘要：bytes=439719，SHA256=`cb61c7e25f6d46d6a44871d1c75ebafee15bd94b07eca92faccba46757355645`；sealed=true，partial=false；Docker intent=439、completed=430、aborted=0、pending=9；spawn.pending=0。

`regression-detached-spawn-ledger.mjs:467–479` 定义 pending 为 intent−completed−aborted；active 同样是累计 intent−aborted，不是存活进程数。`455–458` 的 requireClosed 拒绝未闭合 spawn、无 seal 或截断记录，没有要求 Docker pending=0；`323–334` 的 seal 固化计数，`314` 禁止 seal 后追加记录。

`regression-child-process-guard.mjs:1841–1864` 在运行 Docker 前写 intent；`2188–2195` 仅在 originalExecFileSync 正常返回后写 completed。`2196–2203` 对异常仅在 status、signal、pid 全无时写 aborted；已经启动并非零退出的 SQL 调用保留 pending。`2222` 将改写同步到 Node ESM 导出，覆盖 A167 导入的 execFileSync。该文件 `317–324` 的容器 wrapper 先 wait 工具，写 DONE，再原样返回 tool_status，因此工具已经结束且返回 SQL 错误，仍可留下 ledger pending；它不等同于在运行。

A167 `165–172` 通过 Docker execFileSync 执行带 ON_ERROR_STOP=1 的 psql；`175–183` 的 expectPsqlFileFailure 必须捕获异常并匹配预期错误。下列九处各执行一次，该 run 的 `upgrade` 对应字段均保存了预期 ERROR 日志；945 个断言中还恰好有九个成功的 `expected migration refusal was not reported` 条件断言（这是断言标签，不是失败记录）。

| 结果字段 | A167 源码行 | 本轮匹配的拒绝 |
|---|---:|---|
| v122MissingLiveTableRefusal | 1567 | V122 required live table is missing / stock_count_loss |
| v122BadLiveShapeRefusal | 1589 | V122 preflight live remark column contract mismatch / purchase_in |
| v122MissingBackupNamespaceRefusal | 1620 | V122 registered backup schema is missing |
| v122BadSparseBackupShapeRefusal | 1642 | V122 preflight backup remark column contract mismatch / purchase_in |
| v123MissingLiveTableRefusal | 1723 | V123 required live table is missing / production_completion_line |
| v123BadLiveShapeRefusal | 1748 | V123 preflight live line remark column contract mismatch / production_task |
| v123MissingBackupNamespaceRefusal | 1782 | V123 registered backup schema is missing |
| v123BadSparseBackupShapeRefusal | 1804 | V123 preflight backup line remark column contract mismatch / production_completion_line |
| unsafePaidRefusal | 1885 | V120 refused settled active payable reversal |

V122/V123 各拒绝后的零部分 DDL、回滚与夹具恢复断言均在本轮结果内；unsafePaid 之后 `1890–1896` 校验原状态不变再删除本测试夹具。另两个 V120 拒绝 `1348/1414` 走 `228–249` 的 backend-test.sh / Flyway 路径，不产生这里的 Docker psql intent；不能把 11 次总负例直接当作 Docker pending 数。

父级闭合采用独立机制：

1. `regression-docker-lease-watchdog.mjs:67–95` 读取签名 ledger，对 pendingDockerIntents 执行清理，并以 completedIds + cleanup.cleaned 形成 cleanedIds。它不回写已 seal 的 ledger，所以成功收束后安全摘要仍为 pending=9。
2. `regression-docker-lease.mjs:58–77` 按 lease 环境标记检查容器进程，并关闭匹配数据库 backend，确认后才写 CLOSED；`245–274` 对仍活动的 PID 进行身份核对及收束，最终再次检查 lease 进程；`671–708` 核对 cleanup Docker exec 退出码为 0 及容器身份未变化。这些是本轮原协议执行的源码依据，本次没有重新进行运行态探测。
3. `run-regression-tier.mjs:3380–3403` 读取 requireClosed ledger，将全 dockerIntents 和 completedIds 交给回执校验；`regression-docker-lease.mjs:792–814` 强制 run/guard/ledger/trigger 匹配，intentIds、completedIds 和 cleanedIds 分别匹配预期（cleanedIds 必须覆盖全部未 aborted intent），且 sealed=true、partial=false、ok=true、errors=[]。父在 `3412` 才标记 dockerLeaseClosureVerified。
4. 父闭合错误会使 Docker closure 为 false（`run-regression-tier.mjs:765–773`），计入 infrastructureBadCount，阻止 verifiedOutcomeOk（`1150–1161`）。本轮原父结果确为 true；A167 自身 cleanup 同时记录两库 drop 成功、DB residue=[]、Redis remaining=0、processesClosed=true、processResidue/errors/forcedProcessKills=[]，三个 migrationExecutions.processStopped 均 true。

证据边界：ledger 有密码学签名；ACK 是绑定 runId/guardToken/ledgerFile 的受控 JSON 回执，不是签名 ACK（`regression-docker-lease.mjs:752–757`）。成功收束会删除 durable ACK（`run-regression-tier.mjs:3414–3416`）并删除 ledger；没有原件时不能事后映射九个具体 lease ID、重验签名链，或断言各 lease 当时是 DONE、ACTIVE 还是 CANCELLED，也不能从当前摘要推导每条 SQL 的数值退出码。

建议收口：保持已发布 PASS 及原 pending=9，不改归档数字、不新增运行态清理、不重跑门禁。将本说明作为该计数的源码语义和负例日志核对补充；若归档需要表述，使用“九个 Docker intent 未由 guard 写 completed，已按父级 watchdog 协议完成闭合”，并保留上述逐 ID 证据限制。任何可观测性改进另列后续任务，不在当前 A214 diff 扩围。

本次只读源码及已有结果内嵌日志；仅写此临时报告，未访问 DB/API/Redis/runtime，未运行门禁或验证器，未修改仓库、已有 staging 或后续 A141 状态。
