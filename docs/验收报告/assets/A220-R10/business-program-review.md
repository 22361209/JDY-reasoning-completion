# A220-R10 只读独立恢复审查

状态：**范围预审完成；尚未收到 R10 候选程序和安全 inspect，未批准执行。**

本审查不执行 DB、API、测试、浏览器、进程检查或恢复；不读取原 private 数据或凭据；不修改仓库。唯一写入为本文件。

## 已读依据与事实边界

- 当前 `docs/09-交接清单.md` 的现行状态、`docs/12-当前批次验收清单.md`、`CLAUDE.md` 和执行策略相关条款。
- `docs/验收报告/验收报告-A220-恢复验收与退料清理阻断检查点-20261006.md`。
- 实际投影路径为 `docs/验收报告/assets/A220/checkpoint-03/failure-safe-projection.json`。
- `/tmp/a220-r6-business.mjs`、`/tmp/a220-r6-restore-business.mjs`，以及当前 `scripts/a200-material-return-regression.mjs` 的夹具、归属快照和清理代码。

唯一父 run 为 `2d2054e2bfc14a0395faa54ab70472ce`；A200 run 为 `A200-a19d07c6cf65`。父 exit 1、111.553737 秒、published entries 0，与 A200 实际已启动同时成立。A202 未执行，A200 独立 result 不存在。清理失败事实保持，首次子失败原因未知，不能归因于 R9 或普通业务断言。局部库存/净领料读回不构成 A200 PASS；恢复不得生成标准 PASS/latest 或增加主包覆盖。

## 可接受的 R10 范围

1. 仅恢复原恢复文件明确给出的 12 张业务表中的本 run 归属行，以及真实领料 `SOUT000082` / `4fdd5fb2-7fc4-4288-bd8c-d3c4c8323b34` 和退料 `SCTL000007` / `abd892ce-c7f1-4bf3-a174-ed09089abca4` 的两把已核实自有编辑锁。数量必须从本轮完整快照验证，不能照抄 R6 的常量。
2. 两辅助身份后续通过已有身份、request-fence 和签名 ledger 原语收束；业务事务不顺带扩大身份/日志删除名单。管理员 disabled 不证明财务身份 disabled，也不证明任一 generation 已 drained。
3. `public` / `BLD-TEST` 是共享账套。所有非 owned 行、共享字典和原业务、schema/database/container/volume、其他身份、序列必须保持；不得 DROP、不做前缀批删、不倒拨序列、不复演原业务。
4. 现存五项 A200 原件和父 owner/ledger/baseline/log/wrapper 原字节先私有保存、逐项 SHA，缺失 result、business-before-cleanup、failure 图保持缺失，不重建为“原文件”。
5. 原 owner 完整 SHA、活 recovery claim、两身份实际 generation/CLOSED/activeCount 0、当前无写者和完整快照，是后续写入前提。CAS、身份或原资源漂移即停止相应写入。未知 COMMIT 结果先只读判断，禁止盲重试。

## R6 必須替换和重新核验的部分

### A. 归属、输入和执行基线

- 全部 `a220-r6-*` import、固定输出目录、first inspection 路径/SHA、snapshot/query/bind/review/rollback 路径/SHA、程序自 SHA、PGAPPNAME 和事务标签，必须改为明确的 R10 一次性链。
- 新 context 必须绑定本父 run、原 owner 完整 SHA、活 claim 的 PID/epoch、当前 container ID/database identity、原执行 baseline 及允许的当前 HEAD；不能只替换显示 run 文本。
- R6 inspect 从已验证 first inspection 接受 `first.a200.business`，不会自行重跑完整 `validateBusinessOwnership`。R10 不能把宽查询收集到的任意当前行直接升级为 owned；必须先核验原恢复 UUID/code、两份 response ownership、签名身份归属，以及 BOM→plan→task→snapshot、issue→issue line→return→return line 和库存来源链。
- 库存账户必须与真实 `BLD-TEST` / `public` UUID 一致。原共享 unit/category 只能被引用和保护，不可进入删除集。
- 固定源码 slice 与源码 SHA 只能证明读取了哪个快照构造逻辑，不能替代本轮业务归属审查。不得 import/run A200 顶层入口。

### B. 两把 composite 编辑锁与引用闭包

