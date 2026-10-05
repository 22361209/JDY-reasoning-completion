# A218 浏览器专项独立只读审查

审查结论：**当前审查范围未发现阻断项，可交由 root 通过标准入口统一运行。** 这是脚本源码审查结论，不是业务通过、清理完成或浏览器验收通过。未运行脚本、构建、门禁、服务、浏览器或数据库；未改项目文件，也未重新审查本人实现的前端业务代码。

审查日期：2026-10-05。审查对象 `scripts/a218-task-net-material-demand-regression.mjs`，SHA256：`200897d176127191b24bd618ec33ccb1a62a43a715ceefc983dc7d4475223e6b`。适用当前 docs/12 A218 冻结合同；若脚本后续改变，需要按变化重看适用性。

## 真实业务与验收覆盖

- 主流程（851–903）只在一个 run-owned 账套构造两个受控物料、真实期初原料 10、一份已审核 BOM 和三个独立任务。前两任务各 5，通过真实领料草稿/审核分别领完；真实退料 2、反审核、再次退料 2，再由第三个数量 2 的真实任务领走该库存。没有用 SQL 直接修改库存、快照已领数或伪造齐套 API 业务响应。
- `queryFacts`（700–721）把每个真实状态的五个数量、稳定 groupId、task/source 数、状态与来源快照逐页绑定；用第一个任务号搜索时仍断言完整汇总不缩小。来源 detail 精确 groupId 等于筛选，逐页 1 条、不同 snapshot UUID、不越页漏/重，越界页空且 total 保留。来源不允许带 availableQty/shortageQty。
- 页面（browserSetup/assertPageFacts/refreshPage/sourceDialog，719–785）读取真实页面和同 run HTTP 回执，检查默认 TASK、五个可见数量、零需求行保留、只看缺料及取消、退料后的刷新、来源分页和来源数量。定位与实际产品约定一致：`kit-mode-task/plan`、`kit-analysis-scope`、`kit-quantity-*`、`kit-demand-sources-*`、`list-empty-state/list-error-state`。菜单 hover 与 App 现有 `mouseenter=selectModule` 匹配；来源列断言使用“行号”，与当前“用料行号”一致。
- 显式 PLAN 和缺省 PLAN 比较只证明当前无计划账套中两者都为空、不混入独立 TASK。旧 PLAN 两型号各 8、仓 10、缺 6 的兼容正例仍必须由既定 A197 + PLAN 后端集成承担，脚本并未冒称已覆盖该正例。
- `capture` 将 PNG、DOM、捕获时间、hash、实际图片宽高、当前 quantityState/groupId/sourceRowId 绑定。源码设定预期四张截图仅是断言目标；没有把文件创建预期当成已经通过。

## 所有实际写入及 expected 提升

- API 写入统一经 `api`（122–141）：先持久化 INTENT，再发请求，原始响应文本/状态/解析结果成为 RECEIPT 并持久化后才断言成功。传输不明、写入 5xx 或解析失败置 unknown，失败时不会继续删业务数据。
- 独立账套创建、初始化和启用经过 owned fixture 的创建证明、生命周期 INTENT 与 `recordAccountLifecycle`。后者绑定 actor/route/request 的 expectedAccountSetId、完整注册行允许字段差异、版本递增和审核日志；未确认 lifecycle intent 会使 drain 的 ownership recheck 拒绝继续。
- 两个 md_product 是唯一直接 SQL 业务种子（约 460–479），计划 UUID/编码/名称先持久化；只在自己的新 schema 和空 md_product 下插入，返回完整实际行形成 SQL RECEIPT，再进行完整快照/变化表/数量/关键字段验证。期初、BOM、任务、领料、退料全部走真实 API。
- 每次后续写入都先 `observe` 保存完整 20 表实际行及账套注册行，再执行 noOtherChanges、未涉及行原样比较、文档/来源/数量/日志等专用验证，最后才 `confirm` 更新 fixture.expected。观察到但未通过验证的快照没有被清理 expected 自动接纳。
- `assertExecution`（548–557）核对任务和冻结用料精确已领变化；`assertPosting`（558–578）检查既有库存/流水原样、一次新流水、原仓库存和版本变化、EXACT 单据/分录来源及反向流水 reversal_of 关系。编号分配同样核对作用域、准确连续单号、last_number/version 及其他编号行不变。
- 如果写入收到成功回执但其事实校验失败，即使 unknown 没有置 true，清理前 `snapshot === expected` 也会拒绝删除，避免把不明变化提升为授权删除。

