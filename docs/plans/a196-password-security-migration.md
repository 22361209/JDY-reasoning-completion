---
status: current
owner: A196-main-executor
reviewBaseline: 938712152dc99dcc909354dd26c32accaedbe561
decisionStage: xhigh-design-frozen
implementationAuthorization: user_authorized_20260914_five_tasks
---

# A196 密码安全迁移方案

本方案对应 [当前任务包](../12-当前批次验收清单.md) 的 I01/S1，2026-09-14 在 gpt-6-astra/xhigh 阶段完成静态方案审阅。它不是实现或验收通过记录；实际阶段、档位与结果仅更新 docs/09、docs/12。

## 1. 基线证据与兼容选择

基线 `93871215`：`CurrentSessionService.completeLogin` 在 hash 为空时直接进入建会话；非空时将 `{noop}` 去前缀后进行明文比较，其他格式也按字面比较。`verifyPassword` 单独实现比较；`changeCurrentPassword`、`UserManagementController.createUser/resetPassword` 均写入 `{noop}`。改密/重置已有 session_generation 增量、scope 删除和密码无关的操作日志，登录提交已通过代际条件防止旧凭据建立有效会话。

`sys_user` 属于 public 平台域，tenant受管表集合不包含它；不增加 tenant 迁移，不修改 TenantSchemaProvisioner 或账套权限模型。Flyway 当前最高 V123，历史迁移包含 `{noop}` 种子，不能修改已发布的 V20。

冻结为**一次性转换所有已知非空旧明文格式**。转换保留有效密码，不要求普通旧账号先重置，不依据新密码强度规则拒绝旧密码。线上认证路径不保留 `{noop}` 或无前缀 fallback。登录时升级会长期保留未登录账号的明文，强制全员重置会改变现有登录方式，均不采用。

尚未读取真实用户表：本机Docker daemon未运行、常用端口无监听。因此这里是代码格式盘点，不把真实账号数量/格式分布写成已知；S3以隔离V123夹具验证升级，不自动访问或升级原有共享库。未来实际部署前须运行只输出分类数量的预检，未知格式必须先处理。

## 2. 哈希合同

采用现有 Spring Security 的 PBKDF2-HMAC-SHA256，固定600,000次、16字节随机盐、256bit输出，存储格式 `{pbkdf2-sha256-v1}` + 96个小写十六进制字符（salt16 + hash32）。使用Spring/JDK现成实现，Node夹具使用内置crypto，不手写KDF，不引入新认证框架。使用恒定时间比较；匹配前严格校验前缀、长度、字符范围，未知格式直接失败，不把数据库值作为明文再次比较。

选择依据：Spring提供现有编码器，JDK/Node均可原生支持同一合同，不需要为回归夹具增加原生密码库；同时避免bcrypt对旧长密码的72字节截断问题。PBKDF2的600,000次符合其当前推荐工作因子；OWASP新系统总体优先建议Argon2id，本项目此项选择PBKDF2是部署/互操作取舍，不宣称通过FIPS认证。参数不从每行任意加载，避免异常高迭代值触发资源耗尽；未来参数提高用新版本标识，不改v1语义。

新密码非null、非纯空白，最多1024个Java字符；不trim、不截断，正常空格、Unicode和超72字节密码保留字面语义。当前PasswordPolicy的复杂度规则保持。旧hash列最多255字符，迁移不会被新增上限截断；强度规则仅用于新建/改密/重置。测试记录实际编码/验证耗时（热身后至少30次、p50/p95），不降低工作因子换通过。

