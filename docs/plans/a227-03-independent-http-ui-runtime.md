---
taskKind: governance
roadmapItemIds: []
roadmapGateId: null
taskId: A227-03
timeBudgetMinutes: unbounded
goalTokenBudget: 15000000
maxCommits: 10
maxConcurrentSubagents: 3
maxTotalSubagents: unbounded
maxFullGateRuns: 0
outOfScopePolicy: record-and-stop
---
# A227-03 独立HTTP/UI运行环境与A86剩余义务

状态in_progress；2026-10-26，基线e8564791，开包工作区干净。沿用全测试治理与Docker启动授权，A227-02服务/DB部分已通过且独立提交；本包推进已批准的独立运行环境，原A86完整成员和断言保持。A225不进入本包。

## 预算和当前阶段

墙钟/累计代理unbounded，Goal规划15,000,000持续累计，提交最多10、阶段三起实施目标不超过6，并发3子代理；仅无历史委派，默认只读。原3提交软目标因独立owner/服务/应用及认证接线需分阶段验收调整，10提交硬上限和70%停止规则不变。Goal已恢复active，阶段三起累计1,437,052，不重置；旧blocked计数见历史检查点。full0，不push/部署。root唯一写docs/config和共享接线，各独立源码文件委派前明确唯一写者。

当前先做有界只读接线盘点，复用现有隔离运行/认证/子进程/资源/计时helper，形成准确改动清单后才实现。每阶段仅一次针对性门禁；失败或新diff只复验受影响部分，不重复已通过A227-02或fast/full。预期正常A86真实1次、必要失败/中断保护各一次，具体命令和资源身份合同在运行前冻结；不得以计划替代成功证据。

## 交付合同

1. 独属PostgreSQL/Redis与Java/Vite可以使用动态loopback端点，不占用或停止原开发服务；完整运行上下文必须来源可验证，不能由任意环境变量绕过原认证/tenant/fixture/清理限制。
2. JS认证/凭据/SQL/浏览器目标、Python进程/环境、Java回归登录守卫消费同一准确上下文；默认旧路径和旧合同保持，拒绝混合原/新端点及来源不符上下文。
3. 原A86的真实登录、HTTP、UI、业务、身份恢复及清理不变量保持；DB矩阵只复用已验收部分，不能凭容器销毁删除原共享库CAS拒删证明。是否复用旧A86完整脚本，按直接调用图及当前冻结合同决定，不重写业务断言。
4. 能力探测、准备、构建、执行、恢复、清理、落盘及首个有效反馈能分开报告。原A226内部total边界明确；不据JUnit方法时间或缺前后阶段的total宣称完整端到端时间。
5. 成功、失败、中断和身份/端点拒绝边界均有证据；全部资源集中登记、精确清理及独审，业务与清理分判。

## 初始阅读范围与实现准入

直接阅读scripts/erp-isolated-runtime.py、isolated-app-process.py、a86-other-stock-in-regression.mjs、helpers/regression-owned-smoke.mjs、regression-auth.mjs、regression-process-tree.mjs、test-stage-timing.mjs及它们直接依赖的认证/租约/上下文helper；现有相关合同和Java RegressionSharedAdminLoginGuard/Test；docs/guides中相关运行/认证规则。只读调用图调查可以指出必要扩展，具体允许修改路径在实现前记录。

明确不做：原服务启停或原库读写、全仓业务修复、一般测试框架重建、历史大扫描/改写/清理、隐式镜像/依赖下载、全量smoke/area/full、删断言或提高timeout冒充性能、修改范围/交付真相源、A225、push/部署。

当前只读阶段不创建临时资源。实现和运行复用既有资源账本，若需新增专属运行根限定verification/runs/A227-03/<UUID>/，创建前登记意图及清理责任；已有受控runner需要原根时明确复用理由，不能散落/tmp。原服务可以保持exited或running，均按运行前准确身份和状态保全。

## 阶段一冻结：纯运行描述与目标派生

