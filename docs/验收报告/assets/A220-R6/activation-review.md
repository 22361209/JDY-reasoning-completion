# A220-R6 激活合同独立只读复核

复核时间：2026-10-06T01:56:34.001956+00:00。
复核对象：当前 docs/12，SHA256 `91a0832085e296c4502483f19701530fa7d5d05dfdf2572828928a6fae66b611`。
当前 HEAD：`02ab422b93fde60812a89b9de200eff830992fec`（A220 第2个未验收检查点）。

## 结论

**未发现阻断 R6 文档激活保存的真实缺口。** 当前合同与已审 A220 checkpoint-02、A196 自有库准备及 retained-suite 准备的事实和边界相符。可以由 root 将当前三件治理文档保存为 R6 第1/10本地提交；这仅保存恢复合同并为后续原执行 baseline 的 clean-tree 检查准备条件，不是恢复验收或现场已安全的结论。

当前 git status 的三件修改仅为 docs09、docs12、总表，符合激活尚未提交的时点；不能在这一时点宣称当前工作区已干净。合同中的“主检查点提交后干净”是已过去的检查点状态，不等于本次激活已保存。保存后 root 须实际核 HEAD/status 与原执行 baseline 兼容，再取得活 claim 进入只读 inspect。

## 范围和预算

- 唯一活动包明确为 A220-R6；只恢复父 `554e500eaa3b48348f084105176db0b7`、A196 `82bd86548147` 和 A200 `A200-872027363530` 的精确自有对象。主包35/97、4新PASS待闭包、整体12/18、主full0/1没有提升。
- A196 限定 name/OID1561147/原marker/owner/maintenance/容器身份、进程连接会话与两精确 Redis namespace；一次DROP、未知不重试、名称操作非原子限制均保留，没有拿日志到V131或已stopped替代恢复实证。
- A200 明确 public/BLD-TEST 是共享账套，仅原fixture/ownership所列对象，禁止DROP schema、删除非owned行或用预期构造实测snapshot；保留领料已审核和退料草稿已保存、当前终态待查的边界。
- 预算字段齐备：墙钟/Goal/累计代理/压缩无上限，明确授权标签，主外最多3并发，maxCommits10，R6当前0/10、拟激活1/10，full0/0；不运行smoke/area/full和新suite，70%及10次提交停止报告约束保留。
- root是docs/Git/运行/恢复的唯一写者，代理只读；不修导航、健康超时、continue-on-failure或产品代码，不push/上线，不改原失败与旧证据。符合一次只激活一包。

## 顺序与剩余真实执行前提

合同正确区分：原材料保全与baseline/claim → 现场无写者 → 精确只读inspect → 独立审实际inspect和恢复程序 → A200事务锁定、完整行CAS、rollback演练及独立读回、唯一提交 → A196一次DROP与name/OID后读 → 两处业务/身份/进程工具/原资源/来源/敏感闭合 → artifact及账本收束 → 完整owner/活claim CAS下原子relocate canonical并记录RECOVERED。

以下是合同已明确留下的执行条件，尚无本轮现场证据；它们不阻断“激活合同保存”，但任何一项不能证明均阻断相应恢复写入：

1. 激活提交后的真实clean-tree及原execution-baseline兼容；新的提交本身不能代替原baseline读取器实际核验。
2. 同run原owner完整CAS与持续存活的recovery claim、无新runner，实际父/子/签名组/后代和工具租约均无写者；未知进程不自动发信号。
3. 已移除的fixture ledger不伪造重建，身份闭合须承接可信原来源并以当前absent/closed证明；无seal ACK只能支持精确24租约，不能替代业务和实际关闭证明。
4. A200所有入向引用、原非owned行/余额/平台身份权限和资源保护摘要；完整私有实测snapshot、程序SHA及独立程序review必须先于rollback/commit。每次破坏动作前仍应保留活claim/固定目标复验，不能只因激活review通过就执行。
5. A196 marker/OID/维护身份、当前进程/连接/会话/Redis终态精确匹配；若Redis出现键，不得从本合同的“namespace为空不写”推导广泛删除授权，应先冻结精确键与归属并独立审条件删除。
6. 清理artifact baseline前将恢复证据也保全到verification之外；两处业务及身份/进程/原资源全闭合后才移除原ledger/ACK和canonical。四个脚本PASS是否承接由主包后续逐项决定，不能在R6自动加到39/97。

## 直接核对和限制

只读核对 docs09/docs12/总表与两份已归档准备摘要；当前runner、A200、suite-lock、detached ledger、Docker lease、auth、A196七件关键源码SHA与原准备稿一致。已确认前次指出的archive相对链接已修复。没有重审31件证据或全历史，也没有因此声称完整执行baseline已实际重验。

没有执行DB/API/Docker、信号、浏览器、门禁、恢复helper或其他运行副作用；未读私有凭证全文，未修改tracked。唯一写入为 `/tmp/a220-r6-activation-review.md`。
