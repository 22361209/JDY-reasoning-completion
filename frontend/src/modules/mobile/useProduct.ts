import { ref, onBeforeUnmount } from "vue"
import { useSessionStore } from "../../stores/session"
import { useReadChannel } from "../master-data/useReadChannel"
import type { MobileRights } from "./mobileModel"
import { AccountConflict, catalogRead, readMessage, type Product } from "./catalogRead"
import type { Fitment } from "../../services/productFitmentApi"

export function useProduct(row:Product, rights:MobileRights, detail:boolean, conflict:()=>void) {
  const account=useSessionStore().accountSetId.value
  const photo=ref(""), codes=ref<string[]>([]), fitment=ref<Fitment>()
  const errors=ref<string[]>([])
  const api=(signal:AbortSignal)=>catalogRead(account,rights,signal)
  function fail(reason:unknown) {
    if (reason instanceof AccountConflict) conflict()
    else errors.value.push(readMessage(reason))
  }
  const picture=useReadChannel(15000), customer=useReadChannel(15000), models=useReadChannel(15000)
  if (row.hasImage) void picture.run(s=>api(s).image(row.productId),blob=>photo.value=/* image-preview */ URL.createObjectURL(blob),fail)
  if (rights.customer) void customer.run(s=>api(s).customerCodes(row.productId,detail),list=>codes.value=list,fail)
  if (detail && rights.fitment) void models.run(async s=>api(s).fitment(row.productId),data=>fitment.value=data,fail)
  onBeforeUnmount(()=>{ if (photo.value) URL.revokeObjectURL(photo.value) })
  return {photo,codes,fitment,errors, loading:customer.loading}
}