- R6 restore 硬编码 `13` owned 行与 `locks.length === 0`，delete roster 仅 12 业务表；R10 必须增加独立编辑锁精确键和全行 CAS、正确删除顺序及实际行数断言。
- `doc_edit_lock` 不能套用 `id NOT IN (...)`。protected 摘要只能排除本轮确认的精确 lock key/整行，其余锁仍受保护；不能用 holder 前缀或仅 billNo 放宽删除范围。
- R6 引用扫描将 owner UUID 放入 pattern，R10 仍存在的两个身份及角色/授权/scope 行会匹配。应区分“精确已验证、本业务阶段仍受保护的身份引用”与未知引用；不得把所有匹配身份行直接吸收进业务 owned，也不得忽略整个 identity 表。
- 重新扫描当前全部入向 FK 与全表无 FK 引用，patterns 覆盖全部本 run UUID/code、真实单号和两身份。任何未证明引用先停止，禁止扩大清理。
- 原成功保存日志现为 0。原 `cleanBusiness` 的日志前提不能被默默取消；需明确记录例外依据：原响应字节、fixture 恢复字节、签名 ledger、当前全行闭包与库存/源单关联共同验真。不得补造日志。

### C. 原数据保护与事务阶段

- R6 的 105 表 / 7 序列、table OID、RLS、rule、inheritance/partition、event trigger、全部 FK、用户触发器及函数体必须以当前 metadata 重新核验，不能把常量当现场事实。任何 DELETE 触发器或未审明副作用应 fail closed。
- 本轮隔离/fence 状态必须在保护基线固定前完成；若后续身份原语改变了受保护行，旧业务快照/binding 失效，不能放宽 CAS 来继续。
- 保留独立只读 bind、完整快照 canonical SHA、事务内完整 before CAS、确定行数 DELETE、after 零 owned/未知引用、所有非 owned 行/metadata/sequence 相等断言，以及事务外独立读回。
- 所有表锁和无写者证明必须当前有效。表锁不能独立证明 sequence 无并发修改；本恢复不得调用 nextval 或重置序列，且需确认源程序/触发器不会产生此副作用。
- rollback 与 commit 必须同一程序 SHA、同一 snapshot/query/binding/review，commit 严格要求成功 rollback receipt 和独立读回相等。每阶段新目录一次性写入；输出不确定时不得另换目录盲目重试。
- 完成业务事务不等于完成 R10。后续两身份/Redis/log/session/ledger、专属 disabled tombstone、当前无进程/工具残留、artifact baseline 和敏感检查、原 owner/活 claim CAS 下既有 relocate 原语及恢复回执，仍须分别有证据。

## 收到候选后需要的安全证据

- R10 程序与所有执行依赖的 SHA、固定 run/claim/owner/baseline 绑定说明；不提交原凭据/行原文。
- inspect 安全投影：已验证原件和缺失原件名单、两身份 generation/fence 结论、完整 owned 每表数量、两锁数量、入向/无 FK 引用分类与拒绝结果、metadata/触发器审查结果、原非 owned 表/序列摘要数量、snapshot/query SHA。
- 新程序必须能看见严格拒绝条件、lock 精确处理、保护投影和完整 CAS；只能在此之后给出针对此程序 SHA 的独立技术结论。

当前结论只认可上述任务边界与复用思路，不等于恢复程序通过，不等于现场无写者，不等于允许当前未见的 SQL 提交。

## 第二阶段：inspect 与首版 restore 候选审查

已读安全文件与源码：`/tmp/a220-r10-inspect-01/safe-summary.json`、`/tmp/a220-r10-control-01/fences-02-safe.json`、`/tmp/a220-r10-business-bind-01/safe-summary.json`、inspect/context/close-fences-02/restore-business 程序，以及 execution-integrity helper 的相关校验函数。没有读取 context.json、token、private snapshot/query 或原私有业务行。

本次文件 SHA：

