# 纯离线验证说明

本轮累计 77 个不同合同；重跑不重复计数。原失败与后续修复日志全部保留，没有将失败日志覆盖为 PASS。

| 合同文件（scripts/tests/） | 最终已通过的不同案例 | 本轮执行记录 |
| --- | ---: | --- |
| a224-document-session-contract.test.mjs | 27 | 首次 22/27：内存用户名包含大写；修正模型为真实生成器的 lowercase 后 27/27 |
| a224-document-entry.test.mjs | 19 | 一次 19/19；业务 leaf 仅链接，不 evaluate |
| a224-a126-cleanup-order.test.mjs | 20 | 首批 18/18；真实 callback 修复后只运行新两项 2/2 |
| a224-a142-session-close.test.mjs | 11 | 初次 1/7：模型缺公开登录控件；修复后 7/7；helper 未知重试修复后 7/7；外层 cleanup 接线更新后仅新四项 4/4 |

这些合同可用 Node `--test` 运行；入口合同必须带 `--experimental-vm-modules`。文件名包含本包 A224 前缀，不能把它们与原有真实回归入口混淆。脚本明确用内存 SQL、HTTP、页面/浏览器和 driver 替身隔离外部效果；连接真实 helper 或 wrapper 不等于运行实际 ERP。

最终 A142 leaf 做过 `node --check`；独立 reviewer 只读核对源码及日志，不重跑门禁。`git diff --check` 用于差异格式检查，不是产品验收或 full。

首次 staged 格式检查指出 session-contract-stage1.log 的十处 Node 原始失败输出空行带空格。为保留原始证据，未改日志；仅在本包 evidence/.gitattributes 对 *.log 关闭 whitespace 检查，其余代码和文档照常检查。

## 文件提案冻结

三个 builder 各执行一次，只写新包 evidence。参数为：

```text
node tools/a224-document-adapters/<a126|a142|a220>/scripts/build-document-proposals.mjs
  --evidence-root /Users/linzhenyue/Documents/Codex/2026-10-05/task
  --project-root /private/tmp/jdy-a224-document-adapters-20261018-1333/repository
```

本轮输出分别 1,490 / 1,488 / 1,492 个输入绑定。去重 1,530 文件的 realpath、普通文件属性和 SHA-256 均通过；每包 447 产品源、375 前端文件、128 sanitized migrations。审批为 NOT_APPROVED、所有授权布尔值为 false，ready 为 NOT_READY；initializer 未调用，runDir 和 claimDirectory 不存在。

这只证明现有本机文件可绑定，不证明 Docker、浏览器、JDK 实际运行或正式迁移等价。恢复源码到新目录后需用新根重新生成；不复制旧审批或 claim，也不自动启动真实入口。

## 未执行

原 A126 十组、A142 20 coverage、A220 28 角色组的真实业务执行；任何 HTTP、服务、浏览器、数据库/Redis/容器操作；账号、凭据或权限创建；full、push、合并、部署。CURRENT-14 不变。
