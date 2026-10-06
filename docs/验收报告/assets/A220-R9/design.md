# A220-R9 FD 边界只读设计审查

依据：docs/09 当前状态、docs/12 A220-R9 合同、CLAUDE.md、当前 guard / bootstrap / auth / fixture-ledger / R7 合同及本机 Node 内嵌源码。未改仓库、未读私有凭证、未运行仓库门禁。经 root 单独授权，仅执行一次自有 /tmp FileHandle 原生可达性小复现；全部夹具已移除。

## 结论

建议以当前 fstat 身份 + 可信的路径打开登记替代 macOS realpath FD 判定：明确保护仍活跃的控制 FD 3 / detached ledger FD 4；未知已打开文件及目录的公开变更默认拒绝；通过守卫 open/openSync/open promise 打开的普通文件按内核身份登记。正常 socket/FIFO 不能被简单黑名单拦截，已关闭的 5/7/8/9 不得永久保留号码黑名单。

这个最小方案有明确兼容取舍：macOS 上单凭 fstat 无法区分“未知预打开普通 regular FD”与“未知预打开保护 regular FD”；前者也须拒绝。若必须允许它，需要其可信 opener 提供来源登记，或扩大到保护树 inode 枚举/native F_GETPATH。仅给未知 regular FD 放行不安全。无需为了本包遍历整个 Java / suite 树。

## 当前源码中可确定的事实

1. guard:1786 的 predicate 只拿 /proc/self/fd 或 /dev/fd realpath 再套路径规则；未核 captureControlDescriptorProof 的任何身份。Darwin 原生 realpath 不能提供源文件路径，所以 R7 OUT01 的 close 缺口成立，且 FD 3 非文件管道也未受此判定保护。
2. guard 安装路径：capture FD 3/4 -> 消费并关闭 5/8 -> watchdog 启动并关闭 7/9 -> installSuiteLockFilesystemBoundary。bootstrap 在 guard 安装后才 closeSync(6)，因此“未知 special 一律拒绝”会破坏合法收尾。
3. detached ledger 写入已使用 trustedLedgerWriteSync / trustedLedgerFsyncSync；fixture-ledger 自有打开、写、关也已保留可信原语。R7 integrity 则使用可信只读打开/关闭。
4. auth:98–105 的 reportSensitiveValue 仍调用 live ESM writeSync。syncBuiltinESMExports 会让它转入新公开 guard；保护 FD 3 后会破坏真实秘密上报。最小依赖是 auth 初始化时捕获私有写原语，仅让该内部写点使用它。bootstrap 已保证 auth 先于 guard 初始化。此路径需正式加入任务允许文件。
5. 当前受包裹 FD 入口是 close/fchmod/fchown/ftruncate/write/writev 同步及回调对；futimes/futimesSync 是遗漏的直接元数据入口。fsync/fdatasync 是否也限制应明确；受保护账本已有可信 fsync，加入不会阻塞账本内部写。
6. numeric writeFile/appendFile/truncate 当前被 path snapshot 类型拒绝，已有拒绝不能被普通 FD 兼容优化意外放开；Node writeFileSync 的 UTF-8 string 快路径直接进 native，不能期待它再次经过 fs.writeSync。

## 推荐最小判定与登记顺序

- 捕获 trustedFstatSync(bigint)、Stats.isFile/isDirectory 等可信引用；fstat 不可用时，非法/无效 FD 保持原生错误，未知有效文件/目录拒绝。不要用可被调用方改写的 Stats.prototype 方法作权限判断。
- FD 3/4 的控制记录必须由现有安装证明传入闭包，且每次比较当前身份。对 FIFO/socket 必须先验证本机 fstat 身份唯一性：若 dev/ino 可能为 0 或相同，不能对所有 socket 只按该元组归类，需固定活跃控制 FD + 当前证明。已关闭能力号不做永久禁止。
- 普通公开 open：先冻结路径参数，检查现有保护路径、descriptor alias、现有 inode 的多硬链接；再调用真实 open；返回前 fstat、核实际 inode 与所检查路径一致，登记 fd -> inode/设备/类型/规范路径。回调与 promise 也须先登记再向调用者暴露。
- 每次公开 FD 变更重新 fstat；登记身份不符即失效并拒绝。路径重新变为保护路径、路径 inode 不符/无法证明、regular nlink > 1 等保持拒绝。关闭成功删除登记；不得只凭号码缓存允许状态。普通文件 fd 重用为普通新文件需要重新登记；重用为网络 socket 按当前类型判断。
- 对 nlink > 1 的危险 open 必须在原生 open 之前拒绝；'w' 在返回 FD 之前已经 truncate，事后 fstat 不能补救。这里是保护打开登记不可少的预检，不代表本包已关闭所有历史 path-hardlink API 问题。
- 未登记 directory FD 也要拒绝：预先打开的锁目录仍可被 fchmod/fchown 修改；“只拒绝 unknown regular”会留下同类缺口。

