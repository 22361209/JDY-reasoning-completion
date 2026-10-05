# A219 新增红字测试独立静态审查

2026-10-05；审查者 a219_browser_review。唯一写入本 `/tmp` 文件；未修改仓库、运行测试或操作数据库。

## 当前结论

最终测试文件 SHA-256：`ad8a2e27dd705b9ea665fc26c648fdf71861592af4d6b8f18e185f504daaf29d`。初审确认的 P2 scope 断言已修复并独立静态闭合；当前未发现未闭合 P1/P2。三项测试均使用真实采购业务调用；两项新增红字测试的库存/订单/应付/日志以及实际财务写入后回滚验证结构有效，spy 每轮在 finally reset。结论只表示静态审查，不是实际测试 PASS。

初审文件 SHA-256 `6ea65f1dc1c581ab348dd7606c6e4c26af2295f6cf7133474ccdc29026ac25f9` 的发现和原结果继续保留。root 已启动 backend-03 仅三个方法的补验；本报告不等待也不推断其动态结果，旧 83 PASS 未由本审查重跑。

root 通报 backend-02 原始 FAIL 已确认同一 scope 断言；本审查未读取或执行该次测试，仅对源码独立定位。原 FAIL 必须保留，不能被后续补验覆盖。原 `RedReverseTransactionIntegrationTest` 五项 FAIL 保持独立 OUT01，本次没有修改或消除它们。

## P2-RED-01（已闭合）：库存 scope 被误当作账套注册 UUID

- 初审位置：`A219PurchaseReplenishmentIntegrationTest.java:438`，`assertStockAndOrder` 把 `inv_stock_balance.account_set_id` 比较到 `tenant.get("id")`。
- 真实写入链：`InventoryPostingService.inventoryScopeId()` 调用 `TenantDataScopeService.currentScopeId("inventory")`；在此测试已设置的非 public tenant 上，后者第 26–28 行返回 `UUID.nameUUIDFromBytes(("inventory:" + databaseName + ":" + schemaName).getBytes(UTF_8))`。它不等于注册账套 UUID。
- 影响：成功链在红字草稿后第一次 `assertStockAndOrder` 即失败，无法验到红字审核/反审/重审；故障注入链在 `callRealMethod` 后的 `assertRedFacts` 中也抛错误断言，无法到达预期的 post-finance 异常及计数 1。不是库存业务失败。
- 最小修复：注入真实 scope service 或依据同一正式命名约定独立派生 inventory scope，核对余额的 scope；账套日志仍应使用注册 UUID。不能删去 scope 断言或混改日志身份。

最终修复位于 `assertStockAndOrder`：先断言当前 TenantContext 为 tenant，平台注册 UUID、databaseName/schemaName 与 fixture 一致；然后真实只读 `current_database()/current_schema()` 并与 context 匹配，按正式 UTF-8 name-UUID 公式独立派生 inventory scope，与余额 account_set_id 比较。`AccountSetManagementService` 实际返回 databaseName/schemaName，`TenantDataSourceRegistry` 为该 datasource 设置 schema，新增断言具有真实来源。日志 identity 仍核验注册 UUID，没有放宽库存或审计身份。两项红字测试将能越过原错误断言执行其真实业务验证；是否实际通过由 backend-03 证明。

## 三项测试的实际证明范围

