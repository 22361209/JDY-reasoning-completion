# A224 文档适配器检查与修复

本包只修改新隔离副本内 A126/A142/A220 的测试工具和离线合同，未修改 ERP 产品规则、迁移、权限或原工作树。**真实业务执行链早已存在，旧“正式 runDocumentPlan 是 stub”判断撤回**，见 [ERRATUM](ERRATUM.md)。CURRENT-14 仍是 14 项 / 6 批未真实验收；本次不增加 PASS。

## 范围与实现

- A126 在关闭终态请求门前，用原观察到的会话正常 logout；响应完成、服务端 session=false、请求门 CLOSED/0 后才允许恢复业务并清身份。落盘失败也阻断后续删除。
- A142 关闭 UI context/browser 前先正常注销所有绑定会话，避免仅关客户端留下数据库 active session。独立 review 发现外层 cleanup 仍可能越过未知注销，已补 sessionClosureProven 门禁，未知后拒绝业务/身份/账套删除与重复 logout。既有恢复步骤发生在最终 logout 之前，不能声称整个 cleanup 都没有业务写。
- 三包身份 CAS 纳入产品正常单会话替换会变动的 last_session_replaced_at，保留其余完整行/归属/会话 guard。CLOSED 后会话仍活跃或不明时明确保留，不再要求必然失败的重开门/重登。
- 三包公开登录页预填准确用户名、账套，并取消 remember；不触碰密码或提交。VM 能力不足在 initializer/claim/entropy 前拒绝。隔离构建使用明确根目录，旧证据只读，审批模板仍未批准。
- A220 原业务循环和 28 组角色测试未改；A126 十组业务、A142 20 coverage 和财务/库存断言保持。精确文件/行号见 [执行路径](EXECUTION-PATHS.md)。

## 离线验证与保留的失败

| 批次 | 结果 | 证据与边界 |
| --- | --- | --- |
| 共享公开登录/身份 CAS | stage1 22/27；模型用户名大小写修正后 stage2 27/27 | 真实 helper + 内存页面/SQL；原失败日志保留，不放宽用户名规则 |
| A126 清理顺序 | stage1 18/18；真实 checkpoint 回调补丁后仅新 2/2 | 共 20 个不同合同，不宣称同一最终命令 20/20；不执行业务叶子 |
| A142 会话关闭 | stage1 1/7；模型控件接口补齐后 stage2 7/7；防未知重试更新后 stage3 7/7 | 页面/HTTP/fence 为内存模型；stage4 新增真实 cleanup 接线 4/4，共 11 个不同合同 |
| 实际入口加载 | 19/19 | 3 个真实业务 leaf 仅 linkOnly，3 个摘要漂移拒绝，真实 wrapper + synthetic driver 四分支，VM 缺失拒绝；无业务求值 |

原日志位于同目录 `evidence/`。这些是工具合同，不是 A126/A142/A220 的真实端到端结果。源保护检查确认原项目 6,343 文件、44 个旧适配器文件均无字节变化；原 HEAD/status 相同；447 产品源与 accepted A224 构建来源一致。未采集原 index 字节基线，不宣称 index 字节一致。

## 人工与真实验证

成功路径静态计数分别为 A126 2 次登录 + 5 次确认、A142 11 次登录 + 1 次 VOID、A220 34 次登录 + 3 次 VOID。身份数 2/5/8 不等于登录次数。不能承诺只输入一次密码或绝无后续人工操作。资源、权限、浏览器、真实 SQL/CAS 和清理均未新验，具体条件见 [真实验证要求](HUMAN-AND-REAL-REQUIREMENTS.md)。

## 交付与预算

隔离路径 `/private/tmp/jdy-a224-document-adapters-20261018-1333/repository`，分支 `a224/document-adapters-20261018`。原 HEAD 05f87f6f，隔离来源快照 fc391fb0；本轮实现 diff 以该快照为基准，不能把继承的 A224 未提交内容当成本包修改。

开始 2026-10-18 13:32:54 UTC，最终耗时、commit、恢复检查与归档 SHA 清单由交付回执记录。墙钟不限；Goal 15,000,000，实际使用量不可观测；本地提交上限 10，交付计划使用 2 次（来源快照 1 + 实现 1，实际 commit 见回执）；并发子代理峰值 3、累计 3，均 Astra ultra 无历史；full 0/0。无 push、合并、部署、真实业务/HTTP/浏览器/DB/Redis/容器、账号或凭据创建。

新运行提案只冻结来源，不启动 initializer。恢复仓库后，旧提案的绝对路径绑定会失效，必须以新仓库根及原证据根重新生成并重新审查；不能复制审批或 one-run claim。外部 accepted 构建、浏览器/JDK 和历史 scope authority 文件仍是明确依赖，不宣称这份源码包是脱离本机证据目录的可执行环境。

最终独立 review 已关闭 A142 P2，所有受审 diff 无开放 P1/P2。累计 77 个不同离线合同通过（27 + 20 + 11 + 19）；不重复累计 stage 重跑。三包只生成 NOT_APPROVED / NOT_READY 文件提案，分别绑定 1,490 / 1,488 / 1,492 输入；去重后的 1,530 个文件全部摘要一致，运行目录和审批 claim 目录均未创建。恢复验证及最终 commit 见归档根 DELIVERY-RECEIPT.json。源码与公开提案只适用于明确的 A224 构建来源，不将 A225 产物混用。
