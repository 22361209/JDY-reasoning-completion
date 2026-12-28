import { RoutingAccountConflict, type routingAccess } from "../../production/routing/routingApi"
import { ScopeConflict } from "./transferApi"

export async function printGuidance(api:ReturnType<typeof routingAccess>, ids:string[], signal:AbortSignal) {
  try {
    const rows=await api.guidance(ids,"",signal)
    return Array.isArray(rows) && rows.every(row=>row?.productId && row.stepName && row.nextDestination) ? rows : []
  } catch (e) {
    if (e instanceof RoutingAccountConflict) throw new ScopeConflict(409,e.message)
    return []
  }
}
