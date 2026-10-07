# A220-R18 原余10之前9项：实际业务、文件与可见内容独立审查

当前状态：前9项正式绑定完成。`A220_R18_PRIOR_NINE_ACTUAL_ACCEPTED`。仅接受本轮A211—A219各自合同范围、实际可见证据与自有夹具清理；整批为9PASS/A220FAIL，A220未验收，原失败及原closure保持。准备范围见 `/tmp/a220-r18-prior-nine-review-prep.md`。仅读指定已终结公开结果、源与已保存图像/文件；未运行门禁、DB/API/浏览器、Git、运行态查询或读取private。本次最终补绑定没有重看此前56图。

唯一活动R18；主11/11/full4/4、原18包12/18不变。本报告不接受第10项A220岗位、不把跨run覆盖说成完整full PASS、不关闭原A210待验收。

## A211：子结果与7图已审，正式父绑定已补

本轮原native `verification/a211/4f612e0883aed6d9/result.json`，SHA `43a7dff9ef13168150c92c0259e62d37b350e77da61b943fcd754dcf0e82a5c5`；run `A211-4f612e0883aed6d9`，startedAt `2026-10-07T13:43:16.851Z` → generatedAt `2026-10-07T13:45:16.532Z`。实际21断言、7PNG/7DOM+3CSV；ok/cleanup/businessRemoved/roleRemoved=true，cleanupFailures=[]、unknownOutcome/recovery.failed=false。独立检查全部10文件SHA/CSV字节和7DOM SHA、PNG尺寸、截图时间均与native一致。native未提供sourcePins，源码由本次冻结plan/最终父entry补绑定，不能凭空声称child内有sourcepins。

实际业务记录支持三参考价0.123456和999999999999.999999的POST/PATCH/list/DB/重开；finalPrices三字段均大值精确字符串、version6/已审核；非价格维护保存供应商、旧版本409、身份/非法格式/精度/超范围拒绝及低权限403均保持原行。按物料+仓库库存50，阈值20不报、阈值100报差50；另一仓库与启用tenant摘要保持。历史采购/BOM行及废弃字段兼容性保护见原21断言，不能从截图单独推导DB状态。

7图已实际逐张view：新建大值三价格清晰；小值/大值重开均已审核且各三值清晰；库存设置弹窗含20和100两仓库行，结果明确可用50/安全100/差50，只读角色有“没有库存预警维护权限”且编辑删除灰色；列表已加载1009条并显示“引出文件已生成”和列设置。边界：价格重开图仍有“正在加载可选资料/正在读取附件”提示，故只支持所验价格与已审核状态，不声称所有页面异步区块已加载；长fixture名称/仓库显示截断；列设置只展示可滚动前部，完整列及废弃列缺失另由DOM/原断言支持。只读图实际宽1924（viewport1920），不扩大为移动端验收。

3份CSV已独立按UTF-8 BOM解码/csv解析：filtered-all=1009数据行、empty=0、filtered-sorted=1005，所有行29列且完整同一中文表头。前导零编码以TAB文本保护；两大值行三价都是精确18位边界字符串；排序文件代码从CSV-1005递减，未误含大值额外行。本报告核原文件字节和可见数据，不声称所有电子表格软件的自动解析一致；旧product dialog未单独挂载、共享sequence不回卷均保持原限制。

## A212：子结果、15图与附件已审，正式父绑定已补

本轮原native `verification/a212/78083e6b27a557eb/result.json`，SHA `f7bb61cedd5f49767d41384ece004ebddddbb7b4eed26b0e42a17eeb6c93a28f`；run `A212-78083e6b27a557eb`，startedAt `2026-10-07T13:45:25.869Z` → generatedAt `2026-10-07T13:47:20.799Z`。实际21断言、15PNG/DOM、6downloads、4samples；ok/cleanup/businessRemoved=true，cleanupFailures=[]、unknownOutcome/recovery.failed=false。15图、6下载、4样本的原SHA/字节、DOM、尺寸和截图时间全部一致。业务完成、删除前、删除后三次untouchedStockChecks均equal，摘要 `ee1a7030051263d1dc5ee80eb3ea408e975e94c9d756f0230973fa32abbca0e8`。

15图已实际逐张view。原PDF第一页蓝矩形/“A212 Drawing One - Page 1”，第二页橙矩形/“Page 2”，重开回第一页；替换PDF绿矩形/“Drawing Replacement - Page 1”，重开保持，非沿用原图。PNG蓝矩形和JPEG棕圆均解码可见；WAREHOUSE图有可用预览/下载和灰色上传/移除/保存。复制图显示“不复制图纸和图片，请重新上传”及两组暂无附件；Reader错误图红字明确原附件未改变、保留替换PDF和竞态第二JPEG；迟到切页及legacy图均在旧附件物料，只显示不可用、无伪下载。保存重开和逐图移除两张整页图的附件列表局部在底部视口外，不能仅凭这两图说附件名全可见；对应原DOM、后续预览/下载及完整native断言补足本项业务证据。长物料编码名称截断如实保留，不称所有布局完整。

已直接读取两份小型PDF的原文件结构：两者均真实%PDF-1.4、Catalog/Pages Count2、两Page对象/绘图文本/资源/xref/EOF；原页蓝/橙，替换页绿/紫，与本轮画布样本一致（替换第二页没有本次截图，不能声称已视觉查看）。原ADMIN与WAREHOUSE下载1007bytes PDF均精确等于sample-pdf；替换1023bytes PDF等于sample-replacement；4799bytes PNG和5777bytes JPEG下载精确等于对应sample，余图片下载等于原JPEG样本（名称更换）。这是真实附件样本及原文件下载，不是角色打印/新财务PDF范围。

原native中六次pdfPreviewProof画布974×487、nonWhite>0，原第一页/返回/重開pixelSHA一致且与第二页不同，替换第一页/重开一致且与原不同。Reader原生延迟第2先结束、第1后结束、指定错误和跨页迟到均terminal=true，错误是预登记输入故障，并非一般网络容错全面证明。400/409、FINANCE无附件GET与WAREHOUSE不可PATCH、列表不暴露内容、历史采购/BOM保护据本次完整断言；actual decoded 10/11MiB与双tenant仍仅既定backend测试责任，本次小文件/声明超限HTTP不替代。

## A213：子结果、12图与5份XLSX已审，正式父绑定已补

本轮原native `verification/a213/4322478ece77d477/result.json` SHA `01f0d0a67f325caba70790860fd3d8d9e3eec6ee709930a3b7571130abd90234`；run `A213-4322478ece77d477`，startedAt `2026-10-07T13:47:28.159Z` → generatedAt `2026-10-07T13:49:51.109Z`。scenario=all，completedScenarios恰含batch/list-context-and-noop/transport-unknown/import；12原断言、12PNG/DOM+3输入XLSX及2下载。全部17文件实际SHA/长度及12DOM/尺寸/时间核对一致。ok/cleanup/businessRemoved=true、cleanupFailures=[]、unknownOutcome/recovery.failed=false；日志confirmedBefore216、remainingByOriginalIdsAndTargets0；原非run主数据/库存/预警三次protectedChecks equal，摘要 `de80019cfb5d987592c899ceeb64b5c77b122b9aca3aa8da1b7d096962d95d4a`。

12图均已实际view：200条首次198成功和明确两失败原因可见；筛选仅1行时原200结果仍保持；三项继续只针对原pending，同态启用三项“核实达成/提交0”；丢失响应显示未知1/待执行2及警示不可重复，只读核实后目标达成1且原提交次数1；旧态读取仍未知，继续/重试灰色。名称无效预览6行/有效1/错误5/写0、Excel行3—7错误与真实错误文件相符；有效预览2/2/0/写0；确认后写2且草稿提示；名称草稿供物料时1错误/0写、审核后同文件1有效/0写。

两预登记transport实际hit均1、settled/proved=true：committed-response-lost forwarded1/uiOutcome=verified-achieved；never-forwarded forwarded0/uiOutcome=unknown-after-old-state-read。故不是将未经证明的一般unknown改成可清理。最终200原自有product，两个新name在确认时DRAFT/version0；之后甲被本脚本明确审核，finalState甲AUDITED/version1、乙DRAFT/version0，两个product jobs committedRows0，name job COMMITTED/version1/2行。重复确认和跨用户/WAREHOUSE拒绝等按原完整断言，不用单张图替代HTTP和数据库事实。

直接只读解析5份真实XLSX的ZIP/XML：下载模板含导入数据/填写说明/__meta，5000个预格式空白数据行不算5000业务创建；无效输入6行，错误下载恰5行 `[3,name,DUPLICATE_FILE_NAME]`、`[4,...同码]`、`[5,name,DUPLICATE_DATABASE_NAME]`、`[6,name,REQUIRED]`、`[7,name,TOO_LONG]`；有效输入两名称含需trim首尾空白及中文备注；同一product候选工作簿SHA在INVALID与VALIDATED job中完全相同，只有明确审核名称改变资格。模板下载真实字节与既有模板匹配由原断言承担。未用Excel应用打开，不声称所有办公软件渲染；产品模板仍含兼容旧库存列，本项没有填入或确认，不能把A211当前页面废弃字段结论延伸至所有旧模板。

