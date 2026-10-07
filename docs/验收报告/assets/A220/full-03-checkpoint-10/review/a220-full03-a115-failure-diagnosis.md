# A220 第三 full：A115 数量列静态断言失败诊断

结论：已定位为既有A115静态标题合同落后于A219采购退货补齐口径。当前数量/金额列没有因本次失败证据而显示缺失，现有源码足以解释该正则不匹配；没有证据支持先改产品元数据或恢复旧文案。此问题应按record-and-package独立处理，不能在当前full收尾期间修改主diff，也不产生第四次full授权。

本报告先读取已脱敏diagnostic和静态源码，随后在root确认正式父已发布并闭合后，补读已冻结的parent-result/closure-review/frozen-plan，完成下述正式入口绑定。没有执行测试/门禁、被检脚本、TypeScript依赖、API/DB、浏览器、Docker/进程或运行态；没有读取private、原日志或收尾前的实时verification，未改任何repo/verification。唯一写入本文件。

## 实际观察与字节绑定

安全投影/tmp/a220-full03-a115-diagnostic-safe.json SHA256：11fbd99f6611623406438eee7a54b3ae5acee0d8f2a12e2069ccea0ae85c2208。

该最初时点文件明确diagnosticOnly=true、formalBindingPending=true，parentRunId=fc122319306d4a38a772893b066425ed，入口scripts/a115-metadata-definition-regression.mjs，childStatus=1、stdoutTail为空。异常为“采购订单列表必须显示数量/已入库/未入库，采购入库和采购退货列表必须显示数量/金额/含税金额”，由assertContains:1092抛出、顶层1218调用。stack中的regression-child-bootstrap是受控加载层，不代表本脚本启动了额外业务或浏览器。

该diagnostic原字节不改，保留它形成时formal待绑定的事实。现在已独立核对正式父101执行/100PASS/最后A115失败，与最初投影的入口、status、stdout及stderr逐字相等。父十项和失败入口的静态无业务写证明分开记录，均不推导全库零业务残留。

| 当前直接来源 | SHA-256 |
| --- | --- |
| scripts/a115-metadata-definition-regression.mjs | 91c0ecdcf5b27875d1fb3fb2e94dcf54d667fd049f13987628f41f06493f7c4a |
| frontend/src/components/list/useDataListDefinition.ts | 0d263970572207059cd3d3561b6b1ab3e39460b1086f2508e1441cbb6e77e130 |
| frontend/src/components/DataListPage.vue | 76c361841e90b996ce701a45f89e766abbba6508e72a310dc44807168da361da |

## 精确不匹配与实际元数据

A115:992–999将DataListPage.vue与四个list composable源码顺序拼成dataListPage字符串；:1090–1093的assertContains只调用正则.test，不查询UI/API或运行Vue。:1218–1222对这段拼接文字要求采购订单依次出现receivedQty标题“已入库数量”、remainingQty标题“未入库数量”，随后采购退货/入库数量及金额标题。

实际useDataListDefinition.ts：

| 列表/视图 | 具体行 | 实际字段/标题/显示 |
| --- | --- | --- |
| purchase-order-form-list主表 | 128–136 | qty/数量；receivedQty/订单净已入库；remainingQty/可继续入库；amount/金额；priceTaxTotal/含税金额，均visible:true |
| 采购订单明细分支 | 1146–1157 | listKey()精确选采购订单；receivedQty/订单净已入库、remainingQty/可继续入库，均visible:true；共用qty/数量及金额/含税金额仍存在 |
| purchase-return-form-list | 185–187 | qty/退货数量、amount/金额、priceTaxTotal/含税金额，均visible:true |
| purchase-in-list | 205–207 | qty/入库数量、amount/金额、priceTaxTotal/含税金额，均visible:true |

采购订单subtitle:118还明确：净已入库按累计入库扣除已生效退货；历史待复核退货不自动恢复额度；可继续入库只计已审核、未关闭/冻结的行。grossReceivedQty/returnedQty/netReceivedQty为默认隐藏的补充列，pendingReviewQty可见；它们没有替代或删除本次断言所要求的qty/receivedQty/remainingQty/金额列。

