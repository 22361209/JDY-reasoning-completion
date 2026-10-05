# A220-R4 final-only 恢复源码独立只读审查

结论：**当前冻结版静态 PASS，无剩余 P1/P2。支持先启动新 controller 执行只读 inspect；不表示实际恢复已通过，不替代 actual snapshot 审核或实际 rollback→commit。** 本审查未执行、导入四脚本，未调用 API/DB/claim/恢复。

## 冻结来源

| 文件 | 最终 SHA256 |
|---|---|
| /tmp/a220-r4-recover-owned-final-state.py | 02b4def2804754ec739a27fe8490e8710942ea6a31407f4342d6babcb338d44b |
| /tmp/a220-r4-assert-final-recovery-owner.mjs | 548098622accc84ab2037da79426f9a3afbab004b89ed8d8748a353226acec3e |
| /tmp/a220-r4-final-recovery-controller.mjs | 9463a41db5793ca4fe0575732db3063b7d1c5426c3cfb6664b21d6a62c978a55 |
| /tmp/a220-r4-verify-recovered-state.mjs | 3ebd31817a64de8a706277b4debcd49a721d559b30e4950b9817100abf29765f |

对照 R3 final Python 4055aee… 与当前 owned 原始合同；本轮 parent/child/journal/owned 初始证据及计划已在上轮只读规划核对。新四源码逐行审查、Python适配差异核对和实际SHA读取均完成；未把 root 的语法/纯离线结果冒称本代理执行。

## 发现及关闭

[P2，已关闭] 首稿 Python 785efd94… 的原第106行把每批 receipt.ids 长度与整个表 cleanup.exactRows.count 比较，实际 sys_operation_log 113 行分40/40/33三批，会在 SQL 前误拒绝已完成清理。已即时报告 root。最终02b4def… 第103–110行改为21对交替 INTENT/RECEIPT、同表、intent.rows IDs逐一等于receipt.ids、单批1..40；逐表累计IDs无重且等于整表count，合计172，最后observed为空。此修改正确，不减少原事实校验或增加删除范围。原错误稿未创建协调锁/DB写（root陈述）。

## 已证实的静态保护

1. **新 owner 不冒充旧 claim。** controller:15–22 明确全新 recoveryRunId、purpose/state=`recovery-after-release`、targetParentRunId，owner 无业务身份/child/latestPublication；对canonical路径原子mkdir，已存在即拒绝。checker:20–37 固定原parent/child FAIL、1024 completed/pending0、父身份/进程/secret收尾和原已发布parent SHA；核当前源码rootDigest、四临时源SHA、活controller PID/fingerprint及完整owner快照，拒绝旧parent runId作为新owner。没有重新创建旧ledger或以旧owner申请stale claim。
2. **授权、源和进程链明确。** controller以外部`--reviewed-sources-sha`绑定四文件精确有序hash对象；authorization/control-state/snapshot-binding均私有wx。checker:39–45核精确参数、真实/tmp路径、authorization SHA、controller PID、Python父进程链、snapshot SHA/run/schema/Python SHA。Python:54–57在写SQL前后验证同一新owner、recoveryRunId和snapshot，不仅检查布尔成功。
3. **原业务与身份闭合依据诚实。** Python:97–112读取原已释放parent与原失败child、172行真实cleanup和8actor名单，没有要求或制造不存在的business-commit/旧identityClosure receipt。Python actorq已增加users=0，capture必须同时users/unsafeUsers/grants/roles/scopes全部0；不存在“disabled即算不存在”的宽条件。原owned014的失败记录未改写。
4. **原92表及精确public恢复目标。** Python:90–94/115–140使用固定001/006/journal SHA、account/schema/OID1529037，完整92表metadata/table名单/data与initial一致，包含22条原种子；六role/permission完整expected及初始role拓扑精确比较，registry/grant/FK/trigger/rule/RLS/inheritance/event-trigger和依赖约束保持。仅删除唯一已证明grant e13e93f6…；其他初始grant若残留会因完整grants!=expected_grants被拒绝。
5. **admin完整状态不被掩盖。** Python:124–126同时保留actual adminDigest，并只排除该单一grant；:139要求归一digest等于原001.baseline.adminDigest。:149锁内比较actual和归一摘要，:161 commit后actual严格回原。没有排除整个ADMIN、其余grant、角色或session scope。
6. **事务保持强CAS和回滚绑定。** Python:144–162绑定完整inspect记录；commit要求同授权/snapshot/verifier/recoveryRunId的真实rollback receipt。SERIALIZABLE显式锁、完整role/registry/grant/actor/admin/schema92数据与元数据 CAS、精确删行数、DROP TABLE/SCHEMA RESTRICT保持，无CASCADE或TRUNCATE。105public只排除六role及其permission、唯一account、唯一grant，前后比较outside；真实SQL在intent/写入前硬检<120KiB并记录sqlBytes。事务后完整capture==expected，不单凭DELETE返回成功。
7. **release前独立读回充分。** verify-recovered-state:14–24另用READ ONLY查询确认六role/perms、grant/account/schema不存在，public105表名单不变，原protected、publicLogs410、原账套清单、DB身份、原admin完整digest回原及105public完整行摘要==inspect排除目标后的摘要。8actor及其关联的缺失已由Python写前后明确计数，且它们没有被publicOutside排除，独立完整105public摘要再次覆盖；这不是仅输出布尔结果。八容器的ID/name/status/startedAt/image/mounts前后核对。
8. **新锁释放不改原FAIL。** controller:26–31只允许committed阶段且绑定commit SHA，先独立读回、保存私有pre-release证据并再次核owner/source，再使用现有`relocateRegressionSuiteLockForReleaseSync`完整owner CAS；未传publication callbacks，默认no-op。仅保存helper返回released目录，没有删除canonical、purge原生成物、移除不存在旧ledger或发布父PASS。release receipt明确originalRunStatus=FAIL；stage/失败路径保留协调锁和私有诊断，未提供自动重试。

