# A220 第四 full 真实失败终态及 A58/A112 闭合独立审查

A220_FULL04_PARENT_AND_OWNED_CHILDREN_ACCEPTED_WITH_FAILURE

结论：本次指定范围零阻断；接受正式 full 的真实 FAIL、其既定父级收尾及本轮两个指定 child 的业务/清理证据。**不接受 A220 主包验收，不判 A163 业务安全，不宣称整库零残留或安全续行。** 原 closure 的 `failedEntryBusinessClosureProven:null`、`safeToContinue:false`、`allPassed:false` 保持。本审查只读公开正式结果、冻结/当前源码、已有直接证据和13张本轮图片；未读private/原日志，没有测试、API、DB、浏览器、进程或运行态查询，未改repo/verification，唯一输出为本报告。

## 1. 正式父、额度和来源绑定

- 实际父 `eafab1a46f3147f5ab80a5b03748f8ea`，被测 HEAD `be77ba297f564a83d191c8c8a0f28c7e551a8325`，parent PID68179。
- 唯一命令 `node scripts/run-regression-tier.mjs full`；mode=tier、requestedScripts=[]、tier/resultTier=full、continueOnFailure=false、strictClean=true。原172项唯一有序列表在 manifest、frozen plan、intent和parent selection中逐项一致。
- 正式120条结果恰为原172的连续前缀；前119均ok=true/status0，第120 `scripts/a163-cash-transfer-regression.mjs` ok=false/status1，其余52逐项等于原后缀，未执行不是FAIL。所有entry时间单调且串行。末项A220角色脚本尚未执行，无本轮28组合/46图/CSV/print/角色cleanup新证明。
- wrapper意图09:07:15.641457Z，parent开始09:07:17.471Z、结束10:18:30.759Z；原terminal于10:18:32.443174Z记录exit1、4276.801487秒（71分16.801487秒），close10:18:45.864312Z。terminal全部字段与completion相同。metadata完整；父已退出/canonical不存在按正式completion/close记录核对，不冒称重新查进程。
- latestBefore仍绑定第三父 `fc122319306d4a38a772893b066425ed/e19efb14…`，latestAfter和本次正式原件SHA完全一致，读取时canonical latest文件亦同SHA，排除旧结果。
- 1050 source pins、364 evidence pins及accepted readiness中的2个review pins逐项当前字节匹配，无缺项/不符。frozen task与当时docs12相符；执行wrapper等于已审候选。三个旧full原件均以原SHA保留，本轮未把旧FAIL改PASS。
- 此次119PASS与原必要97不是同一个集合，仅交集55；不相加、不回写必要97证据。主当前10/11、唯一full已消费4/4、原18包12/18；第11只能保存真实失败检查点，不能自动第五full/主第12，不做成功F095更新，不提前A221。

| 正式对象（均在 `verification/a220/final-full-04/`） | SHA256 |
| --- | --- |
| parent-result.json | `0cb9ca7a96030b2b7f47ac3cb0c3bbb12a51d30e2ea81821b693a5c209ee1c17` |
| closure-review.json | `5c1db0656a290c9bd6043a19d2923c0ea60aea8cc9167585ab3616f7c16f2ba0` |
| terminal.json | `831026d31cca7a6f8a104d81122d2fdc6f7e7658e250d57291faf1794cabed01` |
| runner-completion.json | `51ba4211e696cd5801dc5b23c0a41d7ebd4f6990b1b5b781505294a707a1c750` |
| intent.json | `4d68e98a21e6fe400ffbf0e0173c1da2115e2ab2027d97209b449b45e3439139` |
| frozen-plan.json | `3930631e8480cc3c1dc5ae4c3973a0e27fbdc594283f85c9cf2a573932ab840a` |
| frozen-readiness.json | `695e79a72a61079894c7c157d5cd3d5ee921bb2da462a043dd9c454335f7a23a` |
| frozen-task.md | `b19291f5a798054af46af309c246bcfa0c2c784f645591ada98831471d522d04` |
| executed-wrapper.py | `15e8eb0aede839450823792a610b0c1f347fc87859cd9ab9d6fc8d03c317df3e` |
| runtime-before-safe.json | `fa261dfccc6f03bba27d82c475b6152ddedd3cbaac9af8baa817b9e32562f3b5` |
| runtime-after-safe.json | `69bdd054dd74869dd5d6878ad1b892dd803b4728b3b77f6f132a7759ee864883` |

