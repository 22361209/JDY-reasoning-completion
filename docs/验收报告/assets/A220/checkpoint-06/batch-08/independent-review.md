# A220 plan09 批 08 独立审查

结论：**批 08 为 FAIL，但 A119 account-set-switch-ui 这一入口可独立承接 1 项。**在 root 主台账先前已承接 94/97 的前提下，可记为 95/97；本次没有重审其余 94 项。A119 full-isolation 必须继续保持 FAIL，A140 必须保持未执行，尚不能宣布必要覆盖完成或启动最终 full。十项安全闭包成立与业务批次 allPassed=false 同时保留。

本审查只读本次公开回执、唯一新 UI 子结果、两张 PNG、必要的 UI 合同源码及源 pins；没有诊断失败代码、没有运行测试/API/DB/浏览器/进程或服务操作，没有读取 private、raw logs、ownership/recovery 内容，也没有修改 repo/verification。

## 父范围与真实终态

父 run 为 `9661f4ec33a443948d990ed06eec8ab7`。intent、terminal、completion、正式父选择器的顺序均是：

1. `scripts/a119-account-set-switch-ui-regression.mjs`
2. `scripts/a119-full-isolation-regression.mjs`
3. `scripts/a140-employee-financial-account-regression.mjs`

命令是 `area:system` 加上述三个 `--only`，continueOnFailure=false。这是 selected area 执行；脚本名 full-isolation 不等于 A220 最终 full 门禁。

wrapper 起止 `2026-10-06T07:43:35.030160+00:00`—`07:47:08.268389+00:00`，213.237440 秒，exitCode=1，processMetadataComplete=true。正式父区间 `07:43:36.369Z`—`07:47:07.270Z`，ok=false、total=2、expectedTotal=3、badCount=scriptBadCount=1、skipped=1、terminationSignal=null。

| 正式 entry | 状态 | UTC 时间 / 时长 |
|---|---|---|
| A119 account-set-switch-ui | ok=true/status=0 | 07:44:29.342—07:45:53.864 / 84522ms |
| A119 full-isolation | ok=false/status=1 | 07:45:54.169—07:46:45.958 / 51789ms |
| A140 employee-financial-account | 未执行，无 entry | 不得以旧结果补入 |

两条已执行 entry 的 sharedStateInvariantError=null；closure 中 rawChildStatus 与 formalStatus 分别为0/0、1/1，均 matchesFormalStatus=true，无 outputReason。失败 entry 的当前父 stdoutTail 明确保留 `Tests run: 34, Failures: 2, Errors: 0, Skipped: 0`。本报告仅保全这个数量和正式失败范围，没有解读具体失败栈或推断根因。

## A119 UI 唯一新结果与父子绑定

- 新子结果：`verification/a119-def8659b32f39009-result.json`。
- SHA256：`a853a0d1db764ada28ddc35e8bb2b9fb2de9a02bc1e27fa9bbbbc0042fe7fe88`。
- child runId=`def8659b32f39009`，ok=true；起止 `2026-10-06T07:44:31.339Z`—`07:45:49.631Z`，位于正式 UI entry 内。
- 当前 UI stdoutTail 为完整可解析 JSON，ok=true、resultPath 精确指向该唯一新文件；cases 与新 child 的 cases 逐项内容完全相同，snapshotPsqlCalls 都为8。
- UI stdoutTail 2635 字符，SHA `bca5430e10059e629239fb597be88030881937390ce4c5e5a899964b085f39c1`；stderrTail 为空。
- 固定 `verification/a119-account-set-switch-ui-regression.json` 当前内容仍是 generatedAt=`2026-07-16T11:39:51.665Z` 的历史记录，SHA `a32054c7d1021fcc160e1a01f98a00fa7ce89e7b1439725e209cce8e8acf6652`。其恢复后的新 mtime 不能证明本次执行，本报告不采用其断言或截图。

本次父 UI entry 的 invocationEvidence available/sealed=true、partial=false、runId/script 匹配，SHA `80739bd09a760785331f5a4a32869bff0fc69b330f7b2e14c8c0207f637110ee`；Docker intent/active/completed=100，psql=76、redis-cli=24，其余工具0，aborted/pending=0；spawn intent/spawned=1、failed/pending=0。这里只绑定公开计数，未读私有调用原文。

