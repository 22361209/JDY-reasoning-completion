# A223-R3 reset 成功响应体最小依赖设计审查

结论：可以形成独立、窄范围的 R3 依赖：仅在 resetManagedUserPassword 的成功分支返回前增加 await response.text()，并建立针对该真实导出的离线直接合同。此处为静态设计认可，R3 尚未激活/实施/验收；未执行任何测试、DB/API、浏览器或进程操作，未读取 private，未修改 repo。原 A58 RESET 已提交/UI 成功而 response.finished 未完成的具体原因尚未证明；不能声称此修改必然解决 launcher03。

## 已核来源与最小源码范围

已完整阅读 frontend/src/services/systemApi.ts 共 886 行，以及 scripts/a210-r15-response-body-contract.mjs 共 131 行。

- systemApi.ts SHA-256：f7d86f955c8ca1c7c28a7489636f51a81b509e13002e504c11a036b538f2ec40。
- 既有 A210-R15 合同 SHA-256：40ca2d53d46ce00d949c091feb8ea5c5a08df22d6a32f2112e21707e517a92ad。

systemApi.ts:644–659 的 resetManagedUserPassword 当前在非 ok 分支 await response.text 并用真实 parseErrorMessage（733–744）；成功分支 655 直接返回 WriteResult，未读取 body。只在该行之前加入 await response.text()，保持原 try/catch 范围，既不使用 text 内容，也不改为 JSON 解析。

此约定已存在于同模块 logoutSystemUser:519–527 和 changeSystemPassword:529–547。无需修改 WriteResult:250–254、parseErrorMessage、writeManagedUser:716–731、认证/会话、密码政策、UI 提示或请求围栏。create/update/unlock 等通过 writeManagedUser 读取 JSON 的其他函数不属于本次变更。也不增加共享请求抽象、manifest 或 standard runner 条目。

请求仍须逐字保持同一 URL 编码、PUT、Content-Type 和 JSON.stringify({ password })，参数不 trim、不重写、不重复提交。catch 保持 { ok:false,status:0,message:"密码重置失败。" }；成功保持 { ok:true,status:response.status,message:"" }。

## 可直接复用的合同结构

A210-R15:9–17 读取并 transpile 整个实际 TypeScript 模块；30–88 的 scenario 仅模型化 fetch 和 response.text/json，57 在独立 vm 中运行真实模块。私有 parseErrorMessage 仍由真实源码执行。延迟 body 的 started/outcome 竞争及 setImmediate checkpoint 证明方法未在 held body 完成前返回；不是比较源码字符串或复制目标函数。该结构适合原样复用。

最窄组织方式为新增一个仅调用实际 exports.resetManagedUserPassword(username,password) 的 R3 直接合同，复用上述 harness 结构，保留 A210-R15 原 25 例与历史来源。无需为复用引入新公共测试库，也无需顺带重测或改变旧两函数。若负责人选择扩展现有脚本，应保持旧 25 例及其返回约定，并显式追加新函数参数/预期请求/新失败文案，不能只把 method 名加入现有循环：现有 :22–24 与 :59 分支仅适配 logout/change，直接加名会遗漏 reset 参数并验证错 URL。

新增模型输入用明确的非真实 username/password，username 包含空格、Unicode、斜线或问号以验证 encodeURIComponent；password 含前后空白、Unicode、引号等，按原 JSON.stringify({password}) 比对。输出仅布尔结果与 case 名，不打印这些请求字段。请求比对应沿用原 :85 的布尔 assert，不让 deepEqual 错误泄漏 payload。

建议新合同为 15 个精确情形，直接复用原 changeSystemPassword 的 7+8 矩阵并改成 reset：

| 情形 | 必须保持的结果 |
|---|---|
| 200 headers，body 延迟，最终 JSON 文本 {"ok":true} | body 未放行前 promise 未完成；text 恰好一次；释放后成功 |
| 204 空 body | 成功且 status=204，不强制 JSON |
| 200 空 body | 成功且 message 为空 |
| 202 非 JSON body | 成功且 status=202，不强制 JSON |
| 成功 headers 后 text 拒绝 | 落入原 status=0/密码重置失败，不返回成功、不重试 |
| 非成功 headers 后 text 拒绝 | 同一 catch fallback，保持现状 |
| fetch 拒绝 | 同一 catch fallback，text 不调用、不重试 |
| 400 JSON 同时有 message/detail/reason/error | message 优先 |
| 409 仅 detail | detail 保持 |
| 403 仅 reason | reason 保持 |
| 500 仅 error | error 保持 |
| 422 普通文本 | 原字符串包括空白保持 |
| 502 损坏 JSON | 原文本保持 |
| 503 未知 JSON 字段 | 原文本保持 |
| 401 空错误 body | 保留该 HTTP status，message 为密码重置失败。 |

每例核实际导出存在、仅 1 次 fetch、请求目标/选项/密码字节不变、无 retry、jsonCalls=0；非 fetch 拒绝时 textCalls=1，fetch 拒绝时 0。模型 body/fetch 故障须确认真正触发。15 个结果均输出源 SHA、合同 SHA、编译器版本、固定 case 清单/聚合计数；catch 仅输出固定失败类型和 activeCase，不输出 response text、request、payload 或原错误堆栈。这些是待执行合同设计，当前没有任何 15/15 运行结果。

## 兼容性与真实验证边界

- 唯一有意行为变化是成功现在等到 body 读取完成。UI 后续刷新/成功提示相应推迟；body 失败进入既有失败返回，即使服务器可能已经提交。没有自动重试，这是必须保留的写入安全边界，不应把“客户端未完整收到”改称“服务器回滚”。
- await text 不解释返回内容，因此空 200/204、非 JSON 2xx 都保留兼容；即便 2xx 文本包含业务字段，仍按原 HTTP ok 语义处理，不新增 body.ok 判定。
- 如果 body 永远不结束，这个函数本身仍没有新增超时/重试；直接合同用手动 deferred 证明顺序，不能假装覆盖真实 Chromium/CDP 或服务器超时。A58 原 10 秒完整响应观察和未完成拒绝条件继续由 R1 保持，不应借 R3 改动。
- wholemodule transpile/VM 直接合同只证明实际 service 方法的 Promise 顺序、请求字节和返回/错误解析兼容；它不是前端项目 typecheck，也不是 DB/Redis/登录、UI、请求围栏或 browser response.finished 实测。
- 后续若按独立 R3 包做真实 targeted，必须仍取得精确 reset 完整 HTTP 200、安全 headers/finished 区分、generation 增长、重置后身份/角色/账户登录与子父清理，而不是将 toast 或 DB 已提交单独算通过。原 launcher03 actual FAIL 和 unknownWrite 必须保留；本文不增加 full，不批准未审 wrapper，也不把因果假设写成结论。
