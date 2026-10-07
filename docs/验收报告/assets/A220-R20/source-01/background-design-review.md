# A220-R20 后台完整 Chromium 与菜单交互预备设计

结论：建议的方向足够作为 **最多5个源码文件的窄修设计**：A220 唯一实际 launch 使用 `{ headless: true, channel: 'chromium' }`，该入口的 regular Chromium 只接受完整 headless 默认argv；去掉A220 headed准入，其他入口保持原headless-shell规则；三处模块导航改真实普通click并等待可见面板/入口。该设计没有要求修改产品权限、frontend、manifest或auth。

这不是实现review接受、门禁结果或R20激活。R18失败检查点尚待保存，R20尚未激活；本报告未修改repo、未运行浏览器/DB/API/门禁/Git，也未读取private。后续root激活并给出具体diff后仍需独立审查。

## 所读实际来源

| 文件 | 当前 SHA-256 |
|---|---|
| scripts/a220-document-role-regression.mjs | `e4115ee4b419bf8e44cdd7d0ea8f0008a955098dfd3eb3915bc698a54828243b` |
| scripts/helpers/regression-preflight.mjs | `5646d4641a6af881e9a56247703f1566e6cabc4ed7c550d54f49b7e339a5c488` |
| scripts/helpers/regression-child-process-guard.mjs | `f7ed04ec1a499e89b32d8cd1bd6619a138807ecf0623e2ba4cc5ac9d8a147c27` |
| scripts/regression-admin-credential-contract.mjs | `6ff9d9ee092b5e3a35084172526ce5686f19466d55447da64e51ad3442c63698` |
| scripts/regression-child-process-guard-contract.mjs | `80e9b4b677192703b20651936c6ffc415aced0b016cde1fe4e8f84e5f39781b9` |
| frontend/src/app/App.vue（仅读、不改） | `20623050d59c76b7261486f54e3b7d97d292a0ca4a06b0d19771ec61efbcf0b6` |

另仅读本地已安装 playwright-core 1.62.1 的 `lib/coreBundle.js:43047–43107`：channel 为Chromium alias时使用registry的regular `chromium`，而未指定channel的headless使用`chromium-headless-shell`；`options.headless`会追加下述四项，最后附独立临时profile、remote-debugging-pipe、no-startup-window。由当前实际本地源码确认选项与guard目标相容，不执行或导入该包，也不browse/更新依赖。

## 五文件最小实现

1. **A220主脚本**：唯一 launch 改为 `{ headless: true, channel: 'chromium' }`；这是完整Chromium的无界面运行，不是退回headless-shell或连接用户浏览器。保留原fresh context/profile、1600×1000、下载处理、PDF真实响应与blob弹窗、全部28矩阵断言、46图/DOM/CSV义务、请求观察、未知写锁存、精确业务/角色/账套清理和20000ms超时。
2. **preflight**：删除目前855–880附近“A220 + 唯一headless:false”例外，增加仅精确脚本路径A220、恰好两个普通字面属性headless=true和channel='chromium'的例外。仍拒绝重复/计算属性、spread、额外args/env/executablePath/userDataDir/ignoreDefaultArgs/devtools等。其他入口仍走原headless:true及原A140特例，不能普遍接受channel。现有普通headless:true规则包括A220在内可保持，实际A220源码唯一launch必须钉住完整Chromium选项。
3. **child-process guard**：保持import时bootstrap+entry的精确只读proof，不从后续argv/env或标签获得能力。将当前“headed”分支语义改为“A220 regular binary的严格headless启动”，相关变量/函数参数可最小重命名，避免把“选择regular二进制”和“有界面模式”继续混为一谈。regular路径仍只从当前Playwright registry revision、既定OS/arch布局解析；原canonical realpath、非symlink、dev/inode/hash/mtime/ctime/uid/mode/nlink及每次准入重核保持。
4. **admin credential contract**：更新A220 launch的正向/负向静态分类，并保留全部原安全反例。
5. **child-process guard contract**：更新实际guard函数的VM提取名称及独立固定argv期望，覆盖新regular-headless准入/拒绝；原安装、signed lease、shell及非浏览器反例保持。

不新增通用browser配置层、不改manifest归属或dynamic transport allowlist、不新增共享auth能力；frontend只用现存事件处理，不改产品。

## runtime argv 的关键分叉

regular A220分支必须与 `playwrightDefaultChromiumArguments` **完整、同序、逐项等值**，再接原三项尾部；必须包含且仅一次：

- `--headless`
- `--hide-scrollbars`
- `--mute-audio`
- `--blink-settings=primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4`

不能把当前headless-shell分支的“允许末尾额外--disable-gpu”剥离逻辑复用到regular分支。regular + extraGPU必须拒绝；其他额外、缺项、重排、重复headless、debug port/extension/URL/no-sandbox重复等继续拒绝。旧headed argv（缺四项）必须拒绝，即使entry/binary/profile都正确。