- inspect：`cba11bb4af09b771c70be0052dc486b52f2d9372050ab6dd0406b026d86928c9`
- context：`1591403d638cce97373fc76acb21ebe31bcd5c1b71b67e733dc81645050f12e4`
- close-fences-02：`378848d7e6a95559f8bfdad27c2b9e12216d72f1209ccd8af2d61ff920d632bd`
- 首版 restore：`364441a65078d1f36e80a1cf97c9af511b58cfab7afe518ad0754711f00e89e0`
- snapshot：`e69ee998b45cddc6a32da49ac56ab36b649ca74099c392c5d870161090598413`
- queries：`2838274acd2c9e27a254af403fb2930cb3c399fcdf2526c51f3b90acd4ccb01a`
- 首版只读 binding：`bd32d6f17fde19c0b87c957e9fb49b48a8d3b9ff541cc483fcef20bd30452ffa`
- PG canonical：`3042fa457a89bb2c01f8aa398c028d91f9a8bc1e655bdfcf4aa635f79b7e8a81`

### 已确认的有效部分

- inspect 先按保存 index SHA 读取 fixture/issue/return 原件，再严格绑定 run、container/database/schema/account、ledger 管理员和两真实响应单据。
- 源码 SHA 固定后，确实只替换原 validateBusinessOwnership 中保存日志 count 的断言为记录，且要求两次实际 count 均为 0；其余原归属断言真实执行。原业务快照与全局 snapshot 的 business/metadata 逐项相等。
- inspect 安全摘要报告 13 业务行、2 锁、未知引用 0、105 表/7 序列、无 DELETE 用户触发器、受控 PG 工具 0；明确允许的 2 user/3 role-account-scope/5 log 引用全部仍留在 protected 摘要中。
- 编辑锁采用 document_type、bill_no、holder_user_id、holder_username 精确 predicate。V48 锁结构这些字段均 NOT NULL，复合主键为 document_type+bill_no，未见 NULL 导致 protected 排除漏行的问题。
- 已读 fence 回执真实声明管理员原 generation 0 尝试 409 expired，随后按 claim 中 current generation 2 关闭；辅助财务 current generation 0 关闭；两者 CLOSED/activeCount 0。源码 tracker 在 advance generation 时拒绝旧 activeCount 非零。`parentFenceRechecked:false` 限制保留。
- 首版 restore 两锁先删并断言 2 行，再按顺序删 12 表 13 行；所有表锁、完整 before SHA CAS、business 全零、references 恰等原 protected identity refs、protected/metadata/sequences 相等均在事务内，事务外再次读回。commit 依赖同程序/binding/review 的成功 rollback receipt；缺回执按不确定结果停止。

### 阻断 R10-RV-01：执行基线异常被过宽兜底吞掉

`a220-r10-context.mjs` 的 observe 在 assertRegressionExecutionBaselineSync 任意异常后，只调用 assertRegressionExecutionSourcesTrackedSync 并检查 git 工作区干净。已读 helper 证实后者只检查 scripts 路径在 baseline 路径集合内，不检查文件字节、HEAD、index identity 或 baseline roster 内容。因此任意已提交的 helper/source 改动仍可通过该分支；A200 单文件 SHA 不能覆盖 suite/ledger/auth/docker/integrity 依赖。

在当前首版 restore 中没有独立补偿 guard，所以**该首版暂不批准 rollback 或 commit**。这不是要求重跑业务，也不是要求更改已冻结 context/claim。最窄修复可在 restore 每阶段及实际事务前独立严格核验原 baseline 与明确允许的当前 HEAD / docs delta、全部相关执行源码字节、Git clean，并将检查与依赖 SHA 绑定到新 bind；禁止对不明 baseline 失败统一降级。修复后需新的程序 SHA 与一次只读 bind。

inspect 的归属快照和保护投影可继续作为恢复依据，前提是补足该执行来源合同并由新 bind 证明完整快照仍一致。当前未发生本审查确认的 rollback 或 commit，不发执行通过标记。

## 第三阶段：R10-RV-01 窄修关闭与精确程序结论

**最新结论：R10-RV-01 已关闭，以下精确版本的恢复程序通过独立静态审查。** 前两阶段的“未批准”仅对应当时未见实现/首版程序，保留为过程记录。

本次只读比较首版保全文件与当前程序、核验程序及临时依赖 SHA，并读取 bind-02 安全摘要和冻结 plan 中的相关源码 pins；未执行程序、DB/API、rollback 或 commit，未重跑 inspect。

