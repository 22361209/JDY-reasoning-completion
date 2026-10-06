# A220-R12 actor cleanup 实现增量独立审查

A220_R12_ACTOR_CLEANUP_IMPLEMENTATION_ACCEPTED

结论：具体两文件实现接受，0 个阻断。已只读完整git diff、当前来源、78项公开结果、新鲜安全观察及未变PG来源。未运行测试/门禁、DB/API、进程/浏览器或候选，未读取private，未修改repo/verification。此接受不是新selected或R12最终验收。

## 精确对象

当前HEAD：`65cd14871162f56402cbe3f7aa6973f335a482df`。git diff --name-only仅main和离线合同两个文件。

| 对象 | SHA-256 |
| --- | --- |
| scripts/a112-table-core-scroll-regression.mjs | `0abe7572abb40f3c5dbdcb2a4c87901e11f4e784167bc62fb6f7b223d67db6ff` |
| scripts/a112-owned-fixture-contract.mjs | `eedda29dd034594c439afbd83c2a1714c8bc0e753e667e69e49b9e46810bff06` |
| verification/a220-r12/a112-owned-fixture-contract.json | `f477c3690dce8b3bb5f2fd642c2d8a67e97e37b2d06370f235a22a4b647f2573` |
| scripts/helpers/a112-owned-fixture.mjs | `46718032cd8b0fb2cc5f34753112fc91b09452f48c5901ff61795e25c5ded37a` |
| scripts/a112-owned-fixture-pg-contract.mjs | `67afde93bf69386f51a9316e49f4ea13445623ba9e5aa2fd2cb0c39dbd1bd9b8` |
| scripts/helpers/regression-auth.mjs | `7bd3192921e5b2723d2099a4cf60e08fd7e4a1e4b48e6e22befc01dc44cfa1de` |
| scripts/helpers/regression-preflight.mjs | `5646d4641a6af881e9a56247703f1566e6cabc4ed7c550d54f49b7e339a5c488` |

## 实现判定

main在actor.cleanup求值之前新增clientsClosed、operations.state().pending===0、requestFence.state==='CLOSED'且activeCount===0的直接断言。既有cleanupFailures空、unknownWrite=false、先业务cleanup成功保持；drain/browser/drain/fence/business/actor/verify105顺序未改。仅一次传入{allowForcedRedisRelease:true}，继续await原promise，actor.closed必须严格true，随后原fixture.verifyAfterActorCleanup完整原图检查保留。UI块、断言、等待、业务SQL、父身份及所有既有unknown/CAS条件均无diff。

该选项沿已有auth语义，仅取消“需要释放自有Redis会话”本身构成错误的判定；不取消真实Redis双次零、身份归属、日志/身份清理和closed检查。没有修改auth默认值、preflight、manifest或新增通用allowlist。

设计稿此前建议导入sanitizeRegressionCleanupDiagnostic在当前manifest入口不适用：preflight的regressionAuthAllowedManifestExports未登记它。本实现正确采用局部结构投影，不新增该import或登记；此前建议由本次具体实现审查明确取代。

actor局部catch只通过own data descriptor读取cleanup及8个布尔字段、3个0—4096非负安全整数；不读getter、不复制diagnostics或任意键。安全事实写入actorCleanupFailure，原stack只进入既有private persist，向外传播固定安全Error，因此outer recordCleanupFailure不会再把原actor错误内容写进公开结果。闭合错误仍令failure锁存；缺字段没有补造PASS。新增finalOperationState直接取最终tracker状态，保留此前operationClosure作为早期快照，不把二者混写。actor返回closed=false、verify105失败或既有UI错误均无法发布成功latest。

## 78项实际离线结果及证据边界

公开结果ok=true，78条唯一checks，其中15条执行新增实际main finally。合同严格提取唯一顶层finally，未复制业务实现；VM注入actor/browser/fixture/文件写入等model，使用真实operation tracker，不import整支A112入口，不暴露真实DB/API/child_process。

