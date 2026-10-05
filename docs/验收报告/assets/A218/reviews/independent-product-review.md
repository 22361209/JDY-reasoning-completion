# A218 独立产品审查

结论：当前冻结 diff 未发现需阻止定向验收的代码问题。可以按已冻结矩阵执行一次后端定向、前端构建和必要页面/production 集成；本结论不是运行通过或整包验收结论。

审查者只实现新增 A218 browser 脚本，本次不自审该脚本的实现或安全性。独立范围为其他负责人写入的 production query/adapter、共享 request/controller/registry/read permission/CSV、前端列表与来源弹窗，以及新增/修改测试和 fixture 精确接线。未执行门禁、浏览器、DB 或服务；仅向 /tmp 写审查产物，项目保持冻结。

## 六项合同映射

| 冻结合同 | 静态结论与实施依据 | 待运行验证 |
| --- | --- | --- |
| 保留 PLAN 投产前估算、两型号16与库存10缺6、草稿详情 | ProductionKitQuery 原 rows/sql/quantity 代码未改；新 adapter 的 PLAN 分支委托既有 provider。旧 request/controller 重载均补 PLAN 缺省。A197 仅显式点击 PLAN，与默认 TASK 的界面决定一致。 | 旧 ProductionKitQueryIntegrationTest 5 方法；A197 真实旧聚合；DefaultSQL 既有130种key/view矩阵中kit适配器键变更后的直接方法。 |
| TASK 按活跃任务/活跃冻结用料，required-issued 聚合 | 查询仅 status=AUDITED、header OPEN/NORMAL，冻结行 OPEN/NORMAL；不读当前BOM需求，不用task.issued_qty套数或completed_qty重复扣减。按material UUID+冻结warehouse UUID分组；manual/root/child读取各自冻结行，保留来源UUID。completed_qty仅用于异常事实校验，未进入需求计算。 | 新TASK 19方法中的合并、套数不重复扣、重复来源、BOM/默认仓变化、多层追溯及header/line生命周期。 |
| 库存池仅一次比较，零行保留、退料/逆向与再次消耗 | demand先SUM净未领，stock按product/warehouse和当前inventory scope聚合，之后LEFT JOIN一次并GREATEST差额；不生成来源库存分配。无仓/停用/未审仓只获得0库存，不借默认或其他仓。没有过滤净未领0行。 | TASK数量矩阵；MaterialReturnAppServiceIntegrationTest新增实际退料审核/反审、领料红冲/红字反审链；新页面专项由其他负责人独立审查和root运行。 |
| 汇总后筛选/分页、只读来源、刷新与模式隔离 | 复用ListSqlQuery在完整聚合投影外筛选/分页，数量输出trim_scale(numeric)::text。detail无availableQty/shortageQty；分页唯一稳定id。adapter的RR只读事务覆盖验证和分页单次读取。前端不转Number显示数量，不显示跨单位总计；TASK/PLAN列偏好和筛选键分别保存；reloadSerial、mode及session/account context验证迟到响应。刷新/切模式/切账套即清行并关闭来源。 | TASK筛选/分页/导出/只读及真实并行库存更新证明RR的测试；A110/A198通用兼容；主页面实际错误/空态/快切/来源分页。 |
| 非法/缺失快照 fail closed，权限与tenant不跨界 | 缺失快照、负数、NaN/Infinity、超需净领、无效任务数量/完工最低保留、同组单位冲突、异常可用库存均在过滤前409并含任务号。新key精确登记production.task.audit，controller在header/detail/CSV任何查询前调用guard；adapter使用当前tenant JDBC及inventory scope，scope参数未用于跨账套。 | TASK schema/缺表和account scope隔离；真实持久FINANCE角色权限+MockMvc九个GET拒绝；controller mock权限测试确认查询服务未被调用；实际自有账套页面运行。 |
| 页面可理解、来源与API一致、收尾保留原资源 | 默认TASK、可切PLAN、明确已审/未关闭/未冻结及不预留库存；来源只读弹窗给任务/计划/用料行及三需求数，无写入/跳转。GET 409服务原因提取限kit，来源弹窗有独立loading/error/empty/retry、请求序号和unmount失效。fixture仅新增精确a218_main及独立入口，旧标签/账户生命周期/清理算法保持。 | 前端构建、真实页面截图/数量/来源、fixture/credential合同及runner身份/进程/保护数据/精确收尾。 |

## 共享接线与回归范围

