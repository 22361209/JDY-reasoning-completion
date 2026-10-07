# A220-R20 本轮岗位业务、图像与正式父绑定独立审查

结论：在本报告限定范围内 **0 阻断**，**A220_R20_ACTUAL_ROLE_BUSINESS_VISUAL_ACCEPTED**。接受本次唯一 A220 selected 的实际28组合业务、46图/文本、16CSV、8打印响应/blob事实，以及原生结果所证明的定义自有夹具闭合。此结论不是完整full通过、主A220验收保存或原launcher全流程成功。

本报告以正式终态补完此前partial（SHA256 a936f0c265d1d959fc01e4ebc58755d25916e8a0c494c835cc2342e6018c59b7）。46张PNG已在生成过程中逐张实际查看一次，本次仅复核摘要和正式绑定，没有重复目视。所有读取均限公开安全文件和直接源码；未运行测试/门禁、Git、DB/API、进程或浏览器操作，未读取private/recovery原文，未写仓库或verification。

## 正式运行身份与原件

| 对象 | 精确绑定 |
| --- | --- |
| 正式父 | verification/regression-tier-full-only-a220-document-role-regression-latest.json |
| 父 SHA256 | 5b88487f34877b80754f1ba1a913443bc86859f1ba184477fb4d0eca7b825a60 |
| 父 runId | 0dfe0674eca745d3a8b398226fefd25d |
| 正式选择 | tier=full；resultTier=full-only-a220-document-role-regression；mode=selected；唯一 scripts/a220-document-role-regression.mjs；continueOnFailure=false |
| 父结果 | ok=true；total=expectedTotal=1；badCount=scriptBadCount=skipped=0；唯一entry status=0/ok=true |
| 父窗口 | 2026-10-07T14:53:07.866Z 至 2026-10-07T15:10:36.451Z |
| entry窗口 | 14:54:12.141Z 至 15:10:09.781Z，durationMs=957640 |
| child身份 | A220-909a01c80c72f352 / token909a01c80c72f352 |
| native | verification/a220/roles/909a01c80c72f352/result.json |
| native SHA256 | 1cd31aeb87703f2504252b94cacff9146d23197e4f99a3bef30104bf51fde0c2，73942bytes |
| child窗口 | 14:54:14.420Z 至 15:09:50.283Z，935.863秒 |
| 原footer SHA256（含末换行） | 8bfb179c4a4179b1b91be14c99b70a8612d060f48f4132c08033fa6b1ec35636 |
| sealed invocation | b58327a0ca19c4181dbc1987d0aeb44085cc3235b4690829c419138dc8faead5，973831bytes，sealed=true/partial=false |

footer逐字等于本native导出的ok/run/matrix28/failures[]/cleanup[true]/精确路径，不是从截断文本猜取。父→entry→child→entry完成→父完成的时间包含关系成立；invocation同时绑定同一父run和唯一脚本。Docker intent/active/completed均976、pending/aborted均0（psql786、redis-cli190）；spawn intent/spawned=1、failed/pending=0。stderrTail为空，无sharedStateInvariantError。

Root提供本次冻结HEAD31a4d8ac及父PID44817；本审查未运行Git或PID查询。已直接核native的22个source pin与当前实际文件逐字摘要全部相等，sourcePinsUnchanged=true，并承接正式父executionIntegrity.complete=true/strictClean=true/rootDigest=2ec2d6bd545f8747a83f89ecc66f924c5331d30f292a670bb19f32a94ae90aaf。来源清单见后表。

**包装器边界必须保留**：root报告原launcher在父exit0/1052.273053秒后，因预期full-selected-1-de...与真实单项full-only...路径不同而FileNotFoundError；原terminal和wrapper failure保留。上述正式父和本native足以独立绑定本次业务，不能把命名错误当业务FAIL，也不能反写原launcher为完整PASS。补充闭合assessment/运行时证明由root另行保全和审查；本marker不替代该包装器补证，不授权重跑。

## 本轮业务范围和可见证据

矩阵为精确四域sales/purchase/inventory/production × R、RC、RA、RV、RD、EMPTY、ADMIN，共28个唯一组合，全部ok=true；不是沿用旧R18的11组合。native为97条断言、failures[]、businessComplete=true、没有failure/failurePages。32个protectedChecks包括每个28组合及owned-roles-only/business-complete/roles-restored/final。