新增15项实际覆盖：正常browser→fence→business→单次actor→verify105顺序及精确选项；missing/UNMANAGED/OPEN/active fence、client-open、late-pending、unknown write、business抛错/非ok这9类拒绝；actor异常事实保全与tracker rejected=1；secret sentinel/不安全getter及越界计数不进入公开结果；actor非closed、最终原图漂移、原UI错误保持失败。模型文件记录与console输出同时检查无secret sentinel，成功latest仅正常场景发布。此测试直接约束调用点和真实结果序列化，不是仅source.includes或同构实现测试。

现有结果JSON只内嵌helperSha256，没有main/offline自身SHA；本报告冻结上表当前源与实际78结果，不伪称旧JSON包含这些字段。当前main与首次合同拒绝保存的main字节完全一致，最终离线合同相较保存版本仅补screenshots绑定及跨VM realm的options JSON规范化比较，未弱化精确参数断言。root声明的串行执行事实与当前源、完整checks及该窄diff相符；本次没有重新执行以补造证据。

首个VM失败原件保留：actor-cleanup-06/first-contract-refusal.json SHA `50dd1dbdb9706b9a5cd1623f4e84d45dcd73d244f371d6396ffa4210c5f9a0ff`，记录screenshots缺失导致ReferenceError、exit1、targetSideEffects=false、rawToolOutputArchived=false。保存的旧合同SHA `b9c5271f8e8b8424131534a4ccc76874986a21d1de44c268a8b1493daf9d7fc6`；没有把此拒绝倒改成78PASS或声称已归档原tool输出。

## 未变PG13的适用性

helper46718032和PG67afde93字节均与run9875bfded28a4ad0b904988d865d72ae已审实测相同；该result SHA仍为`7d20f03e72c549cfcfc96807f93ad17b0c52c13e0a70ea2da4626ae6c7d62517`。本次只改main actor选项/安全诊断及离线合同，没有SQL生成/恢复/前后CAS/锁模型变化，因此PG13可承接其原直接范围，无需机械重跑。它仍只证明9模型owned行（7业务＋2锁）清理、1原锁恢复和public105前后保护，不替代本次actor真实Redis或新A112 selected验收。

## selected03新鲜安全观察的支持与限制

fresh-safety-observation-02.json SHA：`202fc15dcf81c40f197c906b6814962feeda27b1879211296f002442651450f7`。公开回执绑定父be7414a104ce4843bf44ca7e58748488、child054eecc9-687a-48de-8c76-fbd6e56d249f、helper46718032及原immutable journal SHA `d27c7b45607290e75411a2f7b4f773280650b0747d00afc0641a6422914c3f4e`；声明仅1次read-only capture。它支持当前精确业务图/actor日志零、自有actor PG/Redis不存在、37原锁恢复、context/balance/numbering与已提交after一致、canonical不存在；无重放COMMIT或启动新targeted/full。

该观察只证明102个protected表保持；其余sys_user/sys_user_role/sys_user_account_set三表被明确记为父自有平台身份变化范围，未提供它们在父尾部之后全部原行完整验证。这不是105完整最终证明，也不能从“parent-owned allowance”推断三表任意其他变化均获准。root可据此有限观察判断下一步，但不得替换历史child缺失的actorCleanup/originalStateClosure，或把历史closed/PASS字段补为true。

原selected03 closure-review SHA仍为`ed63567f6ed2d51dd73c7a3964e60aa998a2e9f420970b0379c8f330a28ff252`，allPassed=false/safeToContinue=false保持。原205.220442秒FAIL、父十项true、实际58业务/锁清理与37原锁恢复事实分别保留。本报告仅接受当前实现，不能代表旧失败已经整体验收。

R12当前5/10、full0/0、未验收；主A2209/10、full2/2、原18包12/18不变。下一真实selected须按后续干净来源及原授权冻结执行，本次没有新增run或full授权。
