# A220-R9 独立代码审查

审查范围：当前未提交的 `scripts/helpers/regression-child-process-guard.mjs` 与 `scripts/helpers/regression-auth.mjs`。已读 docs/09 当前状态、docs/12 当前合同、CLAUDE.md、相关 bootstrap/guard/auth 源码及 `/tmp/a220-r9-design.md`、`/tmp/a220-r9-filehandle-reachability.json`。仅静态读取仓库、Git diff、当前 Node 内嵌 JS 源码；未运行仓库测试、未启动/停止应用或业务进程、未访问数据库、未写仓库。唯一写入为本报告。

## 当前结论

**最终结论：代码与本包直接验收证据审查通过，无剩余已确认的范围内技术验收缺口。** 已核完整 guard-02 在最终 f7ed04ec 源码上通过，以及父 collector、sentinel、ledger seal/ACK 和运行终态。以下中间审查记录保留当时的待验状态，最终证据结论见文末；归档与提交治理仍由 root 完成。

候选代码在下列源码指纹上，未见尚未处理的确定源码阻断问题。审查期间发现两项直接属于本包的高风险问题，root 已修改；复核确认相应攻击路径的根因已关闭。stream FileHandle 兼容增量已复核：私有登记与不可覆盖 getter 的校验仍在 native stream 创建之前，未重新开放伪造 handle 入口。之后真实 guard-01 在 `writeSync:3` 拒绝断言处失败，揭示控制证明的 Number dev 与公开边界的 BigInt dev 不一致；该新证据及 descriptorIdentity 的窄修复已独立静态复核，见下方补充。完整 guard 修复后的动态结果仍待 root，本报告不代替最终验收。

- 当前 guard SHA-256：`f7ed04ec1a499e89b32d8cd1bd6619a138807ecf0623e2ba4cc5ac9d8a147c27`
- descriptor + R7 的 after-02 运行源码：`bb72a9a7e335626668c72a566bf1ebe7ead533f77f7ae2d65cb57220f8d909e7`。后续唯一生产 delta 为提取组件之外的 descriptorIdentity，不能将原 43/43 记成当前整体源码通过。
- auth SHA-256：`7bd3192921e5b2723d2099a4cf60e08fd7e4a1e4b48e6e22befc01dc44cfa1de`
- 初轮 `git diff --check` 无输出、退出 0；本次按 root 要求只做 stream delta 与既有日志读取，没有重跑门禁。

## 审查发现及处理

1. **已关闭并有直接合同通过证据：symlink 到外部 hardlink 的 open 预检遗漏。** 初版对原始路径 `lstat`，因此符号链接本身不满足 regular 条件，跳过 nlink 检查；若实际目标是保护 inode 的外部硬链接，native `open('w')` 能先截断再在登记阶段被拒绝。当前先对 `normalizedFilesystemPath(args[0])` 做可信 lstat，在 native open 前检查实际目标的多链接事实。`descriptor aliases and hardlink through symlink cannot truncate before rejection` 在 after-02 通过。
2. **已关闭并有直接合同通过证据：FileHandle 检查与 native 使用之间可替换 fd。** 初版只检查入口时没有 own fd，随后调用 native method；Node 的 `write` 会先求值 offset/length/position getter，再读取 `handle.fd`，`writeFile` 的 async iterable 也可能跨 await 后重复读取，因此参数 getter 可在入口检查后新增 own fd 指向保护 FD。当前采用私有 WeakMap、不可覆盖 own fd getter、原始 descriptor 绑定及每次读取重新核对，且 prototype wrapper 拒绝无 opener 登记的伪造 receiver。该变更也覆盖 Symbol(kFd) 读值在普通/保护号码之间变化的原有 getter重读问题。after-02 的 constructor/own fd/option getter 与 symbol/native reads/async chunks 两组负合同，以及普通 FileHandle 兼容组均通过。
3. **已撤回而非开放缺陷：Array.prototype iterator 替换。** 初步怀疑 proof 数组的 for-of 可被替换 iterator 跳过；进一步检查完整安装顺序确认 `installGuard()` 在 manifest 获得控制前冻结 `Array.prototype`。该具体修改在真实 guard 中不可达，不能把抽取 harness 未执行安装前置动作误当产品缺口。

