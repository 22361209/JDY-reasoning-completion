# A219 直接依赖与必要集成只读审查

审查基线：`608a9bf1e5ca3dcec99b51ab8bed6b86fb79fdc6`。只读当前任务、总表、最少直接证据及相关源码；未执行任何测试、数据库、服务或浏览器操作，未修改项目。仅输出本文件及 `/tmp/a219-dependency-review-pins.json`。此审查不关闭 A210/R17 或原 full 缺口，不表示 A219 新规则已实现/验收。审查开始时 A219 未激活；交付时 root 已通知 A219 激活并冻结共享guard精确采购分支/full1，且已添加 V130。本报告源码适用性 pins 仍明确绑定激活前基线，不冒充新改动适用性。

## 结论

可继续筹备 A219，无证据表明必须先补完 A210 全部旧队列。A210 的采购正向能力约束、来源逆向区别和当前采购候选已有可定位证据与现源码适用性。A219 改动会直接使采购数量来源/反审/报表的旧证据失去完整适用性，因此当包仍需新的采购链验收；不能把本次源码相等视为新规则通过。

`docs/12` 当前 idle，明确 A219 开工前先核对直接依赖；`docs/plans/erp-delivery-remediation.md:31,50,144-148,198-202` 确认：订100入100退10恢复10可入；新退货自动生效，历史已审核退货经复核后处理；不扩免费换货/财务生命周期；只改采购域数量核心可 full0，若改共享数量核心则按既定条件 full1。该任务包开工要求在审查期间已由 root 完成冻结；以当前 docs/12 为准。

## 直接证据与当前适用性

1. `docs/验收报告/验收报告-A210-物料能力与真实候选阶段检查点-20261003.md` 及 `assets/A210-checkpoint/validation-evidence.json`：首轮130项存在23错误/1失败，修后44项形成跨阶段覆盖，不能写130首轮全过。采购能力类 `A210PurchaseCapabilityIntegrationTest` 的18实例首轮已通过；共享 `ProductCapabilityIntegrationTest` 的4实例修后通过。采购能力矩阵使用外层事务/NESTED，报告已明确不能独自证明完整HTTP事务回滚。
2. A213 报告与 `assets/A213/area-02/parent-summary.json`：run `42729fcdb1c04e1c904b5ba443792fd4` 的 A210 脚本 2026-10-04T12:40:39.449Z—12:42:12.198Z，`ok=true/status=0`；整个补验4/4、bad0、skipped0、postflight通过，身份/父收尾通过。A210子进程受控调用 ledger sealed=true/partial=false，67 intent/67 completed、pending0。stdout保留采购保存拒绝400、允许保存201、移除能力后审核拒绝400且草稿未变。它验证正向订单和候选，不包含 A219 退后补齐。
3. 附 JSON 独立读 Git 和 SHA256 比较12个直接文件：相对 A213提交 `33ff0589` 全部相同；除 A210 脚本外11个相对 A210检查点 `07a495a8` 也相同。涵盖采购订单/入库/退货服务、退货Controller、ProductSnapshot、Conversion、BillLifecycle、采购能力/共享能力/tenant链测试和A162脚本。A210脚本价格协议已在后续适配并经 A213 当前运行通过。此为窄源码适用性，不是全运行环境复现。
4. 采购服务包相对 A213仅 `PurchaseRequisitionAppService` 有A216新增40行关联任务保护；A219直接订单/入库/退货路径未变。A210-R10已在总表独立验收，A216有多层生产采购当前通过证据；A219无需重新以R10未完成为由阻塞。
5. A217真实生产运行 `8781ee8c9db54e10aed88aa801544b7a` 的 A147 通过被 A218 显式承接（`assets/A218/integration/coverage.json`）。A147本身主要静态来源合同，不能冒充再次执行全部tenant或红冲后端方法。A219改动相关采购源码后，应重做必要合同及真实后端链。

## 当前能力/逆向/tenant权限边界