三路只读调查证实现有A207运行器会要求原服务停止并改原容器名，原父/子/认证/Java守卫又绑定固定端点；本包不通过放宽这些旧分支准入。优先复用A226动态端口与tmpfs服务资源、Python已登记supervisor握手、现有租约/凭据与进程守卫。需注意A226 runOwnedProcess当前按全账本判断进程关闭，不可直接并行托管两个常驻应用。

先允许新增scripts/helpers/regression-owned-runtime-context.mjs及scripts/tests/regression-owned-runtime-context.test.mjs，由明确委派的单一子代理写入；root维护本包、docs09/12、总计划及config/test-execution-policy.json新测试登记。此阶段只建立纯数据合同，不接入真实运行/守卫，不创建文件或外部资源；通过不构成独立HTTP/UI环境已实现。

数据仅version=1、kind=jdy-regression-owned-http-ui、taskId=A227-03、runId=canonical UUIDv4、ports={api,frontend,postgres,redis}、containers={postgres,redis}。准确字段集、纯JSON对象及标量类型；四端口整数1024..65535、两两不同且不等于原8080/5173/5432/6379；两个容器ID为准确64位小写hex且不同。要求可信调用参数expectedTaskId/expectedRunId一致。没有密码、签名私钥、cookie、任意URL/路径、skipGuard、verified或部分ready状态。

仅从可信workspaceRoot和已校验数据派生任务根verification/runs/A227-03/<runId>、tmp/private/artifacts、suite lock、canonical 127.0.0.1 origins/JDBC、固定jdy_erp/jdy、Redis DB0、准确容器selector；返回不可变副本。纯函数不验证磁盘/容器/PID，不授执行或清理权限。后续owner adapter必须另核根/ledger/daemon/准确资源及端口/监听进程/源码/读取不变，并通过现有私有capability将描述摘要与suite身份绑定。

当前旧runtimeId与suiteId本来独立，保持旧模式不变。新模式拟每个独属runtime只承载一个suite，使用UUID去连字符作为32hex suiteId；该派生仅数据约定，真正身份绑定/使用及复用限制仍须后续adapter实现证明，不能在本阶段修改旧父入口的随机ID算法。

门禁为一次纯正负合同（内存、无工具/进程/文件/网络），随后新测试登记检查和一次独立review；修复仅复验改变部分。原已通过DB/fast/完整smoke/full均不重跑。

## 直接调用图结论与后续顺序

- erp-isolated-runtime.py prepare要求原PG/Redis停止、四标准端口空闲，且rename原容器；本包的新模式不能以旧ready状态冒充全独立。原State全量比较含健康日志也不能直接套用于仍运行的原服务。
- layered-regression-postgres.mjs的准确ID、tmpfs、动态loopback端口和原服务只读baseline可复用；Redis需同样tmpfs /data避免匿名卷，记录实际NetworkSettings.Ports。A86所需DB固定jdy_erp/jdy，容器内5432/6379不随主机动态端口变化。
- Python Applications已有进程组/nonce/PID/启动时间/cwd/命令、fsync后stdin launch握手和graceful-only关闭。后续优先复用，目录/环境/监听端口取自经验证context，不放开任意env，也不走固定dev-up/down。产品application.yml及vite.config.ts已有端点配置，原则上无业务代码更改。
- 复用现有父入口smoke --only scripts/a86-other-stock-in-regression.mjs选单成员；不把它加入spawned-backend exclusion来跳过套件守卫。父链在执行前先capture Docker ownership/scavenge closed receipts，必须先绑定专属目标，原名容器的lease回执不参与新模式。
- regression-owned-smoke/preflight/auth/child guard/docker lease、Java RegressionSharedAdminLoginGuard及所有失败恢复路径都要消费同一已证明context。A86自建a86_*用户会绕过旧共享用户origin替换分支，新模式须对全部身份约束准确目标；网络guard还要禁止直接访问本轮动态PG/Redis端口，保留经lease的docker操作。
- 当前A86 ordinal71、旧SHA9dfd6abc3a5683844ca7f3131e9f5d827e5d07ffc08ffc92456c49398175a84e；任何目标适配须添加准确旧→新来源兼容并更新当前合同，不改历史matrix或原业务/CAS断言。新import需准入静态依赖白名单。TMPDIR可统一套件锁和浏览器profile，但截图/result另需任务根接线。
- 后续顺序：数据合同→真实owner/进程上下文证明→Docker lease和child guard→auth/preflight/Java/父入口及恢复→A86仅目标/输出适配→准确来源兼容→一次正常A86及已冻结失败/中断/拒绝、资源独审。当前阶段不宣称后续接线已完成。

