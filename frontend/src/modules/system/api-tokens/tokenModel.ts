export type ApiKeyRow = {
  id:string; name:string; tokenPrefix:string; accountName:string; accountCode:string; roleName:string;
  allowWriteDraft:boolean; scopes:string[]; rateLimitPerMin:number; expiresAt:string|null;
  lastUsedAt:string|null; lastUsedIp:string|null; status:"ACTIVE"|"REVOKED"|"EXPIRED"; version:number;
}
export const states = { ACTIVE:"有效", REVOKED:"已吊销", EXPIRED:"已过期" }
export function matching(rows:ApiKeyRow[],term:string,status:string) {
  const q=term.trim().toLowerCase()
  return rows.filter(row=>(!status || row.status===status) &&
    [row.name,row.tokenPrefix,row.accountName,row.accountCode,row.roleName].some(s=>s.toLowerCase().includes(q)))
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
    if (s==="sales.out.read") result.add("master.customerMaterialPrice.read")
    if (s==="purchase.in.read") result.add("master.supplierMaterialPrice.read")
  }
  return [...result]
}