视觉限制如实保留：批量页左侧长类别名称与下方类别有重叠，表格多个长fixture列截断；`lost-response-readonly-confirmed`的明细摘要已“成功1/未确认0/待执行2”，行也核实达成，但上方绿色动作汇总仍“成功0/结果未确认1/待执行2”。这是本图可见的汇总不同步，不推测刷新后状态、不据此否定已绑定的HTTP/原精确断言，也不能宣称整页文字一致无缺陷。无效导入长错误码部分视觉截断，完整值由原DOM/XLSX支持。5000/5001、并发确认/事务回滚、两个真实tenant仍是原backend测试责任；本轮只BLD-TEST，不宣称跨客户端exactly-once、真实物料确认或整个导入体系完全验收。

## A214：两套自有账套、3图与清理已审，正式父绑定已补

原native `verification/a214/f39c1367587f7ce2/result.json` SHA `2ca8d388c0323ced439b68f651c925f6e2be8fd88cae1c395fd4d78658ebc02b`；run `A214-f39c1367587f7ce2`，`2026-10-07T13:49:58.997Z` → `2026-10-07T13:55:19.668Z`，elapsedSeconds320.671。15实际断言、3PNG/DOM；ok/businessComplete/clientsClosed=true、unknownWrite/recoveryFailed=false。3图/DOM实际SHA、1920×1080、捕获时间均匹配native。

A主账套 `27b2df6d-e1ac-4bfc-93bd-5731ca31f645`，schema `tenant_a214_a214_main_191b73b8ff1101b4`；B隔离账套 `94520bec-1649-43df-9aae-6338a393f62a`，schema `tenant_a214_a214_isolation_279b56497b33c8b6`，身份及环境均精确包含本run。实际合同与现行mainScenario/isolationScenario对齐：A初始化false/期初100/未保存两行焦点Tab删除零服务器写，页面手工启用MANUAL，真实出库20后库存80；旧OPEN页仅改备注PUT409，初始100明细/流水/version保持，重启初始化true/false均拒绝，重复启用不增加时间/版本/日志。B新空schema初始化true，同编码主数据与期初/草稿仍OPEN；真实WAREHOUSE无system.account_set.manage、启用GET/POST403，但有原库存权限，首笔真实出库审核封存FIRST_FORMAL_STOCK，A完整事实保持。B流程由实际断言/清理来源支持，本次没有B页面图，不能把A的3图说成B已视觉验收。

3图已逐张view：`opening-open-100`在A账套显示期初开放、数量100/成本1/金额100；`account-manual-locked`明确手动正式启用、期初永久锁定，锁定时间 `2026-10-07T13:51:18.886321Z`，正式启用/初始化灰色；`stale-opening-remark-rejected`显示同锁定时间、包括备注在内所有期初保存停用，底部明确正常库存单据调整。旧期初行数量100是初始记录，不能读成当前余额100（本次实际出库后余额80由原断言证明）。长物料/备注截断、账套管理页下部超视口，非相关完整页面视觉承诺；期初行“删除”外观不能单由图判定disabled，本次原合同验证保存/备注拒绝而非新增删除动作。

公共初始化clearFalse/clearTrue均409，managedTableCount92、priorLogsUnchanged=true；已确认仅两条public失败日志，final publicLogsRestored.originalRows667/originalFullRowsUnchanged=true并精确删除两自有日志，不是全局清空日志。A9条WRITE_FAILED与B1条WRITE_DENIED的原status/action/actor/account绑定均存在；main-complete/isolation-complete/final三个protectedChecks都equal。

两项cleanup顺序B→A，每项loggedOut/drained/businessRemoved/identitiesClosed/schemaRemoved/ok=true、errors=[]。业务完整行摘要明确包括各自2库存流水+1期初+1余额+1出库行+1出库单+1物料，B4/A12日志；不是prefix宽删。两个controller attempted/ownershipVerified/ownershipRecheckPassed/clientsClosed/requestsDrained/identitiesClosed/removed/otherAccountsUnchanged/sharedAdminUnchanged/ok均true，B registered=drained=closedActors3，A均2，numberedDocuments各1，lifecycleTransitions各2。由本次公开原native按原cleanupFixture路径支持两套自有schema收束，不另造105全库零行或不存在的sourcePinsUnchanged字段。精确并发锁/过账失败回滚/历史零额、反向、预留/TEST及迁移保持仍属原backend覆盖边界。

## A213 独立待修UI事项补充

root已实际查看同图，并按当前生产源码定位toolbar显示复制的batchMessage，而verifyUnknown只更新receipt.message。公开只读观察 `/tmp/a220-r18-new-product-ui-finding-01.json` SHA `b5e687cb310eb09434d784f833701e42d99f16885312966f00a96a5e94354fa3`，绑定原图/DOM及DataListPage.vue、useMasterDataMaintenance.ts来源。本报告采纳其处置：**独立待修产品UI事项，应在最终ERP交付前处理；不是数据重复提交证据，不修改当前冻结运行来源。** 原A213文字一致性限制仍在，不因status0升级为页面文字完全一致。

## A215：盘点/重盘/精确反向与3图已审，正式父绑定已补

原native `verification/a215/3bcb8ee442cd9241/result.json` SHA `34fc0e37e22898ab5f649e8df17c583c0b6c404aeeb38247353008f918da07f6`；run `A215-3bcb8ee442cd9241`，`2026-10-07T13:55:32.297Z` → `2026-10-07T13:59:27.654Z`，elapsed235.357秒。23断言、3PNG/DOM全部原SHA/1920×1080/时间吻合；ok/businessComplete/clientsClosed/sourcePinsUnchanged=true，unknownWrite/recoveryFailed=false。原sourcePins含20项（主脚本/依赖/直接生产源），不在本轮重复全来源审查；主脚本SHA `793b1c71426db5d3ca43a3c1ff5fa71cddf7fe6070b3e980b2add99cbfa3848c`，最终父冻结归属待补。

真实main为PD000001 UUID `c44ffed8-9e6a-4561-adf6-45421083bbec`、mainLoss PK-PD000001 UUID `596d6dc2-7f33-4368-a0bd-8cf7946c3c2b`，归自有account `a9343618-3049-4c74-949b-2bdb6ff5b942`/schema `tenant_a215_a215_main_e6ebaaa287e66e78`。本轮完整断言及直接脚本634—713对应：初始100、旧盘95/差-5，正式出10到90后保存备注仍原基准100，审核409且无子单半写；dirty备注先拒绝重盘、保存后预览零写；新数量空值确认被拒绝，实际填85后重盘baseline90/qty85/diff-5、header version+1、原lineId/库存scope/余额version精确绑定。Count审核只生来源损益草稿，库存和流水完全不变；来源loss数量/商品/仓库受限，备注/成本维护仍保来源，loss审核才扣5至85。

3图已逐张view：fixed-baseline-conflict显示PD000001/95/100/-5、库存已变需重新盘点；recount-empty-new-quantity弹窗显示旧100/95/-5、当前90.0000，新数量确为空且明确不带旧实盘或差额；source-adjustment-blocked为PK-PD000002草稿数量5，显示来源差异固定及需新建盘点，拒绝文字在绿色form-message。图未覆盖填85后或反审终态，不能称这两状态有直接图像；本次这些事实由原实际HTTP/完整行/postedTraces断言证明。长物料编码截断如实保留，不提升为全布局无缺口。

postedTraces10项已独立逐条核：5AUDIT（主出-10→90、主loss-5→85、stale出-2→98、混合gain+5→105、混合loss-5→95）与5REVERSE一一匹配原txn UUID、sourceBillId/sourceLineId、delta符号完全相反；主loss先回90、主出最终回100，另三物料也最终100，原4期初+10过账流水共14。native业务表数量与cleanup.exactRows一致（3盘点4行、1盘盈3盘亏、2其他出库、4物料/余额/期初、31日志、2编号行）。15受控失败记录含12×409、1×400、2×403，涵盖篡改/缺行/FINANCE/有下游/反向后同数量但版本不同，未把反审当删除历史。

单fixture cleanup documentLocksReleased=true/releasedDocumentLockCount1；loggedOut/drained/businessRemoved/identitiesClosed/schemaRemoved/ok=true/errors=[]。controller完整ownership/ownershipRecheck/clients/requests/identities/removed/otherAccounts/sharedAdmin/ok均true，registered=drained=closedActors3；protectedChecks业务完成与final均equal。原controller numberedDocuments=0，而业务明确有两条自有document_number_sequence：这是本脚本自己的exactRows清理，不把控制器计数0说成没有单据或编号。并发/历史/ABSENT/UNKNOWN/预留/事务回滚的完整矩阵仍原backend责任，父尚未终态，不把该child安全替代整批闭合。

