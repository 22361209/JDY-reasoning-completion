# A220 第10次最终保存：验收责任准备

本文件仅为范围与证据绑定准备，不是验收结论。root告知第三full正在执行；本审查没有读取其运行目录、实时结果、进程或数据库，也没有运行任何门禁。以下条件仅在真实终态后核对，不提前写172 PASS、A220完成、F095更新或13/18。

## 本次责任范围与来源

- docs12的A220范围（96–164行）及总表A220（305–309行）：采购、销售、仓库、简单生产的读/录单/审核分离，反审/删除独立显式授权；原状态与tenant约束相交；列表、详情、直入、CSV/打印、固定选源同权；旧有效授权等价迁移，新角色空授权，撤权不补回。不扩新RBAC、字段ACL、多角色合并、委外/财务能力或业务状态机。
- effective-feature-scope是范围来源，F095“功能权限”仍为build/P0/第一版；这是生成物，本次不能手改。
- feature-delivery-status是交付来源，F095目前已verified/A3/published，公开入口role-permission-settings；entry/backend/permission/browser已verified，auditLog/automation仍unverified。
- regression-manifest是回归归属来源：原full有序172，A220角色入口是其中一项；必要97按原精确集合及已接受分层证据承接，不能与full的PASS数相加。

只读时精确SHA：

| 文件 | SHA-256 |
| --- | --- |
| docs/12-当前批次验收清单.md | 8a4f3bee522604e6f1cb333beb51f5072dd0ebd80041c3782ee84ac9c5534ccd |
| docs/plans/erp-delivery-remediation.md | bbe45fe4090c2ba057a38af3760103268976d846ff49b3e06e017bb79609fcbd |
| config/effective-feature-scope.json | 8c104f0d8541c066bdcbf1c5dfcd4466f5c1c8f1a824f01cd6dcb032e33ef82b |
| config/feature-delivery-status.json | 21ef87adccd5ec1f3715970dd5772dbf55e22d5a5bc4de468595313657d97da3 |
| config/regression-manifest.json | a3a9367fec560d838551e2bf69d214f3a4062f24afabe76d33a10d4c06bd703e |
| scripts/a220-document-role-regression.mjs | e4115ee4b419bf8e44cdd7d0ea8f0008a955098dfd3eb3915bc698a54828243b |

## 即使正式172 PASS，仍需核定的本轮证据

1. **正式full身份和终态。** 必须是第三次这一个父run的原terminal、正式latest与保存parent一致；exact command/full172有序全部执行、无only/continue、172 status0/ok、failed/skipped0；实际exit/时间、clean HEAD/1049输入前后相等、sealed nonpartial invocation和原运行身份依据既定wrapper核实。不能把子诊断或历史selected当正式full。
2. **本次A220角色child。** 从该父A220 entry stdout中解析唯一run/token与verification/a220/roles/<token>/result.json，绑定entry起止、child startedAt/endedAt、result SHA、该脚本及22个sourcePins。核28个不同组合恰为四代表×R/RC/RA/RV/RD/EMPTY/ADMIN；businessComplete、ok、sourcePinsUnchanged真，failures空。不能只引用固定verification/a220-document-role-regression.json，因为canonical可能被恢复为历史文件。
3. **真实角色/页面/输出。** 结合该child的matrix、assertions、artifacts及PNG/DOM，核四代表的关键实际状态：RC保存但不能审；RA实际审核没有先POST草稿，R+A勾选未复制C/V/D；RV真实反审；RD依原能力执行销售删除或其他代表的草稿void；EMPTY无App入口且真实API/列表/详情/输出拒绝；服务端撤权后focus刷新、保留handler和直入均失效。生产RC真实选源只取必要信息，任务整单读仍受源R限制。每个新artifact绑定child身份、账号/角色/permissionSet、账套、实际单号、hash/DOM hash；看关键真实页面，不把加载壳或无关截图视为完成。
4. **下载和打印的实际载体。** scripts/a220:523–559要求浏览器真实列表下载、整单仅一次下载、响应字节/文件名相同，以及PDF响应签名和真实blob打印弹窗；不能把HTTP200或toast当下载完成。旧R5提供数量参考：46 PNG/DOM、8列表CSV、8整单CSV、8打印弹窗。当前源未变，最终仍按本run实际文件逐项绑定；打印artifact是弹窗/响应hash证明，不是8张已保存纸面打印图。新图需要独立可见review，不能只报“文件存在”。
5. **tenant与拒绝不改业务的分层证明。** 本角色脚本只创建一个自有账套、核真实session.tenant、原账套roster及原业务行摘要/共享admin/角色/权限目录保护；不是完整双账套交叉读写矩阵。13组/180路由、无R单动作拒绝、旧/通用输出与别名、固定selector用途/字段/搜索过滤排序、迁移旧/新角色及原子性，仍由原后端/HTTP/Vue/迁移直接证据承担。跨tenant责任承接已审A119等独立来源和本次相关正式entry，只有可绑定到此entry的结果/安全统计才能称本轮新计数，固定旧canonical/XML不可冒领。现有直接证据分层清楚，不要求重新运行未变化的矩阵。
6. **角色child完整清理。** 核unknownWrite=false、recoveryFailed=false、clientsClosed=true、ownedRolesRemoved=true；唯一cleanup.ok=true且errors=[]，业务精确行清理、identitiesClosed、schemaRemoved；controller ownershipVerified、requestsDrained/clientsClosed、closedActors/registeredActors、removed、otherAccountsUnchanged/sharedAdminUnchanged等按实际回执成立。protectedChecks含business-complete、roles-restored、final，原公共日志比较成立。代码818–828、868–888将未知写入/清理失败保留为失败；不能用父十闭合替代这些child证明。原保护不覆盖PG序列计数回退，号码/余额已知补偿边界必须照实保留。
7. **父十项及其他已知敏感入口。** 正式preflight/postflight、auxiliaryFixtures、processOwnership、dockerLeaseClosure、executionIntegrity、suiteLock、suiteIdentity、secretScan、per-entry原状态全部成立，父进程与canonical终结、原8容器11卷及应用运行身份按最终回执核实。A58普通身份和A112业务/锁须绑定本次full实际child，不能借R3/R12旧PASS；A112取它本次baseline锁count/hash，restore为0..count并有105后验，不能硬写旧37。其他入口的未知业务写入不能因为父十项真就声称零残留。

