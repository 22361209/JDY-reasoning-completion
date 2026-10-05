# A219 guard 文案窄审查

审查时间：2026-10-05T12:44:34.596267+00:00。只读仓库、原始结果与 runner/隔离环境源码；没有运行测试、浏览器、DB 或 Docker 命令，没有改仓库。仅本报告写入 `/tmp`。

## 结论

未发现这两文件相对 HEAD 的新增 P1/P2。可以进入标准隔离 runtime 重编译与 A100 单项补验，然后继续未执行 12 项。原 13 PASS、后端 86 项及 A219 第五轮页面不因本次文案修正失效；原 A100 FAIL 必须保留。

## 当前文件 SHA-256

- `backend/src/main/java/com/jdy/erp/purchase/application/PurchaseReceiptQuantityService.java`：`16ce991d1a23b0e6610b76e2dd4ac39adf95c9db4e2bc50dec0ab8a99f2c27de`
- `backend/src/main/java/com/jdy/erp/purchase/application/PurchaseInAppService.java`：`daee6a7dab8afbe8bcbc12bd5547f8106e27ad1242ce85a1f488045321a945b4`
- 未改 A100 脚本：`2de88c1595277e399f719ac061d59d74612fbfac0379499e30e726eb70869ef4`，与首轮 intent 一致。复核时首轮 intent 全部 sourcePins 与当前文件一致。

## 代码适用性

`PurchaseReceiptQuantityService:154–170` 只把原循环抽到带错误文案参数的 private 方法，来源行不存在、invalidBasis、BigDecimal 累加、`next < 0 || next > qty` 的判断顺序和条件全部保持。旧 `guardDeltas` 仍传原反审补货提示。新 `guardReceiptDeltas` 传原正式入库超量提示。`PurchaseInAppService:225` 只把 audit 的调用换为后者；事务、锁、状态校验、生命周期、过账均未改。

普通入库审核：超量在状态切换和账务写入前继续抛 409，恢复 A100 既有正式提示；合法路径及随后共享 lifecycle guard 不变。

红字入库审核：同样经过新入口，数量计算仍使用负 delta；合法红字放量与既有来源/互斥校验不变。只有其越界异常的文案随 audit 入口改为入库超量提示，拒绝条件完全相同。普通/红字入库反审仍使用旧 `guardDeltas`。退货审核、退货反审、历史复核调用均未变，补货后阻止退货反审的引导仍保留。

`applyDeltas:174–182` 仍先调用旧 `guardDeltas`，再按锁定快照的 `effectiveQty + delta` 更新，并以原 `storedQty` 做 CAS。audit 前置检查及 apply 复核使用同一个 context/deltas；中间的生命周期切换不改这些内存值，所以通过前置检查的相同参数不会仅因 apply 使用旧文案而新增拒绝。双重守卫、CAS 冲突、事务回滚、锁序不变；不需要为消息拆分复制计算或再改 apply。

## 首轮父结果与业务残留边界

权威文件：`verification/a219/area-remaining26-01/parent-result.json`，run `2e3fa5742a0a40ea92556127ced8975a`，2026-10-05T12:33:58.143Z 至 12:38:35.091Z。14/26 已执行，13 PASS、A100 1 FAIL、12 skipped，`badCount=scriptBadCount=1`。A100 已收到明确 409，只因返回反审补货文案而在脚本第 245 行断言失败；不是超量审核放行或请求响应未知。

setup.ok、auxiliaryFixtures.closed、processOwnership.complete、dockerLeaseClosure.complete、executionIntegrity.complete、suiteIdentity.cleanup.ok/closed、secretScan.ok/residueFree、postflight.ok 都为真；suiteLock.releasePrepared/releaseCommitted 为真。wrapper 记录 current publication、sourcePinsUnchanged=true，无 observationErrors。A100 invocation evidence sealed=true、partial=false，Docker intent=0、spawn pending=0。没有现有证据显示未知写入、悬挂子进程、身份或父清理失败。