## A216：仅选A4、任务数量保护与4图已审，正式父绑定已补

原native `verification/a216/9fe8b38f194f76c2/result.json` SHA `da5a857cf7813f9bfe86b17807bab82df15e8f5e34e2a4992f5e08d4f8117ed1`；run `A216-9fe8b38f194f76c2`，`2026-10-07T13:59:37.477Z` → `2026-10-07T14:02:11.356Z`，153.879秒。10断言、4PNG/DOM全部实际SHA/尺寸1920×1080/时间匹配；ok/businessComplete/clientsClosed/sourcePinsUnchanged=true、unknownWrite/recoveryFailed=false。原sourcePins的main SHA `d6f499ede02756e9624d412d785fbbe489587705228b749e3af853b716763c03`，正式父来源归属待补。

实际只保存领料SOUT000001 UUID `b6040b64-0f9f-4361-b3c8-84adb440fd89` 的一行A4，源任务SCRW000001。AUDIT原txn `41eb9074-08b2-42af-9f20-3c00404bd7c9`、line `db8a429b-73a0-4110-82ed-97f770021df9`、delta-4/onHand96/EXACT；REVERSE `6faf0ccb-7aff-4b35-95c1-743a35ce0490` 同header/line、reversalOf精确指向原txn、delta+4/onHand100/EXACT。B未加库存、未选仍可领10，finalInventory精确A100/B0，业务记录1领料头/1行、4流水=两期初+正反两条，不能因B缺货推测它被补过库存。

关联根任务SCRW000002来自SCJH000001、BOM_CHILD SCRW000003及CGSQ000001两行/总20实际关联；改10→5的API409及完整业务摘要不变留有精确rejectedWriteAudit（SHA `5985bd8017a77a37a9f25844dad7610f9c08fda8ac7d48b1632ce20cf455c6d6`），10.0000等值保存不重建快照，BOM子任务原只读保持；普通无关联SCRW000004真实10→5且两材料需求各5，新建清除旧关联且零写按原断言支持。

4图已逐张view：重开草稿SOUT000001只有1行、本次4/应领10/库存100；审核后印章已审核，同1行本次数量4/“应领数量”栏4/库存96（仅记录页面当时显示，不把该栏代作B剩余来源证明）；根任务图数量10及黄色保护块，列出真实子任务SCRW000003和CGSQ000001第1、2行；普通手工任务图数量/剩余5，两材料应领5，A现100/B0。已审图足以确认相关可见合同；长材料编码名称仍被列宽截断。反审本身无单独截图，库存回100还由原exact trace/finalInventory及普通任务图佐证，不声称额外反审页面已看。

自有account `9a6959a4-e679-4013-9b21-841712be368c`，schema `tenant_a216_a216_main_c9dabf70e37dc3db`。cleanup释放精确1documentLock；loggedOut/drained/businessRemoved/identitiesClosed/schemaRemoved/ok=true、errors=[]。controller ownership/ownershipRecheck/clients/requests/identities/removed/otherAccounts/sharedAdmin/ok均true，registered=drained=closedActors2；business-complete/final保护equal。exactRows数量与businessFacts一致，涵盖4任务7用料快照、1计划、2BOM3行、1申请2行、4编号行和21自有日志；controller numberedDocuments0不覆盖脚本自己的编号行清理。原backend无效输入/重复来源/红冲/tenant/等待锁矩阵仍独立责任，不因本项通过而扩为全部矩阵已在浏览器跑过。

## A217：子结果、4图及部分完工退料守恒已审，正式父绑定已补

本轮原native `verification/a217/ff1cde176f4bd41e/result.json`，SHA `7068cad071872c5b0015aae6bfd3ce674a88f1db0baada953c58cbcb4e47bfbc`；run `A217-ff1cde176f4bd41e`，`2026-10-07T14:02:19.086Z` → `2026-10-07T14:04:49.464Z`，150.378秒。原12断言、4PNG/4DOM均属于本token；逐图view完成，实际SHA、1920×1080尺寸和截图时间已核对。ok/businessComplete/clientsClosed/sourcePinsUnchanged=true，unknownWrite/recoveryFailed=false。native主入口pin为 `774318384eefd5038f0297fcf0ee5d121eb784c4821a18d5e0071c22f96f7ffb`；正式父入口最终绑定见本报告正式父表；source冻结由本次父完整性及closure回执支持。

真实业务证据支持：自有账套原料期初100，SOUT000001领10审核后原料90/净已领10；SCRK000001完工4审核后成品4/已完工4，原料与净已领不变。SCRW000001任务数量10，部分完工来源最低保留4/可退6；真实UI超额6.0001保存409，输入与来源保持可纠正，9个只读可退事实不进入payload，仅追加精确失败审计。SCTL000001草稿2不动账，重开依据保持；审核退2后原料92/净已领8/成品4/已完工4/当前可退4。来源物料、仓库、单价及精确单据/分录UUID保持。

产品入库真实候选响应明确断言taskQty=10、issuedSets=8、completedQty=4、completableQty=4、remainingProductQty=6，任务详情remainingQty=6。‘尚未完成6’与净领支持‘可完成4’分别被HTTP/模型合同证明，不能把两者混写。任务关闭后候选排除；UI退料反审409并提示先反关闭，完整业务行不变及失败审计精确。正式反关闭再由UI反审成功：原料回90、净已领回10、完工4/成品4不变、可退恢复6。EXACT流水4条加期初1条，退料AUDIT +2与REVERSE −2由reversalOf精确关联；这不是把原领料或原完工反审回期初100。

4图可见范围：①部分完工来源弹窗已加载唯一SOUT000001/SCRW000001，任务10/完工4/净领10/最低保留4/可退6，摘要仅行数；②已审核退料2的依据弹窗清楚显示已退2/未退8/净领8/最低保留4/当前可退4；③产品入库来源底部‘可完工合计：4’，当前待选本次0，任务10可见，但右侧列水平裁切，不能声称图上直接显示全部10/8/4/4或剩余6；④已审核SCTL000001保留数量2，明确显示来源已关闭、需先反关闭的提示，该拒绝提示使用绿色消息样式，报告如实记录，不当作成功回执。长fixture编码存在截断。反关闭后反审没有单独新截图，成功来自真实UI请求、原native及精确反向流水，而非第④图。

cleanup记录释放1个精确单据锁；loggedOut/drained/businessRemoved/identitiesClosed/schemaRemoved/ok=true、errors=[]。a217_main controller registered/drained/closedActors均2，lifecycleTransitions=2，ownershipVerified/ownershipRecheckPassed、clientsClosed/requestsDrained/identitiesClosed/removed、otherAccountsUnchanged/sharedAdminUnchanged/ok均true。其numberedDocuments=0不能解读为未建单，原业务精确计数包括seq4及各一组任务、领料、完工、退料，受自有schema完整图保护；业务完成与清理前最终保护一致。后端舍入、重复来源、红字完工、tenant及锁等待矩阵仍是coverageDependencies，不由本4图或此单项扩大承接。

## A218：子结果、4图及任务净未领已审，正式父绑定已补

本轮原native `verification/a218/377f93502dba2c86/result.json`，SHA `5660b1dcf8956b1402844eb900209fc1019719c6d0f3aa09e7df3ee6f9944c5d`；run `A218-377f93502dba2c86`，`2026-10-07T14:04:57.036Z` → `2026-10-07T14:08:24.770Z`，207.734秒。32断言、4PNG/4DOM逐张view、SHA、1920×1080尺寸、token和截图时点已核对。ok/businessComplete/clientsClosed/sourcePinsUnchanged=true，unknownWrite/recoveryFailed=false。16个声明sourcePins中主脚本为 `200897d176127191b24bd618ec33ccb1a62a43a715ceefc983dc7d4475223e6b`，正式父及冻结来源绑定见本报告最终补充。

quantityStates的5个真实状态与实际图一致。按‘任务总需/净已领/净未领/可用库存/缺料’顺序：两任务5+5初始为10/0/10/10/0；两张领料各5审核后10/10/0/0/0且保留零净未领行；第一退料2审核后10/8/2/2/0；其反审核恢复10/10/0/0/0；再退2并由第三任务实际领2后12/10/2/0/2。第三任务需求本身为2且已净领2，原第一任务仍净领3/净未领2，不能把当前总净领10等同原两任务都已领完。相同物料/发料仓库汇总库存只比较一次；库存未预留或分配给某任务。

