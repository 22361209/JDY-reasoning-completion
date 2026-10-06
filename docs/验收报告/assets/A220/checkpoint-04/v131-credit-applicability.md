# A220 V131 窄修后既有 credit 来源适用性

结论：**plan05 已承接的 82/97 中，没有入口实际 import/use 本次兼容 helper；这 82 项不因共享 source pins 变化而机械重跑。** 真正直接调用者是 `a141-settlement-migration-regression.mjs` 与 `a151-material-scrap-migration-regression.mjs`：前者不在这 82 项或 necessary97 内，后者是本轮尚未通过的失败项。旧通过/旧失败、原执行 HEAD/SHA/证据限制保持；新的执行身份必须重新冻结。

只读依据：plan05、01e—05 正式父的允许结果字段、既有 V131 诊断/独立静态 review、修后 offline 两份安全回执，以及 `scripts` 中对 helper 文件名、公开函数和 CLI 的直接依赖 `rg` 与命中点。未运行测试/API/DB/浏览器、未读取私有凭据/归属快照/原日志、未改 repo；未重新完整扫描82项来源或重查历史整包。本结论限定为这次已审三文件窄 diff 的调用影响。

## 82 项的精确集合和承接

`credited82 = set(plan05.creditedScripts) ∪ 各正式父 results 中 ok===true && status===0 的 script`，去重实得82；不是凭 A 编号合并不同脚本。

| 原证据集合 | 数量 | 本次 helper 业务调用命中 | 处置 |
| --- | --- | --- | --- |
| plan05 `creditedScripts` 原42（原41 + R11 A200） | 42 | 0 | 按原 credit 的分层证据/限制承接，不升级整包执行身份新鲜性 |
| 01e 父 `c6a5d8e23607454e939a95da41352092` | 1 | 0 | A202 原结果保持 |
| 02 父 `c8f215a4ae1641b98c92c8e021f487e1` | 11 | 0 | 销售 selected 原结果及 A198 等限制保持 |
| 03 父 `a46a9f30d4df4dadb285360ade83e244` | 9 | 0 | 采购 selected 原结果，A162/A167 等边界保持 |
| 04 父 `da76343aefdd4974a5b235781faf4379` | 13 | 0 | 库存 selected 原结果与既有增量审查承接 |
| 05 父 `3e10d9ac93144b92ba1d3d2a63905825` 的前六项 | 6 | 0 | 仅 A40 production-document-pdf、A46 document-print-template、A53 production-red-source-print、A64 production-red-source-ui、A114 production-plan-snapshot、A118 outsourcing-chain 通过；不把整个父改成 PASS |

必须纠正名称混淆：原42里是 **`scripts/a141-formal-settlement-regression.mjs`**，不是 `a141-settlement-migration`；是 **`scripts/a151-material-scrap-backend-regression.mjs`**，不是 `a151-material-scrap-migration`。已通过的 A147 inventory-source-trace-migration、A167 production-plan-multi-line-migration、A196 password-migration 也未 import/use 此 helper；“同为迁移脚本”不构成实际依赖。A199/A202 的备份名称同样不能替代调用证据。

## 实际调用与分类

| 调用者 / 位置 | 实际用途 | 与82项关系 |
| --- | --- | --- |
| `scripts/a141-settlement-migration-regression.mjs:18`；:1036、:1213–1234 | 真实 V101 来源 proof → 升级后 inspect/prepare → 两表 apply → receipt repeat，之后继续其自身历史备份恢复链 | 不在 credited42/credited82/necessary97；在最终 full172，不能漏掉，也不能把 formal-settlement PASS 当成它的新迁移证据 |
| `scripts/a151-material-scrap-migration-regression.mjs:21`；:790、:861–882 | 真实历史来源 proof、同一 helper prepare/apply/repeat，随后 historical restore/fresh | 在 necessary97 和最终 full172；批05实际 FAIL，尚未 credit，正是必须补验的直接调用者 |
| `scripts/legacy-backup-material-return-contract.mjs:11` | mock SQL/state 的 public helper 直接合同 | 独立直接验收，不在 necessary97/full172 内；不能给82增加一个区域 credit |
| `scripts/legacy-backup-material-return-pg-contract.mjs:13` 与 `scripts/legacy-backup-material-return-compatibility.mjs:7` | PG 直接 import helper，并在 :385 调实际 CLI；CLI inspect/apply 再使用同一 helper | 独立共享兼容验收，不在 necessary97/full172 内；CLI 本身未改 |
| `scripts/helpers/regression-preflight.mjs:64,98` | 将 helper 登记为已审模块，且只准 A141-migration/A151-migration 两个标准入口导入 | 是来源/导入边界，不是每个 suite entry 都执行补表；本次注册规则未改 |
| `scripts/regression-admin-credential-contract.mjs:952–977` | 合成 import/re-export 字符串、读取两入口源码并交分类器验证许可/拒绝 | 是静态分类探针，不执行 inspect/prepare/apply；该文件未改且不是 full172 entry，不因此给82增加业务依赖或新门禁 |

直接调用及导入限制共同表明：82项没有经其他 helper 转发执行该补表逻辑。它们可能被统一来源快照包含这三个文件，或使用 preflight 做源码准入/完整性检查；这仅意味着旧整包 source digest 不能声称等于修后 digest，不能倒推其未变业务结果失效。A153 原非 fresh bundle 等既有整包身份限制继续保留。

## 修后差异由什么证据承担

1. **已发生：离线直接合同一次22组 PASS。** `verification/a220/v131-legacy-offline-01/stdout.json` 的 ok=true、22 cases 全 true，helper SHA `46cb470511ed1366c220fc7e212da0d8687652abe391380ede5a99d9e213dc30` 与静态批准一致；completion exit0/ok=true、failed=[]、temporaryFilesRemoved/sourcePinsUnchanged=true，endedAt=`2026-10-06T06:16:01.743963+00:00`。这是已有回执只读承接，不是本代理新运行；仅证明 mock/拒绝合同，不证明真实 PG 事务或历史恢复。
2. **待 root 的新 PG 直接合同：** 承担 V131 精确 history/type/checksum/source pin 与 V129/V130 双 metadata 继承的真实兼容差异；证明两张空表修补、原90表/public/live/未选备份保持、锁后漂移拒绝、第二目标 DDL 故障整事务回滚和原 receipt 重放。它验证共享 helper/CLI 的 PG 语义，不替代 A141 的 V101 业务恢复链。
3. **待 root 的标准 only A151：** 补本轮被阻断的真实 prepare/apply/repeat 之后的 historicalBackupRestore/fresh 段，并给当前 run 子结果、精确 DB/Redis/进程清理和完整正式父收尾。原批05 FAIL/status1 与7未执行保持，新PASS只能记在新run。
4. **最终完整172 full中的 A141-migration：** 用修后当前冻结来源实际执行其 V101来源→升级→兼容→自身恢复/全新库合同，承担 A141 特有链路差异。若历史包已有 A141-migration PASS，只按当时版本/来源保留；本报告没有重读或改写那些证据，也不声称旧历史 PASS 已验证当前131。无需仅为了这次共享 pin变化提前重复一个不在 necessary97 的 A141；既定最终full须实际包含它，不能用新PG/A151将其删除或替代。

新续跑计划只针对剩余15个必要项，并固定修后实际 HEAD/docs/脚本+shared pins；旧 plan05/各父结果保留原字节和原来源。82/97不减少、不冒增；full仍0/1，最终172及主A220整体验收尚未成立。任何后续实际失败按真实差异处理，不从本静态适用性结论虚构未来成功。
