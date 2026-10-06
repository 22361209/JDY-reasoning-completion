# A220-R12 selected-02 具体恢复计划独立静态审查

A220_R12_SELECTED_02_RECOVERY_PLAN_STATIC_ACCEPTED_WITH_PRECONDITIONS

结论：当前具体 builder、safe plan 和三份精确 SQL 静态接受，0 个剩余计划级阻断；只有本报告所列前置全部落实且执行器另获独立接受后才可执行。计划仍为 safeToExecute=false/mutationExecuted=false，本审查不是已执行安全闭合、不是当前 canonical 可删除或新suite可启动的批准。原 selected02 FAIL/unknown 与缺失的锁响应body保持。

只读范围为公开 inspection/原锁候选/plan、已知公开 child、现有生成器源码和本次明确授权读取的 wrong.sql、rollback.sql、commit.sql。未读取其他 private snapshot/state/原凭据/原日志，未执行 builder/SQL、DB/API/测试/进程/服务/浏览器，未写repo。

## 冻结身份与字节

实际 HEAD 与计划同为 `c017e68dc7fdf712177b6e60a10042254c8b61d8`。父 `36e0a47620884609a4520ac055dce932`，child `108b6ed6-8a53-4926-a5ad-37840464459e`；唯一 actor `ca2891a3-4413-4ece-9746-652b4f71504f` / `r_a112_76202570a7c7696d`。

| 对象 | 实际 SHA-256 | 字节 |
| --- | --- | ---: |
| /tmp/a220-r12-build-selected-02-recovery.mjs | `fcc74870958b3da775a9010dbdb3568ebbe228ef32db3212f81cc657dbc00cfd` | 9823 |
| verification/a220-r12/selected-02/recovery-plan-safe.json | `3164705f1f8df88c94b08f764e0443af9fe7c33120a79962394d8f35345555b6` | — |
| scripts/helpers/a112-owned-fixture.mjs | `9a25187b8645dbfc777415ce158bb69c80a174477638ccf0b64b199022efdc52` | — |
| /tmp/a220-r12-selected-02-recovery-private/wrong.sql | `55ea51c91d8b931eff2881a7308eed90d8460e1315fbd6d0cba51a45eee61a7f` | 79814 |
| /tmp/a220-r12-selected-02-recovery-private/rollback.sql | `f2abf462ae059487f37279882bf0604fd7b9596cf2ef273d76bb3901f6398440` | 79818 |
| /tmp/a220-r12-selected-02-recovery-private/commit.sql | `819c2695c194c9e478c378f90c1309af605a1e45482c81b95b548aba1c52f0d9` | 79814 |

三份 SQL 均低于120KiB。plan 的 sourceInspection SHA `edc4f988762b7166f4193c0792f1d915d3add2d45badbb3c6ada54444b9fda4a`、snapshot SHA `01f1e9ed299fbc0dfea69bd396d62c2cc08a18dadf8da769c98cd1512d68a494`、frozenState SHA `bdc33ad477ccb7ad5776c60242016aef86ba6773a769a35231a0e11434db918b` 与公开inspection字段一致。本代理未打开这些私有原件；执行器必须实际核字节及新鲜状态相等，不能只信safe布尔。

## 原37锁的准确归属与恢复依据

公开 inspection SHA `79c03b01d36c71c6db0a326222b8e388a9967652b784f6b1065415ae1823c886` 记录101原表摘要相等，差集恰为doc_edit_lock/sys_user/sys_user_role/sys_user_account_set；原锁37、当前原锁0，自有两锁仍在。actor已disabled、DBsession无、roles/grants/scopes/logs均0。不能把当前状态写成原105表无变化。

原锁候选safe SHA `f15f28158daa7de68a2c0842b92e88c93083b82e0d9fb5707dfb5d1224ee7fb2` 给出：旧完整snapshot SHA `c83d7f0aa51bca4fa2b26f4346c53f5ccac9039f9b04ae4535dd47cd026e7a9b` 中37候选经过typed PostgreSQL后，count37/SHA `4c760d438e4a51075b4216477014b30116e97ec9843b9c6b66a268cf29e80b08` 精确等于本child的原锁基线；均在baseline前已过期。该typed结果是root公开只读证明，本代理没有重跑PG。

本次进一步独立解析获准commit.sql的INSERT JSON：恰37行/37唯一复合主键、列恰为锁表全部7列、无新actor行，时间均在child开始前已过期。重算同JSON.stringify形式的UTF-8 SHA 得 `05e64c0b5b1dcfd0659654248c9b311ac59bdce8365a176e61c889b6576e73b3`，与safe candidate和plan完全一致。恢复使用 `jsonb_populate_recordset(NULL::public.doc_edit_lock, ...)` 的真实列类型，不是只匹配37个单号或拿晚到行代替旧行；后置PG全行摘要再核原37/4c760…。保持旧 acquired_at/expires_at等全部列，不续期、不重新认领旧锁，也没有ON CONFLICT覆写未知现行。

## 具体事务的检查与修改范围

