# A220-R8 首次 review 的合同部分

只读审查 `scripts/a210-r14-password-migration-contract.mjs` 新增 diff、root 已生成的 `/tmp/a220-r8-r14-contract-01.json`，并静态查看已落盘的 `/tmp/a220-r8-health-request.test.mjs` 候选范围。未运行任何门禁、HTTP、DB 或生产代码；未重复生产源码 review，未修改仓库。

结论：新增边界确实断言实际 A196 driver；旧 37 项 retainedFaults 及其禁止清理断言原样保留。首次发现的一项小的合同覆盖歧义已由 root 新增独立连接拒绝案例修复，指定位置已静态读回确认；当前无剩余 actionable finding。未发现以 mock 新实现替换真实 driver 后假通过的问题。

- 实际来源：源码 SHA 强绑定仍在；`:477-489,603-610` 从真实 source 提取整个声明区和信号/try/finally driver，仅替换一次 import.meta.dirname。每个新增案例均执行 `h.run()`；readHealth、waitForHealth、cleanup、result finalization 均是实际源码。
- 新 HTTP adapter 只替代外部导入的 `readClosedLoopbackHealth`。它等待模型完整正文后才给 `bodyConsumed/transportClosed`；任意旧 fetch/body 异常不补闭合证明。它不执行真实 helper 状态机，limits 已如实说明，不能把本合同当作真实 socket close 证据。
- 未知头前超时案例真的设置命名 fault，`failureController.assertValid()` 强制 hit；断言仅一次请求、零正文、healthUncertain=true、cleanup=false、recoveryRequired=true、自有库/Redis保留，`noDestructiveCleanup` 实际核 dropCalls=0、redisDeleted=0。
- signal + close-unproven 同时调用实际注册 SIGTERM handler 并向实际 readHealth 抛闭合未知，断言上述清理拒绝及实际 driver 最终 FAIL/exitCode=1。故此前 P1 的组合边界已被直接覆盖，而不是只测两个独立故障。
- 总截止两例有独立效果：每次模型推进 120000 ms 的 closed probe 必须在第 3 次停止；完整健康正文模型跨过 360000 ms 必须 healthy=false、零业务断言/迁移，最终 FAIL。Date.now 来源是实际 driver 注入的 ModelDate，没有在新 adapter 中复制 waitForHealth 判定。
- 已闭合首个头前超时后成功案例要求 3 次 probe、2 次正文、两轮迁移、健康闭合证据与最终清理成功；不会仅凭首次超时获得 PASS。
- HEAD 与当前 retainedFaults 37 项及循环断言一致，含 health:fetch/body/body-timeout/status/json。root 结果中的 37 个旧 fault 全部有 hit 证据；body-timeout 仍验证发生于正文内部、abort 后 settle，并维持 healthUncertain。

## 已修复的小的覆盖歧义

`actual 240-probe startup limit ...` 当前 `closedHeaderTimeoutAlways:true` 每次推进 1000 ms，并由实际 driver 睡 500 ms。第 240 次后同时达到总 360000 ms；若未来误删 attempt cap，该案例仍可能仅凭总截止得到同样 240 次结果。

root 保留原 timeout 场景，新增 `connectionRefusedAlways` 模型和独立案例（当前 `:544-545,721-732`）：每次立即返回已关闭 ECONNREFUSED，由真实 driver 执行 500 ms sleep，约 120 秒内第 240 次耗尽尝试数；明确断言 240 fetch、0 body、0 header-timeout、最终 FAIL、进程停止及安全 cleanup。该修正已静态读回，确实独立覆盖次数上限，也没有将 1 秒 timeout 伪装成零时间。原三次慢闭合与 late-success 两例继续验证总截止。新增后共 94 组，root 正在执行 02 结果；此报告没有自行重跑或把待完成结果当已通过。

## 已有结果与当前来源核对

只读解析 root 的结果：`ok=true`、93 cases、75 faultProofs；所有命名 retained fault 均出现。当前文件重新只读计算 SHA，与该结果一致：

- A196：`443f8c39c5df8e6a0e81655b9941b14993069049ea3ae7c6acc901dd48179da0`
- health helper：`99475895e77957e701b78b73ffc95cdc51a2d3f8657bbcd7b42ecb5d2cb8c5ec`

R14 输出 healthHelperSourceSha256 是来源记录，helper 本身在此 VM 中仍由 adapter 替代；不应将 hash 相等描述为已执行真实 helper。

## 已落盘真实 HTTP 候选的静态范围

候选执行完整当前 helper 源码，仅替换 http.request 为附独立观察器的真实 native request；在 fixture teardown 前断言 request/response/socket close、未借用连接、正文结束/complete。已包含真实 loopback 正常、头前 timeout、截断、空正文超时、持续分块固定截止、头前/正文中外部 abort、预 abort、redirect 不跟随、状态/无效 JSON 原样闭合交还调用者、超大正文、目标拒绝与连接拒绝。两个明确标记的模型案例分别覆盖正文 end 取消操作 timer后迟到 close，以及 socket.destroyed 但缺 close 仍未知；它们没有冒充实际网络行为。候选不验 A196 业务身份，职责由实际 driver 合同承担。此次未运行候选，也不将其静态覆盖表述为通过。

root 另报告真实 HTTP 合同已 17/17 通过、来源为上述 helper SHA；本审查仅静态查看候选，不独立重复该门禁。
