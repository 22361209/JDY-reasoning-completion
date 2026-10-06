# A220-R12 精确恢复的证据准备审查

结论：三份旧工具提供可复用的事故来源冻结、完整 CAS、受保护原行、回滚/提交回执及未知结果不重放规则，**不提供本次 25 张订单和 1 张通知的现成恢复授权或可直接运行方案**。本次仍须 root 正式 R12 合同、新鲜归属/副作用快照及具体恢复候选独立审查。本报告只给必要证据清单，没有操作运行态、DB/API或恢复。

发现一个必须先解决的具体路径限制：**当前正式生命周期不允许“通知反审后立即普通 DELETE”**。通知的 RESERVE/RELEASE 留有库存历史，`deleteDraft` 会因 `assertNoPostingHistory` 拒绝物理删除。不能为清理修改该生产保护，或据旧 schema 恢复脚本类推允许删除本次公共业务/库存历史。

## 旧方案可承接到什么范围

| 只读核对的源文件 | SHA-256 | 可复用规则 / 不可套用部分 |
| --- | --- | --- |
| scripts/recover-a119-1fcde682395db2d2.py | 24a47522d078d24a787c0dd8b4f7ee26dbc456b47857c235399e4d1d9bfe380b | 固定事故证据 hash、运行身份、完整 before/after、锁后 CAS、RESTRICT、独立 readback、durable attempt/receipt、unknown 保留 claim。其固定账套/schema/OID/92表及精确授权删除均不属于本次对象。 |
| scripts/recover-a142-58b21f11.py | 0672e0318a9a0e7bef4b0036fd4bd4df40ed4851bb1ab84c3f139e2f61ade720 | 来源/observer/SQL字节绑定、metadata/外部依赖、真实 ROLLBACK、唯一 COMMIT、original DB connection absent 后只读 resolve，不重放未知提交。该工具明确不修改 public business/stock/Redis；12个缺头UUID的旧单据明确不删，不能移植其 DROP 方案。 |
| scripts/recover-a58-de2fc574.py | 4bbf909ad9c931a624694a6c3044494577f214b3bf881b484f41bd64c0d70066 | 精确 UUID/fullrow 与全表引用匹配、保护非 owned 行、metadata锁后再验、私有SQL走stdin、排他一次intent、ROLLBACK/readback、未知不重试。该例只删三身份行且保留两LOGIN审计，证明“恢复”不当然等于所有痕迹清零。 |

对应 A210-R2 归档合同明确要求先只读完整归属/快照、具名 plan 和独立 review、无外部依赖、原管理员与其他账套不变、禁止前缀清扫/CASCADE/未知提交重放。A223-R1 归档合同要求未证明归属或请求终结就保留现场；其三次已验收恢复可以承接完整私有快照、注册应用 quiescence、新鲜 CAS、wrong-row 拒绝/正确ROLLBACK/一次COMMIT与105其他行保护的方式，不能复制旧UID、旧容器/PID、旧SQL或旧零残留结论。

本次只读相关方法和合同，没有执行/import上述工具，也没有打开其指向的私有目录或旧SQL。

## 目前已有的精确锚点

