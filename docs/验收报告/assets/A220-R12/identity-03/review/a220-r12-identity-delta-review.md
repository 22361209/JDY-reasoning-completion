# A220-R12 消费后身份 guard 增量独立审查

A220_R12_IDENTITY_DELTA_STATIC_ACCEPTED

结论：当前两文件窄修静态接受，0 个阻断。它修复本 diff 的 guard 误读；不是新的 selected 业务通过，不改写 selected-01 的 FAIL。仅只读完整两文件 diff、现有 auth 实现、公开失败/闭合与离线结果；未执行任何测试、DB/API、浏览器、进程或 Docker，未读取 private/凭据/原双流。

## 精确候选与承接来源

当前 HEAD `9dfbcec131316991ff3fa2f16071b998caf41ee7`，R12 第2/10检查点。已按当前实际字节核 SHA-256：

| 对象 | SHA-256 |
| --- | --- |
| scripts/a112-table-core-scroll-regression.mjs（新候选） | `2da87b0730b82f3963ae27daa97d1ae121fc7b4eb74f7e6935d1888cbc52e02d` |
| scripts/a112-owned-fixture-contract.mjs（新候选） | `3f592b941be5f339be954356088664698f9642021aba3d0cb1ded38784f1912c` |
| scripts/helpers/regression-auth.mjs（与 HEAD 字节相同） | `7bd3192921e5b2723d2099a4cf60e08fd7e4a1e4b48e6e22befc01dc44cfa1de` |
| scripts/helpers/a112-owned-fixture.mjs（与 HEAD 字节相同） | `9a25187b8645dbfc777415ce158bb69c80a174477638ccf0b64b199022efdc52` |
| scripts/a112-owned-fixture-pg-contract.mjs（与 HEAD 字节相同） | `c95d221a001985af24a5bf4f691cd461713b50b8b7efd5724a37da3d3b738e8a` |

main 全部 diff 仅增加既有 public identity import、runnerRunId 置真实 null、新增 runnerIdentity、以其 mode 替换环境 marker guard、stdout 输出同一 identity。contract 全部 diff 仅相同 import 及一组新增缓存/standalone反例，原28组未删除或改弱。原 UI、响应状态/UUID/行数断言、等待时间、CREATE/AUDIT intent/body绑定、完整回执、unknown latch、原 promise/browser/fence 分阶段关闭、SQL长度与完整CAS、业务先清再 actor.cleanup 和最后105表保护均无 diff。

## auth 既有语义与安全边界

`regression-auth.mjs:240–306` 的 readRuntimeCredentials 首次读取并消费 private credential，校验 runId 与已返回credential/ledger reference一致、固定 username/UUID/API地址及其他能力字段，验证 ledger 后缓存 Object.freeze 身份。`:311` 在 ESM 模块体初始化时立即调用；环境中的 JDY_REGRESSION_RUN_ID、credential path/identity随后不再存在。它不是等到 A112 actor.login 才读取。因此原 main 进入 try 后再次检查 process.env 必然可能误拒绝已经完成 bootstrap 的标准 child。

既有 `regressionAdminIdentity():320–325` 只从这个缓存返回 `{username,userId,mode}`，不返回 password、cookie、token、credential路径、ledger签名私钥或控制能力。main 新输出的是此已有安全投影，没有序列化 runtime credentials。缓存为空时固定 mode=standalone-default；事后只恢复环境 marker 不会重新取得权限。新 guard 要求 mode=run-scoped，仍在 createIsolatedAdminSessionFixture/LOGIN/CREATE 前。auth 核心完全未改，无恢复已消费环境、扩静态白名单或伪造运行身份的路径。

runnerRunId 明确为 null，既有 public API不提供父runId，不能从 username/UUID推造。runnerIdentity 表示已经验证的执行身份，不冒充父 runId；精确父子绑定仍由正式父 entry、invocation身份、stdout中的 child run/path及独立 child SHA承担。后续 close 不应把新 identity 当父runId，也不能事后回写旧child。

## selected-01 失败与安全闭合对应

公开目录 `verification/a220-r12/selected-01/` 的实际字节：

