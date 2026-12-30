<script setup lang="ts">
import { ref,onBeforeUnmount,onMounted } from "vue"
import AppSearchTagInput from "../../../components/ui/AppSearchTagInput.vue"
import AppSearchEmpty from "../../../components/ui/AppSearchEmpty.vue"
import RoutingGuide from "./RoutingGuide.vue"
import { routingAccess } from "./routingApi"
import type { Product } from "./routingModel"
const props=defineProps<{initialCode:string}>()
const searchBox = ref<InstanceType<typeof AppSearchTagInput>>()
const terms = ref<string[]>(props.initialCode ? [props.initialCode] : [])
const q=ref(props.initialCode),results=ref<Product[]>([]),selected=ref<Product>(),message=ref("")
const emit=defineEmits<{conflict:[]}>()
const {request,locked,revoked}=routingAccess()
function goBack() {
  if (!selected.value) return false
  selected.value=undefined
  return true
}
defineExpose({goBack})
let controller:AbortController|undefined
function clear() {
  controller?.abort()
  selected.value=undefined
  results.value=[]
  message.value=""
}
async function find(scan=false) {
  clear()
  if (scan && !q.value.trim()) return
  controller=new AbortController()
  const signal=controller.signal
  message.value="正在查询…"
  try {
    const code=scan ? q.value.trim() : terms.value.length === 1 ? terms.value[0] : ""
    const params = new URLSearchParams()
    if (scan) { params.set("q",code); params.set("exact","true") }
    else for (const term of terms.value) params.append("terms",term)
    const found=await request<Product[]>("/products?"+params,signal)
    if(signal.aborted) return
    const exact=found.filter(p=>p.code===code)
    if (scan && exact.length!==1) {
      message.value="未找到唯一匹配的物料编码，请核对后查询"
      return
    }
    message.value=found.length>30?"仅显示前 30 项，请缩小搜索范围":found.length?"":"未找到可用物料"
    results.value=found.slice(0,30)
    if (exact.length===1) selected.value=exact[0]
  } catch(e) {
    if(locked.value) emit("conflict")
    else if(!signal.aborted) message.value=e instanceof Error?e.message:"查询失败"
  }
}
onMounted(()=>{if (q.value) void find(true)})
onBeforeUnmount(clear)
</script>
<template>
  <section class="mw-home quick-routing">
    <form @submit.prevent="searchBox?.submit()">
      <AppSearchTagInput ref="searchBox" v-model="terms" :disabled="locked || revoked" size="md"
        aria-label="配件编码或名称" placeholder="配件编码 / 名称" @query="find()" />
      <button :disabled="locked || revoked">查询</button>
    </form>
    <AppSearchEmpty v-if="message" :terms="message==='未找到可用物料' ? terms : []" @clear="searchBox?.clear()">
      <p role="status">{{ message }}</p>
    </AppSearchEmpty>
    <template v-if="selected">
      <h2>{{ selected.code }} · {{ selected.name }}</h2>
      <p>{{ selected.spec }}</p>
      <RoutingGuide active @conflict="emit('conflict')" :ids="[selected.productId]" lookup />
      <button v-if="results.length>1" @click="selected=undefined">返回查询结果</button>
    </template>
    <button v-for="p in selected?[]:results" :key="p.productId" class="part" @click="selected=p">
      <b>{{ p.code }}　{{ p.name }}</b><br>{{ p.spec }}　{{ p.status==='ENABLED'?p.routingName:'暂无启用路线' }}
    </button>
  </section>
</template>
<style scoped>
.quick-routing { font-size:16px; overflow-wrap:anywhere }
form { display:flex; gap:8px; margin-bottom:14px }
input,button { padding:8px; border:1px solid #576f8a; border-radius:6px; background:white }
input { flex:1 }
form button:focus-visible { outline-color:white }
form button { background:#104796; color:white; padding:0 18px }
.part { width:100%; text-align:left; margin-bottom:9px }
</style>
