# A220 期间 A196 本轮失败：精确自有资源恢复准备（只读）

本记录仅依据当前源码、R14 局部合同和本轮已保存的公开/私有证据；没有访问 DB、Redis、API、Docker、浏览器、进程或服务，没有执行门禁或恢复。原父 `554e500eaa3b48348f084105176db0b7` terminal 130、A200 unclosed spawn 由 root 提供且另有代理核对；这里不替其证明关闭，不释放 canonical 锁。

## 结论与首错

- 本轮结果 `verification/a196-migration/82bd86548147/result.json` SHA256 `1632cb5ae218e7d7ddf0f7a70184953a47092e09a2efe6da30c071865ab78515`：`ok=false, cleanup=false, recoveryRequired=true`，`migrations=[]`。不能承接为迁移或幂等 PASS。
- 私有 `0008-final-state.json.failures[0]` 是 `phase=health-fetch`、`name=AbortError`、固定 message `This operation was aborted`；`cause=null`、stdout/stderr 为空。下一条是包装后的 migration-1-start 失败，第三条为 owned-resource-cleanup / `A196_R14_CLEANUP_UNSAFE`。
- 当前入口 `scripts/a196-password-migration-regression.mjs:238–262` 每次 health 请求设置 **1000 ms** abort，fetch 抛出仅对 `ECONNREFUSED` 重试；本次走 249 行，永久置 `healthUncertain=true`。原结果 `signal=null`，不是外部 SIGINT 中断本次 A196。由源码与原错误可判为该次请求 deadline 的 abort；原材料不能判断底层为何未在 1 秒内完成，也不能声称已经得到/消费了响应体。
- 本次不属于 health-body、JSON、非 200 状态或指纹拒绝。私有日志无被提取的异常类，显示 09:36:00.645 已应用 129 条迁移至 v131、09:36:01.343 Tomcat 在 56164 启动、09:36:01.352 应用启动；09:36:13.602/603 graceful shutdown。日志只解释执行进度，不替代缺失的迁移历史/用户快照/第二次迁移验收。
- `cleanupPrerequisites` 394–397 行拒绝 healthUncertain；结果 pendingHealth=0、allProcessesStopped=true、processUncertain=false、recoveryFailed=false，**仍不得因此改写 healthUncertain 或绕过原清理**。`dropAttempted=false`，没有本次 DROP 或 Redis 删除回执。

## 已有精确归属链

私有目录由 result.privateArtifacts 指向 `/var/folders/97/7tqts6sx2hl16hrmyjjzmy6m0000gn/T/jdy-a210-r14-82bd86548147`。本次逐件只读核对 **9 JSON + 1 log 的 SHA、字节数全部匹配**；文件 0600、目录 0700。原文件不改、不公开复制全文；随机 marker 仅核 SHA、不输出原值。

| 对象/证据 | 已保存事实 | 恢复前仍必须读取的事实 |
| --- | --- | --- |
| 原空基线 0001 / 创建意图 0002 | 精确新库名在创建前不存在、无该库连接；两个固定 Redis namespace 键数 0/0；baselineConfirmed=true | 原维护连接/容器来源未漂移，原库列表及非目标对象保持 |
| 0003 created-oid-before-marker | 单次 createdb 已明确成功；新库 `jdy_a196_fresh_82bd86548147`、OID `1561147`、owner `jdy`、原 comment=null，已持久化 | 同时按 name **和** OID 查回，必须仍是唯一相同对象，不领养替换库 |
| 0004 ownership-confirmed | creationConfirmed/durable/markerConfirmed=true、createOutcomeUncertain=false；精确 marker SHA `fffbedbfdf713450019afcecdab653ac3baaa5d41754c6a96b760a2cb5996628` | 实际 comment 完整等于私有原 marker；不得在恢复补写 marker |
| 维护连接 | maintenance DB OID `5`，postmasterStartedAt `2026-10-02 18:02:34.754763+00` | 两字段完整相等；此记录**没有**原 PostgreSQL system_identifier、容器完整 ID/volume，须承接本父原始运行 baseline/pins，不可用新读值冒充原基线 |
| 两 Redis namespace | `jdy:a196:migration:82bd86548147:session` 与 `jdy:a196:{migration-82bd86548147}:password-reset`；原始均空；launchEnvironment 225–235 行精确接入 | 相同 Redis 容器/DB0来源下重新完整扫描这两个精确 namespace；当前是否为空尚无证据 |
| 0005/0006/0008 进程 | 第一轮 registered PID 32754、端口 56164、非 detached Maven；最终 stopped=true、forcedKill=false、healthy=false；launch 指纹与来源绑定 | 当前已无其精确进程/后代及端口监听；应结合原父已验签进程记录、start-time/fingerprint，不能仅凭 PID、日志或 grep 名称 |
| 源码来源 | source-set 136 个文件，SHA `398fcf6fa6cc14dd8ef899020ebd251659c02622f7488336bb7235fdc01c4127`，脚本 `aa6eb637985341c21358dbe2bab2eab957ffbf112939d37b6198105c453bf88d`；本次只读重算 136 文件均匹配；head V131 | 恢复脚本自身/授权/原证据另固定 SHA；原来源不变不等于应用本轮验收通过 |