- `PurchaseOrderAppService.java:311,350`：保存与审核要求 `Capability.PURCHASE`。
- `PurchaseInAppService.java:241`：普通正向审核要求 PURCHASE+INVENTORY，红字分支在此前分流；补货是新的正向入库，应继续复核当前采购/库存能力，不因来源退货而豁免。
- `PurchaseReturnAppService.java:298`：来源退货调用不带能力参数的 `resolveForReference`；audit不新增正向能力复核。`ProductSnapshotService.java:104-109`明确无能力参数使用KEY SHARE保留来源逆向规则。能力被关闭不应阻断已存在来源的退货/反审核/红字；此不等同于绕过启用/已审核主数据生命周期。
- `A210PurchaseCapabilityIntegrationTest`已有UUID/编码保存、存量草稿审核、采购申请/计划/订单、关闭采购后的逆向释放预约。没有专门的“关闭采购/库存能力后采购退货整链”方法；A219应新增这个直接合同，并同时证明补货保存/审核仍拒绝。
- `TenantPurchaseChainIsolationTest`已覆盖两个同编码tenant、采购申请→订单→入库→退货→汇总、库存流水、应付冲销及已核销反向事实拒绝。A219的新复核/净量查询必须继续用tenant路由的 JdbcTemplate，来源标识按当前tenant精确绑定，不查public兜底。
- `PurchaseReturnController.java:41-77`全部现有写接口受 `purchase.return.audit`；详情和选源GET无方法注解，是当前既有读权限形态，岗位细分归A220。本包新历史复核写接口应显式受控并加入端点权限覆盖，不能为A219扩展权限catalog或顺带宣布A220完成。现有 `WriteEndpointPermissionCoverageTest`、`BillLifecyclePermissionIntegrationTest`、A162无权限写拒绝可复用测试形态。

## 实现集成建议

以下建议形成于激活前。root 已冻结采用共享 `BillLifecycleService.guardSourceLineQuantities` 的精确采购分支并运行 full1，故不再主张替代架构；独立评审重点转为确保分支只命中精确采购 SourceExecutionSpec、其他调用者原行为保持，并对共享修改做必要跨模块集成。既有共享guard按当前已审核下游毛量SUM，简单只减 `purchase_order_line.received_qty` 会在下一次补货被毛量守卫拒绝。

必须同时统一以下读取/执行口径：

- `PurchaseOrderAppService.detail/selectableLines`（当前detail直接received_qty，选源使用GREATEST(stored, audited purchase-in SUM)）。
- `StubListSeedRowsProvider.java:358-359,1160-1177`（订单明细/头列表）与 `SourceSelectorListQueryAdapter.java:306-310,381-385,529-560`（选源头/明细）。当前GREATEST毛量回填会抹掉刚恢复的退货额度。
- 入库audit/reverse、红字audit/reverse、退货audit/reverse、历史复核恢复额度必须共享同一订单行净量定义与串行化约束。毛入库、恢复额度、净入库/可继续入库应分清，报表历史退货展示与新额度生效标记不可混用。

锁风险（静态推断，未复现）：退货audit当前仅以FOR SHARE锁来源入库头，共享数量guard读已审核SUM没有排他来源行锁；不同退货可读到同一剩余。新增净量协调应按稳定订单/来源入库/行顺序加锁，并处理多订单、多来源、重复来源行聚合，避免与现有入库反审“先锁入库头”的路径形成反序。退货反审后净入库若会超过订单必须先拒绝且所有状态/库存/应付/日志回滚；不能依赖前端可入数量或最后一次更新才发现。

历史数据：迁移要冻结“哪些历史退货不自动恢复”状态，明确来源缺失/来源不唯一/不匹配物料或仓库/跨tenant不可恢复；一次复核留下操作者、原因和来源证据，重复复核应幂等或明确冲突。旧草稿、旧已反审退货再次审核的生效策略应在正式任务包写清，避免仅按审核时间把历史单自动变成新规则。仅真实可确认来源恢复原订单，红字链不双减；不改变已结算金额事实。

## 必要验证选择

