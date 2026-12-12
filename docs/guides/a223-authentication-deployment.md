---
status: current
owner: security
---

# A223 正式认证链与部署边界

代码默认dev-open-api=false；prod或production profile同时误配true会拒绝启动（混合profile也拒绝）。这是源码默认值与启动守卫，不代表现有服务环境变量已改变或服务已部署。开发模式仍受原MVC会话/tenant/权限守卫约束；本开关不授予角色或跳过业务权限。

正式过滤链使用数据库验证的既有CurrentSessionService身份，不另建Spring Security用户、SecurityContext缓存或凭据。登录/退出/密码重置等精确公共写入口复用WriteAccess政策，MVC继续核验注解、回归身份fence、tenant、权限、单据锁和操作员。匿名业务API返回401，低权限身份仍须由真实MVC权限守卫返回403；Spring form/basic/logout均不作为第二套入口。

失败密码计数由数据库单条UPDATE原子递增，避免旧SELECT快照导致并发丢计数。已锁定请求不延长原锁时间；密码hash或sessionGeneration已变化时拒绝旧请求，不污染新身份计数。成功更新还必须复核数据库当前未锁定。

## 仍需部署事实的CSRF/cookie边界

本次不擅自引入全新CSRF token客户端协议。现有csrf.disable保持；当前解析的Spring Session3.5.7 DefaultCookieSerializer默认HttpOnly=true/SameSite=Lax，但实际响应受部署配置影响，Secure还取决于HTTPS与可信代理识别。代码库未见Origin/Referer写请求校验。SameSite=Lax降低部分跨站风险，不能作为完整同源防护，尤其同站不同子域/端口。

正式开放给外部网络前需确认：用户实际访问的协议/域名/端口；反代是否终止TLS、后端直连是否禁止、转发头由谁可信地写入；是否支持跨站客户端/嵌入场景。最小兼容建议为精确允许的浏览器Origin+Referer/Fetch-Metadata写请求检查，并验证Secure/HttpOnly/SameSite的实际Set-Cookie；非浏览器客户端如何认证/传递来源也需明确。不能直接拿后端Host与Vite5173浏览器Origin比较，否则会误拦开发代理；不能信任任意客户端伪造的转发头。本包不根据未知外网/反代事实修改正式参数，不将这些待核项目称为生产安全验收已通过。
