# A219-R1 真实来源窗口函数渲染核查

- 一次运行 PASS，41/41 条细化断言；开始 2026-10-05T08:55:43.892Z，结束 2026-10-05T08:55:44.376Z，实际运行 484 ms。
- 来源 `frontend/src/app/App.vue` SHA-256：`e4f38e0c18059497f911c25434ecb2a0427005676e8c2fa3fef2e9e223147eaa`；核查及清理后 SHA 一致。
- 从 Vue SFC 的 script setup 块使用 TypeScript AST 按原声明精确提取 `sourceTraceTitle`、`escapeTraceHtml`、`openSourceTraceWindow`；源文本切片逐一核对一致，未复刻或替换函数。提取/转译 SHA 及源行号在 `source-extraction.json`。
- 仅执行既有 TypeScript transpileModule 与 Playwright 库，没有新增框架，没有构建项目或运行标准 suite。

实际函数在自有、新建且无 Cookie 的浏览器上下文中调用 window.open，并写入真实来源窗口。所有输入均为明确自造展示样例，未使用 ERP、API、DB 或真实登录态。

采购入库窗口的 document.title 与唯一 h1 均为 `采购入库单 DEMO-A219-R1-IN-0001`。唯一样例 active 行为第 7 行，物料 `DEMO-PART-07`、名称 `自造物料 <A&B>`、数量 `10.5000`；其余第 1/9 行未高亮。原 HTML 转义和可见橙色高亮同时保持。既有 sourceTraceTitle 的销售报价单、采购订单、发货通知单、销售订单四值保持，仅做函数值检查，没有新增截图。

完整 PNG：`purchase-in-source-window.png`，1440×900，SHA-256 `dfd65060a82be47e5252d4471d7dd2a0543955d224a9161dcb55ef6753e06b35`。已目视确认标题、单号、完整三行及唯一高亮行可见，无遮挡或裁切。

网络防护与观测：context offline、service worker blocked、所有外部请求默认 abort。实际 HTTP 请求事件 0、WS 请求事件 0、触发拦截 0；关闭前全部自有浏览器进程网络 socket 快照为 0。页面均为 about:blank 内存内容，无外部资源元素。

finally 已关闭两个自有页面、context 与 browser；浏览器断开事件已确认，全部自有 PID 经系统读回均已结束，残留 PID 为 0、清理错误为 0。详情见 `result.json`。没有触碰既有浏览器或 ERP 服务。

本证据仅证明当前三个真实函数的独立展示行为，不代表完整 Vue 路由或真实采购业务链；后者仍由恢复后的 A219 第三轮标准专项负责。全部输出在本报告完成后冻结为只读，供 root 一次统一归档。
