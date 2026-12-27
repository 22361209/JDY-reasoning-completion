<script setup lang="ts">
import { computed, ref, watch, onBeforeUnmount } from "vue"
import ModalClose from "../../components/ui/ModalClose.vue"
import { modalLayer } from "../workspace/overlayStack"
import { lines, type Product } from "./catalogRead"
import type { MobileRights } from "./mobileModel"
import { useProduct } from "./useProduct"
import { copyNumber } from "./copyNumber"

const props=defineProps<{row:Product; rights:MobileRights}>()
const emit=defineEmits<{close:[]; conflict:[]}>()
const {photo,codes,fitment,errors,loading}=useProduct(props.row,props.rights,true,()=>emit("conflict"))
const dialog=ref<HTMLDialogElement>()
const message=ref("")
const enlarged=ref(false)
const oes=computed(()=>fitment.value?.oes.map(o=>o.oeNo).filter((s):s is string=>!!s) ?? lines(props.row.oeNo1))
const models=computed(()=>fitment.value?.vehicles.map(v=>[v.nameZh,v.nameEn].filter(Boolean).join(" / ")) ??
  [...new Set([...lines(props.row.modelsZh),...lines(props.row.modelsEn)])])
const fields=computed(()=>[
  ...(props.rights.customer?[["客户料号",loading.value?"读取中…":codes.value.join("\n")]]:[]),
  ["适配车型",models.value.join("\n")],["品牌号",props.row.oeNo2],["规格",props.row.spec],
  ["每箱数量",props.row.packQty && props.row.packQty+(props.row.unit || "件")],
  ["外箱 mm",props.row.outerBoxSpec],["内袋 mm",props.row.innerBagSpec],
  ["净重 kg",props.row.netWeightKg],["毛重 kg",props.row.grossWeightKg],["体积 m³",props.row.unitVolumeCbm]
])
let release:(()=>void)|undefined
function close() { emit("close") }
function dispose() {
  dialog.value?.close()
  release?.()
  release=undefined
}
watch(dialog,node=>{
  if (!node) return
  release=modalLayer(node,close)
  try { node.showModal() }
  catch { dispose(); close() }
},{flush:"post"})
onBeforeUnmount(dispose)
async function copy(text:string) {
  if (dialog.value) message.value=await copyNumber(text,dialog.value) ? "已复制" : "请长按号码复制"
}
</script>

<template>
  <dialog ref="dialog" class="mw-detail" aria-label="产品详情" @cancel.prevent>
    <header class="mw-row"><strong>产品详情</strong><span role="status">{{ message }}</span><ModalClose inline @close="close" /></header>
    <button v-if="photo" class="mw-photo" :aria-expanded="enlarged" aria-label="切换大图" @click="enlarged=!enlarged">
      <img :src="photo" alt="产品实物图"/>
    </button>
    <p v-if="errors.length" role="alert">{{ errors[0] }}</p>
    <h2>{{ row.itemNameZh || row.name }}</h2>
    <dl>
      <div><dt>物料编码</dt><dd>{{ row.bld }}</dd><button class="mw-link" aria-label="复制物料编码" @click="copy(row.bld)">复制</button></div>
      <div v-if="oes.length"><dt>OE 号</dt><dd>{{ oes.join("\n") }}</dd><button class="mw-link" aria-label="复制 OE 号" @click="copy(oes.join('\n'))">复制</button></div>
      <div v-for="[label,value] in fields.filter(field=>field[1])" :key="label"><dt>{{ label }}</dt><dd>{{ value }}</dd></div>
    </dl>
  </dialog>
</template>
