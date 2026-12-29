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

共 11 个工具，包括 9 个只读工具和 2 个草稿工具。重启客户端，先调用 erp_whoami 核对账套和生效权限。用 erp_query_stock、erp_search_materials、erp_query_sales_orders、erp_query_purchase_orders、erp_query_production_tasks、erp_query_price_history 查询。page 从 1 至 200，size 从 1 至 100。客户或供应商价格权允许查相应价目，历史成交另需对应出库或入库读取权。登录后可下载 `/api/open/v1/openapi.json`。

## 按型号查供需和订单

调用 `erp_query_shortage`（GET `/api/open/v1/shortage`）可传 `{"q":"ZX-527","warehouseCode":"CK-001","page":1,"size":20}`。物料编码、名称、规格型号都能匹配，忽略大小写和首尾空白。只查已启用且审核的物料。仓库编码必须精确匹配启用仓库，省略时按物料汇总全仓。分页工具默认第 1 页、每页 20 条。

- 密钥范围和权限组都要有库存与销售订单读取权（`inventory.stock.view`、`sales.order.read`）。现货缺口等于未发销售数量减可用库存，净缺口再扣采购在途及有权查看的生产在制，两者最低为零。销售按已审核、未关闭的订单和明细行计算，取订购量减已发量的正数。
- 采购在途沿用库存快照，统计已审核采购订单尚未收到的数量。采购明细仅列未关闭的未收行。缺少 `purchase.order.read` 时仍有在途汇总，`purchaseDetailsIncluded` 为假，采购列表为空。
- 有 `production.task.read` 才纳入已审核且未关闭的任务剩余量。否则 `productionIncluded` 为假，生产数量为空、任务列表为空。每类明细按交期取前 20 行，汇总包含全部符合条件的行。
- `erp_query_stock` 和 `erp_query_production_tasks` 都支持按 `q` 查规格并返回 `spec`。销售和采购订单可用 `product` 匹配编码、名称或规格，用 `dateFrom`、`dateTo` 单独或组合限定单据日期。命中任一行就返回整单的 `lines`，交期和采购在途仍按整单计算。

## 按日期查销量、同比和客户排名

调用 `erp_sales_analytics`（GET `/api/open/v1/analytics/sales`）需要密钥和权限组都有销售订单读取权。下例按型号查今年至今的销量、金额、客户订单数、型号数，以及与去年同期相比的变化。去掉 `product` 可查所有型号，传 `customer` 可按客户编码或名称筛选。

```json
{"dateFrom":"2026-01-01","dateTo":"2026-12-29","product":"ZX-527","comparePreviousYear":true,"topN":5}
```

- 日期格式为 YYYY-MM-DD，起止日必填，包含首尾，最长五年。指定 `compareFrom` 和 `compareTo` 时必须成对提供，优先于去年同期。同比按两个端点各减一年，闰日对应 2 月 28 日。
- 默认 `basis=ORDER` 统计审核通过的正向订单，按原订单行关联扣减已审核的红冲出库和退货，扣减记在红冲或退货单据日期。已关闭订单保留历史成交，草稿和作废单不计。查询实际销量用 `basis=OUTBOUND`，沿用销售报表的出库行原符号和审核退货负数，正向笔数按出库单去重。数量直接相加，跨单位解读时请核对产品列表的单位。
- 金额均为原币不含税金额。没有数据时为人民币零，出现多币种时总金额为空，按 `byCurrency` 查看。两期币种并集多于一种时，金额增减只在 `byCurrencyComparison` 逐币种列出。增长率为增量除以上期绝对值的百分数，保留四位小数。上期为零时增长率为空，趋势为 `NO_BASELINE`。
- `products` 按销量、`customers` 按金额各取前 50。`topCustomersByAmount` 和 `topCustomersByQty` 同时返回金额榜、数量榜，`topN` 默认 10，范围 1 至 50。金额榜按本期唯一币种，多币种按人民币，见 `rankingCurrency`。未发生该币种交易的金额按零参与排序。
- 对比时以两期全部客户为准。按两期唯一币种或多币种时的人民币金额增减分类，金额相同再比较数量，见 `changeCurrency`。上期无正向单、本期有单计入新客和增长，本期无正向单、上期有单计入流失和下滑。`customerChangeSummary` 为全量客户计数，`growingCustomers` 和 `decliningCustomers` 分别按增量和减量取前 `topN`。

## 建草稿

只在用户确认往来单位、物料、仓库、数量和单价后调用 erp_create_sales_order_draft 或 erp_create_purchase_order_draft。需要同时勾选允许草稿、订单读取和对应建草稿权限，所选权限组也必须有这两项权限。partnerCode 为客户或供应商编码，人民币不含税，税率填百分数，默认使用账套当天。

```json
{"partnerCode":"C001","lines":[{"productCode":"P001","warehouseCode":"W01","qty":2,"unitPrice":30,"taxRate":13}],"idempotencyKey":"client-order-20261229-001"}
```

服务自动生成并回传幂等键。建议提前按业务单生成唯一键，超时或重连重试须传原键及相同内容。同一密钥下，跨销售与采购复用同一幂等键或同键不同内容返回 409。数量、税率最多四位小数，单价最多六位，整数部分最多十二位，建议用十进制字符串传值，例如 "100000000000.000001"。单行请求上限 1 MiB，ERP 响应上限 4 MiB。重放返回原创建回执，当前状态请查订单。无审核人时不建单。系统按账套人员目录顺序选第一位有读取和审核权限的人员，采购发送审核待办，销售发送带单号的手动待办。由真人在 ERP 核对并审核。

401 请核对密钥有效期与账套状态，403 检查权限和账套，429 等下一分钟再试。密钥遗失应立即吊销并替换。
