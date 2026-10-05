# A219-R2 A172 实现交接

2026-10-05。已读正式冻结合同；本子代理只写三份授权 A172 文件，未改 Java、共享 guard/auth/runner、A186、docs/config。未运行真实 API/DB/Docker/浏览器/标准 runner，未 commit。以下源码现已冻结，后续真实验证由 root 统一执行。

## 改动与源码位置

- `scripts/a172-purchase-planning-concurrency-regression.mjs:179` 固定脚本/helper/两份 Java 的 SHA，并逐字规范化校验两段来源锁 SQL。
- 同文件 `:191` 使用现有受控 spawn 的异步 SQL；无 stdin；等待 close 才完成 Promise，stdout/stderr 有上限，仅白名单结构进入证据。
- 同文件 `:224` 冻结单来源申请行和订单，校验唯一行、数量 1、DRAFT/AUDITED、零占用及无计划来源。
- 同文件 `:249` 强制场景自有隔离身份。唯一 marker、fixture hash、appName 预检绑定 holder；固定 holder/audit pid + backend_start + xid 等身份；正常场景观察故意延迟 2500ms，仍需真实三方硬等待链再释放。HTTP 不重试。
- 同文件 `:330` finally 等待所有已派发操作，私有身份 CLOSE_AND_DRAIN 必须 CLOSED/activeCount=0，确认 holder 不存在及身份清理完成；保留主错误，分别记录 cleanup 错误。
- 同文件 `:384` 独立故障场景在 audit 已等待、reverse 未派发时注入固定主错误。只接受唯一 FAIL/BARRIER_DEADLINE receipt、holder 正常 0 退出、audit=200、reverse 未派发和全部收束成功；核验最终状态及缓存/权威占用。证据 expectedFailureVerified=true 且 businessPass=false，不冒充正常业务 PASS。
- 同文件 `:449` 原 12 次普通并发保留；`:493` 原强制 winner 两项业务断言保留；其余超量、已审核草稿保存、计划取消、多行串行化断言保留。`:626` 顶层异常也等待全局派发集合并写 run 绑定 result。
- `scripts/helpers/a172-lock-barrier.mjs:43` 两段精确 JDBC SQL 加 pg_blocking_pids 和未授予 transactionid ShareLock 对应 blocker.backend_xid，排除仅队列软阻塞。`:73` holder 单一 SQL DO 有界协调，精确行锁在 EXCEPTION 子事务之前取得；循环刷新统计快照，唯一安全 receipt 后正常 ROLLBACK。正常及预期故障均不调用跨会话取消。
- `scripts/helpers/a172-lock-barrier.mjs:153` receipt 校验唯一帧、固定键与本 run 身份；`:189` 派发集合立即附 rejection observer 且保留原 Promise，由 allSettled 全收束。
- `scripts/tests/a172-lock-barrier.test.mjs` 七项纯离线边界测试；无真实运行调用。

## 离线结果与独立 review

- node --check 主脚本/helper：PASS；最后主脚本安全修订后主脚本语法复检 PASS。
- node --test scripts/tests/a172-lock-barrier.test.mjs：7/7 PASS，0 FAIL，78.427584ms。覆盖错误等待边、PID/事务复用、跨库身份、缺失/重复/错误 receipt、FAIL 不冒充 PASS、多候选/失活等待者、异常后仍等后发操作以及 Java 来源形状绑定。
- git diff --check 授权主脚本：PASS。
- 独立只读子代理 r2_barrier_identity_review：未发现 P1/P2；确认行锁在异常子事务之前、精确来源与等待链绑定、正常 FAIL receipt + rollback、私有 actor drain，不关闭父 suite fence。
- 离线证据只证明静态控制合同；不证明真实 PostgreSQL/JDBC/HTTP/fence 行为。

## 冻结 SHA256

| 文件 | SHA256 |
|---|---|
| scripts/a172-purchase-planning-concurrency-regression.mjs | be476dee883123f21730178b1da62267f830c604222dbde6ff829bde15166090 |
| scripts/helpers/a172-lock-barrier.mjs | edb9577e3b93b0cfcd776776fde0d13a1347222d8032c844d2bd12bd889d5de1 |
| scripts/tests/a172-lock-barrier.test.mjs | 468b77e1fa2d11117fd758b7994f4ccdd5fe4a8652ebbcb3efb6e4922de62d17 |

helper/test 当前为 untracked，root 在标准 runner 冻结前须将其纳入批准执行输入。没有修改共享运行 policy 来放行本实现。

## 同一批准 A172 专项的真实验收点

1. 实际 JDBC query 为源码规范化后的 `$1` 精确形状；PostgreSQL 16/jdy 能执行 DO、统计快照和硬等待链查询。若不匹配应保留失败证据，不放宽 LIKE 或改业务。
2. `verification/a172/<runToken>/winner-barrier.json`：唯一 PASS/CHAIN_CONFIRMED receipt，三方身份及两条硬等待边，observationDelayMs>2000，audit200/reverse409，chainAndResponsesVerified 与 businessPass=true，精确最终状态/占用及 cleanup 全成功。
3. `fault-barrier.json`：原 A172_INJECTED_AFTER_AUDIT_WAIT_BEFORE_REVERSE 保留，唯一 FAIL/BARRIER_DEADLINE receipt，reverse 未派发，holder code0，无 signal/spawnError/overflow；audit settled200，私有 fence CLOSED/0、holderAbsent、actorClosed、cleanup.ok；expectedFailureVerified=true/businessPass=false，最终申请/订单均 AUDITED且缓存和权威数量 1。
4. 脚本原全部业务断言和 12 次普通并发通过；全局 ledger 无 pending；父八项收尾、Docker leases 与 source freeze 验证通过。已知隔离业务 seed 按原合同保留，不将实体删除作为新要求。

旧 A172 FAIL 的历史根因仍未知；此实现修复当前可证实的观察窗口和收尾证据缺口，不回写旧结论。
