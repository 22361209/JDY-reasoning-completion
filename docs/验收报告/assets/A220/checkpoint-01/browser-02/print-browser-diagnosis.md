# A220 打印浏览器只读审查

结论：建议仅在当前 A220 新角色脚本将 `chromium.launch({ headless: true })` 改为 `headless: false`，使用已安装的常规 Chromium 做实际可见 PDF 页面验收。保留 PDF HTTP 200、响应 body 完成、`%PDF-` 魔数、真实 popup、真实 `blob:` URL 全部断言。此为新脚本与浏览器能力适配建议，不是已证明打印通过，也不修改打印产品。先等本次 parent 正常收束，历史 FAIL 保留；OUT01 整单 CSV 产品问题独立归包。

审查方法：只读当前合同、源码、Playwright 本地包与安装元数据，以及官方文档；没有启动浏览器、运行测试/服务、调用业务 API/DB/Docker、操作当前进程或改仓库。当前脚本 SHA256 为 `afd4e74a88ae6e6ecbad686e08d847df503546b455f76352aaa3600b9a5c6081`。

## 证据与归因边界

- `docs/12-当前批次验收清单.md:29,43,87,90` 要求同权的既有 PDF/打印、真实页面关键截图及实际可见验收；200 不能代替浏览器输出成功。
- `scripts/a220-document-role-regression.mjs:801` 当前无 channel/executablePath，明确 `headless:true`。本地 Playwright/Core 均为 **1.62.1**；`node_modules/playwright-core/lib/coreBundle.js:43099–43106` 的 Chromium `getExecutableName` 在无 channel 时按 headless 选择 `chromium-headless-shell` 或 `chromium`。这已静态确定当前脚本使用 headless shell 的默认选择；没有读取/臆造当前进程命令行。
- 同脚本 `:528–532` 先在点击前注册 PDF response 与 context page 事件；然后核 status200、`finished()===null`、PDF 魔数，随后等待 popup 的 `blob:` 导航，全部成立后才登记 `actual-print-popup`。不能将已经发生的 200+魔数单独计打印 PASS。
- `:391` 只给主 page 设置20秒超时，popup 是新 page；`:531` 没有覆盖 popup timeout。父代理报告的30秒 timeout 与此不矛盾，不能归为“超时值忽然失效”。本次真实 PDF200/魔数通过、已创建 popup、empty URL timeout，以及当前 `business-removed/unknown=false/clientsClosed=true` 均来自 root 的现场观察，本审查未另读全部原始私有日志、未重复验证运行结果。parent 尚未终结时不把阶段事实写成完整清理 PASS。
- `frontend/src/services/documentApi.ts:613–620` 真实 fetch→response.blob→URL.createObjectURL；`frontend/src/modules/documents/useDocumentModule.ts:943–957` 当前权限/上下文检查后 `window.open(result.data, "_blank", "noopener")`。源码与现象支持“shell 对 PDF 导航不适配”这一高置信度原因；尚未 headed 实跑，因此不能断言它是唯一原因，也不能提前排除后续 PDF viewer/load/URL 行为差异。
- 官方 Page 文档明确记载 headless 不支持 PDF 导航：[Page.goto](https://playwright.dev/docs/api/class-page#page-goto)。官方 browsers 文档区分 headed 常规 Chromium 与默认无 channel 的 headless shell：[Chromium headless shell](https://playwright.dev/docs/browsers#chromium-headless-shell)。本次建议是用适配的浏览器保留真实打印验收，而非放宽断言。

## 本机只读安装核验

`node_modules/playwright-core/browsers.json` 同时登记 chromium 与 chromium-headless-shell revision **1234**、browserVersion **151.0.7922.34**，均 installByDefault。两个对应缓存目录的 INSTALLATION_COMPLETE 与二进制文件存在。

- 常规浏览器：`/Users/linzhenyue/Library/Caches/ms-playwright/chromium-1234/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing`
- 其 `Contents/Info.plist` 实读 CFBundleShortVersionString=`151.0.7922.34`、CFBundleVersion=`7922.34`。
- Shell：`/Users/linzhenyue/Library/Caches/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-mac-arm64/chrome-headless-shell`。
- shell 版本来自安装 registry 对应 revision，没有执行 `--version`，也没有启动任何二进制。不需要安装浏览器、换系统 Chrome channel 或持久化用户 profile。

## 最小调整建议与失败证据

1. 只在 A220 新脚本切 `headless:false`，仍使用普通独立 browser/context，保留 viewport、下载、已有权限矩阵、真实 PDF 请求和最终业务/库存一致性、clients/drain/identity cleanup。不要在当前仍活的 parent 中改冻结输入。
2. 将打印步骤的安全阶段进度即时存入该 run 证据：点击前→PDF response/status/body完成→magic通过→popup创建→blob URL通过；记录 domain/role、PDF status/字节数/已有内容SHA、主页与 popup 的 URL、popup是否关闭、已知浏览器类型/headed flag/version。诊断 URL 仅保留本 run 本地 URL，去除 query/hash 的敏感参数；不得保存 Cookie/Authorization/storage/session 摘要。
3. 在打印局部 catch 内、全局 browser.close 之前，只读采集主 page 截图与 popup 截图，各自独立短超时（如5000ms）并分别登记成功路径/SHA或失败原因；URL/isClosed 可同步取得。主表单只采必要 content-area/提示文字，不抓登录态或整页存储。不要调用已有 `capture()` 作为唯一失败诊断入口：`:416–422` 会先 drain、DB snapshot/assert，早期异常可能阻止截图；打印诊断宜与业务一致性断言分开，保留原错误为主错误。
4. 有界监听 popup 的主 frame navigated、close 与 crash，记录上述安全 URL/相对阶段即可；监听器在局部 finally 移除。额外网络证据只取当前精确 print.pdf 路径的 status/finished/byte count 和请求失败原因，禁止保存全部 request headers/body。
5. popup 正常路径截图可补充可见 PDF viewer 证据。失败时任何诊断错误只加入 diagnostics，不覆盖原 TimeoutError；局部 finally 尽力 close popup，外层 `:806–815` browser close/drain 仍执行，关闭错误独立保留。不得增加自动重试打印、合成 popup/blob/下载、改响应或改产品。

验收门槛仍是原五层断言全部完成并有相应真实截图/清理证据；浏览器看到 PDF 不代表已经向实体打印机出纸。该审查只支持最小浏览器配置变更，不能给当前失败补判 PASS，也不改变 A220-OUT-01 的既有产品问题归属。
