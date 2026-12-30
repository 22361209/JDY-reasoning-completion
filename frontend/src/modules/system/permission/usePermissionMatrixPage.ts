import { PERMISSIONS } from "../../../shared/standards/permissions/permissionCatalog.generated.ts"
import type { PermissionCatalogItem } from "../../../services/systemApi";

export function missingReads(catalog:PermissionCatalogItem[], chosen:string[]) {
  const available=new Map(catalog.map(p=>[p.permissionCode,p.permissionName]));
  const missing=new Set<string>();
  for(const code of chosen) {
    if(code!==PERMISSIONS.SYSTEM_BUSINESS_PARAMS_MANAGE && !/\.(create|audit|reverse|delete|update|write)$/.test(code)) continue;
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

// A deterministic suggestion only. The administrator can replace it before submitting.
export function suggestGroupCode(name:string, roles:readonly {code:string}[]) {
  const text=name.trim();
  if(!text) return "";
  const latin=text.toUpperCase().replace(/[^A-Z0-9]+/g,"_").replace(/^_+|_+$/g,"");
  const stem=latin && /^[A-Z]/.test(latin) ? latin.slice(0,72)
    : "GROUP_"+Array.from(text).slice(0,8).map(c=>c.codePointAt(0)!.toString(36).toUpperCase()).join("");
  const existing=new Set(roles.map(g=>g.code.toUpperCase()));
  let value=stem;
  for(let i=2;existing.has(value);i++) value=stem+"_"+i;
  return value;
}