因此此次具体失败由两个旧标题字面量即可解释，不能根据一条包含三个列表的合并报错推断采购入库/退货也缺列。相邻A115:1223–1227的采购订单明细断言同样硬写旧两标题，静态可见同类过期；它不是本次已经执行到的第二个失败。其跨拼接文本的props.listKey正则也不是对useDataListDefinition真实listKey()明细分支的精确定位，后续修复应限定实际所属分支，而不能靠前一文件出现props.listKey偶然串接通过。

此处证明的是元数据存在与旧断言失配，不是这次浏览器已目视展示、当前列表请求成功或全部采购数量算法经本次入口重新验证；A115本身不具备这些动态证明能力。

## Git因果与归属

- metadata两标题及补充列来自4f87485f11ac4e1547c1ef140572751b17013016，2026-10-05，提交“feat(purchase): checkpoint return replenishment before trace title fix”。该commit的直接diff同时修改主表、明细与解释口径，属于A219采购退货补齐来源。现有A219脚本:806也明确期待“订单净已入库”“可继续入库”等当前业务术语。本报告未重新执行或重审A219验收。
- A115:1218–1227的旧标题断言git blame归9922744dd（2026-06-28）；未随上述口径更新。A220的748d9c0200141ff772f64ae29891931742f03a06确实修改过A115，但其diff只增加DocumentPermissionPolicy读入和底部报告/盘点read权限合同，没有触及此次数量列断言。
- A115与useDataListDefinition在首轮full受测34a1e44e523b1f9aabae1fd5e163c089bd8c62f1、第二full272d7d47dee4be27319bc0fdba52f38b9a1cd6c2和当前字节完全相同；metadata当前SHA亦与上述A219提交时相同。DataListPage.vue从首轮full到当前也相同。

可证明的归属是既有静态验收合同没有跟上A219语义命名；不是R12/R13或第三full新引入的产品变化。前两full在A58/A112较早停止，未执行到A115，故“此前没报这个错误”不能当旧A115曾在这些来源上PASS。旧FAIL及未执行事实保持。

## A115全主源码的执行面与业务安全边界

对1915行主文件作了全文件导入/外部调用面静态检查，并核对AST提取、固定readModule callback与顶层读入/断言路径：

1. 唯一两个运行导入是:1的node:fs/readFileSync和:2的本机TypeScript默认库模块。没有导入regression-auth、fixture、数据库、HTTP客户端、Playwright、child_process或业务模块。
2. 文件系统调用仅readFileSync（63个源码调用点，其中数组/固定四个report owner展开后读取多个源文件）。:983–1088读取frontend、backend Java/SQL文本、config JSON；SQL只是被检字符串，没有送往数据库。report owner名称来自冻结REPORT_OWNER_SPECS与DEFINITIONS_ASSEMBLY，:1025–1027回调只readFileSync。
3. TypeScript调用仅createSourceFile、诊断文本、节点类型谓词/遍历等AST操作；没有createProgram/编译host、ts.sys写入、emit/transpile后执行。:498–550把data graph限制为字面量/静态绑定/数组对象并拒绝runtime expression，:619–678只提取entryId；不是eval。报告源码和registry import语句只作为AST被检查，不会执行应用模块。
4. :685–980的正负例是内存源码字符串和AST提取器断言；“import(./evil)”只在:923/:946的拒绝样例字符串中，实际:158–167还明确拒绝dynamic import。没有真实动态import、require、eval、Function构造器、global/process绕过、网络、定时器或子进程调用；搜到的isArrowFunction是TS节点谓词，不是执行函数文本。
5. 输出仅:1915的成功console.log或断言抛错到stderr，没有写result.json、修改源文件、生成夹具、删除文件或业务清理逻辑。此次在1218抛错，因此后续顶层断言未完成，不能称A115其余全部验证通过。

这支持“A115主源码是只读fs/TS AST及字符串合同，不建立业务数据或需要业务恢复的夹具”的静态归属。TypeScript已安装默认库按既定来源可信边界处理，本报告未加载/审计node_modules内部，也不把Node加载器、受控bootstrap/父凭据与lease账本的行为归为A115主源码。本次正式entry的sealed/nonpartial invocation、status及父十项现已按下一节绑定；这支持A115主源码没有业务写入的精确补充，不把静态结论扩为整个full全部业务零变化。

## 正式父发布后的实际绑定补充

A115_STATIC_NO_BUSINESS_WRITE_PROOF_BOUND_TO_FULL03

读取范围仅verification/a220/final-full-03/的parent-result.json、closure-review.json及frozen-plan.json；未查看private invocation原文，也未执行新的运行查询。

