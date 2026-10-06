# A220-R12 selected-02 recovery continuation 增量审查

A220_R12_SELECTED_02_RECOVERY_EXECUTOR_02_STATIC_ACCEPTED_WITH_PRECONDITIONS

结论：本次 continuation 执行器静态接受，0 个增量阻断。它从“已停注册应用、目标事务均未开始”的已知拒绝点重新建立前置，没有重放旧业务事务或重复 dev-down。接受仍以执行时的新鲜全部前置成立为条件；本报告不是恢复已经成功，也不允许新 suite。

## 精确接受字节

| 对象 | SHA-256 |
| --- | --- |
| `/tmp/a220-r12-execute-selected-02-recovery-02.mjs` | `dcbfd768b9a88f26f867629c82f4d4fddba547eb10617b3442ea550f3b8a800c` |
| 已实际拒绝的原执行器 `/tmp/a220-r12-execute-selected-02-recovery.mjs` | `82577a799586cddccda5d906f482fc67eac9a9376bc00b52ed64736b422c82d5` |
| 原具体 `verification/a220-r12/selected-02/recovery-plan-safe.json` | `3164705f1f8df88c94b08f764e0443af9fe7c33120a79962394d8f35345555b6` |

具体计划、三份 SQL、helper、目标图和数量均未改变。原接受报告边界继续适用；本次只比对两执行器 diff、直接 Python 调用链以及下列公开拒绝证据，不重新审计 SQL或完整历史。

## 首次实际拒绝已保全，不能包装成通过

已读取 `verification/a220-r12/selected-02/` 中以下文件并核实际 SHA：

| 文件 | SHA-256 |
| --- | --- |
| `recovery-first-pre-mutation-refusal-safe.json` | `3e3d946a889ae5eb4f3b1caccfef44af9184c533d3fb35a3472acbfeb853e403` |
| `recovery-result-safe.json` | `c95bfbc0eb0a776818a48969d9b45e7dbee55536f93e25fa55cd12daacf19eb9` |
| `recovery-failure-safe.json` | `a635ed07ff4abe0c27f0a119481bce05f0f84baf9c19d659feccf903d6880085` |
| `recovery-app-down-terminal.json` | `60e15cb1a2ff7334f5b6d8f688b04ab350d75aab607d5d6f1a78b34786aec931` |
| `recovery-before-after-stop-terminal.json` | `fbd495775e8c9cac9c6f49d4f43ad4ed94b2ca998a9d8225c032e69b78a27697` |
| `recovery-db-client-check-terminal.json` | `3359d0e5a20ec0945d4b581b481200cdb34bc5d3959d0f5bf1af1f05b6a80a8c` |

公开原结果 ok=false，耗时2.104秒，phase=fresh-complete-quiescence，commitAttempted/commitVerified/graphVerified/actorClosed/appsRestored/canonicalReleased均false；failure回执另记录 down=true、AssertionError、sqlPhysicalTerminal=true、noAutomaticReplay=true。

原 app-down 子命令2554实际 code0/signalnull/physicalChildTerminal=true，终态 `2026-10-06T18:40:23.461Z`；随后完整 snapshot 子命令2634也为 code0/signalnull/物理终态。公开 refusal 回执明确完整当前105图（除at）未变、1048来源hash未变、wrong/rollback/commit全未尝试、应用已停且claim保留。sqlPhysicalTerminal仅说明已执行的读命令终结，不冒充目标SQL已运行。

生成物仅为 `scripts/__pycache__/erp-isolated-runtime.cpython-311.pyc`，安全回执记录 SHA `b8895478ac137cded8209ba900f9bebd273ecac3be33e90f2b91ada3852d52a7`、确切原件已私有保全后移除；本代理未读取该私有原件或执行移除。

已核归档原件 `recovery-first-executed-wrapper.mjs` 仍为82577…，`recovery-first-executor-review.md` 仍为 `119f5745a394e0e892354f036640698f3ee5ca064e0e1b1d67102b21bd37381c`。原失败源与原独立结论均未被 continuation 覆盖。

## 本次实际增量

