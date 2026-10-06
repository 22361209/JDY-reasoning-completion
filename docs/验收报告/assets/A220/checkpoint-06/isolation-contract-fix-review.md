# A220 两处 isolation 合同修复独立静态审查

结论：**PASS，阻断 0。** 当前两个测试 diff 与已诊断的固定用途投影合同一致；原来源上下文和库存数值断言完整迁移到正式详情，新增用途字段剔除与剩余量验证，未通过删除业务保障来避开失败。尚未运行修后门禁，本报告不能当作修后测试 PASS 或 full-isolation 通过。

`A220_ISOLATION_CONTRACT_FIX_STATIC_APPROVED`

仅只读实际 Git diff、两个测试及 A147/投影的当前字节；没有运行测试、API、DB、服务、浏览器，没有修改 repo。仅写本 `/tmp` 报告。本次变更列表为两个测试及 docs12；测试审查不扩成 docs 或历史完整复审。

## 精确批准字节

| 文件 | 修前 HEAD SHA256 | 当前批准 SHA256 |
|---|---|---|
| backend/src/test/java/com/jdy/erp/system/tenant/TenantProductionChainIsolationTest.java | `fe26f6de2f8a40a232ddd4767fdced8c5e8539e0a19e98fa9f6852186f92f864` | `8b1cd17d965e40ec40d54415f91cc85f67218691ede22e8755a21a9204a7563e` |
| backend/src/test/java/com/jdy/erp/system/tenant/TenantSalesChainIsolationTest.java | `43d3ae736ab9f90ebe6972817a564da04689c1a60a88c39d622e9c1bf44dad5e` | `fae231db89a9d9eceff8f60acffd001f46b838860abb0d377111c903bebfd900` |

## 生产测试

`materialIssueDraftKeepsRequestedQtyAndShowsTaskContext` 保留同 tenant、同 task 的真实领料 preview 调用，新增 document 精确三键 sourceOrderNo/billDate/department、来源号精确匹配、部门等于 DEPARTMENT_CODE。日期与数据库 CURRENT_DATE 的同一格式比较，与真实实现使用的日期来源一致，不用客户端日期或空字符串替代。

原 billNo=taskBillNo、planNo=planNo、sourceKind=PLAN_ROOT、planLineNo=1 四项精确断言完整迁移到同任务的 `productionTaskAppService.taskDetail(...).get("document")`，没有删掉计划来源关系检查。取证位置与真实任务详情消费者一致，领料 preview 不再被要求暴露完整源单头。

随后 saveDraft 请求数量3、productInfo taskQty/remainingQty=5、子件 remainingQty=10、stockAvailable=30、实际明细qty=3 等全部原样保留。没有改生产实现、数量计算、库存归属或清理。

## 销售测试

两账套仍分别创建/审核订单、读取真实来源候选，保留 singleElement、精确 billNo 和本账套 productName。A新增 remainingQty=6.0000，B新增 remainingQty=2.0000，使用原 assertDecimal，未将 null 当0或改成只校验存在。

候选明确剔除 ownerName、stockOnHand、stockReserved、stockAvailable、stockInTransit，与发货通知录单来源的实际 Vue 消费和类型相符；没有扩大生产白名单。原 A库存20/0/20、B库存7/0/7 在原调用时点完整转为调用已有 `assertOrderDetailStock`，该 helper 未改，仍读取本账套同订单真实详情并逐项精确比较。

后续通知预留、出库审核/反审核/重审核、来源剩余、库存余额以及切回A和跨账套无泄漏检查均未改。改名后的 helper 表达实际候选用途，不再假称来源候选本身提供库存。

## 生产源码与 A147 承接

只读 `git diff HEAD -- backend/src/main frontend/src` 为空。`DocumentSourceProjection.java` 当前字节与 HEAD 完全相同，SHA `282d6e7e31908ec6369408c218d261c1ada4b56c95649939e02186459d55aaf3`；旧 A217 remainingProductQty 修复没有被撤回，其他 purpose 未扩字段。没有迁移、SQL、Vue、权限或过账实现变化。

A147 入口当前字节与 HEAD 完全相同，SHA `baf8694625a13ca7b3adc1b99dc1ef4f1979153865c8f8796d144777fded87cf`。它读取两测试文件的生命周期 marker 未变；额外逐行比较两文件中 fact/reversal/assertExactLifecycle/assertReversibleTrace 原行，生产11行、销售31行前后完全相等。其余生命周期、夹具及清理代码均不在 diff 内。

因此诊断稿的适用性成立：95项既有业务通过继续按原证据限制承接，A147带上述未变谓词说明承接；不因测试 source pins 改变机械重跑95项。原08 FAIL继续保留；修后 full-isolation 和原未执行 A140仍须各自真实门禁/收尾/独立审查。新计划及 full准备必须重新绑定新提交/测试来源，不能绕过旧plan09 pins。最终全172、无only、一次full的要求未变。

本静态批准不增加提交/full额度，也不授权绕过项目70%报告边界。当前6/10、下个checkpoint7触及70%的处理由root按用户项目规则明确报告；不通过另起分包重置或规避额度。
