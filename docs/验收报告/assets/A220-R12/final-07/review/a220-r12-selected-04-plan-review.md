# A220-R12 selected04 具体计划独立绑定审查

A220_R12_SELECTED_04_CONCRETE_PLAN_ACCEPTED

结论：具体 plan04 无新增阻断，可作为 root 构造冻结 readiness 的已审候选。实际 selected04 尚未执行；启动前仍必须通过已审 launcher 的新鲜 source/runtime/资源/canonical/独占目录守卫。本报告不是第三次 full 授权，不是 A112 或 R12 已验收。

## 精确绑定

- 计划：verification/a220-r12/selected-plan-04.json。
- plan SHA-256：b0d8d52ac8256b09b45e8ac82b79ca6e4c5cfcf0e0b540898fee2ebae183a738。
- 实读 git HEAD：5e6360dcd081dea9e6c6fdf1e8de4d03dd0b9a61，与 plan.baseHead 完全相同；git status --porcelain=v1 -z --untracked-files=all 返回空。
- run04：/tmp/a220-r12-run-selected-04.py，c4eb71ca75a1bfc0d11d92ddeb93d18b7502e702de3fd21727ee8fa6230302cc。
- close04：/tmp/a220-r12-close-selected-04.py，d3352453331d8816db52bc21e1e478c4748e7a02e9546a08f6c37488bfc75a7b。
- 两包装器实际字节等于 plan 字段，且等于已审版本。已审包装器报告 verification/a220-r12/a220-r12-selected-04-wrapper-static-review.md SHA 4f275c3f6f8e5b31189eb83d60193a389632821c674bf67cc6077870db90e178 已列入 evidencePins。

使用 launcher 同一 tracked selector 重新只读列出文件，共1048项；与 plan.sourcePins 的键集合完全一致。逐项当前 SHA 全部相同，缺失/增减/差异均0。13个 evidencePins 逐项存在且 SHA 全部匹配，未通过重跑补造任何证据。

| 当前源 | SHA-256 |
|---|---|
| scripts/a112-table-core-scroll-regression.mjs | 0abe7572abb40f3c5dbdcb2a4c87901e11f4e784167bc62fb6f7b223d67db6ff |
| scripts/a112-owned-fixture-contract.mjs | eedda29dd034594c439afbd83c2a1714c8bc0e753e667e69e49b9e46810bff06 |
| scripts/helpers/a112-owned-fixture.mjs | 46718032cd8b0fb2cc5f34753112fc91b09452f48c5901ff61795e25c5ded37a |
| scripts/a112-owned-fixture-pg-contract.mjs | 67afde93bf69386f51a9316e49f4ea13445623ba9e5aa2fd2cb0c39dbd1bd9b8 |
| scripts/run-regression-tier.mjs | 4ef2e291f0b20df394bb74c92fa922f456f03d49c840d78095914983750b7d89 |
| config/regression-manifest.json | a3a9367fec560d838551e2bf69d214f3a4062f24afabe76d33a10d4c06bd703e |
| docs/12-当前批次验收清单.md | a004cb310c00f0b3383619f926dcc3a2cdeb8722abdf3a94fb9be9dd734457b5 |

## 门禁适用性与本次待验证范围

新离线结果 verification/a220-r12/a112-owned-fixture-contract.json SHA f477c3690dce8b3bb5f2fd642c2d8a67e97e37b2d06370f235a22a4b647f2573，ok=true，共78条唯一检查。当前两文件的独立实现 review SHA 00e7a0856d6d008d33247edf7b7baa9aede82fe2b26c99a356ac2726ea28123e 已明确接受，并精确绑定当前 main/offline 源及78结果；该JSON自身仅内嵌helper SHA，不虚构其中已嵌入main/offline SHA。归档同时保存两源与结果的上述字节。15条新增检查提取实际main finally执行VM合同，覆盖单次managed-fence释放、失败拒绝及最终tracker，并不代替真实Redis/业务页面。

真实 PG run9875bfded28a4ad0b904988d865d72ae 的 result SHA 7d20f03e72c549cfcfc96807f93ad17b0c52c13e0a70ea2da4626ae6c7d62517，实际13条唯一检查、ok/removed=true、unknown=false、originalTables105；其plan.helperSha/scriptSha精确等于当前未变 helper/PG 两pins。wrapper-terminal SHA f252e30736a6bbede5d800a800c26c9689d24a6bc72a900e659c6bc229a7361b 为实际exit0、physicalChildTerminal=true，耗时5.318677417秒；canonical-release SHA 63fe8d5b45aea8d0808fbf279fa98576a829520b5bade1f518a0bccb83383f31 证明已释放；独立实际 review SHA 8dcc19c15fc92ddb0aaddc14403ea23b4488d75154301dbb91f988d88a532c8c 也精确入pins。其来源中旧main/offline属于当时记录，本次只承接未变SQL/model：9模型owned行、恢复1原锁及public105保护，不借它宣称当前真实58/37/actor已通过。

