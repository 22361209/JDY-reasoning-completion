---
taskKind: governance
roadmapItemIds: []
roadmapGateId: null
taskId: A227-02
timeBudgetMinutes: unbounded
goalTokenBudget: 15000000
maxCommits: 10
maxConcurrentSubagents: 3
maxTotalSubagents: unbounded
maxFullGateRuns: 0
outOfScopePolicy: record-and-stop
---
# A227-02 A86逐断言映射与数据库等价部分

状态 accepted。2026-10-26 上海开始，基线main `e4097b7c`，工作区开包前干净。沿用 `user_authorized_20261025_all_tests_time_governance` 和[全范围目标](a227-all-tests-time-governance.md)；A227-01已独立验收提交。本包只闭合A86能够由真实DB测试等价承担的部分，不能替代真实登录/HTTP边界、浏览器交互或全项目测试治理。

## 范围及通过条件

1. 对当前A86每项断言建立准确来源、可复用证明、缺口及目标层映射。当前db:pilot用直接SQL建草稿，不能冒称证明业务保存；精确中间库存/流水也须补齐。
2. 在既有InventoryFormalPostingTraceIntegrationTest内增加一个聚焦的其他入库保存→审核→反审核测试，优先复用已有fixture/服务/精确流水断言。声明mock会话与真实事务/数据库边界；保留未替代的UI与认证义务。
3. 在唯一regression-manifest登记db:a86层，复用已验收的A226专属tmpfs PostgreSQL、动态端口、来源/进程/清理runner；不启旧smoke或改原服务。新增时间登记只维护元数据，不建立第二归属来源。
4. 一次目标DB运行证明实际选中方法通过、真实库资源关闭与准确清理，并记录准备/执行/清理/总耗时及工作量。旧A86历史64.649秒只作历史参照，不构成同条件提速百分比或完整替代结论。第一有效反馈、完整阶段接线、HTTP/UI及新旧同条件对照留后续包。

允许修改：本包与总计划、docs/09、docs/12、本包逐断言矩阵及最小报告/索引、backend/src/test/java/com/jdy/erp/inventory/application/InventoryFormalPostingTraceIntegrationTest.java、config/regression-manifest.json、config/test-execution-policy.json；另含新增层准入所必需的scripts/validate-regression-manifest.mjs、scripts/helpers/regression-full-preparation.mjs及scripts/tests/a227-layer-manifest-compatibility.test.mjs（只增加准确新层名及新manifest字节摘要兼容，不改运行权限/历史矩阵/旧成员）。若需要改共享runner执行流程或业务实现，先收束本包证据并另立明确依赖包，不在此diff顺手扩展。

明确不做：旧A86业务执行、旧smoke/area/full、原服务启停/改端口、原数据库读写、共享runner重构、业务修复、断言删减、A225、历史清理、push、部署。

## 执行策略与资源

墙钟与累计子代理unbounded；Goal规划15,000,000持续累计（不重置已用636,887）；最多10提交，目标1；并发3子代理，全部无历史委派。主执行者唯一写docs/config，测试类如委派明确唯一写者。full0，既有AGENTS停止条件保持。

门禁：一次针对性db:a86（同一方法含阶段断言，Maven离线缓存，禁止隐式下载）；一次manifest/新增时间登记及旧full列表只读校验；一次新层准确manifest兼容纯合同；本包映射与实现一次独立review，修复后仅针对失败或改变部分复验。文档只检查新变更链接/索引和任务元数据，复用A227-01已测2236既有缺链，不重复全量历史检查。

资源意图：复用A226 runner固定任务根`verification/runs/A226/<UUID>/`及准确资源账本，结果明确归属本包A227-02。该已有入口仅支持这个根，复用其受验收保护比另写临时驱动更符合现行规范；本包仅此一个执行根，不在/tmp或其他根散落。创建前由runner登记意图，创建后登记一只专属PG容器ID及动态端口；tmpfs无新增持久卷或网络。Maven构建、原始日志、凭据和临时文件均在此根并正常结束时准确清理。运行前检查已有A226未关闭run，只保留本包最小脱敏回执；资源不能确认时停止，业务与清理分判。

## 开包前置观察

Docker Desktop当前socket缺失，未启动真实门禁或创建资源；已缓存Maven可用，已有148个A226运行resources.json清理均PASS、无活动租约。首次只读探测误用了state.json，纠正为runner实际resources.json后得到上述结果，不将错误文件名造成的ENOENT记作资源未关闭。启动Docker可能自动恢复原容器，已依据现行分层回归不启动原服务边界请求用户确认，代码/静态审查继续。

新层注册所需最小依赖：现有manifest validator只准入fast/db:pilot/db:core，历史full准备器只准入准确旧字节摘要。新增db:a86同时扩展准确层名和一个经审核的manifest摘要，继续按删除layers及末尾A226 exemption后严格匹配原历史摘要，不改历史矩阵；用纯正负合同证明无无关改动获准。这属于本次新增层引入的必要兼容工作，先补充本包路径及门禁再实施。

## 2026-10-26执行前检查点

