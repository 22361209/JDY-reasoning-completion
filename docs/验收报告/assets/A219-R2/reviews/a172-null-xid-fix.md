# A219-R2 A172 reverse 空 XID 修正交接

2026-10-05。仅主脚本和直接离线测试有本次修改；未运行真实 API/DB/Docker/suite/browser，未 commit。旧 targeted-01、targeted-02 及历史 A172 FAIL 均未改写。

## 官方语义与当前证据

PostgreSQL 16 文档说明永久 XID 在事务首次写入时分配，每个事务另有虚拟事务 ID；活动事务不必已经有永久 XID：[Transactions and Identifiers](https://www.postgresql.org/docs/16/transaction-id.html)。pg_stat_activity 的 backend_xid 是该后端的顶层事务 ID（若已有），同时单独给出 backend_start、xact_start、query_start：[pg_stat_activity](https://www.postgresql.org/docs/16/monitoring-stats.html#MONITORING-PG-STAT-ACTIVITY-VIEW)。

pg_locks 的 transactionid 是被等待的目标事务 ID；等待行锁时通常表现为等待持有者的永久事务 ID，而不是要求等待者自身已经有永久 ID：[pg_locks](https://www.postgresql.org/docs/16/view-pg-locks.html)。因此不能把“reverse 等待 audit 的永久 XID”推成“reverse 自身永久 XID 必须非空”。

本次只读核对 `verification/a172/3ec34c9517da2fe5/winner-barrier.json`：observationDelayMs=2501，receipt=PASS/CHAIN_CONFIRMED，audit=200，reverse=409；holder XID 77626，audit XID 77627，reverse 自身 XID=null、三时间身份均存在，reverse 硬等待目标 XID=77627；本地私有 actor drain/holder absence/cleanup 全成功。当前证据与上述官方语义一致。旧错误是本包收据校验额外要求 reverse 自身 XID 非空，不是这次锁链或业务返回未成立；这不倒推首次历史 A172 失败的原因。

## 最小改动

- `scripts/a172-purchase-planning-concurrency-regression.mjs:185`：reverse.pid 必须为大于1的整数，且不同于 holder/audit。
- `:187`：backendStart、transactionStart、queryStart 都必须是非空字符串。
- `:194`：reverse.transactionId 仅允许显式 null 或数字字符串；undefined、空串、其他格式/类型仍拒绝。
- holder/audit 非空 XID 身份约束不变；reverse.blockingPid/audit.pid、reverse.blockingTransactionId/audit.transactionId、同数据库与用户、active+Lock不变。
- 精确 JDBC query、pg_blocking_pids、未授予 transactionid ShareLock 匹配 audit.backend_xid 的 SQL 完全不变。200/409、状态与缓存/权威数量、finally 收束不变。
- 未增加 virtualxid 查询。这里在 holder 尚未释放的同一完整 receipt 中辨认当前 reverse 等待，已有 PID+backendStart+transactionStart+queryStart、精确 SQL 和目标硬边；再加虚拟 XID 会增加 SQL/证据结构而未弥补已知缺口。本修正不把空 XID 当作通配身份。

## 本次离线验证

- node --check 两文件：PASS。
- node --test scripts/tests/a172-lock-barrier.test.mjs：9/9 PASS，0 FAIL，83.144666ms。
- 新增合法 reverse null XID 正例；缺失时间/PID、非法自身 XID、错误阻塞 PID/XID、缺失数据库/用户、错误 state/waitType 仍拒绝。
- 现有 classifyRunScopedAdminUsage 对实际主文件：violations=[]；本地依赖仅已批准的 regression-auth.mjs。
- 将上述历史真实 receipt 读入纯函数进行离线只读回放：新校验接受。此操作不写原证据、不重分类旧 FAIL，不等于专项真实 PASS。
- git diff --check：PASS。
- 独立只读 delta review：无阻断，业务断言/硬边/收束均保持。

## 冻结

| 文件 | SHA256 |
|---|---|
| scripts/a172-purchase-planning-concurrency-regression.mjs | f7e8d3f5eeb2b563c50016c06f9ab6182c83a4d8096aae07ad978bd0d0a59244 |
| scripts/tests/a172-lock-barrier.test.mjs | cd8183debeac0c13f2c458b72c068c731b64ffa918863114b1ac82a81a0462f5 |

相对前次已冻结 index，本次 main 10新增/1删除、test 21新增。下一步由 root 纳入新冻结后统一标准验证，仍须完成正常 winner 全部业务断言、故障注入收束及父八收尾；本子代理停止写入等待实际结果。
