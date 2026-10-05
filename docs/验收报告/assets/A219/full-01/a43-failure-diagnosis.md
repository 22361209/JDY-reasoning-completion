# A219 full：A43 精确筛选失败只读诊断

**结论：已确认的直接失败是 UI 请求丢失 keyword，因而没有任何返回响应满足 A43 的精确筛选条件。最强根因候选是“默认预设异步加载完成后覆盖已输入查询条件”；静态可达，实际网络序列吻合，但缺本轮预设响应/输入回读时序，尚不能宣布根因已由真实复现证实。不能将此降格为纯超时、后台无响应或仅有脚本夹具问题。**

本次只读取本轮父结果最后一项的白名单字段、A43及直接前端源码、三份相关迁移源码和指定基线的只读 Git 对照；未读取私有日志全文、未读取真实凭据值、未运行测试/API/DB/Docker/浏览器、未改仓库。

## 1. 本轮已证实的事实

来源：`verification/a219/full-01/parent-result.json`，SHA-256 `23d498b4fc6c34a16ec5715deafeb7cb1fef11876ef8e7ec5e6cf9921f954ac1`；`runId=571b08b32eb64b00a91afee52070b361`。

- 父执行 36/171：35 PASS，A43 status 1，135 未执行。A43 `2026-10-05T14:40:22.560Z` 至 `14:52:07.749Z`，705189ms（11分45.189秒）。错误为精确 UI list 响应等待 30000ms 超时；这 30 秒不是整个 A43 的总运行时间。
- `results[35].stderrTail` 的诊断记录含 5 个 GET 请求、5 个响应且均 200、0 requestfailed。五个 URL 的 keyword 均为空。最后三条的模块/动作/范围/操作人/对象类型/主体/日期/成功列过滤均已齐备，仍无非空 keyword。
- 请求序列的安全摘要如下；操作人只记“本 run 自有账号”，不复制身份、会话或认证字段。

|序号|keyword|其余筛选形状|响应|
|---:|---|---|---|
|1|空|page1、pageSize200、header、scope=current|200|
|2|空|增加 SALES、RED_REVERSE、sales_out、status=成功；尚无操作人/主体/日期|200|
|3–5|空|上述条件加本 run 操作人、USER、2026-10-05起止日期|均200|

A43 `1388–1423` 要求 keyword 精确等于本 run 红字单号，并逐项比较其余过滤字段；`1427–1436` 把不符合的响应排除。`1703–1714` 等待这个精确 matcher，故上述五个 200 均不能满足等待。根因不是“API没有任何响应”；也没有证据允许放宽或删除 keyword 断言。

## 2. 输入链路本身没有发现丢值逻辑

- `frontend/src/components/list/ListQueryBar.vue:5–10`：输入 `:value=keyword`，原生 input 事件立即 emit `update:keyword`，不是 change/blur 或 debounce。
- `frontend/src/components/DataListPage.vue:30–39`：`v-model:keyword=query.keyword` 绑定正确；`1235` 把当前 query 展开传入请求。
- `frontend/src/services/listApi.ts:137–140、399–403`：列表请求直接把 `query.keyword` 放入 URLSearchParams，没有为 operation-log 额外清空。
- `DataListPage.vue:1535–1537、1720–1724、611–614`：点击查询、应用日期范围、应用列筛选均重发查询，没有直接清空 keyword。

因此当前静态代码不支持“Playwright fill 天生不触发该绑定”或“请求序列化漏传 keyword”的解释。A43 `1689` 实际调用 fill 后没有 inputValue 回读，因此本轮仍缺已应用值的直接证据。

## 3. 默认预设晚到覆盖：最强候选

链路可从源码直接连通：

