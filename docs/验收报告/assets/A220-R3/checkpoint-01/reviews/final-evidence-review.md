# A220-R3 证据终审

结论：无剩余 P1/P2。原跨域勾选修复已有销售→采购→库存的真实证据，本轮失败后的精确恢复已完整收束，canonical suite lock 已只读确认不存在。按当前 docs/12 验收第3、4条，可仅验收 A220-R3 的勾选修复，完成归档检查、文档治理和本地提交后关闭本包。不能关闭 A220-R1 或主 A220，不能把本轮标准入口改写为 PASS。

审查只读取既有源码审查、失败归因、冻结恢复工具审查和实际产物；未运行 DB/Redis/API/Docker/恢复或业务测试，未修改仓库。恢复执行与进程 exit0 由 root 负责；本报告独立核验落盘证据、SHA/范围链和锁路径，不冒称另做现场数据库查询。原先 /tmp/a220-r3-browser01-failure-review.md 中的“锁保留/待恢复”是失败当时状态，由本报告补充终态，历史不改写。

## 原运行与直接修复事实

父 `131ac27b3bb34e929bbbfe1d67d74ddc`，child `36b77dadd1008cdb`。原结果保全于 `/tmp/a220-r3-browser-01-retained/verification/a220/roles/36b77dadd1008cdb/result.json`，SHA `5305718ec90792a41699b7e961a4ea7306e9e01a422fda1a3890bdd6f3099393`。顶层 ok=false/failure 保持，不能因 failures[] 为空推导通过。完整18/28组，销售7、采购7、库存R/RC/RA/RV四组；66条断言、31张图，子耗时712.448秒。库存RD在void409≠200处失败；其部分先行断言/图不计完整组；库存EMPTY/ADMIN及生产7组未到达，即1个失败组与9个未完成/未到达组不能算通过。

本次修复目标已实证：同一RA角色的销售、采购、库存三组真实PUT均仅提交当前域read+audit，响应200、角色回读精确；三份matrix DOM均恰2个checked对应R+A，C/V/D未选；旧动态nth收缩失败点已跨过。生产matrix未到达，不能外推四域全过。原循环三行之外的断言保持由既有源码审查承接；原结果22条source pins现字节再次全部匹配。

失败原因仍是既有RD夹具复用审核→反审历史单，QTRK000004虽DRAFT/version3且库存净零，历史流水仍使现有生命周期规则正确409。不是R3修复引入，也不准用恢复证明消除此失败；未来独立修正RD正向夹具，不改产品历史库存限制。

5份真实整单CSV均 downloadCount=1，实际文件bytes/SHA与运行记录的响应SHA一致，文件名完整：

| 域/角色 | 文件名 | 字节 |
|---|---|---:|
| 销售 R | sales-order-XSDD000001.csv | 393 |
| 销售 ADMIN | sales-order-XSDD000004.csv | 386 |
| 采购 R | purchase-order-CGDD000001.csv | 399 |
| 采购 ADMIN | purchase-order-CGDD000004.csv | 392 |
| 库存 R | other-stock-in-QTRK000002.csv | 385 |

5张对应下载PNG/DOM及31张总截图全部保全、记录SHA吻合（30张常规截图及1张失败截图）。这是文件存在/字节与原记录核验，本终审未重新视觉检查或HTTP取样。其余3次目标下载（库存ADMIN、生产R/ADMIN）未完成，R1不得据这5次计完整8次通过。

## 实际恢复链

业务 inspect SHA `e51b53a3441174f44f3d573afd8a8118c25cb9fafad393b9f185405f781cbcc1`；authorization SHA `8108d4be9c424facf35d7ffddf1959d3a264710ff0bc0e5560d62afe8a33f214`。inspect/rollback/commit保存的inspection字节相同，授权绑定最终审过的Python/checker/controller、原run/schema和11个generation targets。104个rowIds与唯一RD锁精确一致，12条缺失管理员日志及新增失败VOID完整推导未变。

