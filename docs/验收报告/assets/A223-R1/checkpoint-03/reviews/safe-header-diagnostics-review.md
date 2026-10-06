# A223-R1 安全 headers 诊断候选窄审

结论：STATIC PASS，无阻断。仅适用于下列候选字节相对当前 A58 的诊断增量，不代表候选已应用、语法/合同已执行、A58 业务已通过或新运行已获批准。R1 原 actual FAIL、unknownWrite/cleanup=false 与待精确恢复状态保持；没有引入 R3 前端修改或新增 full。

- 当前 scripts/a58-user-management-regression.mjs SHA-256：44396b436dd5bafe6aab078e11be34df595a199e4bea42402f236c2c4cc072b6。
- 候选 /tmp/a223-r1-safe-header-diagnostics-candidate.mjs SHA-256：b2d545cdb828f8b1cc2f5efe48a3343f0eac5edf4ddf644f83c130c2958bbc02。
- 审查只读以上两文件的实际 diff 和直接消费者；未执行候选/测试/API/DB/浏览器/进程操作，未读 private，唯一写入本报告。

## 实际增量与安全判断

1. 候选 93–101：requestfailed 先记录 requestFailureObserved=true，仍调用原 requestLifecycles.failed；response 先记录 responseHeadersObserved=true/headerStatus=response.status()，仍调用同一个 lifecycle.response 与原 response.finished operation。既没有把 headers 当作完成，也没有清空 unknownWrite、替代原 promise 或绕过 drain。公共布尔可区分“看到了 requestfailed 事件”和 lifecycle 的一般 failed，但没有时间戳，仍不能据此断言事件发生在 browser.close 之前。
2. 候选 114–133：receipt 先建立既有安全 event，settled 初值 false，提前加入 result.responses，并 durable 保存 headers-observed；event 内容仍仅固定 kind/phase/method、数字 status、目标/用户名/密码/角色匹配布尔，没有 body、header 内容、URI 或 credential 原值。先 push 使等待失败后仍能保留 headers 与匹配事实。
3. 原 bounded(response.finished(), ...) 调用及默认 10000ms 保留，原完整 HTTP 200 与所有精确匹配 check 保留。新增 completion 只赋固定枚举 complete、transport-error、observation-deadline、transport-failure；没有序列化 exception/message/stack。返回 transport error 时 settled=false、原 check 仍拒绝；抛错/期限失败时持久化安全 event 后抛回原 error，业务不会继续。
4. 提前 push 的安全性必须结合消费者：当前 expectedState():169–176 的 reset 计数要求 kind=reset、event.settled=true 且 status=200；因此 headers 阶段 false 不会被视为成功 reset。创建的 fixture.adoptCreation 仍位于 receipt 成功 check 返回且 settleBodies 通过之后（当前 225–227），不会凭 headers 提前取得创建 ownership。重置后的 capture/代际与最终登录断言未变。
5. 候选 281 的 observationDeadline 只由固定 error.code 相等比较派生布尔。315–318 的公共请求映射仅新增两个 observed 布尔及 headerStatus 数字/null；固定路由映射与原 secret detector 发布检查均未变。新增字段无 raw error/body/headers/URI/密码/token/cookie。
6. SQL、owned fixture/CAS、密码规则、业务 UI 操作、重试、helper imports 和最终安全条件无 diff。原 request ownership 在 response callback 已登记完整 finished operation；receipt 新增私有写入期间不会使该原操作失去追踪。persist 失败仍设置 privateFailure 并抛错，finally 对普通身份精确清理及 creator 清理的拒绝条件保持，未因诊断失败放行。

## 明确保留的诊断限制

- headerStatus 是已收到响应头的状态；requests.status 仍是原 lifecycle 在 finished 成功后的状态。responses.status 即使为 200，也必须结合 settled/completion 判断，不能把提前保存的 event 计为完整成功。
- requestFailureObserved 只证明该事件被观察到，不提供来源时间和与 browser.close 的先后关系；本增量不承诺解决全部时序取证。
- 新增 headers-observed 私有持久化发生在启动 receipt 的 bounded 等待之前，因此 10 秒仍是原 finished 观察的期限，不是包含这次文件写入的整个 receipt 墙钟上限。lifecycle 原操作已被持有；未发现由此放宽 HTTP 成功条件。
- 若 completion-failed 的私有写入也失败，其固定持久化错误可能遮蔽顶层 error.code，使 failure.observationDeadline=false；event.completion 与此前 closureFailed/新 privateFailure 仍保留并阻止安全清理。这是组合故障下的诊断限制，当前没有安全放宽，不要求为它扩大改动。

本次只批准该诊断增量的静态安全性。后续已有门禁若覆盖此增量，应按 headers-only/finished 成功/期限失败/返回 transport error/抛错/私有写入失败分别保持 settled 与 fail-closed 语义；本报告没有执行或另开门禁。前端成功响应 body 消费问题仍属于尚未激活的 R3 具体候选与真实验证，不能从此增量推断其因果已确定。
