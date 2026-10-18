# A224 全量准备：继续补实现与工程范围核定

当前Goal没有关闭。**上次停止是实现尚未完成，不是工具/权限拒绝。** 本轮在同一准备批准内新增安全的页面人工停点叶子adapter、修正A60弱密码重置分类、补出A119 Java资源来源，并具体量化完整接通所需范围。实际full仍保持阻断。原文41项检查和12文件描述是前轮有限交付快照，最新准备合同为43项；页面adapter最终离线合同为60项，当前差异总数15份且未提交。

## 本轮可执行适配与准确限制

- [页面人工步骤模块](../../scripts/helpers/regression-manual-password-step.mjs)可供将来已审核的本机driver调用，不自行启动浏览器/环境。导航到公开页面/弹窗后停下，输入、确认、提交和改密/重置后登录均由用户操作；仅观察请求URL/method、响应status/完成状态与公开文字，不读input/body/cookie/hash/storage、无trace/录像。错选ADMIN/self-reset、迟到回调、超时或公开结果不符拒绝。回调记录匹配不证明真实用户操作，模块始终返回原脚本/full/runtime授权证明false。
- 真实target/ownership/身份/fence enforcement仍由将来的受信driver提供；JSON或回调true不是权限。18原脚本有API-only负例、旧端点和secret观察器，不能只插await后继续。完整接入需至少18原源+共享adapter+runner，43处已核最低边界重写region只是下界。Weak-password UI提前拦截、401清会话、旧作废API或权限隐藏等未支持行为保留NOT_EXECUTED，不计原脚本PASS。
- A60:62–66的管理员弱密码重置400负例已补入联合/密码矩阵；其脚本早已属于18人工阻断。A119源绑定8Java类/34@Test，正常累积37身份/44账套/46schema/0新DB；清理成功且强制串行时1/2/2是条件峰值，当前不是硬墙。新已知非seed身份185、账套63、DB19均是小计，129身份项及161DB项仍未核，所有未知仍null。

## 实现缺口与未验证缺口分别列明

**未实现**：不可变真实target能力贯穿runner/auth/guard/preflight/lease/watchdog/SQLRedis清理；原子资源预算贯穿Node直接创建动作与Java/JDBC；全部18原脚本移除密码采集并安全续验；全172及transitive源全部显式目标。**未验证**：实际Docker daemon/container/image/StartedAt/labels/mount/network/ports、owned PID/start/cwd/proxy、真实清理和预算拒绝、用户真实页面续验。这些运行证明需要后续精确资源许可，本轮未探测或新建资源，不能用环境许可替代缺少实现。

## 必须明确的最小工程扩展

这不是系统权限拒绝，也没有把用户授权解释为最多若干文件。静态来源显示153入口有固定target文本、142有主origin引用，其中116有无env override引用、26仅fallback/env引用；计数包含断言，必须逐实际调用审查，不能全局替换。当前只改准备入口不足以接通。

最小顺序：①新增单一target能力并接runner/bootstrap/auth/preflight/child guard/Docker lease/watchdog/credential/fixture等至少10现安全文件，FD0–9不挤占，所有原保护保持；②逐实际origin/SQL/Redis/JVM调用显式用目标，保留formal-deny断言和源基线；③18密码脚本分流unsafe旧观察器并接人工页面动作，API负例另有明确接纳规则；④资源能力创建前原子reserve、累积不退款、未知/未闭合继续占用、清理额度独立；⑤修改backend/pom.xml及八选中Java测试/IsolatedAdminFixture等九既有Java源并新增test-only预算helper，约束JUnit并行/fork/失败后继续，绑定直接JDBC/service/schema/backup创建；⑥为全部外部writer、host浏览器/Java、文件容量、Redis键数/计费内存建立真实独占物理边界。

上述跨原回归与Java的工作已超出只改准备入口的小补丁规模，需父线程明确是否将同一三项目标扩为该测试工程范围；这是范围解释，不是自行声称用户禁止backend测试。拟仅允许scripts、backend/src/test、backend/pom.xml，不碰产品backend/src/main/frontend/src/正式配置；仍无环境/账号/full/commit许可。范围明确后先离线分段实施/review，再列可执行的准确资源审批清单；当前不能申请实际full或把旧7账号额度套到新172suite。