以上都是对这次已执行full的终态取证/独立审查责任，不是增加一轮测试或要求新full。若实际缺失或失败，保全范围和限制；不得补造证据或自动重跑。

## 旧97和直接证据怎样承接

继续引用已接受具体计划审查/tmp/a220-third-full-concrete-plan-review.md（SHA b377c6cf11cca6051bdfe6db027f2e4620cd9b2f15df35a7cc2cf47ef269fae6），其原97=95+08b两项、1049source/221evidence/27direct pins和来源限制已经核清；最终报告以受测plan/HEAD为锚，再绑定本次full的正式父子与新证据，不重抄完整历史。

直接证据至少保持以下引用角色：checkpoint02/a220-main-direct-evidence-applicability.md（da470807835a7279ddd989d3f3375e71e66eaaecc821db749ffb83b68417fec3）承接后端/HTTP/迁移/前端分层；后续A217单字段新5项unit与实际业务、两处isolation合同及08b真34测试、R1整单下载和R5四代表真实页面按原适用性补足。旧checkpoint02不是“今天全部生产pins仍相同”的证明。

R5旧child为A220-4c91ece72979ab5e，SHA8ee957266d02f79def04b0b7f2e5394b1efc5bf1177b06ccca4bd9618cd4eed8；业务review16066153c41aabb45012643c651b7a10b94e9fdb65a2d6cad99e05a1f22c4370与清理review566686ad685e062d234e2cc0966b20e4df1fd5514c9f4de46aeb9cc835611c6a已分工接受。当前A220脚本SHA与旧R5相同；旧22 sourcePins中auth与preflight两项与当前不同，不能称整个旧执行来源逐字相同。它们的后续独立依赖已接受，本次完整full内A220会自行提供当前22pins和新执行证据，不以旧R5替代当前child。

A162六图“正在加载列表…”及窄屏裁切限制原样保留；其正式entry通过不能关闭A210的加载完成/关键操作页面义务，更不能自动关闭501上限/其他A210责任。A198旧固定图、A167 pending9未逐ID归因、A153/A186/A199等已有证据边界也不因full PASS被重写。A224四链最终可见验收是另一包，A220四代表权限测试不替它验收。

## F095可更新的精确范围

docs12:147只允许真实验收后更新F095交付证据，明确不改F096/F097。feature-delivery-status-scan.mjs:123–163要求verified有证据、非A4有knownGaps、A4所有适用capability必须verified。故最小方案是：

- 保留state=verified、level=A3、exposure=published、surface/catalogEntryIds及entry/backend/permission/browser的既有verified。
- evidence保留原A54/A55/A56报告，并追加这次实际成立、索引可达的A220最终验收报告。最终报告应链接冻结plan、必要97/直接证据适用性、本次完整full、真实岗位child/关键页面及清理独立review。
- knownGaps不再保留“本包已证实关闭的默认放行风险尚未整改”旧时点表述；应改为限定范围的当前事实，例如：“A220已在冻结的13组单据权限、既有输出/固定用途及四类岗位页面范围完成验收；auditLog与automation仍无独立完整交付证明，保留A3，未覆盖的能力不随本包升级。”只有A220实际验收成立后才可用此文案。
- auditLog/automation仍unverified；自动跑过回归、清理操作日志或有audit动作，并不等于这两个交付维度已具完整验收。不得为升A4改成not_applicable，也不更动F096/F097、其他能力、effective scope或manifest。
- 若维护顶层updatedAt，采用最终真实验收写入时点；不把范围/回归生成物作为进度表。

因此此轮没有可无条件升级的F095等级字段；最小可交付变化是证据和已过时缺口文案，而不是A3→A4。

## 第10次提交前的最后收口

真实业务/父子闭合及独立review成立后，root按原合同做一次新增归档完整性/敏感检查、报告索引/当前文档治理，保存实际报告和F095上述最小证据更新。报告分别列第三full实际墙钟与A220/依赖耗时；token无法精确统计则写不可得，不虚构累计。原两full FAIL和selected事故历史保留；第3次已消费，不能自动第4次。

只有这些义务都成立且本地第10提交实际保存，才能把主A220记为验收、整体12/18→13/18；提交发生前称“拟第10次保存”，不提前报已提交。A210、A221—A224仍按各自任务边界待验收，不push、不上线、不把本机结果称生产发布。本准备报告不作任何当前状态升级。
