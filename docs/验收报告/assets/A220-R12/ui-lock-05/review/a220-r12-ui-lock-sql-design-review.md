# A220-R12 A112 自有 UI 编辑锁与原锁恢复：只读 SQL 设计审查

结论：root 提出的“确证 acquire 登记 + browser/fence 终结 + 同一事务精确清理及原锁恢复”方向可行。它需要新增明确的锁协议和前后保护图，不能只取消当前零锁断言或将 `doc_edit_lock` 从 105 表保护中剔除。以下是实现时必须保持的具体约束；本稿是设计审查，不是当前候选源码验收、PG PASS、selected PASS 或新的运行授权。

root 告知 selected02 事故恢复实际 27.295 秒 PASS、37 原锁已恢复；本稿未重审该次恢复结果。原 selected02 FAIL、原主 full 2/2、主 9/10 及本依赖当前预算事实保持。旧设计稿的 API release 路径由本轮明确选择的 SQL 路径替代，不应两者同时实施。

## 读取范围与来源

仅读 `/tmp/a220-r12-owned-ui-lock-design.md`、当前 main/helper/PG 三文件的直接相关部分；未读取 private、DB/API/浏览器/进程/运行态或执行任何测试，未修改 repo/verification。

- main `scripts/a112-table-core-scroll-regression.mjs`：`2da87b0730b82f3963ae27daa97d1ae121fc7b4eb74f7e6935d1888cbc52e02d`。
- PG `scripts/a112-owned-fixture-pg-contract.mjs`：`c95d221a001985af24a5bf4f691cd461713b50b8b7efd5724a37da3d3b738e8a`。
- 既有设计稿：`dcfffae98249bf0af8008ebcd22af100d89f15f2048aface03b26230e61f4552`。
- helper 在本次读取期间已有 root 新增锁方法，读取末次 SHA 为 `a9f2c1cca7641643ce51f8a658689f0ab84d5702b720706317d84e56b9f566ef`；本稿不把其进行中的接线/SQL 当成冻结实现 PASS。原已审 `9a251…` 的业务 CAS 构造是设计对照基础。

main 当前 374 行把所有 non-GET/HEAD 置 unknown；493/536 行是两处应预登记的真实 open-document click；622–647 行已有 drain → 物理 browser.close → 再 drain → fence CLOSED → business cleanup → actor cleanup → 原图后验顺序。改动只需接入这两项明确登记的锁意图与相应正文观察，并扩展本地 helper 的锁保护分支。

## 必须明确的协议边界

1. **响应字段是 `holderName`，PG 对应 `holder_display_name`。** 既有设计稿已核真实接口使用 `mode:'editable'`、`locked:false`、`readOnly:false`、`overridden:false`、`holderUsername`、`holderName`、`expiresAt`。不要误等 `displayName` 响应字段。锁是 `(document_type,bill_no)` 复合主键，全部 7 列，没有锁 UUID/version/session 列；单据 UUID、type、billNo 与已完成 CREATE/AUDIT 的关系必须来自本次 fixture 登记。

2. **登记不等于获得清理权。** 仅允许第一张实际打开的 order 与 notice，各一次。click 前检查精确 key 原本无锁，并确认 actor 当前不存在未登记的其他锁；若发现预存/意外锁，先拒绝，不把 renew/覆盖当本次新 acquire。request 事件须同步认领唯一待完成意图并立即进入原 operations；实际 cookie 的异步取证、response.finished、完整正文读取/解析、私有记录及只读完整行核对均属于这个原操作。要明确等待该 acquire 达到 ACQUIRED，再让主流程离开这次打开步骤，避免正文仍 pending 却进入后续动作。

3. **完整回执和会话证明仍属必需。** 精确 origin/method/path，无 query/hash/请求 body；同一 browser context，实际发送的受保护 session cookie 与初始 apiCookie 一致。不要把 URL 合法或 context 曾 addCookies 当成已证明实际请求 cookie。同步 throw、header/body/transport 失败、非 200、200 readonly、holder/时间/PG 全行不符、重复/额外 acquire 都保留未决或置 unknown；unknown 只置位不清除。现有 `createA112RequestLifecycle.response` 只等 finished，目前尚不足以证明正文。新增观察器不能让 async event handler 脱离 tracker，也不能把诊断保存异常吞成成功。

4. **限制的是已知锁操作，不是泛化 HTTP 方法白名单。** 除上述两项 acquire 外，其他 document-locks 操作（包括已知会触发过期清理的 GET status）不得自动获得许可。DELETE release/override/refresh/第三个 key/非预期重复仍拒绝；本设计不新增 release API，不修改 auth 白名单或 UI 行为。公开只保存安全路由/标识、布尔、计数、摘要；cookie、完整 headers/原始正文、原锁全行继续只在既有 private journal。

5. **时间比较不得丢 PostgreSQL 微秒。** 缺失原行是否 `expires_at <= first confirmed acquired_at` 应用类型化 PG 比较，或严格保留微秒并统一 UTC 的比较；不要用普通 `Date.parse` 毫秒结果决定恢复权限。读取到的进行中 helper `a112Instant` 已朝保留微秒的方向实现，但本稿未验收整条接线/SQL。两个时间的等值转换、边界前后 1 微秒、带 offset 的相同瞬间都应有反例。

6. **“第一次确证 acquired_at”是保守边界。** 原锁若在第一次之后、第二次 acquire 之前才过期并被生产接口删除，应拒绝本轮自动清理；不能为让后验通过而换成第二次、最终 capture 时间或 now。缺失集合为空时不需要虚构时间许可。零/一个完整 acquire 的早期失败可按精确已登记集合安全清理；但业务成功验收必须仍要求两项 acquire、全部原 UI 断言和 9 图。任何未完成意图或 unknown 都不能走这种早期清理。

