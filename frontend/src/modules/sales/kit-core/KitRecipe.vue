<script setup lang="ts">
import AppReferenceInput from "../../../components/ui/AppReferenceInput.vue";
import AppNumberInput from "../../../components/ui/AppNumberInput.vue";
import { computed,ref } from "vue"
import KitGrid from "./KitGrid.vue"
import { leadDays,sources,type Part,type Supplier } from "./kitModel"
import type { Detail,References } from "./kitApi"

const props=defineProps<{kit:Detail; refs:References; editable:boolean; quick:{product:boolean;supplier:boolean}}>()
const emit=defineEmits<{create:[type:"supplier"|"product"];copy:[]}>()
const product=ref(""),vendor=ref(""),focus=ref("")
const selected=computed(()=>props.kit.parts.find(p=>p.id===focus.value && p.source!=="made"))
const options=computed(()=>props.refs.products?.filter(p=>!props.kit.parts.some(row=>row.id===p.id)))
function add(id:string,part=props.refs.products.find(p=>p.id===id),audited=true) {
  if(!props.editable || !part || props.kit.parts.length>=64) return
  props.kit.parts.push({...part,perKit:"1",position:"",source:"purchased",enabled:true,audited,isKit:false,offers:[]})
  product.value=""
  focus.value=part.id
}
function offer(id:string,supplier?:Supplier) {
  const row=selected.value
  const item=supplier ?? props.refs.suppliers.find(o=>o.id===id)
  if(!props.editable || !row || !item || row.offers.length>=3 || row.offers.some(o=>o.id===id)) return
  row.offers.push({...item,preferred:!row.offers.length,price:"",days:null})
  vendor.value=""
}
function source(part:Part) {
  if(part.source==="carton") part.perKit="1"
  if(part.source==="made") part.offers=[]
}
defineExpose({add,offer})
</script>
<template>
  <div class="kit-bar">
    <label>物料编码 <input v-model.trim="kit.code" :disabled="!editable || !!kit.version" maxlength="80"></label>
    <label>物料名称 <input v-model.trim="kit.name" :disabled="!editable" maxlength="200"></label>
    <label>客户 <AppReferenceInput kind="customer" label="客户" v-model="kit.customerCode" :disabled="!editable" /></label>
    <AppButton size="xs" variant="link" v-if="editable && kit.version" @click="emit('copy')">复制建套</AppButton>
  </div>
  <div v-if="editable" class="kit-bar">
    <select v-model="product" aria-label="选择物料">
      <option value="">选择物料编码、物料名称</option>
      <option v-for="p in options" :key="p.id" :value="p.id">{{ p.code }}　{{ p.name }}</option>
    </select>
    <button class="uc-btn" :disabled="!product || kit.parts.length>=64" @click="add(product)">添加子件</button>
    <AppButton size="xs" variant="link" v-if="quick.product" :disabled="kit.parts.length>=64" @click="emit('create','product')">+ 快建物料</AppButton>
  </div>
  <KitGrid :rows="kit.parts" label="销售套件清单" scope="recipe" :columns="[
    ['code','物料编码',115],['name','物料名称',144],['source','来源',106],['position','安装位置',110],
    ['unit','单位',65],['perKit','每套数量',90],['offers','供应商比价',160],['actions','操作',65]]">
    <template #cell="{row,field,value}">
      <select v-if="editable && field==='source'" v-model="row.source" aria-label="来源" class="kit-field" @change="source(row)">
        <option v-for="(title,key) in sources" :key="key" :value="key">{{ title }}</option>
      </select>
      <input v-else-if="editable && field==='position'" v-model.trim="row.position" class="kit-field" aria-label="安装位置" maxlength="120">
      <input v-else-if="editable && field==='perKit'" v-model.trim="row.perKit" class="kit-field" aria-label="每套数量" :disabled="row.source==='carton'">
      <AppButton size="xs" variant="link" v-else-if="field==='offers' && editable && row.source!=='made'" @click="focus=row.id;vendor=''">
        {{ row.offers.find(o=>o.preferred)?.name || '选择供应商' }} · {{ row.offers.length }} 家
      </AppButton>
      <AppButton size="xs" variant="link" tone="danger" v-else-if="field==='actions' && editable" @click="kit.parts.splice(kit.parts.indexOf(row),1)">移除</AppButton>
      <span v-else>{{ value }}</span>
    </template>
  </KitGrid>
  <template v-if="editable && selected">
    <div class="kit-bar">
      <b>{{ selected.name }} · 人民币含税单价</b>
      <select v-model="vendor" aria-label="选择供应商">
        <option value="">供应商编码、供应商名称</option>
        <option v-for="s in refs.suppliers" :key="s.id" :value="s.id" :disabled="selected.offers.some(o=>o.id===s.id)">{{ s.code }}　{{ s.name }}</option>
      </select>
      <button class="uc-btn" :disabled="!vendor || selected.offers.length>=3" @click="offer(vendor)">添加报价</button>
      <AppButton size="xs" variant="link" v-if="quick.supplier" :disabled="selected.offers.length>=3" @click="emit('create','supplier')">+ 快建供应商</AppButton>
    </div>
    <KitGrid scope="quotes" :rows="selected.offers" label="供应商比价" :columns="[
      ['code','供应商编码',128],['name','供应商名称',170],['price','含税单价',105],['days','交期（天）',95],['preferred','首选',90],['remove','操作',75]]">
      <template #cell="{row,field,value}">
        <input v-if="field==='price'" v-model.trim="row.price" aria-label="含税单价" class="kit-field">
        <AppNumberInput v-else-if="field==='days'" :model-value="row.days" @input="row.days=leadDays(($event.target as HTMLInputElement).value)"
          aria-label="交期" :decimals="0" min="0" max="2147483647" class="kit-field" />
        <AppButton size="xs" variant="link" v-else-if="field==='preferred'" @click="selected?.offers.forEach(o=>o.preferred=o.id===row.id)">{{ value }}</AppButton>
        <AppButton size="xs" variant="link" tone="danger" v-else-if="field==='remove'" @click="selected?.offers.splice(selected.offers.indexOf(row),1)">移除</AppButton>
        <span v-else>{{ value }}</span>
      </template>
    </KitGrid>
  </template>
</template>