## 核对要点

- Darwin `/dev/fd` realpath 不可靠时，公开 descriptor 变更按可信 fstat 的 dev/ino/type 与 opener 来源判定；未知普通文件和目录保持拒绝；特殊 FD 先检查控制身份证明，再维持正常 socket/FIFO 使用。
- 3/4 保护使用既有控制身份证明，未扩大为永久号码黑名单，已关闭旧能力号可正常重用。
- open/openSync/promises.open 在向调用方暴露前登记；native open 前拒绝 descriptor namespace 与多链接目标；登记失败以可信 close 收束。
- futimes/fsync/fdatasync 及其 Sync 形式已进入数字 FD wrapper；writeFile/appendFile/truncate 的数字 path 形式仍保持既有拒绝，不误放行为未经保护的 native 快路径。
- FileHandle 变更原型方法以不可替代 wrapper 包装，实例 close 保留原有 native arrow 并加检查；新批准实例拥有私有登记与不可覆盖 fd getter，使用时重新检查。
- stream 参数用现有 snapshotPlainRecord，访问器与 Proxy 不进入 native options 求值；null/undefined path 加已批准 numeric fd 或 FileHandle 的正常形式允许。对象 fd 必须命中私有 WeakMap、具有固定原型和 opener 安装的 own fd getter，并实际调用该 getter 重新验证后才进入 native。当前测试实际使用 `fs.createWriteStream(null, {fd: writer})`，写入并等待 close/error，after-02 中通过；numeric stream 写入后另有内容断言。两种 createStream 的受保护数字 FD 与 fd 访问器拒绝亦通过。FileHandle read stream 的分支一致性由源码核对，不额外宣称独立动态读流案例。
- auth 的私有 writeSync 在 bootstrap 首次载入 auth 时捕获；bootstrap 随后恢复固定控制 marker，guard 才安装并 syncBuiltinESMExports。该私有原语没有导出，只用于固定 runtimeSecretReportFd 的已编码 secret frame，业务认证流程未改变。

## 验证限制

本审查未执行新的原生复现或测试，只读取 `/tmp/a220-r9-extended-after-02.tap` 的既有运行结果：43 tests、43 pass、0 fail、0 skipped，指纹对应上面明确保留的 bb72 版本。其中包含直接 descriptor 边界及 R7 私有只读合同；其提取边界没有覆盖 descriptorIdentity，因此即使 43/43 通过，真实控制管道仍可能出现本次 Number/BigInt 缺口。该提取边界在最后窄修中未改变，可保留既有 FD 复用、普通目录/已 unlink 文件、FileHandle 和 stream 兼容证据，但不能据此关闭新的真实控制证明验收。

已只读核对 `/tmp/a220-r9-extended-after-01.tap` 保留的两条具体失败：普通 directory 和 FileHandle directory 在 open/openSync 阶段遭保护路径拒绝，父测试失败使汇总为 40 pass / 3 fail。当前夹具改为与 protectedDir 同级的 ordinary-directory，符合“普通目录”前提；未放宽生产祖先路径保护。after-01 原 FAIL 保留，after-02 作为修正夹具及 stream 窄兼容改动后的新结果。

Node 的内部 C++ FileHandle constructor / 私有 native handle symbol 能力未实证，root 明确其属于本包公开 FD API 边界之外的未验证限制；不据此宣称通用 JS/native 沙箱，也不列为已确认缺陷。本报告未扩大探索或修改该边界。

## 真实 guard-01 失败后的 descriptorIdentity 窄修复审查