- 第二 full 父 `5c16e44b2f09466f99f10de69cb26e61`，正式父 SHA `8c414b227b7c2e2ebca1539c9f998fad5bf86bf344b4900c37b1c5e4af566d1d`；冻结 HEAD `272d7d47dee4be27319bc0fdba52f38b9a1cd6c2`。
- A112 新独立结果 `verification/a112-b9cb4447-2668-45e1-abf3-681af58f7c68-result.json`，SHA `1a9733f22a10a72b047bed22906893fa06d3e1858c060c8ef521f678b544ee27`。父 entry 与完整 stdout summary、子时间窗口绑定成立；`runnerRunId:null` 的原限制保留，不补写父归属回执。
- 子 run `b9cb4447-2668-45e1-abf3-681af58f7c68`，batch `20261006165803-b9cb4447-2668-45e1-abf3-681af58f7c68`；明确列出的 25 个 `seededOrderNos` 是唯一候选集合，不按连续单号范围扩展。其 `listResponses` 已逐项记录每个单号的唯一 header UUID，25 个 UUID 互异，可供 root 与 fresh 全行逐一核对；这比仅有单号/时间更强，仍不是单独的删除凭证。
- 第一张订单为 XSDD000817；唯一通知为 FHTZD000425。通知结果没有顶层UUID/行UUID，必须另外精确补证，不能凭单号前缀认领。
- 源码固定订单 remark=`A112 table core ${batch}`；通知 remark=`A112 stock scroll ${batch}`，通知一行源于第一订单第1行、CP-001/CK-001/qty8。第一订单2行，其他24订单各1行，故预期订单行26、通知行1；仍须 fresh 实际验证，不能只按源码推断现存行。
- 自有报价 UUID `5ad7370b-0700-4858-90a3-fe45dcf83075`/XSBJ000004 已有精确删除和 GET404，单独保留此成功清理证据。不得因本次准备再删除、重新创建或将其加入待恢复26单据。

## root 必须补齐的最小证据

1. **冻结事故与对象清单。** 新正式 R12 合同只处理这次父/子 run 的精确业务残留，保留 A112 FAIL、97 PASS/74未执行、A2209/10/full2/2。固定26头、27行的候选UUID/单号/来源关系清单、脚本/当前业务实现/plan SHA；没有 fresh 验证前只能叫候选。R12 不获得第三 full，不改旧97承接或主包最终配额。
2. **逐单归属链。** root只读取得全部26头/27行完整私有行、版本/状态/创建者/创建时点、实际源行/商品/仓库/数量/金额/remark，和本次源码、父串行执行窗口、公开25 UUID逐一匹配。绑定真实 tenant/account_set 与 creator 身份，不只匹配用户名、A112前缀或时间。通知 UUID须由精确单号+batch marker+第一订单UUID/第1行+唯一来源数量等共同认定；缺失创建HTTP/audit必须明确标缺失，使用等强组合证据的推断要单列独立审查，不能补造 receipt。父 cleanup 已删除部分自有审计时，须用既有终态解释，不能把“没有日志”自动当未知外来或完整创建证明。
3. **完整引用与原数据保护。** fresh 固定表/列/约束/触发器/RLS/规则及现有表集，取全部目标引用图和精确非 owned 原行摘要。核25订单没有任何外来通知、出库、退货、收款或其他下游；目标通知没有下游销售出库、活动锁/在途写入或外部引用。条款须覆盖实际 schema/UUID引用和字符串 source_bill_no/source_order_no 引用，不能只查FK或只看单据状态。已有原用户、权限/角色/账套、默认数据、其他单据、库存流水/余额、审计、序列均须明确保护；不机械套用旧92表或旧105表列表而漏当前对象。
4. **通知预留副作用的独立归属。** 精确查本次通知头/行关联的 RESERVE 事实UUID、source_bill_id/source_bill_line_id、posting_action、trace_quality、reversal_of；检查是否已有RELEASE或其他正/逆向事实。绑定实际 CP-001/CK-001 的 product/warehouse/account_set UUID、余额完整行与version，证明归属于本通知的预留量恰为8。不能把该余额整行都当 owned，不能借本通知将别的订单预留释放，也不能把 `qty_delta=0` 解读成无库存副作用。若数量、来源、历史形状或外部下游不符则拒绝，不减去猜测的8。
5. **新鲜排他与完整私有 plan。** 复用既有suite/runtime互斥和实际应用/daemon/容器/卷/账套来源，停止并发suite/业务写者；明确本次选用API生命周期还是专用SQL恢复。API方案需要受控匹配应用运行；SQL方案按既有恢复经验停止精确注册应用并证明DB原会话终结，不能同时要求“停全部应用”又调用其HTTP。私有0700/0600保存metadata/fullrow/依赖/余额/序列和SQL或请求计划，公开仅hash、数量、谓词结果与明确限制。写入前再验同一份CAS，不能把较早只读观察当永久删除权。

## 逆序生命周期的真实合同及当前缺口

只读当前生产代码得到的正确依赖顺序是先解除通知预留，再处理订单，不先反审被已审核通知引用的订单：

