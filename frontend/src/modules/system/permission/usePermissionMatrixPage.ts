import type { PermissionCatalogItem } from "../../../services/systemApi";

export function missingReads(catalog:PermissionCatalogItem[], chosen:string[]) {
  const available=new Map(catalog.map(p=>[p.permissionCode,p.permissionName]));
  const missing=new Set<string>();
  for(const code of chosen) {
    if(code!=="system.businessParams.manage" && !/\.(create|audit|reverse|delete|update|write)$/.test(code)) continue;
    const read=code.replace(/\.[^.]+$/, ".read");
    if(available.has(read) && !chosen.includes(read)) missing.add(available.get(read)!);
  }
  return [...missing];
}

export function moduleSelection(chosen:string[], items:PermissionCatalogItem[], mode:"all"|"read"|"none") {
  const keys=items.map(p=>p.permissionCode);
  return chosen.filter(k=>!keys.includes(k)).concat(keys.filter(k=>mode==="all" || (mode==="read" && /\.(read|view)$/.test(k))));
}

export function defaultBusinessGroup(groups: {id:string; code:string; enabled:boolean; builtIn:boolean; identityOnly?:boolean}[]) {
  return groups.find(g=>g.builtIn && g.enabled && !g.identityOnly && g.code==="WAREHOUSE")?.id;
}

export function cycleRoleFocus(event:KeyboardEvent, root:HTMLElement) {
  if(event.key!=="Tab" || event.defaultPrevented) return;
  const controls=Array.from(root.querySelectorAll<HTMLElement>("input:enabled,button:enabled"));
  const index=controls.findIndex(control=>control===root.ownerDocument.activeElement);
  event.preventDefault();
  const next=index<0 ? (event.shiftKey?controls.length-1:0)
    : (index+(event.shiftKey?-1:1)+controls.length)%controls.length;
  (controls[next]??root).focus();
}