1. 实际SQL锁定105张public表，锁清单与105项protected plan逐项相同；在写入前核数据库/实例/schema/owner/ACL/表列约束索引trigger metadata、完整余额/编号行、actorLogs=0、全部protected完整计数/排序JSON摘要、全部8类owned图摘要，以及protected中精确UUID/单号/actor引用。没有改迁移/业务守卫、禁用约束或任意前缀DELETE。
2. 公开child已登记的quote/order/notice UUID集合与SQL的头、行parent-key和RESERVE source_bill_id谓词完全一致。owned图为quote1+quote_line1+order25+order_line26+notice1+notice_line1+RESERVE1=56，另有doc_edit_lock2，总58。builder另核27 CREATE/26 AUDIT完结、完整头/行等于先前冻结值、单一8预留及编号正常增长；不是只凭unknown被人工取消获得权限。
3. 两锁先以actor全图count2/SHA `0c6d130c2c99a6fb131c6e633ccdc3f22968625e45bb9d42e977b497157ed8c9` 在105表锁内作完整摘要CAS，再只DELETE `(deliveryNotice,FHTZD000426,固定actor)` 与 `(salesOrder,XSDD000842,固定actor)`，要求删除数2。并非按holder无条件清所有锁。builder将两条真实settled200事件、已冻结自有文档和当前锁holder/时间相互绑定；它们是本次事故独立归属证明，不补造原body或把正常自动清理条件改为允许unknown。
4. 固定actor整行包含disabled/{disabled}/active_session_token=null/active_session_started_at=null，事务内全JSON等值CAS；缺行或任一列漂移即异常。CAS位于余额UPDATE之后，但同一DO/事务内，失败会整体回滚，不能产生已提交的部分补偿。actor角色/授权/scope零及DB/Redis无会话由执行前完整新鲜快照另核；本SQL不自动复活、登录或修改actor身份。
5. 余额只对固定ID/实际version1137更新：reserved883→875、available337678→337686、onHand338561及金额/成本等其他字段保持，version1137→1138、updated_at=transaction_timestamp。保持前进补偿边界，不声称恢复旧version/time。按原生成器逆序删除七类56行，逐类要求精确数；不删除原操作日志，也不回退号码。
6. 在同一事务插回固定37原锁并要求INSERT数37。独立解析SQL中两份105项protected plan，唯一差异恰是after的doc_edit_lock期待从当前count0/空摘要改为原count37/4c760…；predicate不变，其余104项逐项完全一致。原before检查没有被替换。INSERT之后再次核余额/编号/日志/context、完整after protected与外部引用、所有8类owned图为零，全部在COMMIT之前。
7. receipt在实际COMMIT/ROLLBACK语句之后才生成，固定terminal、runOwnedRowsDeleted58/businessRowsDeleted56/ownedLocksDeleted2/originalExpiredLocksRestored37/reservationReleased8/protectedTables105。rollback.sql与commit.sql逐字比较，仅最后语句和receipt terminal不同；ROLLBACK回执记录的是事务内演练动作，必须随后全图证明没有持久变更。
8. wrong.sql以同一生成器将预期余额version1137→1138，连带UPDATE条件和预计after version改变；首个完整余额CAS应真实拒绝，未插入无条件失败。不能把任意非0当负向通过；执行器须核当前psql transport的真实退出/信号与精确CONTEXT_CAS错误，再读全current snapshot保持。它不是另一次业务清理尝试。

## 父身份差异与“105保护”的限定

safe候选对其他users/roles/grants使用旧完整snapshot比较，明确排除固定父tombstone `9cf799bc-ee01-4dad-9174-1683663aa2d4` 和新actor；这是已知父aux/shared cleanup之后的差异解释，不能写成与本child初始105摘要全部相等。当前SQL保护谓词仅排除新actor，**没有排除父tombstone**：父当前整行及其当前roles/grants状态均在protected CAS中保持，恢复不会倒改父身份或重建已经正常清掉的27自有audit/login日志。

本次事务after目标是“101直接原表+确证原37锁恢复、其余已核父/actor生命周期差异明确保留；当前104其他protected集合完全不变”。之后精确删除actor是另一既有身份恢复步骤，不能提前把SQL58行归零称为actor也已物理删除或整个事故已闭合。

## 执行器必须落实的前置与终态

- 另审一次执行器，硬pin上列plan/builder/helper/三SQL、安全证明和已冻结原owner字节（plan记录 `1cec9a666d308ac5d48ac0f66e398d6f0bce3d26bbcf5776efcbb01e0095d142`），维护原owner/dev/inode与已死原child/父和process/Docker ledger终态。保留独占恢复保护，不改写原owner、不借旧latest造正式父结果。
- 精确停止注册应用并证实原PID终结，核原8容器11卷/实际DB及Redis来源、无外部活动DB调用者及actor会话。完整新鲜context/metadata/全图/105 protected/完整actor状态与冻结候选相等后才进事务；任何漂移停止。无新的业务HTTP或重开fence。
- wrong-CAS精确拒绝→全current snapshot保持；正确ROLLBACK完整receipt→全current snapshot保持；只在两者成立后一次COMMIT。每次使用原SQL字节、ON_ERROR_STOP和确认的远端物理终态。提交intent/原退出先保全；transport或COMMIT结果未知不重放、不清claim、不自动恢复app继续请求。
- 确认COMMIT receipt后重新读取58 owned全零、37旧锁typed完整摘要/整行、指定余额after、105其他保护、号码、父tombstone、metadata，核所有断言。仅随后按原signed-ledger的固定actor和正确fence身份使用既有 recoverIsolatedAdminSessionFixture；核精确actor物理删除及DB/Redis零，另证其他105原行/恢复37锁仍保持，不采用用户名相似匹配/泛化重试。
- 恢复同build注册应用及原资源后再次证明业务图/余额/metadata/原37锁/父身份保护仍相等；health不能替代DB读回。直到全部闭合证明成立，才按原canonical归属和CAS保全/relocate相关证据。原FAIL、unknown、缺body及旧latest原样保留。

恢复37行会恢复其原来已过期的值。后续任何正常document-lock API仍可能再次运行cleanupExpired；本计划没有解决未来selected的该副作用，也不授权马上运行新suite。必须先完成本次实际恢复终审，再独立冻结后续最小源码方案与前置。主A2209/10/full2/2、R12第3提交、原两轮FAIL及12/18不变。