1. `DataListPage.vue:1171–1179` mount 时 `resetQuery(false)`，随后以 `void loadOperationLogPresets(true)` 异步启动预设加载并立即 `reload()`。列表切换同样在 `1119–1141` 重置后异步加载。
2. `listApi.ts:314–320` 等待预设响应及完整 JSON。`DataListPage.vue:1572–1580` 响应成功后若存在默认预设，直接调用 `applyOperationLogPreset`；没有“用户已编辑查询”的判定，也没有对这次预设加载的代次/上下文进行过期拒绝。
3. `DataListPage.vue:1596–1604` 用 `Object.assign(query, migrated.query)` 覆盖查询，其中包括 keyword；随后替换列筛选并发起 reload。`1659–1669` 会把旧 status 迁移为成功列过滤，并补 actorType/scope。
4. `V13__list_filter_preset_defaults.sql:19–26` 定义系统默认红冲审计预设；`V14__operation_log_default_preset_status.sql:2–5` 其内容为 keyword空、SALES/RED_REVERSE、operator空、sales_out、日期空、成功状态；`V15__list_filter_preset_role_scope.sql:10–15` 归 ADMIN。这里只确认仓库定义，没有查当前数据库内容。
5. A43 `1685–1689` 只等待 tab 可见、过滤器可见，就首先填写 keyword；随后才填其他条件。没有等待预设响应或默认预设应用完成，也没有在查询前再次验证四周异步行为结束。`page.goto(...networkidle)` 位于 `1671`，发生在点击打开操作日志列表之前，因此不覆盖稍后列表挂载发出的预设请求。

这提供了一个完整且与本轮相容的时序：页面可见 → 填入红字单号 → 默认预设响应晚到，把 keyword覆盖为空并产生第二条默认形状请求 → 脚本继续填后续条件 → 三次查询均保留空keyword。第二条请求的默认形状尤其支持这个候选；但现有记录没有请求时间戳/预设接口事件，不能证实它恰在 fill 之后发生。

**置信度分层：**“空 keyword 导致 matcher 永不匹配”为已证实、高置信度；“晚到默认预设覆盖该次输入”为中高置信度、仍待最小真实时序证据；“纯脚本问题，产品无缺陷”为不成立的既定结论。页面允许用户在预设加载期间输入，且晚到预设没有保护已输入条件，因此同一静态竞态也可影响真实用户；A43缺少初始化屏障是暴露条件，不能靠延长超时或二次fill就宣称产品问题修复。

## 4. 归属及证据缺口

指定主包起点 `6b50b3fc9618176bf652304715d2dcc5adbf72be` 与当前文件逐字节对照：A43、DataListPage、ListQueryBar、listApi、V13/V14/V15 七文件全部相同。故本次候选链路不是 A219/R2 对这些文件新引入的 diff；这只证明相关来源未改，不把本轮 FAIL 改写成历史 PASS。应保留为独立依赖诊断，不在冻结主包中顺手修复。

本轮证据缺口：

- A43 network 记录只监听 list/export 两路径（`1644–1668`），没有预设响应、加载完成时间、DOM/inputValue或默认预设消息；5/5成功响应不能证明返回内容满足本 run 单据断言。
- 失败发生在列表精确响应处，后面的渲染字段、详情、下载字节一致性和成功截图尚未完成；本轮没有这些验收证据。
- A43仅在 finally 完成后写通用结果（`2438–2461`），最终在 `2464` 重抛原错误。按 root 的当前实查，该通用结果已恢复为2026-07-16旧PASS；此报告未引用其 cleanup。到达最终重抛可说明 finally 流程已走完，但 cleanup异常可能只附在已被恢复的当轮结果中，因此不能据stderr只有主错误就宣称脚本原生cleanup全部成功。
- root 已确认父八收尾、临时lock消失、655/655 Docker完成且0pending、spawn完成；这证明父治理资源已收束，不替代缺失的当轮 child原生cleanup/精确业务行零残留明细。若另有当前run私有子结果副本或父治理白名单证据，可由root追加关联；本诊断不从旧PASS补造该证明。

最小后续证据应聚焦默认预设请求完成/应用与keyword输入、最终URL的先后关系，并保存独立run结果及失败DOM/必要截图。该建议不授权或触发本轮重跑；本次未执行验证、未提出源码改动。

**A219 唯一 full 已用 1/1，结果保持 FAIL；135项未执行不算通过，不重跑full。此只读诊断不关闭 A210/R17，也不更改旧五项RedReverse或A58边界。**

审查来源 SHA-256：

- `scripts/a43-operation-log-export-regression.mjs`：`1c45c37bfa3ee522b87f096cb3b9f95923cbf6fca121e09aeea8a1c924268a50`
- `frontend/src/components/DataListPage.vue`：`846b21d0f88a78b5024a88a4b3310f563de045263faf84fd4a7182f92f49e547`
- `frontend/src/components/list/ListQueryBar.vue`：`ae75e6cee1790ba62ab7cee52afb32ab245479d1da80c407aa9eb3daee8d52a9`
- `frontend/src/services/listApi.ts`：`429a5dd1f62047244047d2351f10adcfa66df54be672ca0949cd86590f5e165b`
