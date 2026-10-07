# A220-R18：A210 物料候选入口失败只读诊断

结论：本轮显示了明确的“候选资料共547条，超过大小写兼容查询上限500条”拒绝，随后测试仍等待小写粘贴成功而超时。直接源码和既有真实模块合同均规定：大小写兼容扫描超过500必须拒绝，准确大小写的精确编码仍可用。因此当前证据支持**既有回归脚本无条件小写成功预期与有界候选合同不一致**，没有证据要求改产品、扩大500上限或加长超时。没有重现、连库或观察网络原始记录，不能断言547的精确候选来源、之前哪个入口影响了数量，或逐条HTTP时序。

本次只读公开父/原生child/ownership、安全源码和现存PNG；已使用view_image查看failure.png，未控制浏览器。未执行测试、门禁、DB/API、Git、运行态查询或读取private；未修改仓库/verification，仅写本报告。下一必要依赖可限定为A220-R19测试合同对齐，尚未实施或验收。

## 本轮事实及原件绑定

- 父run `f568918fe8564c699b19ae2e5c5e3a28`，受测HEAD `e0cc021aa2c4ded88d35b1bb9eb2f33924c20e9f`，selected52实际42条=41PASS+该项FAIL，10未执行。原terminal exit1、2823.062748秒（47分03.063秒），结束`2026-10-07T12:38:54.039255+00:00`。
- A210 entry：`12:37:07.847Z`—`12:38:19.581Z`，status1、stderrTail空、sharedStateInvariantError=null。sealed invocation available=true/sealed=true/partial=false，Docker40 completed/pending0（psql23、redis17），spawn1/pending0。其摘要为`c3bd3f92935686db8776e8b2807fd493d7694da677fb5a1f7f71541c9097f299`。
- 源码18—21、573—575明确写本run唯一`verification/a210/A210-103168e9b7ee4890/result.json`，另写固定canonical；本报告使用唯一原件，不使用可能被baseline恢复的固定文件。
- child startedAt=`2026-10-07T12:37:09.867Z`、completedAt=`12:38:16.877Z`，都在entry时间内，run/runResultPath精确相同。该完整child按源码console的紧凑JSON加换行，其末4000字符与正式父stdoutTail逐字相等；tail SHA为`73a69ea0fd3ddd737571bc1570280675add3b948c71a49fe4d40cd64b85d00e6`。
- currentCase=`ui-other-in-form`；failure精确为`page.waitForFunction: Timeout 15000ms exceeded.`；browserErrors=[]，documents=[]。
- 完成范围应更正为**六个完整form**：销售报价、销售订单、销售出库、发货通知、采购订单、采购入库。第七“其他入库”仅完成full-exact过程图，未写入完成的browser条目。共13张过程图+1张failure=14张，不是七个form全通过。
- 八类API分页矩阵已留存：all350、sale175、purchase175、inventory245、produce175、sale-inventory140、purchase-inventory140、produce-inventory140。这些查询均带本run关键词，不能将其中inventory245等同大小写兼容扫描的全域总数547。

| 公开文件 | SHA256 |
|---|---|
| verification/a220-r18/selected-01/parent-result.json | e334c4057bec32d9421ede54b524b9fa7aa3f1de578d70ef34043bc6f9e9a711 |
| verification/a220-r18/selected-01/closure-review.json | f492f421bd217f9802b85e8b15a3c32edcfda4b50512f74b6994869af804b850 |
| verification/a220-r18/selected-01/terminal.json | adf3a27f68ba65310abdfa431204c086a8a6453fee03db2b44b7fe62927eafb4 |
| verification/a220-r18/selected-01/runner-completion.json | 1bc804cf58da42b2215e87245795456e3e1a95533b5429426b8702970e21b5a0 |
| verification/a210/A210-103168e9b7ee4890/result.json | d295e3577a6dd574230f4e4d2c99b4e2500b0c977acaee736561c855a9ab97b1 |
| 同目录fixture-ownership.json | 0bdc45ae249847a2bbf71c24545702a536b1a0beb4a3d7345c6946159f7d071f |
| 同目录failure.png | 569c6291a9952720fccd0fa3acc7ed8ccad64d0a9afddb5e9846412a6b19e837 |
| 同目录other-in-form-full-exact.png | 7118805af1e357ec1576977c5b91d7d8a27254c449a431c8163229bbb0115616 |

ownership的run与child相同，产品420个、UUID互异420个，摘要与child.fixtureOwnership精确相同；末两产品分别P-0419/P-0420，其编码及本run仓库编码用于当前失败步骤。这里只读取精确归属，不因编码前缀赋予额外清理权限。

## 实际等待与产品调用链