## 读取故障与迟到响应

- `readonly`（681–689）在 API/页面检查前后比较 20 表完整业务行和注册记录，另断言区间内没有非 GET/HEAD/OPTIONS 的 INTENT。它不是只比较余额；包含任务、冻结用料、单据、编号和业务日志。
- 503 注入（787–805）仅匹配 GET 齐套列表 TASK header，正文明确 controlled read failure。验证错误面板且无旧行，解除路由后重新接收真实服务结果；没有伪造业务成功数据。
- 慢响应测试（811–843）先 `route.fetch()` 取得真实后端 TASK 响应，验证真实数量，保全原始正文后才等待释放；切换 PLAN 收到真实空列表，再释放旧 TASK 原始响应，检查页面仍为 PLAN 且无 TASK 数量列。不会生成虚构业务数据，也不会拦截写入。
- 人工故障与迟到响应应在最终报告明确标记为受控 GET 测试，不能描述成真实服务发生 503；脚本当前的 check 文案已作此区分。

## 20 表 CAS、锁、身份与 schema 收尾

- `businessTables`（21–24）包括 20 表，删除顺序为库存流水/期初/余额、退料、完工、领料、申请、冻结用料、任务、计划、BOM、物料、编号和日志的子表先行顺序。
- `deleteOwnedBusiness`（270–309）前置要求 clientsClosed、logout、drain、无 unknown/recoveryFailed，且最终完整行必须等于逐步确认的 expected。它读取并冻结 schema/table OID、无触发器/规则/RLS/继承的元数据及入向 FK；在单事务内按确定顺序取得 20 表 ACCESS EXCLUSIVE 锁，重验元数据和每表完整 JSONB CAS，按已确认 UUID 精确删，逐表检查 row_count 与空表。
- 动态依赖检查拒绝跨 schema、复合键或目标非 id FK；任何仍存在的外表引用拒绝删除。同表自引用只允许全部引用双方均处于当前精确删除集合。不是按前缀、创建时间或宽条件清仓。
- 编辑锁恢复（310–366）在浏览器关闭及已知写入后执行。它逐条要求 holder 是本 fixture 的真实 actor、用户名/姓名匹配、目标是确认过的真实单据，并存在该 actor 实际 browser acquire RECEIPT。释放前核验 session 当前账套、整组锁未变化、未过期，DELETE 回执要求 released:true，释放后只少这一条锁、业务20表及注册行不变。不会强制解锁他人单据，也不会借 DELETE 自动清除已过期锁。
- 最终 `cleanupFixture`（367–390）依次释放自有锁、退出会话、请求栅栏 close/drain、精确业务删除、身份 cleanup、owned schema cleanup。任一闭合条件不满足即 deferred 身份/schema，并保留私有恢复材料。controller 在删除 schema 前另核对全部原始 schema 表、元数据、注册/grant 及外部依赖，不仅限于20表。
- `finally`（905–928）排空请求/body、关闭浏览器再排空，逐 fixture 收束；原账套/角色/权限/默认管理员等 protected 快照及 public 日志、source pins 必须保持。最终 ok 同时依赖无 failure、businessComplete 与恰好一个 cleanup 完整成功，不会把业务通过掩盖成清理成功。
- 继承 helper 的 allowForcedRedisRelease 限定已证明拥有的测试身份和 request fence；不是开放清理共享管理员。缺乏闭合证据时 helper 会拒绝身份删除并记录隔离状态。

## 非阻断范围说明

1. 本脚本的真实数量都是 0/2/5/8/10/12，所以 Number 比较只用于这些小整数。它检查 API 返回 decimal string，但不能独立证明超大值或小数精度；这部分仍归冻结的后端 targeted 矩阵。
2. 不同仓、生命周期排除、BOM/发料仓冻结、缺失/非法快照、计划根和 BOM 子任务、权限与 tenant、CSV 导出矩阵由 result.coverageDependencies 和 docs/12 分配给后端/既有必要集成。本脚本没有独立真实登录的无权限浏览器角色测试，不能将它宣传为此项已验。
3. 浏览器视口为 1920×1080；现有脚本不覆盖窄窗口、持久列宽回读、重置后的模式保留、关闭来源弹窗后的迟到响应或切账套 UI 竞态。docs/12 本轮明确页面关键状态均已安排；上述额外场景不能因为源码存在就计为实测通过。

阻断项：**0**。执行中若首次失败必须保留真实 FAIL 与恢复证据；不要把本审查结论、预计断言数或预计四图当成运行通过。
