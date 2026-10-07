# A220 第三次标准 full：具体 plan/readiness 独立审查

A220_THIRD_FULL_CONCRETE_PLAN_ACCEPTED

结论：最终具体候选的来源、授权、97项承接集合、必要依赖证据及运行身份连接接受，0个剩余阻断。本报告接受的是计划与来源适用性；第三次 full 尚未运行，readiness 仍为 false 候选。须在本报告与另一代理对最终 wrapper 字节的独立审查均通过后，由 root 一次封存 reviewPins、置 accepted/ok=true，并以新算出的最终 readiness SHA 启动既定唯一一次 full。本报告不替代另一条 wrapper 实现审查，也不预先认定 runtime 当前健康或 full PASS。

本次仅只读 Git、实际文件、公开安全回执和既有独立审查，计算声明文件的 SHA 与集合。未执行任何项目门禁、wrapper、测试、API、DB、浏览器、Docker/进程或运行态探测；未读 private、凭据或原日志，未修改 repo/verification。唯一写入为本报告。

## 精确候选绑定

| 对象 | SHA-256 / 值 |
| --- | --- |
| 干净 HEAD | e0711b24219dd116cb8b74a8728318693906d6ad |
| verification/a220/third-full-plan.json | 842e52a19d955c0ca76594272ea739becb4e033f0695482c0b892456d8d94c90 |
| verification/a220/third-full-readiness.json（false候选） | f742a981abf5768c5e90423acb112efbfb2565ca2a11ecb0d1b11c745d0bcd9e |
| docs/12-当前批次验收清单.md | 8a4f3bee522604e6f1cb333beb51f5072dd0ebd80041c3782ee84ac9c5534ccd |
| config/regression-manifest.json | a3a9367fec560d838551e2bf69d214f3a4062f24afabe76d33a10d4c06bd703e |
| 本次第三 full 直接授权文档 | d2b1e2d2121bdf57cc0e6f7e5d609693edc0806d9f2c696f74723b76d5c98a16 |
| /tmp/a220-run-third-full-03.py | f73b81e283d5f72607a51e3d02d89c8435873ea5d5a4ff9f86d28a548cbb648c |
| /tmp/a220-close-third-full-03.py | b4e4ab7fbb2472bbe5bf5b1c0a31717e5a20dc54d7cbecb5be68614e787e7416 |

以上最终 plan/readiness 在审查收束时已重新实读。readiness.planSha256、baseHead、两个 wrapper SHA 与具体文件一致；ok=false、independentConcreteReviewAccepted=false、reviewPins=[]，不存在提前宣告 ready。初版适用性中误述的 marker reload 已由 root 删除；本报告仅接受上表最终字节，不接受较早 b9e69/44b5d6 计划。

Git HEAD 与 plan.baseHead 相等，包含所有 untracked 的 status 为空。1049 sourcePins 精确等于声明选择范围内的全部 tracked 输入：scripts、config、backend/src、frontend/src、backend/pom.xml、两侧 package 文件及 docs12，无缺项、无额外项；逐项 hash 差异0。221 evidencePins 路径唯一，逐项 hash 差异0。27 directEvidencePins 逐项相符、均包含于221证据，且与已接受 second readiness 的原27项完全相同。文件 hash 核对不等于重新执行这些历史门禁。

## 原97项与两次实际 full

plan.scripts 与当前 manifest.full 及 second plan 的172项逐项、有序相等且唯一；command 精确为 node scripts/run-regression-tier.mjs full，无 only、continue-on-failure、跳项或续跑。necessaryScripts 与 plan10、second plan 及本次 readiness 完全相等：97唯一项且均在full172内。

原 plan10 的95个 creditedScripts 与08b的两项交集为空，并集恰等于97；08b仅 a119-full-isolation-regression.mjs 与 a140-employee-financial-account-regression.mjs。父 run495b9467d8204c07989d81aa968a2b57 / SHA12b6c4b69d61343b7ace773cfb7c6f149451639561e0c9a726e4e24dbc2c444a、closure SHA cbd356a2ecf7b0724a12da0e98410f55a2d70431af7fddaff4370bc221f17351、独立 review SHA df39b98151c0f4ad284ea0b79239fe4a095d499282ebc5596f6f1c549cf3562c 保持；两正式 entry status0/ok=true，allPassed/safeToContinue=true。historyCoverage 与 second readiness 原对象完全相等，未重解释旧95。

原 plan10 SHA81dc95bfc7a0c49cf696a2c1694aa05b506490af3ad005741261231a4b3558ec、原必要 readiness SHA f934522ef896091d73753fb77d899e3dd8596a19137c0ccfab1c0db95d4d1292、second plan SHA94744c3ff78e0e7fda26c3968af3a264983900264959b5c447b429dd817469c0 均由本计划精确绑定。

