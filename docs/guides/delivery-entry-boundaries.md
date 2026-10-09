# 入口与交付边界

## 唯一来源与生成

`config/effective-feature-scope.json`决定批准范围；`config/feature-delivery-status.json`决定当前交付记录。运行界面只消费由两者生成的`frontend/src/app/deliveryEntryPolicy.generated.ts`，不得手改投影，也不得为了开放入口手改effective scope。

修改状态后运行`node scripts/generate-delivery-entry-policy.mjs`；`node scripts/feature-delivery-status-scan.mjs`会校验投影没有过期。每个catalog入口须恰好归属一个有效功能或明确例外。权限仍由原有服务端守卫控制，交付投影不授予权限。

## 显示规则

- published且有效范围为build/simple：按原权限显示。published仅是现有入口交付门槛，不等同本机代码已部署或正式服务已激活。
- hold且有效范围为build/simple：只有显式runtime.access=limited_trial并提供名称/限制时，保留本机有限试用；不提高state/level/exposure。导航、搜索、快捷入口和真实页面使用同一投影。
- deferred/hidden、非当前批准范围、缺失映射和未实现的壳层：不从普通入口打开。销售报价F021仍属后置，A222隐藏其入口，不删除历史单据或修改服务端业务规则。
- 平台支撑例外明确标为支撑功能；已有范围待确认例外仅保留原试用入口并常驻标识，不能计作新增批准能力。发货通知、委外报废不借A222修改scope。
- 表单与列表别名继承同一所有者；直接打开仍查规范catalog权限，不能靠传入一个没有permission的对象绕过。已隐藏的已知单据目标在获取详情或编辑锁之前被阻断。

## 当前生产能力

BOM维护F011保留现有版本/审核/启停能力；独立BOM正向/反向查询F062仍未验收。本次仅将BOM列表和CSV读取对齐既有详情的master.data.manage，未新增角色授权。

生产退料F058支持部分完工后按冻结BOM、已审核净完工量保留理论用料再退原仓余料；不含实际耗用、全部完工节料、跨仓或成本核算。任务关闭/冻结、来源报废/红字和可退余额约束保持。

齐套F066区分任务净未领和计划总需求估算，只读按物料/原仓比较当前库存；不含完整MRP、在途、预留分配或跨计划供料承诺。

A217/A218已完成的专项证据可以支持对应限制说明；整体A210和历史full缺口仍独立保留，既不能被本包抹去，也不是展示真实限制的笼统阻塞。A222新测试、旧证据复用、Mac可见验收和正式服务激活分开记录。

## 验证

直接运行A222交付合同、A221受影响首页合同、A220中新增A222权限/过期响应选定用例，以及BOM列表/CSV服务端权限测试。真实页面在Mac检查，离线Vue挂载不冒充浏览器验收。全量smoke/area/full若未运行必须明确注明；full额度0。历史缺失附件只记录，不通过重造历史使扫描假绿。
