# A220-R12 旧 A112 事故具体补偿计划独立审查

结论：**A220_R12_INCIDENT_CONCRETE_PLAN_ACCEPTED_WITH_PRECONDITIONS**。generator04 的两项具体缺陷已修正；当前具体计划无剩余静态阻断。此结论只接受本事故计划及其限域，不代替执行器独立审查，不表示已经停应用、验证新鲜状态、执行补偿或完成 R12/A220。计划仍为 `safeToExecute:false / mutationExecuted:false`。

本次仅只读两份指定源码、两份公开 safe JSON 与当前 docs12 R12 合同；只做文件哈希和公开对象一致性核对。未读取 private 目录、私有行/SQL、原日志，未执行生成器、数据库/API/服务/进程/测试动作。

## 冻结对象

| 对象 | SHA-256 |
| --- | --- |
| `/tmp/a220-r12-build-incident-plan.py` | `e82c125cde39bf00afe3f62a34ed88b3003513524155c1782639fcfcf2dc826c` |
| `/tmp/a220-r12-inspect.py` | `d3c6d2666cecd3c64efa7b34f96953e03f018599695d46d754f322292f683b32` |
| `/tmp/a220-r12-incident-inspection-safe.json` | `f8c4213bc323c390753c1668edc5b499211ef328b31d7b440283ffd70a70283a` |
| `/tmp/a220-r12-incident-concrete-plan-safe.json` | `1af8d1741a17506232fb49ae419f7fe02c5739f375c8f7f7613e0abe79d6354e` |

plan 的 builder/inspector SHA 与实际源码相符。公开 inspection 与 plan 绑定私有 snapshot SHA `c83d7f0aa51bca4fa2b26f4346c53f5ccac9039f9b04ae4535dd47cd026e7a9b`；本审查没有读取其原文，执行器须重新核实该绑定及所有 SQL 哈希。当前 plan 声明的 commit SQL 为 `5359a29fb9aa33d30be0fdf333fdcf06827542ed2dc844937608c6bd2d586c97`，rollback 为 `7ae0b59dbc442675333293b1308b92b0e98a9f9bb516f311195876f7540f9fd6`，wrong 为 `e4dc7a4e1ea8b8b115f50522e7d1df239c43d6004f56df9cbef071da54f4d49d`。这些是公开计划中的绑定值，不能表述为本代理独立读取私有 SQL 后的哈希验证。

## 具体范围与保护成立之处

1. 仅父 `5c16e44b2f09466f99f10de69cb26e61` / child `b9cb4447-2668-45e1-abf3-681af58f7c68`。公开计划保留 child `1a9733f22a10a72b047bed22906893fa06d3e1858c060c8ef521f678b544ee27`、parent `8c414b227b7c2e2ebca1539c9f998fad5bf86bf344b4900c37b1c5e4af566d1d`、closure `8a30fb2db81d99ef7ed8366de721964aed982b62cb708135c0385504e2ce06ef` 的原来源绑定，不改写 FAIL。
2. 25 订单 UUID 来自实际 list 回执；生成器逐单核单号、创建者、准确 batch、创建时间、审核状态/版本、客户及每行商品/仓库/数量/价格/税率/生命周期字段。通知并未补造缺失的 HTTP UUID 回执：其归属由实际返回单号 FHTZD000425、准确 batch/creator、第一订单来源行、唯一 EXACT RESERVE 及本 child 时间共同支持。该组合只用于本次专用事故归属。
3. 公开 UUID 集合实际为 54 个互异值：25 order、26 order_line、1 notice、1 notice_line、1 stock_txn。递归检查 105 原表非自有行的所有 JSON 值字符串，不仅顶层 FK，拒绝含这些 UUID/单号的外部引用。不会按单号区间、前缀或时间批量删除。
4. 单余额 `1acf9f50-1b5c-44d7-9041-8305e07ea0e2` 精确匹配账套/商品/仓库：onHand 338561 不变，reserved 883→875，available 337678→337686，version 1135→1136，updated_at 为本事务 transaction_timestamp；其他整行字段相等。缺少 pre-A112 balance 元数据快照，不能称恢复旧 version/updated_at，也不能把全部 reserved 视为本 run 所有。
5. SQL 结构先锁全部 105 表，再对 context、完整 owned 图、整行 balance、105 表非自有完整行摘要及已采集表拓扑做 CAS。精确库存补偿后，按 txn→notice_line→notice→order_line→order 删除；每表行数必须相符。COMMIT 前再比较全部非自有摘要、context、metadata、完整目标余额和目标残留零。目标表拒绝相关 DELETE 触发器/rules/RLS/继承，balance 拒绝非 internal 触发器；非自有行变化即拒绝事务。不存在生产守卫修改或通用 DELETE 接口。
6. 原编号数据包含在保护集合；候选没有编号回退/重用操作。`metadata` 指源码实际采集的数据库/表身份、触发器、规则、继承和 FK 等结构，并非所有 pg_catalog 内容的完整镜像。安全投影中的无副作用声明应以上述具体检查及事务前后保护解释，不能外推为任意数据库对象、外部系统均无副作用。

## 已修正的两项

- wrong SQL 现在仅将同一原 CAS 中的 expected balance.version 从 1135 改为 1136；其他完整图断言和更新流程不变，已移除 `IF TRUE OR` 强制报错。实际执行必须得到 `A112_R12_EXACT_CAS_REFUSAL`，并核对拒绝后的完整 before 不变。
- 成功 footer 已位于 `COMMIT;` / `ROLLBACK;` 之后，并分别标记 terminal。ROLLBACK 回执的 54 行/8 数量是已验证但已回滚的事务内效果，不能计为已提交恢复。footer 仍须结合原 psql 连接正常终结、exit0 与新鲜独立读回来确认结果。

## 执行前仍必须满足的条件

- 独立审查最终执行器并固定上述源码、safe plan、snapshot/SQL 及实际父子来源哈希；只由 root 执行一次。不因 safe JSON 中的 true 字段替代实际前置证据。
- 精确停止已登记项目应用及其调用者并证明终结；同一 PG/Redis/daemon、原 8 容器 11 卷不变；canonical 独占归属明确，无其他写者或存活请求。停应用之后的新鲜完整图、全部保护摘要、metadata/context 必须等于冻结计划，否则停止并重新审查，不自动适配差异。
- 真实错误 CAS 拒绝、正确完整事务 ROLLBACK、各自终结后的全图不变成立后，才允许一次 COMMIT。COMMIT 前全部原行保护和图零断言必须实际执行，不能仅在事后发现差异。
- COMMIT 成功须保存原终态和独立 after：仅 54 精确行消失、单 balance 变为指定补偿值，105 表其余行及编号保持；DB/Redis 和已登记应用按同源身份恢复。传输/超时/连接终态不明时保留未知结果，不重试 COMMIT，不以自动应用恢复掩盖未知写入。

这些条件与 docs12 当前 R12 事故专用 testing compensation 合同一致。当前结论不声称实际恢复完成，不授权处理其他 run/历史库存或原用户数据，不增加 full 配额。A220 第二 full 原 97 PASS / A112 FAIL / 74 未执行、full 2/2 和未验收状态保持。