两次旧 full 正式父原件 hash 与本计划、当前 docs12 和直接授权相同；实际 entries 都是原172有序清单的失败前缀：

| full | runId | 原正式父 SHA | 实际结果 |
| --- | --- | --- | --- |
| 1 | feed1155f5d743b3abf9b5a45310daaa | 7b82a931684d8e0495344fffd88c5d912447efc389504b1806829ac1f41fa038 | 51执行，50PASS/A58FAIL/121未执行 |
| 2 | 5c16e44b2f09466f99f10de69cb26e61 | 8c414b227b7c2e2ebca1539c9f998fad5bf86bf344b4900c37b1c5e4af566d1d | 98执行，97PASS/A112FAIL/74未执行 |

两者 expectedTotal172、scriptBadCount1、continueOnFailure=false、allPassed=false；原父十项收尾成立及 canonical 释放的记录保持。父安全结论不升级为各失败入口当时业务零残留，后续独立恢复另有归属。旧必要97、第二full97以及专项PASS不能相加声称172已通过。

原证据限制继续适用：A162六图仍为加载中的列表框架，不能关闭A210真实页面责任；A198固定旧图不当本轮新图；A167 pending9的未逐ID归因及旧A153/A186/A199限制保留。08b的A140承接正式完整stdout摘要、新6图与清理，不借已恢复的历史canonical宣布新138断言；A119隔离34项新XML安全投影与原review边界保留。原 checkpoint02 直接适用性是历史时点，后续A217单字段/5项unit、isolation两处测试调整及R3 reset消费body均由对应新证据补足，不能称原全部生产pin至今未变。

## 与第二full的窄来源差异

相对 second HEAD272d7d47dee4be27319bc0fdba52f38b9a1cd6c2 的 sourcePins，恰为下列7个脚本增改，加当前docs12；sourceDelta逐项精确匹配。backend、frontend、config/manifest、A58、auth、runner及权限生产实现相对第二full没有变化。

| 来源 | 当前 SHA-256 | 归属 |
| --- | --- | --- |
| scripts/a112-table-core-scroll-regression.mjs | 0abe7572abb40f3c5dbdcb2a4c87901e11f4e784167bc62fb6f7b223d67db6ff | R12 |
| scripts/helpers/a112-owned-fixture.mjs | 46718032cd8b0fb2cc5f34753112fc91b09452f48c5901ff61795e25c5ded37a | R12 |
| scripts/a112-owned-fixture-contract.mjs | eedda29dd034594c439afbd83c2a1714c8bc0e753e667e69e49b9e46810bff06 | R12 |
| scripts/a112-owned-fixture-pg-contract.mjs | 67afde93bf69386f51a9316e49f4ea13445623ba9e5aa2fd2cb0c39dbd1bd9b8 | R12 |
| scripts/helpers/regression-preflight.mjs | 5646d4641a6af881e9a56247703f1566e6cabc4ed7c550d54f49b7e339a5c488 | R12 |
| scripts/docs-governance-check.mjs | 45317202b7fee62068cb3362c6e999c2eafa57a3ab4da922e5a516c434377242 | R13 |
| scripts/docs-governance-full-budget-contract.mjs | 4971e7c7686e267fbdc0beb608e04d6cda956c0bcb6d1a4a264b2984f0e7e05a | R13 |

共享 preflight 的实际 Git diff 仅新增 owned-helper 准入路径及唯一 A112 importer 两行；不是通用导入放行或 marker reload。A112 main line45 使用既有 regressionAdminIdentity()，line379 在自有actor登录前要求 mode=run-scoped；当前main没有新增reload。auth/runner未改，原防重放与默认授权不扩。本次最终 sourceApplicability 已准确区分这些事实。

R12前5项当前SHA全部等于selected04冻结plan相同路径。实际 selected04 终审 f5bc73dbb91dc4b3e76413845b3ea751604ce2cdc5f8946c3b4bd5aa9f140d48 与root视觉审查2b7ad2ff1fffa3f46cf3d03cdca1c0f5a294e9810a601c066e33d2e8b7efbb0a 已在221证据中。父051e3177e8e54e6a99a220d39bad86bb/子6c5bb1d6-d1c1-4762-ba09-df7c51083608，206.108173秒exit0、1/1、9个唯一截图。九个归档图名精确对应child九图，逐个hash相等；本报告承接已有视觉审查，没有再次冒充逐图目视验收。

selected04 child SHA c09cc57dc6feff72db2d0e989748a2e10a98f26d0d58d14654903a46f7088471、closure SHA00c7fd9f22a82e731d24de42866620c2f8baa088f5547e68967341d23e3d9275 保持：COMMIT58=56业务+2自有锁、补偿8预留、恢复该次原37锁，actor closed/principalDeleted及originalStateClosure105/图0/actor日志0、最终pending/rejected0、父十项成立。105指该child的受保护原行及已知补偿后验，不是整个full期间数据库全部字段未变化。原三次selected FAIL及selected03缺失actor/完整105证明不追溯升级。

