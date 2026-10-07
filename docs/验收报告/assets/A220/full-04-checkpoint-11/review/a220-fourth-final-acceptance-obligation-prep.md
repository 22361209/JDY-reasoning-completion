# A220 第四 full 与第11次主终态保存：验收职责准备

**这是终态取证/验收职责准备，不是第四 full、包装器、readiness 或 A220 的独立接受结论。** 当前仅 A220-R15 治理依赖活动，第四 full 未运行；主已保存10/11、full已用3/4，原18包12/18。未读任何未结束 full 目录、private 或运行态；未执行门禁/API/DB/浏览器，也未改 repo。root仍为唯一源码、证据、Git及运行写入者。

本稿承接 `/tmp/a220-final-acceptance-obligation-prep.md`（SHA `ad0ee61c8d8f37ecace0dfbd4c1582c0b7808a7b4a754f5e1a539fbaa91c31d0`），将“第三次/第10提交”准确更新为已获新授权的“第四次/第11主终态保存”；旧准备稿及三次实际 FAIL 不倒改。

## 1. 授权及新来源形成顺序

实际授权文件 `docs/plans/erp-remediation-20261007-fourth-full-authorization.md` 当前 SHA `4adc6923c6877fdfbc06a7bf3b0319952d5d8c879cbe0725010ea58cd7e6c5ff`，记载用户原话“确认追加”，精确批准：

- `user_authorized_20261007_a220_fourth_full`：原有序172项、`node scripts/run-regression-tier.mjs full`、累计3→4、启动即消费；无only/continue/自动重试，无自动第五次。
- `user_authorized_20261007_a220_terminal_commit_11`：主提交10→11；第11只保存这次真实最终验收或失败检查点，不用于功能实现，无自动第12次。
- R14/R15独立依赖不转移主运行和提交成本，也不扩产品、权限、数据破坏或发布授权。

先完成 R15 的精确成对预算治理并独立验收，再由 R14 纯治理交接恢复唯一主 A220；之后才有可冻结的新干净 HEAD/current task/plan/readiness/运行身份。不得把当前 R15 进行中的来源、旧第三计划或本准备稿当作第四启动批准。具体 wrapper/readiness须在新干净来源形成后一次独立审查；source/evidence数量用实际清单，不沿抄旧1049/221。

R14只改 `scripts/a115-metadata-definition-regression.mjs`，已验收 commit `d510a7b7258c17646e317f6047ab567f2d1af0f3`，当前 SHA `dc5e2266625ca24cc23ecc967b58bf1c74346a5ba8f05cfb80d16b5b720c49ca`。其16列精确 field/title/visible合同、39个先合法解析的 AST 反例及整脚本direct03 PASS为0.373005秒；direct03 SHA `f5665020f6c69af04b5305cc1bb78f3ca094f6c0cd4c8331592eb07de50cd892`，独立review SHA `56f537a633658863c46dfef7a342945a58ec712c16f3332455f5baafdc5aee90`。本稿只核该来源及已保存报告，不重复门禁、不重审历史业务。R14前两实现FAIL、第三full A115实际FAIL仍保留；新的静态fallback合同不证明provider优先返回分支、真实UI、全部采购数量算法或full172已经通过。

## 2. 父真实终态由正式结果承担

只有本次原父terminal、completion、正式latest/保存parent和关闭回执齐备时进入最终验收。核原172脚本顺序全部执行、selection.mode=tier/requestedScripts=[]、无only/continue，172个entry均status0/ok、bad/skipped0、原exit0；父run、新目录、前后latest/runId、开始结束时间、原PID/终态、plan/readiness/task/wrapper/source pins精确绑定。

保持父十项：preflight/postflight、auxiliaryFixtures、processOwnership、dockerLeaseClosure、executionIntegrity/strictClean、suiteLock、suiteIdentity、secretScan及逐entry共享原状态；父进程和canonical终结、原8容器11卷及本次冻结应用监听/cwd/lstart/fingerprint前后成立。wrapper须先留原终态与latest-after，再作诊断/来源验收；取证拒绝不能自动恢复或重跑。

