export const headerOrder = ["billNo", "billDate", "partyCode", "partyName", "createdByName", "currency", "exchangeRate", "printCount"] as const;
export const backdateMessage = "无权选择本日之前的单据日期，请联系管理员授权";
export function dateAllowed(date: string, original: string | undefined, minimum: string | undefined) {
  return !minimum || date === original || date >= minimum;
}
export function todayIn(zone: string, now = new Date()) {
  return new Intl.DateTimeFormat("sv-SE", {timeZone: zone, year:"numeric",month:"2-digit",day:"2-digit"}).format(now);
}