关键原凭证 SHA：0001 `a112a646e446e22520550838401d6dfd63836386113863bde94861801197d22b`；0003 `890a8560247ae30b1d07dc89ec7289a155f7f332254de02ebcf5701815df5941`；0004 `1ea340b3cefe55cf71c69c9648b718454c85b1995f90c7b62f5305cd7cef864e`；0008 `2328561805980ee540c65a33e7b944472044d1bf829adeb44897455f76ee9557`；原 log `a168a85fb8bbb4b64fab571dff866a492206eba2e65922911fe340b16e0e3a53`。其它文件以原 result 的固定十件清单逐件绑定。

## 最小独立恢复程序与停止条件

1. **先保全，再独占。** 正式恢复包固定本父 run、child 精确结果、上述十件原材料、原 parent owner/baseline/签名调用与进程记录，私有保存并复核 SHA/模式。由 root 的统一恢复 controller 持有与原 owner 相符的活 claim；不能把 A196 自有库的证据当成 A200 spawn 已关闭。每次破坏动作前重新核活 claim 和固定目标；不自行复用旧 A220 硬编码 claim/数据库脚本。
2. **只读 inspect 闭合未知状态。** 除上表身份读回，必须观察原父/子退出、精确 Maven/Java 后代和原端口无生产者、目标 DB 当前连接为 0；目标内若存在 `public.sys_user`，检查 `active_session_token` 与 `active_session_started_at` 均无值；若存在 `public.sys_session_account_scope`，要求 0。如不存在，保留 to_regclass 事实而非伪造“表已清”。两个 Redis namespace 必须实际终态可判定。GET 本身不替代这些证明，pendingHealth=0 也只说明本地请求 bookkeeping 已结束。
3. **最小写集。** 首选两个 namespace 当前均空则不发任何 Redis DEL。若出现键，先固定精确键/类型/归属及私有快照并独立审查条件删除；拒绝 namespace 外键、未知/新出现或漂移对象，禁止 FLUSHDB、通配删除或重置共享会话。DB 仅允许对本次已证明的新库做**一次** DROP；不逐表删业务、不改系统原用户/密码、不重新跑迁移/启动应用，也不终止未知连接。
4. **DROP 的真实限制。** 复用原 417–431 行的 name+OID+owner+marker+maintenance 连续读回、会话/连接 0、意图先私有落盘、单次调用和原 name/OID 独立后读。原 dropdb 按 name 执行，与前置 OID 读回不是原子 CAS；必须保留这一限制并依赖真实独占协调，不宣称已消除替换窗口。DROP DATABASE 不能事务内 ROLLBACK，不制造“回滚演练”证据；先只读 inspect → 独立审查 → 一次实际删除 → 独立终态读回。结果未知不重试；若异常后观测已消失，也保留命令失败/未知回执，不制造成功。
5. **完整收尾。** 后读证明原 name 与 OID 均不存在、相同维护身份、目标连接 0、两个 namespace 0；原 parent baseline 覆盖的非目标 DB/Redis/容器/卷/服务来源保持。A200 及其它父恢复义务由统一 controller 完成后，才可调用原 helper 处理 artifact/ledger/锁。恢复结果另写，不改原 A196 FAIL、healthUncertain=true、cleanup=false 或 parent terminal130；不能据恢复成功增加必要集通过数，也不能预记 A210/R14 本轮门禁通过。

任何 marker/OID/owner/maintenance/container 来源漂移、未知进程、非零会话/连接、未知 Redis 键或回执，均停止写入并保留私有诊断；不用“仅健康 GET”直接豁免。

## 现成复用点（仅来源参考，不在此执行）

- `scripts/a196-password-migration-regression.mjs:141–168,188–213`：数据库完整身份与 Redis 精确 namespace；`340–347`：会话表存在性/active/scope；`394–431`：原清理前提与 DROP 单次结果限制。建议只摘取到本次固定输入的临时恢复程序，**不可 import 整入口**（491–500 行会自动启动运行）。
- `scripts/helpers/regression-process-tree.mjs:67,178,208,275`：已持久化记录归一/身份分类/精确信号；旧进程进程内控制器不是可凭一个 PID 重建的归属凭证。另代理负责原父/A200 ledger 闭环。
- `scripts/helpers/regression-suite-lock.mjs:178–186` 活 recovery claim 与 `289–296` 精确 recovered relocate；`regression-fixture-ledger.mjs:511–544` 验签读取/移除；`regression-artifact-safety.mjs:214,303,457` 原基线恢复/差异清理仅在**原失败证据另行保全之后**由 root 统一执行，不让 purge 删除恢复材料。
- `scripts/a210-r14-password-migration-contract.mjs:69–71,552,629,704–724` 已明确模型不证明真实 DB/进程、1 秒计时与 health 未闭合拒绝。这些是合同来源，不能拿旧模型 PASS 代替本次实际 inspect。
- R14 归档合同 `docs/archive/2026-10-04-A210-R14-密码迁移验证受控进程与临时库清理.md:38–45` 是本次恢复不能削弱的原边界。旧 `/tmp/a210-r14-run.py`、`/tmp/a210-r14-bind.mjs` 是运行/证据工具，非本轮自有资源恢复命令，不应直接重跑。

没有本轮待人类选择的新业务规则；这是已连续授权队列内、尚待 root 正式独立激活并审查的安全恢复。具体健康请求稳健性若需改实现，须在恢复后单独限定直接原因，不在本只读准备中变更 1 秒阈值或失败闭合策略。
