# A219 已完成前置验证安全摘要

编制时间：2026-10-05T08:38:55.439103+00:00。本目录仅投影已完成前置证据，不代表 A219 整体验收。

- 后端：跨运行去重 **86 项通过**，其中 **48 项属于 A219PurchaseReplenishmentIntegrationTest**，48 已包含于 86。backend-01 原结果 83/89；backend-02 原结果 1/3；backend-03 为 3/3。8 条历史失败观察完整保留，旧 RedReverseTransactionIntegrationTest 的 **5 项仍归 A219-OUT-01，未通过**。
- 前端：build02 日志记录 vue-tsc 后 Vite 7.3.5 完成、273 模块、Vite 阶段 1.81 秒；大 chunk 警告保留。没有独立退出码文件，不补造 exitCode。
- 旧备份：原始来源与 A219 副本解析后完全一致，**29/29** 通过，清理通过；格式导致字节 SHA 不同，两份来源 SHA 都保留。
- Vue：真实共享模块内存挂载 **6/6 场景、116/116 断言**，51 输入前后 SHA 一致；无真实网络调用。

每个 JSON 采用显式字段白名单，仅保留测试名称、状态、计数、时间、来源路径与 SHA，以及必要事实。没有复制原始 Surefire XML、环境属性、失败堆栈、完整日志、运行身份、连接配置或业务快照。必要测试名可含业务术语（如权限或会话），不包含实际凭据值。

Vue 入口与打包脚本继续保留在原临时位置 `/tmp/a219-frontend-context-harness.ts`、`/tmp/a219-frontend-context-harness.build.mjs`，来源 SHA 在 vue-context-summary 中。未拷贝大型 bundle 或 source map。

本委派没有读取 targeted/browser 结果目录，也没有读取或投影正在运行的第二轮浏览器结果。父任务告知的浏览器状态不作为本目录独立核验证据，需由 root 按正式原始结果单独归档。该目录未运行最终归档扫描；由 root 合并后统一执行。

| 文件 | 字节数 | SHA-256 |
|---|---:|---|
| `backend-summary.json` | 66291 | `60f2d791236af7a4a627ecd0640df31299708177405fb908675194b8bbd25fcc` |
| `frontend-summary.json` | 1394 | `0c06c8c28b8db31fc57a45fc3ed465d8a7d019128bfcf2d4ef15a4571a032380` |
| `legacy-backup-summary.json` | 5410 | `42ebe27ef9b839a50257d41974f49d4154660e875de5265552c4b49e8d12660e` |
| `vue-context-summary.json` | 31572 | `f83b0241160cf5821e43cd2f02f9de6625819c69a387197fa2518407047ef2c2` |

README 本身为本次投影说明，四份 JSON 内各自记录原始来源路径及 SHA。所有原始 FAIL 结论保持，任何后续 PASS 不覆盖历史结果。本次仅写 `/tmp/a219-validation-evidence/` 五个文件，没有改仓库或运行测试。