## 最小别名及流入口覆盖

- /dev/fd/N、/proc/self/fd/N、/proc/<当前pid>/fd/N，以及 /dev/stdin/stdout/stderr 都是 descriptor capability 路径。必须在可能截断的 native open 前识别，不能只在返回后登记。Darwin native 返回 /dev/fd/sentinel 仍不意味着普通路径。最小策略可直接不允许公开重新打开 descriptor alias，记录兼容边界。
- 本机 Node internal/fs/streams 已只读核验：numeric ReadStream/WriteStream 的默认 fs.open/write/writev/close 动态访问同一个 fs 对象，因此默认数值流最终会经过公开 wrappers；读流自动关闭也需要覆盖。
- stream {fd: FileHandle} 则调用 FileHandle.write/writev/close，直接 native；与数字流不同。custom fs 不能成为新裸能力来源，但无需据此泛化重写整个 stream sandbox。

## FileHandle 已有原生证据（非假设）

文件：/tmp/a220-r9-filehandle-reachability.json。Node v26.5.1 / darwin；两个场景均只用新建普通文件和名为 protected-fixture 的自有测试文件，没有安装真实 guard，也没有接触真实控制 FD。

- new ordinary.constructor({fd: targetFD}) 构造成功；write 和 truncate 都改到 target，ordinary 未变。close 失败（this[kHandle].close is not a function），两 FD 仍开。
- Object.defineProperty(ordinary,'fd',{value:targetFD}) 后 write 和 truncate 都改到 target。close 成功但关闭的是 ordinary 的原始 native handle，target 仍开。

因此“promises.open 只登记路径，之后放行原生 FileHandle 方法”不能交付保护边界。需由 root 决定本包加入狭窄 FileHandle mutation boundary，或先留证拆依赖；不应宣称数字 fs wrappers 已覆盖 FileHandle。合理的边界必须拒绝未登记/伪造 receiver，并避免 native 方法再次读取可变公开 fd（否则检查普通 FD 后仍能改向保护 FD）。只在入口读一次 this.fd 再调用原方法不足；同样不能仅给返回对象加 wrapper 而保留共享原型上的原生方法可借用。可复用可信 private map，将授权来源固定在 opener；需直接验证 constructor、own fd override、borrowed prototype 与回调/选项产生的身份变化，不必扩大到通用 JS sandbox。

## 验收应保持的负向与兼容事实

- 原生预打开自有保护 regular FD：close/write/writev/ftruncate/fchmod/fchown/futimes 同步与回调入口拒绝且 fd、内容、权限仍保持；目录 FD 同类覆盖；非法 FD 原生失败。
- 未知普通预打开 regular 拒绝作为明确取舍；guarded open 创建普通文件的写/关、callback open、promise/stream 的受支持形式工作。
- 保护目标 nlink/alias、身份变化、号码复用、FD 3/4 真正 fullguard 可达性保留原生测试，不伪造解析成功路径来替代 macOS 负合同。
- auth 真实秘密上报、ledger seal、bootstrap FD 6 收尾、HTTP/native fetch、Chromium 正常运行由既定一次完整 guard 合同证明；私有 integrity 的读取与关闭保持绕过公开 mutator。

局限：本报告不声称 fullguard 动态验证；只有上面的 FileHandle 小复现实际执行。完整 guard / descriptor 合同由 root 统一运行。
