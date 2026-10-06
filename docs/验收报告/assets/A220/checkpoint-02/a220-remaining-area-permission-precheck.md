# A220 后续 02—08 批权限合同窄静态预检

**执行前发现：2 个入口有与当前 A220 产品直接矛盾的旧权限检查。** 这不是真实 FAIL，也不将其余入口记为 PASS。只按 `verification/a220/resume-area-plan-03.json` 选取 02—08 批 54 个去重脚本，其中已适配 A149 按要求不重审；对其余 53 个入口查找固定 audit、旧权限映射和已替换的锁实现断言，并只追踪命中点的当前直接源码。未读取运行中的 A153 结果，未执行门禁/服务/DB/API/浏览器，未修改 tracked 文件。

| 批次 | 原计划数量 | 本次确定的直接冲突 |
|---|---:|---|
| 02 sales | 11 | A126 销售订单拒绝原因 |
| 03 purchase | 9 | A162 采购动作注解与拒绝原因 |
| 04 inventory | 13 | 本窄范围未发现确定冲突 |
| 05 production | 14 | 本窄范围未发现确定冲突 |
| 06 lifecycle | 2 | 本窄范围未发现确定冲突 |
| 07 print | 2 | 本窄范围未发现确定冲突 |
| 08 system | 3 | 本窄范围未发现确定冲突 |

## 1. A126：草稿拒绝仍强制返回审核码

脚本：`scripts/a126-sales-daily-usability-regression.mjs:745–758`。WAREHOUSE 的销售订单 draft POST（`:755`）与 audit POST（`:758`）都固定要求错误正文 `当前角色无权执行该操作：sales.order.audit`。精确正文匹配由 `:161–171` 的 expectApiFailure 执行，非未使用元数据。

当前实现：`SalesOrderController.java:30–33` 保存注解为 `@RequireDocumentPermission(type="salesOrder", action=CREATE)`，`:42–44` 审核为 AUDIT；`DocumentPermissionPolicy.java:49–64` **先要求本组 read，再要求动作码**，`:91–96` 分别映射 read/create/audit/reverse/delete。此改变在 A219 结束 `1f39d8c7` 到当前 diff 中明确。

因此 draft 的权限拒绝不能以 sales.order.audit 为当前正确预期：缺 R 返回 `.read`，已有 R 缺 C 返回 `.create`。审核只有已有 R 缺 A 时才返回 `.audit`，故不能不验证当前角色前提便沿用旧文本。

最小适配建议：使用脚本 `:868–877` 已取得的真实 warehouseSession，在业务写入前固定断言本夹具没有 `sales.order.read`，则 draft/audit 两条 403 都精确要求 `.read`。如果该前提不成立，应报夹具前提不符，不能修改共享 WAREHOUSE 或接受任意权限错误码掩盖变化。也不应仅以“没有 audit”推导没有 read。

**保留义务**：同一 run-owned WAREHOUSE、BLD-TEST/public 身份前提；两条实际 POST 均 403；精确禁止原因；既有业务快照/清理、销售主链、密码确认、关闭/红冲/数量等全部不变。不新增角色，不把原真实拒绝改成 UI 隐藏检查。

## 2. A162：十三个采购方法被要求一律旧 audit

脚本：`scripts/a162-purchase-publication-regression.mjs:21–24` 将采购订单/入库/退货各自固定为旧 `.audit`；`:122–128` 对 13 个指定方法实际执行 `@RequirePermission("旧audit")...方法名` 的静态匹配。这与当前方法级 `@RequireDocumentPermission` 直接矛盾。`:130–135` 的 finance draft/audit 403 又要求正文含同一旧 audit，其中 draft 与当前 CREATE 拒绝原因必然不符。

当前方法及独立固定预期应为：

| type / 当前控制器行 | 保留的既有方法集合 | 精确 DocumentAction |
|---|---|---|
| purchaseOrder / `PurchaseOrderController.java:50–61` | saveDraft、audit（原检查 2 个） | CREATE、AUDIT |
| purchaseIn / `PurchaseInController.java:40–76` | saveDraft、audit、reverse、delete、voidBill、redReverse（原检查 6 个） | CREATE、AUDIT、REVERSE、DELETE、DELETE、REVERSE |
| purchaseReturn / `PurchaseReturnController.java:61–90` | saveDraft、audit、reverse、delete、voidBill（原检查 5 个） | CREATE、AUDIT、REVERSE、DELETE、DELETE |

最小适配建议：将 documents 的单一 audit 字段改为固定 type/group 与上述独立方法→动作期望；有界提取各真实方法及其注解，精确验证 RequireDocumentPermission 的 type/action，防止用前一方法的注解跨函数凑匹配。可沿用 root 此前 A151 的同类窄适配方式。**保留原 13 方法，不顺带扩动作，不从产品源码生成正确答案。** `evidence.staticGuards` 同步记录真实动作映射，不能继续报告“全动作 audit”。

对于原 finance 拒绝，在发送业务写请求前验证本夹具不含 `purchase.order.read`、`purchase.in.read`、`purchase.return.read`，然后两类 POST 的 403 正文精确期待对应组 `.read`。若预检显示并非缺 R，不能凭角色名伪定结果，也不能给角色补权/去掉精确错误检查；应明确当前夹具与既定拒绝前提。产品先 R 后动作的依据仍为 DocumentPermissionPolicy:49–64，不是把所有写权限降为 read。

