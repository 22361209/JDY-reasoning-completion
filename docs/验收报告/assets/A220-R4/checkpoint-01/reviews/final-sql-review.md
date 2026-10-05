# A220-R4 final Python 窄审

结论：当前版本无剩余 P1/P2。仅支持本轮精确恢复脚本的静态适配结论；未执行恢复入口、claim、Docker、API 或 SQL，不代表实际恢复完成，也不改变原标准入口 FAIL。

审查文件 `/tmp/a220-r4-recover-owned-final-state.py`，SHA256 `02b4def2804754ec739a27fe8490e8710942ea6a31407f4342d6babcb338d44b`；对照 R3 文件 SHA256 `4055aee7693c60f55e1b58f7cb37695dee53aeba3aef0ab99b2c6c8bc3265dbc`。首次待审 `785efd94…` 已被本版本替代：其把日志单批行数当成整表总数的问题已关闭。

- 第 84–112 行：固定 journal/owned/lifecycle SHA 与实文件相等，来源均为本 run、同一 schema/account。只读解析真实 journal 得到 21 对 INTENT/RECEIPT，逐对 `intent.rows.id == receipt.ids`、每批 1–40；日志三批 40+40+33。当前逐表累积后无重复、等于 exactRows 各表 count，总共 172；末次 observed、fixture.expected 均为空。原 businessRemoved/loggedOut/drained 为真。22 张业务计数表包含零行表，不能误称有 22 张非空删除表。
- 第 97–101、111–112、72–78、135–140 行：来源是原 FAIL 父结果的辅助身份闭合与已释放锁，再要求实际读取八个 actor 的 users/grants/roles/scopes 全零。比 R3 单纯要求停用更严格。保全只读快照也记录八人 absent、业务 0 行、锁 0、六角色原行匹配；这是已存证据，运行时仍须 capture 重新证明。
- 第 90–94、124–140、149–161 行：初始 92 表及其 data/metadata 全对象相等；不是把“业务行清空”替代初始账套数据。初始三条 grant 名单仍限定 creator、parent 与原 admin；只允许本 run 唯一 admin grant 存在且完整行相等。admin 归一摘要只排除这一个 grant，写前保留实际 adminDigest，commit 后必须回原 baseline。105 public outside 只排除本次六角色/权限、自有账套及唯一 grant，未扩为按用户或整个授权表排除。
- 第 53–57、144–162 行：新恢复模式绑定同一原 run/schema、snapshot、授权中的完整新 owner 与 recoveryRunId。commit 必须匹配真实 rollback receipt 的完整内容和 SHA；全状态 snapshot 重采样相等、事务内锁定与完整 CAS、精确删除计数、DROP RESTRICT、前后 outside 摘要和事务后完整 capture 比较保留。22 个函数 AST 对比仅 claim 与 actorq 改变，其余 20 个函数未变；事务主体除新增长度记录外沿 R3。
- 第 37–39、157–159 行：仍严格要求 UTF-8 SQL 字节数小于 120×1024；新前置检查在 claim/transaction-intent/写 SQL 前，db 入口再次同限，未提高上限。意图记录新增 sqlBytes。未离线生成或实际执行本次 SQL，因此不声称本次 SQL 已通过长度或 PostgreSQL 语义验证。

执行边界：本报告不替代新 live-owner JS 的独立审查。root 应仅在新 owner/checker/source pins 冻结后，按实际 inspect → 精确快照复核 → rollback → receipt 与现场复核 → commit 串行执行；任何失败保留原失败与私有诊断，不自动重试。本 Python 不重复删除业务或八个身份，只精确收束六角色、唯一自有 grant、92 表及自有账套。原父锁已 release，必须使用独立新 owner，不能声称仍持有原 run 活 claim。R4/R1/主 A220 的完成状态不由本静态审查关闭。
