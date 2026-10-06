---
taskKind: governance
roadmapItemIds: []
roadmapGateId: null
taskState: in_progress
taskId: A220
title: 读取、录单、审核岗位权限
timeBudgetMinutes: unbounded
goalTokenBudget: unbounded
goalTokenAuthorization: user_authorized_20261003_unbounded_tokens_agents
maxCommits: 10
maxConcurrentSubagents: 3
maxTotalSubagents: unbounded
maxFullGateRuns: 1
outOfScopePolicy: record-and-package
outOfScopeAuthorization: user_authorized_20261003_out_of_scope_continuation
---

# A220 读取、录单、审核岗位权限

## 当前状态

唯一活动主包A220恢复验收。R10已验收5993b0de（2/10、full0/0）；R11已验收b1721b5a并补跟踪既定两日志41e05a8c（合计4/10、full0/0），提交后干净。原环境保持、canonical不存在。主A220已有fd985f82/02ab422b/748d9c02三检查点，本次恢复保存第4/10，主full0/1。原18包12/18；A210待验收，A211—A219完成，A221—A224未激活。

必要覆盖正式承接至42/97：原41来源限制保持，新增R11标准onlyA200父bdf406bbc2574e3ca20fab28f0ef385f 1/1、24断言、真实PNG/DOM、全部父收尾及独立零残留通过；A200源码与旧冻结一致。旧01d父2d2054e2bfc14a0395faa54ab70472ce仍FAIL且最早子退出原因未知，R10恢复不造PASS。余55为只A202的新01e（1）及原02—08（11/9/13/14/2/2/3），不重跑已过A200或旧41。

R11仅runner诊断/脱敏及新直接测试；旧plan04的全部172入口和除runner外866共享pins实查相等，backend/frontend/config无变化。新plan05将在本次提交后绑定实际HEAD/docs12及当前来源；第一批不以旧01d allPassed为前置，而绑定R10完整恢复及R11真实验收。旧A186/A199子产物不足、A153旧bundle非当前fresh、R8迁移旧wrapper来源等限制保持；最终172项full不减。

R5真实四业务岗位28组97断言、46PNG/DOM、8CSV和8blob打印，原后端/迁移/HTTP19/前端/构建证据按已核适用性保留，不重复无变化门禁。A126/A162实际入口仍待02/03；A115属于最终full-only，不因已适配或syntax检查提前称通过。

## 目标与冻结业务规则

JDY仅作为业务术语、常用权限交互与视觉基线参考；当前ERP的已确认业务规则、tenant/安全/生命周期优先，不因参考产品存在某功能扩大本包范围。

1. 采购/销售/仓库/简单生产分别允许只读、录单、审核；反审核及删除为独立显式动作。列表、详情、旧/通用CSV/打印、直链与恢复标签页同权，服务端先鉴权再读取或写入。隐藏菜单不能替代接口拒绝，未知类型/动作/用途不默认放行。
2. 读者只能查看现有可读数据；录单员新增/编辑草稿但不能审核；审核人可审核已有草稿而不必拥有录单权限；反审、红冲、删除独立，原状态/下游/数量约束继续相交。批量/行菜单/表单handler一致，撤权后原打开页面不能继续发未授权写请求。
3. 目标录单员能取得固定用途的必要来源投影，不强迫授予完整源单读权；完整源单详情、CSV/打印仍要求源读权。来源真实性、剩余量、必要价格/税默认值保持，不新增字段权限产品。
4. 旧有效授权一次等价迁移，不按角色名自动提权，不把旧audit永久当通配；新角色空授权，各动作可独立勾选，撤销后立即生效且不在启动/登录时补回。平台权限迁移不改业务tenant表、业务单据或原数据。
5. tenant继续独立隔离，拒绝操作不改库存余额/流水、来源累计或单据。能力注册、编辑锁、生命周期、输出支持集合分开，鉴权映射不得顺带新增业务动作。

