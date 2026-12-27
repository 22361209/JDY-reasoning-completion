<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue"
import { useSessionStore } from "../../stores/session"
import { useReadChannel } from "../master-data/useReadChannel"
import { AccountConflict, catalogRead, readMessage, type Product } from "./catalogRead"
import type { MobileRights } from "./mobileModel"
import ProductCard from "./ProductCard.vue"
import ProductDetail from "./ProductDetail.vue"

const props=defineProps<{rights:MobileRights}>()
const emit=defineEmits<{conflict:[]}>()
const keyword=defineModel<string>({required:true})
const account=useSessionStore().accountSetId.value
const channel=useReadChannel(15000)
const { loading }=channel
const rows=ref<Product[]>([])
const page=ref(0), more=ref(false), picturesOnly=ref(false), error=ref("")
const visible=computed(()=>rows.value.filter(row=>!picturesOnly.value || row.hasImage))
const selected=ref<Product>()
function reset() {
  channel.cancel()
  rows.value=[]
  page.value=0
  more.value=false
  error.value=""
  selected.value=undefined
}
function search(n=1) {
  if (n===1) reset()
  const q=keyword.value.trim()
  error.value=""
  void channel.run(signal=>catalogRead(account,props.rights,signal).search(q,n),result=>{
    const found=new Map([...rows.value,...result.rows].map(r=>[r.productId,r]))
    rows.value=[...found.values()]
    more.value=result.more
    page.value=n
  },reason=>{
    channel.cancel()
    if (reason instanceof AccountConflict) emit("conflict")
    else error.value=readMessage(reason)
  })
}
watch(keyword,reset,{flush:"sync"})
onMounted(()=>search())
</script>

<template>
  <section class="mw-list">
    <header>
      <h1>产品目录</h1>
      <form class="mw-row" @submit.prevent="loading ? channel.cancel() : search()">
        <input v-model="keyword" aria-label="目录号码查询" enterkeyhint="search" maxlength="120"
          :placeholder="rights.customer?'OE 号、客户料号、物料或车型':'OE 号、物料编码、名称或车型'" />
        <button v-if="keyword" type="button" class="mw-link" @click="keyword=''">清空</button>
        <button class="mw-primary">{{ loading?"停止":"查询" }}</button>
      </form>
      <div class="mw-row mw-filters">
        <button :aria-pressed="!picturesOnly" @click="picturesOnly=false">全部</button>
        <button :aria-pressed="picturesOnly" @click="picturesOnly=true">仅看有图</button>
        <span role="status">{{ loading?"正在查询…":page?"已显示 "+visible.length+" 项":"" }}</span>
      </div>
    </header>
    <p v-if="error" role="alert">{{ error }}</p>
    <p v-else-if="!loading && !visible.length">{{ !page?"输入关键词或直接查询全部物料":more?"本批无匹配，请加载更多":"没有匹配的物料" }}</p>
    <ProductCard v-for="row in visible" :key="row.productId" :row="row" :keyword="keyword.trim()" :rights="rights"
      @open="selected=row" @conflict="emit('conflict')" />
    <button v-if="more" class="mw-more" :disabled="loading" @click="search(page+1)">加载更多</button>
    <ProductDetail v-if="selected" :row="selected" :rights="rights" @close="selected=undefined" @conflict="emit('conflict')" />
  </section>
</template>
