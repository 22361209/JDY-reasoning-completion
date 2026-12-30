import { STATUS_REGISTRY } from "../../../shared/standards/status/statusRegistry.ts"

export type ApiKeyRow = {
  id:string; name:string; tokenPrefix:string; accountName:string; accountCode:string; roleName:string;
  allowWriteDraft:boolean; scopes:string[]; rateLimitPerMin:number; expiresAt:string|null;
  lastUsedAt:string|null; lastUsedIp:string|null; status:"ACTIVE"|"REVOKED"|"EXPIRED"; version:number;
}
export const states = {
  ACTIVE: STATUS_REGISTRY["token.ACTIVE"].label,
  REVOKED: STATUS_REGISTRY["token.REVOKED"].label,
  EXPIRED: STATUS_REGISTRY["token.EXPIRED"].label
}
export function matching(rows:ApiKeyRow[],term:string | string[],status:string) {
  const terms=typeof term==="string" ? [term.trim()] : term
  return rows.filter(row=>(!status || row.status===status) &&
    terms.every(q=>[row.name,row.tokenPrefix,row.accountName,row.accountCode,row.roleName].some(s=>s.toLowerCase().includes(q.toLowerCase()))))
}
export function instructions(origin:string) {
  return {
    address:origin+"/api/open/v1/openapi.json",
    curl:'curl -H "Authorization: Bearer $BLD_ERP_API_TOKEN" '+origin+"/api/open/v1/whoami",
    config:JSON.stringify({mcpServers:{"bld-erp":{command:"node",args:["/absolute/path/integrations/bld-erp-mcp/server.mjs"],
      env:{BLD_ERP_BASE_URL:origin,BLD_ERP_API_TOKEN:"请在客户端配置密钥"}}}},null,2)
  }
}
export function scopesFor(scopes:string[],write:boolean) {
  const result=new Set(scopes.filter(s=>write || !s.endsWith(".create")))
  for (const s of result) {
    if (s.endsWith(".create")) result.add(s.replace(".create",".read"))
  }
  return [...result]
}
