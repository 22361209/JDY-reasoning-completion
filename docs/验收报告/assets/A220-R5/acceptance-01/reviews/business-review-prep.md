# A220-R5 业务证据最终复核准备

状态：PREPARATION_ONLY / 未作整体通过判断。固定 parent `94eab217f400470789e798854f061741`、child `4c91ece72979ab5e`。本次仅读取当前 docs12、冻结角色脚本及该 child 已产生的公开文件；未访问 DB/API/browser/Docker，未启动门禁、未查询进程、未读私有 journal、未修改 tracked 文件、未另起代理。等待 root 通知 result 就绪后再正式核对。

源码 SHA256：`e4115ee4b419bf8e44cdd7d0ea8f0008a955098dfd3eb3915bc698a54828243b`，与给定 e4115ee4…28243b 一致。当前 docs12 要求业务和自动收尾都成立，R4 原 FAIL 不变，R5 full0，主 A220 仍有必要97/唯一full172及差集75责任。

## 本次可先验证的公开文件事实

固定目录：`verification/a220/roles/4c91ece72979ab5e`。文件盘点时间 2026-10-05T23:43:58.615613+00:00；result.json 是否存在：false（即使文件已到位，本准备步骤也不解析或预判其结论）。

- PNG 46；配套 txt 46；整单 `*-document.csv` 8；列表 `*-list.csv` 8。两类 CSV 分开计数，列表文件不能抵扣整单下载。
- 固定期望的 46 PNG 为：28 角色页面 + 4 权限矩阵 + 8 整单下载页面 + 4 撤权页面 + 2 生产选源页面。当前缺少：[]；额外 PNG：[]。
- PNG 签名异常：[]；实际尺寸集合：[(1600, 1000), (1603, 1000)]。配套 txt 缺少：[]。这是格式/尺寸检查，不能替代 46 张逐项证据与身份关联核对。
- 已离线目视 `inventory-RD.png`：QTRK000005、草稿，备注为本 child 的 inventory-RD-fresh，作废按钮可用，新增/保存/审核/反审/删除禁用。它是作废之前页面，不能据图声称作废成功。
- 已离线目视 `production-RC-source-confirmed.png`：实际生产领料来源 SCRW000001、产品/子件区域、一行 CK-001 数量19，保存/选源可用，审核/反审/作废/下推禁用，显示未保存回填。它证明页面状态，完整 API/库存不变仍待终态回执。
- `production-RD.txt` 同样含本 child 的 production-RD-fresh 备注；`sales-RA.txt` 显示审核可用而新增/保存/反审/作废/删除禁用。

四张矩阵 txt 的实际 checked 数及标签（后续仍须与精确角色响应核对）：

- salesOrder：2 项；- checkbox "销售订单审核 sales.order.audit" [checked]；- checkbox "销售报价/订单读取 sales.order.read" [checked]。

- purchaseOrder：2 项；- checkbox "采购订单审核 purchase.order.audit" [checked]；- checkbox "采购申请/计划/订单读取 purchase.order.read" [checked]。

- otherStockIn：2 项；- checkbox "其他入库审核 inventory.other_stock_in.audit" [checked]；- checkbox "其他入库读取 inventory.other_stock_in.read" [checked]。

- materialIssue：2 项；- checkbox "生产领料/入库审核 production.document.audit" [checked]；- checkbox "生产业务单据读取 production.document.read" [checked]。

已产出的 8 份整单 CSV 均可按 UTF-8（允许 BOM）和 CSV 语法读取；本次只记录字节、行列和实际 SHA，不提前声称与当次响应一致：

| 文件 | 字节 | 行数 | 每行列数 | SHA256 |
|---|---:|---:|---|---|
| materialIssue-ADMIN-document.csv | 392 | 8 | 2/2/2/2/2/0/10/10 | 2269e6fdf25958f9efc27d8c7359bee7a387b75751cf0fff77eb5b5082fa0d5c |
| materialIssue-R-document.csv | 399 | 8 | 2/2/2/2/2/0/10/10 | 6582f97613eb8cda5332f7f5aab91fdc977d28eec87c29c7c9862de8a69ceffa |
| otherStockIn-ADMIN-document.csv | 378 | 8 | 2/2/2/2/2/0/10/10 | 98706cb36a7b9ef19edcdbacc1e651e59dec5da35a03162bf4b2fce546059e2b |
| otherStockIn-R-document.csv | 385 | 8 | 2/2/2/2/2/0/10/10 | 8441d9eec1463c3a0d8295baf05c11892b56c4ddc2b1b5476f276d8bb59123b4 |
| purchaseOrder-ADMIN-document.csv | 392 | 8 | 2/2/2/2/2/0/10/10 | 3c9605878392ca050031ebcf478402f283673dd341b0126b743671068221534f |
| purchaseOrder-R-document.csv | 399 | 8 | 2/2/2/2/2/0/10/10 | a4f5906ec3131309534ae767d198cf0456ef7d859f142977e149c400f7029634 |
| salesOrder-ADMIN-document.csv | 386 | 8 | 2/2/2/2/2/0/10/10 | b813e44031094c6bbff8ff7489f04199b9922dde618349254400fb352705be36 |
| salesOrder-R-document.csv | 393 | 8 | 2/2/2/2/2/0/10/10 | 7b1a5832f8b9f0c2cce8afd8b963af5a8f38281f5415675fd7162e170d1ee25f |