## 阶段一验收检查点

2026-10-25T22:25:35.573Z：13组纯内存合同一次13/13 PASS、50.785708ms，未跳过/取消；独立只读审查0 P1/P2。helper仅path/util依赖，没有执行能力；当前只有新测试消费，旧runner/auth/Java/子guard均未接线。suite锁候选路径明确为<runRoot>/private/suite.lock，后续Java须显式绑定相同地址。

新测试及其源码摘要已登记，真实登记门禁1,014入口、950未测64未决、performanceComplete=false；不把一次纯合同命令时间填为可信运行器测量。阶段无临时文件/运行根/外部资源创建，清理not_required。新文档链接/任务元数据及diff空白定向核对，旧2236缺链不重跑；DB/fast/full均未重复。开包至阶段检查点实际666秒，含三路调查/实现/审查；当前包阶段提交1/10，full0/0，push/部署0。Goal卡片仍blocked且计数冻结，已请用户恢复自动Goal运行，当前阶段代码按既有授权完成。A227-03整体仍in_progress。

## 下一阶段准入要点（尚未实现）

复用layered-regression-resources.mjs，代码内仅A226和A227-03固定scope，A226默认API/目录/历史兼容保持；A227-03 scope由owner调用显式选择，不能从descriptor/env/待加载state选择任意根。租约获取/释放、RunResources.create/load/constructor/assertRoot与恢复均须携带一致scope/runId/root身份；特别create先拒跨scope或不同run lease，release精确访问原scope journal/fd。普通资源删除继续复用现有身份/路径/句柄守卫。

RunResources.load存在lease-only/空根恢复写入，不能用于只读descriptor解析。新owner只检查自己有限journal，A226 frozen历史例外不能跨scope复用；原recover默认仍仅A226。后续专项应覆盖默认兼容、同UUID跨scope隔离、跨scope/错run lease拒绝、准确释放意图/链接/替换保护、未完成/活动owner拒绝和各scope中断恢复。scope租约不自动授权并行环境或跳过既有凭据协调。下一阶段先冻结准确改动与资源验证方案再实现，未运行真实新环境。

## 阶段二冻结：固定任务资源scope

2026-10-26用户明确已恢复Goal，工具已核active，沿用1,067,957累计基点继续计量。上一轮分类为progress：A227-02真实DB及独立清理、D1/D2修复、阶段一纯合同均已提交，不重置全范围目标。

允许修改scripts/helpers/layered-regression-resources.mjs（唯一实施代理），新增scripts/tests/layered-resource-scope.test.mjs（独立测试代理）及必要的有限真实scope合同入口scripts/layered-resource-scope-contract.mjs（root）；root维护当前任务/快照/时间登记。只接固定A226/A227-03作用域，旧A226默认和历史回执不改写；新scope UUIDv4，未知scope在任何资源创建前拒绝。租约必须绑定准确scope/runId/owner/root及journal/live文件；create不得接纳伪造、跨scope、错run或已释放lease。恢复只能以显式scope与原身份为准，不能从待加载state自动切换根。

验证：一次纯内存scope专项，覆盖默认兼容、根与journal隔离、错scope/错run/伪造租约、准确释放意图、身份/链接替换、初始化恢复及未决不冒充通过；不创建真实负例残留。随后一次新scope真实成功往返，仅一个A227-03 UUID根、一份无秘密合成文件及准确清理；原A226只读基线前后保持、原服务不探测或操作。真实合同命令与资源意图在执行前补齐，现阶段尚不执行。纯合同和真实资源分别由独审核验，改动失败只复验对应项；旧DB/fast/full不重复。