24个非EMPTY组合的expectedButtons已逐项与本轮对应DOM文本的实际enabled/disabled状态比较，全部吻合。R仅读；RC真实保存并在服务器撤权后通过focus-session刷新，旧页面回调和App入口被阻止；RA实际审核且断言没有先保存；RV实际反审核；RD销售为精确删除、其余三域为作废；ADMIN走真实业务动作。采购/库存/生产图中的删除禁用，不与这些域的void-document验收冲突。EMPTY四图只显示工作台；它们自身不能证明403，403/零请求依据是本次同源脚本断言及完成结果。

全部角色登录逐域校验精确roleCode、permissionCodes和本轮tenant；写拒绝使用有效状态的真实API，源码精确核拒绝日志actor/tenant/route/时间，前后原业务/来源/库存/编号图保持；挂载中的真实Vue拒绝handler验证零写入并保持表单与业务。这里包含直接调用现有Vue handler/实际App入口的合同，不能把它们全称为鼠标点击或虚构路由。

生产RC的实际选源截图、确认回填和本轮断言相符：来源SCRW000001，required20/issued1，剩余19，一行预览与表单qty19，确认不产生业务写；任务detail/list按任务R拒绝，直接App入口不发该请求。任务CSV/HTML返回400仅证明unsupported，不能当任务READ保障；selector CSV的403是独立合同。没有扩大其他生产或财务范围。

46 PNG与46对应txt全数属于唯一909a01c80c72f352目录；native.screenshots与PNG artifact集合完全相等、无重复，每个PNG/DOM摘要均与先前已目视字节和当前文件相等，尺寸1600×1000。四域28角色图+4权限矩阵+4撤权图+8下载提示图+2生产来源图=46。图像artifact全部绑定同一accountSetId48be047a-8d54-4a85-9025-23e26ec312e5，7个画面actor对应6个岗位角色与ADMIN；controller的第8个注册actor不能虚称另有单独截图。

可见限制保留：长表部分列在横向视口之外；库存/生产RA矩阵具体勾选项在截图下方，只由对应DOM确认；EMPTY图不是网络截图；下载图中的提示不单独证明文件下载；没有PDF页面截图。逐图观察见附表，不借旧图或其他包证明。

## 16份真实CSV与8项打印事实

16份本轮CSV逐文件读取内容、解析并核SHA：8列表均为表头+唯一自有单据行；8整单均为单据头、列标题和1条本轮物料明细，数量1、单价/金额1.00，准确对应本轮单号和角色；共6269bytes。每个整单downloadCount=1、suggestedFilename为服务器约定文件名，保存字节SHA与实际响应SHA完全相等。列表CSV保存SHA与native相等，源码从真实download事件保存并要求自有billNo；列表没有独立responseSha字段，不能套用整单的响应逐字证明。

| CSV | bytes | 单号 | SHA256 | 本轮证据类型 |
| --- | ---: | --- | --- | --- |
| salesOrder-R-list.csv | 495 | XSDD000001 | e8a23878d8d003d20dbc6f338e1a01d8a9834f1a7ab030305121cba6fb400998 | actual-list-download |
| salesOrder-R-document.csv | 393 | XSDD000001 | e49053a45cbd0d2b908300f226e1b75fd7d9d241c2cd9369b2549eccc928e2cc | actual-document-download；1次且response SHA相等 |
| salesOrder-ADMIN-list.csv | 488 | XSDD000004 | c50b8e20e01e7e9cc92fd5885b0770a58f11da55cc46a69bd42fd705d01ef34a | actual-list-download |
| salesOrder-ADMIN-document.csv | 386 | XSDD000004 | 936ef31e67b35ff48db19808f7e355e82ed0e3ed114d23a278239955b3f3c9df | actual-document-download；1次且response SHA相等 |
| purchaseOrder-R-list.csv | 464 | CGDD000001 | a17e6bf410676ca79b21cadeda6001125b18571200057be31f413c673efbfc8f | actual-list-download |
| purchaseOrder-R-document.csv | 399 | CGDD000001 | 71a7b6ef6770e9d945a2ad09ea1afaa71c8f0623552ee0075d19eaf168982eea | actual-document-download；1次且response SHA相等 |
| purchaseOrder-ADMIN-list.csv | 464 | CGDD000004 | b10584eda1cd3158395e89eff312eaebed83c17500b787883c8c04e7fa40cbea | actual-list-download |
| purchaseOrder-ADMIN-document.csv | 392 | CGDD000004 | c81c6b8d62b7a8728e11455ae84dbed24ebc288b79c003a6a3ecbbb4868a7bc4 | actual-document-download；1次且response SHA相等 |
| otherStockIn-R-list.csv | 381 | QTRK000002 | 007698d311f28a6bd63eea0c3f45a90bb2551569f1f1a87d3c17c2f18717d22a | actual-list-download |
| otherStockIn-R-document.csv | 385 | QTRK000002 | d5a289d45809e54c8a868bcc0f20b446054450c751b719c394ea6c99d366de61 | actual-document-download；1次且response SHA相等 |
| otherStockIn-ADMIN-list.csv | 381 | QTRK000006 | abb5311be53f886d909e5b0917710e5c9d35bb8cb154108e446c4a9fe88562c0 | actual-list-download |
| otherStockIn-ADMIN-document.csv | 378 | QTRK000006 | f4cfc507c310f96b286ad2578dddbb8057c2422466e2ecb43ecbd410897a64f2 | actual-document-download；1次且response SHA相等 |
| materialIssue-R-list.csv | 236 | SOUT000001 | f856ba5883271a7272ae3e1864abc92f8c2b00b31c46b12a15565e325a5ae30b | actual-list-download |
| materialIssue-R-document.csv | 399 | SOUT000001 | 221f73b23084c428c8dc43e265eb0663d5cd02a52b66d28fa5424f488b7ffefe | actual-document-download；1次且response SHA相等 |
| materialIssue-ADMIN-list.csv | 236 | SOUT000005 | ed0e7e520ee4bf3d91ec9d8cbed8c5e71c766d8b85bdd460591be62cf7bf6ca9 | actual-list-download |
| materialIssue-ADMIN-document.csv | 392 | SOUT000005 | 3fe28db915b7f281ec17a371c828abdd295c62fdc24f73c8a2e79a47fefd84f9 | actual-document-download；1次且response SHA相等 |