## 前轮有限交付快照

本阶段授权来自用户 Sentinel_a50242512008819196372604aeb967a7 对三项准备工作的“批准”：最小测试工具独占目标适配、密码人工停点、172项资源与权限清单。基线为 `05f87f6f3bac6d91d6f3fb4186606aa06955c03c`，开始时主仓干净。

当前结论是 **PREPARATION_PARTIAL_EXECUTION_BLOCKED**。完成了只读准备入口、运行前人工密码阻断及172项静态矩阵；完整独占目标绑定、页内人工续验和完整资源硬上限尚未完成，实际full没有准备就绪。原项目仍17/18，本阶段不记任何原脚本PASS、不创建资源或凭据、不接触正式服务、不commit/push。

## 已实现的最小工具

- `node scripts/run-regression-tier.mjs full --prepare-only` 只读取公开manifest、源码和矩阵，输出选择范围、人工项及明确缺口。它在执行helper导入、源基线捕获、锁、私有能力、health、fixture和child之前返回；`runtimeOwnershipVerified=false`、`readyToExecute=false`固定为false。
- 可加 `--target docs/plans/assets/A224-full-preparation-20261010/target-proposal.example.json` 校验一个公开目标声明。仅校验loopback、不同端口、非标准容器名、数据库标识和无秘密字段。样例中TBD名称及端口只是提案，未创建、未探测、未绑定任何资源；合法提案不能获取执行权限。
- 实际执行选择包含人工项时，整批在第一个child之前以 `REGRESSION_MANUAL_PASSWORD_REQUIRED` 非零停止。`full:continue`、continue选项、selected选择不能绕过。没有确认开关或超时自动放行，不替用户输入、确认或提交，不读取密码，不生成PASS/latest。
- 非人工的full子集及任何显式目标执行仍以 `REGRESSION_EXCLUSIVE_TARGET_BINDING_NOT_READY` 停止。原execution integrity、strictClean、ownership、SQL/Redis/FD/argv、session/fence和失败清理实现未被放宽或修改。旧smoke/area非人工路径仍保留原守卫，不代表已支持新的独占目标；本阶段没有运行这些路径。
- 矩阵绑定manifest及172份入口源码SHA，矩阵本身的SHA固定在受审测试helper中。摘要变化、未知选项和未分类选择拒绝，不能修改分类文件取得无人值守运行。

## 172项人工与资源矩阵

完整数据：[联合JSON](assets/A224-full-preparation-20261010/matrix-172.json)、[可表格阅读的CSV](assets/A224-full-preparation-20261010/matrix-172.csv)。分别保留[密码来源矩阵](assets/A224-full-preparation-20261010/password-source-matrix.json)、[资源来源矩阵](assets/A224-full-preparation-20261010/resource-source-matrix.json)及[资源静态摘要](assets/A224-full-preparation-20261010/resource-static-summary.json)。每行包含当前源码SHA、密码行为/停点、身份角色权限候选、账套、数据库/schema、Redis、后端/浏览器、文件/备份、清理来源及未核定项。

已确认18项需要人工：A58、A60、A65、A69、A70、A71、A72、A73、A74、A75、A76、A77、A105、A126、A136、A142、A196-password-security、A220。包括本人改密、管理员重置（含预期失败）、安全/通知设置当前密码确认及单据作废当前密码确认。初版14项漏了四个单据生命周期确认，修正后的18项以联合矩阵为准。一般反审核/删除弹窗不能无证据归为密码步骤。

停点目前是运行前停止整个原脚本，尚不是打开页面后可自动继续的人工适配。后续页内适配必须停在输入/确认/提交前；改密、重置后的新密码登录也由用户操作。只可观察授权的method/path/status、身份与公开状态，不读inputValue、request body/postData、密码哈希、cookie/header/storage state，不录trace/HAR/video或剪贴板，不把等待超时当操作批准。API-only密码断言也不能继续自动发请求。

A196既有六步仅按对应本人改密、管理员重置及随后人工登录行为引用，不能把A58/A60/A136/A196原整脚本、通知/策略/审计负例或27合同全计PASS。A196 migration的新库迁移及密码哈希转换单列，不等同人工正常链。其余154项也没有取得运行许可；静态未发现直接密码操作不等于完整transitive运行已放行。排除18项会产生selected结果，不能称172项完整full。

