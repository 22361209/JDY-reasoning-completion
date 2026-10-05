# A220-R3 browser01 自有业务恢复设计（未执行）

固定 parent `131ac27b3bb34e929bbbfe1d67d74ddc` / child `36b77dadd1008cdb`，account `8dab01da-f1a6-47ff-897a-7c5854e826b4`，schema `tenant_a220_a220_main_8ff0bb04aba5f791`，OID `1526312`。唯一新程序 `/tmp/a220-r3-recover-owned-business.py`，SHA256 `11485aadf797937fca649eec8eb377a52705652445a2407c30c05169e6cf2fb6`，219 行，权限 0600；旧程序和仓库均未修改。

## 独立推导的恢复期望

原 journal SHA `41b02166b6f58eef0a1b5860c114913f7690b75b6a5ab1c07923fccc59307391` 的 expected 有 39 条非日志业务行、76 条日志。本轮保留的 live 只能用于验证，不能替代 expected：

- 39 条非日志行全部逐行等于旧 expected。库存 RD 对 `otherStockIn/QTRK000004` 的唯一浏览器 VOID intent/receipt 是 409，reason 为“已有下游影响，禁止作废：已动库存”；header 仍是原 DRAFT/version3。原 expected 同时证明该单 AUDIT/REVERSE 两条库存流水及相互引用，未改变库存或 header。
- 新增唯一失败 VOID 日志 `161e8f52-6457-4849-afc8-fdfa62561f9d`：全部固定业务/身份/账套字段按 receipt、原 header、已验签 ledger 身份独立组成；仅 ID 和 operated_at 是受固定 delta/时间窗口约束的服务端生成字段。success=false，after_state=null，before_state 为原 DRAFT/OPEN/NORMAL，failure_reason 与 409 完全相同。
- 仅缺少 12 条原 owned ADMIN `e361d6f9-6968-4c01-92d4-aa1464113eda` 的 USER 日志。完整原日志行、actor username/displayName/accountId、精确 missingLogIds、root 的 parent cleanup delta 全部绑定；其余旧日志禁止增改。因此当前日志必须严格等于 `76 - 12 + 1 = 65`，业务总数 `39 + 65 = 104`。
- 唯一锁 `otherStockIn/QTRK000004`，holder RD `c9a5f20d-ec43-499b-9122-a221a6bf1657`。完整 7 字段验证：固定 actor 身份、最近实际 acquire 200 editable、receipt expiresAt 毫秒值与行值一致、expires-acquired 精确 30 分钟、acquire 先于该 VOID、失败日志落在此锁时间范围内。事务中精确 CAS 后只删除这 1 锁。

来源代码依据：`BillLifecycleService.java:504–533` 在 UPDATE 前拒绝，`:836–858` 构造失败日志，`:992–1011/:1099–1101` 因历史库存事实拒绝；`OperationLogFailureService.java:40–44/:158–161` 用 REQUIRES_NEW 保留失败日志；`OperationLogService.java:80–112/:131–133` 写完整日志、空 afterState 变 null；`BillLifecycleController.java:38/:81–84` 固定目标映射；`DocumentLockService.java:45–72` 固定锁获取字段和时间。保留旧 5 个 source pins，额外 pin controller/failure service，共 7 项，生成时全部与当前字节一致。

## 已固定证据

| 文件 | SHA256 |
|---|---|
| live-business-01.json | 592208907c742838e526ef9268a28b16648a34f0187aa39721ea17cc80d1d9de |
| readonly-recovery-state-01.json | 129211d05bb509bb831caef3407c12708834e68235779405bfa41c2a8dac3fe6 |
| ledger-observation.json | 70e22f046ed631dd17ecaf39239d0d52a73e4f41881f72d42e6d022aa35cd479 |
| parent-log-delta.json | 7790c802bfe32b3db905f9d926cbc8dcd31215dfc6fddec312c547aaaaf1b66f |
| verification/a220-owned/a220_main-8ff0bb04aba5f791-001-owned.json | 95f05ee4683ee63a34e51bb20c5115babdf5314081409fd6db169872383ee4e2 |

上述前四件位于 `/tmp/a220-r3-browser-01-retained/`。原 ledger 8 身份集合与 journal 精确相同，baselineDigest 固定 `db17e2ef1a0506ac51c9f9a84a426e4eab0187261495099a9d7d896cc624c059`。实际活 claim/验签/关闭代次仍由 root checker 完成，本程序不冒充该证明。

