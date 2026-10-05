# A220-R3 最终恢复 Python 设计与交接

仅活动 A220-R3。本轮 parent `131ac27b3bb34e929bbbfe1d67d74ddc`、child `36b77dadd1008cdb` 的18/28及库存RD void409/严格cleanup失败事实保持。本文件说明恢复工具，不改变业务验收结果，也不授权或执行恢复。

## 交付及验证

- 新工具：`/tmp/a220-r3-recover-owned-final-state.py`，0600，SHA256 `4055aee7693c60f55e1b58f7cb37695dee53aeba3aef0ab99b2c6c8bc3265dbc`。
- 模板：`/tmp/a220-out01-recover-owned-final-state.py`，SHA256 `24ee77616c8ebe89486e3441589d3c1ff75da7a420205ba6ee1217f68d871d1e`。旧文件未改。
- 22个原顶层函数AST完全一致；仅本轮常量/证据SHA/路径/身份与业务数量/锁归属替换。`ast.parse`和内存`compile`通过，无执行、无pycache。统一diff已人工静态核对，无旧run/token/schema/account/OID/actor/grant/lock/checker绑定残留。角色数仍6，表数仍92，public仍105。
- 仅新增工具与本说明。未执行inspect/rollback/commit、API/DB/Redis读写、claim或门禁；未修改仓库、旧工具或任何证据。

## 已离线固定的本轮证据

- journal：`/var/folders/97/7tqts6sx2hl16hrmyjjzmy6m0000gn/T/jdy-a220-roles-36b77dadd1008cdb/0554-final-diagnostics.json`；SHA `41b02166b6f58eef0a1b5860c114913f7690b75b6a5ab1c07923fccc59307391`；unknown=false、clientsClosed=true、单一fixture。
- owned：`verification/a220-owned/a220_main-8ff0bb04aba5f791-001-owned.json`；SHA `95f05ee4683ee63a34e51bb20c5115babdf5314081409fd6db169872383ee4e2`。
- lifecycle：`verification/a220-owned/a220_main-8ff0bb04aba5f791-006-lifecycle-confirmed.json`；SHA `8593b4e90cbc1bc26eea5051589b36a31206343d4ff10cc94fd60109861198c6`；next完整等于journal.businessRegistry。
- account：`8dab01da-f1a6-47ff-897a-7c5854e826b4`；schema：`tenant_a220_a220_main_8ff0bb04aba5f791`；OID `1526312`；92张初始表及metadata/data全保留。
- 剩余original-admin grant：`500fcd8c-b72c-488b-aa6f-d095ba133b59`，user `3af602f1-3fd3-412f-89cd-19781f35ac59`；初始三grant还必须精确包含parent reusable `9cf799bc-ee01-4dad-9174-1683663aa2d4` 和本轮creator。
- runtime沿用 `verification/a220/runtime-01/containers-after.json`，SHA `b920d62e6b891071f3c284af2ab7fd91255a192f18319ae946540a52e783998b`，已离线核对；真实container identity仍由执行时guard核验。
- ledger观察 `/tmp/a220-r3-browser-01-retained/ledger-observation.json`：SHA `70e22f046ed631dd17ecaf39239d0d52a73e4f41881f72d42e6d022aa35cd479`；8 entries，rootDigest `db17e2ef1a0506ac51c9f9a84a426e4eab0187261495099a9d7d896cc624c059`，已离线核对。本Python不替代root checker对签名ledger、源码及请求fence的验证。

## 业务与身份前置凭据

root已确认业务receipt接口与新checker路径。

业务receipt仍要求 `kind: A220-owned-business-commit`、精确parent run、allRowsDeleted=true、externalUnchanged=true；rowIds恰好104且各表数组内无重复；deletedLockCount=1；lockKey必须完全等于：

```json
{"documentType":"otherStockIn","billNo":"QTRK000004","holderUserId":"c9a5f20d-ec43-499b-9122-a221a6bf1657"}
```

锁归属从固定私有live-business-01读取，SHA `592208907c742838e526ef9268a28b16648a34f0187aa39721ea17cc80d1d9de`；最终Python依赖已审业务阶段完整行CAS/成功commit证明，不自行采信即时锁读回替代业务归属推导。

identity closure proof要求精确parent run及以下8个唯一userId，每个closed=true；完整集合与journal/f.actors一致：

- creator `cce8ef6c-ceb3-4f16-9230-72343bcb1c13`
- admin `e361d6f9-6968-4c01-92d4-aa1464113eda`
- R `47c8c2ad-09b2-4c58-8586-cd1efcd8eae7`
- RC `798b3ab0-0b4e-43e1-bbef-4ce25bc6a10c`
- RA `f662bfe0-1f1b-4381-8906-bc9c045cdf2b`
- RV `f1e1dc13-9081-4b4c-8f04-fc52007373fb`
- RD `c9a5f20d-ec43-499b-9122-a221a6bf1657`
- EMPTY `1694a9e3-264a-44a5-945b-0d2cd4690bf0`

creator原已absent仍必须走原helper闭环并纳入proof；原admin和parent reusable不属于这8个helper actors。`parentCleanupActorIds`仅本轮admin `["e361d6f9-6968-4c01-92d4-aa1464113eda"]`。

## 保留的恢复保护

CLI仍为inspect/rollback/commit及原out、authorization、snapshot、rollback、claim-verifier各path/SHA参数。inspect也必须先提供真实业务commit和8身份closed proof。Python自身inspect不调用claim，root controller须在调用前执行活claim/源码/ledger/当前代次fence验证；rollback/commit由Python在事务前后调用独立checker。

完整DB/container身份、92表名字/metadata/初始空或默认数据、6角色与全部permission整行、registry生命周期整行、初始grant及剩余grant整行、FK/触发器/RLS/rule/inheritance安全、所有账号/角色依赖为零、原protected/admin/账户/public日志、105public外部摘要、otherTenants原空基线比较全部保留。otherTenants={}不代表核过其他tenant全内容，public outside只证明本次恢复排除精确目标之外前后不变。

SERIALIZABLE、ACCESS EXCLUSIVE锁、120KiB SQL限制、60s statement/5s lock timeout、事务内完整CAS、权限/role/grant删除计数、92表与schema DROP RESTRICT、registry删除后outside不变、rollback全部恢复及commit全部移除后的完整读回均不变。commit必须精确匹配同snapshot/auth/checker SHA的真实rollback receipt，未知结果保存failure并停止，不盲重试。

## 未解决 binding 列表

静态本轮源常量均已解决，无占位值。以下必须由root在实际受控流程中生成并审查，当前不能宣称成立：

1. `/tmp/a220-r3-assert-final-recovery-claim.mjs`实际源码及SHA；必须保持 `--phase final --run-id --schema --snapshot-sha256 --authorization` 和 `ok/phase/runId/schema/snapshotSha256/cleanupActorIds` 输出合同。
2. 104行+1锁真实business commit receipt路径/SHA。
3. 8身份原helper真实闭环proof路径/SHA及签名ledger/current-generation fence证明。
4. final authorization路径/SHA：runId、childToken、phase=final、schema、finalPythonSha256、parentCleanupActorIds、businessCommitReceiptPath/Sha256、identityClosureProofPath/Sha256及root checker所需controller/claim/source/ledger绑定。
5. 本轮最终inspect snapshot路径/SHA、真实rollback receipt路径/SHA；commit前必须原值精确绑定。

root另行独立review新Python diff；本代理的语法/差异检查不是独立review或恢复验收。上述代码pin变化时相应重新审核，不降低任何SQL保护或实际终态要求。
