---
taskKind: governance
roadmapItemIds: []
roadmapGateId: null
taskState: in_progress
taskId: A220-R9
title: 受保护文件描述符边界
timeBudgetMinutes: unbounded
goalTokenBudget: unbounded
goalTokenAuthorization: user_authorized_20261003_unbounded_tokens_agents
maxCommits: 10
maxConcurrentSubagents: 3
maxTotalSubagents: unbounded
maxFullGateRuns: 0
outOfScopePolicy: record-and-package
outOfScopeAuthorization: user_authorized_20261003_out_of_scope_continuation
---

# A220-R9 受保护文件描述符边界

## 当前状态

唯一活动包A220-R9，开始时间2026-10-06T11:33:46+08:00。R8已验收提交d2ae5fdc、4/10/full0/0，工作区干净。主A220未验收、主2/10/full0/1；必要覆盖35/97以及4项既有新PASS、R7 A153和R8 A196待主包承接。原18包12/18；A210待验收，A211—A219完成，A221—A224未激活。

## 目标

JDY仅作产品参考。本包修复A220-R7-OUT-01：真实macOS上公开fs.closeSync可以关闭预先打开的受保护文件FD，旧守卫和R7优化后均存在。先核真实原生解析和完整guard可达性，最小修复受保护描述符的公开变更入口；保护控制/账本与锁、运行文件身份，同时允许普通文件、正常网络和FD复用。保留R7原严格合同及FAIL，不用平台豁免或删除断言验收。

## 允许路径与责任

root唯一写仓库、Git、运行和数据库。子代理只读分析、独立review，只可写指定/tmp证据。允许scripts/helpers/regression-child-process-guard.mjs、scripts/helpers/regression-auth.mjs（仅私有凭据上报写原语）、scripts/regression-child-process-guard-contract.mjs、scripts/tests/a220-readonly-integrity.test.mjs及新直接descriptor合同、本任务docs/09、docs/12、计划总表、archive和验收报告/assets/索引。复用现有trusted FS原语、控制FD身份证明和guard harness，新增机制必须有真实缺口依据。不改业务迁移/产品/权限/manifest，不扩通用沙箱。

## 验收与执行顺序

1. 一次原生只读诊断和自有临时文件旧源码复现，明确/dev/fd解析及真实guard的控制FD可达性。禁止写/关闭真实应用或其他任务资源；负合同仅用独立自有fixture。
2. 最小修复；直接合同覆盖预先打开保护FD、所有受影响写/权限/关闭入口、普通FD、非法/未知归属、身份变化/复用以及可信内部写与关闭。原生测试不能以伪造目标路径代替；故障注入明确标记。
3. 新直接descriptor合同、R7私有只读合同各一次；现有完整scripts/regression-child-process-guard-contract.mjs直接门禁一次，验证真实guard/签名/退出与正常HTTP/浏览器兼容。若源码变更或具体失败证明需要才补受影响测试，不重跑无变化业务或full。
4. 独立review、一次证据完整性/敏感信息检查、文档治理、报告归档和本地commit。R9通过后回主A220，不将依赖完成计为主包或18包完成。

## 时间策略、预算与停止条件

预计1—2小时、低置信度；原生FD识别和可信内部使用兼容是主要不确定。墙钟、Goal tokens、累计子代理、上下文压缩无上限，沿user_authorized_20261003_unbounded_tokens_agents及user_authorized_20261003_unbounded_compactions；并发root外3，每约60分钟复核进度。提交0/10、full0/0；主A220保持2/10、full0/1。

有限预算70%及10提交按规范汇报。必要范围外问题按user_authorized_20261003_out_of_scope_continuation先留证、独立分包连续处理，不因3项停等；未知写入/身份/原数据漂移先安全收束。每阶段一次针对性门禁，无变化不重复。

## 明确不做

