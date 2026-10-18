# 独立 review 记录

三个子代理均使用无历史 Astra ultra，峰值并发 3、累计 3。共享代码/docs/config 仅根代理写；A126、A142 获明确授权后各仅写自己的 leaf、新 helper、prepare 和 tests 四文件；A220 代理全程只读审计和独立复核。未由子代理运行真实资源。

## 已关闭发现

1. A126 最初 helper 以为 checkpoint 会抛错，实际 persistCleanupEvidence 会吞错并记录 evidenceWriteErrors。根代理发现接线缺口后，作者在真实回调检查新增错误并抛固定码；两项真实回调负例通过。独立 A220 reviewer 确认门后失败阻断 business/identity，业务恢复后失败阻断 identity。
2. A142 helper 阻止未知 logout 重试，但外层 cleanup 只记录错误，仍可 drain、删除业务及调用 actor.cleanup，再次发 logout。独立 A220 reviewer 提出 P2；作者新增 sessionClosureProven，控制 drain.clientsClosed、schema/identity/account cleanup。三项真实接线负例及成功顺序合同通过；reviewer 逐处核实关闭 P2。保留发生在未知之前的原恢复步骤，不声称整个 cleanup 没有业务写。

## 最终结论

- A220 reviewer：公共 VM 预检、公开登录控件、身份恢复字段、显式 builder 根及 scope authority 绑定、A126 checkpoint 和 A142 最终接线，无开放 P1/P2。没有运行测试，只读核对源码和日志。
- A126 reviewer（独立审根代理改动）：新 19 个入口合同、27 个会话合同及三个 VM 前置实际验证目标代码；linkOnly 返回在业务 m.evaluate 之前；native 分支 driver 明确为替身。builders 只做文件哈希/提案，不调 initializer，输出仍 NOT_APPROVED/NOT_READY。无 P1/P2。
- approved CLI 会先读三份公开 JSON，导出函数在任何参数访问/初始化前做 VM 检查。报告只宣称 initializer/claim/entropy 前拒绝，不误称 CLI 完全不读公开文件。
- A142 人工计数由作者和 reviewer 交叉核对为 11 登录 + 1 VOID；VOID 复用已有 warehouse 会话，恢复阶段 admin 和 replayAdmin 各重新登录 1 次。
- A142 失败会话在 leaf 阶段保留，最外层 native cleanup 仍可能关闭客户端；不将窗口保留、服务端注销和资源删除混为同一证明。

真实浏览器、响应、SQL CAS、角色矩阵和精确资源清理未验；代码复核不代替真实验收。旧 stub 判断明确撤回，历史产物不改写。
