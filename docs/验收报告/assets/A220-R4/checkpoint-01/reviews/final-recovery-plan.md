# A220-R4 browser01：旧锁释放后的最终恢复方案（只读，未执行）

结论：可以复用 R3 final Python 的完整 CAS/事务主体，直接恢复本轮六个 role/permission、自有 grant、registry 和原 92 表 schema；不需要重跑已经完成的业务删除或身份清理。必须新增明确的 `recovery-after-release` 授权来源和活协调 owner，不能把本轮当作旧 stale owner/claim 仍存在。原 child/parent FAIL 保持，不能因 28 组业务断言通过或人工恢复成功发布父 PASS。

## 1. 已核事实和剩余验证边界

- parent `cb63f00e68904f95910c9b1347065188` / child `b9cbedfb63fe2e78`；account `a21d171f-5d4f-4d52-9f8a-f0e4cff63d4a`；schema `tenant_a220_a220_main_ca63a2cf846003dc`，OID `1529037`。
- parent 终态 `ok=false`，22:32:06.580Z—22:53:06.044Z；Docker intent/completed=1024、aborted/pending=0（psql883/Redis141），auxiliaryFixtures.closed、processOwnership.complete、dockerLeaseClosure.complete、executionIntegrity.complete 为 true；suiteLock.releasePrepared/releaseCommitted 为 true。postflight 因六个自有角色和 shared-admin digest 漂移为 FAIL。父 suite tombstone 是原机制保留 disabled/runtimeAccessCleaned，不是需要本次删除的新业务 actor。
- 原 child journal unknown=false、clientsClosed=true；fixture.cleanup.loggedOut/drained/businessRemoved=true。21 对 `exact-business-delete` INTENT/RECEIPT 顺序交替，表和 IDs 逐对相同，合计删除172行，最后 receipt.observed 及 fixture.expected 的22个业务表全部空；cleanup.exactRows count总和172。此为真实原 cleanup，不制造一个不存在的独立 business-commit receipt。
- 本轮 read-only 文件确认 business0、lock0、registry与生命周期终态匹配、8个 actor 的用户行均 absent、六个 role 完整行均匹配旧 expected、originalProtected=true、protectedChanges=[]、容器身份匹配。没有 role-delete receipt，因此六个 role/permission 的删除计划仍全部待办。
- **“业务0”不等于92表全部空。** 001.initial 的92张表原有22条种子：md_unit5、md_warehouse8、md_product_category4、md_production_department5。final inspect 必须把92表完整摘要与001.initial.data比较，保留这22条初始行作为 schema 原状证明，然后才按原合同 DROP 已证明自有的92表。
- 原 admin 用户ID `3af602f1-3fd3-412f-89cd-19781f35ac59`，本轮创建时自动授予的 grant ID `e13e93f6-c434-4b85-a7d8-7aa6e89b688d`，完整原行在001.grants，version0/ADMIN/非default/精确account。初始另有 creator grant `6d3f38ae-7a4f-4b4f-8341-7531ff4ddab4` 和 parent grant `e072279e-a73d-470d-8072-c58e428cb3c2`；它们应已随对应身份/父收尾清除，须读回严格缺失，不能一并猜测授权删除。
- **目前尚不能独立声称 admin 漂移仅为这1 grant。** journal.protectedBefore.admin 只覆盖 sys_user 行；父 postflight 的完整 session digest 包含 user/roles/grants/scopes。新 inspect 必须同时保存实际 adminDigest，并证明仅排除上述 grant 后 `adminDigestExcludingOwnedGrant == 001.baseline.adminDigest`（`7ce588ac8a3663a478f3e0b84e217d2892005b090d529136fa7704651d4ec509`）。不匹配即停止，不归一化其他行/版本/会话/授权。

## 2. 固定 binding 清单

所有私有证据继续600/单链接/同UID/SHA校验；以下必须绑定到新恢复 authorization，原文件保留，不改写：

