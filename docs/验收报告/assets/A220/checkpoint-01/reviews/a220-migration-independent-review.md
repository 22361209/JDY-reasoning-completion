# A220 V131 与隔离迁移测试窄复核

结论：本次针对独立预期、实例计数、事务失败与临时库安全边界的源码复核未发现 P1/P2 或必然导致执行失败的配置/断言问题。复核过程中 root 已完成唯一实际专项，随后只读核对 `verification/a220/migration-01/result.json`：status=PASS、exitCode=0，tests=6、failures/errors/skipped均0，耗时19.144秒，inputChanges=[]，ownedMigrationDatabasesRemain=[]，originalResourcesUnchanged=true。没有重复运行。本结论不代替真实角色/登录/HTTP/Vue权限验收，也不标记A220完成。

本轮仅读取源码和上述结果摘要，写本 /tmp 报告；没有改仓库、执行测试/迁移、连接数据库、读凭据或操作服务/Docker/Git。测试类是本代理此前按授权编写，此轮按新的只读任务重新检查其预期和执行边界；不把作者自复核包装为另一个实现者的验收。

## 1. 独立预期与范围

- 测试 `DocumentActionPermissionMigrationIntegrationTest.java:25–32` 固定13组及新增R/C/V/D四后缀，和docs/12合同一致；不解析V131、不调用DocumentPermissionPolicy来生成正确答案。固定52码计数还能拒绝少组/错码。
- `:38–98` 的旧目录enabled/disabled/missing三实例，各含role enabled/disabled ×grant enabled/disabled/missing，对每组验证。只有三个有效条件全真才期望新增授权；目录无效时可以新增可发现的新目录码，但不授任何角色，符合合同。ADMIN/FINANCE按组混合有效、禁用、缺失，WAREHOUSE整体禁用；不按名称恢复授权。旧角色/旧授权/旧目录全行前后相同，阻止非预期覆盖。
- enabled目录实例的固定新授权总量为92：自定义全有效角色52，加ADMIN与FINANCE各5组×4=20；其余0。disabled/missing实例为0。`assertNewGrants:244–250` 逐角色集合+总行数+无disabled新行独立交叉核对。
- `:100–151` 对13组固定read目录disabled、create授权disabled、delete授权enabled，并保留目录自定义名称/排序；只应增加reverse。迁移后又禁用reverse、删除delete、建空角色，实际第二次Flyway要求0并读回disabled/缺失/空角色。新角色是JDBC夹具，仅证明迁移不补权，未声称覆盖应用新建角色/登录代码。
- fresh预期 `:186–207` 独立冻结ADMIN13组、WAREHOUSE9组、FINANCE0；历史依据为V19的仓库 sales.out/purchase.in/production.document，以及V32–37六库存组；V64采购退货仅ADMIN。得到52个新目录、ADMIN52+WAREHOUSE36=88个新授权，保留旧audit集合，包含Java V124。root实际fresh实例通过，未出现历史seed预期漂移。
- “缺失角色仍有旧授权”在真实V5外键下不是合法状态；`:95`验证无孤儿，角色全行保持证明迁移不造角色。本测试没有为构造非法孤儿而删约束，不应把这点写成额外业务场景覆盖。

## 2. 6实例与真实Flyway调用

`:36,38–40` 一个EnumSource的3枚举值，另`:100/154/186`三个@Test，共6个JUnit实例。每实例自己的IsolatedDatabase，没有共享子库。

6不是Flyway调用总次数：源码实际18次migrate调用（矩阵3×3，选择/撤权3，故障4，fresh2），其中1次为明确assertThatThrownBy包裹的预期V131故障。所有升级均真实调用classpath Flyway target130/131；没有手动执行V131 SQL或调用connection.rollback冒充迁移事务结果。正常130→131断言执行1项，成功后重复为0，fresh从空库执行完整当前历史。

JUnit类级开关 `:23` 缺失会跳过；不能仅看命令exit0。当前真实报告明确tests6/skipped0，因此这次不存在“整类跳过的假通过”。构建classpath含SQL与Java V124，`:190–191`还核验实际history中的Java脚本名。

## 3. 事务故障与平台范围

