# A220-R4 final-only 实际恢复证据独立审查

**PASS：本轮最终恢复证据链、只读读回成功回执和新协调锁释放闭合，无剩余阻断。** 原标准入口 parent/child 仍为 FAIL；本结论只接受已执行的残留恢复，不把1024额度失败改成回归通过，不接受R4整包、不抵扣主A220必要区域/full责任。

本审查只读源码、私有JSON及精确进程/锁路径；未执行/导入恢复脚本、未访问DB/API/Redis、未启动测试或服务。

## 1. 四份冻结源码

| 文件 | SHA256 |
|---|---|
| /tmp/a220-r4-recover-owned-final-state.py | 02b4def2804754ec739a27fe8490e8710942ea6a31407f4342d6babcb338d44b |
| /tmp/a220-r4-assert-final-recovery-owner.mjs | 548098622accc84ab2037da79426f9a3afbab004b89ed8d8748a353226acec3e |
| /tmp/a220-r4-final-recovery-controller.mjs | 9463a41db5793ca4fe0575732db3063b7d1c5426c3cfb6664b21d6a62c978a55 |
| /tmp/a220-r4-verify-recovered-state.mjs | 3ebd31817a64de8a706277b4debcd49a721d559b30e4950b9817100abf29765f |

当前四文件字节均与已审版和实际 authorization.sourceHashes 相同。上轮发现的批次40/40/33与整表113混淆P2已在最终Python中关闭，本次不涉及新代码修复。

## 2. 实际证据和绑定

| 证据 | SHA256 |
|---|---|
| /tmp/a220-r4-final-recovery-inspect-01/inspection.json | 84c11e37f438c9e90a25b876eb68b69ab208f889643614f483b8c8b05d4bd928 |
| /tmp/a220-r4-final-recovery-controller-01/authorization.json | 446748cee6f3de680370dc28c455ca01dd6aea5e82722d6c778084114d78fae8 |
| /tmp/a220-r4-final-recovery-rollback-01/receipt.json | e8503ef708168bc37ba6d8c31e9219e2c499cda865fdc7bb95e43d9db424f247 |
| /tmp/a220-r4-final-recovery-commit-01/receipt.json | 135951b1b8491693468dd005560e57a8207c563f7d24fabf0dc91df9dfcb89ed |
| /tmp/a220-r4-final-recovery-controller-01/pre-release-state.json | 69050d1e7ebd81ce12617215bb66de027a3424ed8de6b0bab60bc4cad814dc52 |
| /tmp/a220-r4-final-recovery-controller-01/release-receipt.json | 5bbd6e0ec974522effefdc0d05e0400f371a70dde8020bb136d0f4c0019b2dec |

所有证据均读取实际字节核SHA，并核对私有文件为同UID/单链接/普通文件/无group-other访问权限。两个实际阶段目录的inspection.json内容分别完整等于首份已审snapshot；不存在把第二次读回另当新baseline的情况。receipt固定旧parent `cb63f00e68904f95910c9b1347065188`、新 recoveryRunId `30d4d30abd4141a89824c04aedede37b`、mode=`recovery-after-release`、同一snapshot/auth/verifier SHA、精确6role/1grant/92表。rollback receipt的allRestored=true与commit receipt的allRemoved=true及externalUnchanged=true正确对应；除动作和结果标志外两份receipt完全相同，满足程序真实rollback先于commit的绑定要求。

实际 transaction-intent：rollback SQL 115,349 bytes（SHA32c1c2df…），commit 115,347 bytes（SHA3dd22ca9…），均低于固定122,880字节排他上限；其run/mode/snapshot/roles/grants/tables分别与receipt及已审snapshot一致。controller、rollback、commit目录没有新增failure/error文件。root报告controller session46753 exit0；本代理另用只输出PID/PPID/PGID的ps确认PID99355已不存在，没有声称从JSON独立取得进程exit code。

## 3. 完整状态恢复读回

首份实际snapshot已在上一份审查中逐项对照001-owned/006生命周期/journal：92表metadata/data==initial（22种子），6role/36permission完整expected、唯一grant、8actor用户/授权/角色/scope0、public105/log410、11依赖0、原protected及registry成立。admin实际digest仅在排除唯一grant后等于原baseline，原数据未被归一化其他差异。

本次实际rollback/commit后receipt只会在冻结Python执行`after == expected`后生成：rollback恢复完整before；commit严格转为roles/perms/grant/account/schema不存在、admin完整digest回baseline，其余before字段保持。release前另一个冻结JS读回器实际完成以下比较，成功summary与pre-release-state/release-receipt两处完全相同：

- 6个自有role及其permission、唯一grant、account/schema计数0。
- 105 public表名单与inspect相同，当前完整public行摘要等于inspect只排除上述精确目标后的outside摘要。
- 原protected、原public操作日志410条逐行、原账套清单、原admin完整user/roles/grants/scopes摘要回原。
- PostgreSQL身份匹配，原otherTenants为空的覆盖边界保持。
- 既定8个容器的ID/name/status/startedAt/image/mounts读回前后匹配运行时原pins。

8actor及关联已被Python写前后明确计数0，且没有被publicOutside排除，独立105public完整摘要再次覆盖其不变。**证据边界：此审查没有再次连接数据库/容器；独立核对的是实际读回成功记录及冻结代码的完整断言。** release摘要未另保存全部post-state原始行，不将summary冒称新一轮原始DB快照。

## 4. 协调锁、进程与历史FAIL

精确canonical路径 `/var/folders/97/7tqts6sx2hl16hrmyjjzmy6m0000gn/T/jdy-erp-regression-suite.lock` 不存在（亦非悬空symlink）。`released-directory-private.json`记录的唯一helper返回目录实际保留，其owner.json完整等于authorization.owner；路径为同parent目录下 `.released-30d4d30abd4141a89824c04aedede37b-5997d31a-656d-48a5-906b-60e41dfe7f65`。没有删canonical目录绕过原子helper，没有伪造旧stale claim。冻结controller没有传publication callbacks，故释放使用默认no-op；release明确originalRunStatus=FAIL。

当前仓库公开 `verification/regression-tier-area-security-only-a220-document-role-regression-latest.json` SHA仍为 `7bfe031feb9484cbf3b754805a8847c1cd7a6d7547ce855823d9192028d373e6`，与保全parent逐字节相同且ok=false；保全child SHA `7bedfa774a931696d98d0da2ae24e2ec6e4a993f7e0f798c34e0d93d7f88c71b` 且ok=false。人工恢复没有改写原完整入口FAIL。

可将本恢复记录用于R4未验收检查点，后续容量问题按独立R5治理。不得凭28组业务完成、恢复成功或本只读审查PASS升级原回归/整包交付结论。
