# A220 headed 静态预检独立窄审

**静态结论：未发现 P1/P2。** 仅审当前两个文件未暂存diff和直接相关AST/合同上下文，未运行任何门禁、DB、API、服务或浏览器，未修改仓库。本结论不代替尚待运行的静态/运行时合同。

冻结来源：

- `scripts/helpers/regression-preflight.mjs` SHA `b18a782e9db5c56af2c86f57fce1394a238e5ffc445a4faa69a054ecac2f4bbf`。
- `scripts/regression-admin-credential-contract.mjs` SHA `26d6791f106eec0a128a4773d7a50dabf7162c3c150b27850abb49c975614aa5`。

Preflight第841–850行仍要求一个launch实参，沿用既有const解析得到对象字面量，逐属性只接受非计算PropertyAssignment并拒绝重复名。第854–856行新增放行条件是script原始字符串精确为 `scripts/a220-document-role-regression.mjs`、Map.size恰1、headless属性的initializer节点恰为FalseKeyword。它不会标准化一个copy/父路径入口为A220，不求值变量或表达式作为headless值；计算键、spread、简写/方法、重复键在例外之前拒绝，额外args/env/executablePath/channel等使size不为1后回到旧分支并被FalseKeyword拒绝。

原有const对象解析规则保留，所以静态可解析的 `const options={headless:false}` 仍属于本规则可证明的对象；“非literal拒绝”准确指headless属性值必须为false字面量，不能扩大表述为拒绝一切const对象引用。调用方式必须是审计的named-import chromium直接launch，原第913–927行别名接收者/非launch操作约束未改。

第857–866行原headless true和A140唯一 `--disable-gpu` 例外完整保留；本diff没有放宽其它入口的headed选项。第284行只移除报错文字中的headless限制，仍报canonical Playwright launch options违规。

合同第138–141行新增2个正常断言：精确A220 headed false、原canonical headless true。第143–157行恰15个拒绝输入，覆盖其它入口、copy入口、路径变体、空/非空args、executablePath、env、channel、userDataDir、ignoreDefaultArgs、devtools、计算键、spread、重复键和非literal表达式；第160–163行调用实际classify并核特定canonical launch违规理由，逐个增加adversarialCases，不是只断言任意失败。第129、134行两个已有executable/env负例同步新文案。

本次先完成上述静态两文件审查；runtime guard在随后收到独立freeze后另审，不以正在编辑的runtime合同推定通过。A220原FAIL与后续真实PDF/权限门禁义务不变。


## Runtime guard冻结后独立窄审

**Runtime结论：当前未暂存差分未发现P1/P2。** 来源 `scripts/helpers/regression-child-process-guard.mjs` SHA `9778b8f404a7eaa890460c433ce214060bcd9eb011b7deeced4d35e4a20c953e`。在作者freeze后才读取此文件，没有读取另一代理尚在编写的运行时合同，也未执行门禁。

- 第203–212行在manifest代码之前捕获bootstrap/entry；新proof只接受原bootstrap绝对路径与精确A220 entry绝对路径，不以文件basename/copy/后续argv变化授权。第1053–1056行仅该proof才解析额外regular Chromium，其它入口仍只拥有原headless shell候选。
- 第1007–1050行按本地Playwright registry中的chromium revision和固定平台布局取regular二进制，不接受自定义路径/channel；候选必须普通文件且realpath等于固定路径。第1124–1131行捕获regular独立identity，第1182–1194行启动前仍要求绝对路径、resolve、realpath、完整identity一致。复用原owner/单链接/可执行位/dev/inode/size/mtime/ctime/SHA保护，非只比路径名。
- 第375–380行headed默认参数只从原固定数组去掉headless、hide-scrollbars、mute-audio、headless blink-settings四项。第1161–1168行headed分支要求配置参数全数组顺序相等，没有接受额外args或原A140 disable-gpu尾项；原headless分支逐字不变。第1138–1159行原私有临时profile、remote-debugging-pipe、no-startup-window三项尾部及路径/owner/mode边界不变。
- 只读核本地 `node_modules/playwright-core/package.json` 为1.62.1，`browsers.json` 的chromium与shell revision均1234。`lib/coreBundle.js:32393–32410` 的mac/Linux regular路径与新候选一致；`:43046–43076` 的实际Chromium默认args确实仅在headless时追加这四项，普通非persistent启动的三项尾部亦一致。此为源码核对，没有启动浏览器或调用其API。
- 第1186–1188行cwd、原detached输入形态、stdio不变；第1202–1207行仍allowDetached=false并rewrite到runner进程组。返回的实际resolved executable已在同一次predicate中通过absolute/resolve/realpath/identity核验，避免regular获准后被错误替回shell。第1260–1317和2142–2163行原环境净化、受控descriptor、spawn snapshot、执行基线和进程组接线未修改；Docker lease分支也不变。

静态和runtime源码两部分均可冻结等待针对性合同。仍需作者完成运行时合同并由root串行执行后才能声称门禁通过；本审查不预认headed PDF通过、不改变原A220 FAIL或剩余权限/area/full义务。