不改产品页面、业务规则、原账套数据、catalog/manifest，不应用A115/A126/A162候选，不重跑R8迁移或已通过无变化业务，不重写历史报告，不新增full。不push、不上线；整体Goal保持active。

## 原生诊断与最小机制

激活已提交0dd7d9f6（1/10）。原生组件在未修改guard SHA9778b8f...上复现close/write/truncate/chmod四项漏拦截；Darwin realpath返回/dev/fd/<basename>，不是目标路径。fstat保留已删除文件身份，独立pipe/socket的dev+ino不同。原生FileHandle构造和fd覆盖均可重定向write/truncate，已用自有临时文件实证，故直接补FileHandle变更边界。

采用现有trusted fstat及打开来源证明：公开open/openSync/promises.open登记dev/ino/type与普通路径；每次变更重新核身份。未证明来源的继承普通文件/目录FD保守拒绝，不保留“任意未知继承文件可写”的兼容；标准bootstrap仅保留控制3/账本4等既有能力，后续正常文件/目录/网络及号码复用需实测。控制3/4按身份保护，不按历史号码封锁。拒绝descriptor路径别名及多链接文件打开，防native截断先于验证。

新增的窄依赖为auth私有凭据上报：其原live writeSync会随syncBuiltinESMExports被替换，需在guard之前私有捕获原语，仅固定FD的已编码帧使用，不对外暴露。不改认证业务。FileHandle只接受原始fd getter，拒绝own fd替换、伪造的受保护FD及变更方法旁路；直接测试明确验证以上实际路径。R8迁移不机械重跑，兼容由直接guard及普通FileHandle合同证明。

## 实现与直接验证检查点

最终生产guard SHA bb72a9a7e335626668c72a566bf1ebe7ead533f77f7ae2d65cb57220f8d909e7，auth SHA7bd3192921e5b2723d2099a4cf60e08fd7e4a1e4b48e6e22befc01dc44cfa1de。原生四失败修复后首轮14/14；扩充直接合同最终43/43（33 descriptor子场景、8 R7子场景及2父场景），包含18变更方法、继承未知/目录、别名与硬链接、同号码复用、真实FileHandle构造/参数getter/跨await符号槽攻击、普通callback/promise/stream及原只读隔离。扩充首轮2项普通目录夹具错误使用保护目录祖先，保留FAIL；改为独立普通目录后通过，没有放松保护。

独立review发现的两项本diff遗漏（symlink转hardlink截断、FileHandle入口检查后被native重读fd）已修复并用实际负例通过；最终stream兼容增量review通过。只处理公开FS/公开FileHandle方法，未构建针对所有Node私有native内部反射的通用沙箱。

完整guard合同新增自有FD10，54项保护检查（3/4/10各18）、4项普通文件/复用/异步行为，真实auth模块经明确虚拟页面会话oracle向实际FD3写合成帧、父collector核对；保留真实HTTP、Chromium、签名ledger/ACK和退出闭合。此候选尚未运行。先保存实现为第2/10，再固定来源运行一次完整guard及受影响静态credential审计；无full。


## 完整guard首轮发现与窄修

4633f55c已保存第2/10。完整guard-01运行4.052秒exit1，在第一项writeSync:3发现BigInt/Number控制身份格式不一致：此机native socket dev的默认Number投影为18446744073709552000，而bigint为-1。公开边界使用bigint，旧captureControlDescriptorProof使用Number，因此FD3未匹配。零字节尝试未改内容，后续用例未执行；父已观察child退出/FD3关闭并收到watchdog关闭，finally删除自有fixture，当前无guard/probe/watchdog及canonical锁。原FAIL保留。

已将既有descriptorIdentity统一改用trustedFstatSync的bigint及相应权限/uid比对，保持签名/控制合同形状；不以socket平台例外放行。新增原生Number/bigint差异证据，下一次完整guard是此具体修复后的补验。172入口/21依赖credential静态审计已通过，无相关修改不重跑。
