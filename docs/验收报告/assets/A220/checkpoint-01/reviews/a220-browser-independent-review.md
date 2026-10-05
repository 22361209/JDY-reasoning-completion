# A220 真实岗位脚本独立静态审查

状态：**存在 3 项 P2，修正后再窄复核；尚未运行浏览器。**

审查输入：`scripts/a220-document-role-regression.mjs`，SHA-256 `c771dccd73b9cb28a45c4449a6ace0a6058e2889fe66deb50160ee79faf2ae5c`，766 行。已核本地文件哈希。范围仅该脚本及解释断言/收尾所必需的直接源码；没有运行测试、API、数据库、Docker、服务、浏览器或 Git，没有修改仓库。

## 阻断项

1. **P2：销售 RD 成功删除会被释放锁断言误判为清理失败。** `releaseLocks` 第 626 行要求锁的 header 仍在 `fixture.expected`，而第 563–565 行正常 DELETE 后，`confirmDocumentWrite` 第 280 行已经验证并采纳该 header 消失。`SalesOrderController.java:54–58` 的删除入口没有调用 `releaseIfOwned`，`BillLifecycleService.java:165–200` 只删除 header/line；表单 `useDocumentModule.ts:843–845` 清空表单，并未关闭 App tab。浏览器 context.close 也不是 Vue 的 tab 关闭回调。因此实际 RD DELETE 后仍可存在本人锁，第 615→376–377→626 行会拒绝释放，最终 cleanup 再次失败并保留 fixture。最小修复是保留该已确认删除单据的原 UUID/单号、真实 DELETE 成功 receipt，允许其作为精确锁归属证据；仍要求原本人、真实 acquire receipt 和正常 release API，不能直接放宽为任意缺 header 的锁。

2. **P2：RC 编辑成功缺少新字段值的持久化断言。** 第 548–550 行填入固定新备注并点击保存；第 274–304 行只核当前单据状态、其他行不变、数量/流水副作用，未核请求中的 remark 或该单据落库 remark。若 UI 或请求构造遗漏用户编辑值，返回 201 且保持旧值仍可通过。需以固定独立预期核真实 request.body.remark 和同 UUID 的 DB remark，最好再回读表单值；不需要新增业务能力。

3. **P2：来源投影页面验收缺少真实选中消费与完整源输出拒绝。** 第 520–529 行只核 selector 有任务号、preview 返回 200、弹窗出现后取消；没有选择任务并确认，不能证明目标 RC 无源 R 时实际完成选源回填。第 525 行 selector/export.csv 本就不支持，403 不能代验完整源单 CSV/打印的读权限。应在同一 production RC 场景点击真实选择控件并确认，以固定任务/商品/来源行号/数量验证表单回填，断言零业务写；另外直接验证 `/api/documents/production-task/{billNo}/export.csv`、`print.html` 无源 R 时 403。源投影字段/过滤/排序穷举仍由另有覆盖承担，不扩成所有来源路由浏览器测试。

以上三项已分别发送 root 与脚本作者。作者只读确认了第 2、3 项；现有 DRAFT 作废能力已经核实，**不构成问题**：`useDocumentModule.ts:252` 与 `BillLifecycleService.java:505–551` 均支持这三类已有草稿作废。

## 已成立的静态事实

- 角色集合第 26 行独立定义 R/RC/RA/RV/RD/EMPTY，四域第 28–31 行固定为销售订单、采购订单、其他入库、生产领料；第 581–617 行另加自有 ADMIN，对第 741 行固定 28 对集合断言。不是从产品权限 helper 生成正确答案。非销售 D 使用已有 void，没有新增 DELETE 能力。
- 角色创建/赋权走实际系统 API；EMPTY 通过真实权限页创建，第 346–349 行核全空；RA 每域通过真实矩阵只勾 R+A，第 362–369 行核恰好两项及无 C/V/D。第 591–597 行创建本 run 身份，真实登录并核完整 session 权限集合、角色码、tenant UUID。没有替换权限或 HTTP 返回。
- 第 407–434 行对合法草稿/已审核单据发实际禁止写请求，核 403，独立核业务/来源/库存/编号表不变，并逐条对准 SECURITY/WRITE_DENIED 路由模板、actor、tenant、原因和服务端时间区间；与 `OperationLogFailureService.java:65–89,127–138` 契约相符。
- 第 435–457 行调用真实挂载 setup 中的 handler，核表单状态及 DB 不变、零写请求；第 459–468 行核真实按钮及备注控件能力。RA 第 554–556 行点击审核并排除先保存，RV/RD 为真实确认框操作，后续 DB/库存/来源数量断言没有以按钮状态代替业务结果。
- 第 478–515 行读矩阵使用真实 list/detail/CSV/HTML；浏览器直接访问真实已有 API URL，未虚构前端 URL。列表导出使用实际 download；整单 CSV 如无实际下载记录 A220-OUT-01，使最终 ok=false；打印要求 HTTP 200、PDF 签名、真实 blob popup。截图和 DOM 是实际页面产物，但本次静态审查没有图片，不能预先判视觉通过。
- 第 534–543 行实际服务器撤销本 run 角色，再通过 focus 触发真实 session 刷新，检查权限数组清空、保留的旧 handler 零写请求、App 直接入口不发详情请求。该浏览器场景不替代另有 Vue 同 tick ABA 合同。
- 第 125–193 行写入前持久化 intent，网络/5xx/非 JSON 写结果进入 unknown；浏览器写请求终结与 body promise 均纳入 drain，body 错误仍留在 browserRequests 并可在 drain 再抛出。API 30 秒、drain 30 秒和 page 默认 20 秒等待有明确期限，但同步 SQL、browser/context.close 等并非全脚本统一有界，不能声称整体有严格墙钟上限。
- 第 711–722 行仅在 clients/fence 收束、无 unknown/恢复证据失败、完整行/拓扑/引用检查满足后删除本 run 业务和身份，再删除角色/schema；异常保留恢复证据。第 743–757 行 `failure ||= error` 保留首个失败。原 sourcePins 与最终哈希复查、独立 run 目录 result.json 使用 wx；兼容结果另写通用路径。