- ListQueryContractRegistry仅新增精确kit-analysis-list→kitAnalysis，旧仓库/报废等key未变；ListStubStateGuard仅追加同key的现有production.task.audit。没有角色、权限目录或迁移扩展。
- request新增analysisMode保留原构造器；controller原签名保留为默认PLAN重载，唯一HTTP映射接受可选参数。非kit适配器仍走旧key和规则。非法kit模式由adapter 400拒绝，不能回落PLAN。
- CSV header/source/PLAN分别固定中文列；内部id/groupId不出CSV；TASK来源CSV无库存/缺料列；空CSV仍保留相同列头。数量直接输出精确字符串。新provider入口仍保留旧columnsFor重载，其他list分支不变。
- 前端共享文件的新增操作、样式、异常原因和偏好分支均收束在kit；原财务文案、生命周期动作、报废映射和非kit列表行为保持。通用风险安排A110与A198新跑。
- 既有A217 production覆盖适用性已逐项写入 `/tmp/a218-coverage-design.json` 和 `.md`：40项中4新跑、36承接；222直接输入绑定、127迁移输入。承接的9个变化直接输入对明确记录了隔离原因，没有声称整文件未变。所有旧父FAIL状态保留。

## 测试矩阵与边界

必需定向至少包含：新ProductionTaskKitQueryIntegrationTest全19方法、旧ProductionKitQueryIntegrationTest全5方法、MaterialReturn新增真实链1方法、A218KitReadPermissionIntegrationTest 1方法、ListStubController新增3方法、ListQueryContractRegistry直接方法、DefaultSQL all65DefaultKeysAndBothViews直接方法。若root冻结为整class执行，按实际方法数报告，不重复历史无变化A21746项。

源码层未发现需要追加业务实现的矩阵缺口。以下是执行证据尚未形成的边界，不能在报告中提前声明PASS：

1. root已启动集中后端44方法和前端构建，前端构建据root反馈PASS。后端01在编译阶段失败，0方法执行；4个必要新跑及后端修正后结果由root负责核实。
2. 权限测试使用真实持久角色/permission查询和MockMvc路由参数绑定，但CurrentSessionService角色为mock，未覆盖完整登录cookie/全链路HTTP过滤器；应按这一实际层级描述。真实身份与tenant运行证据由自有账套页面专项提供。
3. 新TASK细粒度查询测试用独立PG schema的冻结事实夹具；退料/红冲因果由新增真实MaterialReturn服务链补足。不要把人工更新数量矩阵描述为全部真实业务过账。
4. 本次没有独立审查A218 browser脚本；root及另一writer承担该职责。本次仅将其列为必跑项并核对文件身份，不为脚本安全性背书。
5. 未声称窄屏、跨页读取间一致快照、MRP/承诺分配、A219或历史full闭包。RR保证单次读取内一致，后续分页/刷新会读最新数据库，符合本包合同。

## 风险和结论

业务静态阻断项：无。root首次后端编译发现新测试第103行List<?> containsExactly(String...)泛型capture错误，0方法执行；作者仅把map结果显式String.class.cast，独立核验逆向替换这一处即可还原原冻结SHA，UUID数量和排序断言未变。修正后的编译/44方法结果仍由root验证。当前无已证实的新增业务P1/P2问题。保留执行中出现当前diff失败再精确修复的边界；既有A210/R17/full及A217-OUT-01不因本次审查关闭。

冻结复核：40脚本、222直接输入、127迁移及变更产品/共享源码未漂移；新TASK测试有上述单行授权修正。原SHA `93cfaf6620f939de62695f8d586c77dd34e663f0d688231bfa56041bb3d80817`，新SHA `69b9b40b4ae2efe6be11bc97f7fa34ddf50dd65c6c5845405b2fa41fc1f217f2`；适用性单独记录于覆盖JSON，不改原失败结论。独立审查可继续集中验收；通过、清理及归档后再作最终验收判断。

## backend-02 单方法失败窄修适用性（2026-10-05T03:41:10.608059+00:00）

据root运行结果，backend-02为43 PASS / 1 FAIL；唯一失败为新增 `MaterialReturnAppServiceIntegrationTest.taskNetDemandFollowsActualReturnAndIssueRedReverseTransactions`。原测试把 `issues.redReverse` 返回的红字草稿当作已审核，因而错误期望净已领0；实际仍为10。独立只读核对 `MaterialIssueAppService.java:787–814`：该方法以DRAFT插入红字表头、复制红字明细、记录CREATE_RED_ISSUE_DRAFT后返回，没有审核/库存过账。

本次修正仅在 `redReverse` 后增加两行：先断言草稿仍为净已领10 / 净未领0 / 可用库存40，再调用 `issues.audit(red billNo)`；原有审核后0/10/50及反审核后10/0/40断言保留。独立通过删除这两行还原原冻结SHA，确认没有夹带其他改动：原SHA `123fce84670c08b691b1b945e505432e98780c3f54668b196096c79c97b43b3d`，新SHA `0e5caed1f3c0a935b478341a8315a7eb12f4000f98f5d530920ab6839030a312`。这补齐了真实草稿→审核因果链，未降低业务断言，也未改变产品代码。

适用性结论：该两行修正成立；原backend-02的43个已通过方法仍可承接，root只需补运行上述1个失败方法并保留原失败记录。本审查未执行任何测试，补验是否通过由root实际结果确认。
