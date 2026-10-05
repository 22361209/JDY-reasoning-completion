# A220 V131 与动作权限独立只读审查

结论：V131/Policy/Interceptor/Lock 四文件指定范围未发现可定位的 P1/P2 实现缺口。追加报表入口核对发现 1 项 P1：四个报表 JSON/CSV 仍只要求旧 audit，缺少新 R 前置（详见下文），已报 root 接入。迁移部分可以进入专用隔离迁移与真实 HTTP 验证；本结论不代表迁移已执行、失败原子性已实测或 A220 已验收。仅只读源码并写本 /tmp 报告，未运行测试/服务/API/数据库/Docker/Git，也未读取凭据值。

## 指定文件与可复现推理

### V131 一次等价迁移、禁用选择与 public 边界

1. `V131__document_action_permissions.sql:7–24,30–37` 精确列出合同13组、仅新增 read/create/reverse/delete 四码；audit 不扩为运行时通配，财务专门码不进入这张迁移表。没有 ADMIN/WAREHOUSE/FINANCE 角色名分支，内置和自定义角色同规则。
2. `:25–28` 仅向 `public.sys_permission_catalog` INSERT，新码冲突 DO NOTHING。复现推理：先存在 `sales.order.create enabled=false`，迁移遇到PK冲突跳过，原启用值、名称及其它选择保持。
3. `:38–49` 角色授权 INSERT 精确 join 老 audit 目录enabled、老授权enabled、角色enabled三者；再要求新码目录enabled。任一旧条件缺失/false均无结果行。新授权的 `(role_id, permission_code)` 冲突 DO NOTHING：既有 disabled 授权不会被启用。约束依据为 V5__advanced_business_closure.sql:123–128，catalog 主键为 V19__permission_catalog.sql:1–6。
4. 反例推导矩阵：有效旧audit+新目录可用+新授权缺失→只补该组R/C/V/D；禁用角色/禁用旧audit/禁用旧目录/缺旧audit→0补授；新目录disabled→仅对应码不授；预存新授权disabled→保持disabled；新角色无旧audit→0补授。预存新R=false但旧A有效时，其它缺失码可能按迁移补齐，R仍false，所有新写操作被R前置检查拒绝，未覆盖其既有读取选择。
5. `:3–5` 使用本事务lock_timeout、pg_catalog search_path和public三表锁；`:25,38,41–48` 全部目标/连接表显式 public，无 tenant 循环、业务表 UPDATE/DDL 或业务 schema 遍历。锁使并发角色授权变更不能在迁移补授过程中穿插提交；普通读取在事务提交前不会看到半套INSERT。

### 撤权与一次性边界

- V131 是 versioned Flyway 迁移，application.yml:12–14 启用classpath迁移。标准成功后再 migrate 依靠 flyway_schema_history 跳过V131；本SQL没有运行时 seed，也未新增startup/login补权。不能把“单独再次执行SQL文件”当成再次Flyway migrate。
- RolePermissionController.java:139–165 撤销角色权限是把既有sys_permission.enabled改false；重新授权只遍历显式提交列表（:187–217）。无旧audit扩展分支。故即使授权disabled行仍在，V131冲突DO NOTHING也不会恢复它。
- CurrentPermissionService.java:23–35 每次从平台JdbcTemplate直查角色/权限/catalog三重enabled，不缓存权限或按角色名豁免；撤权后下一次服务端检查会拒绝。CurrentSessionService.permissionCodes:155–166仅SELECT，未写任何授权。
- **必须实测的证据边界**：删除/禁用新grant后，再执行正常Flyway.migrate并登录/会话读取，不得重授，历史V131只记1次。若刻意绕过Flyway手工重放SQL并物理删除新grant，INSERT会按仍有效旧audit重新补缺；这不属于正常“再migrate”，本审查未把SQL宣称为任意重放免补权程序。普通角色UI撤权保留disabled行，即使重放也受冲突保护。

### DocumentPermissionPolicy 与拦截器

- DocumentPermissionPolicy.java:49–64 / 67–75 均先READ，再精确动作；旧audit-only不能读取、创建、反审、删除。R+A能审核/拿操作锁，但不能C/V/D；R-only不能LOCK。finance.settle在:87–90保持原独立语义。
- Policy:78–85,105–108 未知/null类型和缺动作拒绝；没有拼接任意client type成新权限路径。:13–37新增三个仅鉴权类型，仍无委外注册。
- PermissionGuardInterceptor.java:60–89：冲突声明拒绝、空权限数组/空码拒绝，fixed数组每一项均调用hasPermission（ALL）；Document注解实际调用固定/动态type与显式动作。:102–114拒绝固定type与路径type矛盾、动态type缺失，鉴权在controller/service之前。
- Interceptor:91–98仍保留命名WriteAccess与通用未声明写拒绝。没有“未知GET全局自动拒绝”机制，既有录单辅助GET按合同保留。因此范围内GET覆盖的实际保证还需独立180注册矩阵及system/list用途合同，本报告不把这四文件检查替代全部路由验收。

### 能力集合与锁