## 初始 schema 与清理证据边界

- 第 106–120 行 schema OID 是 text，与 `regression-owned-account-set-fixture.mjs:210–212` 的 facts.schemaOid 类型一致；本轮使用表均具有 id。新 tenant 的 LIKE/约束同步没有复制 V69 的用户 trigger，不能仅因 public 存在该 trigger 就断言本轮 validateMetadata 必失败。未访问真实 catalog，不把源码判断称为当前运行时拓扑证明。
- 平台角色管理使用 `RolePermissionController.java:119,166` 的 logPlatform，因此角色新建/改权不直接污染 fixture 业务日志快照；其公共日志应由自有 actor 清理，最终第 755 行精确核公共日志基线。root 独立负责角色删除 SQL CAS/引用及 preflight 接入，本报告不重复授予能力。
- `seedMasters` 第 251–257 行省略 system_no；V67:56–58 的默认值引用共享 md_*_system_no_seq，V98 的 LIKE/默认表达式同步未重绑为 tenant 序列。当前保护比较证明指定表行/角色/目录，不覆盖 PostgreSQL sequence 值；既有创建账套默认仓库/车间也会使用同类序列。已提醒 root，可给本脚本 4 条主数据显式固定自有 system_no，避免此新 seed 额外消耗共享序列；不能为收尾倒拨共享 sequence。此处记录证明边界，未把既有 provisioner 行为混作本次新增产品缺陷。
- 初始创建若尚未获得 controller/account 的失败，cleanup 仍会尝试后续阶段并将首个失败留在主结果；未证明的账户/角色不应强制采纳或删除。未知写入/持久化失败、真实失败诊断与清理失败分支尚未执行，本报告不声称其运行验收通过。

结论只针对本次静态输入；HTTP 补验 14/14 PASS 与此前 5 个承接结果不代替本脚本的真实四域页面验收，A219 原 full 状态不变。

## 最终窄复核（首轮记录保留）

最终状态：**静态 PASS，3 项 P2 已关闭，支持 root 启动已冻结的 28 组标准 targeted。** 本次未执行任何测试/服务/浏览器，不能把静态关闭记为真实岗位通过。

最终输入：`scripts/a220-document-role-regression.mjs`，SHA-256 `198af1d6de4fc79206c1634e2e619d3dd53da538899765628607fb031fe158de`。只复核上述修复及其直接影响，没有重新扩展首轮范围。

1. 删除锁关闭：第 283–289 行保存完整旧 DRAFT header、真实 DELETE method/path/status/id/billNo/actor，完成业务删除与副作用验证后第 313 行才置 confirmed。第 671–678 行只为同 documentType、单号、本人 actor 的 confirmed proof 接受缺 header 的锁，并反查实际 browser DELETE receipt；原 acquire receipt、holder、有效期、本人 release API 和快照校验仍在第 680–687 行。没有改成任意缺 header 即可释放。
2. RC 编辑关闭：第 592 行将真实请求 remark 与固定 `${run}-RC-saved` 比较；第 294 行核同单据持久化 remark 等于提交值；第 594–595 行等待保存完成后核真实备注控件仍为固定新值。生产领料选源产生零单价时，第 585–591 行操作既有实际零值确认框再保存，不绕开页面流程。
3. 来源消费关闭：第 549–565 行先断言来源 required=20/issued=1，再点击实际 checkbox、确认，观察真实 preview GET 200、单行 qty=19，等待弹窗关闭；实际 DOM 和挂载 form 同时核来源任务、商品、仓库 CK-001、来源行号 1、数量 19 及产成品，并核零业务写和 DB 快照不变。第 536–537、566–568 行继续独立核 task 整单详情/list 403 与 App 无详情请求。

**对首轮第 3 项的一部分建议作事实纠正：** 我此前建议 production-task 整单 CSV/HTML 返回 403，忽略了该类型从未属于通用输出支持集合。实际 `backend/src/main/java/com/jdy/erp/reports/api/DocumentOutputController.java:284–285,305–322` 在 READ 判断前解析类型，未知 production-task 返回 400“暂不支持该单据输出”；不能为了测试新增输出能力。末版第 538–543 行正确断言两条既有 URL 的 400 和精确 reason，并明确仅证明 unsupported 能力边界；第 545 行 selector CSV 的固定 403 也单独陈述，不充当完整源单 READ 证据。这部分原建议由本段取代，原审查记录保留可追溯。

附带已授权 system_no 窄修：第 236–239、253–265 行为新空 tenant 的两产品固定 1/2、客户/供应商各固定 1，显式 INSERT 并校验返回行；保持原空表/引用/CAS 检查，只避免这四条 seed 消耗共享默认序列，不宣称既有账套创建流程实现全部序列恢复。

此次窄复核未发现修复引入的新 P1/P2。真实截图、28 组运行结果、未知写入和清理失败分支仍按各自实际证据判断；已登记 A220-OUT-01 不因本次静态 PASS 消失。