业务完整事实为3个任务、3张领料、2张退料（第一反审后DRAFT、第二AUDITED），6条EXACT过账流水加期初1条；第一退料AUDIT +2/REVERSE −2同单据/分录且reversalOf精确相连。最终原料可用及现存均0，0完工/0生产计划。每个汇总响应保留精确groupId、冻结用料UUID和来源任务映射。12个readonlyChecks覆盖20表及账套注册行，前后SHA均相同；business-complete/final保护均equal=true。

逐图观察：①TASK模式已加载一行10/10/0/0/0、齐套、‘2个任务/2条’，页脚共1条；②同一行10/8/2/2/0及齐套；③需求来源弹窗第一/共2页、每页1条，SCRW000001用料行1显示5/3/2，明确‘下表不分配库存或缺料数量’，无库存/缺料列，完整fixture名称在弹窗换行可读；④总需12/净领10/净未领2/库存0/缺2、红色缺料、‘3个任务/3条’。主列表长fixture编码/名称以省略号截断；四图均为1920宽，不声称窄屏验收。来源第二页、退料反审后的刷新、错误与迟到响应无单独截图，由本轮执行断言/响应及行保护证明，不能算作另外可见图。

直接核对源739—889：真实来源弹窗将pageSize改为1、逐页核不同冻结UUID和任务/行号，3项需求与汇总相等；只看缺料排除零缺料行并可恢复。错误场景仅对GET注入受控503并要求旧行/来源按钮消失；关键词空态、显式PLAN空态均无旧TASK列。慢响应场景先读取并保留真实TASK响应，切换到新PLAN并等完整空响应，再释放旧TASK，要求PLAN仍选中且旧行/列不出现；随后恢复TASK最新事实。此为受控只读竞态，不是自然网络事故；默认API PLAN兼容由同账套无计划的空结果证明，不扩大到所有PLAN聚合矩阵。

cleanup documentLocksReleased=true/releasedDocumentLockCount=0（没有声称本轮释放了非零锁），loggedOut/drained/businessRemoved/identitiesClosed/schemaRemoved/ok=true、errors=[]。controller a218_main registered/drained/closedActors均2、lifecycleTransitions=2，ownershipVerified/ownershipRecheckPassed、clientsClosed/requestsDrained、identitiesClosed/removed、otherAccountsUnchanged/sharedAdminUnchanged/ok均true；numberedDocuments=0另由自身精确seq3图处理。后端舍入、来源生命周期、冻结/BOM/仓库有效性、tenant/permission及PLAN矩阵仍属coverageDependencies，未由这4图扩充结论。

## A219：子结果、4图及采购退货补货已审，正式父绑定已补

本轮原native `verification/a219/f507cb29ac940446/result.json`，SHA `fa5c3976c5541c82b215cabbe25bd2f6a424cb2f8cec01389c7c82b06fa24b16`；run `A219-f507cb29ac940446`，`2026-10-07T14:08:33.320Z` → `2026-10-07T14:15:54.263Z`，440.943秒。34断言、4PNG/4DOM逐张view、SHA、1920×1080尺寸/token/时点已核对；ok/businessComplete/clientsClosed/sourcePinsUnchanged=true，unknownWrite/recoveryFailed=false。主脚本声明pin `9533c681d68c0ed74f71ac227d644e9352f176952e2f15e1f7f2de010e0542de`，正式父最终绑定已在下表补齐。

原订单CGDD000001数量100→入库100后毛/净100、可补0；退10草稿既不减库存也不释放额度。CGTH000001审核后库存90、毛100/退10/净90/可补10，实际采购入库选源只列原订单原行额度10，补10草稿不占额度，审核并重开后仍对应同一UUID来源。补入后毛110/退10/净100/可补0、库存100。此时UI退货反审409、保留单据与输入，只追加一条精确WRITE_FAILED审计；业务其他完整行不变。先反审补货入库使库存90/可补10，再反审退货使库存100/毛100/退0/净100/可补0，两组反向流水的reversalOf分别对应准确原单/原行。

第二独立来源CGDD000002/CGRK000003/CGTH000002真实入100退10后才构造历史待复核状态。controlledLegacyFixture明确realMigration=false；锁内完整CAS仅清空purchase_return.replenishment_basis并改回purchase_order_line.received_qty及purchase_order.in_status旧毛量缓存，库存、应付、来源、版本和时间不改。此时毛100/退10/净90，但receivedQty缓存100/可补0/待复核10；确认前不自动释放额度。实际预览和取消无写请求、14表/账套/已有编辑锁保持；填理由后真实POST精确expectedVersion、snapshotToken、reason，版本仅+1，订单净履约缓存改为90/可补10/待复核0，仅增加精确复核日志，不重复库存或应付。一个预先设计的已确认成功请求重放使用同版本/token/理由，全部业务行和锁完全不变；这是明确幂等场景，不是未知写入重试。两级来源真实跳转核入库行与原订单行，sourceTrace精确active行=true。

4图可见范围：①实际选源弹窗当前CGDD000001、订单数量100/净入库90/可继续10/累计100/已审退10/实际净90/历史待核0，页脚仅1条；表横向已滚动，原行身份左侧列未全部可见，由响应UUID另证。②CGTH000001已审核/数量10，绿色提示‘原采购订单可入库额度不足；已补货时请先反审核补货入库单’，这是拒绝而非成功。③历史预览CGTH000002显示来源CGRK000003/#1及原单CGDD000002/#1，退10/恢复10/当前0/复核后10、历史待核，复核理由未填；无理由确认禁用由本轮DOM断言证明，按钮外观本身不足判断可用性。④已复核只读记录显示当前可入10、精确复核人/时间/本轮理由，两级来源可见、只有关闭操作。长fixture编码在主表被截断，横向右端部分金额列未入画；弹窗内关键记录完整。原单反向操作完成和幂等POST没有单独新截图，以native/流水/完整行保护证明；无移动端图。

迟到保护实际记录realBackendRead=true/releasedAfterSwitch=true/cancelledAfterClose=false。直接核源1014—1068：先保留第二退货真实preview完整200响应，再关闭弹窗并从正式列表换到第一退货，释放旧响应后新单仍‘已撤回恢复额度’，无旧复核记录/弹窗；期间写请求仅精确自有单据锁acquire、14表及账套不变。不能把本次结果说成浏览器取消了旧响应，实际为释放后的防串单。

最终2订单/3入库/2退货、7库存流水/7应付、0期初，两个来源链同一物料合计库存190、应付净额1900；不是全部库存回零。21个readonlyChecks均equal=true，业务完成/final保护均一致。cleanup释放5个精确单据锁，loggedOut/drained/businessRemoved/identitiesClosed/schemaRemoved/ok=true、errors=[]。controller a219_main registered/drained/closedActors均2、lifecycleTransitions=2，ownershipVerified/ownershipRecheckPassed、clientsClosed/requestsDrained、identitiesClosed/removed、otherAccountsUnchanged/sharedAdminUnchanged/ok均true；numberedDocuments=0由本脚本seq3精确图另管。实际迁移V129→V130、超入、红字、多订单/重复物料、生命周期/并发、tenant/permission矩阵仍属后端依赖，不由本次受控历史模拟替代。

## 正式父绑定与最终接受边界

marker：`A220_R18_PRIOR_NINE_ACTUAL_ACCEPTED`

正式父 `verification/a220-r18/selected-02/parent-result.json` SHA `4e9acba61359c535e9248949fa5609c06dc65ceda527c0fb0d49e1b8a0124849`；run `483d502bf56b4b3b8a4c3f5843c7de66`，`2026-10-07T13:42:13.001Z` → `2026-10-07T14:26:25.407Z`。正式resultTier=`full-selected-10-de1a348fbb946d45`，selected原有序10、continueOnFailure=false，10执行、9成功、最后A220岗位失败、skipped=0；这不是新完整full。closure wrapper终态exit1、实际2655.841301秒。

新 `verification/a220-r18/selected-02/closure-review-03.json` SHA `cad1df630bc448233f9f19a6612e903c757e61a9e84085eda5c428d2eb71a447`，精确绑定同父SHA与受测HEAD `9c3059f8d62f58eb6c421dbc1f632fe5c07293e8`。parentSafe/priorNineChildrenClosed/sourcePinsUnchanged/parentPIDAbsent/canonicalLockAbsent=true；parentTenChecks十项全true，父executionIntegrity.complete/strictClean=true。原close02未执行（originalCloseWrapperExecuted=false），新03原allPassed/selectedGatePassed/childClosureProven/roleClosureProven/safeToContinue=false，本报告不覆盖这些值，也不把父清理成功当A220角色成功。

逐一从正式父取原entry，和此前已审唯一native实际字节作只读核对：9项script与原选择次序相等，status0/ok=true、stderrTail空、sharedStateInvariantError=null；native原SHA与closure一致、child起止均包含在对应entry内。9份invocationEvidence全部绑定同父run和精确脚本、available/sealed=true、partial=false，Docker intent=completed且pending0，spawn pending0。本次只读公开sealed摘要；没有读取私有ledger，也没有用调用数替代业务或图片审查。