- V131:3–5在Flyway的同一迁移事务内设lock_timeout/search_path并锁public三权限表；:25–28先INSERT目录，:38–49后INSERT授权，冲突均DO NOTHING。旧三重enabled和新目录enabled过滤明确；没有tenant遍历、角色名seed或运行时补权。
- 测试 `:162–168` 的自有触发器在第二阶段grant INSERT前检查当前事务已能读取52个新目录，然后才抛出唯一确定错误；`:171–176` 必须读到该错误并证明两表恢复、V131历史未提交。这样故障发生点不是“尚未开始迁移”的假原子性证明。
- 去掉故障后 `:177–182` 用同一真实Flyway再升级1项且再次0；没有repair绕过失败历史。它证明目录第一阶段回滚及第二阶段语句失败、历史事务收束；没有单独声称验证并发锁等待超时或连接故障恢复，这两者不是本测试的失败注入模式。
- `:273–298` 注册active/inactive/uninitialized三个真实tenant，调用原schema同步建立92表，并放非空AUDITED采购订单头；backup/unregistered有采购头及同名权限影子表，backup有平台登记。`:301–318`比较指定schema全部普通表的行摘要、OID、列及约束；正常升级只排除平台两权限表的预期INSERT，其它保持。shadow表与实际tenant业务头不会被V131处理。
- 这里没有验证完整库存过账或采购流程、索引物理属性、任意未知schema遍历。V131源码本身只含public权限INSERT；不应把这些有限哨兵夸大为全业务回归。当前两个含tenant夹具的真实实例都通过，固定92表和影子表未发生实际冲突。

## 4. CREATE/DROP安全边界与运行前提

- `:359–375` 先要求精确隔离开关、rootURL全字符串正则 `jdbc:postgresql://127.0.0.1:25432/jdy_a196_a220_[a-f0-9]{16}`、非空用户名/密码。拒绝其它host/port/db、URL查询参数或额外路径；字符串不传入SQL标识符。
- 子库名完全由代码生成：`jdy_a220_mig_` +去连字符32hex UUID；无用户提供的库名/SQL片段，长度低于PG标识符上限。root连接只执行CREATE该子库，以及close时DROP同一个final name；不会DROP rootDB或前缀扫描删除其它库。
- `:377–380` 后续JDBC与Flyway数据源均使用替换末段后的子库URL；所有夹具DML/触发器/schema都在该子库。没有Redis客户端、SpringBoot启动或Docker命令，也不访问A207端口。
- `:41/102/156/188` try-with-resources在后续异常时先关业务connection再调用子库close；`:383–388` DROP WITH(FORCE)后读回pg_database不存在。创建和清理日志仅随机库名，不打印根URL、用户名或密码。
- URL/开关只能防误指常见地址，不能独立证明25432上PostgreSQL的进程/卷归属；root负责私有实例所有权及原资源前后对比。该helper也不是断电/kill后的恢复调度器；构造器CREATE后如连接关闭本身异常，Java尚未交付对象，不能宣称finally在所有进程/驱动故障下必然完成。root的库盘点为外层收束。当前实际结果残留=[]且原资源保持，此轮未触发该运行限制。
- 所需PG能力为CREATEDB、子库owner可DDL与CREATE EXTENSION pgcrypto（供历史迁移和snapshot digest），以及支持DROP DATABASE WITH(FORCE)的PG版本；Java21、项目JDBC/Flyway/PostgreSQL模块由现有pom提供。SpringBoot application.yml不会替代此类直接JDBC环境变量。root本次实际运行已满足这些前提。

## 当前证据与来源

真实结果时间：2026-10-05T17:33:33.064542Z → 17:33:52.208931Z。root补充确认6自有库全部清理、原8容器/11卷不变；本代理实际只读结果摘要中的ownedMigrationDatabasesRemain=[]、originalResourcesUnchanged=true，未再次访问运行时复查。

既有另一只读代理随后完成了独立交叉检查：fresh 13/9/0固定预期与V19/V32–37/V64一致；V98:361–365的schema注册检查不拒绝disabled/uninitialized，V125:74–96把managed集合更新为92；影子三个sys表不在managed集合内，V79备份必填/默认列满足；public.digest由V1:1的pgcrypto提供。未发现静态必然执行失败问题，也未运行任何测试或连接运行时。该代理已按root新分工转入壳层Vue任务，没有重置它的任务。

最终源码hash再次读取未变：

- 测试：`84c45ca6e47432342af378d7d423dd53fd188e21b37a339642ce9ca9b952aaa9`。
- V131：`971405c7ec012b28a7f98c59336f075361eb537e66e3bd71f0cf3e021d309013`。

本报告关闭迁移专项源码/执行前提疑问；A220其余岗位、HTTP、可见页面、必要区域及最终full仍按正式合同独立计账，不承接为本测试已通过。