当前manifest `purchase`17条+smoke13条去重为27条；A210能力脚本不在purchase区域，应单列新跑或明确适用性承接。新增A219注册后区域数量另算。采购区域包含A141，不能静默豁免，也不能借一次A219通过将A210-R17正式关闭。

建议当包必做：

- 新A219后端矩阵：100→100→退10→净90/可入10→补10→净100；草稿退货0恢复；退货多次审核/反审、补货反审、退货反审超量拒绝；两补货/两退货/退货反审与补货审核真实并发；失败全事实回滚；历史复核前后及重复操作；多来源/重复产品/来源伪造；同编码双tenant；CNY/USD及红字来源链不双算。
- `A210PurchaseCapabilityIntegrationTest` 中普通订单/入库保存与审核，配套新增逆向能力关闭整链；`ProductCapabilityIntegrationTest` 四方法视共享ProductSnapshot不变可承接，不需机械重跑所有销售/生产能力。
- `TenantPurchaseChainIsolationTest`直接采购链及 `paidPurchaseReturnReversalBlocksReauditAndRollsBackAllRuntimeEffects`；`RedReverseTransactionIntegrationTest`三个采购相关方法；`FinanceSettlementAppServiceIntegrationTest.purchaseReturnDraftAndSourceReverseSerializeOnThePurchaseInHeader`。现有多来源入库/超量/草稿不占量通过A100实测。
- A219真实UI/API核心链、原订单列表/详情/选源口径、历史复核界面、权限拒绝与清理。页面变更不以接口通过替代截图。
- 采购必要集成至少A100、A162、A141、A147、A94、A176计划到订单、A198分页；未改的其他17/27成员可按已授权风险分层逐项建立输入pins与原始受控证据映射后承接，不能只写“区域原先通过”。若新增迁移，补当前tenant/新tenant/旧备份直接兼容及迁移脚本。

## 旧断言迁移与保留

| 位置 | 处置 |
|---|---|
| `TenantPurchaseChainIsolationTest.java:212` | 确认受影响：订单8/入5/退2后旧断言 `receivedQty=5,remainingQty=3`；若receivedQty定义改为净量，改为3/5，同时新增gross5/returned2断言，保留切tenant回来验证。 |
| 同文件`:187,217` 汇总 `order8/in5/return2/remaining5` | inQty目前是毛入库，returnQty独立；不要机械改inQty3。按最终API新增净量后扩充断言，保留财务/库存既有事实。 |
| 同文件`:150` 退货前 received5/remaining3 | 保留，退货前口径仍然正确。 |
| `scripts/a162-purchase-publication-regression.mjs:155-158` 入库草稿0、审核2/剩0 | 保留。建议在166退货audit后新增净1/可入1，再在167反审后恢复2/0，避免旧脚本跳过新规则关键状态。 |
| A162`:170-172` 退货反审恢复源可退2、已有退货历史阻断源入库反审409 | 保留。当前规则有非VOID退货下游就阻断；A219没有授权解除此约束。 |
| A100`:224-245` 两来源入库完成、草稿不占量、超量审核拒绝 | 保留业务断言。若更换采购域守卫，保留可理解的原错误合同或只做明确的直接文案适配，不删除超量检查。 |
| A176计划订单静态检查 | 源订单反审阻断/计划占用释放不因退货净量自动失效。只在实现重构精确命名变动时迁移静态定位，业务合同保留。 |
| A147静态文本位置 | 其audit直接保存409、来源ID/流水合同必须保持；采购域抽取helper时可迁移定位但不能据此降低真实来源断言。 |
| 红字后端received量/状态断言 | 无退货场景原值应保持；新增退货+红字混合链另验。已核销应付事实阻断的旧断言应全部保留。 |

其余A210-R13/R15/R17/R11/R4与旧full失败保持原归属；本文没有扫描或关闭它们。本审查未找到足以认定阻止A219设计的未修A210业务缺陷，但最终启动的现场无锁/无进程/无未知写入应由root按当前环境单独核对。