打印严格限于原outputUi合同：四域各R/ADMIN共8次真实print.pdf响应，源码断言HTTP200、响应完整和%PDF-字节头，并取得实际blob popup URL后关闭。native保留以下响应SHA/bytes/blobPopup=true。这些PDF字节没有保存为PDF文件；本审查没有目视PDF页面、版式、分页、纸张或操作打印机，也不借其他包的PDF附件补证。

| 域/角色 | 响应bytes | 响应SHA256 | blobPopup |
| --- | ---: | --- | --- |
| salesOrder/R | 3775 | cb60a9e7f949b4010b9fcea09733dbe446a82f3ec3664ae57afbfb960c60b095 | true |
| salesOrder/ADMIN | 3747 | aae9357948afb23e16492984a6d0d072f3c4c1af3af94e5cb271a847ba6fbda1 | true |
| purchaseOrder/R | 3791 | 26d9358df9232a45be6c621d646d3180989a2178fa5b0401152b6280716e33a3 | true |
| purchaseOrder/ADMIN | 3763 | 61c522ef2f66e20647338875ad63c60968f0d8115fb06f84ce70d1908d5c01f1 | true |
| otherStockIn/R | 3719 | 3fe752e63d2cabb33b100292f600a16ba55b086b5370b9193c50c6ee6222a4f8 | true |
| otherStockIn/ADMIN | 3691 | 95bcc3eb0fc76b63d69d6d55cfe36c2d94295daa2a740c817b164cc41906188b | true |
| materialIssue/R | 3775 | 7af5b0076681d0e19f938bbe0da132e41c659bbebf13640192cf27ae9f47942b | true |
| materialIssue/ADMIN | 3747 | 5076a1333a09b87352afdf523e020693f3b318f4230dcec0e6d51468a16b9c0a | true |

## 定义自有夹具闭合及保护边界

本native cleanup唯一1项ok=true，errors[]，loggedOut/drained/businessRemoved/identitiesClosed/schemaRemoved均true；unknownWrite=false、recoveryFailed=false、clientsClosed=true、ownedRolesRemoved=true。实际controller registered/drained/closedActors均8，ownershipVerified/ownershipRecheckPassed/otherAccountsUnchanged/sharedAdminUnchanged/removed/ok均true；目标账套48be047a-8d54-4a85-9025-23e26ec312e5、schema tenant_a220_a220_main_fe5f4946539bde72、OID2190669。

同源清理顺序为已知客户端终结和drain→自有锁精确release→logout/fence drain→完整行/metadata/registry/依赖CAS的定义业务图删除及读回→8身份闭合→自有角色/权限CAS删除→自有schema/账套RESTRICT闭合。cleanup.exactRows记录22张定义表共172条删除前自有行，其中113条自有日志；这是本夹具数据行数，与manifest的172入口无关。最终业务图全0由源代码postread与businessRemoved=true共同支持；不能把此证据称为全数据库所有行零变化。

