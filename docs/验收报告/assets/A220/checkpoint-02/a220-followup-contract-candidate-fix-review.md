# A220 A162 候选方法边界修正窄复核

**原 P2 已关闭；本次修正静态复核无剩余阻断。** 原发现保留在 `/tmp/a220-followup-contract-candidate-review.md`，未改写。此结论仅针对修订后的方法边界，不重审 session、业务或清理，也不代表 A162 真实入口/门禁通过。

候选：`/tmp/a220-followup-contract-candidates/a162-purchase-publication-regression.mjs`，实际 SHA256 已核为 `e6b7dda42b3dbd9dfa9421260cb34cb054ba24400742b8a9b1b95bfe85ae8808`。

## 修正与实际静态分析

候选 `:137–146` 的 Mapping 后片段现只接连续非 Mapping 注解及空白，随后必须紧邻 `public Map<String,Object>` 方法声明；不再允许任意源码穿过前一方法声明/函数体借用权限注解。原独立固定动作表、精确一次方法匹配、唯一 RequireDocumentPermission、精确 type/action 均保持。

仅在独立 Node VM 中对候选提取的固定 documents 数据与注解断言块作纯内存分析；输入为当前三控制器的源码字符串，不 import 或执行候选入口/产品代码。

| 检查 | 实际静态结果 |
|---|---|
| 当前采购订单 2 方法 | 全部匹配 |
| 当前采购入库 6 方法 | 全部匹配 |
| 当前采购退货 5 方法 | 全部匹配 |
| 独立固定 13 方法动作表 | 与明确的 CREATE/AUDIT/REVERSE/DELETE 预期一致 |
| 每方法删除其权限注解（13 变体） | 13 个均拒绝 |
| 每方法改错 type（13 变体） | 13 个均拒绝 |
| 每方法改错 action（13 变体） | 13 个均拒绝 |
| 原 P2：删除 saveDraft 注解，同时前一 selectableRequisitionLines 返回 Object | 现已拒绝，不再借用前一方法的 CREATE |

共 39 个单独注解负变体及 1 个原跨方法负变体均被拒绝，无误接受。正确源码的 13 方法均可被当前严格格式提取。该分析不承诺任意未来 Java 格式均兼容，也不把文本合同当作运行时鉴权证明。

没有修改候选、仓库、原报告或 A151；没有执行标准入口、runner、服务、DB/API 或浏览器。仍由 root 在 01c 父安全终结后决定实际落盘与后续标准执行。
