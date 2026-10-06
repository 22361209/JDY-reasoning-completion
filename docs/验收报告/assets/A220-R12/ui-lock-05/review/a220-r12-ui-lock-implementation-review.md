# A220-R12 UI 编辑锁实现：冻结来源独立只读 review

结论：**BLOCKED，当前三个来源不发 STATIC_ACCEPTED。** 新 SQL 路径与主要归属/闭合约束已落地，发现两处需窄修：HTTP expiresAt 采用未经真实 serializer 证明的微秒精度假设；main 未拒绝有过期清理副作用的 GET 锁状态操作。root 已收到并确认分别核本机真实 serializer、补接线；修订后只需审这两项及关联合同增量，不重开既有业务/CAS/认证框架。

本次未运行源码、合同、DB/API/浏览器/进程或读取 private；只读三个实际 diff、61 项公开结果、直接相关 DocumentLockService 字段/SQL及必要依赖声明与配置引用，另核 docs09/docs12 当前范围。唯一写入为本 `/tmp` 报告。R12 第4/10检查点、full0，main9/10/full2/2及旧 FAIL 均不变；不是业务验收或新 selected 授权。

## 精确来源

| 路径 | SHA-256 |
| --- | --- |
| scripts/a112-table-core-scroll-regression.mjs | `3ed037935a072a5f4216c54ca4f0cf819fd4dcd066c0dc1b8479b827d7aa18f6` |
| scripts/helpers/a112-owned-fixture.mjs | `d15f25acf31abaebeeb5f228c0aa1900266988e651fa00f6c4de60e5f109f09f` |
| scripts/a112-owned-fixture-contract.mjs | `93fe0f1bcd3a12a7365a30fee4a55550395bf20b793586084e5c43218c9e0cb6` |

## F1：HTTP 日期精度模型未绑定实际响应序列化

位置：helper 120 行；offline 145–153、171–180 行；直接生产来源 `DocumentLockService.java:63,180,202–212`。

helper 将 HTTP `expiresAt` 和 PG `expires_at` 各自规范为六位微秒后要求完全相等。offline 正例直接构造 HTTP `.123456Z`，并把差一微秒设为 HTTP 拒绝例。这证明模型里的严格比较，尚未证明真实接口会输出六位微秒。

实际 acquire 用 SQL `now()` 生成 PG 时间；响应 `expiresAt` 是 `JdbcTemplate.queryForList` 返回值原样装入 Map，并没有显式转成保留微秒的字符串。本机依赖声明为 Spring Boot 3.5.15；直接配置检索未发现为此字段提供微秒格式的转换。JDBC Timestamp 到 JSON 的实际格式/精度必须按当前 serializer 证实。若实际 HTTP 只输出毫秒，则 PG `.123456` 对 HTTP `.123` 会使当前 120 行拒绝正常 acquire，重复形成已创建锁但未获清理权限的 FAIL。

本代理未运行 Java/serializer，不将这个“实际接口格式未证明”的风险冒称已经复现的 HTTP 失败。root 已承诺用当前依赖纯本地核实际输出。最小修正是按该确证的 HTTP 表示校验 HTTP expiresAt；PG 完整七列、acquired/expires 的30分钟关系、owned full-row CAS、原行到期恢复许可仍保持微秒。不得用毫秒投影决定原锁是否已经过期，也不得改生产锁服务来迎合测试。关联合同应分开证明“真实 HTTP 表示能匹配对应 PG 行”与“PG 行或恢复截止差1微秒仍被拒绝”。

## F2：GET 锁状态操作仍绕过唯一 acquire 登记

位置：main 387–396 行，尤其 390 行的 `!['GET','HEAD'].includes(request.method())`；helper 68–86 行沿 method 判定 unknown write。

当前只有非 GET/HEAD 才进入 `beginUiLockRequest`。因而 `/api/document-locks/...` 的 GET status 被普通 request lifecycle 接收，不查精确意图，也不 latch unknown。直接锁服务 `cleanupExpired:216–218` 会删除全表已过期锁；已审设计明确除两个 acquire 外，不给其他锁操作许可。当前代码不满足该边界，即使现有 UI 流程通常只有两条 acquire，也不能声称其他锁操作已经全部拒绝。

最小修复是在当前本机 API request 分类中，把 document-locks 路由的任何方法都纳入严格意图校验/拒绝；只有精确 POST acquire 可通过，其余 GET status/HEAD/DELETE/override/额外 key 一律置 unknown，仍同步登记原请求以完成 drain，不改变普通列表 GET。补一个能覆盖 main 实际分类/接线的 GET-status 反例；仅调用 `assertA112LockRequest` 并证明它会拒绝 GET，不能证明当前 main 会调用它。

## 已检查且本轮未发现其他阻断的部分

