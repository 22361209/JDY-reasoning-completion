# A220-R20 实际角色父子安全闭合独立复核

A220_R20_ACTUAL_ROLE_CLOSURE_ACCEPTED

结论：本次实际标准 selected 父结果及唯一角色原生结果的安全合同成立，未见阻断。本接受仅覆盖下面精确绑定的父子身份、定义范围内的原态保护、自有夹具/角色/客户端清理；不表示原 launcher 完整通过，不代替尚待 root 完成的补充后置观察/新收尾包装验收，也不代替另一代理的 46 图、CSV、打印文件内容审查或 A220 总体验收。

## 原静态判断纠正与失败保留

我在 `/tmp/a220-r20-wrapper-plan-review.md` 的结果命名判断错误：漏读 `scripts/helpers/regression-script-selection.mjs:32` 的 `selectedScripts.length === 1` 专用分支，错误地把仅多项选择采用的 digest 后缀用于单项。现有 helper 的真实单项后缀是 `-only-a220-document-role-regression`；没有源码命名变化可以替此前误判辩护。

原 plan/readiness、run/close wrapper、原审查及 launcher 失败记录必须原样保留。run wrapper 第 85 行等待实际子进程终态，第 87 行保存 terminal；第 88 行读错 LATEST 路径，后续第 89–105 行的 metadata 公开投影、诊断绑定、输入冻结复查、runtime-after 与 runner-completion 因此不能宣称完成。根观察报告 FileNotFoundError；本审查读取的公开 wrapper-failure-safe 记录 `stage=terminal / childStarted=true / requiresObservation=true / ok=false`，未读取私有异常或日志。

## 实际身份、时间与来源

| 证据 | SHA-256 |
| --- | --- |
| `verification/regression-tier-full-only-a220-document-role-regression-latest.json` | `5b88487f34877b80754f1ba1a913443bc86859f1ba184477fb4d0eca7b825a60` |
| `verification/a220/roles/909a01c80c72f352/result.json` | `1cd31aeb87703f2504252b94cacff9146d23197e4f99a3bef30104bf51fde0c2` |
| `verification/a220-r20/selected-01/terminal.json` | `80af8c9c72add36c38c582ffdf4d905ce2fe9d28c4219da5923e2578f1cec18d` |
| `verification/a220-r20/selected-01/wrapper-failure-safe.json` | `4d0dff989a1f96a7b1f89434745c6c392014c4fda076f074f17136144590dbd3` |
| 原 `verification/a220-r20/selected-plan-01.json` | `be48e5a9928d00f53a5e84aa35631d570160369244f00fc8fdd95db701325801` |
| 当前实际 A220 入口 | `041ed0e5611dca046ea23653cee8b19c2e6689a11466c79954ae402af1672c36` |
| 单项命名 helper | `a19d7cd94043dae9236cea20cbf9db07e3ebdffca240f93872970dd2204b877b` |

实际父 run `0dfe0674eca745d3a8b398226fefd25d`，tier `full`，resultTier `full-only-a220-document-role-regression`，selected 的 requestedScripts/scripts 均只有 `scripts/a220-document-role-regression.mjs`；continueOnFailure=false，1/1 PASS、badCount/scriptBadCount/skipped=0、terminationSignal=null。这是一项 selected，不是新全量。

父 14:53:07.866Z 开始、15:10:36.451Z 正式完成；唯一 entry 14:54:12.141Z—15:10:09.781Z，status=0、957640ms、stderrTail 空。launcher 保存 parentPid=44817、exitCode=0、15:10:37.863918Z、1052.273053 秒，但 launcher 后续自身失败。

唯一 native run `A220-909a01c80c72f352` / token `909a01c80c72f352`，14:54:14.420Z—15:09:50.283Z（935.863 秒），严格位于该 entry 内。父 stdoutTail 是完整单条 summary，逐字段与该 native 的 ok/run/28 matrix/failures[]/cleanup[true]/唯一 result 路径相等；stdoutTail SHA 为 `8bfb179c4a4179b1b91be14c99b70a8612d060f48f4132c08033fa6b1ec35636`。没有引用旧 canonical 角色结果。

本审查逐个读取并计算 native 22 sourcePins 的当前文件 SHA，并与原冻结 plan.sourcePins 对照，22/22 相等；native.sourcePinsUnchanged=true。冻结 plan baseHead 为 `31a4d8acbecb98a95b8424450b21e857b6ed6e6f`。本报告没有运行 Git，也不将这 22 个核对扩称已独立核完原 1050/18/2 pins 或当前 HEAD；那些由 root 补充后置证明。

## 实际父收尾与调用记录

按原 close 第 43 行的十项口径，正式父全部为真：preflight、postflight、auxiliaryFixtures、processOwnership、dockerLeaseClosure、executionIntegrity（complete 且 strictClean）、suiteLock（releasePrepared 且 releaseCommitted）、suiteIdentity（cleanup.ok/closed/runtimeAccessCleaned）、secretScan（ok 且 residueFree）、perEntryOriginalState（本 entry.sharedStateInvariantError=null）。本次是独立按正式字段核对，未把原 close 脚本本身记成执行通过。

