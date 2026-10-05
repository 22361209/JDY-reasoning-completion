# A220-R4 证据核对

**终态结论：业务28/28、97断言、46图、8整单CSV及8打印记录已形成并核验；两类RD新草稿业务目标真实通过。但child identities清理因1024调用额度失败，parent postflight=false，整体仍FAIL、待剩余资源收束。锁不存在不等于清理完成。详见本文末尾“终态补核”。以下阶段记录按当时状态保留。**

## 先前阶段记录

父run `cb63f00e68904f95910c9b1347065188`，child `b9cbedfb63fe2e78`。本次按指示只读已形成的库存RD和指定5份CSV；不轮询运行、不执行浏览器/API/SQL/恢复，不改仓库。生产和父子终态尚未纳入本阶段结论，不能据此宣布R4/R1/主A220通过。

本次首次定位后固定读取 `0615-owned-lock-release-confirmed.json`，SHA `de609b21ff1ac137898498c139b8551b459736ce089d3ed3b0513f8bc36dd917`；目录为 `/var/folders/97/7tqts6sx2hl16hrmyjjzmy6m0000gn/T/jdy-a220-roles-b9cbedfb63fe2e78/`。未反复追最新。起读时尚无独立result.json，unknown/recoveryFailed均false；这些布尔不代表完成或清理通过。

## 库存RD真实通过范围

1. 唯一新单QTRK000005由当前fixture.admin经真实API POST /api/other-stock-ins/draft创建，receipt201；新单ID与原working QTRK000004不同，remark精确为本run的inventory-RD-fresh，属当前fixture schema及账号。保存响应只含id/billNo/totalAmount，不把其中不存在的status字段当证据；DRAFT状态来自随后的完整expected读回。
2. `0544-otherStockIn-save.json`（SHA `8be54e5e48315ce22a00f87851220687a4c926f3a16c4d1466e00f6dd7ee91de`）证明新单DRAFT/version0、1行qty1、没有关联库存历史。
3. RD真实session返回的权限精确为inventory.other_stock_in.read和inventory.other_stock_in.delete，tenant等于当前fixture。没有增加create/audit/reverse。实际browser POST /api/document-lifecycle/otherStockIn/QTRK000005/void唯一receipt200、返回VOID。
4. `0554-otherStockIn-void.json`（SHA `5a903b577d9775c2b4de65b80ec5ef81ee19d209f42aafc986e2a3529326d7d0`）证明新单VOID/version1，仍0库存历史。逐表比较save→void：inv_stock_balance、完整inv_stock_txn、production_task、production_task_material_snapshot及其他非表头/日志表全部相同；其他库存头也完整相同。不是仅按净库存总和判定不变。
5. 原QTRK000004仍DRAFT/version3，AUDIT/REVERSE两条流水原样保留、净0。与`0525-otherStockIn-reverse.json`（SHA `ac1f57b505ce87d1a7fd25be8f19d11b94be1bfb90c705c8e42285c2a8e57b94`）逐行比对，原头、分录、两条库存历史全部相同。
6. 已有本人DELETE /api/document-locks/otherStockIn/QTRK000005释放回执200，data={ok:true,released:true}；这只证明该RD单锁释放，不代替全子/父清理。

已直接查看库存RD PNG：显示新QTRK000005草稿及RD-fresh备注，新增/保存/审核/反审核禁用、作废可用；与上述权限和真实动作证据一致。还查看库存R下载PNG，写动作禁用、引出/打印可用。图片为当时真实页面，不是本次启动浏览器。

## 5份已落盘整单CSV与页面

下列文件均实际存在于 `verification/a220/roles/b9cbedfb63fe2e78/`，字节中包含相应本run单号；对应document-download PNG和DOM均存在，DOM含同单号。

| 用途 | 字节 | 下载协议期望文件名 | 文件SHA256 |
|---|---:|---|---|
| salesOrder/R |393|sales-order-XSDD000001.csv|ece0da48e89322e0f6c33821cf5bf1e5d208dee4fed08a4ad5c860a36ce0d24e|
| salesOrder/ADMIN |386|sales-order-XSDD000004.csv|f1e6793e7cf0193233e70b80e94be4a012350658aebad453f6840ae0f11d2cc8|
| purchaseOrder/R |399|purchase-order-CGDD000001.csv|ea686736b7ad89cb497f83cd560e46b786220126de43aef6c5d7c37efee3316e|
| purchaseOrder/ADMIN |392|purchase-order-CGDD000004.csv|cb68eb00d820101b1acdbfc50ba646c903b1b94e732949bac28760bb8fb3dd12|
| otherStockIn/R |385|other-stock-in-QTRK000002.csv|a80d44dbcf0f3ad9f40587c207d949a0e1780f98d4520d44084c40ff9134f224|

