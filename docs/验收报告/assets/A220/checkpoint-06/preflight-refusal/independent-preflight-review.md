# A220 plan08 05c：后端指纹拒绝与安全闭合独立审查

结论：**PASS，0 项阻断发现；本次为启动预检 FAIL，A217/A218 均未执行。** 公开最小回执、原始完成记录的哈希和当前固定源码控制流一致：旧后端构建指纹不等于当前工作区期望，失败发生在共享基线/登录及业务循环之前；父catch完成既有ledger/recovery与canonical释放路径，无报告的恢复或锁释放异常。可按已授权项目isolated应用启停流程刷新本地应用版本，保留原Docker/卷身份，随后另行绑定新应用PID/指纹与新尝试。此报告不证明刷新已完成，不把启动FAIL变成业务FAIL/PASS，也不消费full。

`A220_PLAN08_PREFLIGHT_REVIEW_PASS_NO_BUSINESS_EXECUTION`

## 回执精确绑定

HEAD `9fd582a411c618a91116fc683b90a16032628600`，plan08 SHA `58fd2f9af2a4555badf20c1f501e4821b0b2e15ab347654dedfcd95890514f91`，run wrapper SHA `a86219b2a861378c89b354c1ec58093db699265653321bfb34e2d2c5c0481aba`。以下文件均在 `verification/a220/remaining-v8-batch-05c/`：

| 文件 | SHA-256 |
| --- | --- |
| preflight-closure-safe.json | `618904b6ca547f6b407cecbfda0799f57397517b7b1123d8d61fdc57ca821f0b` |
| intent.json | `61bae7250bf886fa09ac56598701deb7edbf6c6f3f74f641a4f5fbeab2058cec` |
| terminal.json | `739a85163891f9e9586e6fece82d675e1176bbe3d03518f6ad5c8caa6c570557` |
| runner-completion.json | `6ae963075b043a3106e58e211ceffc6a022b57ebf25f9ac47a4cd6bbfed94339` |
| process.json | `e89afc9328bb72ff5a1aadaf35405dec407da48be112fe9d3fd43866a24926e4` |
| runtime-before-safe.json | `0956075551a85b9a5523c55082e4a602e35c8960ec2faf693f5167a7bbd6824c` |
| runtime-after-safe.json | `2b354cd6e0cf60a6d0b16495daec4f68211c607e967bd72d5db3b713a942dd36` |

intent逐字段等于terminal相应字段，terminal逐字段等于completion相应字段；process PID、terminal PID、最小回执PID均57561。命令与plan08首批精确一致：标准area:production，仅A217和A218，顺序不变。启动 `2026-10-06T07:13:00.598922Z`、终态 `07:13:50.600333Z`（中国时间15:13:00–15:13:50），实际运行50.000904秒，正常返回exit1、processMetadataComplete=true；不是超时后由本审查终止。

latestBefore和latestAfter均exists=false，实际目标路径为 `verification/regression-tier-area-production-selected-2-b5f767b6f2b820ef-latest.json`；diagnosticEvents0、invalidEvents0。最小回执明确parentRunId=null、formalParentPublished=false、executedBusinessScripts0；不从程序曾生成内部runId推造一个未发布的正式父身份。

## 错误字节与来源控制流

实际运行指纹：`2daf7c07f7c6369039e1614f705a03b85b76667a672bd720d238b60ac535c726`。

当前工作区期望：`2df54ed2362a9aa488a387476ffd1ef7f5e91dd2ad212986c4807b6293c5e887`。

最小回执的完整stderrExact为单一“Regression preflight failed: Regression backend was not built from the current workspace: running=…, expected=…”消息。将该公开精确字符串加**一个LF**编码为UTF-8后计算SHA，结果 `ca38ff741fe9c2509818d3f3840dfadb86d0c0e719aa92002a38220dbf667cba`，与回执stderrSha256及completion.logHashes的stderr一致；stdout空字节SHA `e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855` 同样一致。由此可核对记录的严格单行输出，未读私有原日志。没有 `preflight recovery failed:`、`preflight lock release failed:` 或pre-baseline错误后缀，没有其他stderr字节被这份公开投影省略后仍冒称同一SHA。

本次读取的runner、preflight、auth和ledger四个来源SHA均实际等于plan08冻结pin，未重扫全部源码：

- `scripts/run-regression-tier.mjs`：`4ef2e291f0b20df394bb74c92fa922f456f03d49c840d78095914983750b7d89`。
- `scripts/helpers/regression-preflight.mjs`：`1d1977c83184e081e64b9de93ed7b8fe676fb904936c44850da64e8a3eeb6c7f`。
- `scripts/helpers/regression-auth.mjs`：`7bd3192921e5b2723d2099a4cf60e08fd7e4a1e4b48e6e22befc01dc44cfa1de`。
- `scripts/helpers/regression-fixture-ledger.mjs`：`f54a4c4ac7e5a978920ff03a7b9346ee464aac88e890b221ff399ee33e6b5a26`。

