# A223-R3 reset 响应体候选源码审查

结论：STATIC PASS，未发现阻断。审查仅批准下列候选字节的静态范围与合同设计；候选尚未应用，未执行测试，不能记录 16/16 actual PASS，更不能认定 launcher03 timeout 根因已被证明或解决。本代理未读 private，未执行测试/DB/API/浏览器/进程操作，仅写本报告。

## 来源绑定

| 文件 | SHA-256 |
|---|---|
| 当前 frontend/src/services/systemApi.ts | f7d86f955c8ca1c7c28a7489636f51a81b509e13002e504c11a036b538f2ec40 |
| /tmp/a223-r3-systemApi-candidate.ts | 517720a63d0fde9c8b7a925b4b51cea88edf5d7727ec6b951fdacdedf8523f6e |
| 复用基线 scripts/a210-r15-response-body-contract.mjs | 40ca2d53d46ce00d949c091feb8ea5c5a08df22d6a32f2112e21707e517a92ad |
| /tmp/a223-r3-reset-response-body-contract-candidate.mjs | ccb14cac22fbd9ccde30cb7af617082168e8ad10eee32a06399865679ad384b3 |

## 生产差异与兼容性

完整 diff 只有 resetManagedUserPassword 成功分支候选第 655 行新增 await response.text()。原 URL 的 encodeURIComponent(username)、PUT、JSON Content-Type、JSON.stringify({password})、WriteResult shape、非 ok 的 parseErrorMessage、catch 的 status=0/“密码重置失败。”全部原样保持。其他导出、writeManagedUser、认证/会话/业务字段未改；没有 retry、超时延长或新增解析规则。

成功现在在 body 读取完成后返回，body 读取拒绝或同步 throw 落入既有 catch。这是有意的完成边界变化，不意味着服务端发生回滚，也不会因失败自动重复 reset。空 200、空 204、非 JSON 的 2xx 仍兼容，因为读 text 后不解释内容，不要求 JSON 或 body.ok。

## 合同是否能检出旧实现

候选合同第 9–16 行读取实际整个 frontend/src/services/systemApi.ts，使用 TypeScript transpileModule；第 47–59 行在 VM 中执行完整编译结果，只模型化 fetch/response I/O，再调用真实 resetManagedUserPassword(username,password)。没有复制目标函数或替换真实 parseErrorMessage。

第 63–74 行的 deferred 竞争有效：

- 对当前旧实现，text() 不会被调用，started 保持 pending；真实方法在 fetch 后返回，outcome 完成，因此 Promise.race 必为 method-settled，68 行断言拒绝。此为静态控制流推导，没有实际运行旧实现。
- 若错误修成调用 response.text() 但没有 await，started 可以先到，但 setImmediate checkpoint 会让真实方法的已排队完成继续执行，72 行检查 settled=false 将拒绝。
- 正确候选在 body deferred 未释放前方法仍等待；读取恰好一次，释放后才返回。这证明函数 Promise 顺序，不是以猜测延迟比较时钟，也不能替代 Chromium/CDP 的 response.finished 实测。

## 16 个情形与直接断言

第 93–100 行有 8 个明确情形：held JSON body、204 空、200 空、202 非 JSON、成功 headers 后 text 拒绝、成功 headers 后 text 同步 throw、错误 headers 后 text 拒绝、fetch 拒绝。第 101–110 行有 8 个真实 parser 兼容情形：message 优先、detail、reason、error、含空白纯文本、损坏 JSON、未知 JSON 字段、空错误 body fallback。

同步 throw 为第 40 行直接 throw，异步 body fault 为第 41 行 Promise.reject，二者不是重复标签。同一真实 service try/catch 都需返回原失败对象；bodyFaultHit 确保注入实际执行。计数约束 16、deferredBodies=1、bodyRejections=3、fetchRejections=1 与静态清单一致，其中 bodyRejections 聚合包含同步 throw，不能把它描述为 3 次 Promise rejection。

第 77–85 行检查返回形状/内容、仅 1 次 fetch、text 恰好 1 次（fetch 失败为 0）、json 调用为 0、body/fetch 故障实际触发和精确请求字节。username 含空格/中文/斜线/问号，password 含前后空白/引号/中文，覆盖 URL 编码和不 trim/重写密码；预期 JSON 正是 {password}，没有额外字段。跨 VM 对象采用 JSON 比较再做布尔 assert，避免错误输出请求内容。expectedRequest(method) 的多余 method 参数无作用且不改变校验。

## 输出安全与实际验收边界

第 115–127 行只输出 source/contract SHA、固定 activeCase、错误类型、计数、case 名和限制。不会输出 request options、模型 password、response text、error.message/stack 或 assertion actual 值；异步与同步错误文本均为固定模型字符串，未复制到结果。新合同没有外部请求、SQL、服务或浏览器调用。

候选依赖 import.meta.dirname 的上一级为 repo root、../frontend/node_modules 的现有安装，因此正式应用到 scripts 后才按实际路径运行；直接执行 /tmp 候选并不能绑定正确工作区。它读取实际 systemApi.ts，不会自动读取 /tmp 的 TS 候选；实际门禁必须在生产候选原字节应用后绑定输出 sourceSha256=517720a63d0fde9c8b7a925b4b51cea88edf5d7727ec6b951fdacdedf8523f6e，并绑定安装后的合同 SHA。这里只明确当前候选的既有路径约定，不新增门禁或要求重跑旧版。

整个模块 transpile 仍不是项目 typecheck；模型证明仅限实际 service 的等待/返回/错误解析/请求字节/无重试。DB RESET 已提交而原 HTTP 完成缺失的历史事实保持，R1 原实际 FAIL 与其恢复责任不因此消失。后续业务验证仍需原完整 HTTP、精确凭据/代际/角色/账户登录与子父清理证据，不能提前以本静态审查计 PASS、扩大范围或新增 full。
