import { formatDate } from "../shared/ui-constitution/dateFormat.ts"
export const headerOrder = ["billNo", "billDate", "partyCode", "partyName", "createdByName", "currency", "exchangeRate", "printCount"] as const;
export const backdateMessage = "无权选择本日之前的单据日期，请联系管理员授权";
export function dateAllowed(date: string, original: string | undefined, minimum: string | undefined) {
  return !minimum || date === original || date >= minimum;
}
export function todayIn(zone: string, now = new Date()) {
  return formatDate(now, { timeZone: zone });
}
