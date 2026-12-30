import { PERMISSIONS } from "../../shared/standards/permissions/permissionCatalog.generated.ts";
export type MobilePage = "home" | "routing" | "catalog" | "quality" | "welding" | "receive" | "photos" | "changelog"
const preferenceKey = (user:string) => "erp.workspace." + encodeURIComponent(user)

export function fitmentBookmark(url: URL) {
  return /^#\/?(product-fitment|sales-catalog\/fitment)$/.test(url.hash)
    || url.pathname === "/product-fitment" || url.searchParams.get("entry") === "product-fitment";
}

export function initialWorkspace(user:string, width:number, url:Pick<Location,"hash"|"pathname">) {
  let page:MobilePage = "home"
  if (url.pathname === "/inventory/in-transit-receive") page = "receive"
  else if (url.hash.split("?")[0] === "#welding-sop") page = "welding"
  else if (url.hash === "#quality") page = "quality"
  let preference:string|null = null
  try { if (user) preference = localStorage.getItem(preferenceKey(user)) } catch { /* Private mode */ }
  const mobile = page !== "home" || (url.hash !== "#desktop" && url.pathname !== "/product-fitment" &&
    (preference === "mobile" || (preference !== "desktop" && width <= 768)))
  return { mobile, page }
}

export function rememberWorkspace(user:string, mobile:boolean) {
  try { if (user) localStorage.setItem(preferenceKey(user), mobile ? "mobile" : "desktop") }
  catch { /* The current session can still switch. */ }
}

export function mobileRights(can:(right:string)=>boolean, accessible:(id:string)=>boolean) {
  const record = can(PERMISSIONS.QUALITY_INSPECTION_RECORD)
  const view = can(PERMISSIONS.QUALITY_INSPECTION_VIEW)
  return {
    photos:accessible("sales-shipment-photos") && (can(PERMISSIONS.SALES_SHIPMENT_PHOTO_CAPTURE) || can(PERMISSIONS.SALES_SHIPMENT_PHOTO_VIEW)),
    capture:can(PERMISSIONS.SALES_SHIPMENT_PHOTO_CAPTURE),
    home:true, changelog:true, catalog:accessible("sales-catalog") && can(PERMISSIONS.SALES_CATALOG_READ),
    quality:accessible("quality-daily") && (record || view), record, view,
    fitment:can(PERMISSIONS.MASTER_FITMENT_READ) || can(PERMISSIONS.MASTER_FITMENT_MANAGE),
    customer:accessible("customer-material-price") && (can(PERMISSIONS.MASTER_CUSTOMER_MATERIAL_PRICE_READ) || can(PERMISSIONS.MASTER_CUSTOMER_MATERIAL_PRICE_MANAGE)),
    routing:accessible("production-routing") && can(PERMISSIONS.PRODUCTION_ROUTING_READ),
    welding:accessible("welding-sop") && can(PERMISSIONS.PRODUCTION_WELDING_SOP_VIEW),
    receive:accessible("in-transit-receive") && can(PERMISSIONS.INVENTORY_TRANSFER_RECEIVE),
    audit:can(PERMISSIONS.INVENTORY_STOCK_TRANSFER_AUDIT)
  }
}
export type MobileRights = ReturnType<typeof mobileRights>

export function mobileScope(user:string, account:string, rights:MobileRights) {
  return JSON.stringify([user,account,rights])
}
export function safePage(page:MobilePage, rights:MobileRights):MobilePage {
  return rights[page] ? page : "home"
}