当前offline78 SHA f477c3690dce8b3bb5f2fd642c2d8a67e97e37b2d06370f235a22a4b647f2573：78唯一checks、ok=true、helper pin相同；其JSON只内嵌helperSHA，main/offline字节由冻结plan与已接受实现review补足，不虚构额外内嵌字段。真实PG13结果 SHA7d20f03e72c549cfc96807f93ad17b0c52c13e0a70ea2da4626ae6c7d62517：13唯一checks、ok/removed=true、unknown=false、105原public保护，内部helper/PG两个SHA均等于当前；它仍是模型schema的反例/事务验证，不替代真实A11227单据和58行。未重复运行78/PG13。

R13实际v2合同 SHA e00f956f7b793d09dde191b42016f7be72d3ac3cd07a0964eec786b6eb0be989：57唯一项全passed、actualFunctionExercised=checkTaskAndSnapshot、sourceSHA等于当前checker、businessOrRuntimeCalls=0、standardFullRuns=0。对应已接受实现review8c1f8d0cf59726555324702b54d171e63604acc37731b59e514690ab81cce099和归档源码保持。旧45及first-binding-gap原实际缺口保留，不冒充当前完整证明。第三专用15字段绑定两旧full来源及无第四次，原0/1/2/unbounded和通用检查不扩。

## 本次A112与运行前兑现条件

A112原锁基线必须来自这次full实际唯一child的 fixtureBaseline.protectedBefore.doc_edit_lock，使用本次count和SHA；恢复数必须为0..该count的整数，并有完整105后验。原selected04的37只证明历史专项，不是本次固定期望；当前plan.a112OriginalLockPolicy明确 neverBorrowOldSelected37=true。固定58=56业务+2自有锁、8预留、actor严格闭合、最终operations0、9图及原断言仍须由本次full entry/child和正式父终态独立证明。A58也须由本次full对应entry及唯一child证明，不能借R3或第二full跳过。

runtimeTransitionPath绑定 selected02/recovery-02/recovery-runtime-after-safe.json，SHA35ab713e1fc1f44d92487599f79d4ac944837c9abd90951f406361c5e241afca，原应用stateSHA9772b7e4610194a998d92dc1749de661541f72169d9daa8347e6d1967575a3c7。PG实际wrapper-terminal SHA f252e30736a6bbede5d800a800c26c9689d24a6bc72a900e659c6bc229a7361b 的afterListeners与plan逐字段相等：backend4725/8080、frontend5030/5173、精确cwd及启动时刻；原8容器11卷保持。selected04事后runtime SHA d1121f1cb4286a8d85a0f5d743d9c55ed7723c487a7a947e79a38d1bed5f9527 继续绑定同一transition。fingerprint1123fefb5b7d54a5c0fbd684b9aec349f4309479926cd98333f9e7d850504505 保持。这是公开历史连续性证明，不能代替launcher启动前的新鲜PID/cwd/指纹/健康、Docker原身份、锁、strictClean与全部pins守卫；本代理没有访问运行态。

实际第三授权文档明确人类本轮“确认”、恰好完整172一次、累计已用2允许3，父启动即消耗第3次、任何失败不自动重试或第4次。docs12的15字段和逐行正文、first/second原守卫与本计划相符；noAutomaticRetry/noFourthFullWithoutNewAuthorization均true。消息精确时间未知，文档只记录root观察/生成时点。

R12验收376371e30aa0356f383192827d54d881972e69cc及R13验收0010efcc4ef015007d9f71e9144dcd7c1889b939均为当前HEAD祖先；当前第8handoff提交全部12个路径是docs-only。handoff实际治理296回执 SHA fb8e399e3033f0d29b2c1f6edfe4dcff0530cf88c9fa2e91838e2e17db4e2352、敏感/范围检查SHA4dcbfdca2a80d04c51588401742bf7b0637635c3a2735bcdc877c785294ac891 均ok，后者明确full已用2/允许3/thirdFullStarted=false。R12最终8/10、R13独立1/10、主A220仍9/10最后10保存实际终态、原18包12/18，不转移主包业务或验收成本、不升级F095或A210等未验收包。

剩余仅既定启动前条件：另一代理确认上表最终wrapper；root把两份review的真实文件/SHA纳入finalized readiness并重新算SHA，保留本报告的false候选SHA历史；launcher按冻结输入执行新鲜守卫后才可唯一启动。若来源、计划或wrapper字节再变，本报告不自动覆盖；不把两份静态接受、历史97或本次授权当成第三full实际通过。运行中冻结tracked与手写verification，终态后如实判定正式父、失败/未执行及业务清理；未知写入仍须先安全收束。