## result 就绪后的必核项目

1. **身份与终态绑定。** 只读该 child 独立 result.json，核 run/token、startedAt/endedAt、父 result 对同脚本/child 的绑定及 exitStatus；检查 ok/businessComplete、failure/failures、unknownWrite=false、recoveryFailed=false、clientsClosed=true。核 22 个 sourcePins 及 sourcePinsUnchanged，脚本 SHA 必须仍是 e4115ee4…28243b。不得只读会被覆盖的 generic latest 文件或把前轮结果混入。
2. **28 组。** matrix 必须恰为四域 × R/RC/RA/RV/RD/EMPTY/ADMIN，全部唯一且 ok=true。非 EMPTY 的 expectedButtons 与独立固定动作集逐项比较；EMPTY 要 forbiddenAppEntry=true。绑定每张截图中的 actorId/role/accountSetId、permissionSet 和当前 fixture，避免只数28条。
3. **97 条业务 check。** 独立构成为 28 组拒绝写 API + 28 组读矩阵 + 24 非空角色直接 handler + 4 撤权后直接 handler + 4 撤权结果 + 8 实际整单下载 + 1 生产选源 =97。检查对应分类/文案/域分布，不能仅接受 assertions.length=97。其它 assert 不逐项写入 assertions，需用同 SHA 的实际完成路径及相关回执证明，不能把97当全部代码断言总数。
4. **46 PNG 与 DOM。** result.screenshots 集合须恰等于上述46个固定文件；artifacts 中每张的 PNG/DOM SHA、尺寸与文件重算匹配，截图实际非空；关注四域 R/RA/EMPTY、两个 RD-fresh、四张矩阵、撤权、来源确认。核完整 screenshot/DOM 记录无重复覆盖或额外 failure/OUT01 图。截图中按钮状态与实际按钮断言、后续动作分别判断。
5. **8 整单 CSV。** 仅接受 kind=actual-document-download，四种 documentType × R/ADMIN 各一次；每条 downloadCount=1，文件 SHA=对应响应 responseSha256，建议名为当次 output-type 与实际 billNo，字节与本目录真实文件一致、含正确单号。`actual-list-download` 另有8份但不计这里。源码523–553行捕获真实 download、精确响应和文件字节，无替代 anchor/模拟 transport。
6. **8 blob 打印。** kind=actual-print-popup 恰四域 × R/ADMIN，blobPopup=true、bytes>0、responseSha256 有效。源码554–559行还检查真实 PDF HTTP200、finished、%PDF-、真实 popup 导航 blob: 后关闭。公开目录没有原始 PDF 文件时只能据同源已执行断言与记录确认传输/弹窗合同，不声称离线 PDF 视觉验收或另存8个PDF。
7. **RD fresh draft 与真实动作。** 源码676–680行对 otherStockIn/materialIssue 使用新建 DRAFT，id 不同于 working、该 id 无历史库存流水；对应 inventory-RD/production-RD 截图及 matrix documentId 要对得上。随后635–645行由 RD本人填写作废确认并执行真实200；confirmDocumentWrite 将目标状态核为VOID，库存 delta0且无新txn。销售仍是真实 DELETE，采购仍按既有 void；不能恢复“反审旧单可作废”的错误前提，也不扩DELETE能力。若公开结果不足以直接列出 header/receipt，标注证据层级并由root提供最小脱敏证明，不读取或公开整份私有 journal。
8. **R+A 精确集与操作分离。** 源码386–398行真实矩阵仅勾 read/audit，create/reverse/delete 未勾，PUT body与DB精确集相等；四张截图角色对应关系一致。627–630行真实 RA audit 不先save；RC 614–625行备注请求/落库/reload回显三者相等；RV有确认及真实反审，RD仅已有删除/作废。
9. **来源与库存保护。** sourceProjection561–598行核生产 document RC 可用必需投影并实际选中/预览/确认一行remaining19，task全量detail/list403、App入口零请求；selector CSV403独立，task CSV/HTML400明确仅证明unsupported，不能写成无源R拒绝证据。289–327行核全表未授权变化、审核/反审txn与balance同量、领料issued_qty同步；拒绝写只允许精确失败日志、不改变业务/来源/库存/编号。禁止用截图代替这些全行断言。
10. **整包通过的必要收尾。** 最后还须 child cleanup 单fixture ok、drained/loggedOut/businessRemoved/identitiesClosed/schemaRemoved、ownedRolesRemoved及完整原保护/public日志无变化；父八项收尾、1024以内真实intent计数、身份/进程/原资源/锁回收均成立。相关父证据由root提供后再审，不因28业务组完成推定收尾成功。

正式结果到位前只保留上述可先验证的文件事实和复核计划，不给 R5/R4/R1/主A220通过结论、不消耗full、不改变12/18。