| 源 | SHA256 |
|---|---|
| /tmp/a220-r4-browser-01-retained/parent-result.json | 7bfe031feb9484cbf3b754805a8847c1cd7a6d7547ce855823d9192028d373e6 |
| 同目录 private-journals/0844-final-diagnostics.json | 3af36b7cb37d97ccedde34db13433975d682ead3b6566594ef624ad3e6042272 |
| 同目录 readonly-recovery-state-01.json | 9b5767ac739ab1adb8862aac9386519387f256834eeeecc8109a4a406c0c36f8 |
| 同目录 live-business-01.json | 61c4c1d91a0181e87cbc349b000ea4f3831cacaae7c6307dfa61c9ccc2ba880d |
| verification/a220-owned/a220_main-ca63a2cf846003dc-000-intent.json | 5b9a0b258fb9bcf0460b7eeffba80881a7492a97054d961a2404ffbe8c185c52 |
| 同前缀001-owned.json | 0e3d37e0104b4f7855e9bc19bec654d6a10a81973013dc0c33d61a0ddc95359e |
| 同前缀006-lifecycle-confirmed.json | 25df4bfebb64544952c1caf3568efb51e074306c76d8cdacd33e05389e23dd54 |
| 同前缀013-drained.json | 8f7cbc0396c94996bce259139511c13c93b69eca80efd4b0946eb62e3793f4d6 |
| 同前缀014-identities.json（原失败，不能改成closed8） | f85205b082e8450504c6ddcd4cf04885298ebfc18117a1e2270544f2930bd6c0 |
| R3 final Python复用源 | 4055aee7693c60f55e1b58f7cb37695dee53aeba3aef0ab99b2c6c8bc3265dbc |
| scripts/helpers/regression-owned-account-set-fixture.mjs | bc1c8e0efe18c2e6f4fed60501964ee33e347f2a71081a5111ec576a7fd525b8 |
| scripts/helpers/regression-suite-lock.mjs | 17a6b81f40d8889e97e3bfa6b8a2571f800a515e483c3d015807c4e2174e7362 |

还需绑定：本轮最终 roles 脚本 SHA及保留证据 manifest SHA、运行时容器pins、源码执行rootDigest `cda9069ef139dc534a94a88dd9a1284d8c00abf0671bc51d060f5220fd692969`，新 Python/controller/verifier SHA，新 authorization SHA、新协调 owner 的 runId/PID/进程fingerprint/ownerRevision，实际 inspect SHA 和随后实际 rollback receipt SHA。父结果的聚合 closed 结合8个固定 actorID的当前缺失及全部关联0，替代不存在的旧 live ledger/逐身份 final receipt；报告明确这种证据来源，不能称旧 ledger 已重新验签。

## 3. 新协调锁与最少步骤

1. root 保全本轮原FAIL、私有证据与源码pins，确认原 parent/child 均终态、旧canonical/released目录不存在。原 parent 结果、原 owned014失败不改写。若出现任何正在运行的 suite、新actor/业务写入或不明目录则停止。
2. 用全新 recoveryRunId/PID/fingerprint 独占创建同一 canonical 协调目录（原子 mkdir，已存在即拒绝），owner明确 `purpose=recovery-after-release`，并单列 `targetParentRunId=cb63…`。此锁只为互斥恢复，不创建新业务管理员，不伪装原suite owner；root实现 live-owner guard，写前后检查当前完整 owner、活PID/fingerprint、专用purpose和所有SHA/binding。不得调用旧 `acquireRegressionSuiteRecoveryClaim(staleOwner)` 去重建已经不存在的原授权。
3. 生成本轮专用final授权，保存固定 evidence 路径/SHA、parent/child/account/schema/OID、六role精确IDs/expected、唯一grant完整行、92表、8actorID及新owner身份；分别执行只读 inspect、独立审查后实际 rollback、再固定该receipt做唯一 commit。每次使用新的私有输出目录，wx输出，任何失败保留锁/证据，不盲重试。
4. rollback 同一事务锁全92表和role/registry/identity关联表，完整CAS后按拓扑删permission→role→唯一grant→DROP92表 RESTRICT→DROP schema RESTRICT→删唯一registry，然后ROLLBACK。读回必须等于完整before，包括全部public之外摘要、原admin实际digest、role/grant及schema初始22行。
5. commit必须绑定同授权、snapshot、Python/verifier与真实rollback receipt；执行相同事务并COMMIT。完整读回 six role/perms0、grant0、account/schema0、8actor及其grants/roles/scopes0、原admin完整digest回原、原账套清单和原protected回原、publicLogs严格等于journal410行基线；105 public排除仅这些精确目标的摘要不变。
6. 独立终态读回后，root用 `relocateRegressionSuiteLockForReleaseSync` 的完整owner CAS和validateOwner（新活owner）原子释放新协调目录，publishLatestSync/rollbackPublishedLatestSync保持默认no-op。只处理该函数返回的精确released目录，保留私有恢复审计；不删canonical路径、不调用旧ledger移除/旧baseline purge，不生成或覆盖父PASS。失败与业务28组通过分别记录，恢复结果单独记录。