只读依据：`/tmp/a220-r9-guard-01-result.json`、`/tmp/a220-r9-guard-01.log`、`/tmp/a220-r9-special-fd-number.json`、当前相对 HEAD 的唯一生产 diff，以及相关 proof 使用点和当前 Node 内嵌 internal/fs/utils 源码。guard-01 原失败与原源码 pins 均保留：4.052 秒退出 1，首个零字节 `writeSync:3` 本应拒绝却被放行。原生自有 socket 诊断显示 Number Stats 的 dev 为字符串 `18446744073709552000`，BigInt Stats 为 `-1`，ino 相同。这是同一内核资源被两种统计表示序列化的差异，不能用默认 Number 到 BigInt 的二次转换补救。

当前把 descriptorIdentity 的可信 fstat 改为 `{bigint:true}`，直接以该精确表示序列化 device/inode，与公开 filesystemDescriptorThreatensProtectedState 一致。nlink、mode mask、uid 的 regular 条件相应使用 BigInt；mode 输出仍是低位范围的 number，regular 仍为 boolean，返回对象仍冻结。可信 Stats.isFile/isSymbolicLink 引用可以接收 BigIntStats：当前 Node 的 StatsBase 方法通过 BigIntStats._checkModeProperty 对 BigInt mode 做位运算，未出现 Number/BigInt 混算。

本地控制证明的建立和每次 assertDescriptorIdentity 都调用同一 helper；assertControlDescriptorProof 覆盖 3/4 并用于后续受控子进程调用和 ledger 写入/封口，所以其比较两端一起切换。FD 3 的特殊 device 不与父 ledger reference 比较。跨进程的既有比较仅在 watchdog 初始化时将父参考的普通 ledger device/inode 字符串与 descriptorProof.detachedLedger 比较；父 helper 仍取普通 Number Stats，没有 schema 变化。该普通文件参考的实际数值一致性、启动、封口和父验证必须由修复后完整 guard 合同证明，不能仅凭“字段形状未变”宣称通过。

本次静态审查无新增阻断，修复针对真实失败且范围必要。尚未读取修复后完整 guard 结果，也没有重跑任何合同；credential 既有结果未重读或重跑。

## 最终证据结论

本节补充读取最终现有证据，不执行测试、业务请求或进程操作，不写仓库。

