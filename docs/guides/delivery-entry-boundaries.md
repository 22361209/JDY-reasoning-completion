# 入口与交付边界

## 唯一来源与生成

`config/effective-feature-scope.json`决定批准范围；`config/feature-delivery-status.json`决定当前交付记录。运行界面只消费由两者生成的`frontend/src/app/deliveryEntryPolicy.generated.ts`，不得手改投影，也不得为了开放入口手改effective scope。

修改状态后运行`node scripts/generate-delivery-entry-policy.mjs`；`node scripts/feature-delivery-status-scan.mjs`会校验投影没有过期。每个catalog入口须恰好归属一个有效功能或明确例外。权限仍由原有服务端守卫控制，交付投影不授予权限。

## 显示规则

- published且有效范围为build/simple：按原权限显示。published仅是现有入口交付门槛，不等同本机代码已部署或正式服务已激活。
- hold且有效范围为build/simple：只有显式runtime.access=limited_trial并提供名称/限制时，保留本机有限试用；不提高state/level/exposure。导航、搜索、快捷入口和真实页面使用同一投影。
- deferred/hidden、非当前批准范围、缺失映射和未实现的壳层：不从普通入口打开。销售报价F021仍属后置，A222隐藏其入口，不删除历史单据或修改服务端业务规则。
- 平台支撑例外须标为支撑功能。A222 当时将发货通知和委外产品报废作为范围待确认例外。2026-12-12 用户确认两项独立列入规划，原入口改为有正式编号的有限试用，访问权限不变。
- 表单与列表别名继承同一所有者；直接打开仍查规范catalog权限，不能靠传入一个没有permission的对象绕过。已隐藏的已知单据目标在获取详情或编辑锁之前被阻断。

## 后续增补与交付

原审批快照仅保留原表身份。用户确认新增项目后，在 [实施配置](../../config/implementation-overrides.json) 的 `additions` 显式分配未占用的编号和批准日期，再走[范围生成流程](../../CLAUDE.md)。新编号独立登记交付事实。

- F105 发货通知单沿用销售出库相关权限。通知审核锁库，出库审核按通知行校验数量并消耗预留。仍有未作废销售出库单时，通知不能反审核。
- F106 委外产品报废单沿用委外业务共用的生产单据权限（`production.document`）。审核扣减入库母件库存，和退货共用来源行上限。

两项的既有等级与证据见[交付登记](../../config/feature-delivery-status.json)。列入规划不代表发布或部署。

## 当前生产能力

BOM维护F011保留现有版本/审核/启停能力；独立BOM正向/反向查询F062仍未验收。本次仅将BOM列表和CSV读取对齐既有详情的master.data.manage，未新增角色授权。

生产退料F058支持部分完工后按冻结BOM、已审核净完工量保留理论用料再退原仓余料；不含实际耗用、全部完工节料、跨仓或成本核算。任务关闭/冻结、来源报废/红字和可退余额约束保持。

齐套F066区分任务净未领和计划总需求估算，只读按物料/原仓比较当前库存；不含完整MRP、在途、预留分配或跨计划供料承诺。