| 文件 | SHA-256 |
| --- | --- |
| failure-closure-review.json | `f6ef22c95f87ecd7f75d5f9ccc6d2e23a29cb4a2034f1416f889cbb2a59a33cf` |
| parent-result.json | `3709515928b2c6a9c9aa53c49f90d3e35cc4995ff801fccc33f603b1a285a1e4` |
| child-result.json | `9ecaee80c2d458506cf44b58d12acaf78c087cf6b9a0d07ed5260adb8df8a8d4` |
| runner-completion.json | `6b75a2ca2667b7ef0eb8c64e4d3c586bb27744237b855175b1a92ae95819d0f5` |
| terminal.json | `53b061932927a524ec67f26cd0e9d433753ee97f22641b32c636d1df791d09eb` |
| runtime-after-safe.json | `77be47a247ed52846695556bba7fc55aed1013ef0d879b211bb8cc3e9f18b501` |

正式父 run `9aa37365600b45cd9c9435f1aa1bd18e`，精确 selected A112 一项、continueOnFailure=false、实际1/预期1、status1/ok=false；child `f474e7af-eb19-4a9f-a85e-9d3fa19ba978`。closure 内父/子 SHA 与实际文件一致；completion.latestAfter 的 run/SHA 与父一致；父 stdout 完整 JSON 的 child run/resultPath/runnerRunId=null 与独立child一致，未借用旧固定结果。executed-main SHA `1f8ec364f3a4fd86fbdb12edcd39f27b27f731c5f087158b44304cea8fc68724` 保留错误 guard 的原字节。

terminal/completion 同为 parent45403、exit1、结束2026-10-06T18:12:07.977528Z、80.519313秒；父窗口18:10:49.274–18:12:07.011Z包住entry窗口18:11:43.864–18:11:46.942Z，child18:11:45.798Z位于其中。原 child 结果明确 creationAttempted=false、fixture=null、requestFence=null、pending=0/rejected=0、无订单/通知/列表响应/截图，错误位于原 guard362行；原代码 guard 先于 actor 创建。parent sealed invocation Docker intent/active/completed/pending 均0，支持没有 A112 SQL调用；不能把父controlled principal正常setup/cleanup说成没有发生。

十项安全收尾与父原字段对应：preflight/postflight ok、auxiliaryFixtures.closed、processOwnership.complete、dockerLeaseClosure.complete、executionIntegrity.complete/strictClean、suiteLock.releasePrepared/releaseCommitted、suiteIdentity.cleanup.closed/runtimeAccessCleaned、secretScan.ok/residueFree，以及该entry sharedStateInvariantError=null全部成立。父身份实际是保留disabled tombstone，principalDeleted=false/retainedDisabled=true，不能写成已物理删除。closure.parentPIDAbsent=true、completion.canonicalLockAbsent=true、inputPinsUnchanged=true；runtime-after记录原8容器11卷、注册listener/fingerprint保持。它们支持本次安全继续准备，不是原105业务表全行零变化证明，更不是业务PASS。

## 离线与后续边界

当前公开 `verification/a220-r12/a112-owned-fixture-contract.json` SHA `ae8f76fc5d58864779accee1d0e106db88d2a749eb08cf9a7d3fe637c3335615`，生成于2026-10-06T18:18:46.928Z，ok=true/29checks/helperSHA9a251…，最后一项为新增 identity 缓存反例。该组实际检查 standalone 缓存不能被事后环境 marker 升权，并核入口使用既有identity API；它未动态构造带真实凭据的 run-scoped正例，本报告不将它称为新标准 child 成功。该公开结果只显式pin helper，不宣称单靠这个JSON已记录main/contract执行SHA；本次两份候选字节由上述独立静态review冻结。

真实PG8项的helper/PG字节未变，仍适用于此前精确SQL生成器/模型/105表读保护；无需因入口身份guard这一窄修机械重跑PG。原 selected-01 FAIL及源冻结事实保持，后续只在 root 完成来源保存、单项包装器独立审查及原前置后按既定合同启动修后 selected。当前尚无新业务/清理实测，R12未最终验收，主A2209/10/full2/2、原两轮FAIL及12/18不变，不增加标准full。