**保留义务**：13 个现有方法鉴权覆盖、3 组真实 draft/audit 拒绝共 6 个 POST、未找到单号也先拒绝、原采购完整数量/来源链、列表与可见页面、角色隔离及全部资源清理。产品实现/权限迁移/原共享角色不改。

## 3. 未列为问题的命中与边界

没有在所选入口中找到另一个固定要求 `applyMaterialScrapDocumentLock` 内直接 acquire/release 的旧锁实现检查，也未找到其它确切类级 audit/动作 helper 接线矛盾。某些 audit 字符串仅为已审业务状态、现有角色权限前提（例如 A139 的 stockContracts、A214/A215 角色条件），不直接要求产品“仍以 audit 授权读”，不能单凭 grep 就认定必然失败或批量替换。A149 已适配，未重复审它。

本报告不是全面审计，也不预测上述入口的所有业务、环境或历史断言能通过。保留 54 项原分母、A220 必要与最终 full 责任，不因预检省略任何入口。root 当前 01c 安全收尾前源码继续冻结；本文件只提供收尾后可窄修的依据，不开始实施或运行。

## 输入指纹

- 计划 SHA256：`33ce8528b8d174733b4b41758854c5051208d313fdda0cd91f25a6a90a949495`
- 53 个实际检索脚本的有序 path/SHA 集合摘要（UTF-8 紧凑 JSON）：`b2ce7005dbc2e8bc39dc2b8b5dba91e1689cc2c76e0af26c518d3ac230a8c442`
- `scripts/a126-sales-daily-usability-regression.mjs`：`1e459a3fe3cbac25cede3275c4f272d6b490b292d3235e1bb1484253210733be`
- `scripts/a162-purchase-publication-regression.mjs`：`a35aefc78dce4e432b563f53b6462e6cb5cd6711e175ce7cb1f1d0d2009f54d0`
- `backend/src/main/java/com/jdy/erp/shared/application/DocumentPermissionPolicy.java`：`55f090b30284501daa1bb26063d52450371de2653d1f827e5a0f983c3f3089c8`
- `backend/src/main/java/com/jdy/erp/sales/api/SalesOrderController.java`：`8049d6edbe9d46de00c8e783877f024c2f051eb3267873cbf54de86c0428cb51`
- `backend/src/main/java/com/jdy/erp/purchase/api/PurchaseOrderController.java`：`fb5e9f0411846f5413d0c36f7ad084adbe9a31f882154c7d10fd103cfc86e8a1`
- `backend/src/main/java/com/jdy/erp/purchase/api/PurchaseInController.java`：`b431ff2910366377fae5cfa0c2c9c39dcfe314159631fd608530516c795257bf`
- `backend/src/main/java/com/jdy/erp/purchase/api/PurchaseReturnController.java`：`7d2bece07f799cd2ddd165f22ec271f966d3afb21810cc8c83201759611320cc`

## 补充：缺 R 的证据来源与可复用读取点

**本次只读源码预检没有实际会话结果，不能宣称当前 WAREHOUSE / FINANCE 已被实测缺 read。** V131 `:38–49` 仅从有效旧 audit 为对应角色等价补 R/C/V/D，且不覆盖已有新码；它不能证明某个实际角色现在没有显式 read。角色名称、旧 audit 缺失、旧 403 文本都不足以单独证明缺 R。

正确做法是未来原入口自身以实际 session 固定并记录缺 R 前提，再断言两种操作都在 read 门拒绝：

- **A126 直接复用现成数据，无需新增请求**：`:868–871` 已读取 `warehouseSession = requireApi(warehouseCookie, "/api/system/session", {method:"GET"})`；在 `:876–877` 原 WAREHOUSE/BLD-TEST/public 校验旁，且 `:878` baseline/业务夹具写入之前，要求 `warehouseSession.user.permissionCodes` 为真实数组并明确不含 `sales.order.read`。字段缺失不能用 `?? []` 当作缺权证明。只有此前提成立，`:755,758` 的固定 `.read` 403 原因才有真实角色证据。
- **A162 复用已有 cookie 与受控 request helper**：`:121` 已有 `deniedRoleCookie`；`:45–54` 的 `request(cookie,pathname,options)` 可发 GET 并返回 `{status,text}`。在三类业务拒绝请求之前，只新增一次 `request(deniedRoleCookie,"/api/system/session",{method:"GET"})`，要求 200 后解析 JSON，验证 FINANCE/目标账套及 `user.permissionCodes` 为数组，固定缺 `purchase.order.read`、`purchase.in.read`、`purchase.return.read` 三码。不要用默认管理员 `requireJson` 代替 finance cookie。随后原六个 POST 仍全部实际发出，固定核各组 `.read` 的 403。

可将角色、账套及四个缺 R 布尔前提写入原 evidence，不记录 cookie/token。前提不成立就按夹具不适用失败并原样清理，不能偷偷补/撤共享权限，也不根据错误响应反推期望。预期动作表仍固定为原 13 个方法的 CREATE/AUDIT/REVERSE/DELETE，不能从实现自动生成。此建议没有在本次触发任何会话请求。