| 载体 | SHA-256 |
| --- | --- |
| parent-result.json | e19efb147f2273fdff3f2890f1cbc1c2eb277f0080c787c4186b928244c50db9 |
| closure-review.json | c14a67546322dba795d467505d7410328ace428fb1c05761e7d82a13a86f3505 |
| frozen-plan.json | 842e52a19d955c0ca76594272ea739becb4e033f0695482c0b892456d8d94c90 |
| A115正式stderrTail | fd64f0f5a424a5b3a9b32d41645bd6c1f0e2ef93ea401c2046c9d870db1045df |
| A115封存invocation摘要声明 | 18c07db7e5ffd6ecb9d93fecf22c6cee9c525989aa2d88a734382d57dcb0068a |

- 正式run fc122319306d4a38a772893b066425ed，tier/resultTier=full，continueOnFailure=false；total101/expected172，100 status0且ok、唯一A115 status1/ok=false，badCount/scriptBadCount1、skipped71。已执行脚本数组精确等于冻结172清单的前101项。第三full真实FAIL、已用3/3，不是续验100项成功可以替代的PASS。
- 父UTC23:19:38.246—23:55:55.679；原closure保存exit1和wrapper2180.96375秒。A115 entry UTC23:54:54.964—23:54:57.692、duration2728ms，stdout为空、stderr与前述安全投影完全相等，sharedStateInvariantError=null。异常仍只证明执行到1218失败，后续断言未执行。
- 冻结HEAD e0711b24219dd116cb8b74a8728318693906d6ad，frozen-plan的A115 pin即91c0ecdc…，并与当前实算完整SHA相同；上述metadata与DataListPage两pin也相等。故本报告静态分析绑定的是这次受测字节，没有拿不同来源的纯静态程序替代真实失败入口。
- entry.invocationEvidence精确run/script、available=true、sealed=true、partial=false、bytes1622。其对象与parent.dockerLeaseClosure中对应唯一项逐字段相等；摘要docker intent/active/completed/aborted/pending均0，psql/redis-cli/pg_dump/createdb/dropdb均0；spawn intent1/spawned1/failed0/pending0为受控入口启动记录，不是本主脚本拥有额外child_process调用的证据。未读或重算私有ledger内容，SHA是正式封存摘要绑定。
- closure十项均true，sourcePinsUnchanged、parentPIDAbsent、canonicalLockAbsent、actualWorkingTreeCleanVerified均true，executionIntegrity.strictClean=true；这些是已保存真实正式回执，不是本代理重新访问运行态得到的结果。
- 原closure的failedEntryBusinessClosureProven=null、safeToContinue=false、allPassed=false原样保留。其自动分类未接受失败业务闭合；本次只提供“绑定当前A115纯只读源码＋实际Docker/DB调用0”的独立安全补充。root可另存有来源的安全归属回执，不能重写原close为true、不能把本报告升级成100个此前入口全库零残留，也不能追溯改写本full FAIL。

## 最小后续处理建议（未实施）

在上述真实父终态已保存、root另行完成失败入口安全补充后，独立激活A115静态合同对齐小包，保持产品源码、权限、manifest和历史结果不变。只把采购订单主表/明细的精确字段—当前标题—可见性合同对齐到已批准A219口径，保留采购入库/退货的qty/amount/priceTaxTotal及全部原数量/金额约束；不要删除断言、用旧新标题任意择一，或把产品改回旧词来获得通过。

窄合同应分别绑定三种实际listKey的columns和真实采购订单detail分支，避免一个全文件跨列表正则从另一列表拾到同名字段。必要反例只针对本缺口：缺失/隐藏receivedQty或remainingQty、错误字段/标题、跨listKey借列、入库/退货金额或含税金额缺失仍拒绝；正确当前主表/明细通过。可复用该脚本既有TypeScript AST只读机制，不导入执行Vue、不扩业务UX。新包内按冻结源码执行一次必要针对性验证并独立review即可，具体门禁由新包声明；本报告没有执行或授予它，更没有第四次full额度。

目前没有依据构造A115业务删除/恢复计划；其他已执行入口、A58/A112当前child的业务结果仍由其各自实际证据/独立审查负责，父级平台清理由正式十项回执负责。原第三full失败必须保留，不能以静态修复或之后单项通过追溯改为完整172 PASS。