## 权限码与动作合同

沿用13组：sales.order（报价/订单）、sales.out（通知/出库/退货）、purchase.order（申请/计划/订单）、purchase.in、purchase.return、production.task（计划/任务）、production.document（领料/退料/报废/产品入库及既有委外借用范围）、inventory.other_stock_in、inventory.other_stock_out、inventory.stock_transfer、inventory.stock_count、inventory.stock_count_gain、inventory.stock_count_loss。

每组保留.audit，新增.read/.create/.reverse/.delete；下文R/C/A/V/D分别表示五码。C用户文案为“录单（新增/编辑草稿）”。读需要R，写需要R加动作码；勾A不隐式勾C/V/D，UI明确读依赖。不存在的业务动作不会因组权限码出现而新增API。

| 现有入口/动作 | 必需权限与边界 |
| --- | --- |
| 列表/明细/别名/详情/源单追溯/既有CSV、HTML、PDF、打印 | 本单据R；鉴权早于服务调用，存在与不存在单号均不能旁路 |
| create/save/copy及编辑草稿、盘点基准录单读取/重盘preview与提交 | 本单据R+C；复制整单另需源R，保存不动账 |
| audit、材料报废stock-in、报价valid/invalid、close/unclose/freeze/unfreeze及行状态 | 本单据R+A；保留既有状态和过账规则，状态管理不授反审 |
| reverse、材料报废reverse-stock-in、现有red-reverse | 本单据R+V；红冲只生成原负数草稿，后续审核另需A |
| delete、既有草稿void | 本单据R+D；原密码/原因/下游/状态检查保持 |
| 普通push、任务issue/complete、领料push-product-in/push-material-scrap | 目标R+C；源页面展示本身另需源R，按真实来源只生成目标草稿 |
| 生产计划复合push-down | production.task的R+C限定真实计划用途，维持同时生成任务/采购申请草稿；不授通用采购录单或全量读取 |
| A219复核preview/详情摘要；replenishment-review | 前者purchase.return.R，后者R+A；可操作提示对应实际A，版本/token/原因/锁保持 |
| 编辑锁status/acquire/release/override | status=R；acquire=R且有任一该单据已有写动作；撤权后仍仅可释放本人锁；override保持独立码且不增加业务权限 |

receipt/payment等现有finance.settle语义保持，不扩财务产品。现有委外15条有效写入口同组收紧为C5/A5/V5（四push只造DRAFT归C），只读/普通列表CSV归production.document.R，现有2直接来源GET与4selector归同组R+C；不为委外注册新增生命周期/锁/通用单据输出/删除能力，3条退役surface写入口仍410，scrap未批准范围例外保持。此处只防共享audit残留旁路，不新增委外流程。

## 固定来源投影

| 现有固定listKey/对应旧selectable-lines或preview | 授权目标 |
| --- | --- |
| sales-quote-source-selector | sales.order.R+C |
| sales-order-source-selector / delivery-notice-source-selector / sales-out-return-source-selector | sales.out.R+C |
| purchase-requisition-source-selector | purchase.order.R+C |
| purchase-order-source-selector | purchase.in.R+C |
| purchase-in-source-selector及采购退货旧来源 | purchase.return.R+C |
| production-task-source-selector / product-in-task-source-selector / material-return-source-selector / material-scrap-source-selector及对应preview | production.document.R+C |

服务端固定用途，不能让客户端自报target/type换权。输出字段按实际消费者冻结白名单：真实来源UUID/单号/行号、物料/单位/仓库、必要往来/资格/精确剩余量和目标必须承接的价格/税默认字段；不输出无关源单头/累计/人员字段。搜索/筛选/排序受同一白名单限制，旧来源GET与新selector同权。selector通用CSV拒绝，完整源单导出走源R正式入口。供应商/客户/物料/仓库/价格等录单辅助lookup保留既有必要用途，专门资料维护、库存查看、期初、BOM和报表专门码保持。