## 2. 父级收尾的支持与限制

父preflight/postflight成功，原角色矩阵和security settings及cleanWorktree通过；auxiliaryFixtures.closed、processOwnership.complete、dockerLeaseClosure.complete、executionIntegrity.complete/strictClean、suiteLock.releasePrepared/releaseCommitted、suiteIdentity闭合、secretScan与逐entry sharedStateInvariant均满足原十检查。secretScan记录ok/residueFree，公开错误/暴露/残留集合没有新增失败事实。

runtime-before和after公开回执分别09:07:15.550970Z、10:18:33.333733Z，均记录原8容器/11卷、注册应用监听和指纹不变、4 URL HTTP200；绑定相同恢复proof `35ab713e1fc1f44d92487599f79d4ac944837c9abd90951f406361c5e241afca`。冻结plan是原backend4725/frontend5030及其cwd/lstart，父preflight实际direct/frontend fingerprint皆为 `1123fefb5b7d54a5c0fbd684b9aec349f4309479926cd98333f9e7d850504505`。本次仅核公开实际回执，未重新探测运行态。

父suite身份是既定 `suite-tombstone-admin`：runtimeAccessCleaned/closed=true，retainedDisabled/reusableTombstone=true、principalDeleted=false、forcedRedisSessionCount=11/errorCount0。它与下述独立A58 creator/A112 actor物理删除不同，不能统称所有父身份物理删除。十项父级保护不证明未知A163的业务副作用或孤儿来源已经消除；其独立诊断由另一审阅者负责。

## 3. A58 本轮实际业务和普通身份闭合

正式entry窗口09:25:19.446–09:26:20.623Z，status0/oktrue/空stderr；本轮唯一child `356e444be1a341c6a8b80ee06bada0fa` 在09:25:20.900–09:26:17.259Z完全包含于该窗口。完整stdout JSON的runId/result/13断言/cleanup与独立 `verification/a58/356e444be1a341c6a8b80ee06bada0fa/result.json` 及父目录副本精确相符，SHA `67c52fc5557eff02646c61d81b5bb9986bbae994982d34aab220907ab02ea092`。entry的sealed/nonpartial invocation绑定本父、本script，62329bytes/SHA `ec4ca13a05920823f710f2c044efe413cd8bf23b7f55d164f2ec5cd30ee68ac7`。

13断言和6项精确响应支撑creator登录、普通UI创建、初次WAREHOUSE登录、管理API403且菜单无入口、普通退出、creator重登、精确目标重置、完整PUT200 body终结、credential generation0→1以及新密码再次登录。resetSession是精确本轮username、WAREHOUSE、BLD-TEST/public、authenticated=true/status200；不从截图推断明文密码。45条公开request全settled、failed0/originMismatch0，businessComplete=true，recoveryRequired=false。

ordinaryUsesServerFence=false如实保留：普通UI身份走自己的精确状态/CAS闭合，非冒用fixture fence。cleanup.identity实际identityRemoved=true、exactRoles1/exactGrants1/exactLogs4、negativeCASRefusedWithoutChanges=true、residue0；adminDrained/redisEmpty/clientsClosed=true，unknownWrite/closureFailed=false，原operations pending0/rejected0、failures=[]。creator独立cleanup物理principalDeleted/closed/runtimeAccessCleaned=true，retainedDisabled/reusableTombstone=false、forcedRedisSessionCount0、errorCount0。当前主脚本的真实finally先客户端/原请求收束、creator fence、普通snapshot及Redis0、普通精确删除，再creator cleanup，原公开结果与该序一致。

**invocation边界：** A58 sealed Docker ledger仍是62intent/61completed/pending1、spawn pending0；parent dockerLeaseClosure.complete=true单独成立。未读原私有ledger/ACK，本报告不把pending1改0，也不声称已经独立逐ID检查原ACK；这不改写普通身份和creator已明确回执的闭合。若归档另提供精确安全ACK投影，应作为独立补充，不覆盖原事件计数。

