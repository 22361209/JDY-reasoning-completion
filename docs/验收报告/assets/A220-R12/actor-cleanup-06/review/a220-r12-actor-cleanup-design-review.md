# A220-R12 selected03 actor cleanup 窄修设计审查

结论：接受所述两文件修复方向，现有 `allowForcedRedisRelease` 选项适用；按下列明确前置和失败保全实现后可进入具体 diff review。当前尚无新候选字节可批准，本报告不代表实现已通过、新 selected 已运行或旧 selected03 已安全验收。未执行测试、DB/API、运行态或私有读取；只写本 /tmp 报告。

## 已核当前来源与真实失败

| 对象 | SHA-256 |
| --- | --- |
| scripts/a112-table-core-scroll-regression.mjs | `2b9efd28cf1c75fb3fd6ca30d142edf8c0ed286fc1e5dbc53da8bf053500e68e` |
| scripts/a112-owned-fixture-contract.mjs | `e3fcccd52794e86ce7f7b01889cbc9607c77c33b0008a2ba3e62dc02fefadccb` |
| scripts/helpers/a112-owned-fixture.mjs | `46718032cd8b0fb2cc5f34753112fc91b09452f48c5901ff61795e25c5ded37a` |
| scripts/helpers/regression-auth.mjs | `7bd3192921e5b2723d2099a4cf60e08fd7e4a1e4b48e6e22befc01dc44cfa1de` |
| scripts/helpers/regression-owned-account-set-fixture.mjs | `bc1c8e0efe18c2e6f4fed60501964ee33e347f2a71081a5111ec576a7fd525b8` |
| selected-03/parent-result.json | `810cd7a1766d7737db6b8f4d87605077409601dafd81011fecbf4a63b70855ed` |
| selected-03/child-result.json | `5fdf121ac022fd38526fd38055def8afdbe6d2c9736be33d099c890e953dedf5` |
| selected-03/closure-review.json | `ed63567f6ed2d51dd73c7a3964e60aa998a2e9f420970b0379c8f330a28ff252` |
| selected-03/terminal.json | `073e01ef2d215c51ad918af92a2c39f6e39668c974721d17d558ac9646998e63` |

冻结HEAD `65cd14871162f56402cbe3f7aa6973f335a482df`；父be7414a104ce4843bf44ca7e58748488、child054eecc9-687a-48de-8c76-fbd6e56d249f、205.220442秒exit1。公开child显示requestFence=CLOSED/activeCount0，operationClosure.pending0/rejected0，24个浏览器请求全部settled，fixture无unresolved intent/lock、unknown=false。业务COMMIT回执58=56业务＋2锁，37原过期锁恢复、8预留解除、105保护通过；actor.cleanup异常后actorCleanup和originalStateClosure确实缺失。

父十项均true、来源保持、parentPIDAbsent/canonicalLockAbsent成立；但该次closure-review的originalRows/ownedActor/businessResult=false、safeToContinue=false必须保留。9张图仅核公开完整清单，不做视觉复审。不能由业务COMMIT或父auxiliaryFixtures=true推断child最终actor及105全行闭合已经获得原回执；若需确认旧现场当前安全仍由root另持实际fresh证据处理，不能重跑已成功的业务COMMIT。

## 选项复用的适用性

regression-auth.mjs:2551后的cleanup在requestFenceOpened=true时跳过HTTP logout；已CLOSED的fence不会重新打开。cleanupFixtureClosure:1891开始仍针对该fixture精确username释放Redis，默认仅因forcedRedisSessionCount>0追加“required forced Redis release”错误；它之后继续双次核Redis零、清理精确自有日志/身份，并在存在错误时抛出携带error.cleanup的异常。这解释了即使部分或全部身份清理已发生，当前调用仍可能失败；公开child没有保存该结构，因此不得补造实际booleans。

调用现有cleanup({allowForcedRedisRelease:true})只取消上述“发生过强制释放”错误判定，实际forceRelease并非由该选项新增。归属sentinel/metadata漂移、Redis残留、日志/身份删除错误、意外retained quarantine、closed=false仍失败。regression-owned-account-set-fixture.mjs:393已有相同显式调用及严格closed检查；这支持在A112已关闭所有生产者和服务端fence后局部复用，不能升级成auth默认值或全局白名单。

## 最小实现要求及阻断条件