调用证据与父 run/唯一 childScript 绑定，available=true、sealed=true、partial=false，973831 bytes，SHA `b58327a0ca19c4181dbc1987d0aeb44085cc3235b4690829c419138dc8faead5`。Docker intent/active/completed 均 976、pending/aborted=0（psql 786、redis-cli 190）；spawn intent/spawned=1、failed/pending=0。这是正式父公开 sealed 汇总，未读取私有 ledger。

secretScan 检查变化文件 127，exposedFiles/remediatedFiles/classificationErrors/cleanupErrors/residueFiles 均为空。父 suite identity 为已禁用可复用 tombstone：principalDeleted=false、retainedDisabled=true、reusableTombstone=true、forcedRedisSessionCount=0。不得把它写成父身份已删除。父 formal releaseCommitted/processOwnership 是本报告可接受的正式收尾证据；当前 PID/canonical absent/8容器11卷/app fingerprint 的新鲜独立后置观察仍由 root 补充，本审查未自行探测。

## 本轮自有角色与账套清理

native.ok/businessComplete/clientsClosed/sourcePinsUnchanged/ownedRolesRemoved=true；unknownWrite/recoveryFailed=false、failures=[]。四领域 sales/purchase/inventory/production × R/RC/RA/RV/RD/EMPTY/ADMIN 恰好 28 个不重复组合且每项 ok=true；此处只确认完整原生结果与安全收尾，不冒充已经逐图/逐 CSV/PDF 审查。

唯一 cleanup：loggedOut/drained/businessRemoved/identitiesClosed/schemaRemoved/ok=true、errors=[]。controller 的 registeredActors/drainedActors/closedActors=8/8/8，clientsClosed/requestsDrained/ownershipVerified/ownershipRecheckPassed/removed/otherAccountsUnchanged/sharedAdminUnchanged/ok=true，lifecycleTransitions=2。controller helper 第 369–390 行要求每个 actor 的服务端 fence CLOSED 且 activeCount=0；第 393–419 行记录 actor.cleanup 返回 closed=true 才计入 closedActors。因此本轮 8 个身份闭合成立；公开 summary 不逐个公开 principalDeleted，不能额外宣称 8 个身份全被物理删除。

清理 exactRows 覆盖源内 22 个指定表：非日志表共 59 行（含 5 个自有单据序列行），自有 tenant `sys_operation_log` 113 行；零行表仍在清单。源第 775–819 行在客户端/fence/logout 已闭合且 unknown/recoveryFailed=false 后，按完整 snapshot/metadata/registry/锁空集复核、准确 ID/full-row CAS/引用拒绝/逐批删除及逐批 after 对照推进，最后所有 snapshot 表为空才置 businessRemoved=true。这里的 113 是自有 tenant 日志，不是删 public 历史日志。

第 821–832 行严格按锁释放→logout/drain→自有业务→identities→自有 roles→schema 依赖次序运行；任一步失败不继续破坏性阶段。第 749–773 行的自有角色删除保留元数据、完整 role/permission CAS 与无 user/grant 引用约束，之后执行 roles-restored 原态检查。controller 第 437–504 行须原创建/metadata/行图/引用通过，RESTRICT 删除自有 namespace/registry，并读回 candidates/namespace=0、其他账套与 shared admin 不变后才置 removed/ok=true。

## 原态证明的准确边界

protectedChecks 共 32 项，包含每个领域/角色、business-complete、roles-restored、final。入口第 98–117 行定义的 protectedSnapshot 保护原 schema roster、指定 21 张非日志业务表的原 tenant 行摘要、public admin、原 role/permission、permission catalog。最终第 879–880 行再要求 public.sys_operation_log 完整集合与运行前 baseline 深等，之后才设置 sourcePinsUnchanged=true；本次该 flag=true 且无 failure，结合受测源可承接该定义内公共日志原态 assertion 已通过。没有读取或复制其私有完整原行。

这个合同不是整个 PostgreSQL 每张表/sequence counter 原态证明。native 自带限制明确不回拨 PostgreSQL sequence，四个自有 master 使用 tenant-local system_no。不得扩称全库 105 表零变化，或用父十收尾替代上述业务清理证明。

## 仍待的独立收口与不变边界

root 仍需保存实际 formal 原字节，并以新的一次只读后置收口绑定终态、1050 source/18 evidence/2 review pins、HEAD、实际 PID/canonical absence、原 runtime 资源和私有固定诊断摘要；原 launcher 失败和错误 resultTier 不能覆盖或改成通过。这不需要重新执行业务。