原保护范围为既有schema roster、每个原schema的21张定义业务表完整行摘要、原admin/role/permission/catalog以及public sys_operation_log完整行比较；final检查已记录并且sourcePinsUnchanged=true仅在全部这些校验后设立。该合同不保护或回退PostgreSQL序列计数，native limits已明确；不得改写成全105表/全序列不变。

正式父setup/preflight/postflight、辅助夹具、processOwnership、Docker lease、executionIntegrity、suiteLock两阶段释放、suiteIdentity闭合、secretScan.ok/residueFree均为true；秘密扫描127 changed files且所有异常/残留数组为空。父suite principal是retainedDisabled/reusableTombstone=true、principalDeleted=false、runtimeAccessCleaned/closed=true的原合同状态，不虚称已物理删除父身份。上述父资源闭合与本child定义业务闭合分别成立，不以父十项替代其他历史失败child来源调查。

## 22个实际来源pin

| 路径 | native SHA256（当前字节一致） |
| --- | --- |
| scripts/a220-document-role-regression.mjs | 041ed0e5611dca046ea23653cee8b19c2e6689a11466c79954ae402af1672c36 |
| scripts/helpers/regression-auth.mjs | 7bd3192921e5b2723d2099a4cf60e08fd7e4a1e4b48e6e22befc01dc44cfa1de |
| scripts/helpers/regression-owned-account-set-fixture.mjs | bc1c8e0efe18c2e6f4fed60501964ee33e347f2a71081a5111ec576a7fd525b8 |
| scripts/helpers/regression-preflight.mjs | 916441a269fa6d132cb6e5b1fbbed8bd1ac3825550e61451985c26e3b8c5b026 |
| frontend/src/app/documentPermissions.ts | 3e62967abe6975b504472512950b7629f37c5e6572683addb8d3156b8c3e5414 |
| frontend/src/app/App.vue | 20623050d59c76b7261486f54e3b7d97d292a0ca4a06b0d19771ec61efbcf0b6 |
| frontend/src/components/StandardDocument.vue | d8db06d52eed95b5acbdfaccbdfd00902a2f11a998f7f11ac7c9251717102b23 |
| frontend/src/components/DocumentForm.vue | 2d785a9a1c549cb9e9fa2b25939bf8c4d54870788a185d394b016d0fce18acf5 |
| frontend/src/components/DataListPage.vue | 76c361841e90b996ce701a45f89e766abbba6508e72a310dc44807168da361da |
| frontend/src/modules/documents/useDocumentModule.ts | a1ab22053f503cf69c6b9746f60fef0a891c3bfcffb68727e4d68b5b80dcf0c2 |
| frontend/src/modules/shell/useShellSession.ts | b10a18cfa91ac777aa66d5cd643449f247a3e2876fe36bf7a6648df176ed26ed |
| frontend/src/modules/system/permission/PermissionMatrixPage.vue | c62ba39ca041979daaf37d9d8cc9d53075bd1e8390f6d3b487faf44492133a4f |
| frontend/src/modules/system/permission/usePermissionMatrixPage.ts | 88ca8719ce3926f021e4d111fcd597d5aa45bfac318eee37e62e19478aeaa769 |
| frontend/src/services/documentApi.ts | 84cf8bb1d2a4f510f00ff485acb9d97d55637bed263ca3acbfa08ecdff03c79b |
| frontend/src/modules/sales/sales-order/SalesOrderForm.vue | b42e19691946e10f58a88cc8a0973d6253b6892706cdea4404c3b13aa8f21298 |
| frontend/src/modules/purchase/purchase-order/PurchaseOrderForm.vue | d4f3161e526b691f72799e50312470d26311b86d62451ca4c259c69c1e8d3eb3 |
| frontend/src/modules/inventory/other-stock-in/OtherStockInForm.vue | 66eedbc6e17cb91a511f3fea73e6ac6c0dd3fdc0a29a33dfa358a23887932cd4 |
| frontend/src/modules/production/material-issue/MaterialIssueForm.vue | 98147c3cf060fa239ba8f89c11648d5a9a1441d01cddc359eac6e602c45912ca |
| backend/src/main/java/com/jdy/erp/shared/application/DocumentPermissionPolicy.java | 55f090b30284501daa1bb26063d52450371de2653d1f827e5a0f983c3f3089c8 |
| backend/src/main/java/com/jdy/erp/shared/api/BillLifecycleController.java | 5a10d502fdd0473861afc831c8c2434d9c81daf6d614d43f809eaf467132cdff |
| backend/src/main/java/com/jdy/erp/system/api/RolePermissionController.java | 5dbe826b2b2f7cab009f3f4d88326c9de44dbad6ebf77632d413a0905f7b471c |
| backend/src/main/java/com/jdy/erp/system/security/PermissionGuardInterceptor.java | d5250653612d0cc08a2a776301b20b6bbcff07544ace7b2cc480b383450c2faa |

