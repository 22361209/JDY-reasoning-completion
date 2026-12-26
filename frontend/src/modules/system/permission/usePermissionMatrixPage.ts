import type { PermissionCatalogItem } from "../../../services/systemApi";

export function missingReads(catalog:PermissionCatalogItem[], chosen:string[]) {
  const available=new Map(catalog.map(p=>[p.permissionCode,p.permissionName]));
  const missing=new Set<string>();
  for(const code of chosen) {
    if(!/\.(create|audit|reverse|delete|update|write)$/.test(code)) continue;
    const read=code.replace(/\.[^.]+$/, ".read");
    if(available.has(read) && !chosen.includes(read)) missing.add(available.get(read)!);
  }
  return [...missing];
}

export function moduleSelection(chosen:string[], items:PermissionCatalogItem[], mode:"all"|"read"|"none") {
  const keys=items.map(p=>p.permissionCode);
  return chosen.filter(k=>!keys.includes(k)).concat(keys.filter(k=>mode==="all" || (mode==="read" && /\.(read|view)$/.test(k))));
}

export function defaultBusinessGroup(groups: {id:string; code:string; enabled:boolean; identityOnly?:boolean}[]) {
  const choices=groups.filter(g=>g.enabled && !g.identityOnly && g.code!=="ADMIN");
  return (choices.find(g=>g.code==="WAREHOUSE") ?? choices[0])?.id;
}
