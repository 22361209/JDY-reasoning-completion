# A220 第二 full：A112 响应选择只读诊断

结论：已证明 A112 的响应等待谓词不足以绑定“精确单号查询”；本次实际被选中的 quote 响应 keyword 为空，因此现有严格断言正确拒绝。初始化响应被误取是与源码及现象相容的解释，尚未证明具体请求来源/先后，也未证明产品输入丢失或查询功能缺陷。建议按 record-and-package 独立 A220-R12，仅补 A112 响应选择及其直接反例；不先改 UI/权限/后端，不放宽断言或超时。

本轮仅文件读取、Git 对照与 hash 计算，未运行测试、包装器、API/DB、浏览器、Docker或运行态/进程检查，未读 private，未改 repo/verification；唯一写入本报告。未重审 R1/R2/R3。

## 本次正式事实与绑定

- 当前 HEAD：272d7d47dee4be27319bc0fdba52f38b9a1cd6c2。
- `verification/a220/final-full-02/parent-result.json` SHA256 `8c414b227b7c2e2ebca1539c9f998fad5bf86bf344b4900c37b1c5e4af566d1d`；run `5c16e44b2f09466f99f10de69cb26e61`，98/172 执行、97 PASS/1 FAIL/74 未执行。A112 为第98项，status1，entry 2026-10-06T16:58:02.250Z—16:58:10.133Z，7883ms。
- 唯一新 child `verification/a112-b9cb4447-2668-45e1-abf3-681af58f7c68-result.json`，SHA256 `1a9733f22a10a72b047bed22906893fa06d3e1858c060c8ef521f678b544ee27`，child 起止16:58:03.657Z—16:58:08.710Z。父 A112 stdoutTail 的 runId/resultPath/error/cleanup 与此 child 相同、时间在 entry 内。child.runnerRunId 实际为 null，不能宣称该字段建立父子绑定；本报告依据正式 entry tail、唯一路径/UUID及时间绑定，不借固定 canonical JSON。
- 实报错 `A112 exact filter must return the owned header row`，栈为 queryOwnedRow:187、主流程:378。第三个已记录 response 为 sales-quote-form-list、HTTP200、keyword空、page1/pageSize200/viewheader/scopecurrent、total1/rows1；唯一行 id `5ad7370b-0700-4858-90a3-fe45dcf83075`、billNo `XSBJ000004` 与本 run quoteFixture 完全相同。该合取断言中实际失败的是 keyword 不等于 billNo，不能描述成空列表、404或串入他人单据。
- 三条 listResponses 是 sales-order 空 keyword 导航响应，随后两条 sales-quote 空 keyword 响应。此数组只记录各次 waitForResponse 选中的响应，并非完整网络轨迹，没有请求起始时间/触发事件，不能用其顺序断言第二条 quote 就是查询按钮新发出的请求，也不能断言精确 keyword 请求根本未发出。
- screenshots=[]，checks 尚未形成，失败发生在第一张隔离截图之前；列表几何/滚动/resize/录单可见断言尚未执行，不可从此子结果承接其通过。
- child.quoteCleanup：identityVerified=true、精确 UUID/billNo DELETE 返回匹配、absenceStatus404、ok=true，无 browserCleanupError。这里直接证明 owned quote 的合同清理；不把这个字段泛化为所有业务表实时零残留。
- `verification/a220/final-full-02/closure-review.json` SHA256 `8a30fb2db81d99ef7ed8366de721964aed982b62cb708135c0385504e2ce06ef`：十项父闭合全true、safeToContinue=true、allPassed=false、parentPIDAbsent/canonicalLockAbsent/sourcePinsUnchanged/strictCleanEnabled=true、standardFullRunsUsed2。本代理承接该已闭合公开回执，没有另查运行态。第二full原 FAIL 与74未执行必须保留；此97 PASS前缀不替换主包原必要97的既有覆盖集合。

## 精确源码因果与边界