## 4. Python最小适配点（此任务不实施）

以 `/tmp/a220-r3-recover-owned-final-state.py` 为基线另存本轮专用文件，仅换固定IDs/pins和授权来源：

- 去掉本轮不存在的 businessCommitReceipt/identityClosureProof/stale final-claim 假设。新 `businessCleanupProof` 直接绑定本轮 journal的21对精确SQL receipts、exactRows172、businessRemoved和当前22业务全空；新 `parentClosureProof` 绑定原parent closed/release事实、8actor roster与当前缺失/关联0。旧owned014仍是2closed/6失败，必须保留其原意，不能拿它证明8closed。
- `claim()` 改为本轮新 `live recovery owner` verifier，返回并校验 `recoveryMode=recovery-after-release`、recoveryRunId、targetParentRunId、schema、snapshotSha、当前完整owner identity。原receipt kind可保留 A220-owned-final-*，追加recoveryMode/recoveryRunId，禁止混成旧同run stale claim。
- `actorq` 增加固定8 actor的实际用户count==0（旧版 unsafeUsers==0允许disabled残留，不足以匹配本轮“8 absent”），并保持grant/role/scope0；原suite tombstone和原admin不进入这8人的删除目标。
- 保留完整 role/permission CAS、两表初始metadata/FK白名单；全92表metadata/OID/table名单/data==initial，原账户registry==006.next，registry FK及trigger/RLS/rule/inheritance/event-trigger拒绝、全部依赖0。唯一grant全行从001推导，只允许这一条残留；其他本轮初始grant必须缺失。
- 保留 `adminDigestExcludingOwnedGrant` 校验和实际digest锁内CAS，commit后actual adminDigest严格回baseline。public105的排除集合只含这6role及其permission、这个account和这1grant；禁止排除整个ADMIN或整个tenant关联表。
- 保留SERIALIZABLE、显式锁、精确删除行数、RESTRICT、完整after==expected、120KiB guard。建议将最终byteLength检查放在transaction-intent/写SQL之前并写入私有intent（与business程序一致）；超限不拆散原子事务、不加额度、不改断言。

## 覆盖限制与后续

现有只读状态尚无“排除唯一grant后的完整admin digest”证据、全92表初始摘要实比、publicLogs410逐行实比、8actor关联0；这些是新inspect必须证实的前置，不能从 originalProtected=true 外推。001.baseline.otherTenants为空，105 public摘要证明的是final inspect→事务后的其他public行未变，不冒称整库105历史基线全部覆盖。

本文件仅只读计划：未执行API/DB/claim/恢复，未改Python/仓库/服务。root在授权新文件、独立review与实际rollback之前不得直接commit。28组/97断言46图8CSV来自本轮业务结果，父/子因收尾失败仍为FAIL；恢复只能收束数据安全，不自动抵扣主A220完整标准入口或full责任。