**不能称“全部业务数据删除”。** A100 第 267–269 行 finally 只关闭 browser。到失败点已成功创建/审核若干采购订单、两张已审核采购入库及两张入库草稿，并写入对应库存/应付等正常业务事实；脚本没有逐单反审/删除程序，父 runner 也不遍历这些单据删除。父 `suiteIdentity.cleanup` 明确 `cleaned=false`、`principalDeleted=false`、`retainedDisabled=true`、`runtimeAccessCleaned=true`；它证明隔离身份访问/会话/自身操作日志已收束并保留禁用 tombstone。postflight 验证角色权限、安全设置及会话等共享基线，不证明任意采购业务表回到初态。

A100 的 `installApiSession` 和 `loginAsAdmin` 默认落在 BLD-TEST/public，父 preflight 也明确 `tenant={code:BLD-TEST,schemaName:public}`；它没有创建独立 A100 tenant。隔离来自 A207 起持续使用的自有 PostgreSQL/Redis runtime。`verification/a207/isolated-runtime-state.json` 为 ready、pending=null，run `7463523f02fc4b7dbffcb2f2c59a71a4`；当前磁盘状态 SHA `38e9612503d5141378f4864e18819d5d246ec62621ef80a80704c15ef0ed0d3d` 与 A219 runtime-03 前后状态一致。该状态的 PG ID `fe49138667130d145117696b7c76e5acb52471483e780e8324cd3be8c5a5c805`、Redis ID `27264ef79529e92116d8b7129f93b9ca8e181433b1ca528ee9556e4d44dc6189` 与 runtime-03 实测记录一致。

`erp-isolated-runtime.py:296–369` 先保留原停机容器，再新建带 run 标签的独立卷、网络及容器，没有复制原业务卷；已有 ready state 仅 verify/reuse，不在每轮 suite 自动 reset。隔离 PG 使用 `jdy-a207-7463523f02fc4b7dbffcb2f2c59a71a4-postgres` 卷；原库 `infra_jdy_postgres_data` 仍属于保留容器。BLD-TEST/public 与演示主数据由原有迁移 seed 建立。因此可精确称为“写入持续使用的隔离回归 seed；父身份与运行安全收尾通过；业务测试记录按隔离 seed 策略保留”。不得称“每项独立账套已删除”或“全业务逐单清零”。

在该受控隔离 seed 中，A100 的正常已知业务残留不单独构成未知写入阻断，也不要求为续跑临时手工逐单删除或重置 seed。A100 每次以系统生成单号新建单据，关键读取按本次返回单号/来源行定位，未用失败前残留单号重试写入。此结论不推广到要求自有 tenant/精确恢复的 A219 专项或任何普通业务数据库。

本审查没有连 DB 做行级快照，也没有重新验证活动容器；上面的环境身份绑定来自磁盘状态、runtime-03 实测记录和本次父 preflight。root 重编译时应按标准隔离入口现验状态/容器与新 build fingerprint；若该实测不再匹配、出现 pending/身份漂移/无法确认请求结果，必须先收束而不是依赖本报告继续。

## 最小补验与可复用范围

- 必须补：标准隔离 runtime 重编译与健康/新指纹验证；原脚本不改的 A100 单项；按 manifest 顺序执行原 12 项 skipped。每轮保留父安全与 releaseCommitted 证据。
- 可复用：原 13 PASS、后端 86 的数量/并发/红字/逆向强不变量、A219 第五轮页面的全部未改行为及退货反审提示。理由是本 diff 只有同判断体的文案参数与一个 audit 调用入口；不为无变化证据重跑。
- A100 首次 FAIL 保留，补验另开结果；不将补验 PASS 改写旧 FAIL。本报告未宣布 area 完成、A219 完成或 full 通过；唯一最终 full 仍归既定预算。
