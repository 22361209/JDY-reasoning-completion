# 执行路径与修复证据

下列路径相对于仓库根，三个工具包前缀为 `tools/a224-document-adapters/{a126,a142,a220}/`。保留的来源基线为 fc391fb0a47e9c2bf6897230c6b2442c1b0dbd5a；真实业务链在该基线中已存在。

| 路径 | 精确代码位置与行为 | 本轮结论 |
| --- | --- | --- |
| approved 入口 | 三包 `scripts/run-approved-document.mjs:17` VM 前置；第 23 行调用真实 native | 缺少 VM 模块能力在 claim、凭据初始化和浏览器导入前拒绝 |
| native 入口 | 三包 `scripts/run-document-native.mjs:7–12`，第 9 行 driver.run / finally cleanup | 业务连接原有；新增前置检查，不替换 driver |
| native driver | 三包 `scripts/document-native-driver.mjs:48–53`，link/evaluate 在 62 行以后 | linkOnly 不 evaluate；真实运行仍需资源/身份准入 |
| A126 业务体 | `a126/candidate/scripts/a126-sales-daily-usability-regression.mjs:880` cleanup、900–902 checkpoint、956 preparedResult | 仅增加 helper import、替换 cleanup 接线，业务体保持 |
| A126 顺序 | `a126/candidate/scripts/helpers/a126-cleanup-order.mjs:16–52` logout→fence；54–70 恢复→身份 CAS | logout 200、body 完成、原会话关闭且 CLOSED/0 后才可写恢复 SQL；checkpoint 新增错误阻断后续删除 |
| A142 接线 | `a142/candidate/scripts/a142-sales-return-regression.mjs:119` 注入 helper；198 closeBrowserClients；2261 logoutSessions；cleanup 2436–2523 的 sessionClosureProven 门禁；preparedResult 位于文件尾 | 关闭客户端前正常注销；20 coverage、业务并发、财务/库存恢复断言保持 |
| A142 顺序 | `a142/candidate/scripts/helpers/a142-session-close.mjs:8–20` logout receipt；24–37 context；40–67 sessions/browser | leaf 会话阶段未知注销不重试、不重新登录，保留失败句柄；最外层 driver 仍会 closeAll 关闭客户端，不能把客户端关闭当成服务端注销证明 |
| A220 业务体 | `a220/candidate/scripts/a220-document-role-regression.mjs:909–916` 原有 logout/close/cleanup，937 preparedResult | 已有正确正常注销链，不重写业务体；保留 28 组角色断言 |
| 共享身份恢复 | 三包 `scripts/document-owned-actors.mjs:5` AUTH_FIELDS；36–37 服务端会话状态校验 | 加入正常 SINGLE_ACTIVE 替换会改变的 last_session_replaced_at；live/scopes 未关闭或类型不明时保留，不试图重开相同 generation |
| 公开登录准备 | A126 `scripts/document-manual-sessions.mjs:26–34`、A142/A220 25–33 | 仅填写指定 username、选账套、取消 remember 并核验；密码与提交仍由用户操作 |
| 隔离路径与来源 | 三包 `scripts/build-document-proposals.mjs:8–11`；A126 21–28 旧 scope authority 摘要及源重新绑定 | 要求显式证据根/隔离仓库根，原档只读；新提案仍 NOT_APPROVED/NOT_READY |

## 产品规则依据（只读）

- `backend/src/main/java/com/jdy/erp/system/security/SessionAuthInterceptor.java:18,45–76`：仅 fence 端点豁免；logout 受请求门限制。423 分支无效化 Redis 会话不能代替正常 logout 清除数据库会话字段。
- 同目录 `RegressionActiveRequestTracker.java:61–62,164–178`：CLOSED 拒绝业务请求，相同 generation 终态不能重开。故原 A126 先关门后 logout 会被阻断。
- 同目录 `CurrentSessionService.java:390–408,563–585`：正常单会话替换会写 last_session_replaced_at；logout 会清数据库 active session。未改产品规则，也未增加 logout 豁免或 generation。
- `frontend/src/modules/system/auth/LoginPage.vue:9,17,24` 与 `useAuthForms.ts:33–34,52–56,188–204`：公开 username/account-set/remember 定位器存在，remember 默认为真且可保存密码。因此工具只取消记住密码，不读取密码、cookie、storage 或提交表单。

## 来源保持

447 个当前产品生产文件与既有 A224 accepted artifact 对应源逐一摘要一致；该结论不适用于 A225 新产品包。产品、迁移、catalog、权限与三份 config 权威文件均未修改。A126 F021 仍 later，F022/F023 为既定 build；未新增报价业务。

A142 财务恢复仍保留五表完整 PostgreSQL JSON 基线、锁内全行 CAS、精确归属及全量一致性；库存三量、完整余额、版本和 canonical EXACT 流水均未削弱。旧 sales.out.audit 文案不能代替 A220 五动作权限矩阵。

`document-native-driver.mjs:52` 最外层 cleanup 先尝试关闭客户端，再检查业务/身份恢复证据；证据不明时拒绝继续销毁 backend/DB 等资源。因此本包没有承诺失败浏览器窗口会无限保留到人工接管。

A142 独立复核关闭项：cleanup 的 sessionClosureProven 必须由真实 closer 成功且 actorHandles 为空取得。该证明控制 drain.clientsClosed、cleanupSchema、cleanupIdentities、businessRestored 和 owner.cleanup。最终注销未知后不删业务/角色/身份/账套、不再次 logout；原 recoverFailureSafeState 位于最终 logout 前，不能将其描述成整个清理无业务写。