阶段二准确命令：纯专项`node --experimental-vm-modules --test scripts/tests/layered-resource-scope.test.mjs`，以内存fs/ps/安全unlink double执行真实helper模块，不创建磁盘夹具；真实成功往返`node scripts/layered-resource-scope-contract.mjs`，在独审通过且确认当前A227-03根无未决后执行一次。真实入口由acquire登记租约意图、create登记准确UUID根，一份scope-fixture.txt，finally准确文件清理及租约释放；只留resources/result/deletion最小回执。A226根目录身份、目录条目及intent/active ledger只读前后比较，不声称重扫了全部历史内容。脚本明确区分publication前后计时，该scope合同不充当应用端到端耗时证明。

新scope进一步约束：A227-03 create必须携带真实当前scope租约；A226旧无租约合成合同兼容保持。新scope空根/lease-only恢复必须证明原owner已消失；无准确租约归属、owner仍活或身份漂移不得写恢复回执。真实合同在独审中发现的两个本diff问题（cleanup/首错落盘异常跳过lease关闭、最终source变化仅记布尔而未失败）已分别修正并获定点复核关闭；纯VM门禁补对应故障路径，正式真实调用尚未执行。

## 阶段二验收检查点

2026-10-26T01:14:50.487Z：固定A226/A227-03 scope资源接线已通过实现、定向门禁和独立资源审查。默认A226持久格式保持；新scope UUIDv4/真实租约/唯一runId、私有批准的根与owner及lease、journal准确文件身份、显式scope恢复与不可跨域操作均已接线。journal热路径仅lstat，不随每个path/save重复读取历史内容。

首次纯VM合同15/15 PASS（120.559625ms）；随后新增消费runId及低开销journal保护2项，并连同直接受影响2项定点4/4 PASS（74.70825ms）。累计17个不同用例分阶段通过，不声称最后一次完整17同跑；原scope/core成功门禁未重复。新入口登记1,016、952 unmeasured/64 blocked、performanceComplete=false。

独审发现5项本diff P2并关闭：真实合同首错/cleanup抛错仍关闭租约，最终源码漂移必须失败；持久及内存双owner篡改/直接构造不得取得操作权；journal同内容换inode/链接替换须拒并持续核验；消费过的runId不得产生无法关闭的第二租约。上述问题均在真实调用前修正，未出现真实资源失败或残留。

唯一真实命令node scripts/layered-resource-scope-contract.mjs，准确run1a0b8c93-61bb-45a8-be94-2038fd396b5c，业务PASS/清理PASS/首错null/次错空；publication前与through-publication计时均四舍五入507ms，不能冒称HTTP/UI耗时。A226根目录/条目/ledger前后保持、两源码摘要保持；不声称重扫所有历史内容。

独立只读资源验收确认唯一scope-fixture.txt登记身份/删除计划/journal一致且实际缺失；租约创建到准确释放链完整，active-run缺失；父PID31543已退出，限定根lsof无句柄，state/result一致，根仅resources.json/result.json/deletion.ndjson三份回执。无容器/数据库/应用进程或原服务操作。最小SHA256：result af67dea5605b3dfa57dd919a1ef1b421baa495336a35ba7107c88ddbb1ea23d0；resources b293fbdf7305eda8a217d2034021e15c92a3fd5d14f3b45f89b32ea640deb7e5；deletion 595ffa1f42bb2e6e50a3b8ca590080b98e81781d7e96e72b1578fa307f4d5369。

本轮恢复Goal至此实际经过1299秒（包含调查/实施/审查/验收），Goal最新已计累计1,408,379，恢复后截至该计数增340,422，占项目规划15,000,000约9.4%；工具本身未设数值上限，规划不重置。当前包阶段提交2/10、full0/0、并发最多3，push/部署0。当前包及全目标均继续active/in_progress，下一阶段接专属PG/Redis与应用进程owner，然后统一认证/guard/Java和A86目标；真实HTTP/UI、故障/中断、全阶段计时/可信发布、全部测试实测和未来归档仍待完成。

## 阶段三冻结：专属服务生命周期

2026-10-26基线182b819c，当前2/10提交。阶段三先完成真实PG/Redis启动与关闭，随后再接应用进程；不把服务往返称为HTTP/UI已验收。只读核对Docker29.5.3可用，原PG/Redis仍exited，沿用已获Docker启动授权。

