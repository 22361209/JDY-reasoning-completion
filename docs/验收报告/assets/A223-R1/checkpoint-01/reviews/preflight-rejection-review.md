# A223-R1 targeted A58 preflight 拒绝收尾独立审查

**结论：PASS，拒绝事实与限定安全收尾有证据支持；可继续独立 A223-R2 静态登记工作。没有 A58 业务执行或 PASS，不存在正式父结果/十项闭合验收。**

`A223_R1_PREFLIGHT_REJECTION_REVIEW_PASS_WITH_PROTECTED_COMPARISON_LIMIT`

仅只读公开安全回执、冻结 plan/task/wrapper、现有 runner catch 与精确身份恢复源码；未运行测试、suite、DB/API、服务、进程或浏览器，未读取 private。唯一写入为本报告。

## 实际冻结与拒绝

| 对象 | SHA-256 |
| --- | --- |
| `preflight-rejection-safe.json` | `0977f25a9034ed876b0b5a2f70a1f4dcfa4aa22e5ef0afdeaad01b4e3c440877` |
| `frozen-plan.json` | `538149e22200c463f252718e8456bc2de271de57a98bb89592d7efec51f59c93` |
| `frozen-task.md` | `814f5171881608b01eb687b310f1f76145b93d9f8f712b77768a52c6f2a4bc32` |
| `executed-wrapper.py` | `31e860cb2dcae8cc9daa90ab36366c83f2bb3d6e57d3b91738917d7956811299` |
| `terminal.json` | `89972750f35d7f8bf93d9e5f5075c4d1dbbb92d4611b25453cc6a993545e1a3c` |
| `process.json` | `bc1b7ac05ecbeb7db6666cf22a4fb63d1120ed73e5f1c2df2c621c23989ad5c7` |
| `wrapper-failure-safe.json` | `d12ad68ebca07a0f939e00584d5bfeb245c3bcff1957836e6676152006f2afb0` |

上述文件位于 `verification/a223-r1/targeted-a58-01/`。intent 中 plan/wrapper SHA 与实际字节相符，HEAD 精确为 `0b101682ed725d2b234afe5d29b6a5a6a06e8de7`；1043 个 source pins 当前全部匹配，Git 工作区干净。

实际命令只选择 A58：`node scripts/run-regression-tier.mjs full --only scripts/a58-user-management-regression.mjs`。parent PID23033，startedAt=`14:09:22.427792Z`，terminal=`14:10:09.876585Z`，exit1、47.451482秒。launcher attempt用掉1次；A58 entry=0、diagnostic=0、standard full=0，父A220 full仍1/1。wrapper-failure 的 childStarted=true指标准runner进程已启动，不代表A58业务子脚本执行。

stdout=0字节。以公开 violations 两条理由和冻结 runner 的错误前缀/换行重建 stderr，实际得到381字节、SHA `e4e06c7e240e0dfb9c8f27d16db04044a5a313b04446a9488f9cd3db8baa903f`，与安全回执精确相等；因此不是只检查包含错误关键词，能确认没有追加 preflight recovery/release 错误。两条理由是 auth helper导出集合及local module静态审核集合未登记，不据此推断A58业务断言失败。

## 触达路径与身份变化

冻结 `run-regression-tier.mjs:285` 起先 acquire suite lock、捕获Docker ownership并处理closed receipts、持久化execution/artifact baseline、初始化parent fixture ledger、写preflight owner，然后调用preflight。

`regression-preflight.mjs:1602–1623` 在分类所选入口后发现上述两条静态违规即抛错；它尚未进入后面的health/shared baseline，也未调用`readSharedRegressionBaseline`内的预检身份创建。runner第二个try中的suiteFixture创建及entry循环亦未到达。故“无A58/无本次预检suite新身份创建”有控制流支持，**但不能说锁、ledger、Docker ownership或数据库完全未触达**。

runner catch (`run-regression-tier.mjs:355`起) 关闭/封存/移除parent ledger，随后仍调用`recoverIsolatedAdminSessionFixture`处理固定`r_full_000000000000000000000000`保留身份；仅在cleanup.closed、ledgerClosed、executionIntegrityComplete时进入release-ready并释放canonical。此catch最后只向stderr报错并exit1，未发布构造于内存中的summary。实际单项latest、parent-result、runner-completion均不存在，不能补造formal result或套用十项全绿。

静态精确目标依据：无ledger userId时的recover先按固定suite username/displayName解出唯一行，验证ownership sentinel；允许的legacy分支也只接受固定suite principal及精确关闭签名，不是普通用户/前缀清理。其hardDisable随后按解析出的精确UUID更新disabled、`{disabled}`凭据、空DB session与自有sentinel，并递增generation/version/updated_at；quarantine精确撤销其roles/grants/scopes。最终closed要求保留身份状态、Redis及日志收尾成立，否则抛错进入追加recovery错误分支。

本次安全回执保留的tombstone为count1、disabled=true、credentialDisabled=true、ownedSentinel=true、noDbSession=true，roles/grants/scopes均0，version2851/generation1263、updatedAt=`14:10:07.562288Z`。与catch时段及hard-disable字段变化一致。此处凭据结论仅为`{disabled}`标记布尔证明，未读取私有值。

## safeToContinue 的支持与限制

安全回执记录parentPIDAbsent=true、canonicalLockAbsent=true；本审查只核canonical路径确实不存在，没有另作进程探测。原8容器/11卷、注册应用监听与fingerprint保持，4项HTTP200；runtime transition SHA `746e327038e5b8d69c7f75cb5ac709c26f07b629581ea225ddb3faea43c3f199`与原恢复回执匹配。结合精确stderr无追加失败、源码catch只在关闭条件成立后release，以及当前保留身份安全状态，足以支持结束本次拒绝现场并继续独立静态登记。

105表比较只有104表摘要不变，`public.sys_user`摘要改变，protectedRowsUnchanged=false已如实保留。精确恢复源码为保留suite身份变化提供因果依据，**但原保护证据是表摘要，不是33个用户逐行before/after，不能声称所有其他用户全行均已独立比较**；也不把静态推断升级为独立DB复验、全部private文件清零或新的formal十项闭合。

本次safeToContinue是上述证据限制下的安全续作判断，不授权未知原用户修改、额外full或直接重跑未登记入口。A223-R1的真实A58业务仍未执行/未验收，依赖登记须独立A223-R2；A220仍未验收，其历史50PASS/A58 FAIL/121未执行、full1/1和必要97跨运行边界不变。
