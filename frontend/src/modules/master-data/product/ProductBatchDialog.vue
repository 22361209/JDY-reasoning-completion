<script setup lang="ts">
import { computed, reactive, ref } from "vue"
import MasterDialog from "../MasterDialog.vue"
import { useSessionStore } from "../../../stores/session"
import { useSales, writeRequest } from "../../sales/catalog-core/salesApi"
import { productMasterFields } from "./fields"
import { maySetOverrides, overrideFields, overrideValue } from "./overrides"
import { withProductBatch } from "../useMasterDataMaintenance"
import { masterVersion } from "../auditedMaintenance"

const props=defineProps<{rows:Record<string,unknown>[]}>()
const emit=defineEmits<{close:[],saved:[]}>()
const session=useSessionStore()
const {busy,error,api,run}=useSales()
const request=writeRequest()
const keys=["catalogVisible","defaultWarehouseCode","defaultSupplierCode",...overrideFields,"brand",
  "surfaceTreatment","defaultWorkshop","category","name","isPurchase","isSale","isInventory","isProduce","isSubcontract"]
const fields=computed(()=>keys.filter(k=>!overrideFields.includes(k)||maySetOverrides(session))
  .map(k=>productMasterFields.find(f=>f.name===k)!))
const picked=ref<string[]>([])
const values=reactive<Record<string,string>>({})
const result=ref<{succeeded:number,skipped:{code:string,reason:string}[]}>()
async function apply() {
  if (!session.hasPermission("master.product.write")) throw Error("物料维护权限已变化")
  const changes:Record<string,string|boolean|null>={}
  for (const field of fields.value) {
    const key=field.name
    if (!picked.value.includes(key)) continue
    const value=values[key]?.trim() || ""
    if ((field.required || field.type==="checkbox") && !value) throw Error("请填写"+field.label)
    changes[key]=field.type==="checkbox"?value==="true":overrideFields.includes(key)?overrideValue(value):value||null
  }
  if (!picked.value.length || picked.value.length!==Object.keys(changes).length) throw Error("请重新选择可修改属性")
  const rows=props.rows.map(row=>({id:row.id,version:masterVersion(row.version)}))
  if (rows.some(r=>!r.id||r.version===null)) throw Error("物料信息不完整，请刷新后重选")
  result.value=await withProductBatch(()=>api("master-data/product/batch-attributes",request.body({rows,changes})))
  request.done()
  emit("saved")
}
</script>

<template>
  <MasterDialog :title="'批量修改属性 · '+rows.length+' 条物料'" :busy="busy" @close="emit('close')">
    <template v-if="result">
      <strong role="status">成功 {{ result.succeeded }} 条，跳过 {{ result.skipped.length }} 条</strong>
      <article v-for="(item,index) in result.skipped" :key="index">{{ item.code }} · {{ item.reason }}</article>
      <footer><button class="uc-btn" @click="emit('close')">完成</button></footer>
    </template>
    <form v-else class="price-form" @submit.prevent="run(apply)">
      <p>仅修改勾选项。勾选后留空将清除可选值，比例留空则继承账套设置。已审核物料保留审核状态。</p>
      <fieldset class="attributes" :disabled="busy">
        <div v-for="field in fields" :key="field.name">
          <label><input type="checkbox" v-model="picked" :value="field.name">{{ field.label }}</label>
          <select v-if="field.type==='checkbox'||field.suggestions" v-model="values[field.name]" :aria-label="field.label" :disabled="!picked.includes(field.name)">
            <option value="">{{ field.suggestions?'清空':'请选择' }}</option>
            <template v-if="field.suggestions"><option v-for="s in field.suggestions" :key="s">{{ s }}</option></template>
            <template v-else><option value="true">是</option><option value="false">否</option></template>
          </select>
          <input v-else v-model="values[field.name]" :disabled="!picked.includes(field.name)" :aria-label="field.label"
            :placeholder="field.name==='category'?'类别编码或名称':field.name==='name'?'已审核名称':field.placeholder||'留空清除'">
        </div>
      </fieldset>
      <p v-if="error" role="alert">{{ error }}</p>
      <footer><button class="uc-btn" type="button" :disabled="busy" @click="emit('close')">取消</button>
        <button class="uc-btn" data-kind="primary" :disabled="busy||!picked.length">确认修改 {{ rows.length }} 条</button>
      </footer>
    </form>
  </MasterDialog>
</template>

<style scoped>
.master-panel fieldset.attributes {display:grid;grid-template-columns:repeat(auto-fit,minmax(min(390px,100%),1fr));gap:10px 24px}
.attributes>div {display:grid;grid-template-columns:minmax(155px,1fr) 1fr;align-items:center;gap:8px}
.attributes label {display:flex;gap:6px;align-items:center}
.attributes :disabled {opacity:.55}
</style>