stdout绑定层级如实区分：A211—213的4000字符父尾与各原native文件末4000字符逐字相等，包含本轮generatedAt和清理末尾，未声称父尾含整个native。A214—215完整summary逐字段匹配ok/断言数/截图有序数组/清理摘要及唯一durableResultPath。A216—219父summary只输出固定canonical resultPath，因此本报告不采用这些可能恢复旧baseline的固定JSON；通过唯一token截图全数组、断言数/完整清理摘要、child时间及本轮独立durable原文件绑定。直接源各finally是同一resultBytes写unique durable（wx）及canonical后打印该summary；所以本轮唯一native得到原执行证据支持，不重建结果。

| 项 | 精确脚本 | entry起止UTC | child起止UTC | 绑定方式 |
|---|---|---|---|---|
| A211 | `scripts/a211-product-master-usability-regression.mjs` | `2026-10-07T13:43:14.881Z` → `2026-10-07T13:45:23.598Z` | `2026-10-07T13:43:16.851Z` → `2026-10-07T13:45:16.532Z` | native原文件末4000字符逐字相等 |
| A212 | `scripts/a212-product-attachments-regression.mjs` | `2026-10-07T13:45:23.940Z` → `2026-10-07T13:47:25.893Z` | `2026-10-07T13:45:25.869Z` → `2026-10-07T13:47:20.799Z` | native原文件末4000字符逐字相等 |
| A213 | `scripts/a213-master-batch-name-import-regression.mjs` | `2026-10-07T13:47:26.239Z` → `2026-10-07T13:49:56.685Z` | `2026-10-07T13:47:28.159Z` → `2026-10-07T13:49:51.109Z` | native原文件末4000字符逐字相等 |
| A214 | `scripts/a214-opening-activation-regression.mjs` | `2026-10-07T13:49:57.028Z` → `2026-10-07T13:55:29.866Z` | `2026-10-07T13:49:58.997Z` → `2026-10-07T13:55:19.668Z` | 完整summary + durableResultPath |
| A215 | `scripts/a215-stock-count-baseline-regression.mjs` | `2026-10-07T13:55:30.200Z` → `2026-10-07T13:59:34.978Z` | `2026-10-07T13:55:32.297Z` → `2026-10-07T13:59:27.654Z` | 完整summary + durableResultPath |
| A216 | `scripts/a216-selective-issue-task-quantity-regression.mjs` | `2026-10-07T13:59:35.337Z` → `2026-10-07T14:02:16.552Z` | `2026-10-07T13:59:37.477Z` → `2026-10-07T14:02:11.356Z` | 完整summary + 唯一截图token/同态持久result |
| A217 | `scripts/a217-partial-completion-material-return-regression.mjs` | `2026-10-07T14:02:16.912Z` → `2026-10-07T14:04:54.574Z` | `2026-10-07T14:02:19.086Z` → `2026-10-07T14:04:49.464Z` | 完整summary + 唯一截图token/同态持久result |
| A218 | `scripts/a218-task-net-material-demand-regression.mjs` | `2026-10-07T14:04:54.926Z` → `2026-10-07T14:08:30.797Z` | `2026-10-07T14:04:57.036Z` → `2026-10-07T14:08:24.770Z` | 完整summary + 唯一截图token/同态持久result |
| A219 | `scripts/a219-purchase-return-replenishment-regression.mjs` | `2026-10-07T14:08:31.155Z` → `2026-10-07T14:16:01.758Z` | `2026-10-07T14:08:33.320Z` → `2026-10-07T14:15:54.263Z` | 完整summary + 唯一截图token/同态持久result |

| 项 | 原stdoutTail SHA256 | sealed invocation SHA256 | Docker completed/pending |
|---|---|---|---|
| A211 | `5ddd1e937a8b48660e41bc692253440ede2da1d857b5d84ce778bfa87bb4679d` | `728e8da322314f977065439b2a3ca3f1e893d69f75017cedea806169509f4a7a` | 112/0 |
| A212 | `2243d06cdb03df4edcc0bed9a0630ae0f315a80115919f49689c83ec39650397` | `c0581488b721de9eca0a624795448314cf36d6ab1d49edfb40f7b0c07cdd64cd` | 123/0 |
| A213 | `903b73ad27bf039a6979b35a36ddde2310417e64e805f70affb7aa050473bc41` | `8668fef12bbc40ce966cff32e9e69a5836be3f4be4f365ead8ab7fa9a9c9ebbf` | 158/0 |
| A214 | `44365627064a47448afefa402c21e4f18b05533bb9b64ff6bd6e417118f35308` | `d8d72bed688f99aa4d9953bdece27ce47522d70b85c8269df51acb1288160a29` | 405/0 |
| A215 | `b02bd8e62af8e5ef5b0bc40de5328b5d7fe9458e6c7ae3aecb9b12ca031d98aa` | `a7a850b6250c4029e64cb93482be40935767261edb1795cf6eb44f25c8cf1efc` | 292/0 |
| A216 | `2b81b5187529766df4b8c8c82b186fadeafc7af64b3e00a7c9fdd984a3055eae` | `4eb4662e5c7dabff9c2a2d861c9620464f655a75f9283786f0470769a29b6183` | 185/0 |
| A217 | `5d52d4c857238e0560d80fcfdfe07ed395d1ec92a0fc5e396b82cbbe0aeaa73b` | `acb02c90be256a3a75763af49db905c0138332a8a235658243118d2395117605` | 183/0 |
| A218 | `f019522b67e44b2b591269c72ce08b2d17941e25cab5b343764e657b3523bb0a` | `0cb5d0f2b635294e6878ec71a280a84adddbdc603a8ee9d79316d1a7247a9475` | 247/0 |
| A219 | `af1a7c3d4ee5ccae53756ab468e85c747e1e8be4d04b2d5bf80ac885784cacab` | `71d92fac760b9f40fd0a612a54d70901a25cd15ca6946d50c4d0790ef54d35f9` | 523/0 |

前9个唯一native和56张原PNG/DOM及原文件的业务、可见内容、来源与清理核对已完成，明细及各自证据限制仍以上述逐项文字为准；没有新的前9合同接受阻断。A213已明确发现的汇总消息与成功行回执不一致仍待独立产品UI修复，不纳入‘文字一致性通过’或‘所有产品成熟’。本报告不接受A220岗位结果、不关闭原A210剩余责任、不抹去四次full FAIL、不把跨run覆盖称一次full全部通过，不新增第五full或MAIN12权限。

用户最新边界已记录：后台不抢窗口；A220完成后整个Goal暂停；A221及新A213-R1都不启动。该后续暂停条件不是本报告宣称A220当前已完成，也不授权在此只读审查中启动任何任务。本报告仅供root保全本次独立失败检查点及必要A220失败处理时引用前9证据。

## 已审文件SHA清单

以下各路径均相对仓库，实际从本轮native数组引用读取并重新计算。PNG对应同名DOM的实际SHA也已核对；截图有序顺序保持native。样本/下载同字节属于不同操作记录，不以重复SHA虚增唯一内容类型。

### a211 artifacts

