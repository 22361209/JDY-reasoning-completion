type Input = string | Date | number | null | undefined
type Options = { seconds?: boolean; timeZone?: string }
let accountZone = () => "Asia/Shanghai"

// Read the reactive session on every render, never cache a previous account's zone.
export function bindAccountZone(read: () => string) {
  accountZone = read
}

const clocks = new Map<string, Intl.DateTimeFormat>()
function strictClock(zone: string): Intl.DateTimeFormat | undefined {
  if (!zone) return undefined
  let format = clocks.get(zone)
  if (!format) {
    try {
      format = new Intl.DateTimeFormat("en-GB", {
        timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit",
        hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23"
      })
    } catch (error) {
      if (!(error instanceof RangeError)) throw error
      return undefined
    }
    clocks.set(zone, format)
  }
  return format
}

// A display fallback must never validate a time zone for a write.
export function supportsAccountZone(zone: string) {
  return !!strictClock(zone)
}

function clock(zone: string) {
  return strictClock(zone) ?? strictClock("Asia/Shanghai")!
}

// Calendar dates and offset-free account wall times must never pass through
// the browser's zone. UTC and offset instants, including PostgreSQL +08, must.
function parts(value: Input, zone: string) {
  if (value == null || value === "") return ""
  if (typeof value === "string") {
    const text = value.trim().replace(/\[[\w+./-]+\]$/, "").replaceAll("/", "-")
    const match = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d\d)(?::(\d\d)(?:\.\d+)?)?(Z|[+-]\d\d(?::?\d\d)?)?)?$/i.exec(text)
    if (!match) return ""
    const [, year, month, day, h = "00", m = "00", s = "00", offset] = match
    const date = [year, month.padStart(2, "0"), day.padStart(2, "0")].join("-")
    const time = [h.padStart(2, "0"), m, s].join(":")
    const calendar = new Date(date + "T00:00:00Z")
    if (calendar.getUTCDate() !== Number(day) || +h > 23 || +m > 59 || +s > 59) return ""
    if (!offset) return date + " " + time
    value = date + "T" + time + (offset.length === 3 ? offset + ":00" : offset.replace(/^([+-]\d\d)(\d\d)$/, "$1:$2"))
  }
  const instant = new Date(value)
  if (!Number.isFinite(instant.getTime())) return ""
  const p = Object.fromEntries(clock(zone).formatToParts(instant).map(part => [part.type, part.value]))
  return p.year.padStart(4, "0") + "-" + p.month + "-" + p.day + " " + p.hour + ":" + p.minute + ":" + p.second
}

export function formatDate(value: Input, { timeZone = accountZone() }: Options = {}) {
  return parts(value, timeZone).slice(0, 10)
}

export function formatDateTime(value: Input, { seconds = true, timeZone = accountZone() }: Options = {}) {
  return parts(value, timeZone).slice(0, seconds ? 19 : 16)
}