1. `scripts/a112-table-core-scroll-regression.mjs:163–181` 在 action 前建立 waitForResponse，但谓词仅要求 GET 和 `/api/lists/${listKey}`。这只绑定列表，不绑定该次查询。监听建立前已发出、之后返回的同路径初始化请求也满足此谓词。Promise.all 并不将选中 response 归因于 action。
2. `:184–193` 先 fill(billNo)，再调用上述宽谓词等待点击结果，随后才断言 keyword/header/total1/唯一行/billNo/可选UUID。这些严格断言应保留；错误位于选样过宽，不能删 keyword 断言以绕过。
3. 主流程 `:370–378` 导航后等待列头可见即查询 owned quote；列头可见不代表所有同路径请求完成。`frontend/src/app/App.vue:369–372` 使用同一 DataListPage 分支及变化的 listKey。`DataListPage.vue:1176–1198` 的 listKey watcher resetQuery(false) 后 reload；`:1344–1355` 的同步权限/上下文 watcher 同样包含 listKey并reload，且 git blame 归 A220 提交 fd985f8270a1ae8fe774234345fb16f74ceaebdd。这提供同一切换出现并行初始化请求的代码路径。`:1320–1322` 的 serial/context 检查是产品丢弃过时响应的守卫，不阻止测试先观察到该响应。
4. 正常查询链是 ListQueryBar.vue:5–10 输入事件更新 keyword，:43 发 query；DataListPage.vue:30–39 v-model/submitQuery、:1644–1647 page=1后reload、:1319传当前 query；listApi.ts:137–140发GET、:399–410将 keyword 原值及 view放入URL。这些源码未证明本次 fill 值何时/是否被 reset 覆盖，未证明网络哪条响应先后，不能直接定性为 UI 产品回归。
5. 静态 Git 对照证实首full来源34a1e44e至当前HEAD，A112脚本、DataListPage.vue、app/App.vue均无diff；A112在两端字节SHA相同。首full第51项A58即停止，因此那次没有执行A112，不能把“无diff”说成“以前已通过、只是环境抖动”。当前 A220 同步上下文 reload可能暴露旧测试宽匹配，但具体本次竞态归因仍待窄修后的真实证据；不能先指控R1/R2/R3或修改生产权限守卫。

## 建议最小实现与验证范围（未实施）

允许路径先限 A112脚本及一个直接纯匹配合同。可给 `listResponseAfter(listKey, action, expectedQuery = null)` 增加可选预期条件；queryOwnedRow唯一传入 `{ keyword: billNo, view: "header" }`，谓词仍匹配GET/精确path，并用 URL.searchParams.get 对这两项做精确等值。导航调用不传条件，维持原行为。避免对完整URL字符串做顺序或编码比较；保持监听注册在 click 之前。

不要把 HTTP200、total1、正确 row/UUID 放进响应等待谓词，否则真实权限拒绝/错误数据会被跳过而变成超时，掩盖失败。状态/rows形状和全部 owned身份/total/header断言仍在收到正确请求对应响应后执行。保留原超时、原点击次数、无sleep/重试；不提前网络空闲等待、不手工发API替代真实页面查询、不改清理。若UI实际只发送空keyword，窄谓词将按原超时失败，这正保留产品问题的可见性，不能自动宣称修复必然PASS。

直接反例应调用实际匹配实现，证明同GET/path的空keyword先返回不会被选中；错billNo、错view、错method/path均拒绝；精确encoded keyword及不同参数顺序接受。精确query但HTTP403/错误rows仍应被选中并由原断言失败，不得被matcher隐藏。用“初始化空keyword→目标keyword→晚到空keyword”的确定性模型验证选择，无需真实DB/浏览器重复诊断。

独立包正式激活、源码冻结及review后，只需要一次实际 selected A112：完整执行原owned quote/order隔离、header/detail行数、所有几何/滚动/resize/录单断言、截图和原fixture/父闭合。修后selected PASS只关闭这个依赖，不把第二full改PASS、不认定74未执行通过，不触发第三full。若仍失败，保留实际精确响应/阶段再判断，禁止自动第二次targeted或扩大UX改造。

## 来源 SHA256

- scripts/a112-table-core-scroll-regression.mjs：6ab46f49043474190597eadbc0da889da848209fdb0c7373e7ddb13301827a04。
- frontend/src/components/DataListPage.vue：76c361841e90b996ce701a45f89e766abbba6508e72a310dc44807168da361da。
- frontend/src/app/App.vue：20623050d59c76b7261486f54e3b7d97d292a0ca4a06b0d19771ec61efbcf0b6。
- frontend/src/services/listApi.ts：429a5dd1f62047244047d2351f10adcfa66df54be672ca0949cd86590f5e165b。
- frontend/src/components/list/ListQueryBar.vue：ae75e6cee1790ba62ab7cee52afb32ab245479d1da80c407aa9eb3daee8d52a9。

额度边界：A220标准full已2/2；第三full及超出主包10提交未授权。A220-R12拟独立full0，不承接未授权额度。当前诊断不是包激活、源码实施或实际验收。