1. `scripts/a210-material-capability-regression.mjs:276—288`先完成内联查询、全选择器分页/精确选择P-0420，再输入P-0419并Enter选中。289行模拟真实paste事件，但将两行产品编码和仓库编码都转小写；290行无条件等待第一行变成规范P-0420、第二行P-0419，291—293继续断言仓库及数量。
2. `EntryTable.vue:54—61`把paste从当前真实物料input向上传递；`DocumentForm.vue:201`继续转发，`OtherStockInForm.vue:85`接到document.handleEntryPaste；其useOtherStockInDocument明确使用共享useDocumentModule。这里没有证据显示DOM测试ID错误或StandardDocument丢弃事件。
3. `masterCandidateApi.ts:28—40`为otherStockIn选择inventory。`loadEntryPasteCandidates:153—158`先按原输入大小写精确查code/name；均未命中才进入`fetchCasefoldCandidateRows`。
4. `masterCandidateApi.ts:115—137`为证明大小写唯一性，兼容路径必须查询完整合资格域，不加大小写敏感的keyword/code/name/spec缩窄；85—107以每页100读取并核总数/页码/唯一ID等。97行在total>500时立即抛出截图中的明确提示。142—174把它转为ok=false/message。
5. `useDocumentModule.ts:1171—1187`真实preventDefault并await候选；候选拒绝时设置message后return，不调用1203行applyPastedEntryLines。`StandardDocument.vue:12—13`仅显示传入form-message。因此继续等产品值自动变化不会成功；它不是需要盲目增加15秒的加载问题。

failure.png实际显示“其他入库单/草稿”、第一行仍为规格419、数量0、无第二条成功粘贴分录，并出现547>500的提示。该图与源码一致地指向粘贴拒绝后的等待；原failure只保存消息、未保存调用栈，不能仅凭该字符串断言waitInput内部具体一次调用的栈行。最直接对应是290行等待P-0420的步骤，而非全选择器缺少P-0420。

没有本步逐条HTTP明细，所以“547一定来自inventory物料，而不是其他被查询资料”“何时/由哪个历史脚本增加了候选”等仍需证据，不能从截图补造。按调用顺序，首次小写物料兼容扫描是最直接的解释；此为源码推断，不是已抓到的HTTP请求证明。

## 为什么应先修测试合同

既有`scripts/tests/a210-master-candidates.test.mjs:11—28`直接transpile实际masterCandidateApi和entryPaste，只模型化list fetch；不是复制待测逻辑。其118—127明确要求“超过500拒绝小写兼容，但准确大小写编码P-0601仍成功”；88—103要求阈内完整分页及规范值复核，111—115跨页冲突拒绝，129—147页漂移/身份变化拒绝，154—168保留阈内小写产品/仓库及数量单价不变。这里只静态读到已有合同，不冒称这次又跑过或已经为R19提供新PASS。

当前A210脚本没有在小写成功前观察完整合资格域是否超过500；它只证明本run关键词筛出的候选245等数量。与生产已有上限相冲突的是该测试隐含前提。故不应改500上限、不应仅截取某页后认定唯一、不应通过私自向兼容扫描加入run关键词规避全域冲突，也不应把全部lowercase断言简单删掉换成准确大小写。

上述A210脚本、候选service、共享useDocumentModule、entryPaste、EntryTable、StandardDocument、DocumentForm、OtherStockInForm均与R18冻结plan和第四full冻结plan同字节。此不是R18当前diff新增产品回归；也不能因此宣称它历史上已在相同547环境通过。按当前record-and-package规则，独立A220-R19承担必要测试合同对齐，R18原FAIL保持。

## 清理事实与边界

child.cleanup实际complete=true、browserClosed/pendingResponsesSettled/clientClosed/requestsDrained/identityClosed=true，fence=CLOSED、activeCount0，businessRowsRemaining0、没有cleanup.failures。源码545—568先关浏览器、settle已登记响应、dispose客户端、关闭排空fence，再按ownership精确UUID清理本run420产品及名称、仓库/客户/供应商/部门、两BOM及预置销售/采购草稿等，核列举对象剩余0，最后关闭隔离身份。

documents=[]只表示尚未进入后续HTTP保存/审核能力验证（538行），**不表示从未写业务夹具**：seed已创建420产品和预置单据，cleanBusiness才完成它们的收尾。本次独立清理证明来自本run唯一child及其与父tail/source绑定，不能只依父十项。

父十项、source/runtime保持、PID/锁退出均在公开closure/runner完成回执中成立；正式secretScan成功，319变化文件、exposed/remediated/errors/residue均空。原close仍allPassed=false、childClosureProven=null、safeToContinue=false，角色末项未执行；不能回写为PASS。上述own清理证据不等于整个库或全部42入口业务零变化，不证明所有外部历史数据来源，也不重写原四full失败。

## R19最小允许方向与针对性验证

建议首先限定测试源码`a210-material-capability-regression.mjs`及直接候选合同/必要诊断证据；production masterCandidateApi/useDocumentModule/StandardDocument、backend权限/SQL、manifest与runner保持。若新证据真的证明产品违背现有阈值合同，再明确拆出相应必要产品修复，不能预先扩大。