1. 仅改main和既有离线合同；不改auth/helper SQL、UI、超时、manifest或动态传输白名单。保留先drain→browser物理close→再次drain→fence CLOSE_AND_DRAIN→业务cleanup→actor→最终105检查的顺序。
2. 调用actor之前明确assert：clientsClosed===true、operations.state().pending===0、result.requestFence?.state==='CLOSED'、activeCount===0。保留cleanupFailures为空、unknownWrite=false和既有business cleanup成功前置。检查必须位于actor.cleanup(...)表达式求值前，不能在其promise已加入tracker之后检查pending。UNMANAGED、缺fence、activeCount非0、物理客户端未闭合、尚有原promise或业务失败均不能使用此放行。
3. 单次调用现有actor.cleanup({allowForcedRedisRelease:true})，保留await原promise、closed===true断言及fixture.verifyAfterActorCleanup()；没有catch-and-success、重试或无条件把closed设true。fixture尚未建立的早失败分支也不能把UNMANAGED当CLOSED；让现有父安全恢复路径保留失败即可，无需扩展新清理策略。
4. actor异常必须在其局部catch立即保存安全结构，再向现有失败路径传播；不得把fixture/SQL异常误标为actor回执。可复用已有导出的sanitizeRegressionCleanupDiagnostic，无需修改auth或复制一套通用诊断框架。只收集存在且类型正确的cleaned/runtimeAccessCleaned/closed/principalDeleted/retainedDisabled/hardDisabled/reusableTombstone/requestFenceClosed布尔；forcedRedisSessionCount、operationLogSchemaCount、errorCount使用非负安全整数及合理上界；diagnostics限量逐条经枚举/计数sanitizer。缺字段保持缺失或null，不能补成成功。
5. 不展开error.cleanup全对象，不公开message/stack/SQL/cookie/token/password/Redis key/raw command。尤其局部catch若随后原样throw error，现有recordCleanupFailure会把原stack写入cleanupError；对actor路径应传播固定安全错误摘要（原异常需要保全则只进入现有private诊断），让公开结果中的新诊断保持安全且failure仍被锁存。
6. 即便error.cleanup声称principalDeleted/runtimeAccessCleaned=true，但closed=false或抛出异常，仍ok=false，不调用成功后的originalStateClosure，不发布成功canonical子结果。最终105检查自身失败同样保留actor的真实成功事实和整体FAIL；不得因Redis选项而跳过完整原行检查。

上述是具体候选审查的必要条件。按此设计没有剩余概念阻断；若仅加allowForcedRedisRelease而缺精确闭合前置，或通过catch吞掉错误/省略105验证，则不接受。

## 建议的有意义直接合同

现有A112离线合同中实际helper模型与source.includes断言不足以覆盖main finally这个故障。建议沿已有a209-r3-migration-cleanup-contract.mjs:52的方式，严格唯一提取真实main finally，包成async函数在node:vm独立上下文中执行；不import整支A112入口，不复制一份finally实现。VM只注入actor/browser/fixture/operationTracker/writeFile/console等model，不暴露真实fetch、child_process、DB、Redis、进程或文件写入；source缺失/提取歧义必须失败。既有a210-r17-cleanup-diagnostics-contract.mjs也提供真实函数提取与secret-sentinel用例的先例，不需重跑那整套旧合同。

新增直接检查至少覆盖：

- 正常完整闭合：actor mock只接受精确{allowForcedRedisRelease:true}，缺省或false即重现本次forced-release错误；事件序列证明business cleanup在先、actor一次、closed断言后才verify105，最后实际序列化结果成功。
- CLOSED0、clientsClosed、pending0各自不满足时，使用宽松fixture mock仍应由main自身阻止actor调用；缺fence/UNMANAGED/OPEN/active>0一并列为拒绝向量。unknown和business cleanup失败均不调用actor，保留原FAIL。
- actor返回closed=false或抛出带安全booleans/count/diagnostics的error.cleanup：公开原结果保存这些事实、整体失败、不执行verify105、不写成功latest、不重试actor。
- 在error及error.cleanup中嵌入secret sentinel、任意键/SQL/stack/未知诊断码、恶意getter或超界计数，检查整个实际持久化结果与console对象无sentinel；安全允许值保留，其他变UNKNOWN/null/缺失。
- actor成功而verify105抛错：actor事实仍在，整体FAIL；既有UI failure即使finally全闭合也保持FAIL，不生成新PASS。

可复用现有operation tracker以验证原promiseawait/一次调用；不要以source.includes('allowForcedRedisRelease')或自写同构函数充当行为测试。这些是root后续应执行的一轮离线直接合同建议，本代理没有执行。helper SQL/PG生成器未变时已获审13项PG可以做来源适用性承接，无需因main选项窄修机械重复PG。

R12仍第5/10、未验收、full0/0；主A2209/10及full2/2、原18包12/18保持。本报告不授权新full、不改旧selected03或任何历史原件。