允许在scripts/helpers/layered-regression-postgres.mjs增加固定A227-03服务模式（唯一实现代理）；旧A226导出/默认/持久格式不变。新增scripts/tests/regression-owned-services.test.mjs为纯内存专项（明确测试代理唯一写入），新增scripts/regression-owned-services-contract.mjs为root负责的有限真实入口。复用regression-docker-lease.mjs规范CLI/socket身份API、RunResources准确根/资源/租约和既有容器生命周期，不新建通用框架。root维护本包、docs09/12、总计划、时间登记。

新模式仅接受真实A227-03 RunResources，固定PG jdy_erp/jdy及Redis DB0；本机规范Docker端点及daemon绑定、缓存完整镜像引用/准确image ID、pull=never、动态127.0.0.1端口，拒标准端口及混合归属。两容器分别tmpfs覆盖PG数据目录和Redis /data，无新volume/network；创建前登记意图，准确ID/名称/镜像/标签/挂载/tmpfs/配置/启动时间和实际端口登记并核验。凭据只在登记的私有临时文件和进程内，最终删除，不进公开回执。原两服务按准确名称定位并冻结ID/名称/启动/运行状态/挂载/端口等稳定字段，允许原服务运行或停止（不存在仅在准确no-such时可证明），不操作原服务或原库。

门禁一次node --experimental-vm-modules --test scripts/tests/regression-owned-services.test.mjs；以真实生产模块和内存Docker/fs/RunResources依赖模拟，覆盖正确启动/配置与回收、错scope/伪造owner、端点/daemon/资源身份/动态端口漂移、未知创建/删除结果、局部失败/取消和首错/清理分离，不创建真实负例。代码及合同独审后一次node scripts/regression-owned-services-contract.mjs：一个新UUID根、两准确tmpfs容器及一份短期PG凭据文件，只查询本轮服务身份/就绪，不跑业务、应用或A86；正常finally精确stop/rm/文件删除/租约关闭。该入口记录来源与准备/验证/清理/报告边界、原服务不变和两容器准确缺失；不隐式下载、不接纳不明结果。只有登记资源可清理，不扫描或删除其他容器。运行前补齐源码/资源准入检查；成功后独立资源审查。

后续应用阶段准确文件/命令仍须冻结。原DB/fast/full不重跑，full0；原172 full/13 smoke成员及业务断言保持。

阶段三真实运行前准入：22组纯VM一次22/22 PASS，164.33875ms；4项本diff审查问题（计时不能阻断清理、清理/报告期取消不得PASS、单资源错误回执失败仍关闭其他资源、原服务实际网络变化检测）均已修正并纳入纯合同。登记门禁1,018入口、954未测64未决、performanceComplete=false，仍未可信发布测量。A227-03仅原1a0b8c93终态PASS/PASS且lease RELEASED，无active-run；缓存PG/Redis准确ID分别081f1bc7...a1b4171和33d7c9a2...ebfdb，未下载。

本次真实命令固定node scripts/regression-owned-services-contract.mjs；helper SHA256 5146ec1b08b6b903952985a24fcc2388918068ef15a0de9d7807d4f48dd9b1d7，入口b4190fc06a9dcf8fb2667667c712ac93c1c15a4a0e4867b80d2869aa9b546ce8，测试ddfadd7a9bda30d95e90c3594cee56ef9f8a494c2b3ee4b20991eb026f9ec53b。入口在首次外部创建前取得新scope租约并登记UUID根，明确创建两个tmpfs/动态loopback容器与runtime-postgres.env，root负责finally关闭和独审。读取就绪通过容器自身healthcheck和有限inspect，不建立应用/浏览器或业务fixture。结果JSON保存临时计时快照（INCOMPLETE），终端完成计时覆盖该结果写入，终端输出本身/独审尾程不在其中；不把该数据填为全范围可信测量。