## 同一 SQL 的最小形状

baseline 的完整非owned锁数组必须与原 `protected.doc_edit_lock` 摘要来自同一 REPEATABLE READ 快照，立即私有保全；不允许 UI 后重建 baseline。baseline 37 是这次事实，不是未来运行的固定豁免值或固定删除数量。仍保护每次运行实际捕获的全部原行。

设 B 为 baseline 非owned完整锁，C 为清理前非owned完整锁，O 为已登记 ACQUIRED 全行，M 为 B 中当前缺失的行：

- 复合 key 唯一；C 中每行必须在 B 中且全部 7 列相同，禁止新增或同 key 替换；不能只看 count。
- M 必须精确等于 B−C；只允许 M 的每行满足上述首次 acquired_at 截止。原行仍存在但任一列变化也拒绝，不能删掉重插。
- 当前 actor 锁图必须与 O 一一完全相同，O 的 key/document/actor/receipt 登记完整且至多两项。继续捕获 actor 的全部锁，才能发现未登记同 actor 锁；不能仅查询两 key 后忽略其余锁。
- 除锁表外，原 104 表保护图、context/metadata/ACL、已登记完整业务图、余额、编号与 actor 日志仍按原规则验证。

SQL 在现有 105 表 ACCESS EXCLUSIVE 锁内，依次重新核 context、余额、编号、日志、完整 owned 图和**提交前当前保护图**，再做以下单事务操作：

1. 删除 O：按两列复合 key + 已冻结 7 列/全行 CAS，核实际删除数。即使前置整图摘要已核，也不得把 DELETE 写成仅按 holder 或前缀删除。
2. 保留既有 56 业务行精确清理与唯一 8 预留补偿、balance version/time 合法推进、编号保留策略。
3. 仅 INSERT M，以 `jsonb_populate_recordset(NULL::public.doc_edit_lock, ...)` 做 PG typed 恢复并指定实际 7 列；不使用 ON CONFLICT/覆盖更新/自动重试。插入数必须等于 M 长度，任何 key 冲突或约束变化整事务失败。
4. 核完整 owned 图 0，以及**提交后原始保护图**等于 baseline 的全部 105 表摘要，特别 `doc_edit_lock` 回到原完整 B。原余额/编号/日志各自受原专门规则约束，不因此宣称这些合法推进元数据回到旧值。

前置 current 与后置 baseline 是两套明确的参数/计划；当前生成器复用一个 `protectedPlan` 前后检查的结构必须窄改。不要沿用事故临时 SQL 的字符串替换作为生产 helper 接口。完整原锁集合、M、前后摘要之间必须由实际捕获与严格校验建立关系，不可接受外部任意 restoreRows 即生成授权恢复 SQL。

保留 `<120 KiB` UTF-8 完整 SQL 守卫（包括新 JSON/前后计划），生成和长度验证必须先于 `commitAttempted=true`。超限应保全状态并拒绝，不能改 stdin/抬高上限。所有 before/receipt/after 私有保存先于断言；尝试 COMMIT 后无完整回执/后验仍 unknown，保留 canonical/现场，不重放。

SQL/child 的计数要避免机械保留旧 56：56 是业务行，两项确证锁使实际 owned 删除总数成为 58；原锁恢复数另计，不抵扣为净删除数。PG 模型有其自己的业务行数，不能把模型计数当真实 56。后续 selected close/readiness 对 receipt 的最小同步更新须明确这三个含义，继续要求 actor closure 与父原十项。

## 新直接合同和 PG 的必要覆盖

既有 PG 文件 51 行锁 graph 为 FALSE、82/96 行锁表仍是通用 id/note/reference sentinel、110/114 行收据为 7 行，因此旧 8 checks PASS 不覆盖本次锁 SQL。新模型必须使用真实 7 列及复合键，类型/空值/唯一性与实际合同一致，保留原 public 105 表 before/after、schema owner/OID/metadata/full-row CAS、RESTRICT teardown、-c exit1 精确拒绝 marker、unknown 不自动 teardown 的边界。

最小新增覆盖：

- offline：精确 request+cookie/完整正文正例；错误路由/target/body/session/readonly/holder/重复操作拒绝；延迟或失败正文仍 owned、未知永久锁存；未完成意图拒绝；完整 acquired 行替换拒绝。
- 原锁集合：原行原样仍在、已到截止而缺失后精确恢复；截止后 1 微秒仍不允许恢复；未过期丢失、同 key 替换、全新非owned行、同 actor 未登记锁、重复登记均拒绝。
- 实际 PG：两 owned 锁完整 CAS 错值拒绝且新鲜图不变；原行新增/替换及非法缺失拒绝；至少一个 expired 缺失和一个仍在的 original sentinel；正确 ROLLBACK 后图必须仍等于**事务前**图（缺失原锁仍缺失、owned 两锁仍在），不能误比 baseline；唯一 COMMIT 后 owned 清零、原锁精确恢复、全部保护图回到 baseline、预留补偿和元数据策略成立。
- 继续保留现有 wrong balance/version、业务完整行、外部 UUID/单号/actor 引用拒绝、NULL source 保护及 schema 安全收束合同；不用旧运行结果代替新来源实际 PG。

完成这些局部约束即可进入冻结源码 review；无需改生产锁服务、权限/认证、原 UI 表格断言、超时或已消耗的 full 额度。当前设计不能反向补 selected02 的 HTTP body/session 证据，更不能把旧 FAIL 改 PASS。