- **请求与私有归属。** main 200–217 的两次明确打开，分别先调用 `planUiLock`，等待对应 response，然后 operations.drain 与 `assertUiLockAcquired`。helper 317–329 同时校完整 actor 锁图等于已登记 ACQUIRED 行、目标复合 key 当前不存在；单据来自已完成 CREATE/AUDIT，自有种类各一次。请求同步从 INTENT 到 REQUESTED，重复请求被拒绝，不凭 billNo 前缀、actor身份或 HTTP200 单独认领。
- **原异步操作未被代替。** helper 76–87 将 finished 与 complete 回调放进同一受 tracker 观察的原操作；正文 pending 仍计入 pending。main 403–407 取得实际 cookie、读取完整正文、先私有保存原响应，再解析并交给 fixture；helper 341/344 在校验前分别保全 receipt/PG row。失败沿 unknown 永久 latch；failed 之后不得接纳后续成功正文。完整 row、receipt 不进入公开 fixture.evidence。
- **实际锁字段。** `holderName`、holderUsername、actor UUID、displayName 与真实7列逐项核；没有造锁 UUID/version/session 列。PG acquired_at 不早于 baseline，完整 acquired/expires 保留微秒并验证30分钟关系。F1 只针对 HTTP 表示假设，不否定 PG 内部精度保护。
- **原锁集合。** capture 同一 REPEATABLE READ 返回 baseline originalLocks 与原保护摘要。`validateA112LockClosure:127–154` 校 actor图恰等登记行、原复合键唯一、当前每个原行完整等于初始行，拒绝新增/替换/漂移；只有精确 missing 且已在首次 confirmed acquired_at 前到期才返回恢复集合。其余104表保护保持，原37行没有按过期直接豁免；零锁旧直接模型兼容支路仍要求零owned锁且原保护完全相等。
- **SQL 是单事务前后两套保护。** 443–471 绑定当前 protected/owned完整摘要、context/余额/编号/日志并锁105表；480–483 按 actor+精确复合键删除锁、核数量，然后 PG typed 恢复精确 missing。全行 CAS 已在同一 ACCESS EXCLUSIVE 临界区前置执行，DELETE 无需再重复七列 predicate；没有仅按 holder 批删。typed r.* 与冻结的实际7列类型及 metadata CAS 相容，没有 ON CONFLICT/覆盖更新。
- **提交后核原 baseline。** 488 行使用 protectedAfterPlan；501 行唯一生产 caller 来自 validated.lockRestore 与 baseline.protected，不接受外部 arbitrary restoreRows。原行、owned图零、余额/编号/日志/metadata各自受原规则保护。收据区分业务行、owned锁、恢复原锁和总owned删除；真实成功路径应为业务56+锁2，总58，恢复数另计。
- **未知事务和后验边界未减。** SQL UTF-8 `<120KiB` 先于 commitAttempted；完整 before/receipt/after 都先保全再断言。COMMIT异常仍 unknown，不重放；browser物理终结、第二次drain、fence CLOSED0、无cleanup failure之后才清理；actor仅在业务清理成立后闭合并再核原图。九个截图调用及原 UI/列表/滚动/宽度/筛选断言未删；main diff仅局部登记/观察与两次click接线。

## 61项公开结果及其适用范围

读取 `verification/a220-r12/a112-owned-fixture-contract.json`：`ok:true`、61个 checks，generatedAt `2026-10-06T18:56:00.985Z`，内嵌 helper SHA 精确为上述 d15f25…；新增32项接在原29项之后。源码实际 import 当前 helper，新增测试调用真实 helper/controller/lifecycle，并模型化 transport/PG 行；不是复制业务实现另测。

本次新增的确覆盖请求精确参数、正文仍 pending、坏session持久保存与unknown不清、错误 holder/字段/时间、原锁增改/缺失/首个acquire微秒边界，以及完整 controller 的预存actor锁/重复request。公开结果自报helper pin，未内嵌本次 main/contract 文件 SHA；上表为本次静态核得的冻结来源。未读取新的 process/terminal，故不额外声称本代理独立核到实际 exitcode/耗时。

61项中 HTTP 时间均是手造表示，不能关闭 F1；纯 helper route 拒绝不能关闭 F2 的 main 接线。SQL现有 offline 项主要证明生成文本/守卫存在和尺寸，尚不证明新 typed恢复/复合键删除的真实 PG 执行。新增 PG 模型与一次实际 SQL 合同仍须按冻结合同独立完成，旧8项PASS不覆盖新增分支；本稿不因此增加额外full或重跑无变化门禁。

修复 F1/F2 后以新字节/新直接结果作窄增量复核。原61项当前事实保留，不改写为不存在，也不据其给予当前实现静态接受标记。

公开61项结果原件 SHA-256：`3802d2ed3c58d5ee079dcbfafc5592f13a18bd35e049d61e64f5c23019e9ba58`。本报告保持原三来源的阻断判断；后续 serializer probe 与修订来源另作增量报告，不覆盖本报告。