- DocumentLockService.java:21–26 固定原21类型；:220–228再与鉴权注册相交。purchaseRequisition/purchasePlan/productionPlan即使有合法R+C也在guard处拒绝，无doc_edit_lock写入；outsourcing同样没有锁类型。
- DocumentLockController.java:27–36：status要求READ，acquire要求LOCK。Policy:55–58要求R+任一写动作，允许审核岗位取得操作锁但不赋录单动作。
- Controller:39–47与Service:77–109保留独立override码；夺锁不调用任何单据业务动作，也不改变角色授权。后续保存/审核等仍需各自新动作权限。release走既有命名策略；Service:113–122删除条件含当前holder_user_id，撤权用户仍只能释放本人锁。
- 新鉴权登记没有扩大BillLifecycleController.java:22–44的原TARGETS；不支持表能力仍由BillLifecyclePolicy.java:11–39及:42–56拒绝。鉴权允许某动作不代表业务提供该动作。

## 待执行验证（不是本审查发现的实现缺陷）

- 真PG证明全新到131、130升级到131、旧三重启用的正反矩阵、预存新目录/新授权disabled、内置与自定义角色同等、新空角色、撤权后migrate/login不补回、一次history和失败事务回滚。
- tenant schema放置带哨兵的同名表/业务表（仅隔离库）并比较迁移前后，证明只有public平台两张权限表发生预期INSERT。现有SQL静态限定不能替代该实证。
- 180实际注册路由、角色HTTP拒绝与状态不变、锁R-only拒绝/R+A允许/撤权本人release/override不提权继续按合同执行。

## 追加报表实际入口核对：P1

`backend/src/main/java/com/jdy/erp/sales/application/SalesReportQuerySpec.java:21` 仍将 `PERMISSION` 固定为 `sales.order.audit`，覆盖 sales-detail（:256–258 → :436–437）、sales-summary（:299–301 → :436–437）和 sales-order-tracking（:345–347）。`backend/src/main/java/com/jdy/erp/production/application/MaterialScrapReportQuerySpec.java:15,19–21` 的 material-scrap-summary 仍使用 `production.document.audit`。

真实接口是 `ReportQueryController.java:44–49` 的 GET `/api/reports/{reportKey}` 和 `:52–59` 的 GET `/api/reports/{reportKey}/export.csv`。两者分别经 `ReportQueryService.java:135–138,160–165` 调用 prepare，`:241–248` 在执行器读取前仅调用 `permissionService.requirePermission(spec.requiredPermission())`（:244）。因此一个只有旧 A、没有 R 的角色仍可直接 JSON/CSV 读完整报表；R-only 角色反而被拒绝。这违反本包完整读取要求 R 的合同，属于直接接口授权旁路，不能只靠前端菜单换码关闭。

最小改动是 root 将两个 QuerySpec 的既有报表权限固定为对应 `.read`，保留共享 prepare 鉴权顺序与报表数据算法。模块代理未修改这两个文件。`frontend/src/modules/reports/salesReports.ts:43,87,136` 与 `materialScrapReport.ts:13` 当时也仍为旧 A，root 已负责前端接入。

在当前报表 HTTP controller、`frontend/src/services/reportApi.ts:16,41,69–81` 及 ReportQueryPage 工具栏未发现这四个 reportKey 的专门打印入口；不能声称这些报表存在未检查的 PDF/HTML 路由。`DocumentOutputController.java:31,46,77,170,175,211,272` 属 `/api/documents` 单据输出，和这些 reportKey 分离；单据输出 R 策略由 root 的既定改动/测试覆盖。

## 现有隔离迁移测试入口建议

详表见 `/tmp/a220-migration-test-entry-review.md`。最窄骨架为 `backend/src/test/java/com/jdy/erp/purchase/application/PurchaseReturnReplenishmentMigrationIntegrationTest.java:302–327`：自有实例 URL 白名单、显式隔离开关、随机临时库、classpath Flyway target、finally DROP 与不存在读回。旧 helper 是 private 且绑定 A219，新增 A220 专用类复用模式，不能直接传参或放宽旧入口。真正事务失败模式可参考 `PasswordHashMigrationIntegrationTest.java:47–62` 的触发器故障，但必须通过真实 `Flyway.migrate()` 失败验证两个 INSERT 和版本历史原子回滚。

未来由 root 运行的定向入口形状为 `./scripts/backend-test.sh -q -Dtest=DocumentActionPermissionMigrationIntegrationTest test`，不得无参数跑全套。classpath 必须包含 Java V124，不能改为只有 filesystem SQL。标准 `scripts/a196-password-migration-regression.mjs` 虽属于 security/full（manifest:167/438）并覆盖 fresh/repeat，但仅核历史/用户/会话，不能替代 V131 的13组授权矩阵或撤权再次 migrate。新增测试不能冒充真实登录/HTTP权限测试。

## 本次读取的源码 SHA256

- `backend/src/main/resources/db/migration/V131__document_action_permissions.sql`: `971405c7ec012b28a7f98c59336f075361eb537e66e3bd71f0cf3e021d309013`
- `backend/src/main/java/com/jdy/erp/shared/application/DocumentPermissionPolicy.java`: `55f090b30284501daa1bb26063d52450371de2653d1f827e5a0f983c3f3089c8`
- `backend/src/main/java/com/jdy/erp/system/security/PermissionGuardInterceptor.java`: `d5250653612d0cc08a2a776301b20b6bbcff07544ace7b2cc480b383450c2faa`
- `backend/src/main/java/com/jdy/erp/shared/application/DocumentLockService.java`: `b40f6a21b61f41d4842d7d905c033c236d7630ecfd7dcd4868195910b6f4f69f`