任何entry失败/缺失时保留精确执行前缀、失败项、未执行项及消耗4/4。父十项只能证明既定共享保护边界；未知失败入口另列 failedEntryBusinessClosureProven未知、safeToContinue保守false，必要时另存有来源的安全补充，不能改写原close或自动第五次。若wrapper因未发布formal而拒绝，不能构造172结果。

## 3. 最后 A220 角色 child：先按真实字段绑定

当前 manifest仍原有序172、最后一项为 `scripts/a220-document-role-regression.mjs`；该源 SHA `e4115ee4b419bf8e44cdd7d0ea8f0008a955098dfd3eb3915bc698a54828243b`。后续须复核它及22个真实 sourcePaths 是否保持本次冻结，而不是凭旧R5的整体同源假设。

**真实布局是 stdout.run / child.run、token、endedAt，不是其它入口的 runId/finishedAt。**

1. 从该正式父entry的原stdout解析唯一summary `{ok, run, matrix, failures, cleanup, result}`；run必须形如`A220-<16位hex token>`。
2. result精确指向 `verification/a220/roles/<token>/result.json`。读取该独立文件，固定path/SHA；child.run与summary一致、token与目录一致，`startedAt`—`endedAt`位于entry真实窗口，elapsedSeconds与自身时间相符。
3. 本父该script只有一次entry且status0/ok；其 invocation.runId=本父、childScript精确、available/sealed=true、partial=false。绑定实际本次sourcePins数组22个唯一路径及SHA，且sourcePinsUnchanged=true；不能补造child没有的父runId字段。
4. summary.matrix=child.matrix.length=28，summary.failures与child.failures代码一致且空，summary.cleanup=[true]与唯一child cleanup相符；child.ok/businessComplete=true、无failure。其它assertions记录按本次原数组审查，不与necessary97集合混成同一种计数。
5. 不依赖固定 `verification/a220-document-role-regression.json`；父artifact保护可能恢复其旧canonical，不能把固定文件当本次唯一result。所有新图/CSV取本child目录，历史R5仅作已审前置。

## 4. 28组合与46图：按实际角色含义验收

matrix必须恰好为 sales/purchase/inventory/production 四代表 × R/RC/RA/RV/RD/EMPTY/ADMIN 七角色，28个组合唯一且ok。代表分别是 salesOrder/purchaseOrder/otherStockIn/materialIssue；不是所有业务模块/13组路由都在此child重跑。

结合matrix、assertions和新图/DOM核：RC保存但不能审；RA真实audit不先POST draft；矩阵只选R+A没有复制C/V/D；RV反审；RD销售DELETE、其他三个代表按既有能力void自有草稿；EMPTY无App入口且真实API/列表/详情/输出拒绝；服务端撤权后focus刷新、保留handler/实际App直入均失效。生产RC固定选源的remaining19/单行确认无业务write，任务详情/列表仍要求task R；任务CSV/HTML的400只是当前不支持，不能当缺R拒绝证明。

当前成功路径应产出**46组PNG+DOM**，可从调用结构独立核数：28角色页 +4个RA权限矩阵页 +8个R/ADMIN整单下载后页面 +4个RC撤权页 +2个生产RC选源页。需要46个不同路径/scene、全部真实PNG与DOM hash与artifacts相等，screenshots列表与PNG型artifacts一致；实际尺寸从PNG读取，不把旧图尺寸/旧计数代替新文件。

PNG artifact真实字段为 `path/sha256/dom/domSha256/width/height/actorId/role/permissionSet/accountSetId/snapshotSha256`。按具体scene核当次账套、actor、角色权限和单号；注意RA矩阵页由admin操作，artifact.role不应被错误要求等于被编辑RA角色。所有关键页面需独立可见审查并指向本次hash，不能只“存在46文件”便接受，加载中/裁切/无关页面必须如实标边界。failure-page或OUT01图不能凑成功46场景。

## 5. CSV和打印：不同载体分别绑定

四代表的R/ADMIN各一次，共8个输出组合：

