# A215 盘点页重挂载 pending 查询丢失：诊断与最小补丁

状态：只读诊断完成；补丁仅写入 `/tmp/a215-remount.patch`，未应用仓库，未执行测试、构建、浏览器、API、DB、服务或 Git。A215 仍为唯一活动包，R10 准备已结束且未激活。

## 结论

这是 A215 新增同步上下文失效保护与原快照恢复顺序冲突造成的产品回归。恢复时，新快照行被先装入，随后赋值的 `version/documentId` 触发 `flush: "sync"` watcher，误把恢复行的 pending 改成 false；默认 pre 行 watcher 随后据此跳过重试。增加等待时间或只改列名不能修复。

建议只改 `useDocumentModule.ts` 的 `restoreSnapshot`，且只在 `documentType === "stockCount"` 分支中：**先解构去除 lines，完整恢复表头，再单独赋值克隆行**。其他单据恢复路径原样保留。`useStockCountDocument.ts` 的上下文、账套、行身份和迟到响应守卫均不改。

## 真实失败与旧审查更正

- root 提供的真实补验 run `58ae53349aba4f58922913d7a69b7d06` 在 A88:246 等待 remounted book quantity 超时；已读取 `verification/a215/area-a88-01/result.json`，该当次结果为 `ok=false/badCount=1`。父八项收尾通过、锁释放依据 root 已核实的通知，本次未重复运行环境检查。
- A88:177–192 仅在 delay 模式首次 GET 延迟 750 ms，随后 `route.continue()`；没有模拟成功账面数量。:229–249 保存原单后清空/补回仓库，等待查询发出，切首页再回盘点，要求数量恢复且 `tabSwitchLookupCount >= 2`。这些要求符合 pending 重挂载后重新查询的既有合同，不能放宽。
- **明确更正** `/tmp/a215-a88-count-compat-review.json` 的 “Pending lookup tab remount” 静态结论：旧实例卸载前快照确实保留 pending，但此前遗漏了新实例 `onMounted -> restoreSnapshot -> Object.assign -> sync context watcher` 这段执行顺序。因此“新 hook 会重试恢复 pending 行”和“无其他直接兼容问题”的判断不成立。原 review 文件不覆盖，原 FAIL 保留。
- 实际运行证据证明数量未恢复；下列 pending 被改写的具体赋值链来自当前源码推导及独立静态复核，未冒称本次采集了浏览器内部变量轨迹。

## 精确执行顺序

1. `documentModel.ts:354–362` 的 `initialStockCountForm` 原本已含 `lines`，不含 `version/documentId`。`useDocumentModule.ts:186–192` 基于它构造 reactive form；:317–324 的新建路径或 :351–361 的详情路径才追加身份字段。因此对象属性顺序为 `lines` 在后来追加的 `version/documentId` 前。
2. 修改仓库触发 `useStockCountDocument.ts:256–283`：清除原行身份，账面临时归零、pending=true，120 ms 后查询。A88 此时拿到 request 事件后切页。
3. `App.vue:828–846` 以 `v-else-if` 按活动页创建 Count 表单，切首页会卸载。`useDocumentModule.ts:292–300` 先 `snapshotState()`，再 invalidate；:137–139 的 `plainClone` 用 JSON stringify/parse，深克隆并保留属性顺序，因此快照里的 pending=true 不会被随后旧实例的失效处理改掉。
4. 新实例 setup 先注册 Count 行 watcher/context watcher。`useDocumentModule.ts:282–289` 的 mounted hook 恢复快照。旧实现 :1750–1753 中 `{ ...snapshot.form, lines: clone }` 只覆盖既有 `lines` 值，**不会把已有键重新插到最后**。`Object.assign` 按源键顺序逐个写入 reactive form，于是恢复行先于 version/documentId 赋值。
5. version/documentId 每次变化立刻触发 `useStockCountDocument.ts:319–331` 的同步 watcher。它遍历此刻已换上的恢复行，将 pending 从 true 改为 false，并填入“盘点账面查询已过期，请重试账面查询。”。
6. 行引用 watcher :295–316 使用默认 pre 调度；本地 Vue runtime-core:886–902 显示非 sync 后续执行进入 `queueJob`。它在同步恢复栈之后看到新行：`previousReference === undefined`、已有 `lineNo`、pending 不再为 true，于 :305–310 直接返回，不安排第二次查询。
7. 旧组件的首次延迟 GET 即使正常成功也不能写回新组件：:230–238 检查 seq/context/disposed/当前行归属/商品仓库。旧组件 disposed，且新组件使用克隆行。这个迟到保护是正确的，不能为了显示数量而放开。