root补充的test-only路线成立。原UI守卫可真实捕获：它使用普通`fetchListRows`的GET响应，失败信息经`loadEntryPasteCandidates → useDocumentModule.message → StandardDocument[data-testid=form-message]`可见；不需要改产品或mock网络。测试应在本次paste前安装观察，只绑定该页面/会话、精确origin/path/method及本次新发请求，核完整response终结、HTTP200、keyword空、page1/pageSize100、无code/name/spec人为缩窄、当前用途必需的启用/审核/能力filters，再读取真实total。旧响应、401/403、网络失败、JSON坏体或任意错误均不能进入“预期>500”分支。若拒绝实际来自仓库候选，则须记录其真实listKey及仓库相应的启用/审核条件，不能错记为物料inventory域。

分支必须强断言而非消音：阈内仍要求实际小写唯一命中并应用规范两行；阈外必须同时具有真实total>500响应、与该total一致的明确上限提示、全部原分录原值/原行数完整不变、没有“已粘贴”成功回执，才能记录一次预期拒绝。随后使用原大小写编码重新粘贴，必须实际成功并核规范产品/仓库、两行数量2/3与单价10/11；保留fixture、后续用例和cleanup不变。原状态比较应覆盖真实form.lines全部列/身份，而不仅第一输入框或截图；不得用超时本身作为拒绝证明。新的响应观察也须进入既有有界请求终结/错误记录，不留下未观察promise。

此路线不改变已有产品500安全合同。未来若要提供服务端安全的case-insensitive精确查询，是另一个明确范围；不能在R19顺手改shared进而重新覆盖多个域。本次R19完成也不能自动关闭A210主包其它尚未验收责任或抹去当前ERP成熟度限制。

- 对同一次小写粘贴保存完整、精确的只读候选响应摘要（listKey/mandatory filters/total/page/完整终结），以及提交前后分录快照。阈内继续证明原小写两行、规范产品/仓库、数量2/3和单价10/11；阈外必须证明明确上限拒绝且原分录完整未变，随后准确大小写原编码成功解析同一两产品/仓库/数量/价格。不能把任何任意错误都当“预期拒绝”。
- 保留原全选择器超300后段精确命中、全页集合、用途/审核/启用强制过滤、无候选、冲突、typed exact、12表单和后续HTTP保存/审核全部断言。测试须等待成功或精确预期拒绝的终态；实际不符合两者立即报告真实失败，不延长盲等。
- 复用上述实际模块direct harness；如需新增测试分支，重点覆盖边界500/501、>500准确编码仍走精确路径、小写拒绝不部分应用、请求/响应漂移与非上限错误不被吞掉。既有≤500和冲突合同不能退化为纯文本包含检查；已有同源实际回执可按适用性承接，不为无变化重复门禁。
- 修后仅一次标准selected精确A210入口，干净冻结来源/unique原生result/本次截图与完整cleanup及父十项绑定；检查此次未完成的other-in余段、other-out/transfer/count/material-issue/product-in、生产选择器/名称字典/同名部门及HTTP文档守卫确实跑完。之后再按原差集继续10未执行，不重跑41或旧119。

当前没有第五full、主第12或A210主包完成结论。本失败证据不能自动关闭A210既有501页面/其他历史待验收责任；R19的实际新证据未来只能按其真实来源和范围逐项承接。

## 直接源码摘要

| 路径 | SHA256 |
|---|---|
| scripts/a210-material-capability-regression.mjs | 3b30579035d6ce0115cc5cb99c493df037f4be39730f19d92adae3e1a628dbb6 |
| frontend/src/services/masterCandidateApi.ts | 821db9d18d091decea67f5095fe0f27566657a1c5d7f4fc2cffa818e8d661f57 |
| frontend/src/modules/documents/useDocumentModule.ts | a1ab22053f503cf69c6b9746f60fef0a891c3bfcffb68727e4d68b5b80dcf0c2 |
| frontend/src/app/entryPaste.ts | 5a7314b137233a36f5f3af478024c3ae8376be0bcef6d12fbed2025d6effb4c9 |
| frontend/src/components/EntryTable.vue | a14018b5db008346000032afc53df4b27a4541aa27a91809c20be23f02306c67 |
| frontend/src/components/StandardDocument.vue | d8db06d52eed95b5acbdfaccbdfd00902a2f11a998f7f11ac7c9251717102b23 |
| frontend/src/components/DocumentForm.vue | 2d785a9a1c549cb9e9fa2b25939bf8c4d54870788a185d394b016d0fce18acf5 |
| frontend/src/modules/inventory/other-stock-in/OtherStockInForm.vue | 66eedbc6e17cb91a511f3fea73e6ac6c0dd3fdc0a29a33dfa358a23887932cd4 |
| frontend/src/modules/inventory/other-stock-in/useOtherStockInDocument.ts | 0a247bcd2338578fb2ecec7441db5c78f3726fdbf383fdc26625d72f433562e6 |
| scripts/tests/a210-master-candidates.test.mjs | 0ec3a2745330ef4ae8d968ef6d3f028c4072a05d18c0cc5a4eda63e94791b29d |