资源矩阵完成全部172行枚举，但完整累积/同时峰值仍未核定。已核普通路径小计：42个入口累计新增148身份、19账套、19数据库；这些不是full总上限，排除suite ADMIN及迁移库种子身份、部分Java测试等。A135单项52新用户；A220单项8身份、6角色、1账套。suite ADMIN为全目录权限，不是上一轮仅业务权限并集；一些专项修改新独占库的种子角色/安全配置。字段候选不是完整grant审定。1024 intent/4096诊断上限不能当审批预算。

清理有不同语义：owned tenant排空身份、恢复精确业务/metadata后才可RESTRICT drop；平台审计保留；suite故意保留禁用可复用tombstone。执行时应销毁整套本轮独占数据库/卷以清理这些合成残留，不能操作正式库或接管旧运行。Redis键数、文件容量、全部Java临时库和进程上限仍需核定；当前没有新建任何对象。

## 没有接通的真实独占绑定

目前172中115份直接写8080、129份写5173，此外有标准容器、数据库及Java固定25432。改环境变量、转发HTTP、假冒旧容器名或伪造health/source标识不能解决。

最小可行完整方案仍需沿现有能力机制增加一个不可变目标绑定，贯穿runner/bootstrap、auth/preflight、credential/fixture、guard、Docker lease/watchdog和清理shell，以及固定目标的各子脚本。现FD0—9已使用，新能力不能挤占它们。必须核真实daemon/container ID、image/StartedAt、run所有权标签、mount/network/loopback port、DB/user/RedisDB及自有PID/start/group/cwd/fingerprint、proxy与实际health；声明不是证明。

特别未完成项：lease shell仍固定 `-U jdy -d jdy_erp` 和Redis DB0；只改JS入口会使收尾错目标。HTTP/raw fetch/浏览器请求还需精确绑定与正式origin拒绝；不能mock、重定向或隐式放行。frontend来源应来自本轮自有公开启动回执和实际PID/cwd，而非读取正式进程环境。既有标准隔离脚本要求标准端口空闲且原容器已停，本阶段没有停服务或执行它。

这些不是本轮已实现或已离线证明的能力。当前避免大规模框架和未审全局替换，保持实际full停止，并将剩余贯通工作与所需负例列为明确缺口。已有真实A224四链/7职责证据及历史失败全部保持。

## 纯离线验证

新合同最终41项通过：manifest/172顺序/源码与固定矩阵摘要、四个易漏作废确认、迁移区别、continue与selected参数变体、未知/绕过参数拒绝、正式origin/容器/端口拒绝、秘密字段不回显、special文件拒绝。prepare-only在不提供Docker PATH且写入/网络/子进程均被离线probe禁止的进程中完整输出172项，不创建verification/锁或执行原helper。JSON读取使用只读no-follow FD、先验证regular及8MiB上限、读取时检查变化；源码分类仍只覆盖绑定的172入口与矩阵明确证据，不声称完整transitive审计。

首次合同发现立即exit导致大JSON stdout截断；错误原件保留，改为等待stdout排空后重验。复核随后提出公开JSON边界限度，做两文件精确修正并只重跑本合同。未运行旧业务/守卫Docker合同、smoke/area/full或后端构建。41项证明有限准备模式与fail-closed门禁，不证明实际runtime所有权、完整预算或任何原full检查PASS。HEAD未变，9份原安全工具保持，产品447摘要保持；12份准备差异未提交。

## 实际执行阶段授权清单：尚不可发起

以下条件全部明确后才可请求一次执行批准，不可直接把本文件当资源或full授权：

