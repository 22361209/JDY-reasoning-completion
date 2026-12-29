# BLD ERP 接入 AI 助理

使用 Node.js 22 或更新版本，无需安装依赖。将本目录放到运行 MCP 客户端的电脑上。在系统设置的「开放接口（API 密钥）」中选定启用的账套和非管理员权限组。先只开需要的查询。完整密钥仅在创建时显示一次，保存在客户端密钥管理器，避免写入项目、日志或聊天记录。

将以下配置加入支持 stdio 的客户端，改成实际文件绝对路径和 ERP 源地址。通过客户端环境注入 BLD_ERP_API_TOKEN。跨设备使用 HTTPS，HTTP 仅供可信本机调试。

```json
{
  "mcpServers": {
    "bld-erp": {
      "command": "node",
      "args": ["/absolute/path/integrations/bld-erp-mcp/server.mjs"],
      "env": { "BLD_ERP_BASE_URL": "https://erp.example.com" }
    }
  }
}
```

共 21 个工具，包括 19 个只读工具和 2 个草稿工具。重启客户端，先调用 erp_whoami 核对账套和生效权限。用 erp_query_stock、erp_search_materials、erp_query_sales_orders、erp_query_purchase_orders、erp_query_production_tasks、erp_query_price_history 查询。page 从 1 至 200，size 从 1 至 100。客户或供应商价格权允许查相应价目，历史成交另需对应出库或入库读取权。登录后可下载 `/api/open/v1/openapi.json`。

## 按型号查供需和订单

调用 `erp_query_shortage`（GET `/api/open/v1/shortage`）可传 `{"q":"ZX-527","warehouseCode":"CK-001","page":1,"size":20}`。物料编码、名称、规格型号都能匹配，忽略大小写和首尾空白。只查已启用且审核的物料。仓库编码最多 80 字符，必须精确匹配启用仓库，省略时汇总启用仓库和未指定仓库的订单行。分页工具默认第 1 页、每页 20 条。

- 密钥范围和权限组都要有库存与销售订单读取权（`inventory.stock.view`、`sales.order.read`）。现货缺口为未发量减可用库存，净缺口再扣有权查看的采购在途和生产在制，两项最低为零。未发量按已审核、未关闭、未冻结的单据和行计算，取订购量加补发量、减短闭量和已发量后的正数。
- 有 `purchase.order.read` 才纳入采购在途。按采购执行查询扣除有效收退量，排除关闭、冻结、来源或收退依据异常等不可执行的采购行。未授权时 `purchaseIncluded` 与 `purchaseDetailsIncluded` 均为假，`purchaseInTransitQty` 为 null，采购列表为空。
- 有 `production.task.read` 才纳入生产在制。未审核、关闭或冻结的任务和母件行均不计，计划量减已完成量及已审核终废数量，最低为零。未授权时 `productionIncluded` 为假，生产数量为 null，任务列表为空。未纳入的供给列在 `excludedSupply`，对应 `purchaseInTransit`、`productionInProgress`。每类明细按交期取前 20 行，汇总包含全部符合条件的行。
- 库存和生产任务支持按 `q` 查规格并返回 `spec`。销售和采购订单可用 `product` 匹配编码、名称或规格，用 `dateFrom`、`dateTo` 单独或组合限定单据日期。任一行命中即选中整单，按行号返回最多 50 行，单据明细另限 30 KiB。请核对 `lineCount` 和 `linesTruncated`，交期和在途均按整单计算。未审、关闭或冻结的单据及行可执行余量为零。

## 按日期查销量、同比和客户排名

调用 `erp_sales_analytics`（GET `/api/open/v1/analytics/sales`）需要密钥和权限组都有销售订单读取权。下例按型号查今年至今的销量、金额、客户订单数、型号数，以及与去年同期相比的变化。去掉 `product` 可查所有型号，传 `customer` 可按客户编码或名称筛选。

```json
{"dateFrom":"2026-01-01","dateTo":"2026-12-29","product":"ZX-527","comparePreviousYear":true,"topN":5}
```

