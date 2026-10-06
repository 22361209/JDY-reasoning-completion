# A220 A126 / A162 候选增量只读 review

**有 1 处 P2：A162 方法注解提取仍能跨越相邻方法，修正前不建议落盘该候选。** A126 的会话缺 R 前提与两条拒绝原因、A162 的会话前提/13 方法固定动作表/六 POST 和其余业务清理增量未发现问题。本报告不运行入口或门禁，不宣称真实 PASS/FAIL；未修改候选或仓库。

## P2：A162 仍可借用相邻方法的权限注解

位置：`/tmp/a220-followup-contract-candidates/a162-purchase-publication-regression.mjs:137–146`。

当前提取使用 `@(GetMapping|PostMapping|DeleteMapping)...([\s\S]*?)public Map<String,Object> 方法名`。懒匹配不等于函数边界：它允许跨过另一个不同返回类型的 public 方法、其函数体和下一条 Mapping；后续只按最终方法名筛选，未拒绝这类跨越。

**纯内存负变体已实际证明误接受**：

1. 以当前 `PurchaseOrderController.java` 为输入；删除 saveDraft 上紧邻 `/draft` 的 `@RequireDocumentPermission(type="purchaseOrder", action=CREATE)`。
2. 将其前一个 `selectableRequisitionLines` 的返回声明由 `public Map<String,Object>` 改为合法的 `public Object`，保留该前一方法的 CREATE 注解。
3. 候选把前一方法的 CREATE 注解和后面未鉴权的 saveDraft 拼成一个 operation；purchaseOrder 的原两方法合同仍全部接受。该变体不修改实际文件。

现产品方法都返回 Map，所以当前源码能匹配，并非当前产品出现无权写入；问题是候选没有满足本次要求的“方法提取不跨越相邻方法”，会漏掉权限检查退化。

**最小修正**：把映射至目标方法的片段限定为紧邻方法声明的连续注解/空白；至少拒绝中间出现另一 Mapping、任何其它方法声明或函数体。仍逐方法精确一次、精确 type/action、禁止旧 RequirePermission，并保持独立固定的 13 个方法期望。不能用被提取注解反推期望，也不需引入新解析框架。补同一跨邻方法负变体，证明不会借前一个方法权限。

## 已核对并保留的部分

- **A126**：复用原实际 `warehouseSession`，在业务 baseline/写入前要求 permissionCodes 为数组且无 sales.order.read；不存在 `?? []` 把缺字段当缺权的旁路。原 WAREHOUSE、BLD-TEST/public 前提保留；两条真实 403 的固定 `.read` 原因与该前提相符；新增布尔 evidence 在检查后记录。其它数量/来源/状态/页面/清理没有 diff。
- **A162 session**：由 deniedRoleCookie 自身 GET `/api/system/session`，明确 200、authenticated、FINANCE、BLD-TEST/public、permissionCodes 数组，再逐三组要求缺 read；没有使用管理员查询替代，没有给角色增加/撤销权限。证据只记角色、账套和缺码列表，不记录 token/cookie。缺字段或前提不符立即进入原失败/清理路径。
- **A162 固定动作表**：2+6+5=13，分别保留采购订单 saveDraft/create、audit/audit；采购入库六方法 CREATE/AUDIT/REVERSE/DELETE/DELETE/REVERSE；采购退货五方法 CREATE/AUDIT/REVERSE/DELETE/DELETE。预期是候选字面常量，不来自产品提取。
- 三组 draft/audit 共六个实际 POST、严格 403 及缺 read 的精确组码仍存在；业务订单/入库/退货闭环、浏览器与所有原清理代码无 diff。唯一不能接受的是上述方法边界。

## 本次纯内存分析范围

只读取候选文本，在隔离 Node VM 执行提取出的 documents 字面常量及注解断言块；未 import/执行 A126、A162 入口或产品代码，无网络/浏览器/DB/服务调用。当前三个控制器的 13 个期望均匹配；单纯删 saveDraft 注解会拒绝，但“删除该注解 + 前一方法返回 Object”的跨界负变体被错误接受。这是静态合同的误接受证据，不是业务运行结果。

按指示发现具体问题后停止，不继续扩大审查。root 仍须等待 01c 父安全收尾再决定仓库落盘及标准执行。

## 输入 SHA256

- `/tmp/a220-followup-contract-candidates/a126-sales-daily-usability-regression.mjs`：`33343e388796d034298ba0d6e4a075d0c2b5e039c09eae7a74893d4fa498cbec`
- `/tmp/a220-followup-contract-candidates/a162-purchase-publication-regression.mjs`：`e6b7dda42b3dbd9dfa9421260cb34cb054ba24400742b8a9b1b95bfe85ae8808`
- `/Users/linzhenyue/Projects/JDY 推理补完/scripts/a126-sales-daily-usability-regression.mjs`：`1e459a3fe3cbac25cede3275c4f272d6b490b292d3235e1bb1484253210733be`
- `/Users/linzhenyue/Projects/JDY 推理补完/scripts/a162-purchase-publication-regression.mjs`：`a35aefc78dce4e432b563f53b6462e6cb5cd6711e175ce7cb1f1d0d2009f54d0`