1. 冻结完成适配后的全部源差异、独立review、运行基线与真实目标所有权。当前HEAD仍05f87f6f、本阶段不得commit；实际full原有strictClean仍要求另获本地保存授权并形成干净已跟踪基线。
2. 列出本轮PG/Redis容器与卷/网络、前后端、浏览器及各临时库/进程的精确名称和累积/同时上限；身份/角色/grant/账套/schema、Redis namespace和文件容量也需硬上限。样例的两容器/两卷/一网络/两主进程只描述基础环境候选，不覆盖full全部资源，不能继续承诺最多7身份。
3. 仅项目合成种子和本轮独占数据，禁止正式数据复制、正式DB/Redis/安全设置写入；随机初始口令本机600/700且结束清理。18项人工适配或明确批准的证据接纳规则必须逐项审阅，不收集用户密码、不冒充原脚本通过。
4. 实际子检查清单仍来自manifest172；最多一次新full，失败原样保留，必要修复后仅定向补验；第二次full必须另批。运行前需先完成必要的自有环境准入/清理安全验证，不能用实际full试探未接通的守卫。
5. 清理只覆盖本轮资源及合成身份/data/口令；保留原容器、卷、网络、正式服务和旧运行。遇到旧suite锁或旧baseline拒绝时停止报告，不删锁、不改基线、不停止旧任务。

纯运行历史粗估1.5—3小时不包含准备、人工步骤、失败处理与收尾，当前不能作为准确总工时。预算：墙钟unbounded、Goal15000000、并发只读代理3/累计unbounded；本阶段授权提交0、full0、资源/凭据创建0。原项目17/18不变。离线合同结果和独立review回执在本轮workspace保存；它们只证明此有限准备工具，不证明未实现的运行所有权和完整full。


## 2026-10-11 A224 验收标准变更：累计验收（本段为当前决定）

用户已批准取消“同一轮完成全部 172 项最终 full”作为 A224 收口必要条件。原条款、旧 full 准备说明、历史失败及中间计数全部保留；本文此前“最终 full 必须运行／继续扩展全量工具”的表述为当时标准，本段替代其当前要求。停止仅为旧 full 条款而进行的通用工具扩展。

新标准为：156 条已独立复核、对当前源码适用的历史证据，加上 16 条必要定向目标（8 批），再加当前四链与七职责集成证据，以及最后一次来源适用性和精准清理的独立复核。必须全部满足后才能称“按变更后的累计标准验收”；不得称“172 项同轮 full PASS”。修改标准不豁免 16 条缺口，不把任一失败父结果改成 PASS，不扩大产品范围、F058/F066 状态或正式发布资格。当前原主包仍为 17/18，A224 尚未关闭。

逐条账本：`/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-remaining-applicability-20261011-01/evidence/APPLICABILITY-172.json`，SHA256 `64201e732d41103c5815b6e4acb9e7cbbc0eac4426f84e83b1c8a64653af042e`；8 批明细：`/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-remaining-applicability-20261011-01/evidence/REMAINING-BATCHES.json`，SHA256 `ffb36c23522797e0b587dde327869a2c66315c589169c16b860d76be65bdbb2a`。复核规则、31 路径源码差异与独立意见位于同包 `evidence/APPLICABILITY-RULES-V2.json`、`PRODUCT-DELTA-APPLICABILITY-V2.json`、`MAPPING-INDEPENDENT-REVIEW.json`；最终计数为 156 可复用／16 必补／0 未判定，先前 154／18 与中间计数保留为历史。当前四链职责证据见 `docs/验收报告/验收报告-A224-四链与职责权限定向验收-20261010.md`。

16 条分 8 批：A106；A112；A119 账套切换 UI＋完整隔离；A135 公共安全边界；A141/A142/A143/A147/A151 原生 tenant API 迁移段；A105/A126/A136 人工业务；A142 销售退货＋A220 岗位；A153（其余来源冻结后最后运行）。A196 六步正常人工链已接纳并清理，本次不重复。

累计标准仍缺少“同一整套顺序执行的相互干扰”和“整套资源峰值”证明，必须作为交付限制保留。单项／分批正确和现有四链集成证据不替代这两项证明。

决定来源：主对话方案 `Sentinel_7403645cdec88191b480108e59519e30`；用户回复 `Sentinel_2633cf03a654819184d011f10266b95a`：“可以。”；父线程 `01a10b09-8e86-719d-8b27-699e226760c6` 委派保留该决策。授权仅限路线及相应文档。本次 A106 独立单次包离线准备为 `/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-cumulative-a106-run-prep-20261011-01`；新资源、账号、口令、权限、真实服务请求、实际运行、full、commit、部署均为 0；实际范围仍需单独批准，旧 A107 授权和此次路线授权均不能启动 A106。