- 日期格式为 YYYY-MM-DD，起止日必填，包含首尾，最长五年。指定 `compareFrom` 和 `compareTo` 时必须成对提供，优先于去年同期。同比按两个端点各减一年，闰日对应 2 月 28 日。
- 默认 `basis=ORDER` 按已审订单量扣短闭数量，行金额同比例折算。已审且无需补发的关联退货在退货日扣减。出库红冲和需补发的退货不减订单销量。按 `basis=OUTBOUND` 统计实际销量另需 `sales.out.read`，沿用销售报表带符号的出库和退货。正向单数只计已审正数出库，不含已红冲原单。客户价目查询仍须另开 `master.customerMaterialPrice.read`。数量跨单位直接相加，请核对产品单位。
- 可传 `currency` 筛选 CNY、USD、EUR、HKD、JPY 或 GBP。金额为不含税金额，多币种时原币合计为空，按 `byCurrency` 查看。单币种和多币种对比均有 `byCurrencyComparison`。增长率为增量除以上期绝对值的百分数，保留四位小数。上期为零时增长率为空，趋势为 `NO_BASELINE`。
- `products` 和 `customers` 分别最多 50 条。金额榜 `topCustomersByAmount` 与数量榜 `topCustomersByQty` 按 `topN` 取前 1 至 50 名，默认 10。单币种按原币金额，多币种按已知本位币净额 `knownBaseNetAmount` 排名。缺少汇率或本位币净额的行数见 `missingFxCount`。多币种且数据不全时，已知金额仅是部分合计，金额榜为空，客户按数量排序。具体依据见 `rankingBasis`、`rankingNote`。
- 对比时先取两期全部客户，依据见 `changeBasis`、`changeNote`。多币种缺汇率时按数量增减排序，逐客优先用可比较的原币或本位币金额判断增减，仍无法比较才按数量分类。每个客户的 `changeBasis` 和 `changeCurrency` 给出实际依据。上期无正向单、本期有单计入新客和增长，反之计入流失和下滑。`customerChangeSummary` 为全量计数，`growingCustomers` 和 `decliningCustomers` 各取前 `topN`。
- MCP 在发送前检查有效日历日期、时间顺序和最长五年跨度，对比日期必须成对提供。所有字符串均拒绝 ASCII 控制字符（包括空字符 NUL 和 DEL），备注中的换行和制表符也不接受。

## 经营分析

以下十项都是只读查询，路径前缀为 `GET /api/open/v1/analytics/`。按密钥与角色的权限交集查询绑定的单一账套。不能指定其他账套。无权限的可选区块返回 null 或空列表，对应的 Included 标志为 false。结果超过 4 MiB 时返回 HTTP 413，请缩小范围。日期区间必须提供真实的起止日期，含首尾，最多五年。比例均为百分数，分母为零时留空。榜单参数 `topN` 默认 10，可选 1 至 50。分页从 1 到 200，每页默认 20，最多 50。

| 工具和路径 | 调用示例 | 读取权限 |
| --- | --- | --- |
| `erp_sales_trends` · `sales-trends` | `{"dateFrom":"2026-01-01","dateTo":"2026-12-29","granularity":"QUARTER","basis":"ORDER","comparePreviousYear":true}` | sales.order.read，实际出库、按期交付率和退货另需 sales.out.read |
| `erp_inventory_analytics` · `inventory` | `{"warehouseCode":"CK-001","q":"控制臂","dormantDays":90,"topN":5}` | inventory.stock.view，参考货值另需 master.supplierMaterialPrice.read |
| `erp_inventory_movements` · `inventory-movements` | `{"dateFrom":"2026-12-01","dateTo":"2026-12-29","q":"CP-001","warehouseCode":"CK-001","size":20}` | inventory.stock.view |
| `erp_bom_kitting` · `bom-kitting` | `{"productCode":"CP-001","qty":"20.5"}` 或 `{"mode":"TASK","billNo":"SC001","page":1}` | inventory.stock.view 和 production.task.read，试算在途另需 purchase.order.read |
| `erp_trade_and_margin` · `trade-and-margin` | `{"dateFrom":"2026-01-01","dateTo":"2026-12-29","currency":"CNY","comparePreviousYear":true}` | sales.out.read 和 purchase.in.read 至少一项，毛利另需销售出库和供应商价格两项权限 |
| `erp_purchase_analytics` · `purchase` | `{"dateFrom":"2026-01-01","dateTo":"2026-12-29","supplier":"轴承","product":"CP","currency":"CNY","comparePreviousYear":true}` | purchase.order.read，入库、准交和单价需 purchase.in.read，退货需 purchase.return.read |
| `erp_production_analytics` · `production` | `{"dateFrom":"2026-12-01","dateTo":"2026-12-29","workshop":"冲压","product":"CP","topN":5}` | production.task.read、production.document.read 至少一项，路线另需 production.routing.read |
| `erp_outsourcing_analytics` · `outsourcing` | `{"vendor":"热处理","product":"轴"}` | production.document.read，可选成对起止日期 |
| `erp_quality_analytics` · `quality` | `{"dateFrom":"2026-12-01","dateTo":"2026-12-29","product":"CP","topN":10}` | quality.inspection.view |
| `erp_boss_brief` · `boss-brief` | `{"window":"WEEK"}` | 下列晨报区块任一读取权限即可，无需审核权限 |

