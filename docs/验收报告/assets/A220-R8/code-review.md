# A220-R8 首次独立 diff review

范围：`scripts/helpers/regression-health-request.mjs` 与 `scripts/a196-password-migration-regression.mjs`。只读核对直接相关 guard 网络边界以评估兼容性。未运行测试、HTTP、DB 或进程操作，未改仓库。此报告记录 root 首次落盘实现及审查期间已补的两处修复；不是运行验收。

## 结论

本轮发现 1 项 P1 与 1 项 P2，root 均已在首次审查期间修复，并经指定位置的静态读回确认。当前无未关闭的 actionable finding；真实 close 顺序及 guard 下运行仍待 root 的既定合同证明。此结论不将 root 报告的较早版本本机对照视为最终 helper 全部验收。

## 已修复 P2：正文结束后关闭等待仍被旧操作 timer 判为超时

位置：`scripts/helpers/regression-health-request.mjs:37-40,58,77-80`。

触发顺序：请求在 990 ms 收完正文，`end` 已到且 `incoming.complete` 为真，`startClosing()` 启动单独的 1000 ms close timer；但原 `requestTimer` 仍在 1000 ms 触发，将 `failure` 设为 `A196_R14_HEALTH_REQUEST_TIMEOUT`。若 request/response/socket 在 1010 ms 全部真实 close，`finish(true)` 仍拒绝此响应。A196 将其视为 headers 后失败，置 `healthUncertain`，最终保留已拥有的库。这里操作确实已完成，关闭也在其独立预算内，误报会继续制造本包要修的启动可靠性问题。

已确认当前 `startClosing` 首句为 `clearTimeout(requestTimer); requestTimer = null;`，关闭阶段仍仅保留一次 1000 ms close timer，并要求所有真实 close 才能结算。该修复消除上述操作/关闭计时竞争，同时保留正文未结束时 1 秒超时的旧 fail-closed 行为。

必要边界合同：受控事件顺序中，在操作截止前发出完整 body/end，在操作截止后、关闭截止前才发出最后一个 close；结果应成功且所有 close 已观察。另保留 body 未结束超时及 close 缺失失败，不能用放宽它们代替修复。

## 已修复 P1：信号不能跳过未知关闭标记

首次 diff 中 A196 的 catch 先执行 `if (signalBeingHandled) throw error`，因此 SIGINT/SIGTERM 与 helper 关闭截止同时发生时，`transportClosed:false` 未置 `healthUncertain`；随后 finally 删除 pendingHealth，精确进程停止后清理守卫可能通过。

已确认当前 `scripts/a196-password-migration-regression.mjs:247-253` 在信号分支前执行：

```js
if (error?.transportClosed !== true) healthUncertain = true;
if (signalBeingHandled) throw error;
```

这使“未知关闭 + 信号”保持 sticky fail-closed，消除了本次报告的安全缺口。仍须合同明确覆盖组合场景，不能只分别测试 signal 与 close-unproven。

## 静态确认的边界

- `closed()` 分别要求 request、已出现 response、已分配 socket 的真实 close；并不把 `destroy()` 或 `destroyed` 当证明。正常返回还要求正文 `end` 和 `response.complete`。
- 使用独立连接 `agent:false`、GET、固定 loopback health 路径，无重定向跟随；目标 URL 禁 credentials、query、hash。当前 A196 origin 来自原有 reserveHttpPort，原标准端口拒绝保持。helper 自身不检查 8080/5173，当前调用路径仍受 reserveHttpPort 约束。
- 本地 deadline 只有在触发时尚未出现 response 才标记 pre-headers；只有 `transportClosed:true` 才能携带该重试标记。未知关闭不具备重试资格。
- 正文 error/aborted/缺 end/incomplete、64 KiB 超限、headers 后超时仍失败；A196 除信号下已证明完整关闭的中断之外，维持旧 healthUncertain 保留策略。非 200 与 JSON 语法失败也维持旧保留策略；错误 identity 仍失败，且沿用旧“身份失败但可在其他证据闭合后清理”的语义。
- `pendingHealth` 在 bounded helper 拒绝后删除本身不是新的安全缺口：当前 catch 已先对任何非 `transportClosed:true` 结果设置 sticky `healthUncertain`，cleanupPrerequisites 和最终 cleanup 均继续拒绝。该策略不提供 pending 数量的未关闭资源清单，但未知标记足以阻断删除，不能称为真实已关闭。
- `waitForHealth` 在 await 之后重新 ensureRunning，覆盖最后一个 close 与信号竞争时误设 healthy 的情况。onSignal 仍同步置失败并取消当前 controller；500 ms retry sleep 未立即中断，但下一轮检查不会再启动 HTTP，属于有限响应延迟，未发现由此导致 PASS/清理越权。
- 首次审查范围内最后一次生产改动已读回：`waitForHealth:270-281` 同时保留最多 240 次及 `Date.now() + 360_000` 总截止。循环开始前核截止，await 后先核信号再核截止，跨截止返回的响应不能设 healthy，500 ms sleep 裁到剩余时间。已在截止前开始的最后一个 helper 仍须执行其操作/关闭预算，因此启动接受截止为 360 秒，安全收束可能随后结束；未以跳过真实关闭来强求墙钟立即返回。该改动未发现新增静态缺口，总截止/跨截止健康响应仍须由既定合同验证。
- 新 helper 已加入 `captureSourceIdentity()`，其字节摘要参与 source manifest 和启动 fingerprint；第二次启动前原 source 再核对保持。A210-R14 的 helper 来源绑定及模型调整属于 root 后续合同工作，此审查未把它视为已验证。
- helper 只有 node:http 依赖，无 auth 的环境 marker 消费、浏览器或 guard 导入副作用。guard `installNetworkBoundary` 接受首参数标准 URL、普通 options，拒绝 Unix socket/custom transport；本实现的 URL、`agent:false`、固定 headers 没有绕过 guard。guard 使用 syncBuiltinESMExports，同步命名导入到受控 http.request。以上是静态兼容核对，不能替代标准 selected runner 下的真实验证。

## 验收中必须保留的直接负路径

1. 完整健康响应及三个实际 close；首次未收到 headers 的 timeout/refusal 关闭后才能重试。
2. body-timeout、截断、非 200、坏 JSON、错 run fingerprint 均不能 PASS，旧保留/清理分类保持。
3. signal + close-unproven 组合必须 healthUncertain=true、cleanup=false、无删除。
4. request close 已到但 response/socket close 缺失仍 fail-closed；destroy 不能代替 close。
5. 本次 P2 的 body-end 之后延迟 close 场景与缺 close 场景分开验证。
6. 总截止前才可开始新探针；最后一个合法健康响应若在总截止后返回仍失败；最终探针缺关闭仍置未知，不因总截止放行清理。
7. 原 OID/owner/marker、维护实例、session/Redis 归属、真实进程关闭守卫保持，不能因 HTTP 修复放宽。

## 首次审查最终源码 SHA-256

- `scripts/a196-password-migration-regression.mjs`: `443f8c39c5df8e6a0e81655b9941b14993069049ea3ae7c6acc901dd48179da0`
- `scripts/helpers/regression-health-request.mjs`: `99475895e77957e701b78b73ffc95cdc51a2d3f8657bbcd7b42ecb5d2cb8c5ec`

以上摘要在已确认 waitForHealth 总截止修改后只读取得；报告中的“没有绝对截止”旧限制已替换为当前 360 秒接受截止与关闭收束区别。未重新执行其他审查或测试。