- 当前程序：`/tmp/a220-r10-restore-business.mjs`
- Program SHA256：`7c740dd14cd1dc609fab04d43146842829041c606d554f4aeb86a665841fb926`
- Snapshot SHA256：`e69ee998b45cddc6a32da49ac56ab36b649ca74099c392c5d870161090598413`
- Queries SHA256：`2838274acd2c9e27a254af403fb2930cb3c399fcdf2526c51f3b90acd4ccb01a`
- Bind-02 SHA256：`2f45dfb5ef6b8b99937fe20f9b33b983d3e9507add5c060f1d017f32315a14e5`
- PG canonical SHA256：`3042fa457a89bb2c01f8aa398c028d91f9a8bc1e655bdfcf4aa635f79b7e8a81`
- 精确当前 HEAD：`48d4db99a5769b59993c92b68b3cfaa3027e4f39`
- 冻结 plan SHA256：`e0b5c83fffc29e62714729d27857079958375481a8a92b9633c88db808de452e`

窄修在 main 第一个操作和实际事务前增加独立 assertCurrentExecutionPins，要求精确 HEAD、干净 Git、plan 原 SHA、172 个回归脚本和 867 个共享源码的实际字节 SHA，以及 context/inspect/close-fences-02 的三个精确临时依赖 SHA。plan 已确认包含 suite-lock、execution-integrity、fixture-ledger、docker-lease、auth、artifact-safety 等本次核心依赖。该 guard 不走旧 context 的宽 catch，可独立拒绝原先可被吞掉的源码或 HEAD 漂移。

新 bind-02 的 program/snapshot/queries/run/claim 与审查对象完全对应，PG canonical 与 bind-01 保持。diff 除新增来源 guard 和 bind-02 路径外，没有改变既已审查的 13 业务行+2 锁删除范围、全行 CAS、受保护引用、rollback/commit 条件或未知结果停止语义。

RECOVERY_PROGRAM_APPROVED

批准仅针对上述精确程序与本 run 的恢复合同：先唯一 rollback 演练和独立读回相等，再由程序核验其真实 receipt 后进行唯一 commit。此静态审查不声称这些操作已经发生，也不替代事后两身份/Redis/log/session/ledger、canonical relocation、原资源保持及完整终态审查。原 A200 FAIL、独立 result 缺失、首次失败根因未知和未复核父 fence 的记录继续保留。

## 第四阶段：120 KiB 构造上限窄修复核

root 报告 v2 在离线构造时得到 129091 字节，超过原 122880 字节上限，因而尚未执行 rollback/事务。此失败应保留为构造阶段拒绝，不记为实际 DB rollback 失败。

本次只读 diff 对比 `/tmp/a220-r10-restore-business-v2.mjs` 与当前程序，并核对 bind-03 安全摘要和文件 SHA。确认除 bind 路径递进外，唯一 SQL 变化是将已 pin 的完整 captureQ 经现有 lit 正确转为文本常量，在同一 DO 块前后各执行 `EXECUTE capture_statement INTO b/a`。该捕获查询每次返回一个 jsonb 完整快照，与原 `SELECT (captureQ) INTO b/a` 的捕获对象一致；前后仍执行两次，不缓存前值。before CAS、精确删除行数、after business/reference/protected/metadata/sequence 检查及事务外独立读回全部保持。

原 120 KiB 构造检查与 SQL 入口检查仍存在，没有提高上限或缩窄快照；既有来源 guard、单次目录、rollback receipt 前提和不确定结果停止语义保持。

**最新批准版本：**

- Program SHA256：`23c5096cb004f2743d6fec41389ffdde49e83540e874b7c727c833f3ee54bd0e`
- Snapshot SHA256：`e69ee998b45cddc6a32da49ac56ab36b649ca74099c392c5d870161090598413`
- Queries SHA256：`2838274acd2c9e27a254af403fb2930cb3c399fcdf2526c51f3b90acd4ccb01a`
- Bind-03 SHA256：`d879b3a8101689a3b24b6f7fc12291a43e501a0f15524987b4b7981469230fd1`
- PG canonical SHA256：`3042fa457a89bb2c01f8aa398c028d91f9a8bc1e655bdfcf4aa635f79b7e8a81`

RECOVERY_PROGRAM_APPROVED

新 bind-03 的父 run、claim、snapshot/queries 和 PG canonical 保持，匹配上述新程序。该窄修通过静态审查；尚未由本审查确认实际 rollback/commit 或最终恢复完成。应按相同严格链先演练和独立读回，再由真实成功 receipt 进入提交。
