# A220-OUT-01 下载合同独立审查

结论：冻结合同源码未发现 P1/P2 或运行阻断。根节点唯一实际运行 `download-contract-01` 的结果已独立读回：112/112 PASS、0 失败，exit 0、0.384 秒；180 个声明输入无变化，当前文件仍逐一匹配。可以进入本包既定真实角色标准 suite。此结论不表示真实浏览器下载、PDF 或主包 A220 已验收。

本代理及既有子代理只读代码与已生成结果，没有运行合同、浏览器、API、DB、服务或修改仓库。本报告是对 `/tmp/a220-out01-source-review.md` 的新增合同及实际结果补充，原源码审查的时间边界保留。

## 来源与真实接线

- 合同：`scripts/a220-out01-document-download-contract.mjs`，SHA256 `edd9beb4618c9eda1ddb6631b7f18006e8592270c0e15f2ab04534f53a97e647`。实际结果的 sourceHashes 与当前源码一致；实际加载的两个消费者、documentApi、session、documentPermissions 等全部源文件亦匹配。
- :126–157 将完整原始 TS 转译后在每个 harness 的独立 VM/module cache 内加载；没有抽取重写导出函数或用桩替换业务/权限答案。外部依赖只接入真实 Vue，两个消费者与 documentApi/session/permission helper 使用各自 harness 的同一模块实例。
- :158–219 通过真实 Vue renderer 挂载 composable，真实 session refs、实际 hasPermission 与同步 watch 生效；实际详情加载、换单、新建、下推和卸载入口触发状态变化。测试固定 GET 路径、预期文件名、CSV 字符串及失效结果，不从实现返回值推导正确答案。
- :79–124、:237–245 只控制 document/URL 浏览器边界，记录的是产品 helper 实际生成的原生 Blob、附着 anchor 点击和 revoke。断言原生 Blob 的实际字节、精确文件名、恰好一次点击及完整事件顺序，没有自行补造下载。
- :159–169 的 fetch 只有精确 GET+URL 队列，意外调用记错并拒绝，无真实网络 fallback；WebSocket、XHR、window.open 的意外调用均拒绝。该隔离没有实际服务器、DB、身份凭据或业务写入。

## 固定覆盖与清理

112 项由固定用途组成：服务 21（14 个 filename 分支、1 个编码单号回退、1 个已有 BOM 字符串的 helper 字节保持、5 个 DOM/URL 故障）；两个消费者各 16 个基础场景共 32；14 类上下文失效 × 两消费者 × fetch/body 两个迟到阶段共 56；采购、库存、生产的泛型消费实例 3。

基础场景覆盖仅 R 的已保存 DRAFT/AUDITED 成功、无权限或仅写权、未保存、REVERSED/VOIDED、403/404、网络异常和 DOM/URL 异常。迟到场景通过真实 ref 或公开入口覆盖撤权、权限 ABA、loginEpoch 变化/ABA、用户名 ABA、账套变化/ABA、账套码回退变化/ABA、换单/换单 ABA、新建、下推未保存和卸载；在 fetch 与 response body 两个阶段独立完成旧响应，要求零 URL/anchor/click 且当前 message 不被旧请求改写（:340–388）。

:224–230 成功前卸载并检查本 harness，失败路径保留错误并卸载、放行所有 deferred；:402–406 重验输入来源并要求全局 mounted/pendingTransport/liveObjectUrls/attachedAnchors 全部为零。实际结果这四项均为 0。输出使用新 runId 路径和 wx，不覆盖已有结果。

## 已核实际证据

- `verification/a220-out01/download-contract-01/gate-result.json`：PASS，exitCode 0，elapsedSeconds 0.384，inputCount 180，inputChanges []。
- 同目录 `document-download-contract.json`：total/passed 112，failed 0，failures []；112 个 check 均为 passed，四项 cleanup 全 0；内部运行 240ms。
- 同目录 `inputs.json`：180 项与当前文件 SHA 全部一致；合同结果的 14 项 sourceHashes 与当前文件全部一致。

## 结论适用边界

本合同未渲染应用模板或真实浏览器下载管理器，不验证真实 HTTP/服务器 CSV formatter、PDF、实际权限服务或完整岗位流程。源码中的 accountCode ABA 明确在 accountId 为空时覆盖既有 ID-or-code 回退；不将同一有效 ID 下单纯 code 标签改变扩大为新身份规则。remove 故障是在已 detach 后抛出，只证明 remove 异常后仍 revoke，不能声称真实 DOM 任意 remove 故障必然完成 detach。BOM 场景验证直接传给下载 helper 的字符串，不声称 Response.text 对任意带 BOM HTTP 字节无损。

这些限制已在合同 scope 中明确，未发现需要改产品或扩大框架的阻断。真实角色 suite 仍须独立证明浏览器实际取得一次文件、服务端文件名及响应字节吻合、截图和原清理完成；历史失败及主 A220 未验收状态保留。