证据边界：冻结原outputUi只在downloadCount=1、suggestedFilename精确匹配、下载字节与真实HTTP响应完全相等后创建document-download截图，因此这些产物证明执行已越过对应断言。但起读时终态result.json尚未落盘，其artifacts中的responseSha256/suggestedFilename/downloadCount仍在运行内存；本阶段未把“协议期望文件名”伪称为已独立核验的终态字段，也未重新HTTP取样。终态时必须再对8份实际artifact记录逐项核上述字段和文件SHA。

## 待root终态通知后一次补齐

- 生产materialIssue RD的新DRAFT/来源/历史0/VOID200及原working保留，来源与库存完整不变；当前不提前外推。
- 原28组、8份整单CSV及PDF真实回执/字节/命名/页面；未完成项保持未验。
- child result终态、sourcePins前后一致、全部业务/身份/角色/schema清理；父八收尾及canonical锁释放。
- 若出现后续失败，先按原合同保全和收束，不能用本阶段库存RD通过代替整包验收。

本报告为阶段性真实证据核对；最终范围与验收结论等待一次终态补充。


## 终态补核：业务通过，清理未完成

本补核只读终态结果与固定journal，未执行恢复/DB/Redis/API/浏览器或修改源码/docs。root报告session65473 terminal exit1；父实际finishedAt为2026-10-05T22:53:06.044Z，不能将此前进行中状态当现状。

来源：

- child `verification/a220/roles/b9cbedfb63fe2e78/result.json` SHA `7bedfa774a931696d98d0da2ae24e2ec6e4a993f7e0f798c34e0d93d7f88c71b`。
- parent `verification/regression-tier-area-security-only-a220-document-role-regression-latest.json`，runId精确匹配本轮，SHA `7bfe031feb9484cbf3b754805a8847c1cd7a6d7547ce855823d9192028d373e6`。
- 最终私有journal为同目录 `0844-final-diagnostics.json`，SHA `3af36b7cb37d97ccedde34db13433975d682ead3b6566594ef624ad3e6042272`，与child.recovery.lastStage一致。

### 28组与两类新草稿

matrix为四域各R/RC/RA/RV/RD/EMPTY/ADMIN，精确28条且全部ok=true；97条断言、46张截图，businessComplete=true。子业务开始22:32:52.888Z，结果结束22:52:25.858Z，1172.970秒。该结果只支持四代表单据28组，不扩成13组/180路由全覆盖。

库存RD的阶段证据已由终态matrix inventory/RD完整ok=true补强，原QTRK000004历史和新QTRK000005 VOID事实保留。

生产RD真实新单SOUT000004，由当前fixture.admin创建201，区别于原RC→RA→RV的SOUT000003。`0737-materialIssue-save.json`（SHA `605fdf2acbb85619c8874671250c3617d71e618e3ee9719a5c7a11fee721a116`）是DRAFT/version0，关联同fixture.task、分录line_no1/qty1且产品与任务材料快照行1一致；RD session权限精确production.document.read+delete，tenant匹配，未扩create/audit/reverse。

`0747-materialIssue-void.json`（SHA `cb19e1f2de456beff254c570ef590bdd78843139760f6bcf1704faa331836170`）有唯一browser VOID200，头VOID/version1、库存历史0。save→void之间完整库存余额/流水、任务与材料快照完全相同，来源issued_qty仍1。与`0718-materialIssue-reverse.json`（SHA `8b8f710f5f5436a6583965d61940b37f386aecc8d95eb9c10a041b5b44117a1a`）相比，原SOUT000003头/分录/AUDIT与REVERSE流水逐行保持。直接查看production-RD PNG，显示SOUT000004及RD-fresh、来源SCRW000001/本次数量1/应领19，作废可用而新增/保存/审核/反审核/选源禁用。页面对应新草稿操作前状态，VOID终态由真实200和expected读回证明。

22条sourcePins均重新与当前文件逐项SHA一致，脚本仍为已审R4 SHA `c0ea249e9a36a6b1e1e8fcca5989deb366ab9ec62edd72b8c160ce79cfff6e7c`；child没有sourcePinsUnchanged字段，不伪称其自带true。父executionIntegrity.complete=true，rootDigest `cda9069ef139dc534a94a88dd9a1284d8c00abf0671bc51d060f5220fd692969`。