- **8份列表CSV**：artifact.kind=`actual-list-download`，path形如`<documentType>-<R或ADMIN>-list.csv`；核文件真实存在/hash、CSV含本组合实际单号，来源为浏览器download.saveAs的现有代码路径。
- **8份整单CSV**：kind=`actual-document-download`，文件`...-document.csv`；核downloadCount=1、文件sha256=responseSha256、建议文件名=`<output-type>-<本次billNo>.csv`，内容属于本自有单据。HTTP200/toast不能代替真实下载；A220-OUT-01若出现即保留失败。
- **8条打印事实**：kind=`actual-print-popup`，domain/role恰好上述8组合，blobPopup=true、bytes>0、responseSha256合法。当前代码已等待实际PDF200/完整body、`%PDF-`签名及真实blob弹窗后记录，随后关闭弹窗。**此artifact没有path，也未保存8个PDF文件或打印页面PNG**；不能因此虚造路径、称已归档8份PDF或已验纸面打印版式。只能接受源绑定的PDF响应/弹窗事实，缺失即留证据限制。

正常成功artifacts按当前源结构为46个PNG型 +8列表CSV +8整单CSV +8打印事实，共70条；这是核对本run完整路径的辅助数量，不以凑数量代替scene/domain/role/单号/字节匹配。CSV/print记录没有PNG型全部身份字段，应通过同child目录、名称、domain/role及matrix/页面映射绑定，不能臆造字段。

## 6. 角色 child 自身完整清理独立于父十项

要求unknownWrite=false、recoveryFailed=false、clientsClosed=true、ownedRolesRemoved=true。cleanup数组恰1项，ok=true、errors=[]；loggedOut/drained/businessRemoved/identitiesClosed/schemaRemoved等实际回执成立，exactRows按该自有账套实际图保存。

controller实际evidence须核 attempted/ownershipVerified/ownershipRecheckPassed、clientsClosed/requestsDrained/identitiesClosed/removed/ok，以及otherAccountsUnchanged/sharedAdminUnchanged为true；registeredActors、drainedActors、closedActors用本次实际非负整数，三者一致，不硬写旧运行人数。它们来自精确账套/metadata/依赖/全行CAS和RESTRICT移除路径；不读私有账户状态来补造公开缺失。

protectedChecks需包含business-complete、roles-restored和final，四代表各角色保护检查完整；原公共sys_operation_log前后等值由冻结成功代码路径承担。cleanup失败、未知write或schema保留时，不用父auxiliaryFixtures闭合替它升级PASS。原保护针对原表行摘要、角色和catalog，不覆盖PG序列计数倒回；编号和已知余额补偿边界照实保留。

该child在一个新自有账套核session tenant、原账套roster/原行/共享admin/权限目录保护；不是完整双账套交叉读写矩阵。13组/180路由、旧/通用输出别名、固定selector字段/搜索/过滤/排序、迁移旧新角色及原子性等继续由原已审分层证据承担。

## 7. A58/A112须为第四 full自己的child

沿已审第三wrapper的专用绑定思路，但从第四正式父新entry获取唯一summary、精确独立child路径/hash、sealed invocation、时间窗与来源，绝不把第三full/R3/R12的child当第四证明。

- A58：本轮13断言/4新PNG+DOM、create/reset完整200、generation递增/新密码精确身份角色账套、ordinary exact cleanup/negativeCAS/residue0、creator物理删除；known-write/client/operations0/adminRedis分别核。invocation的Docker pending是事件差数，不能机械要求旧第三pending1变0；按原watchdog全部intent ACK和父lease proof核清，实际值照实保存。
- A112：本轮27CREATE/26AUDIT、两条精确自有POST acquire/settled200、unknown/intents/locks零、CLOSED0、original/final pending/rejected0，COMMIT58=56业务+2锁/预留8、actor闭合、105后验及9个本run scene/hash/可见审查。原锁取**本child `fixtureBaseline.protectedBefore.doc_edit_lock` count/SHA**；实际恢复整数0..本次count且结合完整105/全行CAS/精确恢复后验。不能硬写第三full的33/恢复4或旧selected37，不能从旧run补证。

这些证据只支持相应入口范围；未知其它失败业务仍须独立判断，父十项不等于全库从full前完全不变。

## 8. 必要97、旧分层证据与不能关闭的义务