A58本轮4图均实际查看（1366×768），PNG字节/尺寸/SHA及4个DOM SHA逐项相符。创建及重置页为本轮目标、WAREHOUSE/BLD-TEST，密码区已遮罩；低权系统菜单无管理项；重置后新登录落在本轮仓管主页。图片只是对应可见状态，HTTP200/代际/清理由以上独立结果证明。

| A58 scene | PNG SHA256 | DOM SHA256 |
| --- | --- | --- |
| created-user.png | `16ce8ed175cd480f79c884534ea606c1367f024e4fe70a1b9be9009557cd78ae` | `939fc47604f963c5ff905191f931ab32927d59a7b8e03f32d00ad30c708d194c` |
| warehouse-management-denied.png | `8a6ab923977eb0e5973f54d8872c2208d3a9db3a901900034d57b60fa1990dbe` | `735d3c6a9bae0752f0cef023258d8cfd2693bfa479a536e56c49b033f8cd419e` |
| password-reset-confirmed.png | `195a4f6fc157fe9752994ae4d997d56e258a2775b017920064428f7766f3a118` | `45cd8fb790a764fcf79eea61517dcdd42e64ce2fbf4fa7a3623fbfa36f876426` |
| reset-employee-login.png | `3916d095ea676e907161d54706e5d5d4049f1115eb4ad5f4bb5de85997e25759` | `a8b1a035398b1c8fbaa2295c5306f4d7099cfc1dc81f44d4fa25e532e003e205` |

## 4. A112 本轮实际UI、业务清理和动态原锁

正式entry09:40:08.580–09:42:20.056Z，status0/oktrue/空stderr；本轮child `7c39686c-a5d2-4581-b184-394795c5de18` 为09:40:10.036–09:42:16.194Z。stdout完整JSON runId/resultPath/quote/screenshot列表与公开独立 `verification/a112-7c39686c-a5d2-4581-b184-394795c5de18-result.json` 及父目录副本相符，SHA `7c5f6818854454eab0d5f0c237057f0117070fe9f2f0bdde1812cf42d637ddbb`。runnerRunId实际null，runnerIdentity.mode=run-scoped；父绑定来自正式entry/stdout/独立结果及时间，不伪填父runId。sealed nonpartial invocation为157428bytes/SHA `bc0ca64a757724457288f25acfb88380d2f25a519055da110ff85449d5c68540`，156intent/completed156/pending0、spawn pending0。

对照实际child核对close的13项业务/闭合检查均有对应字段支持：本轮25订单+1报价+1通知（27 CREATE、26 audited），唯一UUID/billNo对应报价XSBJ000009、基准订单XSDD001096和通知FHTZD000514；create unresolved0、unknown=false。24浏览器请求全部settled且成功，唯一两个POST分别为自己的salesOrder/XSDD001096与deliveryNotice/FHTZD000514 acquire，均完整已知流程200；acquiredLocks2/unresolvedLocks0。

fixtureCleanup实际COMMIT回执为58=56业务行+2自有锁、reservationReleased8、protectedTables105、originalExpiredLocksRestored4。原锁基线从**本child** fixtureBaseline.protectedBefore.doc_edit_lock取得：count33/SHA `7cba3a33b9b9bb0e0fb5fb756f1d34c1039f88227c11342057a1356b58da27e0`；4处于0..33内，且完整105后验成功。没有用第三轮同样count33但不同摘要，或旧selected37作为本轮期望。

原rowsProtected/numberingPreserved/actorLogsPreserved/ownedGraphAbsent=true，quote精确UUID图已清空；补偿只解除确证8预留，balance version/time前进，编号已知推进保留，**不是倒回旧metadata/序列，也不是整次full所有业务零变化**。两阶段operationClosure/finalOperationState均pending0/rejected0，requestFence=CLOSED/activeCount0。actor.cleanup在客户端/原请求/fence已关闭及业务清理成功后使用既有allowForcedRedisRelease，实际forced1、principalDeleted/closed/runtimeAccessCleaned=true、retainedDisabled/reusableTombstone=false/error0。最终originalStateClosure ok=true/protectedTables105/actorLogResidue0/businessGraphResidue0；此回执在actor退出后取得，未借旧selected04补证。

