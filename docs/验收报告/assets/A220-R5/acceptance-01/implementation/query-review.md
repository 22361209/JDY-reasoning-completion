# A220-R5 查询合并窄审

结论：当前源码无剩余 P1/P2。本审支持合并查询/观察位置及容量台账的静态等价性，不替代 PostgreSQL 实际执行、标准入口或安全终审。只读源码、当前 docs12、原 R4 journal 与容量统计文件；仅写此报告，未调用 DB/API/Docker/浏览器、未执行测试或入口。

最终源码：scripts/a220-document-role-regression.mjs SHA256 `e4115ee4b419bf8e44cdd7d0ea8f0008a955098dfd3eb3915bc698a54828243b`。初审 `6f85360d…` 中成功 RECEIPT 早于 after/planned 比较，与 R5 合同不一致，已反馈并由 root 修正；本结论只适用于最终 SHA。

## 逐项等价与计数

| 当前位置 | 原调用→新调用；原完整断言保留 | R4路径节省 |
|---|---|---:|
|229–232 adopt|snapshot+registry→同一SELECT两完整对象；registry未建立时仍只读snapshot|49|
|438–452 deniedWrites|请求前snapshot+clock和请求后clock+snapshot分别合并|56|
|703–704 releaseLocks入口|snapshot+locks完整对象合并，drain仍在之前|34|
|722–724 releaseLocks释放前|本次服务器时间+当前完整锁行；所有expires/行相等断言仍在真实DELETE前|至少17|
|725–727 releaseLocks释放后|实际API成功回执后重读locks+snapshot，分别与期望/原业务比较|17|
|751–753 deleteOwnedRoles|完整role/permission state+两种依赖计数同读；事务CAS与删除后state不变|12|
|774–776 deleteOwnedBusiness入口|snapshot/locks/registry/metadata四读合一|3|
|96–115 protectedSnapshot|首次2读；之后新鲜schema名单和全部原digest同读|32|
|793–814 business21批|既有DELETE事务COMMIT后，同一psql命令执行完整snapshot|21|
|合计||至少241|

次数来源为固定R4 journal：49次已建立registry的adopt、28组deniedWrites、34次releaseLocks、17次锁释放、21批业务删除/172行。六角色删除及roles-restored/final是正常成功路径后续责任，不伪称R4已执行。protected后续次数为1 owned-roles-only+28岗位+1 business-complete+1 roles-restored+1 final=32。32中30、188中176以及业务21发生在身份前，因此旧1024截断前节省至少227；未来角色/保护尾部再省14，不得重复抵扣。旧releaseLocks的every内每条锁单独serverClock；若某次存在多锁，其节省比表中17更大，241采用保守一锁口径。

## 关键观察边界

- combinedRead:71–73仍经jsonSql→sql:64–68；返回全对象，未将完整行验证缩为布尔/数量。所有新SQL仍受原UTF-8 `<120*1024`调用前硬检查；无新增执行通道。
- deniedWrites:438的查询返回后才构造/派发真实API循环:448–450；:451结束查询在所有await api完成之后。clock_timestamp值虽与snapshot在同一SELECT中求值，但SQL字段求值先后不影响两侧边界：开始必在API之前，结束必在已完成API之后。原日志时间范围、行数、人员/tenant/失败原因、原日志不变断言仍完整。
- protectedSnapshot:96–115首次仍动态枚举；之后从原business键重建固定schema，查询中再返回新鲜DISTINCT名单，仅排除当前fixtures的精确schema。名单增删导致assert失败，原表缺失导致SQL失败；完整business/admin/roles/permissions/catalog每次现读。额外schemas字段通过后剥离，返回原shape。identifier原正则不允许点号，按`.`解析原schema键在该来源下成立。
- 793–804只在原DO/DELETE/数量校验完成COMMIT之后追加snapshotSql；它仍是原22张表的完整to_jsonb聚合、原排序和空数组规则，未使用planned或局部RETURNING当实际读回。只有这一条尾部SELECT返回结果供JSON解析；原事务控制/DO无业务结果集。
- 805将调用或JSON解析失败标unknown并抛出；807先比较实际after与完整planned。失败时仅新增UNVERIFIED/exact-business-delete-observation及实际after，保留unknown，不生成成功RECEIPT、不推进expected。成功后813持久化RECEIPT，814才推进expected。40行完整CAS、引用保护、业务最终全空复验都保持。

## 纯源码/原数据字节核算

使用本机Babel只解析当前源码，在无工具能力的VM上下文仅求值现有纯SQL片段/模板；jsonSql被本次计算器替为字符串返回，不导入或启动岗位入口、不执行SQL。以保全R4每个business-delete-intent的原fixture/完整rows代入当前模板，21批、172行全部纳入。

- 8处combinedRead样本依次为3542、3477、3477、3581、232、3581、563、7963字节（role样本为RC；其它角色code等长附近，不将此样本称全部动态上界）。
- 当前一个原schema的protected组合SQL为5512字节，新鲜schema名单实际包含在同一语句。
- 21批新事务命令最小39494、最大72391字节；最大是40行sys_operation_log批。其原事务69003字节，新增完整snapshot3386字节及分隔2字节，总72391；距离122880阈值50489字节。
- 这些是原真实fixture代入的离线生成值，不是 PostgreSQL 语义验证，也不是任意未来字符串长度的绝对保证；新run每个实际调用仍由原硬检查兜住。

AST对照HEAD：6个check调用表达式完全相同（运行时循环仍产生原97断言，不能把静态6当实际97已重跑）。exerciseDomain、positiveUI、outputUi、readMatrix、sourceProjection、revokeOpenedPage、cleanupFixture、capture、confirmDocumentWrite函数AST完全相同；业务28组/46图/8CSV/PDF、全部登录退出和原helper调用路径保持。

## 容量结论边界

已读 verification/a220-r5/capacity-observation-01.json：取样时原日志schema1、非public账套0、Redis主session/expiration集合/成员0、containerIdentityUnchanged=true。它支持无外变时自有fixture增加一个日志schema的建模，不保证未来creator会话、全局Redis集合或已执行前缀调用不漂移。241是同路径可论证节省；必须用一次真实标准入口证明最终完整自动收尾和实际余量，不能把本静态核算写成“必定低于1024”或整体PASS。