阶段三首次真实回执308ad335-616c-4a72-b3fc-11c54d762ea0：业务FAIL、cleanupPASS，完整至result落盘1,278.651917ms（准备970.894958、清理299.974625），0容器/0凭据文件、lease已释放。首错OWNED_SERVICE_DOCKER_COMMAND_FAILED；只读重现定位原服务Go inspect模板.HostConfig.Tmpfs被Docker省略，map has no entry for key Tmpfs。同因只读缓存镜像投影又证实Config.User省略。均本diff模板问题，不是既有业务失败；不隐藏或改写原回执。独审确认resources/deletionPlan为空、仅3份回执、parent PID33198退出、限定根无句柄、租约链完整。result SHA256 8f582bc5ab89b1dac5fb62dd7a705cd8236f106c00d8a62bbc3a7ba70a74d6f9。

定点修正：原服务独立最小字段投影；可空配置用Go index读取；User/PidMode缺省只归一默认空值，非空/危险配置和必需tmpfs/healthcheck仍拒。原服务和两缓存镜像只读投影已通过。首错现在允许追加白名单operation和整数exitCode，仍不记raw stderr/argv/env。新增一组Go模板缺键语义及3个直接受影响合同一次4/4 PASS，70.852625ms；累计23个不同用例分阶段通过，不称修后23整组重跑。独审确认修法无剩余P1/P2。

按本包失败/新diff只复验受影响部分规则，准入一次修后服务成功往返，仍同命令node scripts/regression-owned-services-contract.mjs，新UUID/newlease、同两tmpfs容器/短期凭据和准确清理，无业务/A86/full。首次未创建任何外部服务；本次不重复未改DB/fast等门禁。当前绑定：scripts/helpers/layered-regression-postgres.mjs SHA256 7ba5a86a07721976f35822e30fb582e95251c5fb1d48b274636d93cbd3fc7699；scripts/regression-owned-services-contract.mjs SHA256 b8dd9c72f2752ea1604a5e53b0474894202151ac3400c5d0e008fc9643f0840e；scripts/tests/regression-owned-services.test.mjs SHA256 057675512b27c0d50fb5d14a67159d34e9230d3d328f624d17edc28edc123af4。

第二次真实回执ab800e3e-ba77-4208-a6de-db391f7d1e52：业务FAIL/清理CLEANUP_PENDING，至result落盘2,002.357417ms。精确已创建未启动PG a18594876b33f679200a32038f7fd444379bc761ed58a7f897148d2e2f2aa5a4因CONTAINER_IDENTITY_CHANGED保留；无Redis/应用，runtime-postgres.env已准确删除、lease已释放。只读逐字段检查确认是本diff以JSON.stringify顺序比较Docker map（Labels/RestartPolicy）导致误拒；不是外来资源，不按名称删除。已改新分支比较为递归规范对象key顺序，数组顺序/字段集/类型/值仍严格；独审静态通过。

先恢复清理该run，不启动下一环境：复用现有run-layered-regression recover流程，仅在无文件落地的node模块指令中固定上述UUID/A227-03与容器ID，RunResources.load后assertOrphan、核原binding（仅helper准确摘要兼容）/父身份/资源集合/原回执；原recoveryErrors归档history后closeOwnedRuntimeServices→cleanupFiles→releaseRecoveredLayerLease，原lease已RELEASED。仅当前准确资源允许操作；firstError及businessFAIL保持，原结果完整嵌入新恢复回执，原资源及timing证据不抹去。原result SHA256 6ad87893135fa04dbd503303bdf4539f21565d4947ed992bb1aa666aa8957cbb；旧helper 7ba5a86a07721976f35822e30fb582e95251c5fb1d48b274636d93cbd3fc7699→当前helper 0240ec7399527d688db9663182e1f47c0d354402e9e108e2a1fc2d901c252570。先补纯合同，成功关闭后再独立验收；恢复不得写原数据、创建容器或按前缀清理。

排序修正定点合同：新增Docker map排序组、直接受影响dead-owner恢复及模板兼容组一次3/3 PASS，80.216375ms；累计24个不同用例分阶段通过。准确恢复命令已执行：ab800e3e业务FAIL和CONTAINER_IDENTITY_CHANGED保持；唯一a18594876b33f679200a32038f7fd444379bc761ed58a7f897148d2e2f2aa5a4已准确rm并以NoSuch核验，phase CLOSED、cleanup PASS、新errors空；恢复通过新result落盘2,027.398667ms，不计入原2,002.357417ms。原result完整嵌入recoveryReceipt.originalResult，原recoveryErrors入history，原binding/初始timing保留；当前恢复源码兼容和前后摘要另列，不抹第一失败。