plan command精确为 node scripts/run-regression-tier.mjs full --only scripts/a112-table-core-scroll-regression.mjs，scripts仅此1项、count1。当前manifest.full仍172且该入口恰出现1次。runOnce/noContinueOnFailure/noAutomaticReplayOrCleanup为true；R12 maxFullGateRuns0，standardFullRunsUsed=standardFullRunsAllowed=2，noNewStandardFull=true。没有重放03、其他入口或额外full额度。

plan的预期58=56业务+2锁、恢复37，与已审close04一致。close仍须本次唯一UUIDv4 child、实际null runnerRunId与sealed/nonpartial原entry证明、同源/时间绑定、9张固定有序且本run互异PNG、27CREATE/26AUDIT、两精确POST锁200、无unknown/未终结操作、原operationClosure及最终finalOperationState精确pending0/rejected0、8预留解除、actor.closed、完整105原行后验、父十项闭合及正式唯一entry exit0。旧102表观察及模型证据均不能替代这些新child要求。

## runtime 与旧失败边界

runtimeTransitionPath精确指向 selected-02/recovery-02/recovery-runtime-after-safe.json，SHA35ab713e1fc1f44d92487599f79d4ac944837c9abd90951f406361c5e241afca并列入evidencePins。公开proof绑定applicationStateSHA9772b7e4610194a998d92dc1749de661541f72169d9daa8347e6d1967575a3c7及isolatedRuntimeStateSHA38e9612503d5141378f4864e18819d5d246ec62621ef80a80704c15ef0ed0d3d，原8容器11卷与恢复后指纹/完整快照检查通过。

plan.runtimeListeners逐字段等于PG wrapper的afterListeners：8080/PID4725/backend cwd/Oct7 02:46:37；5173/PID5030/frontend cwd/Oct7 02:46:45。runtimeFingerprint为1123fefb5b7d54a5c0fbd684b9aec349f4309479926cd98333f9e7d850504505。以上是绑定已有公开proof；本代理没有读取应用state或私有runtimebaseline，没有重新探测PID/端口/健康。launcher20—41仍会在实际启动前和终态后核当前statehash、daemon/原8容器11卷、精确监听身份和4个HTTP200；不得把本静态报告代替这些新鲜事实。

新增只读观察/目标绑定/边界三件精确进入pins：202fc15d…观察、ba7c3596…目标绑定、a40ce7a4…边界全文；原03 closure ed63567f…继续allPassed=false/safeToContinue=false。它们明确只有102原保护表相同，其余3父身份表未逐行归因；Redis目标已由两CLI实际身份补证绑定，但不可归属opaque expiration/member仍没有独立全图证明。不补造旧child actorCleanup.closed或最终105后验，不重放已经成功的业务COMMIT/actor清理；新run必须自己建立新鲜基线并完成原完整105后验。

## 检查点与治理

actor-cleanup-archive-check SHA598c7288b71e1652f64e8ef4ede4fe55c4353a797e8690ff86341c6e8310582a：ok=true、44归档文件（43份来源复制+index）、byteAndShaMatches=true、敏感发现0、newSelectedExecuted=false。对应index实际SHA4743cba1ef725ba223eb8178bb8fc9e011356f75973eafd7a55a52a04ba47bf9，保存原03失败与当前两源/78结果/审查。未重新全量审查历史归档。actor-cleanup-docs-governance.json SHA cbf1099b5fdf6d6078c3faf0b7eec31baf3a765e4080770d7a573e22854d47af，为copied actual tool JSON、exit0/ok=true/reportCount294，本次未重跑治理。

第6提交后clean HEAD已实读成立，plan记R12 6/10；docs12的“准备第6检查点”是该提交前冻结文字，任务仍in_progress/maxFull0，未提前记验收。main9/10/full2/2、原18包12/18和全部历史FAIL保持。下一步仅root依本plan及本报告SHA构造readiness并通过原新鲜守卫，再执行既定一次selected04；本报告不宣称已有该次运行结果。

本次仅本地只读文件/哈希/Git状态核对，没有suite、测试、API、DB、浏览器、Docker、运行进程操作或private读取；仅写此 /tmp 报告。
