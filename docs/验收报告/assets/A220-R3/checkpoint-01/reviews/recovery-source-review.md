# A220-R3 本轮精确恢复工具独立静态审查

范围：父 run `131ac27b3bb34e929bbbfe1d67d74ddc` / child `36b77dadd1008cdb`，仅本轮私有恢复工具、固定证据及直接 helper。未运行恢复模块、claim、fence API、SQL、DB/Redis/Docker 或业务测试；未改仓库。原角色浏览器运行仍 FAIL 18/28。

结论：最终已审源码及固定证据未发现 P1/P2；业务 Python 已冻结，verifier 的 pythonSha 已精确落位且逆替换证明除此一行外字节不变。可由 root 按已授权流程进入本轮 claim/inspect，实际快照复核通过后再 rollback，真实回滚回执通过后再 commit。此结论只针对分阶段精确恢复，不宣称恢复已完成；每阶段必须实际回执通过才能进入下一阶段。

## 绑定和真实证据

- retained owner 精确父 PID46100、revision2600、cleanup、childPid0/空 child ledger、request generation1146，诊断八项安全字段为 true，auxiliary/postflight 保留 false。最终 checker 26–40 行及 release 承接整个 retained owner SHA，未制造父 PASS。
- retained signed ledger SHA `70e22f046ed631dd17ecaf39239d0d52a73e4f41881f72d42e6d022aa35cd479`，8 个去重 actor；creator 原 CLOSED，其余 PREPARED、原 generation0。执行基线 `db17e2ef1a0506ac51c9f9a84a426e4eab0187261495099a9d7d896cc624c059`。
- live verifier 60–120 行保留原 helper 验签和来源完整性检查，现场 8 个 existing actors 含 parent/不含已删除 creator；精确 parent1148、admin2、其余0，11 个 target。仅以当前代次 CLOSE_AND_DRAIN，再验 CLOSED/activeCount0 和原身份快照，没有 OPEN、登录或新身份。
- claim 99–107 行强制同 canonical lock 最新 epoch、精确 owner/target、活 PID 及指纹，授权绑定 controller 祖父进程；同步 spawn 保持 claim 持有进程活着。macOS `/tmp`/`/private/tmp` 的 checker CLI 和授权路径均用 realpath 规范化。
- delta SHA `7790c802bfe32b3db905f9d926cbc8dcd31215dfc6fddec312c547aaaaf1b66f`。独立 JSON 核对：所有 nonlog 完整行不变；现存旧日志完整行不变；76 条原日志中精确 12 条自有管理员日志消失，增加 1 条失败 VOID 日志，现65日志，总104业务行和1编辑锁。没有沿用旧 OUT01 的成功 REVERSE 状态变更或旧缺失8日志许可。
- 私有 INTENT→RECEIPT 属同 RD，精确 void 接口响应409，响应 text/body 一致；表头仍 DRAFT/version3、两条 AUDIT/REVERSE 流水净0且原样；编辑锁先由同 RD acquire200 再发生 VOID。7 个产品源码 pin 与当前文件 SHA 全部匹配。BillLifecycleService:529–533 在 UPDATE 前拒绝，OperationLogFailureService:143 的 REQUIRES_NEW 支持失败日志独立保留。

## 业务事务边界

`a220-r3-recover-owned-business.py` 87–141 行从最后确认 journal 推导全部 nonlog 原行，只对日志应用明确的12删除/1完整失败日志新增；新日志校验所有字段集合、当前 tenant/actor/单号/目标ID/失败原因/前后状态及时间窗。编辑锁完整行与最后本人 acquire、30分钟/毫秒协议对应。live 读只用于验证，不能替代推导期望。

153–185 行锁定104唯一UUID行、1锁、原92表拓扑、原 DB/container/registry、22目标表和69其他owned+105 public outside，完整 snapshot 相等且 commit 必须绑定同 snapshot/auth/checker 的真实 rollback receipt。187–214 行使用 PostgreSQL 同条 SELECT 的 value+canonical SHA，避免 numeric scale 往返；锁内全行/元数据/外部摘要 CAS，精确删除计数、原 FK/自引用保护、前后相同 outside SELECT，严格小于120KiB，事务前后均验证活 claim，读回必须精确还原或清0。原异常私有保留/禁止盲重试保持。

