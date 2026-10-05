# A220 注册 HTTP 权限集成测试独立审查

审查对象：`backend/src/test/java/com/jdy/erp/system/security/A220RegisteredHttpPermissionIntegrationTest.java`。

## 当前状态

**最终静态审查 PASS：已发现三项 P2 均在窄修中关闭，未发现新增 P1/P2 阻断。** 最终冻结 SHA 为 `a994f73785abafcff8532227e396623ccc10eb1f7e061e0a88b7b81dd39353ab`，已只读重新核对文件哈希和三处修改。此为源码审查结论，不代表新 14 实例已运行通过。

首个冻结 SHA `8fe5860d62e8869671614edc512f7bf8b4aa6ff8f71dae25e4f270fb09d7f799` 已完整只读审查。root 随后执行 http-01，回报 19 实例中 5 PASS / 14 FAIL；失败为本测试的路径、状态码与 DTO 夹具事实错误，原 FAIL 保留。

本代理未运行测试、服务、API、DB、Docker、浏览器或 Git；只读源码并写本 /tmp 报告。运行结果及外层隔离收尾来自 root 的正式回报，非本代理另行执行。

## 首轮 P2 与最终关闭证据

1. 输出交叉合同使用 `/api/lists/sales-order-list/export.csv`（旧冻结源码 outputs 列表），实际正式列表键为 `sales-order-form-list`，有 R 时真实返回 404。**已关闭**：最终行 207 为正确入口，原读权限、内容和无副作用断言保留；ListQueryContractRegistry:106、265 登记相同正式键。
2. 13 组矩阵中缺号作废的允许分支固定 409（旧行 181）。前 10 组实际返回 404，导致矩阵实例未完成。**已关闭**：最终行 187–190 将 void 缺号固定为 404，无权仍 403；192–193 保留精确状态和业务异常类型断言。BillLifecycleService:529 调用 downstreamImpact，991–995 在缺少单头时抛 NOT_FOUND，未放宽成“任意非 403”。
3. 盘点/盘盈/盘亏 invalidDraft 使用空 lines（旧行 375–376），record 构造器异常被 JSON 绑定包装，未进入其宣称的 service 业务层。**已关闭**：最终行 382–387 提供非空可构造的行、业务日期、当前账套 UUID 与 version=0，受控错误仅为 documentId 字符串非 UUID。StockCountAppService:153–168 先校验当前账套/已有草稿，再进入 checkMutation；StockCountGain/LossAppService:106–124 在已有单头路径调用 checkMutation；StockCountBaselineService:105–108 首先校验 documentId，61–63 固定抛“单据身份必须是完整 UUID”。最终测试行 173–177 同时要求直接 ResponseStatusException 和该精确 reason，因此 JSON 绑定错误不能冒充 service 业务拒绝。

root 回报 http-01 的 cleanup、全部 public 表前后摘要、自有夹具残留、原 8 容器/11 卷保持均通过。此事实只说明首轮失败安全收尾，不抵销上述 14 个失败。

## 已核对并由窄修承接的静态边界

- **真实鉴权**：`@SpringBootTest` + 注册 MockMvc（旧行 58–68），无 controller/service/permission mocks。login（旧行 421–425）调用真实 `/api/system/login`，不直接向 MockHttpSession 塞用户或权限属性。grants（432–438）仅改变本例 UUID 自有角色在真实权限表的授权，目录仅查 enabled，不修改共享 ADMIN/WAREHOUSE/FINANCE 或全局目录。MockMvc/MockHttpSession 不证明 TCP、浏览器 cookie 或 Redis session transport，类注释已明示。
- **独立矩阵**：13 组/type/route 固定列举（74–88）；每组空/R/RC/RA/RV/RD/缺 R 的全写组合，逐动作调用实际注册路径（156–189）。允许的缺号写请求只证明进入业务拒绝层，不等于真实业务成功；单独销售订单流程覆盖真正 C/A/V/DELETE。D 在矩阵使用已有 generic void；BillLifecyclePolicy 中这些 13 种类型已有 void 能力，不因为没有专门 DELETE 路由而新造 DELETE。新增 purchaseRequisition/purchasePlan/productionPlan 的锁/生命周期不支持另有拒绝断言。
- **严格 root URL**：动态属性在数据源创建前要求显式隔离开关，URL 完整匹配 `jdbc:postgresql://127.0.0.1:25432/jdy_a196_a220_[a-f0-9]{16}`（92–108），不允许默认本机开发库、额外查询串或别的端口；Flyway 禁用，测试前检查 V131 已由 root 落地（138–143）。Redis 指向私有 26379 且排除 SessionAutoConfiguration。此为源码边界，不是本代理对实际 listener/runtime 的查验。
- **后台写入隔离**：测试专用 BeanFactoryPostProcessor 仅移除 scheduled annotation processor（111–123），实际请求侧安全/业务 bean 保留。独立上下文在类后 DirtiesContext，tenant pool close 清空池映射，后续实例可新建，不存在 registry 永久 closed 标记。
- **业务拒绝不变**：businessSnapshot（507–515）对自有 tenant 全部物理表做排序行摘要，仅排除允许写入的操作日志；包含余额/流水、来源累计、单据、锁、编号计数表。每例 bookQuantity=10 的真实 GET 验证库存 sentinel 位于当前租户 scope（147–151）。不将该表摘要扩大称为 PostgreSQL sequence 对象状态检查；公共表额外摘要属于 root 外层 wrapper。
- **夹具所有权与清理**：tenant 与 identity 都先加入内存所有权清单后写入（443、468），包括 setup 部分失败；固定安全标识正则、UUID id 和 schema 注册归属重验（526–528、557–563）。会话逐个失效、tenant pools 关闭，自有权限/关联/用户/角色逐步清理且汇总异常（531–579）；schema 删除前检查对应 account-set id，DROP/删除与残留断言失败保留异常，不误报清理成功。当前未见必然跨自有范围删除或共享角色改权。

## 覆盖声明限制

该类为 13 参数实例 + 6 交叉实例，共 19；不是 180 条注册路由逐条真实测试，也未覆盖每一个 selector/listKey 的全部排序/过滤白名单。首轮通过的 5 个交叉实例可由 root 按最终源码来源适用性承接。下一轮仅补验原矩阵 13 实例与输出 1 实例，不重新执行已过 5 项，不把跨运行并集写成一次全跑通过。

最终源码 SHA 已列在首段；本次仅核对三项修正及其直接 service/DTO 依赖，未重跑门禁或扩大实现审计。root 可以按原计划仅执行矩阵方法的 13 实例与输出方法的 1 实例，再结合原 5 项和来源适用性说明形成 19 项覆盖并集；不得重写 http-01 原结果。