| 路径 | SHA256 |
|---|---|
| `verification/a211/4f612e0883aed6d9/create-reference-price-boundary.png` | `659563769036db1c2a6987be170118794cf432056a2e502e31e24a03be8cff53` |
| `verification/a211/4f612e0883aed6d9/create-reference-price-boundary-dom.txt` | `058ed44578c3bd277e7e6b3f5030ace5971fde321f8b4623e566e2c567c018cb` |
| `verification/a211/4f612e0883aed6d9/reference-prices-six-decimals.png` | `205bf460a0371689a5cdce2038475b660078705745f846d8a625a72b36031d3f` |
| `verification/a211/4f612e0883aed6d9/reference-prices-six-decimals-dom.txt` | `1aec1751d428d8b0d38392de6d3878d52e54b448df7364d32bb61d68e47e6163` |
| `verification/a211/4f612e0883aed6d9/reference-prices-boundary.png` | `7f6ccebd05caa1eb926f103fa240e95def55445002ec9beb1be27b310a3bed6a` |
| `verification/a211/4f612e0883aed6d9/reference-prices-boundary-dom.txt` | `6d6812110ecddb5723c36f71ce41060eb8a4054b9053b60b7a3ee7eb4107ba1c` |
| `verification/a211/4f612e0883aed6d9/warehouse-alert-settings.png` | `371089f72152afaed55a9e1c9d5b960b0cb12b297f5b0273b36ff8acf7f6dab1` |
| `verification/a211/4f612e0883aed6d9/warehouse-alert-settings-dom.txt` | `f96569a20fcb4949618b33f09a97e04f5f66e3ee3742fd6d20e58c5d4357e77e` |
| `verification/a211/4f612e0883aed6d9/warehouse-alert-result.png` | `2034662d62d68cbaebd37944be32132838695b8b96b6312a54d5e3ffcf5b2c86` |
| `verification/a211/4f612e0883aed6d9/warehouse-alert-result-dom.txt` | `f99e0a0067acbc8fe8ea42e054be0de69cf3df429582e47fd2822f5359f79e15` |
| `verification/a211/4f612e0883aed6d9/warehouse-alert-readonly.png` | `2cfb6b99972abe4bdd0840b4295abb767b5c78cb598f46e5229bdd848b7dfff4` |
| `verification/a211/4f612e0883aed6d9/warehouse-alert-readonly-dom.txt` | `640fba162ec0280a4269300512e25bde42df2c9635c18485f5708aafa6bdc9e5` |
| `verification/a211/4f612e0883aed6d9/products-filtered-all.csv` | `8396b05c8d01a69dee26678ae11f28be3c886c0bbebc29a4790e16bc81f5bdb5` |
| `verification/a211/4f612e0883aed6d9/product-columns-and-csv.png` | `1c7401ea47b43b4db570c070b435a9c71d0e353044237c8853455a42bff0bbf5` |
| `verification/a211/4f612e0883aed6d9/product-columns-and-csv-dom.txt` | `640d78fa1f7c086db6216da77e22837b57154c8e7ff72a7fa2cf589e3be70877` |
| `verification/a211/4f612e0883aed6d9/products-empty.csv` | `371920ad79fecde65d085b7179d94e994c71142560e7929a3326a51dfd204b30` |
| `verification/a211/4f612e0883aed6d9/products-filtered-sorted.csv` | `3d903fb9d54d642712dc427b59e6aa9b814cc68ee131a18c9dde280f82f22053` |

### a212 artifacts

| 路径 | SHA256 |
|---|---|
| `verification/a212/78083e6b27a557eb/saved-reopened-pdf-png-jpeg.png` | `8073e12adaa0a4e5b2f2da94503ed463080ecc98be6c8509b1490acf3b90f165` |
| `verification/a212/78083e6b27a557eb/saved-reopened-pdf-png-jpeg-dom.txt` | `9f31e75f3803a9fee9ea0f9320ce93debb93bb68dcdc9ea11296b1155c72345f` |
| `verification/a212/78083e6b27a557eb/pdf-canvas-page-1.png` | `9456733636f4c271e7a8deb14d6e8f8de76cab313529606909439d27d282430b` |
| `verification/a212/78083e6b27a557eb/pdf-canvas-page-1-dom.txt` | `9d0e6975a48c63ebd48f9f52ce553ad6267bb0fdd769b6eb0509c2695a1767d2` |
| `verification/a212/78083e6b27a557eb/pdf-canvas-page-1-page-2.png` | `e168189f2bef7af24e0c6c576cd6703b330cd08ce5929f5b502358f889bad848` |
| `verification/a212/78083e6b27a557eb/pdf-canvas-page-1-page-2-dom.txt` | `e8bff3f16a5ddc5594ed51a2b5d0fde9cf9dc95f8d0a1b17d0a04701bdbd6ab0` |
| `verification/a212/78083e6b27a557eb/pdf-canvas-page-1-reopened.png` | `9456733636f4c271e7a8deb14d6e8f8de76cab313529606909439d27d282430b` |
| `verification/a212/78083e6b27a557eb/pdf-canvas-page-1-reopened-dom.txt` | `9d0e6975a48c63ebd48f9f52ce553ad6267bb0fdd769b6eb0509c2695a1767d2` |
| `verification/a212/78083e6b27a557eb/png-decoded-preview.png` | `0d0a81f6d2d691c749f560975034ac0f21016e08acdc7bc5e1b20169b846c6f7` |
| `verification/a212/78083e6b27a557eb/png-decoded-preview-dom.txt` | `b266d9aa518aa608e969980784c57396869cfe5b44a5567dc43f13e5f258f364` |
| `verification/a212/78083e6b27a557eb/jpeg-decoded-preview.png` | `07a6411d5a127bb448b1f8ef29b07e86c580d3ec5fc658658ec793133bfec027` |
| `verification/a212/78083e6b27a557eb/jpeg-decoded-preview-dom.txt` | `bafb842b531bf09f50494c4154f0c8d211469c2b5fccb5c0df8c7a4d1cf7daa1` |
| `verification/a212/78083e6b27a557eb/readonly-image-preview.png` | `fb65af8771654ccfe92d36908175158a5acf1526c63e12d96f2fbcdf485d3311` |
| `verification/a212/78083e6b27a557eb/readonly-image-preview-dom.txt` | `3a9024ff8790c3bf6cc1ef1521f4d69987b0c989e5bc10cd77a4aff17945a6b7` |
| `verification/a212/78083e6b27a557eb/readonly-attachments.png` | `ff0ea542c3585e75e701f225d1bc5293a4f5d4f650996458d6e8dd2afbe4f1f9` |
| `verification/a212/78083e6b27a557eb/readonly-attachments-dom.txt` | `42b84f497016c4754b962bf09a566aa8e6301b6d11cbb78cdc000160792f0bca` |
| `verification/a212/78083e6b27a557eb/pdf-replacement-page-1.png` | `06fbe2fd0df2d26c0e2c2f0fe4a60dd29d25684589bc67eccb7f269d3a322e97` |
| `verification/a212/78083e6b27a557eb/pdf-replacement-page-1-dom.txt` | `d516115751491b1b9c03b0ddfae7aace1e7c0a4ed4f7aa308b0772c8a746d986` |
| `verification/a212/78083e6b27a557eb/pdf-replacement-page-1-reopened.png` | `06fbe2fd0df2d26c0e2c2f0fe4a60dd29d25684589bc67eccb7f269d3a322e97` |
| `verification/a212/78083e6b27a557eb/pdf-replacement-page-1-reopened-dom.txt` | `d516115751491b1b9c03b0ddfae7aace1e7c0a4ed4f7aa308b0772c8a746d986` |
| `verification/a212/78083e6b27a557eb/replace-and-remove-one-image.png` | `b339e6eb81851ca67f85bdb5277b086f913f6bca0b0a40539993aaa384d26046` |
| `verification/a212/78083e6b27a557eb/replace-and-remove-one-image-dom.txt` | `8f06293ec27901372b1624856bae53a882c1ea90da57d1f9e03272a181069fbe` |
| `verification/a212/78083e6b27a557eb/copy-clears-attachments.png` | `b7704de8b1d844addf11547248c2230c78453c5b3e505b95e1b401c84b23983d` |
| `verification/a212/78083e6b27a557eb/copy-clears-attachments-dom.txt` | `3118164d344c43492d773bd00bb473cb5515c3415400db6aa90fa088d101a016` |
| `verification/a212/78083e6b27a557eb/native-reader-error-preserves-files.png` | `92e937173627b338fe21217b8ccb34b54559a71970f443411e7e6e23657aad93` |
| `verification/a212/78083e6b27a557eb/native-reader-error-preserves-files-dom.txt` | `100cbfa775c3e7c060df32a22e1b023af85bef7222ad349654b330f5730f3dc7` |
| `verification/a212/78083e6b27a557eb/late-reader-does-not-cross-record.png` | `e6e015a2cced1aa4749b963903d8ee6511933cc7a72ddca64090a1cd6589d568` |
| `verification/a212/78083e6b27a557eb/late-reader-does-not-cross-record-dom.txt` | `426431b96cc15618131d130f7e095b7bd6e824dda8a1faa85ee7b95304c7fa39` |
| `verification/a212/78083e6b27a557eb/legacy-unavailable-no-fake-download.png` | `ffd947b663877c41c0e87d8b2ec988b4486038e6305c7db3aeb21955ab88e09c` |
| `verification/a212/78083e6b27a557eb/legacy-unavailable-no-fake-download-dom.txt` | `426431b96cc15618131d130f7e095b7bd6e824dda8a1faa85ee7b95304c7fa39` |

### a212 downloads

| 路径 | SHA256 |
|---|---|
| `verification/a212/78083e6b27a557eb/download-original-drawing.pdf` | `962b0847bbe666641e31ae31d01e72dfbe7df9b416cda3060204b6363f812129` |
| `verification/a212/78083e6b27a557eb/download-original-png.png` | `dc4e8cb8922d30a6ac49fcfd4a941193d137bc6be84c595a4b2202b85716a8d5` |
| `verification/a212/78083e6b27a557eb/download-original-jpeg.jpeg` | `dbb3195bf8111f7361bef659237cf87fd9c940e6f81a25cd0a7a6c891f25c817` |
| `verification/a212/78083e6b27a557eb/download-readonly-drawing.pdf` | `962b0847bbe666641e31ae31d01e72dfbe7df9b416cda3060204b6363f812129` |
| `verification/a212/78083e6b27a557eb/download-replacement-drawing.pdf` | `e3ac9a7cee10bf5cb2b7d254cf299e25205a2157448514e767d156b24fed6b79` |
| `verification/a212/78083e6b27a557eb/download-remaining-image.jpeg` | `dbb3195bf8111f7361bef659237cf87fd9c940e6f81a25cd0a7a6c891f25c817` |

