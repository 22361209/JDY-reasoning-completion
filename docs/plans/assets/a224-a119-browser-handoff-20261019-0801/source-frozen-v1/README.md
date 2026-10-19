# A119 浏览器请求交接与 ADMIN grant 清理覆盖层

此目录是工具修复覆盖层，不是新的真实业务入口。第一次固定浏览器实验保留旧 helper 原文，证明 route.fetch/fulfill 暂存跨整页 reload 时无法取得原 Request 终态；该实验场景失败，不能计作 A119 通过。第二实验使用自有 frontend 代理暂存，并继续独立要求原 Request 的真实终态。

未来 A119 装配必须整体采用本目录的 late-read、transport、diagnostics、native owner、grant validator、public receipt、owned frontend 与 response gate。`a119-proxy-owner.mjs` 导出 `startA119AssemblyProxy`，仅替换原装配的 `startAssemblyProxy` 接线；它没有可执行入口、旧 claim 或恢复策略。调用前仍须完成新任务的精确资源/版本/凭据/权限/运行参数核验。

装配必须将三个 project helper 文件纳入冻结清单，并复制到该次 `sourceRoot/scripts/helpers`。必须让 native owner 和业务 leaf 引用同一个模块实例，使 exact Page 的 WeakMap 绑定相同；不能只复制 leaf 而让 owner 使用另一份 transport/diagnostics 模块。当前 native owner 静态导入同一 stage/project leaf 与 helper，保持这一相对导入关系；sourceRoot 副本仅按原装配用途使用，不另行动态加载第二份 leaf。真实 browser/context、普通登录、权限与必要密码验证保持。

代理接收原浏览器 GET 时只移除工具自己的随机一次性 `__a119_hold` 查询参数。认证随原生浏览器请求正常经过既有同源代理，不读出、导出或复制登录凭据或会话令牌。完整上游响应通过状态码和唯一自有旧单号检查后才进入 READY；账号切换完成并证实目标 session 后才释放。浏览器自然取消可以被观察，但主动清理、缺少事件、代理失败或未知资源关闭均不能代替通过证明。

额外 ADMIN grant 在固定后端中经历创建和全 ADMIN upsert，版本应为 1。修复保留原 actor 所属、session_generation、无活动会话、完整 grant/role 行以及原事务 CAS；不放宽删除范围。旧失败实际发生在哪个 cleanup 断言仍须受限状态证据确认。

真实业务验收、旧资源状态核验和必要清理属于下一独立任务。本包不读取凭据、访问实际 PG/Redis、运行业务或推进 A224 完成数。