- `DeliveryNoticeAppService.reverse`（208行起）先拒绝下游出库，再 AUDITED→DRAFT，并逐行 `releaseReservation`。`InventoryPostingService.changeReservation` 以同一账套/商品/仓库锁定余额，qty_reserved减8、qty_available按on_hand减新reserved计算，on_hand不变，version/updated_at按正式实现前进；新增一条 qty_delta=0 的 RELEASE，关联原 RESERVE。这是应保留的完整业务效果，不是简单改status。
- `SalesOrderAppService.reverse`（167行起）拒绝有已审核通知的订单，再 AUDITED→DRAFT。来源“可通知量”来自已审核通知行聚合，不能杜撰一个需要手工归零的订单累计列；应按真实查询与完整关系验证解除后的结果。
- **通知普通DELETE会被阻断。** `DeliveryNoticeAppService.delete` 调 `BillLifecycleService.deleteDraft`；后者先执行 `InventoryTraceLifecycleService.assertNoPostingHistory`，任何 inv_stock_txn.source_bill_id 历史都会拒绝，不因已RELEASE而豁免。因此“反审通知→DELETE通知→反审并删25订单”不能当作已验证可执行序列。保留通知时，也不能直接删其来源订单留下悬空业务引用。

root正式合同必须先选择并审查可行的终态：若采用正常生命周期抵消预留，应如实保留通知/原RESERVE/新RELEASE和必要来源，不能称26单据全消失；若目标仍要求事故夹具全物理恢复，须单独提出本次具名、精确完整图与库存贡献恢复候选，经归属/保护/事务审查后才能判断是否被现有授权允许。本报告**没有批准删除任何库存历史、规避生产生命周期或把既有恢复例子扩成通用清库器**。

共享库存余额的合法变化必须在 plan 明确按本事故贡献列出：只允许精确数量/版本/updated_at及必要新增反向事实，其他原字段与其他行保持。此类被生命周期正当地更新的共享行不能与“非owned全表hash必须逐字不变”混用；要比较预先批准的精确 after-image，其余行仍逐字摘要相等。单据编号序列不得倒退复用已发号码；若恢复本身不发新号，应从恢复前到恢复后保持，不能尝试恢复整场full前的旧序列值。

## 执行候选的最低验收证据

- 具体 plan/代码/SQL或API请求字节经独立review并冻结后，先有错误UUID/版本/额外引用或错误余额的拒绝证明；拒绝不能产生业务变化。正确事务演练必须实际 ROLLBACK 后重新读取完整 before-image相等，不能只有“进入回滚分支”日志。
- **事务模型不能混写。** 若是一个已审、锁内完整SQL事务，按既有模式 ROLLBACK→一次COMMIT，COMMIT前先验完整after-image及全部保护行。若是多个正常HTTP生命周期调用，它们是多个真实事务，不能写成“整个26单据一次COMMIT/可统一ROLLBACK”；必须有严格串行计划、每一步原请求终态和精确结果读取、下一步前置/已完成步骤日志，部分成功或未知结果立即停止，不自动重放写请求。
- 原始退出码、完整远端终态、受控超时和 commitAttempted/commitConfirmed/outcomeUnknown 必须分开；客户端超时/退出不证明远端结束。未知结果保留现场/claim/私有intent，先证原请求或DB连接结束，再只读分类before/after/partial，不能第二次COMMIT或自动重发reverse/delete，更不能未证明安全就恢复后台写入。
- 实际完成后独立只读比较完整目标图、精确库存预留/可用/on_hand及正反事实、所有受保护原行/序列、应用和原8容器11卷；清理执行器自有会话/锁/审计按已批准精确合同收尾。只公开可证明的净恢复或物理恢复范围，不能再次用父十项资源安全替代业务数据恢复。

当前已经证明的是事故来源、安全闭合和报价清理；新鲜26单据完整图、通知UUID、原RESERVE/余额归属、外部下游为零、可执行最终恢复策略尚未由本代理看到。本清单可供正式R12合同与候选准备，**不是 mutation-ready 结论**。