待该恢复独立资源审查PASS后，准入一次仅受影响的最终正常服务往返（同固定命令/资源合同，helper 0240ec7399527d688db9663182e1f47c0d354402e9e108e2a1fc2d901c252570）。这是同包本diff真实适配修正后的补验，不是未修改重跑；仍不执行A86/应用/DB方法/fast/full或任何原服务变更。前两次失败和精确恢复均保留；若新问题再出现，先核首错与清理，不以增加次数代替定位。

## 阶段三验收检查点：服务生命周期已通过

2026-10-26T01:53Z：最终正常run4a335029-ecc0-4a4e-8512-f1b3aa096d6b业务PASS/cleanupPASS/phaseCLOSED，首错null、恢复/清理次错空，8份源码绑定保持。记录起点至result.json写入6,347.1725ms：能力/来源准备0.768292、服务准备4,124.488834、验证182.237583、清理2,037.969833、报告1.181916，未归属间隙0.526042ms；首个有效结果4,307.832833ms。缓存镜像已热、两个容器数据全新（mixed），darwin/arm64/可用CPU12/24GiB，无应用构建或业务数据。此计时不包括Node启动/模块加载、终端完成回执输出和独审尾程；不冒充应用全流程耗时或全测试性能已证。

PG准确ID d50e547c9bc3e0981527407444d77e5fde117da1279a06899a8f9eaa15f58fb3、loopback端口50223；Redis准确ID c417307ac148bd5d693e50a0fe5e57982d0ea78f3019cc1e444b9690214be7f5、端口50229。独审以规范Docker端点对两个准确ID确认no-such，原PG/Redis准确ID及所有冻结基线字段（含实际端口和网络）保持，原服务均exited。唯一凭据文件按inode157617553/计划/journal确认删除，lease完整释放且active-run缺失，PID34611退出、限定根lsof无句柄，只留3个0600单链接回执。全部临时资源闭合；不保留密码/环境原文。

最小摘要：resources bf0d8774c52db7037877da05bf325a7164167e2d80301f7841a4f983792a9a68；result 5586e8b7fa27c7a387f32834ec2636a7527fac9089f932a893b9543a412c0c33；deletion d8ee2dfcbd6146ff1941e814a12048292727010b14d5e6e6261490f47da486ab。第二次失败run准确恢复也已独审PASS：业务仍FAIL、原失败完整保留，当前result df371f23f4a40b525e91188db54e529f10a9b10455e9c8287039443405109fc3；第一precreate失败独审保持。三次真实调用及一次精确恢复均单独记账，不合并成一次无失败通过。

纯合同首次22/22、模板修正4项、map排序修正3项分别通过，累计24个不同用例，末次不是完整24同跑。独审4项P2在首次真实前关闭；真实又暴露并修正Docker省略字段/JSON map顺序两项本diff适配问题，旧A226函数体、原172 full/13 smoke以及业务断言未改。无新增范围外失败，既有2236文档缺链不重跑/修正。最终登记检查1,018入口、954 unmeasured/64 blocked、performanceComplete=false；可信全阶段发布/预算执行仍待后续，不把本次终端计时填为全范围measured。

本阶段墙钟约36分钟，含实施/独审/两次失败定位/准确恢复/最终实测；Goal最近累计1,933,945（较本轮初始1,437,052增加496,893），约占规划15,000,000的12.9%，计量持续、不重置。当前包将完成第3/10个本地提交，full0/0、并发最多3、push/部署0。A227-03整体继续in_progress/Goal active；下一步按已发现复用点接Python已登记supervisor、离线Maven和任务内Vite缓存，然后统一auth/guard/Java/A86。真实HTTP/UI、真实失败/中断组合、全阶段可信测量、全部现有测试治理及未来准入仍未完成。
