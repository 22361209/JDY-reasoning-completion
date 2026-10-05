# A220-R5 正式业务证据独立终审

**业务证据 PASS，未发现本次范围内 P1/P2 或记录/文件不一致。** 本结论支持本轮真实岗位入口的业务部分完成；父进程/运行身份/额度/原资源/锁的最终收尾由 a219 审查，不能以本报告替代。未将 R4 原 FAIL、主 A220 必要区域及 full 责任改成通过。

## 绑定与方法

- 指定 parent：94eab217f400470789e798854f061741（父关联及 exit0 由另一收尾审查核实）；child：4c91ece72979ab5e，run=A220-4c91ece72979ab5e。
- 独立 child 文件：verification/a220/roles/4c91ece72979ab5e/result.json，SHA256 `8ee957266d02f79def04b0b7f2e5394b1efc5bf1177b06ccca4bd9618cd4eed8`。
- 冻结脚本 SHA256：`e4115ee4b419bf8e44cdd7d0ea8f0008a955098dfd3eb3915bc698a54828243b`。
- UTC 2026-10-05 23:25:22.419 → 23:44:31.227，重算耗时 1148.808 秒，与 result 一致。
- 只读 result、同 child 公开 PNG/DOM/CSV 和 22 项当前源码；离线重算哈希、PNG chunks CRC/IEND、尺寸、角色/按钮集合与断言类别。承接准备时2张及本次4张关键图的实际目视。没有运行门禁、DB/API/browser/runner/Docker、没有读取私有 journal，没有修改 tracked 文件。

## 完整矩阵、断言与截图

- matrix 恰 28 个唯一键：sales/purchase/inventory/production × R/RC/RA/RV/RD/EMPTY/ADMIN，全部 ok=true。按独立固定权限规则重建按钮预期，逐项等于 result，并与 24 张非 EMPTY 页面 DOM 的新增/保存/审核/反审/删除或作废/引出/打印状态相符。四个 EMPTY 记录均 forbiddenAppEntry=true。
- 97 条完成断言分布重算：拒绝写 API 28、读取矩阵28、直接 mounted handler28（24次普通角色页含ADMIN对照，另4次撤权后）、真实整单下载8、真实服务端撤权4、生产选源1。每域拒绝数量依角色分别为4/3/3/3/3/4/0，合计80个真实拒绝请求；管理员0条拒绝是对照，不冒称额外拒绝。97是记录条数，不是全部 assert 的总数或97个唯一文案。
- screenshots 恰46个不重复文件，集合是28角色页+4矩阵+8整单下载+4撤权+2来源。46 PNG实际 SHA/尺寸/PNG完整性、46配套DOM SHA与artifacts全匹配；没有 failure-page/OUT01 额外图。尺寸为1600×1000或1603×1000。
- 所有截图绑定同 owned account `24be5507-6ba8-40de-909e-e5709f6625f6`。七种展示角色各自跨域绑定一个稳定 actorId，七个 actor 互异；与cleanup中8个身份的差别是未作为岗位展示者的creator，不是少测一个角色。32个 protectedChecks 正好含初始owned角色、逐28组、业务完成、角色恢复、最终保护。
- 四张 matrix DOM 各只有相应 prefix.read 与 prefix.audit 两个 checked，create/reverse/delete未勾。矩阵截图由 ADMIN操作、选择的是本run RA角色；截图artifact permissionSet 是所选集，不把它误称ADMIN实际全部权限。生产矩阵 PNG 上方显示“已勾选2项”，生产权限行在滚动区域之外，其精确勾选由完整 DOM与真实PUT/DB断言支持。

## 8份实际整单CSV

恰四单据类型 × R/ADMIN，各一次 `actual-document-download`。每份实际 bytes 的 SHA256=artifact.sha256=responseSha256，downloadCount=1；UTF-8/CSV可解析，建议文件名使用对应输出类型与实际单号，单号真实出现在文件字段。下面字节/文件名均来自实际文件与独立结果核对：

| 文件 | 字节 | 实际建议文件名 | 实际 SHA256 |
|---|---:|---|---|
| salesOrder-R-document.csv | 393 | sales-order-XSDD000001.csv | 7b1a5832f8b9f0c2cce8afd8b963af5a8f38281f5415675fd7162e170d1ee25f |
| salesOrder-ADMIN-document.csv | 386 | sales-order-XSDD000004.csv | b813e44031094c6bbff8ff7489f04199b9922dde618349254400fb352705be36 |
| purchaseOrder-R-document.csv | 399 | purchase-order-CGDD000001.csv | a4f5906ec3131309534ae767d198cf0456ef7d859f142977e149c400f7029634 |
| purchaseOrder-ADMIN-document.csv | 392 | purchase-order-CGDD000004.csv | 3c9605878392ca050031ebcf478402f283673dd341b0126b743671068221534f |
| otherStockIn-R-document.csv | 385 | other-stock-in-QTRK000002.csv | 8441d9eec1463c3a0d8295baf05c11892b56c4ddc2b1b5476f276d8bb59123b4 |
| otherStockIn-ADMIN-document.csv | 378 | other-stock-in-QTRK000006.csv | 98706cb36a7b9ef19edcdbacc1e651e59dec5da35a03162bf4b2fce546059e2b |
| materialIssue-R-document.csv | 399 | material-issue-SOUT000001.csv | 6582f97613eb8cda5332f7f5aab91fdc977d28eec87c29c7c9862de8a69ceffa |
| materialIssue-ADMIN-document.csv | 392 | material-issue-SOUT000005.csv | 2269e6fdf25958f9efc27d8c7359bee7a387b75751cf0fff77eb5b5082fa0d5c |

