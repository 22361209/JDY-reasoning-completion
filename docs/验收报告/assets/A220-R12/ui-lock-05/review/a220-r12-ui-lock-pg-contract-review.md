# A220-R12 自有编辑锁 PG 合同独立静态审查

A220_R12_PG_CONTRACT_STATIC_ACCEPTED

结论：当前具体候选静态接受，0 个剩余阻断。此结论只支持 root 在已审包装器全部新鲜前置成立、运行期 tracked 来源冻结后执行本次 PG 合同一次；不表示已执行、13 项已通过、标准 selected/full 通过或 R12 已验收。本代理仅阅读代码、Git 和公开 safe 证据，未执行候选、测试、DB/API、进程或浏览器，未读取 private。

## 精确冻结对象

| 对象 | SHA-256 |
| --- | --- |
| scripts/a112-owned-fixture-pg-contract.mjs | `67afde93bf69386f51a9316e49f4ea13445623ba9e5aa2fd2cb0c39dbd1bd9b8` |
| scripts/helpers/a112-owned-fixture.mjs | `46718032cd8b0fb2cc5f34753112fc91b09452f48c5901ff61795e25c5ded37a` |

只读 Git HEAD：`0aa9411ece373bb2cf6407287d5c6e6882382b91`。helper 最初 d15f25ac 候选已由当前 SHA 取代；与公开 before-http-delta 原件逐字 diff 确認仅 HTTP expiresAt 毫秒投影校验及注释改变，PG 导入的 context、validateA112LockClosure 和清理 SQL 生成器未变。此处不替代另一份 main/helper/离线 HTTP 审查，也不把本地 Jackson probe 当作真实 HTTP 回执。

## 13 项可执行断言的实际范围

1. 模型起始 owned-lock 集合为空，两个原锁作为 protected 行存在；此项是初始状态检查，不宣称已执行零 owned 的删除 SQL。
2. 两个完整 ACQUIRED 锁已冻结后，仅最早 acquired_at 之前已过期、精确缺失的原锁进入 restore 集合；当前例为一行。
3. 错误完整余额 version 触发真实 `A112_CONTEXT_CAS_REFUSAL`。
4. 错误业务 owned-row digest 触发真实完整行 CAS 拒绝。
5. 错误 owned composite-lock digest 触发真实完整行 CAS 拒绝。
6. 实际新增原锁：JS 验证拒绝，生成 SQL 以原 snapshot 执行也拒绝；负向后图保持，精确移除模型新增行后回到 initial。
7. 实际同复合键替换原锁：JS/PG 双拒绝；精确恢复字段后完整图回到 initial。
8. 实际丢失尚未过期原锁：JS/PG 双拒绝；以冻结完整 typed row 恢复后完整图回到 initial。
9. 实际 protected sentinel 引用 owned UUID：精确外部引用拒绝，恢复后完整图相等。
10. 完整生成 SQL 的正确 ROLLBACK 回执明确为 ROLLBACK，后续完整 capture 与 initial 相等。
11. 目标清理 SQL 一次 COMMIT：9 模型 owned 行归零（7 业务＋2 锁），恢复 1 原过期锁，预留减 8、可用增 8、onHand 保持，version 8→9；生成器在 COMMIT 前核完整 after-image、transaction_timestamp、号码、actor 日志与 protected 后置。
12. 原 public 105 表的完整行 count/digest 与运行前相等。
13. 锁内核模型 schema OID/owner、完整 metadata/ACL、12 表全行 digest，逐表及 schema DROP RESTRICT；终态确认 schema 不存在并再次核 public 105 表。

顶层执行 checks 正常完成时为 13；plan.checks 的 9 条是聚合描述，并非执行断言计数。各负向严格要求 psql -c status=1、signal=null、stderr 首行精确 marker，并验证完整 capture 未变。

## SQL 与边界核对

doc_edit_lock 模型使用真实 7 列及 (document_type,bill_no) 复合主键。两 owned 锁按 holder 归组，生成器先核完整行 digest，再以 actor＋精确复合键 DELETE 并检查 2 行；缺失原锁以 jsonb_populate_recordset typed INSERT 原样恢复。前置 protected 使用当前完整图，后置 protected 使用原锁基线；恢复之后不仅 count/digest，还逐行比较 originalLocks 原集合。新增、替换、非过期丢失不能被 restore 合法化。NULL source sentinel 仍由 NOT COALESCE 保护。

schema 适配仅针对固定模型表的 public.%I、带引号/空格表引用及 NULL::public.<table>, 类型引用；新 typed restore 的 NULL::doc_edit_lock 已覆盖。public.digest 与 public 元数据查询保留。模型创建/扰动/恢复/目标事务/teardown 都限于新随机 schema；原 public 105 表只做前后读取保护，不能把它描述成该模型事务锁住了真实 105 表，也不能把模型 9 行说成 selected02 真实 58 行恢复。

psql -c 每次 UTF-8 <120 KiB，无 Docker stdin；沿现有生成器的事务内 CAS、完整图零与后置保护，无生产业务/helper 守卫白名单放宽。目标清理 COMMIT 只有一处，其他模型 setup、负向构造恢复和 teardown 各自事务如实保留。失败或未知只保存原状态与 private 日志，不自动重放目标 COMMIT 或自动 DROP。

R12 当前第 4/10、main A2209/10、标准 full2/2，原 selected/full FAIL 不变。本次是新增 SQL 分支的直接 PG 静态审查，旧 8 项不能代替当前 13 项实测；实际 A112 UI、HTTP 归属、actor 清理和父十项仍需后续独立结果验收。