## 迁移与能力边界

新增且仅新增V131权限迁移，旧迁移/checksum不改。仅当sys_role.enabled、sys_permission.enabled、sys_permission_catalog.enabled三者都为true且精确旧组.audit有效，才同组新增R/C/V/D。角色缺失/禁用、旧权限缺失/禁用、旧目录禁用均不补；ADMIN/WAREHOUSE/FINANCE/自定义角色使用同一实际有效性规则，不按名字恢复被撤权。预存新码/新目录明确禁用保持，冲突不覆盖用户已有选择；幂等，撤权后再migrate或登录不重授。新建角色仍空权限。

新增采购申请/计划/生产计划鉴权登记时，不改变原21类锁集合或通用生命周期/输出集合；委外使用已有production.document组的显式动作声明，不为授权便利扩能力。A124与BillLifecyclePermissionIntegrationTest原“所有权限类型等于锁/生命周期类型”合同改为明确能力子集，保留覆盖并增加不支持动作的拒绝检查，不能删断言造通过。

## 允许路径与唯一写入负责人

root独占共享策略DocumentPermissionPolicy、权限注解/拦截器及声明扫描、BillLifecycleController/DocumentLockController与锁能力集、通用输出、ListStubController及system/application/list授权/固定投影合同、V131、平台权限目录/角色服务必要小改、前端统一动作helper/catalog/App/DataListPage/useDocumentModule/metadata、共享测试、manifest/交付状态、docs/证据、Git及全部门禁/运行/清理。effective scope和历史迁移不得手改；F095只在真实验收后更新交付证据，不改变F096/F097。

后端模块代理在root明确接口和逐文件授权后，只写sales/purchase/inventory/production/outsourcing已指定controllers及必要用途投影/相应模块测试；不改共享策略、迁移、过账/数量/来源算法。前端模块代理在明确授权后，只写指定独立表单/composable/按钮及其直接合同，不写root共享文件、不复制权限映射。未收到明确写入分工的代理只读。独立复核代理只读；可复用已完成的准备材料，禁止重复全历史审查。一个文件只有一个写者，真实门禁运行期间冻结全部被测输入。

本次恢复root是全部源码/docs/config/Git和实际运行的唯一写入负责人；两代理仅做当前直接证据适用性及独立只读review，可写指定/tmp报告。运行期间冻结所有tracked文件，不运行第二套suite或修改数据库。

## 验收与门禁

- 后端独立预期矩阵覆盖13组的空、R、R+C、R+A、R+V、R+D、全权及无R的单动作拒绝；真实注册HTTP覆盖范围内读/写/旧输出/别名/selector，无声明GET旁路按清单关闭，拒绝校验业务/库存/来源状态不变。不能从实现自动生成测试的正确答案。
- 真实迁移覆盖旧有效/缺失/三类禁用、内置与自定义角色、新空角色、预存新码禁用、撤权后不重补、全新库/升级/失败原子性，平台与业务tenant/备份保持。复用既有隔离PG/运行规范，不修改原业务库来测试。
- 来源投影逐listKey和旧GET验证仅目标R+C可录单、无源R不能读整单或输出、字段及搜索/过滤/排序白名单、伪造用途拒绝；复合生产计划与现有委外动作不留下audit通配旁路。锁验证读者不抢写锁、审核人可取得操作锁、撤权本人release、override不提权。
- 前端真实session响应式合同覆盖各动作与既有状态交集、直接handler拒绝、撤权后已开tab/批量动作/在途上下文；角色矩阵勾R+A不克隆C/V/D。真实页面用本run自有角色/用户/单据/账套，四业务各覆盖R、R+C、R+A、R+V、R+D及空/管理员对照；关键变化截图、CSV/打印和直接接口拒绝同时验证。不得mock权限或改共享角色造通过。
- 前端构建、针对性后端/迁移/合同、真实A220角色脚本、必要区域按实际最终改动冻结。当前冻结必要97=六区域含角色入口并集90+直接生命周期/输出/tenant增补6+A140录单lookup1。来源未变的既有PASS可按风险分层明确承接，执行前逐项冻结，标准suite差集串行且只计一次，不能仅看这组数字称覆盖。
- 直接证据齐全、独立review后，最终一次标准full；当前manifest全量172，全部172在最终干净HEAD使用无--only的标准full；其中75仅无需提前区域单跑，仍属本次full。maxFullGateRuns1，不因失败自动重跑；普通已安全收尾失败按授权分包/最小续跑，未知写入或清理先收束。A219原full及其135未执行不改写为A220通过。
- 独立review、真实可见验收、一次新增证据完整性/敏感检查、报告索引/文档治理、本地commit。全部义务成立才计13/18；不先标F095更高级、A210完成或整体交付。

