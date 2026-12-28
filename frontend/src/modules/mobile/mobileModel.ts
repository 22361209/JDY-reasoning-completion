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
  const record = can("quality.inspection.record")
  const view = can("quality.inspection.view")
  return {
    photos:accessible("sales-shipment-photos") && (can("sales.shipment_photo.capture") || can("sales.shipment_photo.view")),
    capture:can("sales.shipment_photo.capture"),
    home:true, changelog:true, catalog:accessible("sales-catalog") && can("sales.catalog.read"),
    quality:accessible("quality-daily") && (record || view), record, view,
    fitment:can("master.fitment.read") || can("master.fitment.manage"),
    customer:accessible("customer-material-price") && (can("master.customerMaterialPrice.read") || can("master.customerMaterialPrice.manage")),
    routing:accessible("production-routing") && can("production.routing.read"),
    welding:accessible("welding-sop") && can("production.welding_sop.view"),
    receive:accessible("in-transit-receive") && can("inventory.transfer.receive"),
    audit:can("inventory.stock_transfer.audit")
  }
}
export type MobileRights = ReturnType<typeof mobileRights>

export function mobileScope(user:string, account:string, rights:MobileRights) {
  return JSON.stringify([user,account,rights])
}
export function safePage(page:MobilePage, rights:MobileRights):MobilePage {
  return rights[page] ? page : "home"
}