本次不重验necessary97或原直接门禁。新plan应承接精确97=旧95+08b2、既有direct适用性以及R14仅静态测试/R15仅治理的精确delta；旧closure的旧HEAD/plan和历史失败保持原绑定。不能称整个旧执行来源与当前全部逐字相同，也不能将full PASS数与necessary97相加。

原A217单字段、两处isolation测试合同及真实08b、R1整单输出/R5四代表、角色/迁移/tenant分层证据按原已审限制引用。A162六图加载中/裁切不能关闭A210加载完成或501等剩余义务；A198旧固定图、A167 pending9未逐ID归因及A153/A186/A199等限制不因第四full通过而消失。A224四链可见最终验收是另一包；A220四代表权限验证不代替它。R14静态PASS也不是新的采购浏览器实测。

## 9. F095仅在主验收真实成立后做最小更新

当前feature-delivery-status SHA `21ef87adccd5ec1f3715970dd5772dbf55e22d5a5bc4de468595313657d97da3`；F095仍verified/A3/published、role-permission-settings；entry/backend/permission/browser已verified，auditLog/automation为unverified。effective-scope SHA `8c104f0d8541c066bdcbf1c5dfcd4466f5c1c8f1a824f01cd6dcb032e33ef82b` 与manifest SHA `a3a9367fec560d838551e2bf69d214f3a4062f24afabe76d33a10d4c06bd703e` 当前不变。

只有第四真实172及上述新A220/A58/A112、原适用义务和独立review全部满足，才允许第11保存中：

1. 保留F095 state/level=A3/exposure/surface/catalogEntryIds及既有能力状态；保留A54/A55/A56证据，追加可达的本次A220**最终验收报告**。
2. 将“默认放行风险整改完成前不得提升A4”的旧时点缺口改为已验收范围及仍未完成维度的准确文案，例如：“A220已在冻结的13组权限、既有输出/固定用途与四代表岗位页面范围验收；auditLog/automation仍无独立完整交付证明，维持A3，范围外能力不随本包升级。”仅在这些事实实际成立时采用。
3. 不将auditLog/automation改verified或not_applicable来凑A4；自动跑回归、audit动作或精确清理日志不能证明这些交付维度。F096/F097及其它能力、effective scope、manifest不动；若改updatedAt，只写真实最终保存时点。

若full或新child义务失败/证据不足，第11只能保存失败检查点；不写最终验收，不进行以上成功前提的F095更新。没有无条件A3→A4升级。

## 10. 第11次保存与历史

真实终态后按职责分开完成父/来源闭合、A220角色业务与输出/图、child自身清理及A58/A112专项独立review；用现有审查分工，不新建通用全child框架。root最后一次检查新增归档完整性/敏感信息、报告索引和当前文档治理，形成可审核保存对象，不重复未变业务门禁。

成功条件全部成立且**本地第11提交实际保存后**，才可把主A220记为已验收、原18包12/18→13/18；提交前只写拟第11，不提前报已提交。否则明确失败项/未执行/安全范围并保留主未验收。第11只终态，第4次启动已消费4/4；失败不授第5或主第12。

原三轮不可改写：

| 原父run | 实际结果 | 父SHA |
|---|---|---|
| feed1155f5d743b3abf9b5a45310daaa | 50PASS/A58FAIL/121未执行 | `7b82a931684d8e0495344fffd88c5d912447efc389504b1806829ac1f41fa038` |
| 5c16e44b2f09466f99f10de69cb26e61 | 97PASS/A112FAIL/74未执行 | `8c414b227b7c2e2ebca1539c9f998fad5bf86bf344b4900c37b1c5e4af566d1d` |
| fc122319306d4a38a772893b066425ed | 100PASS/A115FAIL/71未执行 | `e19efb147f2273fdff3f2890f1cbc1c2eb277f0080c787c4186b928244c50db9` |

第三closure null/false和另存静态安全补充各自原样保存，全部旧selected/实现FAIL保留。交付分别报告实际full墙钟、主/依赖提交和full额度；没有本包增量token统计时写不可得，不把累计Goal计数冒充本包成本。A221当前不激活；A210、A221—A224仍按独立任务义务推进，不push、不上线、不将本机验证称生产发布。
