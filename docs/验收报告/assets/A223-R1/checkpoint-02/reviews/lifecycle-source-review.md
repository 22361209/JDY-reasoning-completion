# A223-R1 请求生命周期候选独立源码审查

结论：修后候选静态 PASS，未发现可执行安全阻断。同步 throw 直接反例已补入并窄复核。此结论仅审查 `/tmp/a223-r1-lifecycle-source-candidate/` 的三个候选及相对当前 repo 的 diff；未应用候选、未运行任何合同或实际 A58，不能写作 10 项测试已通过或业务已修复验收。

审查者未调用 DB/API/Docker/进程/浏览器、未读 private 原文、未修改 repo/verification；唯一写入本报告。当前真实 child `a47b73f9bfdf4bdbafd886dac30bb450` 的 FAIL/closureFailed/恢复待办与执行额度保持，候选审查不是重试授权。

## SHA 绑定

| 文件 | 当前 repo SHA-256 | 候选 SHA-256 |
| --- | --- | --- |
| scripts/a58-user-management-regression.mjs | c1d035e1bcc1130a54c9d4028ad3dead4301356c8e250ddda70ad246b47d60ac | 44396b436dd5bafe6aab078e11be34df595a199e4bea42402f236c2c4cc072b6 |
| scripts/helpers/a58-owned-user-fixture.mjs | 23278f335bc5ed416f1b6effa252857de6e5b9f74d3f41ceffd110264145b2f5 | 51cf534ec50867df013c3ff0c6708fc9424d4681f382669b62428f75930ff63d |
| scripts/a58-owned-user-fixture-contract.mjs | 7a7deefa9bd0ba8473465a9e20b8e4208b8c850f9d7ccb635a96653d278fa2ac | 2111ad29eb9dcf3c8e2596daedb360c8d7f238b23db691b8fa9a01f831f8e2cc |

候选 helper 的前 31,071 bytes 与当前整个 helper 字节完全一致；仅末尾追加生命周期方法，候选总32,691 bytes。原 SQL/metadata/full-row CAS、密码校验、adopt/capture/cleanup 与操作 tracker 没有改写。

## 实际接线与安全行为

- A58 候选第 10 行从已有 helper 增加 named export，第 26 行只创建本地 request lifecycle，onUnknownWrite 回调只把原 unknownWrite 置 true。没有新 local module、共享 guard/export 豁免或生产认证改动。
- `observe:82–91` 保留原 `/api/` 边界、origin/写入 allowlist、重复写判定，随后同步 `start(request,event)`。helper `337–342` 把 event 和 completion 入表并 `operations.observe(terminal)`；在 request 回调返回前已有 pending，补上原“request 发出但 response 未到”的空窗。GET/HEAD 也跟踪，没有通过忽略读请求规避断言。
- `response:96–98` 把同一个真实 Playwright Request、status、`() => response.finished()` 交给 helper，没有用自造成功状态；helper `350–363` 对 finished 的完整异步工作另行 `operations.observe`。即使 requestfailed 提前解开 request completion，该已开始的 body task 仍由 operations 独立持有，直到真正完成。
- 同步 `finished()` 抛错、Promise 拒绝、finished 返回 transport error 均落入同一个 try/catch；event.failed/settled 被记录，写请求继续 unknownWrite，finally 终结 request lifecycle。原来对未知写入、HTTP >=400、transport 失败的规则保持。
- `failed:344–348` 对相同 request 重复调用只会在首次 resolve 后找不到 completion；completion 删除/resolve 幂等。failed 标志不被迟到成功 response 清除，unknownWrite 不会被改回 false。事件最终 status 可以补到，但不会冒充成功业务或解除未知写入。
- A58 `settleBodies:101–109` 仍为 `operations.drain(10000)` 加所有 requests settled 的断言；超时/断言仍 closureFailed=true，未终结写请求仍 unknownWrite。没有延长等待、重试、清空 pending 或提前允许身份清理。
- 新请求在现有 drain 等待期间进入 start，将加入原动态 pending 循环；追加 helper 不改 tracker 的原始 Promise 所有权/超时语义。当前实现不声称提前知道尚未发出的未来请求，仍须原 UI/完整 HTTP/阶段终结证据。
- completion resolver 与 Promise 只存在 helper 内部 Map，不进入 requests event 公共投影；新增导出没有 I/O、process、auth 或秘密取数能力。A58 公开输出只增加 `cleanup.closureFailed` 布尔（第304行），原 secret detector、截图 mask、私有安全保全及固定路由映射不变。

## 直接反例覆盖

原5项测试正文保留；新增5组直接导入并调用与 A58 实际接线相同的 `createA58RequestLifecycle`，不是重新模拟一套协调逻辑。按源代码应合计10组，执行结果尚待 root 一次门禁。

1. `contract:44–57`：request 已启动且 response 延迟时 drain 超时、event仍未settled/pending仍在；response 已到但 body 未完成时继续 pending≥2；只有 body 真正结束后 drain 才归零。直接命中本次遗漏的窗口，并保留超时后原操作所有权。
2. `58–67`：无 response 的 requestfailed 对 GET/POST 都可结束；重复 failed 不留下 completion，GET不置unknown、POST保留unknown，failed始终true。
3. `68–77`：response body 仍 pending 时 requestfailed 不得释放该 body；drain仍拒绝，最终晚到成功不清除 failed/unknown。
4. `78–91`：现已同时覆盖 `sync-throw`（finished callback 直接同步 throw）、原 `throw`（Promise.reject）、transport-error 和 HTTP409；写请求都保留unknown，transport/sync/rejection保留failed，最终 pending0。
5. `92–103`：原 body 结束时同步产生第二个 request，正在进行的 drain 不能早退；第二个 request 真正完成后全部 event settled/pending0。

初审发现的唯一测试覆盖缺口是第4组原“throw”只覆盖异步拒绝；root 已在首次执行前添加第85行真实同步 throw 分支。源码本身已有正确 try/await 捕获，此补充使要求的直接反例完备；没有因此要求重复任何已执行门禁。

## 保持的范围与后续证据边界

候选仅改 A58 的 observer 接线/一个安全布尔输出、append 纯 helper、追加直接反例；原 UI 创建/首次登录/拒绝权限/重置/最后登录断言、普通身份 full-row/metadata CAS 与原 secret 规则保持。共享预检/manifest/auth/runner/生产后端不需为该实现放宽。

可以在 root 完成当前残留精确恢复、按任务合同应用候选并冻结来源后，执行新增5+原5的那一次离线合同；本报告没有执行或宣称它已通过。任何之后的真实业务重跑仍受当前包的授权/执行额度约束，不能因为静态 PASS 自动再启动 A58 或 full。实际一次 FAIL、父十项闭合但普通身份未恢复的历史结果保持；恢复和修复分别留证。
