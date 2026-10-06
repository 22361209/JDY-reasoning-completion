# A223-R3 一次真实 A58 独立最终验证审查

结论：PASS。本次指定 A58 真实业务、独立普通身份清理和父级十项闭合满足冻结 R3 合同，可作为 R3 验收与 R1 同源实际责任的承接证据。仍需 root 完成包级归档/治理/本地提交后正式接受 R3；本报告不提前增加原18包完成数、不关闭 A220/A210，不改写原 A220 full 与两次 R1 actual FAIL，也不追加 full。

本代理只读本次公开安全回执、冻结任务/来源与唯一 child 结果/DOM，独立查看全部4张 PNG；重新计算 SHA 和来源差集。未读任何 private ledger、凭据、完整私有快照或原日志，未执行测试/API/DB/浏览器/进程检查，唯一写入本报告。

## 正式调用、父子归属与来源

- 本次冻结 HEAD：42bc9ea2add93199fc4088f3583d3d5329525de9；frozen-plan SHA=119fe07e0550dabe5bd1c9da80f532aec78f76a532aaf039923510efd01784ac。冻结 task SHA=3097117351588e2e1c7728da2b13c0c8b32a6d7b5d5ed697799f15e159557e67，实际 frozen-task.md hash 相符。taskId=A223-R3、full0/0、唯一 selected A58、noAutomaticRetry 与批准合同一致。
- intent/执行副本的命令是 node scripts/run-regression-tier.mjs full --only scripts/a58-user-management-regression.mjs；selection 为 selected 且仅此一项，不是 standard full。intent 保留前一次 R1 父3994fc47…作为 latestBefore；本次 parent latest SHA/run 均已更新。
- wrapper parent PID5345，开始2026-10-06T15:04:28.636613+00:00，结束15:06:38.496595，exit0，129.861651秒；process identity 有独立 fingerprint，processMetadataComplete=true。
- 正式父 run=76b4252019334e28b9ed73d5b6bc745b，开始15:04:30.213Z，结束15:06:37.567Z；expectedTotal=total=1、badCount=scriptBadCount=skipped=0、continueOnFailure=false。
- 唯一 entry 开始15:05:23.866Z、结束15:06:17.238Z，status0，53.372秒；stdoutTail 精确给出 child18c7034ba76f4c3e98b818d0d68fba39、13断言、cleanup=true 及唯一 result 路径，stderrTail 为空。stdoutTail SHA=51de5e6c17ac10637bf105fa8f35f9250c82cafde49546b4b45a3a06b638d741。
- 唯一 child verification/a58/18c7034ba76f4c3e98b818d0d68fba39/result.json 开始15:05:25.841Z、结束15:06:14.465Z，时间完全位于父 entry 内。child result SHA=d35676b2e678db0295170fc826458948da07020f1380d4892e3b7b243c013ccf，与 closure.child 一致。
- 实际 sourcePins 数为1045。本次重算全部匹配；runner-completion.inputPinsUnchanged/closure.sourcePinsUnchanged/strictClean 均 true。验收按冻结 task 与收尾回执判定，不以后续 docs journal 更新反推运行期漂移。

关键 frozen/当前 SHA：systemApi.ts=517720a63d0fde9c8b7a925b4b51cea88edf5d7727ec6b951fdacdedf8523f6e；scripts/a223-reset-response-body-contract.mjs=ccb14cac22fbd9ccde30cb7af617082168e8ad10eee32a06399865679ad384b3；A58=b2d545cdb828f8b1cc2f5efe48a3343f0eac5edf4ddf644f83c130c2958bbc02；owned helper=51cf534ec50867df013c3ff0c6708fc9424d4681f382669b62428f75930ff63d。分别对应已审一行 body 消费、16项 actual-module、R1安全headers诊断、原owned协议，未以旧生产源冒领。

## 本次真实业务契约

13项断言覆盖 creator 精确登录、UI创建完整200、普通用户初始登录、WAREHOUSE管理API403及管理菜单缺席、普通登出Redis释放、creator再登录、所选目标等于 UI 新建用户、reset完整200、generation增长、使用新密码精确登录、WAREHOUSE/BLD-TEST/public会话、最终普通登出Redis释放。