## 补丁边界与效果

补丁位置：`frontend/src/modules/documents/useDocumentModule.ts:1749`，仅新增一个 Count 特定分支：

```ts
if (config.documentType === "stockCount") {
  const { lines, ...header } = snapshot.form;
  Object.assign(form, header);
  form.lines = lines.map((line) => ({ ...line }));
} else {
  // 原 Object.assign 恢复逻辑保持不变。
}
```

- 解构真正从 header 中去掉 `lines`，不依赖 spread 写法或字面上的最后一项。
- 表头身份字段全部恢复时，sync watcher 只能失效新实例原占位行；随后才安装快照行。恢复行保留 pending=true，原 pre watcher 会正常调度查询。
- 新请求使用已经恢复的 documentId/billNo，沿现有 GET 可选 billNo 合同重新获取该单固定基准、lineId/status/capturedAt。实盘数量、备注和未保存行编辑来自原快照，补丁不重载详情或覆盖编辑。
- 已保存且非 pending 的行仍走原 `lineNo` 跳过分支，不进行无条件刷新。错误行仍保留原显式重试体验。
- session、context revision、版本、请求序号、disposed、当前行包含关系和商品仓库匹配检查全部保持；Gain/Loss 与其他单据的恢复赋值顺序不变。
- 不修改 A88、120 ms debounce、750 ms 首请求延迟、数量断言或请求数断言；不引入 WeakMap 例外、暂停 watcher 或更宽的自动重试规则。

独立子代理 `remount_timing_review` 只读复核同一因果链及窄修，通过静态风险检查；未执行任何门禁。

## root 后续验证重点（尚未执行）

1. 字面属性顺序：输入必须来自真实构造顺序的 form，即先创建带 lines 的初始表单，再追加 version/documentId；不能为了测试方便把 lines 人为排到最后。确认恢复身份前后同步失效仍运行，而最终恢复的 pending 行保持 true 并由行 watcher 调度。
2. 必要直接状态：pending 已保存行切页后重新发 GET；非 pending 已保存行不会无条件查询；新单 pending 行、行商品/仓库变更、同账套换单以及跨账套/注销时旧响应仍不能覆盖当前行。根因修复不依赖放宽任一 guard。
3. 真实 A88 原路径补验：`assertNumericText` 精确恢复 expectedBookQty，`tabSwitchLookupCount >= 2`，再次保存保留 billNo，后续审核/来源调整/库存不变断言继续执行。仍用真实首请求延迟后放行，不改为伪造成功数据。
4. root 负责必要前端构建、标准入口 A88 单项及父收尾；当前补丁仅为待应用建议，不构成补验 PASS。

## 来源与补丁 pins

| 项目 | SHA256 |
|---|---|
| 当前 useDocumentModule.ts | 5688c58d01d236f6340177ba63eaf273213fcea5a0444492846bb4cb94de0934 |
| 拟应用后 useDocumentModule.ts | e77572c5d3888bf88f1e9047326bd87300618b4e3114ae61143b9fb376d93197 |
| /tmp/a215-remount.patch | 4815bf245e86ef9cbe71cbff96396918c3b3311a98ab66e9734abd2b50e0b3dc |
| 当前 useStockCountDocument.ts（不修改） | 4a85e6cd550b5dd4b8cceafabb3aad190818297e64364b0b452b60b69aa41ad3 |
| 当前 A88（此前仅两列名已修，此补丁不改） | da8ec71a24211971b344ad32d2dd474239e86beb8a7a28e34725da644521300d |

只读资料范围：上述直接源码、现有 Vue 调度实现、A88 当次结果及原静态 review。没有以旧判断掩盖新运行失败，也未覆盖任何历史证据。
