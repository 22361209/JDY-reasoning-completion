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

重启客户端，先调用 erp_whoami 核对账套和生效权限。用 erp_query_stock、erp_search_materials、erp_query_sales_orders、erp_query_purchase_orders、erp_query_production_tasks、erp_query_price_history 查询。page 从 1 至 200，size 从 1 至 100。客户或供应商价格权允许查相应价目，历史成交另需对应出库或入库读取权。登录后可下载 `/api/open/v1/openapi.json`。

## 建草稿

只在用户确认往来单位、物料、仓库、数量和单价后调用 erp_create_sales_order_draft 或 erp_create_purchase_order_draft。需要同时勾选允许草稿、订单读取和对应建草稿权限，所选权限组也必须有这两项权限。partnerCode 为客户或供应商编码，人民币不含税，税率填百分数，默认使用账套当天。

```json
{"partnerCode":"C001","lines":[{"productCode":"P001","warehouseCode":"W01","qty":2,"unitPrice":30,"taxRate":13}],"idempotencyKey":"client-order-20261229-001"}
```

服务自动生成并回传幂等键。建议提前按业务单生成唯一键，超时或重连重试须传原键及相同内容。同一密钥下，跨销售与采购复用同一幂等键或同键不同内容返回 409。数量、税率最多四位小数，单价最多六位，整数部分最多十二位，建议用十进制字符串传值，例如 "100000000000.000001"。单行请求上限 1 MiB，ERP 响应上限 4 MiB。重放返回原创建回执，当前状态请查订单。无审核人时不建单。系统按账套人员目录顺序选第一位有读取和审核权限的人员，采购发送审核待办，销售发送带单号的手动待办。由真人在 ERP 核对并审核。

401 请核对密钥有效期与账套状态，403 检查权限和账套，429 等下一分钟再试。密钥遗失应立即吊销并替换。