- 普通身份 userId=d8bdd24d-a06d-49be-ac8e-4c28e6901e82，preparation.emptyBefore=true；creation 绑定精确 CREATE log a02f87e5-1877-42f0-872e-ce8ac352d923 与 creation snapshot SHA，不凭 username 前缀推断 ownership。
- reset receipt 为 PUT/status200/settled=true/completion=complete，pathname/username/password/roleMatches 全true；请求层 owned-user-password 同时 responseHeadersObserved=true/headerStatus=200/status=200/expected=true/failed=false/requestFailureObserved=false。现已区分“收到headers”和“完整完成”，不是仅凭 UI toast 或 DB 状态判成功。
- initialLogin generation0/version2；reset capture generation1/version4、failedLoginCount0、scopes0、logs3。原精确 snapshot/CAS 协议依赖以 hash 保留，本代理未读私有 full rows。
- 新密码登录 receipt 完整200，authenticated/identityMatches/roleMatches true；resetSession 精确 username=a58_18c7034ba76f4c3e98b818d0d68fba39、roleCode=WAREHOUSE、accountSetCode=BLD-TEST、schemaName=public。businessComplete=true。
- 总45个 API 请求均 settled 且有 headers 观察；10个写请求均落既定路径/阶段；failed 与 requestFailureObserved 均0。请求仅有预期普通用户管理读取403，其余本次记录状态200。

该结果证明本次新源完整链通过，支持 R3 的成功响应体读取目标；不把修后单次通过追溯成旧 launcher03 底层传输时序的唯一因果证明。

## 四图与 DOM 独立可见审查

四 PNG 已逐张查看，文件和 DOM 的 hash 均与 child.artifacts 匹配，mtime 均在 child 开始/结束内，分别15:05:35.914、15:05:41.135、15:05:46.160、15:05:51.384 UTC。图、唯一目录、DOM 的完整 run username 与正式 result/entry 共同绑定本次；相同界面可能有相同像素 hash，不仅凭 hash 是否新颖判断归属。

1. created-user：可见本次精确普通用户名、WAREHOUSE、启用、BLD-TEST勾选与默认账套；密码输入为实心遮罩。DOM:178 为“用户已保存”。
2. warehouse-management-denied：顶部角色为仓库员，已展开系统设置侧栏但没有管理入口；403由独立HTTP字段证明，不把空菜单图当HTTP403。DOM:20–25 绑定本次员工名、仓库员和当前账套。
3. password-reset-confirmed：可见同一精确用户名/角色/账套、密码遮罩及初次登录时间更新；成功提示在页面内部视区下方，截图本身没有完整显示 toast。DOM:178 精确为“密码已重置，待处理找回申请已标记完成”，并由完整reset200及generation1补证，不夸大截图。
4. reset-employee-login：真实首页工作台与右上仓库员；DOM:14–19 绑定本次完整员工名、仓库员与BLD-TEST。精确新密码匹配/会话由HTTP/结果补证，不声称截图能直接展示密码。

| 产物（唯一 child 目录内） | PNG SHA-256 | DOM SHA-256 |
|---|---|---|
| created-user | 0488437fbd0d98431efb48170ea00e464c785d65721fc947da2653bb39b5d9d6 | d6f95d8b6fef3396443751fa4358f13fb7dceb36925b153928bc04236d2f1f7f |
| warehouse-management-denied | 8a6ab923977eb0e5973f54d8872c2208d3a9db3a901900034d57b60fa1990dbe | 14ba87d9a43085b9f29600e9762788cdee6b40f9aa7879ed19d1a387551069af |
| password-reset-confirmed | 3205c55515981aa83eab8d2a973c1adf6184a33b2c91a22d61b4b37f8ab55a7f | 4dbf7eb44a6c5d896bfca5ed482b72f2ef1d2e7afab6b689a7a39f05f6332595 |
| reset-employee-login | 3916d095ea676e907161d54706e5d5d4049f1115eb4ad5f4bb5de85997e25759 | 8b321ca512252ffd662c3a02176147c76660cf3d084bdc27f9d8d053b91d0e37 |

## 清理、运行环境与审计层级