UI结果保留原稀疏1行、密集25行、32px行高、body801>388滚动、单列150→194且其它200/130不变、页签重开XSDD001096/CP-001、空新增行product/warehouse空且qty/unitPrice0、过滤右距2与delta0、库存三列实际横滚可见等检查。9图均为本batch唯一文件，逐图查看并验证字节/SHA/1366×710尺寸。报价/订单各自过滤、稀疏填充、密集滚动、独立列宽、页签状态、明细无序号/分录保序号、横向库存列与回左对齐均在其场景范围内支持结果。

**可见限制：** new-line-blank图的物料下拉仍显示“正在查询可选资料…”，它只能支撑新行字段空白，不是候选加载成功证据；不提升A210加载图等旧范围。A112没有声明9个独立DOM文本文件，布局/值由其本轮result中的测量字段绑定，不补造DOM产物。

| A112 scene（共同本轮后缀 20261007094010-7c39686c-a5d2-4581-b184-394795c5de18） | PNG SHA256 |
| --- | --- |
| a112-quote-tab-own-fixture-isolation | `600a2ae1c492b5b39f64fe69861cc40f00870136466a5fbdf2cb792ccda4790f` |
| a112-a112b-header-sparse-fill | `67f4dbe7b3371f004852015833b1238ce8d1a3b056130e2ec0da653c2c7761bc` |
| a112-a112b-header-deterministic-row-scroll | `797e5e87045303e189dccbfaff3c21054558e7fa415b51845b2c81e96d376819` |
| a112-a112b-header-independent-column-resize | `9410e69247b3038681f976c3d184a744a1e40b6c9ebd90221b5f33c937248087` |
| a112-a112b-tab-state-preserved | `c8ddfe66b8a07714216eacb4c36aebcbee5ea6c5c782445daded13679b68eb19` |
| a112-a112b-new-line-blank | `1108a890f0970e01b98e7e2bf564197f6c85942384f621cfec226b76a355f6c1` |
| a112-list-filter-alignment-no-seq | `bb31b520ad21bf92678a98b3ec6e84fa63d7785851b694eee8fe6116dfe80b90` |
| a112-entry-stock-columns-horizontal-scroll | `fba93a3bfea9470ff913e7ab529b95f7886987de17243e4809954b5dba18546d` |
| a112-entry-filter-alignment-seq-kept | `81e833839d99316a3663fa612f2bf4af225d5803dc054d71f972b50840228175` |

## 5. 来源适用性与结论边界

A58 main冻结SHA `b2d545cdb828f8b1cc2f5efe48a3343f0eac5edf4ddf644f83c130c2958bbc02`；A112 main `0abe7572abb40f3c5dbdcb2a4c87901e11f4e784167bc62fb6f7b223d67db6ff`、helper `46718032cd8b0fb2cc5f34753112fc91b09452f48c5901ff61795e25c5ded37a`、offline `eedda29dd034594c439afbd83c2a1714c8bc0e753e667e69e49b9e46810bff06`、PG `67afde93bf69386f51a9316e49f4ea13445623ba9e5aa2fd2cb0c39dbd1bd9b8`均与实际plan/current同字节。原78离线结果 `f477c3690dce8b3bb5f2fd642c2d8a67e97e37b2d06370f235a22a4b647f2573` 与真实PG13 `7d20f03e72c549cfcfc96807f93ad17b0c52c13e0a70ea2da4626ae6c7d62517`可按既有审查承接，未重跑；PG模型9行/restore1不改称本轮真实58/restore4。

接受范围到此为止：正式第四FAIL与指定父/A58/A112闭合证据可保存；A163根因与业务安全由独立检查另记，原null/false不变。A220末角色义务未执行，不能宣称172PASS、主包完成、13/18或成功F095更新。原三次full及本次FAIL各自保留，累计full4/4用尽，无自动新full、复跑119项或主第12授权。