## 复用的事务与接口

- 沿用旧 CLI：`inspect|rollback|commit --out <新的私有目录>`；写模式还要求 `--snapshot --snapshot-sha --authorization --authorization-sha --claim-verifier-sha`，commit 另要求 `--rollback --rollback-sha`。root 独占实际执行，不自动重试。
- checker 路径 `/tmp/a220-r3-assert-live-recovery-claim.mjs`；原 `--run-id --schema --snapshot-sha256 --authorization` 与五字段安全输出不变。清理日志 actor 必须仅本轮 ADMIN；无需新增授权字段，既有 live/recovery/delta 路径与 SHA 字段均精确核对。
- inspection 新增 `failedVoidProof`，替代不适用的旧成功 reverseProof。receipt kind 保持 `A220-owned-business-rollback/commit`；rowIds 总和必须 104，每表 UUID 唯一；`lockKey={documentType:'otherStockIn',billNo:'QTRK000004',holderUserId:'c9a5f20d-ec43-499b-9122-a221a6bf1657'}`；rollback `restoredLockCount:1/allRowsRestored:true`，commit `deletedLockCount:1/allRowsDeleted:true`。
- 保留固定容器 ID/startedAt/mounts、DB 身份、92 表 schema 元数据、registry、原 protected 状态、22 张目标表完整数据/元数据及锁表 topology。outside 明确恰为 69 张其他 owned 表 + 105 public 表 = 174；两次相同 outside SELECT 不变。实际运行仍核对 92 张原表名，public 数量 105，完整摘要捕获在 inspect 并绑定到授权。
- canonical digest 必须在同一次 READ ONLY SELECT 中同时取实际 PostgreSQL JSONB value+sha，完整 value 等于已审数据才采纳，保留数值 scale 正确性。锁内完整 digest/registry/锁行/metadata/context CAS，SERIALIZABLE/ACCESS EXCLUSIVE 及精确 DELETE 行数不变；仅同 schema/table、已完整 CAS 的同批 ID 排除自引用，其他引用拒绝；不使用 CASCADE/TRUNCATE。
- outside SQL 只存一次 DO 局部固定常量，写前后执行同变量，NULL 用 IS DISTINCT FROM 拒绝。120 KiB 排他上限不变；超限在 transaction-intent 和写 SQL 之前记录私有 byteLength 失败。写 SQL 前后须同 run 的活 claim；rollback 后完整行/锁/外部不变，commit 必须绑定该真实 rollback receipt、同 snapshot/auth/verifier SHA。实际事务后再完整 capture 对比，未知/漂移一律停留证据。
- 此步只删除上述 owned 104 行和 1 锁；不删除 actor/roles/account/schema、不改 original 数据、不处理 suite lock。身份、最终 schema 和 artifact/ledger/lock 收尾仍由 root 另阶段完成。

## 已做的纯离线验证与明确限制

系统 `/usr/bin/python3` AST/compile 通过；只提取函数定义和常量调用 derive，未执行程序入口、subprocess、DB、claim 或恢复：104 行、39 非日志、65 日志、缺失 12 ADMIN 日志、1 锁、VOID409，全部通过原 expected 独立推导。

纯文本生成事务，使用本轮实际 rowIds104/metadata93FK/registry/schema/owned92 与先前已固定的 public105 表名（`/tmp/a220-out01-browser-01-retained/public-table-names-01.json`，SHA `71a83a469b25e17fe6f640a4bfe02ea8e549dcc6661aca0c39559a37a06331b6`，只用于离线长度估算）。64 位 SHA 占位同长，锁表 OID 按 10 位最大值估算：rollback 90,687 bytes，commit 90,685 bytes；小于 122,880，rollback 留 32,193 bytes。outside174、固定 literal 出现一次、同变量前后 EXECUTE 两次、无 CASCADE/TRUNCATE 均成立。此估算不是本轮数据库表名读取证明；最终真实 SQL 仍由程序实际 read-only 表名及 byteLength 守卫核对。

未执行 inspect / rollback / commit，未产生任何实际恢复成功结论。下一步：独立静态 review 后 root 固定 Python SHA 接入本轮 checker/controller，按原 live claim→只读 inspect→实际 rollback→唯一 commit→独立读回流程运行；保留本轮 18/28 FAIL 和后续安全恢复证据。