### a212 samples

| 路径 | SHA256 |
|---|---|
| `verification/a212/78083e6b27a557eb/sample-pdf.pdf` | `962b0847bbe666641e31ae31d01e72dfbe7df9b416cda3060204b6363f812129` |
| `verification/a212/78083e6b27a557eb/sample-replacement.pdf` | `e3ac9a7cee10bf5cb2b7d254cf299e25205a2157448514e767d156b24fed6b79` |
| `verification/a212/78083e6b27a557eb/sample-png.png` | `dc4e8cb8922d30a6ac49fcfd4a941193d137bc6be84c595a4b2202b85716a8d5` |
| `verification/a212/78083e6b27a557eb/sample-jpeg.jpeg` | `dbb3195bf8111f7361bef659237cf87fd9c940e6f81a25cd0a7a6c891f25c817` |

当前直接源码SHA（只读字节，最终受测归属仍待父绑定）：
- `scripts/a211-product-master-usability-regression.mjs` `3f4e526afafb777ab6dcf87accb7467798c5bc53dc13f1cb9103bfa2e64ca7de`
- `scripts/a212-product-attachments-regression.mjs` `70112d48e415fdf5f215ce05851b31ea3971c4520888996530928016c7efb6f8`

### a213 artifacts

| 路径 | SHA256 |
|---|---|
| `verification/a213/4322478ece77d477/batch-200-two-failures.png` | `e17c10dba3b26c2a5586ba06d2d9362dfca799edbfa0f3bdc39ac0e0e9a3986c` |
| `verification/a213/4322478ece77d477/batch-200-two-failures-dom.txt` | `72ab2cba6c0bdd13bfe7ee5e0b2ec72efa93590057759a99d694d9437dc690e5` |
| `verification/a213/4322478ece77d477/retry-only-failed-retains-200-results.png` | `27bdbfa1e17f0fd80b7c5253acb7bc385c3c1981c15336782df7e374e678d4f4` |
| `verification/a213/4322478ece77d477/retry-only-failed-retains-200-results-dom.txt` | `394958a38f35a7ff1008084cf9f4ef9a996d3b9ae7f06bc61418eea6dd061b82` |
| `verification/a213/4322478ece77d477/context-stop-and-continue-pending.png` | `7e02168839a7c31b12250fc97d6c519539de4fff23f6391e1584c538d33a66d1` |
| `verification/a213/4322478ece77d477/context-stop-and-continue-pending-dom.txt` | `896c82015f6d0a1dba3a2a3478134f5a88a792d912339282c8f1a434d9465d48` |
| `verification/a213/4322478ece77d477/same-state-no-request.png` | `8d85f264bbce040292bd2a5ae24a932fe0da2f3df3d7eed72b88b94c68555ddd` |
| `verification/a213/4322478ece77d477/same-state-no-request-dom.txt` | `0842d327d706f97936cbf31a772ae8986481358a155eac4fd1e24983a8358c28` |
| `verification/a213/4322478ece77d477/committed-response-lost-pauses-batch.png` | `f432ee13f34dae2ba23f549e555ec1469f61f772e0c03c8528161b24b3224872` |
| `verification/a213/4322478ece77d477/committed-response-lost-pauses-batch-dom.txt` | `d019a32afc96efec61a8a511c88f6d410ebff1393c5c542661670d8d8b6dcb81` |
| `verification/a213/4322478ece77d477/lost-response-readonly-confirmed.png` | `d0bcdfd97ef65a0500bc59016025ccb39e03071a77ae17c7b186874212213d2f` |
| `verification/a213/4322478ece77d477/lost-response-readonly-confirmed-dom.txt` | `5eba4ba59aa8fc0c1e723e21b9a0a02f671950f7c3c4221c2865a416b865bbc9` |
| `verification/a213/4322478ece77d477/old-state-does-not-authorize-retry.png` | `ce4a8b895eb73883a5f905b5ba45f1ed1211db03a32975c71999d66e8d2655d9` |
| `verification/a213/4322478ece77d477/old-state-does-not-authorize-retry-dom.txt` | `c0f1ff13a7cc1ad7a3432fd78909f066756db99999d31bb451b06e8a21907f4d` |
| `verification/a213/4322478ece77d477/A213-4322478ece77d477-invalid-names.xlsx` | `0bf484904a0d5e891dd943527d95663d16d780f0c3817c0e3ac169e96ceba32c` |
| `verification/a213/4322478ece77d477/name-import-exact-errors.png` | `e95fd7beae5cd55234f3a269ac1848ed5cde3ebd4fadc27258e441519c72c8de` |
| `verification/a213/4322478ece77d477/name-import-exact-errors-dom.txt` | `47d8f176d435cd5a363e795649e64c8a6a8268ae951e8e3b42f7c0fccce775c1` |
| `verification/a213/4322478ece77d477/A213-4322478ece77d477-valid-names.xlsx` | `1039c3499922c977103b5227236aea44598916924281f0ecf8502198584f5626` |
| `verification/a213/4322478ece77d477/name-import-valid-preview-zero-write.png` | `bf7f707f027df897f6491212ab70744e29da7667139335d1e941f435af091ed3` |
| `verification/a213/4322478ece77d477/name-import-valid-preview-zero-write-dom.txt` | `d5006213992aaf80b75ca45c5786adbbf255d20292f5a9a858c2a6a4d19b5d09` |
| `verification/a213/4322478ece77d477/name-import-committed-drafts.png` | `cb0ed6eb1a1d604cba6e323e1d26d3b55e305a9640f8bf1842520367d3003564` |
| `verification/a213/4322478ece77d477/name-import-committed-drafts-dom.txt` | `25bf638a76247484e56c382a9de2f9ad91fd2214100b40143203343ef019cdf1` |
| `verification/a213/4322478ece77d477/A213-4322478ece77d477-product-candidate.xlsx` | `5edbc37a6004a2ece0edbfb1521a09795e1cd1c19b95c12c4f58d0fc310bc87b` |
| `verification/a213/4322478ece77d477/draft-name-is-not-product-candidate.png` | `d2e5b89aa058d2caa103418858e2d71841828d6b8b7d0100ce1e7cbd01eceda5` |
| `verification/a213/4322478ece77d477/draft-name-is-not-product-candidate-dom.txt` | `0fab8f960e522284f3f4f6f7bf422350dcb1d9b7c7465b25eb2e8d134203ca08` |
| `verification/a213/4322478ece77d477/audited-name-valid-product-preview.png` | `978ea24e395cce88c35719e953f93157717ef111a3c7559e0cb65502f6b81222` |
| `verification/a213/4322478ece77d477/audited-name-valid-product-preview-dom.txt` | `6cc2ebcf4a8d1cfcd59c80a27a311d8ea11676c24fe013d1f47f1fbf78df7e81` |

### a213 downloads

| 路径 | SHA256 |
|---|---|
| `verification/a213/4322478ece77d477/product-name-template.xlsx` | `3ba4488944c234654208c312a2a955919387bd812bfc4869d0044f2b6d2a15a4` |
| `verification/a213/4322478ece77d477/name-errors.xlsx` | `005e132a44136c8fc529ea435ba72cc5be9b9a129b01a681ddfbcb535c039b2c` |

当前源码 `scripts/a213-master-batch-name-import-regression.mjs` SHA `d7ff7f10b142149b80e0acc28738c789f426c6a974e084197b0af66837107cd2`；受测归属正式父绑定已补。

### a214 artifacts

| 路径 | SHA256 |
|---|---|
| `verification/a214/f39c1367587f7ce2/opening-open-100.png` | `3421b9d23ef132fe1d59ee5b2f6a63ab5d44926902b8b7f362afdd9bec13be36` |
| `verification/a214/f39c1367587f7ce2/opening-open-100-dom.txt` | `2815fb061bb8cbc5268c22bdd9aa32a8542eb8df544d988e7084461f64c1ad37` |
| `verification/a214/f39c1367587f7ce2/account-manual-locked.png` | `f448f0934a5cf2f7a5fd52831fd99da7583e49b816c5a37609f1062e407224ae` |
| `verification/a214/f39c1367587f7ce2/account-manual-locked-dom.txt` | `a8c43268ca7c2d87da60ce1aedd74ec9c088719cbf721cafce798e18ba2ce38c` |
| `verification/a214/f39c1367587f7ce2/stale-opening-remark-rejected.png` | `2ea52724012a9fc0e5e9b3d0e64a9020dfc7dd57d7e84ea7730039f9dabd2f7e` |
| `verification/a214/f39c1367587f7ce2/stale-opening-remark-rejected-dom.txt` | `6d83005a929eb647c95e43cd60ec39952639dc48c1771914a2a651299f67e4ec` |

