import { formatDateTime, supportsAccountZone } from "../../shared/ui-constitution/dateFormat.ts"
// Resolve a wall clock value without passing through the browser's local time
// zone. Reject skipped and ambiguous DST minutes instead of shifting expiry.
export function accountInstant(value:string, timeZone:string) {
  if (!/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)) return NaN
  if (!supportsAccountZone(timeZone)) return NaN
  const nominal=Date.parse(value+":00Z")
  if (!Number.isFinite(nominal)) return NaN
  const wall=(ms:number)=>formatDateTime(ms,{timeZone,seconds:false}).replace(" ","T")
  const hits=new Set<number>()
  for (const probe of [nominal-86400000,nominal+86400000]) {
    const candidate=nominal+probe-Date.parse(wall(probe)+":00Z")
    if (Number.isFinite(candidate) && wall(candidate)===value) hits.add(candidate)
  }
  return hits.size===1 ? [...hits][0] : NaN
}