另8份 `actual-list-download` 文件SHA也全匹配，但没有算进整单CSV的8份。源码523–553行要求真实download事件、响应完成、单次下载、建议名及下载字节与response.body严格相等；现终态没有OUT01失败，不只是“HTTP200/提示成功”。

## 8次blob打印及范围限制

8条 `actual-print-popup` 恰四种单据 × R/ADMIN，均blobPopup=true，记录正字节数及64位响应SHA。各PDF响应大小依次为3775/3747、3791/3763、3719/3691、3775/3747字节。与同一冻结脚本554–559行的实际HTTP200/finished/%PDF-和真实popup到blob:断言对应。

公开文件没有保存原始PDF，因此这里核实的是同源完整执行记录与真实PDF传输/blob弹窗合同，不能离线重算PDF原件SHA，也不能声称8份PDF的离线视觉版式验收。没有为补证再访问浏览器或API；这符合docs12的明确边界。

## 关键业务保护

- **R4 fresh RD 已按正确生命周期执行。** inventory RD 的documentId=209d9210-6950-4f37-9e43-5014d8e71d75，与RV/工作单0e5452eb-22e5-4baf-9fee-291b2c50b5aa不同；production RD=3e6aac60-117a-4866-8df6-cae9e95d6302，与RV/工作单420f6bbf-ac1d-4a5a-a602-bf52d8c5bb45不同。两张DOM均有本child的RD-fresh备注；库存QTRK000005和生产SOUT000004目视为草稿、只允许作废及读取输出。源码676–680行还要求DRAFT/无该单历史库存流水；635–645和289–327行的真实作废200、VOID读回、库存delta0和无新txn完成后才加入ok matrix。截图是动作前状态，不误称截图本身是作废成功回执。
- **分权与撤权。** 销售RA目视仅审核及输出可用，新增/保存/反审/删除禁用；同源627–630行要求RA审核期间零draft POST。RC备注请求、实际落库与reload回显的三处断言保留且在已完成路径中。四域撤权DOM都显示无读取权限、artifact permissionSet=[]，生产撤权页已目视；对应真实session刷新、保留handler零写与App入口零请求的4组断言齐备。
- **目标选源投影与源单全量读严格区分。** result含唯一完整生产来源断言；生产RC选中真实task、预览/确认回填一行CK-001、数量19、产品/来源行正确，确认DOM及PNG与之相符。sourceProjection561–598行检查task全量detail/list403、App源单入口不发请求；selectorCSV403单列；taskCSV/HTML400明确只证明不支持输出，未冒称403或获得完整源R。
- **业务/来源/库存保护。** 拒绝路径按已保存DRAFT/AUDITED状态调用真实API，28项记录均包含业务/来源/库存/编号不变。确认写入289–327行保留全表未授权变化拒绝，审核/反审余额与流水同量、领料issued_qty同步，void/delete无新库存流水。97记录与ok终态证明这些同SHA路径已完整执行；公开result只保留摘要与检查结论，不含每次SQL全行及原始HTTP receipt。本审查没有额外读库或声称独立重放了这些动作。

## 源码适用性与子级终态

22个sourcePins路径唯一，逐一读取当前真实文件重算SHA，22/22完全相同，sourcePinsUnchanged=true。未以单个脚本SHA替代其它21项。

child中ok/businessComplete/clientsClosed/ownedRolesRemoved均true，failures=[]，无failure字段，unknownWrite=false、recoveryFailed=false。单fixture cleanup的loggedOut/drained/businessRemoved/identitiesClosed/schemaRemoved/ok全true且errors=[]；controller载明registered/drained/closedActors均8、removed/otherAccountsUnchanged/sharedAdminUnchanged等成立。以上只是核对公开子结果内部一致；父八收尾、实际Docker使用/1024余量、锁释放和运行源冻结由指定收尾review单独给结论。

结论限于这条角色入口的本次真实业务证据。R5整包仍需父收尾review与既定归档/治理/提交；之后分别恢复依赖和主A220验收，不重写R4历史FAIL，不据此接受其余96区域入口或唯一full172，整体12/18及75最终差集责任保持。
