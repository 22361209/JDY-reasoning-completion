import { formatDate, formatDateTime } from "../../shared/ui-constitution/dateFormat.ts"
import { formatDecimal } from "../../shared/ui-constitution/numberFormat.ts"

export type ColumnValueType = "text" | "code" | "quantity" | "unitPrice" | "amount" | "percent" | "date" | "datetime" | "status"
type Field = { key: string; title: string; align?: string; valueType?: ColumnValueType }

// Dynamic report, list and entry schemas also supply legacy align or field names.
// Never infer a type from row data (codes can consist entirely of digits).
export function columnType({ key, title, align, valueType }: Field): ColumnValueType {
  if (valueType) return valueType
  if (key === "rowNo") return "text"
  if (/^(?:pack|tail|length|width|height|gross|cbm|variancePending|lost|matched|rows|depth)$/.test(key)) return "quantity"
  if (/(?:At|Time)$/.test(key) || /时间$/.test(title)) return "datetime"
  if (/Date$/.test(key) || /日期$/.test(title)) return "date"
  if (/(?:rate|percent)$/i.test(key) || /率[%％]?$/.test(title)) return "percent"
  if (/(?:price|unitCost)$/i.test(key) || /(?:单价|现价|加价|报价|售价|价差)(?:[（(].*)?$/.test(title)) return "unitPrice"
  if (/(?:amount|total|cost|balance)$/i.test(key) || /(?:金额|成本|合计|余额)$/.test(title)) return "amount"
  if (align === "right" || /(?:Qty|Quantity|Stock|Weight|Count|Boxes|Shortage|Available|Usage|stockOnHand|stockReserved|stockInTransit|qtyOnHandAfter)$|^(?:qty|quantity|stock|weight|count|boxes|shortage|available|perKit|usage)$/.test(key)
    || /(?:数量|用量|库存|可用量|产量|重量|件数|套数|箱数|净缺口|单耗|单重|体积|毛重|净重|天数)(?:[（( /].*)?$/.test(title)) return "quantity"
  return "text"
}

export function numericType(type: ColumnValueType) {
  return type === "quantity" || type === "unitPrice" || type === "amount" || type === "percent"
}

export function columnText(value: unknown, type: ColumnValueType) {
  if (type === "date" || type === "datetime") {
    const input = value instanceof Date || typeof value === "number" ? value : String(value ?? "")
    return (type === "date" ? formatDate(input) : formatDateTime(input)) || (value ? "—" : "")
  }
  if (type === "quantity" || type === "unitPrice" || type === "amount" || type === "percent")
    return formatDecimal(typeof value === "number" ? value : String(value ?? ""), type === "percent" ? "rate" : type)
  return String(value ?? "")
}