child.cleanup.ok=true、adminDrained/redisEmpty/clientsClosed=true、failures为空、unknownWrite=false、closureFailed=false、originalOperations pending0/rejected0；recoveryRequired=false。普通身份 identityRemoved=true，exactRoles=1、exactGrants=1、exactLogs=4，negativeCASRefusedWithoutChanges=true、residue=0。creator 独立 run-unique-admin 也 closed/cleaned/runtimeAccessCleaned/principalDeleted=true，无forcedRedisSession/error。这些是普通身份完整行/关系图协议实际返回的公开安全证据，本代理未另查 DB。

父 preflight/postflight、auxiliaryFixtures、processOwnership、dockerLeaseClosure、executionIntegrity、suiteLock、suiteIdentity、secretScan、perEntryOriginalState 十项全true。canonical与父PID消失，锁releasePrepared/releaseCommitted true；secretScan residueFree=true、10个 changed files、exposed/remediated/classificationErrors/cleanupErrors/residueFiles均空。父 suite-tombstone-admin 是 runtimeAccessCleaned/closed=true、retainedDisabled/reusableTombstone=true、principalDeleted=false，必须与已删除的普通身份/creator区分，不能说所有身份均已删除。

明确保留 invocation 审计限制：该 sealed、partial=false 的子调用证据记 docker intent=52/active=52/completed=51/pending=1/aborted=0，工具计数psql36、redis-cli16，spawn1/pending0；SHA=e11beadce26a4348b734294563294653176fd68758b44d1cf36c2e8e75817a70。父 dockerLeaseClosure.complete=true 与 processOwnership.complete=true 是独立守卫的正式闭合结论。不能写 Docker 52/52 completed，不能把这个审计pending等同真实进程悬挂或推定就是wrongCAS，也不能把浏览器45请求/promise0替代Docker层证明。本次公开回执没有已知 nonterminal/未知 owned 资源的反证，不据未定审计来源重开已审父框架，不读取私有ledger。

runtime-before/after safe 均确认原8容器、11卷、注册监听/cwd与fingerprint保持，同一runtimeTransitionSHA=6ff6cb44d6c270cb2945f915786149fc287d4fad89b171ec1118194a0341bc73；8080两健康入口与5173代理健康/首页均200。父 direct/frontend/expected build fingerprint 同为1123fefb5b7d54a5c0fbd684b9aec349f4309479926cd98333f9e7d850504505，tenant BLD-TEST/public。

closure.childCleanupProven=true、safeToContinue=true、allPassed=true 与上述直接证据相符。A220原full50PASS/A58FAIL/121未执行及full1/1、R1两次actual失败保留。R3之前16合同一次通过、first collector拒绝与两次真实build事实沿独立direct-final审查保留，不改成一个无失败流程。

## 正式安全回执 SHA-256

路径均为 verification/a223-r3/targeted-a58-01/：

| 文件 | SHA-256 |
|---|---|
| intent.json | c45c74b59367a344e36c41b42a17e12d988a1bcbf7c73861b3d587f05a20fde0 |
| executed-wrapper.py | c0415f85b6167111ea37109da42dd2edc74c5e49220da622526ccd683782be62 |
| frozen-plan.json | 119fe07e0550dabe5bd1c9da80f532aec78f76a532aaf039923510efd01784ac |
| frozen-task.md | 3097117351588e2e1c7728da2b13c0c8b32a6d7b5d5ed697799f15e159557e67 |
| process.json | f40a0646a2b37022ed87a0f859e4920a24dcfc13636f1e14c5939c9a45c07d51 |
| process-identity.json | 1d88edc9c53807e169c7c8f86278e4f74a9f81d544f192f250970fb15f7d8243 |
| terminal.json | 06f2d1a57316c54630662b8503e78950c3ec4281d216873217a55b39b9acd1d3 |
| runner-completion.json | ba4ec744457cc78f6b0f922b23d8d4bdb819b23cdf2b7792cccdeca3c99055ab |
| parent-result.json | 74c98403ac172a9c1eea35e20eccd0b65e5062961dbef15c8b60ca60d2f5755b |
| closure-review.json | 85fb39ee72ca2e51c71146129f04ff5ac3a65f14bdb8da442a14d249644cde26 |
| runtime-before-safe.json | 9ebd2c7028988fbf3d638956ec10608afdeb2eba364fe92bd433f09a3d113db0 |
| runtime-after-safe.json | ee71799d4cb99f5bfb2b6770cb59f19d18e4ceef4da8cf6ac41c24dfc4cd055e |