## 正常切换与受控故障合同

normal case：`A119-DEF8659B32F39009-NORMAL`，createdAccountId=`4725e2e1-2a05-4e8f-b3f6-db95844cd5f2`，ok=true。

四项 UI 断言均 true：取消切换仍保留未保存销售订单页签；取消后会话仍为原 BLD-TEST；确认切换后业务页签刷新为首页；首页显示目标账套。cancelDialogMessage 与 acceptDialogMessage 都明确提示存在未保存销售订单、切换会关闭刷新页签且未保存内容不会保留，并指向本次 normal 账套。

对应必要源码 `scripts/a119-account-set-switch-ui-regression.mjs:242–286`：取消 dialog 后等待销售订单 tab 可见，并从真实 session 响应检查 BLD-TEST；确认 dialog 后等待 networkidle、目标账套 summary 可见、销售订单 tab detached，再截图。两图不是确认对话框截图，取消路径和对话框文字以本次结果及已绑定脚本强制断言证明，不夸大图片单独证明的内容。

fault case：`A119-DEF8659B32F39009-FAULT`，createdAccountId=`82ceb3db-3c11-4bb3-9079-bd96d500e895`，ok=true、controlledAfterCreateFaultObserved=true。这是本 UI 入口主动注入的“创建后故障”清理合同，不是后续 full-isolation 的两项失败。源码 140–240 行只接受确切 expectedFault，并在 finally 清理后确认该故障确实发生；293 行要求四次独立 snapshot 恰好8次 psql。本次值为8，与父 tail 一致。

两个 case 的清理安全字段一致：clientsClosed=true、requestFence={state:CLOSED,activeCount:0}、requestsDrained=true、ownershipVerified=true、identityClosed=true、remaining=0、otherAccountsUnchanged=true、sharedAdminDatabaseUnchanged=true，均无 cleanup.errors。

代码 182–235 行先关闭客户端、关闭并排空请求栅栏、重新验证 account ownership 和 owned state，再闭合隔离身份；只有四项条件均满足才允许删除该 owned account。最后明确检查此计划的 account/schema 剩余总数0、其他账套清单不变、共享管理员数据库摘要不变。报告据此认定本次两个 owned account/schema 清理合同通过；`identityClosed` 不被改述为物理删除身份。未打开结果内仅引用的 ownership/recovery 文件，也未独立查询数据库。

## 两张关键图

两图均已逐张查看，1366×768；路径由唯一新 child 与父 tail 一致指明，mtime 落在 child 和正式 UI entry 区间。

| PNG（均在 verification/playwright/） | mtime UTC | SHA256 |
|---|---|---|
| a119-account-set-switch-dirty-def8659b32f39009_normal.png | 07:44:43.514896 | 5b677cdfb164a94099773ab8c34ba6121c5f8f4c5112696edd9eac71434ea81d |
| a119-account-set-switch-target-def8659b32f39009_normal.png | 07:44:43.866623 | ab7aaf5000780146f69ca19e6cd682ab3b0c6fe216425ff8c084da16bfb26c75 |

第一图清楚显示原测试账套、销售订单带未保存星号及“有未保存改动”，单据尚未编号；第二图顶部和首页摘要都明确为 `A119 隔离切换 def8659b32f39009_normal` / `A119-DEF8659B32F39009-NORMAL`，仅首页 tab，销售订单 tab 已不在，功能分组已经加载。它们支持本脚本的未保存页签切换行为；不证明跨租户业务数据全面隔离，也不能替代后续失败的 full-isolation 合同。

## 来源、父闭包与环境

实读当前 HEAD 与所有本次回执均为 `9fd582a411c618a91116fc683b90a16032628600`；plan09 与 frozen-plan 实算 SHA 均为 `08ad39a85eb829b78e2ac88cbb855246bd08a4dd7e5727f0c3e3bc820b74c8d2`。172 entry + 868 shared 共1040个 source pins 全部重算相符，manifest 另1项亦相符；此为1041项源绑定，未重新审查其业务内容。UI 脚本 SHA=`ae6fd9cbdc260f1f9bcf55111cea960840d0bea0d263804ccf32d8ff56c13166`。executed-wrapper SHA 与 intent 匹配，为 `a4ed106d7d16d8c74ee2a390e93a5246395af2726a61519c77b2d15340dbeb83`。