46 screenshots/70 artifacts 的可见内容、16 CSV、8 prints 由另一代理本轮独立审查；本报告不预先给它们结论。R20 尚不能只凭本安全报告宣布独立验收或主 A220 完成。四次 full 历史 FAIL、main 11/11/full4/4、12/18 与无第五 full/主第12授权保持；后台 headless 与不操作用户 Chrome、A220 完成后整个 Goal 暂停的用户边界保持。

本次只读公开父/native/terminal/失败投影及直接源码，按文件计算哈希与 JSON 一致性；未运行 gate、DB/API、浏览器、Git、运行态/进程检查，未访问私有材料，未改写 repo 或 verification。

## 补充：close02 已实际完成的最终安全绑定

本节为后置追加；以上首轮报告原字节 SHA `9b4c4ee2267732500fbbc5beceea26755aaa95859947a58a8c58acf12729cb79` 保持为历史阶段记录，其中“待 root 补证/新 close 未执行”的措辞描述当时状态。现以下公开实际证据已补足安全收尾，不覆盖原 launcher 失败、不更改原错误 plan/readiness 或原审查。

| 本次实际补证 | SHA-256 |
| --- | --- |
| `selected-01/closure-review-02.json` | `453cdb7ce0409ca536fc2ef87c9ab6cc00f5848fb9e9e2c51405f5f3854c45e1` |
| `selected-01/runner-completion-recovered-02.json` | `a9568bcec77f3df1abc3a2e95da5296d55ad6da51eff2a9e03a83018c82ad83e` |
| `selected-01/runtime-after-safe-recovered-02.json` | `bac6de0b08f866f06d15f503bb1e0e3ade28ef83453ba1058d8b180bb23679fc` |
| `selected-01/frozen-closure-readiness-02.json` | `e939cc2e63bc32fe6a3a9d0bb0695d558689e25af871222740c592ab11404c66` |
| `selected-01/executed-closure-assessment-02.py` | `743a58683b7a507fbb254cfa388ecddba2e59f67f951688df3dd30fdfe3c21ca` |

以上相对路径位于 `verification/a220-r20/`。实际保存的 `selected-01/parent-result.json` SHA 仍为 `5b88487f34877b80754f1ba1a913443bc86859f1ba184477fb4d0eca7b825a60`，`role-child-result.json` SHA 仍为 `1cd31aeb87703f2504252b94cacff9146d23197e4f99a3bef30104bf51fde0c2`，与本报告原始正式父及唯一 native 逐字一致。

新 close02 是已静态接受字节的一次实际收尾，run `0dfe0674eca745d3a8b398226fefd25d`、角色 `A220-909a01c80c72f352`、执行 HEAD `31a4d8acbecb98a95b8424450b21e857b6ed6e6f` 与原 terminal/父/child 一致；actualResultTier 正确为 `full-only-a220-document-role-regression`。实际 allPassed/parentSafe/childClosureProven/safeToContinue/selectedGatePassed/roleSummaryBound/roleClosureProven 全 true，父十检查及所有 roleChecks 全 true，无 bindingOrClosureError。只执行1/通过1/未执行0，未重跑业务。

已绑定原冻结 1050 source pins、18 evidence pins、2原 review pins，以及新补充1 review pin。close02 的实际成功必须经过完整 source/evidence/review SHA、HEAD/strictclean、父 PID/canonical absence 核对；readback 在 runtime 前后再次 verify，recovered completion.inputPinsUnchanged/processMetadataComplete/parentPidAbsent/canonicalLockAbsent/runtimeFreshOriginalIdentityVerified 均 true。因此这些后置绑定现在有真实回执，不再仅是计划。新 review 副本 SHA `8785c9cfc0271f406fcb7701dad645d83c3028f9765aeec347b7a20f2ba2e5a5` 已与冻结补充 readiness 逐字核对。

runtime-after 回执在 15:14:46.484995Z 确认原8容器/11卷、注册应用监听和指纹保持、4项健康HTTP200；其 transition SHA 与原计划相同。这里承接已实际执行并审过的只读 readback/close 回执，没有重新探测运行环境。私有诊断仅通过其脚本和公开回执中唯一同 run 事件/父尾部绑定被承接，本审查仍未读取私有文件。

原 `wrapper-failure-safe.json` SHA 仍为 `4d0dff989a1f96a7b1f89434745c6c392014c4fda076f074f17136144590dbd3`；原 `runner-completion.json` 仍不存在，recovered completion 明确 originalLauncherCompletionMissing=true。没有将原 launcher 追溯改为完整成功。新 close 的 independentVisualReviewPending=true / pdfFilesSaved=false 也保留：它不替代另一代理的视觉/CSV/打印审查，62个落盘输出来源并非8个已保存PDF。

本报告的 `A220_R20_ACTUAL_ROLE_CLOSURE_ACCEPTED` 现在同时覆盖本次公开补证后的实际安全终态；其余定义范围与限制不变。不据此单独宣布 R20/R18/主 A220 已验收，不新增第五 full 或 MAIN12。用户要求 A220 完成后整个 Goal 暂停继续有效。