1. **完整 guard-02 实际通过。** `/tmp/a220-r9-guard-02-result.json` 记录 HEAD `77f91bb4d4bac69d6e5cb40f23641c75ef8aa9c9`、10.234 秒、exitCode 0、运行前后五件源码 pins 全部不变；guard 为 `f7ed04ec1a499e89b32d8cd1bd6619a138807ecf0623e2ba4cc5ac9d8a147c27`。独立读回 `/tmp/a220-r9-guard-02.log` 并核 SHA-256 `c2e12b12637326e416f5e2c3e43e39e8fe07ef4f4d96d28ee7ba55468fe32648` 与 result 一致。
2. **54 个真实保护 FD 拒绝与 4 个真实普通 FD 场景。** 对应源码为 18 个同步/回调入口 × FD 3（真实控制通道）、4（真实签名账本）、10（自有可写 sentinel）= 54；每项必须得到指定 guard rejection code，随后 fstat 比较 dev/ino/mode/uid/gid/size/nlink/mtime/ctime 未变，close 排最后。FD 10 在父端用 O_RDWR | O_NOFOLLOW 打开，避免只读 FD 的原生错误冒充保护；父、子均检查 sentinel 内容，父还核路径与 FD 身份和非 symlink。4 个普通场景是 sync、同号码新 inode 复用、callback、promise FileHandle，每个有实际写入内容核对和关闭后 EBADF 断言。日志分别为 protectedDescriptorCases 54、ordinaryDescriptorCases 4、sentinel unchanged true。
3. **auth 的模拟范围与真实范围分明。** 页面已登录状态和 cookie 读取由合成 page oracle 提供，源码明确不执行 evaluate 回调，不发生真实业务登录、后端认证请求或数据库夹具。现有 auth.loginAs 内部逻辑与私有 frame 写入真实 FD 3；父 RegressionSecretFrameCollector.finish 必须 ok，且恰为 2 个值，并分别包含合成 session 原值和 `SESSION=` cookie 值。最终日志保留 `virtual-page-session-oracle-real-auth-fd-write` 标签，不能称真实业务登录通过。
4. **父子退出、账本与 ACK 实际核验。** 父端确认直接子 exit 0、控制通道关闭、批准的 nested child 存在并维持应有父生命周期；ledger reader 使用 requireClosed:true，确认 pendingIntentIds 0、members 1（自有 watchdog）、dockerIntents 空、sealed true；随后 readRegressionDockerWatchdogAck 以预期空 intent/completed 与 requireSealed:true 验证 ACK。该通过也实际关闭了 BigInt 修复后普通 ledger 父 reference 比较、子控制证明、私有账本写与封口的兼容疑点。无真实 Docker 业务调用的声明扩大。
5. **真实 health/headless 与模拟策略不混计。** 子进程实际 fetch 本地 actuator health，并实际 chromium.launch({headless:true})、创建页面、访问 data URL、核 title 后 close；还核 chromium 处于自有进程组。日志 stages 与相关源码一致。A208/A136/A196 Docker/Flyway、身份及 headed policy 的报告计数仍是相应策略/虚拟外部 I/O 合同，headed 标签明确 `actual-guard-functions-with-virtual-external-io-no-headed-launch`，不声称本轮真实 headed 或迁移业务执行。
6. **43 项组件证据有明确适用性。** after-02 包含 33 个 descriptor 子项、8 个 R7 子项及 2 个父测试，共 43/43；仍记于原 bb72 源码。只读 `git diff 4633f55c..77f91bb4` 确认 scripts 仅 descriptorIdentity 改动，位于两份测试提取的 normalizedFilesystemPath→prepareRegressionDockerInvocation 区间外；snapshotPlainRecord/resolver/fail 等提取片段、测试源码与 auth 均未改变。因此原组件结果继续适用于其原提取边界，新的真实 proof 缺口则由上述 guard-02 关闭，未把旧组件整体 pins 改写为新源码通过。
7. **credential-01 保持适用。** 现有运行 1.211 秒、exitCode 0，扫描 172 个脚本、141 主凭据脚本、7 隔离排除、234 对抗用例（其中 A136 48）、21 个审计本地依赖。它属于源码分类/安全合同，不是 172 次业务运行。日志 SHA-256 `03f6b72f8cd29b0e9ba69226ee7e8ab7ed33a464497d1ecbd8431d3a4bca404c` 与 result 一致；auth SHA 7bd319... 与当前相同，两个 HEAD 的 scripts diff 也确认只改 guard descriptorIdentity，没有凭据审计对象范围的新增改动，不重跑该无变化合同。
8. **运行终态已记录。** `/tmp/a220-r9-runtime-final.json` 为 2026-10-06T03:50:18.791412Z 的只读快照：8080 actuator、8080/5173 system health 及 5173 首页均 HTTP 200；两 system health 为 UP 且 fingerprint 相同；监听者 cwd 分别为本仓库 backend/frontend；applicationRestarted false、canonicalLockExists false、guardOwnedProcessesRemaining 0。该证据不等于业务整体验收或发布。

最终无剩余已确认的 A220-R9 范围内代码或直接验证阻断；初次组件夹具 FAIL、guard-01 真失败及其修复轨迹均保留。当前结论仅关闭本依赖包技术验收，不代替 root 的证据归档/敏感信息扫描/任务治理/本地提交，也不把 A220 主包或原 18 包宣告完成。本审查全程没有重跑门禁、改仓库、操纵应用或数据库。