1. **新的排他输出。** 公开输出改为 `selected-02/recovery-02`，私有执行输出改为既有Q下的 `execution-02`；两个目录必须不存在，之后用0700创建，证据仍0600/wx。旧plan、snapshot、SQL、owner、首次结果从原S/Q读取，新执行产物只写新D/W。新的executed-wrapper及两review在新目录按原字节保全，不覆盖首次失败。
2. **字节码原因定点处理。** 在启动任何子命令前设置 `process.env.PYTHONDONTWRITEBYTECODE='1'`，现有 command将该环境传给 shell/Python；不忽略untracked、不放松strict-clean，也不改受管源码或清理任意缓存。原pyc来源是 isolated-app-process的stop路径在 `trusted_runtime_run_id():294–296` 动态导入runtime模块。continuation不再调用stop；后续dev-up调用的Python管理命令继承此环境。应用supervisor使用clean_environment会移除该变量，但其 `_supervise` 路径直接进入supervise并返回，不调用上述runtime动态import，未发现此调用链会再次触发同一已证pyc原因。本结论是静态路径判断，不是运行证明。
3. **不重复停服，先证明已停。** 原dev-down命令被替换为 `verify-previously-stopped-apps`：要求application-state不存在，首次result.phase恰为fresh-complete-quiescence、commit未尝试/未确认、canonical未释放、原读命令物理终结；然后重新核8080/5173无listener、DB other clients=0。原应用state只从已保全私有旧件读取并复制到新的W；不伪造新注册状态。字段或现场不符就拒绝，不尝试猜测性停服。
4. **重新取得独占恢复claim。** 继续调用原 `acquireRegressionSuiteRecoveryClaim` 协议。旧claim的PID若仍为同一活跃进程，helper会拒绝；仅在旧执行人已终结或原PID身份不再匹配时取得新epoch/token。没有改原owner字节，也不擦除原claim。最终移锁仍校验本次确切claim内容/PID/fingerprint及原owner/dev/inode。
5. **事务前再次完整核验。** 新执行仍从原 `fresh-snapshot-private.json` 开始，在新现场重新capture完整图并与before（仅去at）比较，然后source()/精确actor DBRedis会话0；不能只凭首次safe布尔跳过这些检查。新intent保存旧refusal实际SHA、priorPreMutationRefusalPreserved和pythonBytecodeDisabled，明确这次是拒绝后的继续取证与执行。

## 原硬条件保持

计划SHA、两独立review marker及本报告SHA参数、最终自身SHA、builder/helper/inspectionSQL/snapshot/state/三份SQL pins均继续检查；baseHEAD `c017e68dc7fdf712177b6e60a10042254c8b61d8`、strict-clean和原1048来源逐项校验未削弱。标准full2/2不变，noNewSuite/noNewStandardFull保持。

wrong/rollback/commit循环、真实code/signal/精确CAS错误首行、正确ROLLBACK后全图不变、唯一目标COMMIT及完整receipt/after验证没有diff。仍以56业务行+2自有锁、37原expired锁逐行恢复、8预留补偿、105当前完整保护为目标；任何未知结果不自动重复SQL。原失败中的unknown latch与缺失锁body不改写。

业务图闭合后才调用精确signed-ledger actor恢复；应用恢复前再核source/原资源/DB其他客户端0，随后注册应用/健康/指纹/资源及新鲜完整图验证；所有证明成立才在原子validate中查旧latest/owner/claim并移锁。rename后立即released=true、后置错误如实报告的修订保持。应用启动前若COMMIT未知或必要证明失败，不进入dev-up，claim保留且不自动重放。若已实际调用app-up后失败，应用状态须以原child终态和注册marker为准，不能凭appsRestored=false声称没有部分应用进程；该分支同样不移锁或自动再启动。若已经完成移锁，后置证据失败必须如实记录实际释放状态。

前置结论：root可在本报告与原具体计划精确绑定、执行时再次通过全部原guard之后运行此唯一continuation。它不会把首次2.104秒拒绝改成PASS，不构成新的业务suite，也不增加目标COMMIT次数（首次三类目标SQL均未尝试）。后续实际成功仍需新目录的真实terminal、receipt、全图、actor/runtime/canonical闭合独立验收。

本代理未执行executor、Python业务脚本、测试、DB/API、浏览器、Docker或进程/runtime操作；未读取任何private值或原双流；仅写本 `/tmp` review，未修改仓库或verification。主9/10/full2/2、R12未验收及原失败全部保持。