业务 controller 35–66 行严格 inspect→rollback→commit，独立 wx 证据、SHA复核、显式输入匹配；失败保存私有 stdout/stderr/message/cleanup 并关闭 stdin。未自动推进或删除身份/角色/schema。

## 身份与 final 边界

final controller 24–33 行只在真实 business commit 审核后，按原验签8 actor 逐个调用既有 recoverIsolatedAdminSessionFixture，保存每个真实回执；不再落回旧 generation0 组合路径。其前后均需 current claim 和 current-generation CLOSED0。final checker originalContext:36–39 要求现场只剩原 parent disabled 墓碑，保证辅助 actor 已实际不存在；Python 的 closed:true 本身不充当现场证明。

final Python 独立窄审无新增 P1/P2（另一只读代理交叉核对）。98–103 行需104行+1锁业务闭合与8唯一actor闭合；126–131 行现场92表恢复 initial、6角色全行及权限、精确唯一自有admin grant、零依赖、原日志/原管理员归一摘要/105 public保护；135–147 行同授权回滚前置、锁内完整 CAS、精确6角色+1grant删除、DROP RESTRICT及outside核对；148–152 行执行前后活claim/container及全量读回。旧原始三grant中creator和parent缺失符合前序真实清理，只允许精确剩余grant，不扩删除范围。

## 最后释放

`a220-r3-release-recovered-suite.mjs` SHA `086c6faee842a4fb8071a810d6cb83a4b96c817b29fa0c34c57cba1202c925fd`。相对旧 OUT01 只适配本run/schema/锁/所有证据和95份manifest的relative字段。

独立逐件核验 retained manifest95件均存在且 SHA匹配；manifest SHA `b57ad84b3db4ab2527c689b375eb021c376774c38aa58f8e1d0c4015b8b165df`。release:51–65 绑定真实 final commit/auth/snapshot、要求前controller已退出后新claim并读回8容器/105public/原admin/日志/账号状态；66–78 先保全失败与恢复证据，确认全部 changed artifacts 已保全，再恢复/purge并复核DB/fence/源冻结；79–84 最后重验原ledger后删除，并经现有helper转移锁。不会删除恢复原证据或伪造PASS，token嵌入恢复路径仅私有保存。

## 最终源冻结

- business verifier：`16e7d8e55a321bfa8e4d104539868f36d599bff59f9c6d5be1e5892c99d77480`（仅将已审 placeholder 换为下项 Python SHA）
- business controller：`da7922687279edbebfab4dcdbbe72c7797ea925fe86d6be7e1d4ee995d138dfe`
- business Python（作者冻结且当前字节核验）：`11485aadf797937fca649eec8eb377a52705652445a2407c30c05169e6cf2fb6`
- final verifier：`556f4a33af95aa69bc2a251d214f716e2408b420c2bb242e33b5f53145707fec`
- final controller：`362f1f76571e9f85423f83717fcde73278eec8e0ed6c27258878fabbd73e1f81`
- final Python：`4055aee7693c60f55e1b58f7cb37695dee53aeba3aef0ab99b2c6c8bc3265dbc`

执行后仍需 root 对真实 rollback/commit、8 actor closure、final rollback/commit、release 回执和原资源读回独立确认；本报告不把静态审查或离线 SQL 生成当作 PostgreSQL 执行通过。

## 最终窄补核对

作者报告系统 Python 仅 AST/compile 和提取纯 derive/SQL 文本生成通过；审查者未重复执行。已读 `/tmp/a220-r3-business-recovery-design.md`：本轮实际104行/93 FK/92表元数据配合旧固定105 public表名作长度估算，rollback90,687 / commit90,685 bytes，保留实际运行前严格122,880字节上限。这只是文本估长，不冒充当前数据库表名或SQL执行证据；inspect须现场重新取得并绑定真实范围。纯推导结果与本审查独立JSON逐行比较吻合。

设计说明当前实际SHA为 `90a7fabd8eb231243f7e07985f368cf2c328b33b6e1f1fcf79caeb9dff6a64a5`，与作者先前消息88bc…不同，已提醒作者及root以实际最终说明字节归档；该说明不在执行授权链中，业务程序SHA未变，不影响上述代码审查结论。