父与 closure 十项收尾全部成立：preflight/postflight ok，auxiliary closed，process/docker/execution complete，suiteLock releasePrepared/releaseCommitted，suiteIdentity cleanup closed/ok，secretScan ok/residueFree，两项 per-entry 原状态无错误。父身份 retainedDisabled=true/principalDeleted=false/runtimeAccessCleaned=true，准确保留其身份语义。secret scan 扫描7个 changed files，exposed/remediated/classificationErrors/cleanupErrors/residueFiles 均空。

closure.safeToContinue=true，**allPassed=false**；unchangedFrozenInputs、parentPIDAbsent、canonicalLockAbsent、actualWorkingTreeCleanVerified 均 true。strictCleanOptionEnabled=false、executionIntegrity.strictClean=false，如实记录。completion inputPinsUnchanged=true/canonicalPresent=false，diagnosticEvents=2/invalidEvents=0。

latestBefore 不存在；latestAfter、正式 parent-result、closure.parentResultSHA 和当前 selected-latest 实算 SHA 都为 `d174178031506373e079fb3aeb0002fe0fff197ed07b437a60d27ca0663fce8d`，runId 一致；不是复用旧 latest。

runtime-before/after 两份公开回执均 ok=true，原8容器/11卷保持、注册应用监听者不变且 fingerprint 验证通过，四项 HTTP 状态200；runtimeTransition SHA=`8da16bf7b48fd794798a67a533840a5f863754605319e5cffca26c76647c707a`，与 plan 指向的公开 after-safe 实算相符。父 expected/direct/frontend fingerprint 均为 `2df54ed2362a9aa488a387476ffd1ef7f5e91dd2ad212986c4807b6293c5e887`。没有重新调用运行态探针。

失败 full-isolation entry 的 invocationEvidence 仍 available/sealed=true、partial=false，SHA=`c46ae0911f40cc63a5416ce1fbaad968abcf27c23da72a70f33c3c7b74f50205`；Docker调用0，spawn intent/spawned=1、failed/pending=0。其 stdoutTail SHA=`1079dcf1f01ef47b8d842ae4a65c1266b9171f6e5fceb0f68b9a22c6dd0cc7df`、stderrTail SHA=`c3f42f28dfdfab7bb9c6438f3bb8c903ee64d07ebebed7dd9e517aaf887ffad7`。只做现有公开失败范围与安全终态保全，未复制失败输出、未诊断代码。

## 安全回执哈希

路径前缀 `verification/a220/remaining-v9-batch-08/`：

| 文件 | SHA256 |
|---|---|
| intent.json | 24613d08957a02024c0a8e93541bed013f607c29daa0d543c0f85b5e71404b0c |
| terminal.json | b31af9b08fcf1db488f599cfe5ca0d0327a68ecd3d970d9db84a541284fbc9c9 |
| runner-completion.json | 9b9916f37d324c21be562e8aaf0f6d1b52a7d24d2caee4628df8d5ceb9e60163 |
| parent-result.json | d174178031506373e079fb3aeb0002fe0fff197ed07b437a60d27ca0663fce8d |
| closure-review.json | fac6631fe9a3e969a724f9ca974569d5b7121e7075e3cfcf16037ed0f3e8c385 |
| runtime-before-safe.json | c4ebcb054a3e068965869dca0b8fec84e6e8571f9bd6514b00b7e48bea5abbe3 |
| runtime-after-safe.json | 33ce10f88b3ab8280d8e4f4d78f9da0a6aec48b46fb06fe7c2d7e4ac93d93ab6 |

承接边界：仅增加 `scripts/a119-account-set-switch-ui-regression.mjs` 这一项。保留同批失败的 `scripts/a119-full-isolation-regression.mjs`，以及尚未执行的 `scripts/a140-employee-financial-account-regression.mjs`；没有借 UI 通过抹除隔离失败，也没有自动重跑或把安全闭合变成业务全通过。
