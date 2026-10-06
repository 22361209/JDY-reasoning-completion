# A220 唯一 full 失败结果增量独立审查

**结论：真实失败结果与安全闭合核验通过，0 证据绑定阻断；full 本身 FAIL，A220 不得标完成。**

`A220_FINAL_FULL_FAILURE_EVIDENCE_AND_SAFE_CLOSURE_REVIEW_PASS`

审查截至 `2026-10-06T13:22:58.617655+00:00`。仅只读公开父结果及安全回执、冻结来源/Git；未运行测试、suite、API、DB、服务、进程或浏览器，未读取 private、原日志或凭据。A58 根因由另一 reviewer 负责，本报告不作归因或修复判断。

## 实际结果及精确来源

- runId：`feed1155f5d743b3abf9b5a45310daaa`。
- HEAD：`34a1e44e523b1f9aabae1fd5e163c089bd8c62f1`，当前工作区干净。
- plan10 SHA：`81dc95bfc7a0c49cf696a2c1694aa05b506490af3ad005741261231a4b3558ec`。
- readiness SHA：`f934522ef896091d73753fb77d899e3dd8596a19137c0ccfab1c0db95d4d1292`。
- 原 wrapper exit `1`，耗时 `1087.201099` 秒；expected `172`，实际执行 `51`，其中 `50 PASS / 1 FAIL`；`121 未执行`，badCount/scriptBadCount 均 `1`，无 terminationSignal。

实际 51 项逐项、按顺序精确等于 manifest.full[0:51]；前 50 项均 ok=true/status=0，末项为 `scripts/a58-user-management-regression.mjs`，ok=false/status=1。A58 实际时间 `13:20:27.103Z–13:20:48.638Z`，durationMs=21535。closure.passed、failed、unexecuted 分别精确等于 manifest.full[0:50]、[50:51]、[51:]。121 项从 A59 formal-login 至 A220 document-role 均未在本次运行执行，不能计作 121 项业务失败。

| 实际公开证据 | SHA-256 |
| --- | --- |
| `parent-result.json` | `7b82a931684d8e0495344fffd88c5d912447efc389504b1806829ac1f41fa038` |
| `intent.json` | `4a1589c7443f4621f29ff889ee1b985a689fb4b83855f2316e5e0a4a5c55bd3f` |
| `terminal.json` | `3fdec6fe09acffa3032222193214eb09458a34a84127f6eeefac59ab4b0e32fe` |
| `runner-completion.json` | `304594c7a86273cd437ba7e2cbd9d64e6209221696c68ec885b33c6213acf3fe` |
| `closure-review.json` | `29d6b0408b7ea98f8049065ce53f186102e583de64cd1fea79c51984d5553cae` |
| `runtime-before-safe.json` | `7372192dcae9f44dc845d41e836b485c32cf5763c536d50d2a0a6e1eb58fbb2e` |
| `runtime-after-safe.json` | `4b4679bca505a428d1ff169022bb78f6eef6b9aa263d03c915c0b7f63e15c078` |

上述文件位于 `verification/a220/final-full-01/`。公开父结果 SHA 与当前 `verification/regression-tier-full-latest.json`、completion.latestAfter.sha256、closure.parentResultSHA 全部相同；runId 同样相等。原 latestBefore 是不同 run `571b08b32eb64b00a91afee52070b361`，SHA 也不同，无使用旧 latest 的混淆。

intent→terminal→completion 的完整字段继承逐项相等；记录 parentPid=14889 与 process.json 相等。wrapper 时间 `13:03:19.948703Z–13:21:27.150326Z`，父时间 `13:03:21.626Z–13:21:26.004Z`，51 个 entry 时间均按序落在父窗口内；closure 于 `13:21:46.197838Z` 发布。51 个 invocationEvidence 均绑定本父 run 和对应 script、available/sealed=true、partial=false；公开诊断观察 51 个与正式 entry 的 script/status 对应，invalidEvents=0。未读取私有诊断原文。

## 输入与安全闭合

实际执行命令为 `node scripts/run-regression-tier.mjs full`，无 only/continue-on-failure；selection.mode=tier、requestedScripts=[]、完整 172 项顺序匹配。executionIntegrity.complete=true、strictClean=true，rootDigest 为 `cb0ec6dcf9bcb8c4b7101fe67e2a82a04fe0fd34c2c1da5f28f78125abc56125`。

当前 172 入口 + 868 共享源 + docs/12 共 1041 输入的路径集合和 SHA、86 evidence pins、27 direct pins 全部仍匹配；frozen-plan/frozen-task 与当前冻结对象一致。executed-wrapper SHA 仍为 `92c44fdef7235fa9e7282121fb3c706433515ba840f0ee4738dae1dc574dc91e`，close-v4 仍为 `e89ae03072681420aa46f3692dd36bae9e118c60d7e52290269a3c18aed340cc`。

从父实际字段重新计算 preflight、postflight、auxiliaryFixtures、processOwnership、dockerLeaseClosure、executionIntegrity、suiteLock、suiteIdentity、secretScan、perEntryOriginalState，十项均 true，且与 closureChecks 完全相等。setup.ok=true，无 setup.error；51 项均无 sharedStateInvariantError。closure.safeToContinue=true、allPassed=false，与真实结果一致。

runtime before/after 均记录原 8 容器/11 卷保持、新应用监听及 fingerprint 保持，公开 transition SHA 为 `13a946fd6a0ff9a0cfffe0a54a6297d11805e53df50771421754366d67f23688`。suite lock releasePrepared/releaseCommitted=true，completion.canonicalPresent=false、closure.canonicalLockAbsent=true；本次只核路径存在性，canonical lock 实际不存在。parentPIDAbsent 依据安全 closure，不冒称本次独立进程探测。suiteIdentity 的 runtime access 已关闭，按设计保留 disabled tombstone，principalDeleted=false；不改称物理删除。secretScan/residueFree 依据实际父结论，本审查未新增扫描。

## 配额、历史与最小归档边界

process.fullGateRunsUsed、closure.fullGateRunsUsed、intent.fullAttempt/fullGateRunsAllowed 均为 `1`，启动前 usedBefore=0；**full 配额已 1/1，用尽，不重跑 full，也不建议重跑已通过的 50 项。** safeToContinue 只说明安全闭合，不能授权额外 full 或整包验收。

必要 97/97 是此前跨运行证据，不能回写成这次 full 成绩，也不能用其覆盖本次 121 项未执行。原 readiness 的 fullGateRunsUsed=0 是启动前冻结快照，保持原字节；本次实际 1/1 由 process/terminal/completion/closure 追加记录。此前 readiness 独立 PASS 报告 SHA `07ac52144d6118b9473741dd63303961b333f8a63e690d79f512f3bb72579e3d` 未变，其含义始终只是批准启动。

最小归档建议：保留上述回执、冻结 plan/readiness/执行 wrapper 及其 SHA，增加一份失败安全投影和短报告。安全投影只保留父身份/HEAD/来源 SHA、command/selection、开始结束时间/原 exit、172/51/50/1/121、51 个 entry 的 script/状态/时间、精确 121 项未执行名单、十项收尾/strictClean/rootDigest/runtime 计数及原父 SHA；不直接复制 stdout/stderr、权限矩阵、凭据/归属快照或私有诊断原文。A58 原因仅引用另一 reviewer 的已审安全结论。此处只是建议，未复制、派生、扫描或写入 repo。

本次可确认“唯一 full 失败已安全闭合”；不可确认“full 通过”或“A220 完成”。历史失败及既有必要证据限制保持不变，后续只按本案根因、范围与剩余额度独立决定，不自动扩大执行。
