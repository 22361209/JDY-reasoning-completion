<script setup lang="ts">
import { computed } from "vue"
import { lines, numberKey, packaging, type Product } from "./catalogRead"
import type { MobileRights } from "./mobileModel"
import { useProduct } from "./useProduct"

const props=defineProps<{row:Product; rights:MobileRights; keyword:string}>()
const emit=defineEmits<{open:[]; conflict:[]}>()
const {photo,codes,errors,loading}=useProduct(props.row,props.rights,false,()=>emit("conflict"))
const query=computed(()=>numberKey(props.keyword))
function hit(text:string) { return !!query.value && numberKey(text).includes(query.value) }
function first(list:string[]) { return list.find(hit) || list[0] || "—" }
const values=computed(()=>[

  ["OE 号",first(lines(props.row.oeNo1))],
  ...(lines(props.row.oeNo2).some(hit)?[["品牌号",first(lines(props.row.oeNo2))]]:[]),
  ...(props.rights.customer?[["客户料号",props.row.customerHit || (loading.value?"读取中…":first(codes.value))]]:[]),
  ["适配车型",first([...lines(props.row.modelsZh),...lines(props.row.modelsEn)])],
  ["包装/规格",packaging(props.row)]
])
</script>
<template>
  <button type="button" class="mw-product" @click="emit('open')">
    <span class="mw-thumb">
      <img v-if="photo" :src="photo" alt="实物图"/>
      <svg v-else width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
        <rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m4 18 5-5 3 3 4-5 5 6"/>
      </svg>
    </span>
    <span class="mw-values">
      <strong aria-label="物料名称">{{ row.itemNameZh || row.name }}</strong>
      <b :class="{ 'mw-hit': hit(row.bld) }">{{ row.bld }}</b>
    </span>
    <span class="mw-values mw-specs">
      <span v-for="[label,value] in values" :key="label">
        <span>{{ label }}</span><b :class="{ 'mw-hit':hit(value) }">{{ value }}</b>
      </span>
      <small v-if="errors.length">{{ errors[0] }}</small>
    </span>
  </button>
</template>