保留原profile严格tmp父目录、名称、owner/0700、非symlink/realpath规则，以及cwd、detached、五路stdio、environment清洗、进程owned group/终结登记。继续清除NODE_OPTIONS/NODE_PATH、PLAYWRIGHT_BROWSERS_PATH、DYLD/LD注入、guard秘密与Docker控制环境；不把原允许安全继承变量改成新的全面env拒绝。其他入口不能选regular binary，即使伪造entry环境或运行后修改argv；它们也不应要求regular已安装。

这里不应删除原shell二进制能力：shell+其完整headless默认argv仍按原规则接受，原A140相关GPU条件保持。因此合同不能把“regular和shell恰好共用headless argv”误断为路径替换漏洞；能力区别由捕获entry、精确二进制路径和对应argv分支共同决定。

## 菜单交互的最小改法与限制

App.vue 的模块按钮本来就有 `@mouseenter/@focus/@click="selectModule(name)"`，selectModule设置当前模块并打开面板。A220目前openAdminPermissionPage:412、openDocument:423、outputUi:524均使用hover后立即点入口。替换这三处模块导航为普通click，随后：

- 等待 `module-panel` 可见，确认面板标题是期望模块；
- 在该可见面板内定位目标 `entry-role-permission-settings` 或 `query-${config.form}`，等待其可见后普通click；
- 保留原目标页面/列表tab/单据号的可见等待及drain，不能只把“点击发出”当导航成功。

可以仅在A220本文件抽一个短小函数复用上述步骤。禁止force:true、DOM evaluate点击、dispatchEvent、直接改Vue状态、调用内部openEntry来替代这条菜单路径、轮询点击重试或自动重跑；不增加固定sleep掩盖竞态，也不降低原权限/页面/写入断言。列表更多操作等其他既有hover不在此次菜单修复范围。

产品仍有250ms suppressNavigationUntil及navigation-zone mouseleave关闭逻辑，普通click不会绕过它。可见等待应诚实失败而不是强制绕过；本设计降低对hover保持状态和前台焦点的依赖，不能静态保证所有实际时序成功。故修后一次真实A220专项仍是必要义务。原失败只证明采购RD菜单查询不可见，不已证明某一种产品权限缺陷。

## 两个直接合同的必要更新

**静态classifier合同（138行附近）**

正向：精确A220 `{headless:true,channel:'chromium'}`；保留原规范 `{headless:true}` 正向。原A220 `{headless:false}`由正向改为明确负向，不能简单删掉。以下全部维持/新增拒绝：其他entry、copy/../变体；headless:false（含channel）；错误channel如chrome、缺headless；新例外额外args（含空数组及GPU）、env、executablePath、持久profile、ignoreDefaultArgs、devtools；计算/重复/spread/动态未证明值。所有原auth/凭据/child-process反例保留。

**实际guard函数VM合同（525–745行附近）**

- darwin arm64/x64、linux x64/arm64：精确A220 proof＋regular binary＋完整headless argv接受，且准入重hash一次、descriptor闭合；shell原正向继续接受。
- regular＋旧headed argv明确拒绝；缺少任意一个headless四项、调换、追加GPU/headless/debug/extension/URL等拒绝。extraGPU反例必须仍针对regular，不能因通用shell分支而误通过。
- 其他entry/伪造bootstrap/相对路径/拷贝/后改argv/env仍不能获得regular能力；捕获正确proof后的后改argv不改变其已冻结归属。regular未安装只应影响精确A220对应能力。
- 原registry非法revision/缺binary、路径alias/realpath替换/不同revision、profile模式/owner/symlink/不存在/逃逸、cwd/detached/stdio、二进制inode/内容/时间/nlink/uid/mode/symlink漂移及环境剥离反例全部保留。
- 原“regular＋headless argv拒绝”这一条因合同有意改变应改为新正向，并补“regular＋headed argv拒绝”；原“shell＋headed argv拒绝”继续明确保留。不能把现在合法的shell＋full headless默认argv当负向。独立固定argv向量仍不得从guard预期值自动生成，否则会镜像错误。

现有VM使用实际函数源码＋虚拟外部I/O，适合直接证明准入边界；它不是启动浏览器或PDF实测。只更新原两合同，不为菜单增加镜像实现的测试或新测试文件。修后具体合同应在激活包中各按批准阶段真实执行，实际数目按结果记，不预填旧case计数或PASS。

## 真实验收与范围边界

直接合同通过仍不能证明完整headless PDF viewer、下载/弹窗、菜单时序或后台不抢窗口已经实测。后续实际A220单项必须使用新干净HEAD/新source pins和当前精确runtime，完整28/46及CSV/PDF原义务不减少；真实失败则保留，不借本轮11组合/19图或旧证据凑满。原R18父十项/失败自有清理成立与角色业务未完成保持独立。

这五文件会改变shared preflight/guard源码，因此新任务需解释严格限A220 regular-headless分支的适用性和原shell/其它entry反例，不机械重跑171个已有PASS来源候选入口，也不能不做来源说明。新一轮selected不增加完整full配额；不新增第五full、主12或其他业务决策。

本预备稿不激活R20、不实现、不授权立即运行。root应先保存R18失败检查点，再按独立合同激活必要R20；用户“今后后台不抢窗口”作为运行约束，A220完成后Goal暂停、不自动启动A221及后续包保持。不得以本准备文档提前标主A220验收或已暂停完成目标。