`regression-preflight.mjs:1642–1648`先取direct健康响应中的指纹，计算workspace期望后，在1648抛出与公开stderr完全对应的错误；前面的受控库存能力与共享管理员guard检查已先经过，但后面的frontend验证及1677的 `readSharedRegressionBaseline` 均未到达。该baseline函数1899起才创建preflight隔离fixture、开fence、登录并读session/角色矩阵；本次指纹错误不能来自这些后置步骤。

runner在330行等待preflight，正常返回后才会到477行创建suiteFixture，512行才进入子脚本循环。1648抛错进入355行catch后最终exit1，不回到业务循环；因此不是“业务可能执行但日志缺失”的情形。零diagnostic/空stdout/无formal latest与这一控制流相互支持。此结论限于无A217/A218业务执行；不能把它误写成父级预检、锁治理、健康读取或恢复辅助函数也完全没有动作。

## 父ledger、恢复与释放

这次与旧plan06的artifact publication前拒绝不同。runner在315行已标artifactBaselinePublished=true，320–328行建立private父ledger并将owner置preflight，然后330行才调用触发错误的preflight。因此本次走的是**已发布baseline后的catch分支**。

355–408行catch按原合同执行：

1. `closeAndRecoverRegressionFixtureLedger`读取并验证父ledger；因共享baseline创建fixture步骤尚未到达，正常此路径只有已初始化header、没有本次preflight登记。helper对空entries返回closed=true、registeredCount0、identityCount0、results=[]；这是控制流合同说明，本审查未读取private ledger原文，不将它另作实测计数回执。
2. 使用仍在本父进程中的writer正常seal，再 `removeRegressionFixtureLedger(requireSealed:true)`；没有伪造seal或跳过签名验证。
3. 对精确suite身份调用 `recoverIsolatedAdminSessionFixture`，保留既有tombstone规则，并允许身份从未创建。这个函数仍会按原合同核身份/Redis；不能从“业务未执行”推断恢复代码未运行。
4. 只有cleanup.closed、fixtureLedgerClosed及executionIntegrityComplete成立，才置release-ready、childPid0/空child记录，并通过assertReleaseReady；异常必追加 `preflight recovery failed:`。
5. artifactBaselinePublished为true且suiteReleasePrepared成立后，456–468行执行 `suiteLock.releaseSync()`，完成后置completionCommitted；抛错必追加 `preflight lock release failed:`。471–472行输出这一精确错误并exit1。

公开stderr无上述错误后缀，completion.canonicalPresent=false，安全回执canonicalLockAbsent=true、parentPIDAbsent=true，与正常恢复并释放canonical的路径一致。PID absent是root公开观察回执，本审查未重新查询进程。代码在catch仅构造内存summary，没有调用正式latest publication；因此无formal父/十收尾报告是此路径的正常边界，不能补造“十收尾全真”。同样不从无错误文本额外编造release.cleanupErrors数组的具体数值；这里确认的是未报告的恢复/释放异常、canonical已释放和父已退出。

## 原运行保全及应用刷新边界

completion.inputPinsUnchanged=true、安全回执unchangedFrozenInputs=true。前后runtime安全回执分别在07:13:00.598317Z、07:13:51.549560Z记录ok：原8容器/11卷、原应用监听、原指纹保持，四个既有HTTP均200。这说明此次拒绝没有改变原运行环境；**原指纹保持不代表它等于新源码期望**，两种检查用途不能混淆。本报告不把这些历史时点事实当作正在进行的应用刷新后状态。

root通报已新鲜通过A207 verify及两app verify，并按既有授权执行 `dev-down/up --isolated` 刷新应用；这些新步骤由root负责，本审查未另行执行或验收。此次故障的最小纠正对象是应用构建/运行版本，不是业务数据库、Docker容器/卷或数量算法。刷新后应保留旧回执和原Docker/卷身份，绑定实际新应用PID、cwd、后端期望指纹及前端代理身份，再以独立新尝试及对应获审运行基线续跑；不能覆盖旧05c证据、沿用旧PID/旧指纹断言冒充新运行，或改guard接受旧版本。

既有88/97不因本次启动拒绝减少或增加；A217保留plan07旧业务FAIL且本次未补验，A218继续未执行。full仍0/1。`safeToContinue=true / allPassed=false`只说明本次启动拒绝已安全收束，可做已授权的应用版本刷新及后续明确续跑准备；不构成自动重跑旧attempt或full授权。

本审查只读公开安全回执、必要源码和精确来源pin，唯一写入本报告。未读private凭据/ledger/归属恢复快照或原日志，未运行测试、suite、DB、API、服务、进程探测或浏览器，未改repo/verification，也未重复归档扫描。