代码、逐断言矩阵及db:a86准确层准入已实现；新增纯兼容合同2/2 PASS（45.592ms），manifest校验、完整172项full只读列表、时间登记1,012入口（948 unmeasured、64 blocked、性能false）及新文档链接/空白检查通过。独立代码审查无阻塞P1/P2；映射补审发现1项原/新增断言口径P2，已将头备注及完整审核行快照明确标为本包补强，并获定点复核关闭。未运行真实DB、未编译测试、未创建本包临时资源，不能称本包验收完成，不提交未获真实验证的测试。Docker启动确认仍待用户输入，Goal保持active；批准后才启动Docker、核对原容器及镜像，再运行唯一db:a86门禁。

## 2026-10-26阻塞复核

同一Docker前置连续三个Goal轮次仍不满足；最后一次真实docker info确认API socket缺失，启动可能恢复原容器的确认仍未收到。当前可独立完成的代码、静态兼容门禁及独审已完成，真实DB/编译/本包资源创建均0；不通过重复检查或缩小目标冒充进展。现按Goal阻塞规则登记受阻，保留未提交diff和全部后续义务；获得启动确认或环境已就绪并恢复Goal后，先核当前环境再继续唯一db:a86门禁。

## 2026-10-26用户恢复执行授权

用户明确回复“允许启动 Docker 并核对状态”，授权user_authorized_20261026_docker_start_and_state_check：可以启动/Applications/Docker.app，并核对它按既有配置可能自动恢复的原容器。此前Docker启动阻塞已获输入解决；这不授权额外修改或手动重启原服务、修改原数据或扩大full次数。按已审查db:a86继续真实验证，业务与准确资源清理分别接纳。Goal工具卡片仍显示blocked，本轮按用户新授权继续执行，不伪报其已自动恢复计量。

## 2026-10-26首次真实调用的前置失败与依赖

Docker已就绪，原PG/Redis仍exited；本地postgres:16镜像可用。唯一db:a86调用在旧run准入处抛ROOT_IDENTITY_CHANGED，未创建本轮run根/PG/构建目录，未运行JUnit；租约1ada0628-84cd-498a-b05c-6d4ce84bfe87创建及释放链完整，active-run缺失。148个旧root仅device从16777230变16777231，inode/uid/kind保持；历史回执不受Git跟踪且清理148 PASS，业务81 PASS/49 FAIL/18 NOT_RUN保持。推断与系统重启有关，未记录旧卷UUID，不能称已证明具体原因。

该既有入口问题独立登记A227-02-D1。A227-02实现等待依赖，暂不验收/提交。资源意图：由主执行者将本包准确11个改动/新增路径保存为一个带A227-02标签的Git stash，记录准确commit身份；D1独立验收提交后恢复该stash，核对每个路径后仅删除这一个stash引用。verification历史根和失败租约账本均不进入stash、不清理或改写。此操作用于一次只激活一包并保持独立提交，不改用户数据。

## 2026-10-26 D1交接完成与父包恢复

依赖D1已独立验收提交`7e76861f`。本包准确stash `b9915c886435e31c6953ec63262cdff16e6c8135`的7个源码/新增文件逐字节恢复核对，4个共享元数据按base/HEAD/stash三方合并，保留双方登记与历史段落；合并后1,013入口。冲突标记/未合并索引均0，diff空白检查通过后仅删除该stash引用，其他stash保持。父包重新为唯一活动任务；D1代码、运行资源和Git保全交接闭合。一次性内存Git读取因默认1MiB缓冲不足中断，调为有界8MiB后完成；没有改动历史回执或新增临时文件。下一次db:a86为依赖修复后的受影响复验，保留首次业务前失败，不算重复成功门禁。

## 2026-10-26第二次真实调用与镜像引用依赖

run `70cd878b-8ece-4942-944c-1ed2cbba0ac2`业务准备FAIL、JUnit 0、清理PASS，总546ms；三个空准备目录已删除，未创建容器。原PG/Redis身份与停止状态保持。只读定位为Docker短引用`postgres:16`无法inspect，而完整`docker.io/library/postgres:16`及准确缓存ID可成功且一致；不推断daemon具体内部原因。另立A227-02-D2，仅将镜像查询改为完整引用、保留准确ID create和pull=never。本包暂挂，准确11路径保存为单独stash，依赖独立提交后核验恢复、仅删除对应引用；不下载镜像。

## D2交接完成

D2提交6b57c58c；父包8文件逐字节恢复、3共享元数据合并，11路径完整保全，diff检查通过后仅移除准确stash de72b9b02b5f1f0667f06b33313da117463d2e49。D1/D2均已独立验收并完成Git交接。下次调用为镜像解析修复后的受影响db:a86复验，前两次业务前失败保持。

## 最终验收

准确run 1fc379f7-215a-43d1-88e3-f78fe19b567d，指定方法1/1业务PASS/清理PASS；实际runner内部总15,436ms、方法149ms，时间口径限制保留。559来源绑定一致，1,021准确删除目标、专属容器、进程/句柄及租约均经独立只读验收；原PG/Redis保持exited与原身份。代码与矩阵独审无剩余P1/P2。1,013入口登记（949未测64未决）保持，整类不冒称measured。D1/D2独立依赖及两次Git交接闭合；前两次业务前失败保留。见[验收报告](../验收报告/验收报告-A227-02-A86数据库等价部分-20261026.md)。本包1个本地提交，full/push/部署0；下一包独立HTTP/UI环境，全目标未完成。
