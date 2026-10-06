# A220-R12 UI 编辑锁实现：HTTP/GET 接线窄增量终审

**A220_R12_UI_LOCK_IMPLEMENTATION_STATIC_ACCEPTED**

结论：下列最终三来源相对原冻结实现，只包含已指出的 F1/F2 修正及相应直接合同增量；两项阻断已关闭，未发现新增静态阻断。与原报告已审的登记、原请求终结、105 表锁内 CAS、精确复合键删除、原锁 typed 恢复及不重放规则合并，可给予这三个最终字节静态接受。本结论不是新 PG/selected 实际 PASS，也不批准额外 full。

## 最终来源与精确证据

| 路径 | SHA-256 |
| --- | --- |
| scripts/a112-table-core-scroll-regression.mjs | `2b9efd28cf1c75fb3fd6ca30d142edf8c0ed286fc1e5dbc53da8bf053500e68e` |
| scripts/helpers/a112-owned-fixture.mjs | `46718032cd8b0fb2cc5f34753112fc91b09452f48c5901ff61795e25c5ded37a` |
| scripts/a112-owned-fixture-contract.mjs | `e3fcccd52794e86ce7f7b01889cbc9607c77c33b0008a2ba3e62dc02fefadccb` |
| verification/a220-r12/a112-owned-fixture-contract.json（新63项） | `3802d2ed3c58d5ee079dcbfafc5592f13a18bd35e049d61e64f5c23019e9ba58` |
| verification/a220-r12/ui-lock-05/timestamp-probe-source.java | `6287fe433c4e907742b199cc3acd4907d7f33adfb3fbb2639795ce99c9ed244c` |
| verification/a220-r12/ui-lock-05/timestamp-probe-result.json | `594849138e1173dc71f7971dfbd11406afb0fe4e7acff058685ebf6299cf2d50` |

原阻断报告 `/tmp/a220-r12-ui-lock-implementation-review.md` 保持原字节，SHA `3daadcfd2c719917919698efa9679878177fbec66170877910078687a9bb3dac`。`before-http-delta` 的 main/helper/contract 三归档分别仍是 `3ed037…`、`d15f25…`、`93fe0f…`，与原审完全相等，故本轮只核对应 diff，没有重新全面审架构。

## F1 关闭：HTTP 表示按实际 serializer 校验，PG 权限仍精确到微秒

已读 probe 源码：直接实例化当前 Spring Boot 的 `StandardJackson2ObjectMapperBuilderCustomizer`，以 Jackson builder 创建 mapper，传入 `Timestamp.from(Instant.parse("2026-10-07T00:30:01.123456Z"))`，输出 serializer/配置/实际值。公开结果绑定该 sourceSHA，记录 exit0、0.367668 秒、stderr空；实际 `jdbcTimestampNanos=123456000`、DateSerializer、WRITE_DATES_AS_TIMESTAMPS=false，输出 `2026-10-07T00:30:01.123+00:00`。结果还记录实际 Java 与依赖 jars 的 pins。本代理只读结果，没有重跑 probe；它证明当前本机默认 serializer 行为，不冒称实际 HTTP 回执。

最终 helper 在原 120 行附近仅把 HTTP 时间检查改为三位毫秒格式，并与 PG 时间的毫秒投影比较。随后 PG acquired_at/baseline、PG expires_at 与精确30分钟关系仍使用保留微秒的规范值。`validateA112LockClosure` 的首次 acquire 截止、冻结七列、full-row CAS 和原锁恢复判据没有变。没有修改生产 serializer/锁服务，也没有把毫秒误差放宽到原行恢复权限。

直接合同以实测 HTTP `.123+00:00` 和 PG `.123456+00:00` 为正例；分别拒绝 HTTP 差1毫秒、未知六位HTTP表示，以及 HTTP 毫秒仍相同但 PG 到期时间差1微秒。原 PG full-row acquisition 微秒漂移、first-acquire 前后1微秒边界反例仍保留，故不是删除精度断言来掩盖失败。

## F2 关闭：有副作用的 GET 锁请求也受精确意图守卫

最终 main 390 行将条件改为：document-locks 路径，**或**普通非 GET/HEAD 请求，均调用现有 `beginUiLockRequest`。只有已登记、唯一的 POST acquire 能通过；GET status/HEAD/DELETE/override 等进入同一严格方法/路径校验后失败，catch 同时 latch main unknown 与 fixture unknown。该请求之后仍进入 requestLifecycle，同步拥有原终结 promise，未通过短路逃开 drain。

普通列表 GET 的原路径保持。新增第63项既绑定 actual main 中这一完整条件，又调用真实 request guard 拒绝 GET status。该项是实际源接线检查 + helper 反例，不是 browser 实测；本轮静态阅读确认条件确实位于正在使用的 request listener，非注释或未调用代码。

## 新结果与旧结果勘误

新公开 JSON 原子读取为 `ok:true`、63个 checks、helper SHA `467180…`、generatedAt `2026-10-06T18:58:57.985Z`。源码新增两项计数，旧HTTP精度反例按实测语义改写，其余原29及本轮已审锁协议反例保留。公开 JSON 自带 helper pin；本表另列静态核得的 main/contract pin。未另读取本次离线 process/terminal，不额外声称本代理核得离线运行耗时或 exitcode。

**原报告末尾结果 SHA 绑定更正：** 我先读旧61项正文，后取 canonical 文件 SHA 时，该路径已由 root 更新为新63项，因此原报告末尾的 `3802d2…` 实际属于新63项，不属于旧61项。现用一次读取的同一字节同时计算哈希并解析，确认：

- 旧61项原件已保存在 `verification/a220-r12/ui-lock-05/before-http-delta/a112-owned-fixture-contract.json`，SHA `a907b6f7a272d60fb37323a669e24ee52a764540272c4cc89055dbe7f88ae92f`；其 helper pin 是 d15f25…、generatedAt 是 `2026-10-06T18:56:00.985Z`。
- 新63项是本表 `3802d2…`，helper pin 467180…、generatedAt 是 `2026-10-06T18:58:57.985Z`。

这项勘误只纠正本代理跨时点取 hash 的绑定，不修改旧61项事实、原三来源阻断结论或原报告字节。

## 保持的边界

本轮只读安全源码/公开回执与归档，未运行任何测试、DB/API、浏览器、服务或进程操作，未读 private，未改 repo/verification。新源码下真实 PG 的复合键/typed恢复分支仍须按既定合同取得本次独立结果，再由干净来源及具体 plan/readiness 冻结后进行既定一次 A112 selected；旧8项 PG 及旧 selected 失败都不能替代或改写。主9/10/full2/2、R12第4/10/full0、原12/18状态保持。