- 销售和往来可按 `product`、`currency` 筛选，`customer` 仅筛销售，`supplier` 仅筛采购。销售趋势默认按订单和月度（MONTH），可切换 OUTBOUND 和 QUARTER。按有交易的期间列示，去年同期单列。畅销金额榜沿用销售统计的汇率规则。滞销指所选条件下净销量为零的启用、已审可销售物料。分类占比按数量和可比金额分别计算。分类占比、库存分类分布、仓库分布和分分类货值各最多 100 行，是否截断见对应的 `*Truncated`。
- 今天以账套时区为准。逾期按截至今天尚未发完的有效订单统计，不受订单日期限制。按期交付率以区间内截至今日到期且有交付需求的非冻结订单行为分母，按交期内有效出库足量的行数计算。仅已审核报价按报价日入选，转单以同客户已有来源关联的已审订单为准，未成交榜只列仍有效且金额可比较的报价。退货率为已审退货数量除以有效正向出库数量。
- 库存按启用仓查看。安全库存按仓与物料比较可用量（现存量扣除锁定量），按可用量计算低限缺口和超上限数量。分类、仓库分布和参考货值统计正结存。无动销天数取所选仓库范围内最近一次正式出入库距今天数，默认 90 天，支持 1 至 3650 天。无流水时日期和天数留空。它不表示库存批次库龄。收发查询按业务日汇总，历史缺日期时按账套时区取记账日，测试和零变动不计。最近 50 条流水覆盖整个筛选范围，不随物料分页变化。
- 齐套试算只传物料编码和正数数量，最多四位小数。展开当前已审启用的用料清单，汇总底层领用件和固定损耗，按启用仓可用量加获授权的采购在途计算整套产能。遇到循环、失效引用或超限时拒绝试算。子件和瓶颈各最多 100 行，先计算再截断。现单排除冻结计划、冻结计划行及冻结任务母件，用 PLAN 或 TASK，可按 `billNo`、`q` 和分页查询，按每单无缺口的用料组占比计算齐套率，任务按冻结用料扣净已领，现单不预支在途。
- 销售出库扣已审核销售退货。采购入库需另具 `purchase.return.read` 才扣已审核退货，否则 `returnsIncluded=false`，仅列已审核入库总额。红冲按原单和红单实际日期、符号计入，不含收付款核销。估值和毛利使用件类管板核价卡目标价、最近有效已审入库单价（仅具 `purchase.in.read` 时可用）、供应商价目依次取可用的不含税单价，缺价不按零计算。压货榜按币种分列。毛利仅计单位一致且收入和成本均有本位币依据的行，两期用相同的当前参考价，缺失行数见 `missingCostLineCount`。这两项均为经营估算，不能作为财务移动加权成本账。

### 采购、生产、委外、质检与晨报

