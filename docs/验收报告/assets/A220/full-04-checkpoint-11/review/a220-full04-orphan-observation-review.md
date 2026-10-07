# 第四 full 全局孤立日志新观察：独立只读补充

2026-10-07。本次仅读取根公开的新安全投影和操作日志直接定义；未重读或修改上一诊断报告，未读取私有完整行/SQL，未连接DB、执行测试、API或运行态操作，未改仓库。此前A163实际FAIL及原close的null/false不变。

## 新观察绑定及其证明范围

`verification/a220/final-full-04/global-orphan-observation-safe.json`

- 文件 SHA-256：`cc624ede60b2ac603eff52381c0cbfa71c7ef68585e552f519b6c310d3b31e3d`。
- capturedAt：`2026-10-07T10:26:20.911918+00:00`；readOnlyTransaction=true；query SHA `14e5b0978a461f798fde1060f685e9386cb1988d25e9e5163bddf43b08995582`。
- count=1；日志ID `7c51221c-bf6e-40fd-ae1e-e6664d3e02ba`；`module_code=SYSTEM / action_code=LOGIN / actor_type=USER / success=true`。**SYSTEM在这里是模块，不是actor_type。**
- operated_by与target_id均为 `52131d55-3935-430c-b304-37fd5f4fa3b5`；actor_username=`a58u142257`；target_type=sys_user；account_set_id=null、account_set_code=platform。
- operated_at=`2026-10-04T14:23:03.08372+00:00`。这是行内日志事件时间，不是本次读取能证明的物理插入时间，不能据此断言第四full前已存在。
- 完整行规范摘要 `b4fffe7c99c53815ed4059799ccbe0f249da16c0e5515faff1c7ebc6a9b10f43`；原完整payload SHA `1b2a35ef4c50e2900c7eef642dafad4a21cbc3bc094fb17be2be6b656cb5f888`。

上述完整行摘要和只读执行属性是根安全回执记录，本审查核实其文件字节与公开字段，没有读取私有原行重新计算摘要，也未自行重做查询。两种SHA分别对应完整payload与规范行，不能互换。

该观察缩小了“终态后看到的孤立记录”范围，但仍不能将其与A163前置/最终count=1的两次读认作同一完整行：A163当时只保存计数，没有ID/完整行摘要。不能排除等量替换或期间变化，也不能从用户名a58前缀确认哪一个历史run写入或删除了用户。没有必要把未知来源追成推测结论。

## 对本次 A163 窄安全判断的补充

本次A163的实际actor集合为空，creator factory前已断言拒绝，roleAttempted=false、ownedAccount/controller=null、账户/转账意图均空；其正式sealed证据只有两次完整psql计数。新观察中的actor并非本次A163随机身份；更严格地说，本次没有进入任何A163 actor创建。

因此新证据与“本次A163在自有setup前拒绝，未产生需要创建后恢复的自有业务图”的先前窄判断相容。它不把全局日志异常清掉，也不证明全库无残留/所有前序入口无副作用。requestsDrained=false和tenantBusinessRestored=false仍按未创建控制器/tenant解释，不改成虚构的CLOSED fence或实际恢复PASS。

原第四full119 PASS/1 FAIL/52未执行、A220未验收、父十项与原close `failedEntryBusinessClosureProven=null / safeToContinue=false` 均保持。根可另保存精确“失败入口未进入自有写”的独立补充，不能覆盖原close或将本观察当全库安全证明。

## 直接源码：actor快照与FK边界

1. `backend/src/main/resources/db/migration/V1__baseline.sql:16–28` 的sys_operation_log定义operated_by为可空UUID，没有声明到sys_user的外键。
2. `V97__operation_log_actor_provenance.sql:1–11,45–65` 增加actor_type/username/display_name快照并设置形状CHECK；USER要求非空operated_by、username，SYSTEM/ANONYMOUS/HISTORICAL_UNKNOWN要求用户字段为空。该CHECK没有查当前sys_user，也没有为operated_by补FK。本次限于直接迁移文字检索，未发现该列的REFERENCES/FK声明；这不是对当前数据库所有实际约束的重新核验。
3. **V97:13–43曾对迁移当时既有孤立引用明确RAISE拒绝。** 因此“没有FK、读取用快照”不能被解释为项目无条件批准所有孤立日志，亦不能据此宣布当前这行合法或应删除。
4. `OperationActorProvider.java:26–63` 按认证用户取得并在请求内缓存不可变actor快照；当前用户/显式UUID查询会检查用户存在且启用。其注释明确同请求密码代际、姓名、启停变化不应改变已捕获身份。`OperationActor.java:37–52` 校验新写USER有UUID/用户名/显示名，禁止新写HISTORICAL_UNKNOWN。
5. `OperationLogService.java:72–113` INSERT把operated_by和actor快照、账套快照同时写入；`OperationLogListQueryAdapter.java:34–68` 从日志自己的快照生成显示身份，不依赖JOIN现存sys_user来渲染。源码足以证明操作时快照是现有设计；不证明该孤立行由当前合法writer产生或是哪次删除所致。

## 外部整行保持设计的边界

如果后续独立任务明确接受“观察到的外部记录不归本run删除”，可以用它作为**需保护的外部状态**，不把它当可忽略噪音。运行前新鲜冻结确切ID/完整行规范摘要及当前引用分类，结束时要求同一完整外部集合/摘要与分类保持；非零baseline不是删除许可。

须拒绝原行删除、内容/actor/目标/账套变更、同数量换ID、新增孤立行或自身actor/log残留。既有日志若因外部用户被重建而改变引用分类，也应明示漂移，不能仅保留count=1假装一致。新run自己的actor/log须按精确UUID/用户名及已收据请求证明唯一归属并清理，不以全局count差值代替。

不需要因此修改生产日志模型/迁移/FK，也不应回填SYSTEM actor、清空operated_by、伪造sys_user或删除全局历史日志。现有未知写入、请求排空、full-row CAS与原角色/账套清理守卫保持。新设计是否实现、真实门禁及预算均由后续独立包冻结，本补充不是实现验收。

结论：新安全投影可接受为“终态后一个确切外部孤立日志”的记录，支持上述A163无自有setup窄边界；**不接受来源归因、before-full物理存在、同一原行1→1保持或全库闭合的扩大断言。**

直接源码SHA-256（只读绑定）：

- `backend/src/main/resources/db/migration/V1__baseline.sql`：`b9e1c4f50b5648d8f2a940779808a8b1dbd8c3ad0c1dba88b6c34c61e5bb6352`。
- `backend/src/main/resources/db/migration/V97__operation_log_actor_provenance.sql`：`a440f7a3e2fe99bd347aaded6ea3b4df471a6fcf150a5452cc4dfa2411f16f9a`。
- `backend/src/main/java/com/jdy/erp/shared/application/OperationActorProvider.java`：`49b41d33dfbe3fcb5634419d366f6b42391b02f9879b74b1e1bd185f91dc9e3a`。
- `backend/src/main/java/com/jdy/erp/shared/application/OperationActor.java`：`160abe58efb6291627f8ae6f35fad50f60329988b4c9095bf5c91840ce2b965e`。
- `backend/src/main/java/com/jdy/erp/shared/application/OperationLogService.java`：`7557b23b58c4d4ed0e94c808ffd1239efcecbc5bbcb06f1fe05555f5c93bedb4`。
- `backend/src/main/java/com/jdy/erp/system/application/list/OperationLogListQueryAdapter.java`：`f4feba9e5ce1486d8985d2ed8ae122eea6804ed5ff7fa4dcf9d74b772e706972`。