当前源码 `scripts/a214-opening-activation-regression.mjs` SHA `a120407c3c56f6f1eb3ec39239de2484996a8640cebbf072f14892cfaf8da241`；受测归属正式父绑定已补。

### a215 artifacts

| 路径 | SHA256 |
|---|---|
| `verification/a215/3bcb8ee442cd9241/fixed-baseline-conflict.png` | `f2d96f95ced1f3ac1b5c5f126e94671dda5f5c2945a54552cc125b9a352fcc94` |
| `verification/a215/3bcb8ee442cd9241/fixed-baseline-conflict-dom.txt` | `94d6a2767359b8d94d874ebe1e0fbcedbfeaa8ef0471c56e95e61eee61cb8f87` |
| `verification/a215/3bcb8ee442cd9241/recount-empty-new-quantity.png` | `a62e4f024e1e726569fd5aa089c25d119c8ee6efe4bd266ea90cdcbc8b20217d` |
| `verification/a215/3bcb8ee442cd9241/recount-empty-new-quantity-dom.txt` | `89f0a678dabca02fdb81485b1431fba3c8d6e849310b06261de45757251f195e` |
| `verification/a215/3bcb8ee442cd9241/source-adjustment-blocked.png` | `19ddc70fd440de1302072bc8334a958149b9223ad60311ece5737505e8c9c850` |
| `verification/a215/3bcb8ee442cd9241/source-adjustment-blocked-dom.txt` | `22152b66437f22c6a7931c94e6495264c0a2601ae0a520cc8124a6d8a57fc00d` |

### a216 artifacts

| 路径 | SHA256 |
|---|---|
| `verification/a216/9fe8b38f194f76c2/selected-A4-reopened.png` | `73e23fde44365821fafc29fb813be6cd43d43a28633fed7b981f29bcf6ad70a3` |
| `verification/a216/9fe8b38f194f76c2/selected-A4-reopened-dom.txt` | `c1fbb964ba7eda1df4d1175a99cd84535a53f3e8c2e88e61ee9b1827b6f11bb6` |
| `verification/a216/9fe8b38f194f76c2/A4-audited-B-still-zero.png` | `e8e16b70080478a9284109064f799cd4f04f33122ae6cad2b1b05e7bfc5a405a` |
| `verification/a216/9fe8b38f194f76c2/A4-audited-B-still-zero-dom.txt` | `e9bc3adb26ca3ca1366ff9e8bbbfa04520b890d1792d7bb105dd9c46bb56dfcc` |
| `verification/a216/9fe8b38f194f76c2/root-quantity-guard-after-save.png` | `3c29375190ce23316569d0d5ebe94a609737d92e95588159d95e369c220cd3e4` |
| `verification/a216/9fe8b38f194f76c2/root-quantity-guard-after-save-dom.txt` | `3c19d1b89a7ded360c558fd3463f75b5bfd00149ac0d3e2eca13597d393db0bf` |
| `verification/a216/9fe8b38f194f76c2/ordinary-task-quantity-five.png` | `a08a617aeab28cb0e909086aae79836621f44b10fc211e2090a2746bcff2dd27` |
| `verification/a216/9fe8b38f194f76c2/ordinary-task-quantity-five-dom.txt` | `3fa01f6842f110cc414796df6dae6205a6f9e15269f998d04159a70a2d63e37b` |

### a217 artifacts

| 路径 | SHA256 |
|---|---|
| `verification/a217/ff1cde176f4bd41e/partial-completion-return-source.png` | `e316cbb2fc95f0150854c98cd65be9b2c833490aed936e20f194a207366c82ce` |
| `verification/a217/ff1cde176f4bd41e/partial-completion-return-source-dom.txt` | `980ef7d8faa6d7c3c299892c61f187311b0f13750bbcec1f500aa601f17927eb` |
| `verification/a217/ff1cde176f4bd41e/return-two-audited-basis.png` | `4b60b1f3ab16ca3208670ddd2863ff84f2f69a7b4354d69a33b8f96813474919` |
| `verification/a217/ff1cde176f4bd41e/return-two-audited-basis-dom.txt` | `06c1bc7aaa3d01321557e2fdc6d4a09cbe751ed5d195d24c9d4b79ea88773b80` |
| `verification/a217/ff1cde176f4bd41e/remaining-completable-four.png` | `4ddfab9be811065eb4b7cb2dfc0d076ba0c63088406e6f2e5c6bb136b7ccdbc5` |
| `verification/a217/ff1cde176f4bd41e/remaining-completable-four-dom.txt` | `56daae57e9d211bdd4ef424053a5db62a1ff40899b76ce9c81a6afbd6f63f911` |
| `verification/a217/ff1cde176f4bd41e/closed-task-return-reverse-blocked.png` | `e54fd9a7c553bc61fd5dcd4cb0a6f1a8737907b0dbaf4c4dbb9d0edb130062d5` |
| `verification/a217/ff1cde176f4bd41e/closed-task-return-reverse-blocked-dom.txt` | `7a9be8cbb83c4fb93959594e4c6a575094537ed15ea9936f4243e1786d5070e8` |

### a218 artifacts

| 路径 | SHA256 |
|---|---|
| `verification/a218/377f93502dba2c86/fully-issued-zero-demand.png` | `a3a565ed64df6ae5fbfeaabca1308eaa1bf93ec64cecf95a0dec59b3b36f50f1` |
| `verification/a218/377f93502dba2c86/fully-issued-zero-demand-dom.txt` | `7485000179242f51647025ca83b75cd1ff4cae3b89c9874f10c98d90ad1ae217` |
| `verification/a218/377f93502dba2c86/returned-two-current-stock.png` | `09a939647e967f62797288a27c197a9e0a29c1ff1da8b42ef3440dcfbc90b4b3` |
| `verification/a218/377f93502dba2c86/returned-two-current-stock-dom.txt` | `c720c5a021cb92b5329794bbdea694ff5e47591654a6a3ef5d682be68a261c79` |
| `verification/a218/377f93502dba2c86/task-demand-source-page.png` | `6a6dca92206aae686bbaf700a5f61508be56ac37d06d51dc9aad8ab7dbd6627a` |
| `verification/a218/377f93502dba2c86/task-demand-source-page-dom.txt` | `4001bc7a9d0b2ccac0dd70f7ec05bc5503fdcc319291f791662eb25138eb6715` |
| `verification/a218/377f93502dba2c86/current-stock-shortage-two.png` | `9c1fa17e0446a90512272bb7c6bc92a65e7c60bd928c3b79b73bfcfa793964c5` |
| `verification/a218/377f93502dba2c86/current-stock-shortage-two-dom.txt` | `92654f20a529b37fc380ab75c4a6aee2bc245d883d467ff958b0fc29ea6cb010` |

### a219 artifacts

| 路径 | SHA256 |
|---|---|
| `verification/a219/f507cb29ac940446/returned-ten-original-order-source.png` | `334a15b7973fb38991355f92388f189703155f7d067e5969d54fc0351cc7a9e8` |
| `verification/a219/f507cb29ac940446/returned-ten-original-order-source-dom.txt` | `b0133d22ffd1d7d97b47ac9f6cb5e330e7387e3e9d1a123a02a730495b5ee006` |
| `verification/a219/f507cb29ac940446/replenished-return-reverse-blocked.png` | `63aec15c4daaf6835ed81f4d108cd3ac9c43d62e4e51af924d5d57d6b5348f81` |
| `verification/a219/f507cb29ac940446/replenished-return-reverse-blocked-dom.txt` | `b190408c59240bce433b9cc29f57972d7068d74f083ed372f4013b9e71182e03` |
| `verification/a219/f507cb29ac940446/legacy-pending-preview.png` | `56b76ab80e48c8bc296dbdfae1b7d6a05de5d1e87c33f0a97c44b657572d36c1` |
| `verification/a219/f507cb29ac940446/legacy-pending-preview-dom.txt` | `f2161af090a52547e2c9d8bec2d83a0c9408d3763c4ef949120c463f873a84cf` |
| `verification/a219/f507cb29ac940446/legacy-reviewed-record.png` | `3b3cf2429277207c9d83c9e6d6ecdd4c76c55fe6eb2796b034101fefc163af1b` |
| `verification/a219/f507cb29ac940446/legacy-reviewed-record-dom.txt` | `da6d9910f89c8de33036d6ddcbf844200e6015f64c5f6329fd3f8819e41eb783` |
