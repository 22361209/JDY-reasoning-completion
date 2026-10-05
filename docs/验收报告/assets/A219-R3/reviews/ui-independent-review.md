# A219-R3 默认预设输入保护：独立只读审查

结论：**当前三文件候选静态审查通过，剩余阻断发现 0。** 首轮发现的两个“无值变化提交不计用户操作”入口已由 root 窄修，并经本代理只读复核关闭。此结论不等于构建/真实页面/四项标准门禁通过，也不改变 A219 原 full FAIL/1/1、整体11/18及主包未验收状态。

范围：相对 `c4e688e3` 的 `frontend/src/components/DataListPage.vue`、`scripts/a219-r3-log-preset-contract.mjs`、`config/regression-manifest.json`；证据为 `verification/a219-r3/baseline-reproduction.json`、原 `preset-contract.json` 与新 `preset-contract-02.json`。A43另一代理未完成稿不在本次审查范围。仅阅读源码/现成证据、离线SHA/JSON对照及只读Git diff；未改仓库，未运行测试/API/DB/browser/服务。

## 发现与关闭

| 首轮发现 | 原始证据与影响 | 当前关闭依据 |
|---|---|---|
| 日期空值清除/确认缺少显式用户修订 | 首轮组件SHA `afaaf080...` 的 `applyQueryBarDateRange` 仅赋值后reload；日期本已为空时，ListQueryBar的清除/确认仍会提交，但watch不触发，晚到默认预设仍可覆盖查询和列筛选。旧16项不调用此函数 | 当前日期入口赋日期后调用真实 `submitQuery()`；该函数只在日志路径递增revision，然后保持page=1/reload。18项新增“Date clear or confirmation with unchanged empty dates...”调用AST抽出的真实日期函数，并断言默认keyword/列筛选未落下、只提交一次 |
| 列筛选无变化提交缺少显式用户修订 | 首轮 `useListColumnFilters` 回调仅page=1/reload；清除不存在的过滤或确认相同值不改响应式状态，旧默认仍可生效。旧“添加后删除”合同只能覆盖发生过变值的场景 | 当前实际参数改为 `useListColumnFilters<ListColumn>(submitQuery)`。新测试从该实际调用AST读取第一个参数并执行，而非在测试中手写revision递增；断言相同的keyword/列筛选保护与一次reload。原helper在apply/clear后都会调用afterFilterChange，路径连通 |

以上属于本包已承诺用户操作保护的遗漏，已关闭；未要求修改共享过滤helper或扩大产品范围。

## 其余核对

- **用户输入/改回/清空**：实际 `snapshotOperationLogQuery()`包含keyword/module/action/operator/targetType/actorType/scope/dateFrom/dateTo，配合实际列过滤快照进行deep、sync watch。同步修订计数在每次变化发生时增长，改值后改回不会仅因最终值相同而被视为未操作。reset/submit/manual apply又有显式计数，覆盖不变值意图。
- **正常默认与手动预设**：load在请求前捕获revision；当前响应可以更新可选预设列表，但只有revision未变才自动套默认或默认无结果reload。手动apply显式递增revision，继续沿原migrate/query/columnFilters/scope/reload路径；晚到默认不会再覆盖已手动应用的条件。失败fallback也受同一revision限制，不隐式提交用户正编辑的查询。
- **请求代次和ABA**：每次load先递增serial；`watch(masterListContext, ..., {flush:'sync'})`在listKey、session key、tenant发生变化时同步作废旧serial。即使A→B→A回到相同context字符串，旧serial仍失效；请求后同时检查serial/context/isOperationLogList，且检查位于任何预设state/localStorage写入之前。
- **卸载**：新增onUnmounted回调递增serial；已发出的预设响应返回后不能写旧state/cache。合同调用抽出的实际回调体验证该守卫；它不是完整DOM卸载测试，不能替代真实页面生命周期验证。
- **会话/账套切换**：新增日志分支先清预设选择、resetQuery，再为新context启动预设和列表加载；旧请求在同步context watcher已失效。此分支静态路径无明显缺陷。合同直接覆盖的是context失效守卫，未抽取整个旧会话watcher或完整mount/list切换watcher，故不能称已验证全部组件生命周期/新上下文网络加载。
- **非日志路径**：revision增加仅由日志操作触发；新context serial为局部数字，不影响非日志query。日期/列筛选改为submitQuery后，非日志执行仍为page=1+reload，与旧回调相同。原kit/master-data会话分支保留；没有修改列表请求/后端权限/tenant/过账规则。
- **manifest**：离线JSON对比仅 `areas.system` 加入已存在的A43/A44/A45/A49四条，无删除；其他area、smoke、exemptions及full完全相同。full仍171条且无重复，不增full额度。

## 测试真实性与证据适用性

合同脚本以TypeScript AST从实际 `<script setup>` 抽取当前12个命名函数、2个修订/代次变量、3个真实保护watch/hook；使用项目实际Vue的reactive/ref/computed/watch/effectScope执行编译后的源码。新增列筛选提交入口也来自实际调用AST。**核心修订判断、过期响应拒绝和应用逻辑没有被测试复制为假实现。**

边界替身为可控fetch Promise、reload计数、localStorage、onUnmounted注册及必要UI状态；列过滤快照/替换为小型夹具（当前与实际helper的相关快照语义一致）。测试不是完整SFC挂载、浏览器事件派发、HTTP/tenant授权或业务清理验证。已有证据的limits如实写出这些边界。

- 基线报告2项：source SHA与 `c4e688e3` 原组件逐字节SHA相同；证明旧实际函数在受控异步情况下覆盖输入/ABA旧响应可生效，不重建原A43运行时序。
- 原候选16项文件保留；对应首轮组件SHA，不能继续冒称覆盖本次窄修。
- 新候选18项文件 `preset-contract-02.json` 的source SHA与当前组件完全匹配；列出两项新增无变化提交合同及其余16项。审查方未重跑，结论依据现成执行报告、当前脚本及源码适用性对照。
- 构建02与真实A43/A44/A45/A49仍须按已冻结任务包完成；本审查不引用另一代理的未完成A43稿，也不提前判断完整收尾。

## 当前来源指纹

- DataListPage.vue：`52f66cd7e83dd87591233ad3d81787abbc59bb3e34207c5d0f6434c552783696`
- a219-r3-log-preset-contract.mjs：`a78c1348f7c54ae7bf4a705307f2d85c5cbaa04227d7eb78ec8f04318be06522`
- regression-manifest.json：`9d1dcb4d4ddd4d3f80a6d006a4be706d5ba5eaaba07b10e2537c0969d6ce9ba7`

本报告仅写入 `/tmp/a219-r3-ui-independent-review.md`。