## 46图逐张目视记录

以下PNG每张实际view一次；后续只复核SHA，没有重看或借用其他run。文本列为对应同名txt摘要。

| PNG | PNG SHA256 | 文本SHA256 | 实际可见内容/限制 |
| --- | --- | --- | --- |
| matrix-salesOrder-RA.png | 89ce93448ee0c8e9becafa7e054bb564c2fe759b5a3a1242f1a7075d8315d2c3 | dd0609d557810cc72bedecb24c0c640b8cb1f978c25008def3b07005d8c11c38 | 管理员权限矩阵：RA 被选中，销售 read/audit 两项勾选，create/delete/reverse 未勾选；其余未显示到的下方权限不由截图外推。 |
| sales-R.png | e2f571104e8e077048f6d7504a82d2e631ea4fb4db235c5d34a9ffc9d5de6f8d | 92891568850b54857dc686740d975aebab40da07fd5a399b04bace8dde22b115 | 销售 R 草稿：新增/保存/审核/反审核/删除等灰禁用，引出/打印可见；XSDD000001 自有备注及一行物料可见。 |
| sales-RA.png | 1be7ac1ded0733134979e383883479e8981af72a00bca704c7cfc0f95ac545c9 | 1ba6e754e16e94c4af7ef2e30a4f627cea800375fcb64b0ce906ca087f6f0fef | 销售 RA 草稿：审核可用，新增/保存/反审核/删除灰禁用，引出/打印可见；XSDD000003。 |
| sales-RC.png | dd0384f0a107ae0ea47c603087d20808166a8fff23d5ee9ce0b9b5299fe335d3 | ac24da3f9c58277c089084ffd5783656375308c709683597641b19eb7650bdce | 销售 RC 草稿：新增/保存/选源单可用，审核/反审核/删除灰禁用；本轮 RC 自有备注与可编辑明细可见。 |
| salesOrder-R-document-download.png | 6dbff16b50169ea835dc365ec0dbda46bbefddc07c8fedb00c3c6da1fc2342a4 | 9ed033113710946327324f92229f2348ad55a1e4bb20cdc19b5f891938505ad7 | 销售 R 原单与“引出文件已生成”可见；截图只证明提示，实际下载字节与唯一次数待原 native/CSV。 |
| salesOrder-RC-revoked.png | e20617d3feb023394d3879047d5429ae57d78b7cc59fb557adb9c894eaf2847d | e36982c0c68904c35de0d950d113b7abd76a9bd4a91ad6eac3c5e67f0c209caf | 销售 RC 撤权后只见“当前账号没有此单据的读取权限，请联系管理员”，表单内容不再显示。 |
| sales-EMPTY.png | 5007df504e875efe2e13c24c0a1214d0df6cfdeff34dc01446b306c87b42492e | b272bc99aba9ffb6d2915545d661945a61f57b0e9bfa528574cdeb28fac3497f | EMPTY 角色仅见首页工作台；本轮账套标题及角色可见，没有销售单据表单。此图不单独证明网络403。 |
| sales-RD.png | d9f2e391f085aa69f40e7e8a90d5e9e1d8c18dccc452365f469886c94425a33f | 884b567bd583391b026510782f75d23f4d42347333b0bdd1ea51329f8edb950f | 销售 RD 草稿：作废/删除可用，新增/保存/审核/反审核禁用，显示当前角色无权审核提示；单号XSDD000003。 |
| sales-RV.png | 6ebccd965f06f868ea441f2b1f5da4a8ca69a49db355206ec16b0f2720763346 | c245f4c6c1dccd54137f8725d63dc05ac259a988d19fcad5e2f86b41ad4185b3 | 销售 RV 已审核单：反审核可用，新增/保存/审核/删除禁用，引出/打印可见。 |
| matrix-purchaseOrder-RA.png | e29f9f5a09217569852a5a510b8e1a228b36ffde4dd1772bb9a534346080286f | 991fb9f274e2b69b91fce3688b1de3bf6583a535bf0db19b1b11ff9c3f51f3f2 | 采购 RA 权限矩阵：仅采购订单 read/audit 被勾选，已勾选2项；sales权限未勾选。 |
| purchase-R.png | d69de43b03152b7a560bda952b17eebc1fcf298f56d045c1997d550fc38456ee | e50bc076f3bb52558e0a5db07f56274f959d3746838f80a6b874eba91ed6c9d5 | 采购 R 草稿CGDD000001：新增/保存/审核/反审核/删除禁用，引出/打印可见；采购净入库规则文案可见。 |
| purchase-RA.png | 244edb9bf959f3be57325a6b176dc127b7cfbbf65bf55513c9fddbc3ca40e9dc | 3d9948fad7166d6342c103f190bcecf08e25b44d9510439abcc32c990d6b3e79 | 采购 RA 草稿CGDD000003：审核可用，新增/保存/反审核/删除禁用。 |
| purchase-RC.png | d20e04d9d8d3610d51633716741a6ad2bcf6297a94d4ea7708ff0993d2942bd5 | 84c4e692a481196f512edacd958e478f4c6db1afb5338cfac42cf43e4467a226 | 采购 RC 草稿CGDD000003：新增/保存/选源单可用，审核/反审核/删除禁用；RC自有备注可见。 |
| purchaseOrder-R-document-download.png | c285c9ef51d7bcee846432f68b5def897243c33445109c58586499ae6a950c50 | 370a7fae3193d61d55b419f1dbd42a483346385f2bbf0835e7ab033ed1cc6563 | 采购 R 表单显示引出文件已生成；实际CSV字节仍待终态核对。 |
| purchaseOrder-RC-revoked.png | e3cdf4b2ee19bd5654d9d708d65e896a2b12626625c61d680e6ac4e0c5b6f67c | e36982c0c68904c35de0d950d113b7abd76a9bd4a91ad6eac3c5e67f0c209caf | 采购 RC 撤权后显示无单据读取权限；表单隐藏。 |
| sales-ADMIN.png | 6c53fa49e5676116905008ca7758cdd8dc539227cd9225bea0980d1cf4339982 | fa85797829fb049672a0fd340ce2d1788e7f031530fd27d780943e9c820033d1 | 管理员销售草稿XSDD000004：新增/保存/审核/作废/选源单/删除/引出/打印可见可用；反审核等仍受草稿状态限制。 |
| salesOrder-ADMIN-document-download.png | dd56ae5d7fc35cc02f1d2c8cea05141e23372a4397a7d13f43435d5e3d9e8487 | 76cf39520e19b695fee912fceda0cefc2501779bd9af7cc41fd06f2f428958d6 | 管理员销售自有单显示引出文件已生成；未显示PDF页面。 |
| matrix-otherStockIn-RA.png | 002d2ca593e42bf8522fee062fa5ecdf1759e762ee306322695c70315308d4c8 | 5a0df03433e383a152790b50891c3510daaa7bbafef1d1b6645194b694880e27 | RA权限矩阵顶部“已勾选2项”可见；库存勾选项位于截图下方，具体other_stock_in.read/audit由同图对应DOM确认，不能声称截图中已目视这两个勾选框。 |
| purchase-ADMIN.png | aa328cd0b233afdeea90d2c7b0f862ae7af892f8eb4a74136b8780a125a396ee | fb2597df31b557d9fd78f1fa9127d67b4aecfb31afffb036abd672d82ef11e80 | 管理员采购草稿CGDD000004：新增/保存/审核/作废/选源单/引出/打印可用；删除在此时画面为禁用，不能凭ADMIN外推所有按钮均可用。 |
| purchase-EMPTY.png | 5007df504e875efe2e13c24c0a1214d0df6cfdeff34dc01446b306c87b42492e | b272bc99aba9ffb6d2915545d661945a61f57b0e9bfa528574cdeb28fac3497f | EMPTY只见工作台与本轮账套，没有采购表单；网络拒绝待原生断言。 |
| purchase-RD.png | eb1982ba0d949b26c1733c7576087e28bcd7c2f411657ab6d23d09c1c74d9635 | aefc5706813ee381a6aebed8716aa5f558f36ae81d8f4d899ff476455085b656 | 采购RD草稿：作废可用，审核/保存/删除禁用，显示当前角色无权审核或尚未保存草稿提示。该图不证明删除动作已成功。 |
| purchase-RV.png | 397ed0502283a978e89e49154bb4a088a5e9ed018256aaae4e2c0ba46025f814 | e9c9241c3db9936beb54a4c9029c20b6a0b047b7eae20777f715edae0e041683 | 采购RV已审核：反审核可用，其余写按钮禁用；CGDD000003。 |
| purchaseOrder-ADMIN-document-download.png | 6738c743470258c7690b588f0c0ef389b892b3ca17f34c290e634607a656841f | 21a3070b1fe5a7f06c620a8e6c1b98d0d777a225b27b3f6517a879352dea880d | 管理员采购单显示引出文件已生成；同截图删除仍禁用，实际文件待终态绑定。 |
| inventory-R.png | 84b9db7cc6de92c75e0a8cb09bba0811fd6cdd703d6749878ad487e45a42d7cd | 3d57fe5c836876b8e799723dc348583203c2d2fc6caa457bd00deb874fe8132e | 其他入库R草稿QTRK000002：新增/保存/审核/反审核/作废/删除禁用，引出/打印可用。 |
| inventory-RA.png | b22cada912d6d4cebec47ec9495de338e1c3fe82e96fa328c7d3c4b501d18a36 | d8f23525bb4060aa34c02ea9842f126314ab9b19dc5a834b6deade5b57588cff | 其他入库RA草稿QTRK000004：审核可用；其余写按钮禁用。 |
| inventory-RC.png | e5152fba164a75d36affdcb64f49b8bdd2a2feeba09066d1b38307500027cc3f | b1d8a318be7cee6dfc8bffe5ea69a71af6af88c8ede3db03a5460b613c432f54 | 其他入库RC草稿QTRK000004：新增/保存可用，审核/反审核/作废/删除禁用，可编辑自有明细。 |
| inventory-RV.png | eeced6b375e86015f79deb4d58ec565a13ecbdad2e516904510cb8319dce324f | 968eb22c13f0605f167e57de9a65a6d2467c781cfc901f59503fd9cdb4db1d5f | 其他入库RV已审核QTRK000004：反审核可用；新增/保存/审核/作废/删除禁用。 |
| otherStockIn-R-document-download.png | d664f9991fb601747b629d346a8dbcaefc49f5e63dc7919babc0fa442074de1d | a2a99197422295c963ae78eefb649717b0acb66b037317ffd5e7ae02be572eb6 | 其他入库R表单显示引出文件已生成；文件内容待终态。 |
| otherStockIn-RC-revoked.png | 895fa6336e61610f78cd602c128a9c1d84dc32d8eb0563221058c3dc195081fa | e36982c0c68904c35de0d950d113b7abd76a9bd4a91ad6eac3c5e67f0c209caf | 其他入库RC撤权后显示无读取权限，表单不再可见。 |
| inventory-ADMIN.png | 124b00c0adf2ae8471c0ab3baa98551db81b3df92d377f1cb0106f36e9a16bae | acab8373f342cdb6eaa480beee20af9d27b03a3a6f917c447244e264ec3cfe6a | 管理员其他入库草稿QTRK000006：新增/保存/审核/作废/引出/打印可用，反审核和删除当时禁用。 |
| inventory-EMPTY.png | 5007df504e875efe2e13c24c0a1214d0df6cfdeff34dc01446b306c87b42492e | b272bc99aba9ffb6d2915545d661945a61f57b0e9bfa528574cdeb28fac3497f | EMPTY本轮工作台，未显示其他入库表单。 |
| inventory-RD.png | 46ad0147545599221640dcd2e67c759cea96d37b34c6d0464d23c8c3f53a7133 | 6701da343ed34cfb4c93d8dfe23426e1274ba97fe32a2db3d0dc65e897458400 | 其他入库RD新草稿QTRK000005：作废可用，新增/保存/审核/反审核/删除禁用；无权审核提示可见。 |
| materialIssue-R-document-download.png | 05e412d921e5ebcc3819e1969e0fb4cd0a229182ec1e8d1370f008c60d600a9e | 7c6e07d99df1758f0145bdbf182ce942f1ea7cd82fcb540dd8d6925ad5dc9680 | 生产领料R草稿SOUT000001：引出文件已生成；产品信息/来源SCRW000001和子件行可见，未显示PDF内容。 |
| matrix-materialIssue-RA.png | 79f555b0ff91eaf39db3164cb2bf701bf1f87f71456b37d3b10d715b7b8e97f6 | 12e1edef901d14f3f59381c8154e613ddc09b6531f0c86b10b2c9893447fcafd | RA矩阵显示已勾选2项；生产权限位于截图下方，实际read/audit勾选仅由对应DOM确认。 |
| otherStockIn-ADMIN-document-download.png | e4f2ebe285073839fa6a5f015b3fab624150f9db274570e18b7450b7ef35a0eb | c3ac1071e92b623ffe9ed4b12e592b4baacc26f0ce8e48cc8d9526ee3a4c9818 | 管理员其他入库单显示引出文件已生成；实际CSV及响应绑定待终态。 |
| production-R.png | d058845e491560796a86802c82b9da1f4d7279ab416f5d790215a468fb9485bd | f5a69cd0d15210d536add7c88143d84b1e4dadd505aeab703684ea1e935d1a78 | 生产领料R草稿SOUT000001：所有写按钮禁用，引出/打印可用。任务数量20、生产剩余20、子件本次1/应领19/库存101为此画面时点事实。 |
| materialIssue-RC-revoked.png | c3370ff12fbf7dd8a236c4fda7beeddf2530309548696ce1bdcf2dbde7635740 | e36982c0c68904c35de0d950d113b7abd76a9bd4a91ad6eac3c5e67f0c209caf | 生产RC撤权后显示无单据读取权限，表单隐藏。 |
| production-RA.png | 23340ab277310299080443092126554f8b3ca7d754e4023752e6c1918e25e31d | e4c8cf990d84dc4866e3d07d698e9671fe600210a0f8bc8f5e4d8ce936ddb0c5 | 生产RA草稿SOUT000003审核可用，其他写按钮禁用；子件本次数量19与应领19可见。 |
| production-RC-minimal-source-only.png | 97ed3a8a192d88081a62e9842c1d5af4b27d092082de5063ae9bab44d6cdb46a | 2dce24e810e742f6f97d16098bc3cdb8845158cbbe62ddd638150dc10fc4007b | 生产RC选源弹窗实际可见：SCRW000001一行、剩余可领合计19、0张已选、确定/取消；只证明本页可见最小来源信息，网络最小投影待native。 |
| production-RC-source-confirmed.png | 3263d88e190bcab554015a7f91b682c7ae55501d18d19383e6e51e9ffc9927db | cd06b89807bad56e62d18e72837a4349742f0ea4ca8bb1e5b508e944a9f6cc06 | RC确认来源后草稿显示未保存改动、由SCRW000001回填领料分录；HJ车间和本次/应领19可见。 |
| production-RC.png | 4e850589978e5cdd5034b3193077fe423d0a8defc881ca78f5c8543ec4bcfb4c | 98dcc0345c6d0363076e06e8bdf2be78a364179e97c912671ae4204629d7e8ff | 生产RC草稿新增/保存/选源单可用，审核/反审核/作废/删除/下推禁用；单号SOUT000003。 |
| production-RD.png | 20f3876244f4c833e9192957dd20ed584f61b7e45c86e0d95f8ee8441f476aee | 686576bd98fb52803a543406faab883c7eb8b5564c44dcbb024a707e2705ebaf | 生产RD新草稿SOUT000004，作废可用、审核/删除等禁用；无权审核提示可见。 |
| production-RV.png | e783fdade499a2094f0d3af7e82c292f47d3031f1d43581add3da9ff378f3464 | f6e78fc6ab7f58a416388574e160dbb7777d3d1b506f8b5794d977b23379e3b8 | 生产RV已审核SOUT000003，反审核和红冲可用，其他写按钮禁用；截图不单独证明随后动作响应。 |
| materialIssue-ADMIN-document-download.png | 678a065cbef42650808696ee9d313cb66572b669f4cb546149a0fb6a8494353d | e5a71b62bec3cf53129bcc540d0c8e967f07b78dd803b9b701886cc8670d5c48 | 管理员生产领料SOUT000005显示引出文件已生成；新增/保存/审核/作废/选源单/引出/打印可用，反审核/下推/删除当时禁用。 |
| production-ADMIN.png | 227d40aef42c627c7935bcb0762efad33d53a12bc6395a81773465f01d5f8c96 | 8ce8b2a4103b3ce52286f6b236c184983c92e51d6f1ec76e9fec1d5b9d1adf50 | 管理员生产领料草稿SOUT000005及本轮物料/任务可见，打开成功提示；子件本次1/应领19。 |
| production-EMPTY.png | 5007df504e875efe2e13c24c0a1214d0df6cfdeff34dc01446b306c87b42492e | b272bc99aba9ffb6d2915545d661945a61f57b0e9bfa528574cdeb28fac3497f | 生产EMPTY只见工作台和本轮账套，没有生产领料表单；不把此图单独当网络拒绝证明。 |

## 接受范围

接受本次新岗位child与正式selected父的实际业务/可见证据及定义清理，不预写R20最终归档或主A220完成。原四次full FAIL及R18岗位失败保持；这次只有1个selected入口，标准full仍4/4，主11/11、18包12/18不因本报告升级。无第五full、主第12提交、push或后续包授权；A220完成后Goal暂停指令保持。
