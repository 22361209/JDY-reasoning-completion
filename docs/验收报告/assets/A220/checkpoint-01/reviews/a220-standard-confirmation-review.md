# A220 StandardDocument 新增确认保护独立 review

结论：PASS（仅所列源码的静态 review）。本次发现 1 项 P1 接线错误，已由主线程窄修，复读当前源码确认关闭；当前没有残留阻断。本代理未编辑 repo、未执行脚本/构建/测试/服务/API/DB/Git。

## 已确认的保护

- `frontend/src/components/StandardDocument.vue:152–163` 直接读取真实 session 的 masterDataSessionKey、accountSetId||accountSetCode、permissionCodes 及 `confirmationContext()`，用 JSON.stringify 收集实际响应式依赖、flush:sync 清除 pendingCreateConfirm。权限、会话、Id 或空 Id 下 Code 的 A→B→A 不依赖父组件最终 boolean，也不因父渲染合并而漏掉中间变化。
- 同步 getter 在子组件 watcher 内执行，会直接追踪真实 form.billNo；字段 A→B→A 可分别触发失效。新 getter 函数引用本身重新分配而单号不变不会凭空清确认。没有要求所有域改成新的授权映射。
- `:165–167` 保留 locked/canCreate/showCreate 的禁用清理；`:194–207` requestCreate/confirmCreate 再查 disposed/锁/C/可见性，确认必须存在且先消费，因此不能重复提交。
- `:163,169–172` 卸载设置 disposed、清空确认，并拒绝卸载后直接 handleAction。卸载后的旧 requestCreate/confirmCreate 同样拒绝。

## 七处 A220 consumer 接线

| consumer | getter 与响应式来源 | 结论 |
| --- | --- | --- |
| `frontend/src/components/DocumentForm.vue:3` | `() => form.billNo`；form 是必填响应式 props，定义 `:278` | 正确；覆盖通过 DocumentForm 的标准单据 |
| `frontend/src/modules/outsourcing/OutsourcingDocumentForm.vue:3` | `() => form.billNo`；reactive form `:283–284` | 正确 |
| `frontend/src/modules/purchase/purchase-requisition/PurchaseRequisitionForm.vue:3` | `() => form.billNo`；reactive form `:160–161` | 正确 |
| `frontend/src/modules/purchase/purchase-plan/PurchasePlanForm.vue:3` | `() => form.billNo`；reactive form `:141–142` | 正确；没有新增生成单据的创建/保存能力 |
| `frontend/src/modules/production/production-plan/ProductionPlanForm.vue:3` | `() => form.billNo`；reactive form `:158–159` | 正确 |
| `frontend/src/modules/production/production-task/ProductionTaskForm.vue:3` | `() => form.billNo`；reactive form `:349–350` | 正确 |
| `frontend/src/modules/production/material-scrap/MaterialScrapForm.vue:3` | `() => document.state.document.billNo`；真实 composable 实例 `:197–201` | 修正后正确；追踪 reactive document 替换及 billNo |

## 本次 P1 发现与关闭

初次读取 MaterialScrapForm.vue:3 为 `() => form.billNo`，但此 setup 没有 form，实际实例是 document.state.document。StandardDocument watcher 建立时会立即求 getter，真实模板路径因而发生未定义访问。已立即通知主线程。

主线程另行报告 build04 真实产生 TS2339，并仅将该 getter 改成 `() => document.state.document.billNo`。本代理再次读取第 3 行确认修复，当前文件 SHA 为 `f152ff16e3f4f1fe34ea80bbdcc27bc81804f7840608be351cb81041a97400af`。原失败应保留；主线程通知 build05 正在运行，本报告不预测或代替其结果。

## 证据适用性与范围

主线程报告 shared224/224 PASS、清理 0/0、184 个冻结输入不变。本报告未另行执行/重验该证据，只独立核对源码。共享合同加载真实 useDocumentModule、DocumentForm 和 StandardDocument setup，实际 reactive parent 与 confirmationContext getter；它没有渲染 MaterialScrapForm 模板，因此不能证明上述七处模板绑定都正确。本次七处源码 review 与构建负责补此边界。七 consumer 均逐一核对，不能只凭 shared PASS 忽略模板接线。

本次修改没有改变 app/documentPermissions 的 13 个单据权限组，也没有增加 BOM、应收应付或 finance.settle 能力。其他 StandardDocument consumer 保持可选 getter 的兼容状态，不在本次 review 中被宣称完成新权限改造。

当前 StandardDocument SHA：`d8db06d52eed95b5acbdfaccbdfd00902a2f11a998f7f11ac7c9251717102b23`。
DocumentForm SHA：`2d785a9a1c549cb9e9fa2b25939bf8c4d54870788a185d394b016d0fce18acf5`。

下一步：主线程保留 build04 失败并归档 build05 实际结果；未变化的 shared224、既有138/27不机械重跑。此静态 review 不等于 A220 整包或 full 验收。