### 全8份下载和打印

终态已对8条actual-document-download逐项核验：实际文件SHA=artifact.sha256=responseSha256，downloadCount=1，suggestedFilename与类型前缀及本次实际单号一致，全部通过。补齐了前阶段尚未落盘的响应摘要/真实文件名证据。

| 域/角色 | 实际suggestedFilename | 实际字节 |
|---|---|---:|
| 销售R |sales-order-XSDD000001.csv|393|
| 销售ADMIN |sales-order-XSDD000004.csv|386|
| 采购R |purchase-order-CGDD000001.csv|399|
| 采购ADMIN |purchase-order-CGDD000004.csv|392|
| 库存R |other-stock-in-QTRK000002.csv|385|
| 库存ADMIN |other-stock-in-QTRK000006.csv|378|
| 领料R |material-issue-SOUT000001.csv|399|
| 领料ADMIN |material-issue-SOUT000005.csv|392|

8条actual-print-popup全部blobPopup=true、responseSha256有效且有正字节数；按R/ADMIN顺序：销售3775/3747、采购3791/3763、库存3719/3691、领料3775/3747。原冻结脚本先断言HTTP200/finished/%PDF-，再记实际blob popup证据，可按已审源码承接这些执行断言。结果本身没有独立status/magic字段，也未保存原PDF文件，不能在本次离线审查独立复算魔数、重取HTTP或宣称PDF视觉/纸面打印验证。

46张PNG签名/尺寸/记录SHA及46份DOM全部匹配，含8张document-download；本终审只直接目视库存RD、库存R和生产RD，其他图片属于文件完整性核验，不冒称全部视觉复验。上述下载/PDF事实可保全供R1后续按来源承接，不将尚未完成的安全收尾抹去。

### 清理与父收尾真实边界

child整体ok=false，failure.phase=cleanup，message为cleanup incomplete；cleanup中loggedOut/drained/businessRemoved=true，errors为identities、fixture-preserved，ownedRolesRemoved=false。最终expected各业务表总行数0，unknownWrite=false/recoveryFailed=false/clientsClosed=true；这不能推出roles/schema/共享原状态已恢复。

父结果仍ok=false。suiteIdentity.cleanup.ok/closed=true，auxiliaryFixtures.closed=true（父补清身份回执），processOwnership/dockerLeaseClosure/executionIntegrity complete=true，secretScan ok/residueFree=true，suiteLock releasePrepared/releaseCommitted=true；但postflight.ok=false。postflight差异结构精确包括6条rolePermissionMatrix条目及sharedAdminSession变化。父补清身份不等于6角色/账套grant/schema已完整清理；具体现场剩余资源由root后续只读查验与精确收束，本审查不代替DB读回。

canonical suite lock已直接只读确认不存在。当前业务目标已过、整体安全恢复尚未完成；不能写“父八项全过”、不能关闭R4/R1/主A220，不启动新suite补成功。

### 1024限制归因与因果边界

明确证据：首个cleanup/identities诊断外层为R6 identity cleanup failed，其中反复记录REGRESSION_DOCKER_INTENT_LIMIT_REACHED、admittedCount=1024、limit=1024；后续cleanup回落也明确“Docker lease intent limit was reached before launch”。父验签调用摘要sealed=true/partial=false，Docker intent1024、completed1024、pending0、aborted0，工具计数psql883+redis-cli141；不能误写成1024次业务写入或当前还有1024个活进程。

现有guard `regression-child-process-guard.mjs:194`的固定上限1_024、:1887–1890的达到上限即launch前拒绝，以及:382–389的code/admittedCount/limit/beforeLaunch标志均未因R4改变；该guard全文与HEAD相同。28组和businessRemoved先成立，随后身份清理不能再启动受控调用。因此实际失败分类是既有调用预算在完整入口清理阶段耗尽，未发现新的库存/来源/权限业务断言失败。

因果限制：R4新增两张合法草稿会增加保存确认/快照及最终清理对象，可能增加受控调用并促发碰顶；没有前后同完整路径的实测反事实，不能断言“与R4绝对无关”或“去掉两新草稿也必定超1024”。原完整28组入口此前尚未验收，也不能把其清理容量假定为已证明充分。当前证据支持保留本次业务通过事实、将容量/剩余资源安全收束按独立范围处理，不支持改业务规则、降断言或在当前运行直接抬额度重试。

终态结论仍为：本R4直接业务目标通过，真实标准运行FAIL、清理未完成。后续仅等root完成必要剩余资源收束及明确责任后再判断验收；本报告未执行任何恢复。