## 实际步骤仍须核实

- 新 inspect 必须真实通过：92表初始状态、唯一grant以外原admin状态、8actor及关联0、publicLogs410、原protected/registry/容器及105public摘要。静态审查不预判这些当前DB事实。
- actual snapshot 和SQL长度审后执行一次rollback，核完整状态恢复，再绑定同receipt唯一commit；最后独立readback及新owner release。新步骤发生漂移或错误时继续保留证据，不复用本报告虚称通过。
- 105public不变证明是本轮final inspect→事务后，原otherTenants基线为空的覆盖边界保持。原parent/child FAIL、R4尚未完整验收、主A220的必要入口/full责任均未修改。

## Actual inspect 后的独立文件核对

已只读核对 root 实际产出的 `/tmp/a220-r4-final-recovery-inspect-01/inspection.json` SHA `84c11e37f438c9e90a25b876eb68b69ab208f889643614f483b8c8b05d4bd928` 与 `/tmp/a220-r4-final-recovery-controller-01/authorization.json` SHA `446748cee6f3de680370dc28c455ca01dd6aea5e82722d6c778084114d78fae8`。比较程序只读取JSON/源码文件，没有导入恢复模块、调用subprocess/DB/API/claim或运行恢复。

结果 PASS：四源码SHA与审定版本不变，canonical owner完整等于authorization.owner（新recoveryRunId `30d4d30abd4141a89824c04aedede37b`、PID99355），final-snapshot-binding完整匹配snapshot/auth SHA。owned全92表/metadata/OID/data逐项等于001.initial（22种子）；6role及36条完整permission（含旧域保留的禁用行）等于journal.expected，1grant等于001中的精确原行；8actor及用户/授权/角色/scope计数0；DB身份、registry/lifecycle、FK拓扑、registry安全和eventTrigger0、11依赖0，原protected/410public日志及原账套清单/otherTenants全部匹配。public表名单唯一105，outside摘要形状正确；摘要值本身来自真实inspect，未通过额外DB读取重新计算。

原admin实际完整digest与baseline不同，但剔除**唯一指定grant**后完整user/roles/grants/scopes digest精确等于001.baseline `7ce588ac8a3663a478f3e0b84e217d2892005b090d529136fa7704651d4ec509`，因此本次观测的admin摘要差异可归属该grant；未归一化其他状态。

可继续一次 **actual rollback**，仍须通过程序写前活owner/源/SHA/完整CAS和120KiB检查。本代理未再次探测controller存活；活PID/fingerprint由实际写前后的checker负责。此文件核对不表示rollback/commit已经执行或通过，唯一commit仍需之后实际rollback receipt和完整读回。