## 时间策略、预算、停止条件与不做事项

预计实现和直接验收6—12小时，置信度低，主要不确定为120余现存路由/共享前端授权耦合、迁移旧夹具以及必要区域耗时；墙钟不设上限。每约60分钟核对是否形成业务实现或直接验收证据，必要时调整执行次序并说明。Goal与累计代理无上限沿user_authorized_20261003_unbounded_tokens_agents，压缩无上限沿user_authorized_20261003_unbounded_compactions；并发主代理外最多3槽，累计无上限。提交3/10，full0/1；有限提交70%及10次按规范报告，不擅加full额度。

沿user_authorized_20261003_out_of_scope_continuation必要依赖先留证、分包连续处理，不因3个范围外问题等待，仍每次只激活一包。新的业务取舍、原数据破坏、push/上线需明确授权。当前码命名、动作归属、固定用途投影和等价迁移属于已授权权限整改，无需重复询问。

## 明确不做

不新建RBAC框架、多级审批、多角色合并、字段ACL/部门数据范围；不新增财务/委外功能、单据动作或成本能力，不重构数量/过账算法，不覆盖原数据、不改历史失败、不push、不上线。


## 本次续跑冻结顺序

1. root独占所有源码/docs/config/Git及运行；子代理只读、只写指定/tmp，最多3。运行期间冻结tracked输入，不并发suite或改数据库。主包恢复前当前来源和R11新增A200证据独立核对已通过，详见新resume-after-r11准备记录。
2. plan05在恢复提交后固定必要97、已承接42、剩55和full172/差集75；重建当前tracked源码pins，纳入R11新测试和诊断runner。绑定R10恢复、R11正式父子/24断言/清理/当前环境及原41承接限制，不把diagnostic pending-closure当PASS。
3. 串行运行标准selected差集：01e仅A202，再02销售11、03采购9、04库存13、05生产14、06生命周期2、07输出2、08系统3。默认fail-fast，上一新批次精确run/父子结果及所有安全收尾核清后再进入下一批；旧01d失败不作为新链的通过前置，也不覆盖旧产物。
4. 每批保全原私有stdout/stderr、实际terminal、最新结果的前后字节与runId。单脚本采用真实only-basename路径，多脚本按selected-N-digest；不能读错路径或套旧latest。新增R11诊断给原child状态，父仍独立判定安全收尾；未知写入/清理失败先保全和精确恢复，不盲重跑。
5. 必要97和全部直接证据齐全、独立review后，在最终干净HEAD运行唯一无--only的172项full，full0/1保持。full仅执行一次，不因历史失败或R11通过增加额度；最终主包全部义务成立才计13/18。

本轮区域估计1.5—3小时、最终full另1—3小时，低置信度；墙钟/Goal/累计代理/压缩无限沿既有授权，每约60分钟核对新增有效进度。主包当前3/10，本次恢复4/10、full0/1；有限提交70%及10次按原规范报告。新依赖按user_authorized_20261003_out_of_scope_continuation留证分包继续，不因3项停等；不push、不上线、不覆盖原数据。