参考：[Spring Security 6.5密码存储](https://docs.spring.io/spring-security/reference/6.5/features/authentication/password-storage.html)、[OWASP密码存储](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html)。

## 3. 迁移、原子性与回退

增加版本化Java迁移 `db.migration.V124__secure_user_passwords`，使用Flyway管理的同一JDBC事务。迁移私有参数固定，不调用将来可改变语义的Spring服务；显式冻结checksum合同并记录，V124提交后不可改写。Java迁移默认无checksum，不能误称默认具有完整源码校验。既有SQL checksum保持原值。[Flyway Java迁移](https://documentation.red-gate.com/flyway/flyway-concepts/migrations/java-based-migrations)

迁移步骤：

1. 在事务内锁定平台用户表阻止并发账号写入；按UUID稳定顺序读取，先分类和验证，任何未知格式在业务更新前失败；异常消息只含类别/数量。
2. `{noop}`去且仅去一次前缀；无算法前缀普通字符串为历史明文，保留全部有效字符；空/null/纯空白或空`{noop}`转为不可认证标记 `{disabled}`。
3. 现有合法v1 hash保持不变；已存在`{disabled}`保持不变。以`{`或`$`起始的其他无标识/未知算法值拒绝自动解释，不强制重置真实账号。若实际预检发现这种歧义，仅阻塞该部署，由用户决定兼容/重置范围。
4. 普通启用/停用账号的有效明文都转换，保留enabled、角色、账套、用户UUID、有效会话代际和scope。对空凭据账号清空活跃token、递增session_generation并删除scope，阻断旧空密码绕过形成的会话；不把其他账号全部下线。
5. 回归墓碑只在明确的禁用状态、已知命名和所有权元数据全部匹配时从原noop哨兵转换为不可认证标记。迁移不赋予所有权、不补角色/账套、不重新启用；夹具采用新墓碑标记且继续执行原闭包检查。旧的无ownership哨兵如不能无歧义保全证明则阻断并报告，不扩大收养范围。
6. 最终为password_hash增加非null/仅v1或不可认证标记的约束，防止旧代码/普通SQL恢复明文。PostgreSQL原生CHECK/NOT NULL错误可能附带失败整行，因此在约束前用平台表BEFORE触发器拒绝非法格式，抛固定错误且无DETAIL；API/迁移异常也不传播SQL参数。迁移期间不写明文备份、不打印行值，批量语句采用参数。事务提交后才算成功。

测试分别验证未知格式整批回滚、中途故障整批回滚、已迁移数据重复启动稳定、空库V1→V124、V123→V124和运行中的并发写阻塞。日志脱敏覆盖数据库约束异常，不仅覆盖API操作日志。

回退边界：提交前异常由Flyway事务回滚；修复本diff后在同一隔离失败夹具重试属于有改动后的定向验证。提交后不可逆，不恢复明文、不回滚到只会noop的旧应用；保留停止服务/前向修复路线。生产上线、生产备份恢复或真实账号歧义处置不在本轮实施数据授权内。

## 4. 应用与会话一致性

统一PasswordHashService提供编码和严格匹配；CurrentSessionService和UserManagementController通过该服务使用同一规则。密码参数使用专用非空校验，不能复用会trim的普通文本required方法。Controller保持既有权限和响应，不承担新的密码算法业务规则。

登录仍保留5次失败锁定、角色/账套选择和回归请求租约；空/null/错误格式走失败路径，绝不继续建会话。密码确认接口也严格匹配。代际CAS继续覆盖SINGLE_ACTIVE和ALLOW_CONCURRENT两种策略：密码验证后若管理员重置，最终登录写入须失败或新会话代际已失效。

改密时原密码确认与密码写入必须在同一平台事务中保护；按用户UUID行锁、锁后重查enabled与当前会话代际并确认原密码，防止确认后管理员重置被旧会话覆盖。重置继续原子更新hash、清空token、增加代际、清理scope、处理申请和无凭据通知。记录与原有用户代际相符的前后日志，不记录输入、hash或盐。

未涉及的角色编辑、账户停用、登录锁计数全局并发重构不在本任务修复范围。

## 5. 必要回归适配

仓库共有15个脚本包含password_hash相关引用，其中多处是直接SQL夹具及精确所有权比较。只将真正写明文的夹具改为同一v1随机hash，并在单次fixture生命周期保留**同一个生成结果**用于精确所有权比对，不把`===`改成宽松条件、不删除cleanup断言。只读取hash检查无泄漏的A136逻辑保持。禁止为了这些测试在运行时接受明文。

Java迁移要求既有7个迁移脚本从仅filesystem的SQL扫描切换到编译后classpath扫描，并让current-migration-head计入SQL和Java版本/实际Flyway脚本名。不要加一个无法被门禁执行的Java迁移。保留V105–V113的发布checksum及fresh完整历史集合断言；A167明确区分SQL源集合与全迁移头，必要时调整以覆盖Java迁移但不能少验。

源版本/运行时classpath一致性、Java迁移脚本名及插件是否加载本项目classes必须在S2实际验证，不能只依赖文档。[Flyway Java迁移教程](https://documentation.red-gate.com/flyway/reference/tutorials/tutorial-java-based-migrations)

## 6. 隔离环境与验收

S3只创建run-owned新PostgreSQL/Redis容器、新空卷、新数据库。优先用专用端口25432/26379/28080/25173做定向API/页面；运行已有固定8080/5173/5432/6379门禁时，仅可在端口仍空闲且原容器不运行的前提下将**本任务新容器**映射到其约定端口，不复用原项目数据卷、不停已有服务。保留容器名、镜像、卷、DB、PID/cwd/fingerprint和清理边界。启动Docker引擎属于必要本地测试准备，若系统交互阻断则记录并继续可独立完成的实现/单测。

升级夹具至少包括：普通旧明文、noop、停用账号、同密码不同账号、长密码、Unicode/空格、空/null/纯空白、未知算法、畸形v1、精确回归墓碑、账号角色/账套/scope。隔离两个账套验证平台身份及tenant路由，保留单据/库存/财务行数与摘要不变。数据库约束拒绝新noop/null/无标识值。每个关键状态保存断言计数和摘要，绝不输出凭据。

后端入口：`./scripts/backend-test.sh -Dtest=PasswordHashServiceTest,PasswordHashMigrationIntegrationTest,PasswordSecurityIntegrationTest,CurrentSessionServiceRegressionGuardTest,CurrentSessionServiceAccountSetAuthorizationTest,UserManagementPasswordResetIntegrationTest test`，环境显式指向本任务数据库。新API/页面门禁为 `node scripts/a196-password-security-regression.mjs`；新迁移门禁为 `node scripts/a196-password-migration-regression.mjs`。每阶段的同一入口仅一次，修改造成的修正后重验须记录新diff。

必要夹具合同：`node scripts/regression-session-invariant-contract.mjs`、`node scripts/regression-runtime-credential-contract.mjs`、`node scripts/regression-fixture-ledger-contract.mjs`，不顺带扩展历史回归范围。正式行为验收为 `node scripts/run-regression-tier.mjs area:security`（已包含smoke）；该清单包含已知A153历史证据阻塞，实际结果照实记录，不能删/跳过A153或宣称full通过。本项full配额0。

S4使用冻结diff进行独立xhigh阶段review，重点核对：迁移原子性及字符保真、零明文写入口、未知格式失败、会话竞态、参数/异常泄漏、夹具所有权、历史迁移发现完整性。无第二位reviewer，明确审阅独立性的实际范围。归档后本地commit；规定门禁若未通过，交付状态必须保持部分/阻塞，不能登记完整验收。

## 7. 本阶段结论

迁移方式、算法合同、应用接入、回退和验收方案已冻结，可进入high实现。当前真实账号格式分布、容器可用性、性能数值和classpath迁移可执行性均未验证；这些是S2/S3待取得的证据，不是已通过结论。遇到格式歧义/无法隔离环境/规定门禁的历史失败按活动任务包记录，后四项不提前实施。