1. `duplicateOrChangedBasisLinesInvalidateWholeDocument`：正式入库 100、正式审核退货 10 后，只在自有 fixture 明确把 basis.lines 数组连接为两份；随后证明 basis 非空且长度 2、credited_return_qty=0、invalid_basis=true，并真实调用退货反审验证拒绝。此场景是明确的损坏 basis 注入，前面的业务事实不是伪造。初审采用旧 `rejected()` 只保护 10 张业务表；最终已仅将本方法调用升级为 `rejectWithoutAnyTenantWrite()`，要求精确 409、全部 tenant 表（含日志）、账套注册行和相关平台日志完整不变。这个改动闭合了此前提示的日志/全表覆盖限制。实际值改动等其他损坏 basis 变体仍不能归给本单个重复数组场景。
2. `purchaseRedAuditReverseAndReauditConserveFactsAndRejectDuplicates`：调用真实 `PurchaseInAppService.redReverse/audit/reverse/audit`，不是 mock 这些业务入口。红字草稿要求库存/应付不变；三个正式阶段检验库存/订单 100→0→100→0、gross/effective/remaining，同一原入库的 EXACT 正向流水，以及红字 RED_AUDIT/RED_REVERSE/再次 RED_AUDIT 的数量、余额、来源 UUID/行 UUID和冲销指向。旧流水完整行保留；原蓝字入库头、流水、应付完整行保持；只允许七张规定表发生变化，其他 tenant 表和注册行/平台日志完整保持。AP 验证原正数 1000、红字负数 -1000、反审 +1000，再审核时把反审事实标为 REVERSED，活跃应付净额 0/1000/0、paid=0。每阶段日志精确追加数量及动作/目标/tenant/状态/金额；重复生成、审核、反审均要求 409，所有 tenant 表、日志、账套注册和相关平台日志完整不变。
3. `purchaseRedAuditAndReverseRollBackEveryTableAfterRealFinanceWrites`：spy 只截取目标红字单的指定财务 txnType；先 `invocation.callRealMethod()`，再于服务事务内核对真实已经写下的库存/订单/AP，以及生命周期日志和 CREATE_AP 日志。审核时此刻尚未执行财务调用之后的 RED_REVERSE 日志，所以回调只期待 AUDIT+CREATE_AP 是正确的时序。随后计数并抛精确 IllegalStateException；外层断言异常类型/消息、确实命中一次 spy、观察计数=1，并以全部 tenant 表完整 JSON 加注册行/平台日志比较证明事务整体回滚。false/true 两轮分别覆盖红字审核与反审核；每轮均有 `finally { reset(financePosting); }`，避免故障桩污染下一轮和其他测试。

成功路径对允许变化的表验证关键业务字段，未枚举所有可变表的每一个可变字段；“全部完整行不变”准确适用于失败/重复请求原子性，以及成功路径明确要求保持的表和原蓝字事实。报告不得将这些不同强度混称为所有成功行逐字段预测。

`allTenantSnapshot()` 使用创建自有 tenant 时采集的表清单，并确认其中包含 sys_operation_log；`snapshot` 对每张表聚合完整 `to_jsonb(r)`，稳定排序后比较文本。因此失败前后比较包含日期、版本、来源字段和日志完整行，不只比较计数/数量。此次没有引入 DDL 故障注入或元数据原子性测试。

## 浏览器审查遗漏与窄更正

本次核对真实日志序列化时发现上一份 `/tmp/a219-browser-independent-review.md` 漏掉一条会失败的断言：旧浏览器脚本把 CREATE_AP 的 `before_state` 期待成 `{}`。`FinancePostingService.postPayable` 传入 `Map.of()`，而 `OperationLogService.java:132–133` 将空状态写为 SQL NULL。旧静态审查“无未闭合 P1/P2”对该点存在遗漏，不能继续当作其正确证据；旧报告按要求保留。

root 已仅将该断言改为 `assert.equal(financial.before_state, null)`。本次独立只读复核：

- 当前浏览器脚本 SHA-256 为 `8a71ead374aee5f7a9634848a37e8c3519e21710afcda28520c219c95cdc7009`。
- 用只读 sed 把该行反向替换回 `{}` 后，管道 hash 精确得到旧报告适用 SHA `d1494d4f0798a899f02d32055f1dd46dda29e858ca62ae26d4f2d07d5832fa6f`，确认没有额外代码变动。
- 此一行与真实 OperationLogService 合同一致，静态闭合；其余 CREATE_AP 数量、actor/tenant/target、after_state 和 failure_reason 检查保留。本次未运行浏览器，因此不声称运行 PASS。

## 直接依赖 SHA-256

| 文件 | SHA-256 |
| --- | --- |
| backend/src/test/java/com/jdy/erp/purchase/application/A219PurchaseReplenishmentIntegrationTest.java（最终） | ad8a2e27dd705b9ea665fc26c648fdf71861592af4d6b8f18e185f504daaf29d |
| backend/src/test/java/com/jdy/erp/testsupport/InventoryTraceAssertions.java | 12aca14e9266a2203e5446d44e5c2970dc2c4b3af493229d1e8345742e7b1db6 |
| backend/src/main/java/com/jdy/erp/system/tenant/TenantDataScopeService.java | 9196bddb4f00b22cb2a758fb15eca735b880260f6b4c614fc50b5036f9b3daa6 |
| backend/src/main/java/com/jdy/erp/shared/application/OperationLogService.java | 7557b23b58c4d4ed0e94c808ffd1239efcecbc5bbcb06f1fe05555f5c93bedb4 |
| scripts/a219-purchase-return-replenishment-regression.mjs（更正后） | 8a71ead374aee5f7a9634848a37e8c3519e21710afcda28520c219c95cdc7009 |

最终窄修静态复核完成；真实 targeted 补验与清理由 root 负责。没有修改产品业务源码，没有运行或更改旧 OUT01 测试。
