# A220 选源与报表只读独立 review

结论：BLOCKED，3 项具体问题；仅静态源码审查，未执行脚本、测试、服务、API、DB、浏览器或 Git。主线程已另行告知 selector 13、独立表单 138、build02、report24 PASS，本 review 不把这些结果扩大到未覆盖的实际入口。

## 1. P1：材料报废合法选源确认自我失效

- `frontend/src/modules/production/material-scrap/MaterialScrapForm.vue:216–218` 的 lifecycle `canUse` 绑定 `document.canSourceSelect && !locked`；确认 `:258` 调用 `beginPreviewOperation()`。
- 真实 `useMaterialScrapDocument.ts:171–176,472–476` 同步设置 previewing=true，使 mutationInFlight=true、editable/canSourceSelect=false。`sourceSelectorLifecycle.ts:39–43` 的 flush:sync watcher 立即 close、清空 rows/selection。
- `MaterialScrapForm.vue:262–276` 回包检查 selectedBillNo 与 open，因此每一次正常授权确认都被丢弃。父级 sharedBusy 再令 locked=true 也会触发同类自我失效。
- 最小修复：lifecycle 长期授权只绑定 R+C/草稿/未保存及真正上下文，不绑定本次 previewing 或由其派生的 busy lock；入口仍保留 canSourceSelect/锁守卫；确认捕获 lifecycle context 并结合原 operation epoch 校验。不能删除忙状态互斥。
- 必须补真实完整 wrapper 正向合同：RC 点击确认后模拟 parent sharedBusy→locked=true，受控预览返回确实应用；并覆盖撤权/ABA/关闭/卸载拒绝。仅直接调用 composable 的 begin/apply 不能证明本链路。

## 2. P1：独立 wrapper 未把真实 tenant/session 代次接入 selector

- `SalesOutForm.vue:274–278` 的 canUse 只有 canEdit/locked；contextKey 只有 billNo/partyCode/sourceOrderNo。
- `useSalesOutDocument.ts:154–162` 在真实 session/tenant 切换时增私有 accessEpoch，但 canEdit 只依赖草稿与 C，同权限切换可保持 true。该 epoch 未传给 selector。
- 因此同一挂载中、权限不变且单头相同的 tenant/session ABA 不会改变 lifecycle requestSeq/selectionRevision；旧列表响应会通过 `sourceSelectorLifecycle.ts:98`，旧 selection 可通过 `SalesOutForm.vue:341–356` 的确认并追加。
- `MaterialScrapForm.vue:218` 仅用 billNo，列表读取也缺真实 tenant/session 接线；其 preview operation epoch 对预览的保护不能阻止候选旧列表落地。
- 标准 useDocumentModule 路径的 canEdit 另带 documentSessionKey 匹配，已有同步失效，不能用该保护替代两个独立 composable 的 wrapper 接线。App 正常切账最终 reload 能终止该页面，但不能作为同挂载 ABA 合同的证据。
- 最小修复：lifecycle 统一读取真实 session masterDataSessionKey 与 accountSetId||accountSetCode 做 flush:sync 失效，或逐 wrapper 显式加入等价 context；不必新建授权框架。

## 3. P2：报表 code-only tenant ABA 未使查询/导出失效

- `frontend/src/components/report/useReportQuery.ts:49` watch session/masterDataSessionKey、accountSetId 和 permissionCodes，未覆盖 accountSetCode fallback。
- `stores/session.ts:4–5` 存在 code 有值而 Id 为空的实际初始/兼容状态；`app/App.vue:366` 也明确以 Id||Code 传入报表。
- `ReportQueryPage.vue:310–312` 依赖默认异步 props watcher；同 tick code A→B→A 合并后 next=previous，无法弥补代次失效。此时 query/export 的 serial 不变，`:178/:123` 仍可能接受旧回包/触发下载。
- 最小修复：composable 的同步 watch 使用 accountSetId||accountSetCode；增真实 session refs、Id为空的 code ABA 查询和导出用例。普通切账外层 reload 路径不等于该分支已被保护。

## 已证实的静态范围与测试边界

- lifecycle 对已接入的 canUse/context 采用同步 watch，close 增 requestSeq，selectionRevision 覆盖切换/反选，captureContext 同时比较 open/权限/seq/selection/context，卸载也失效（sourceSelectorLifecycle.ts:38–50,91–122,125–147）。没有发现这些本地代次机制本身遗漏。
- 报表 R 在查询与导出前、await 后重查；权限/session/Id 变化会递增 serial、abort、清空 response；卸载同样 invalidation（useReportQuery.ts:15,49–59,113–143,162–192,233–246）。问题仅为上述 fallback 身份维度。
- selector 脚本确实加载真实 session/helper/lifecycle，并挂载真实 Vue renderer（scripts/a220-source-selector-permission-contract.mjs:20–67），不是复制业务实现算答案；固定角色期待也独立列明。
- 13 项中的 tenant/context ABA 是脚本自建 ref 字符串（:53,60,96,110），没有改变真实 session tenant/session refs；所谓 preview confirmation 只调用 captureContext 返回闭包（:104–112），没有完整 wrapper/preview handler。脚本 :120 的无 wrapper coverage 边界是诚实的，应保留。
- 独立 138 脚本挂载 5 form 与 2 composable，未挂 MaterialScrapForm，不覆盖问题 1。新 wrapper 合同应单独留证，不改写既有 PASS。

## 下一步

主线程窄修以上 3 项并冻结；保留已完成门禁的原始输入哈希和结论；新增材料报废完整 wrapper 合同及真实 session fallback ABA 场景；仅对改动/新增范围运行后续一次定向门禁，再独立 review。当前本代理只写本 /tmp 报告，未编辑产品文件或执行验证。

## 主线程窄修后的静态复核（未执行）

主线程通知产品冻结后再次只读核对：MaterialScrapForm.vue:218–221 已将 canUse 改为 C/草稿/未存并加入真实 account/session context，:261–272 在 beginPreview 前 captureContext、回包重查；sourceSelectorLifecycle.ts:29,41 已统一接入真实 session 与 Id||Code；useReportQuery.ts:49 已使用 Id||Code。上述三项静态缺口已有对应修复，运行关闭待新增真实 wrapper 合同及后续定向证据。source16 的 code-only ABA 曾在请求开始后才清空 Id，已提醒主线程应在请求前建立 Id 为空的基线，避免由 Id 变化替代验证 Code 分支。

本代理新增唯一脚本 scripts/a220-material-scrap-source-wrapper-contract.mjs，计划 27 个独立场景，未执行。脚本挂完整当前 SFC setup、真实 composable/lifecycle/session/helper，真实父组件从 materialScrapSharedBusy 计算 locked。API 只替换为两种受控 transport。包含正常 RC 预览成功、6 种无 C/缺 R 角色拒绝、选择后撤 C、确认前外部锁、11 种迟到预览失效、7 种真实 wrapper 候选列表失效。Code ABA 在 mount 前即使用空 Id；不修改既有产品或旧脚本。
