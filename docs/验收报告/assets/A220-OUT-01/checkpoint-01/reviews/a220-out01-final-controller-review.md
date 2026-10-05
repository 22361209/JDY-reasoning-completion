# A220-OUT-01 最终控制器与 checker 独立只读审查

结论：本说明固定的最终两份 JavaScript 源码未见剩余阻断问题。审查期间发现的证据 SHA 锚弱化、缺失业务 receipt SHA 和身份清理前业务来源重检问题均已由 root 修正，并已只读复核。此为静态源码审查，不是恢复成功证明；没有执行 controller/checker/Python、DB/Redis/API 操作或门禁。

## 固定来源

- final checker `/tmp/a220-out01-assert-final-recovery-claim.mjs`：`cd9dde70096ecc6f7ae3deaee567562137ef5ec5f6aa953479e0f30f0a9256ce`
- final controller `/tmp/a220-out01-final-recovery-controller.mjs`：`f6d1566d71027a8a234b1be5cb58306af6797b84ab73da3f75a4cece9e06886e`
- 复用 base checker `/tmp/a220-out01-assert-live-recovery-claim.mjs`：`87d7b48b468f789a35ec13d2e356b831b75d1c2bf1416edca84e5b2488315da4`
- 业务 Python 的 pin 已从占位替换为实际文件 SHA：`5d220a1ee15350308606bfd1aa69807178b7f8de090f32f7cc4723c611166c68`。本审查只核该绑定，不替代另一代理对业务 Python 的独立 review。
- 本代理自己编写的 final Python 不作为本次独立审查结论；由 root 另行独立复核。

## 审查结果

1. **原 run 与执行冻结**：C 固定 parent run `3aefbca6e17245eb80810a39e2595a5f`、child `c954baed9be1276f`、本次 schema。`originalContext` 对 owner 原快照作完整相等，固定 parent PID40562、revision866、cleanup、父已退出/子为空、latestPublication=null及原完整安全诊断。执行基线用原 helper 重验，固定 `b47ec9db3fd0455e60c96c0afe826f535677e78a5202937a47294d808eb1d17f`，不绕源码冻结。
2. **签名 ledger 和身份**：原 ledger 经 `inspectUnreferencedRegressionFixtureLedger` 验签；reference、contentDigest、byteLength、6项完整身份/状态与保留观察一致。固定 owner SHA `5b30e8e67f64454d72d082e61fbbddc8cf2219aff18a55cd5aaf94d023d670c5` 与 ledger 观察 SHA `54d2c72c0754375df9024146f77beffca41f7891da41eb3db9704f59911f940d` 已实读核对。原 ledger creator=CLOSED，其余5项=PREPARED、generation0；实时父快照需 disabled、generation1138。
3. **9 targets**：由原 parent/6 entries 与业务授权内实时 identitySnapshot 的代次合并去重，固定恰好9，与业务授权、当前 claim、最终授权逐次完整比较。不会把6身份误作6代次target。`currentClaim` 重验最新epoch、存活PID及fingerprint、原owner与所有target。
4. **业务恢复先行**：`businessProof` 先拒缺失或非64hex的receipt/auth SHA，再验证私有文件、commit kind/run、36 rowIds、完整lockKey及deletedLockCount1、allRowsDeleted/externalUnchanged、authorization/snapshot/checker SHA，并重验业务三份来源。business controller必须已退出。snapshot rowIds和receipt完整相等，不能只凭数量替换业务收尾证明。
5. **六身份 helper 闭环**：控制器启动及identities动作前使用原 `proveClosed`，对现存身份的精确当前代次执行 `CLOSE_AND_DRAIN`，要求CLOSED/activeCount0并在fence后重读身份。未调用OPEN、登录或注入伪activeCount。identities前及每个helper前重新固定业务proof；逐个调用原同步 `recoverIsolatedAdminSessionFixture`，无替换SQL或绕helper。creator已absent仍走原helper的Redis/日志收尾；其他身份需principalDeleted。所有6结果必须closed且deleted/absent，每项receipt立即私有保存；最终实时只许剩原parent1138，再复核claim/fence。
6. **最终授权/快照/回滚顺序**：控制器仅允许identities→inspect→rollback→commit，命令必须带当前authorization SHA、后续snapshot SHA及commit所需rollback SHA。auth绑定精确6身份closure、业务receipt/auth、9targets、controller PID/fingerprint/epoch、执行基线和final三来源；单独snapshot-binding绑定新inspect结果。checker验证来自该controller的Python子进程链、活claim及fence后才返回final同run/schema/snapshot/cleanupActorIds。rollback/commit返回receipt必须匹配kind/flags/所有SHA，roleIds/grantIds/tableNames与inspect逐项相等。
7. **失败保存和stdin收束**：每个helper失败保存actor ID与原cleanup诊断；Python非零/timeout保存stdout/stderr/status/signal/error；checker自身失败保存私有validator-failure文件。主catch保存stage/stack/cleanup，保留claim并关闭readline、pause/destroy stdin。stop同样关闭stdin，未清除ledger、伪造PASS或自动重试未知事务结果。

## 已关闭的发现

- 原final checker读取owner/ledger观察时未传硬SHA，仅互比当前文件：已在全部读取点固定上述两个SHA。
- 原businessProof允许未提供receiptSha触发privateJson的可选hash分支，identities命令也可因undefined===undefined前进：已在入口强制两SHA为非空64hex，在claim/helper之前失败关闭。
- 原identities等待后只重验final三来源，业务三来源和receipt直到后续finalAuthorization才复核：已在identities动作及每个helper之前重新调用businessProof；使用最初固定的两路径/两SHA。

## 范围与限制

只读取两份目标JavaScript、直接复用base checker、原suite-lock/auth helper相关函数及固定保留证据，另核业务Python文件hash。没有重读全部历史、修改仓库或源码、执行恢复/门禁，也没有将自己Python审查作为独立结论。脚本语法由root已运行node --check报告通过；本次独立审查没有重复运行门禁。真实业务receipt、6身份闭环、最终rollback/commit与独立运行态读回仍须由root按受控流程完成。任一上述来源改变应重核对应diff及新pin。