- 实际 business rollback receipt SHA `5907380c7b91dc9e7db544164f13aa5b2905f89e5ec92cca6cfb608e29378336`：allRowsRestored/externalUnchanged=true，restoredLockCount1；事务意图实际90,684字节，小于120KiB。
- 实际 business commit receipt SHA `e07ff2179c988283e94eaf7ca069beeb969933b06474d0aa410cfbcfb0e5169d`：allRowsDeleted/externalUnchanged=true，deletedLockCount1；事务意图90,682字节。绑定同snapshot/auth/checker/104行/1锁，实际回滚前置由已审冻结程序强制。
- 8身份 closure SHA `9438bc681ec8b13ea96712e334033a8ad69c154502fe0d349ea4fbd41ff9a3bd`：8份逐actor回执与汇总逐项相同，精确原验签8 actor、全部closed且principalDeleted或absent，绑定上述真实business commit；没有新增身份或重开fence。
- final inspect SHA `8c4451a6f62e09d351ea6cb112e249048c116386933da6449a33a0317b074672`、auth SHA `9d8c6a03177fc2b38316c29396df8857d7d2d63e429d894a04f4173d968ef49d`：6自有角色、1精确自有grant、92表、105public；actor roles/grants/scopes/unsafeUsers均0，原schema OID1526312。
- 实际 final rollback receipt SHA `6a88dcbdafcfcdf59ae86d7c9b526b575b8871d3da75e2b930bb5b71ea1ec46e`、commit SHA `b44311d9e8fe48cd2e4178b7bbd803e80360fd6dac3e989a0d9f00ba25d624bb`：两者inspection字节同上述final inspect，snapshot/auth/checker及6role/1grant/92table集合完全匹配；allRestored/allRemoved与externalUnchanged分别为true。

root报告business/final controllers均正常stop并terminal exit0，随后独立release进程exit0；这些进程退出状态不伪装为本报告重跑或独立终端采样。

## release与原状态

`/tmp/a220-r3-release-recovered-01/receipt.json` SHA `1237cebc59e3a1beb4330e2f654452326f32cb3b66a98003d0a029a6b9b6de19`。原FAIL、parentSummaryPublished=false保持；auxiliaryActorsAbsent、ownedResourcesAbsent、artifactsRestored、residueFree、signedLedgerRemoved、canonicalLockRelocated均true。

独立核验：

- 95份原失败保全manifest SHA `b57ad84b3db4ab2527c689b375eb021c376774c38aa58f8e1d0c4015b8b165df`，释放后逐件再次匹配；7份恢复证据副本与来源SHA全部相同。
- artifact-restore-intent记录87个changed文件已保全；artifact-restored记录88个purged项目、residueFree=true。两者计数含义不同，不作相等要求。
- pre-release-safe-state引用同final commit/auth/已审release源码，读回ownedRoles/Permissions/Grants/Account/Schema全部0；publicTables105、原protected/publicLogs/admin/accountInventory/containersUnchanged均成立。此时8辅助actor已不存在，最后剩原parent墓碑的1个fence仍CLOSED/activeCount0，不能机械要求仍存在8个fence返回。
- ledger-removal-intent记录原8 actor、4380字节及原contentDigest，原验签ledger在真实闭合后删除。helper返回的私有恢复目录存在且权限私有；仅检查存在/权限，不公开含token的路径。
- `/var/folders/97/7tqts6sx2hl16hrmyjjzmy6m0000gn/T/jdy-erp-regression-suite.lock` 当前不存在，已由本审查直接只读确认。

恢复已经完成；自动子cleanup/父auxiliary/postflight的原失败不被改写为自动通过，也没有发布假的父PASS结果。工作区verification已按原baseline恢复，后续归档必须引用本次retained原始证据和精确恢复回执，不能拿恢复后的通用latest冒充本run。

## 验收边界

当前docs/12第3条明确允许后续其他失败保留并拆依赖，直接验收要求为真实跨域RA设置和安全收尾。本轮两者现均满足，支持仅验收A220-R3修复；第4条剩余一次归档检查、文档治理和本地提交仍由root完成。

A220-R1仍未完成四域8次下载/完整岗位入口，主A220必要97/唯一full172责任不变，整体12/18不增加；后续RD合法草稿夹具应保持独立包、原FAIL与未执行项不抵消。本审查不授权重跑full、不自动关闭R1/A220/A210或其他历史边界。
