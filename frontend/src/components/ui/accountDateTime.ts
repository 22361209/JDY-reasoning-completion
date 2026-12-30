// Resolve a wall clock value without passing through the browser's local time
// zone. Reject skipped and ambiguous DST minutes instead of shifting expiry.
export function accountInstant(value:string, timeZone:string) {
  if (!/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)) return NaN
  const nominal=Date.parse(value+":00Z")
  if (!Number.isFinite(nominal)) return NaN
  const format=new Intl.DateTimeFormat("sv-SE",{timeZone,year:"numeric",month:"2-digit",day:"2-digit",
    hour:"2-digit",minute:"2-digit",hourCycle:"h23"})
  const wall=(ms:number)=>format.format(ms).replace(" ","T")
  const hits=new Set<number>()
  for (const probe of [nominal-86400000,nominal+86400000]) {
    const candidate=nominal+probe-Date.parse(wall(probe)+":00Z")
    if (Number.isFinite(candidate) && wall(candidate)===value) hits.add(candidate)
  }
  return hits.size===1 ? [...hits][0] : NaN
}