- 采购按单据日期统计已审、未作废、未冻结的正向订单行。单币按原币，多币按完整的已知本位币净额排序，缺汇率时保留分币种金额和数量榜，金额榜留空。同比包含新增和流失供应商。逾期按当前可执行在途、交期早于账套今天统计，最多 50 单，`truncated` 表示还有更多。准交率按区间内截至当天已到交期的有效订单行计算，交期内足量入库才算准交。价格只比较同物料、同快照单位、同币种的最近两笔有效入库行，红冲及被冲销入库不参与。入库总额仅在有退货权限时扣已审退货。退货率按区间已审退货量除以正向订购量，退货榜按数量。
- 生产任务按账套创建日选取已审非冻结母件，达成率为完工量除以计划量。逾期按在制余量扣除终废后判断，最多 50 单。生产单据权可查材料报废、完工终废、委外报废、毛坯池报废四个独立分组，按车间与物料组合排名。外协没有内部车间，按车间过滤时不计入。工艺路线统计启用的单品和共用模板路线，工序分布还需任务读取权，表示当前在制任务所绑定路线涉及的工序，不能据此判断实际工序进度。
- 委外按外协厂与物料查正结存，按已审未关且有未入库余量的工单查在制与逾期，各限 50 单。现网工单无独立冻结字段。日期仅影响同期已审发料、收货、退货、退料及两种报废，省略时 `periodSummary` 为空。现网一期未启用委外加工费结算台账，本接口仅提供委外加工在制与外协厂毛坯池数量追踪。
- 质检按审核时间统计，未审核或历史无审核时间的记录采用开单时间，排除已丢弃草稿。合格率仅计已有结论的报告。超差项仅取当前版次各样本最后一轮读数。最近不合格报告限 50 条，未闭环待办按当前仍不合格的报告关联到每条开放待办，不限开单日期，最多 20 条。
- 晨报默认 `TODAY`，`WEEK` 从周一开始，`MONTH` 从月初开始，截止账套今天。销售订单、实发、库存、采购订单、生产任务、委外、质检依次需要 `sales.order.read`、`sales.out.read`、`inventory.stock.view`、`purchase.order.read`、`production.task.read`、`production.document.read`、`quality.inspection.view`。仅有出库权时读取顶层 `outbound`，`sales` 为空。两项都有时也可读 `sales.outbound`。新审按最后一次成功审核日志计，缺日志不推算。销售净量和金额扣短闭及关联的无需补发退货。库存按启用仓可用量判断并按物料去重。逾期、草稿、在制、结存和待办均看当前状态。
- 通过 `includedSections`、`excludedSections` 确认晨报可见范围。各查询按 `*Included` 区分未授权与空结果，按 `truncated` 或 `*Truncated` 判断截断。日期不合法、跨度超过五年、越界参数、空白或控制字符由 MCP 在本地返回 `-32602`，不向服务端发送请求。

## 建草稿

只在用户确认往来单位、物料、仓库、数量和单价后调用 erp_create_sales_order_draft 或 erp_create_purchase_order_draft。需要同时勾选允许草稿、订单读取和对应建草稿权限，所选权限组也必须有这两项权限。partnerCode 为客户或供应商编码，人民币不含税，税率填百分数，默认使用账套当天。

```json
{"partnerCode":"C001","lines":[{"productCode":"P001","warehouseCode":"W01","qty":2,"unitPrice":30,"taxRate":13}],"idempotencyKey":"client-order-20261229-001"}
```

服务自动生成并回传幂等键。建议提前按业务单生成唯一键，超时或重连重试须传原键及相同内容。同一密钥下，跨销售与采购复用同一幂等键或同键不同内容返回 409。数量、税率最多四位小数，单价最多六位，整数部分最多十二位，建议用十进制字符串传值，例如 "100000000000.000001"。单行请求上限 1 MiB，ERP 响应上限 4 MiB。重放返回原创建回执，当前状态请查订单。无审核人时不建单。系统按账套人员目录顺序选第一位有读取和审核权限的人员，采购发送审核待办，销售发送带单号的手动待办。由真人在 ERP 核对并审核。

401 请核对密钥有效期与账套状态，403 检查权限和账套，429 等下一分钟再试。密钥遗失应立即吊销并替换。
