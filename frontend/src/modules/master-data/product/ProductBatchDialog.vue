<script setup lang="ts">
import { PERMISSIONS } from "../../../shared/standards/permissions/permissionCatalog.generated.ts"
import AppReferenceInput from "../../../components/ui/AppReferenceInput.vue";
import AppInput from "../../../components/ui/AppInput.vue"
import AppSelect from '../../../components/ui/AppSelect.vue'
import { computed, reactive, ref, watch } from "vue"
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
import type { ReferenceKind } from "../../../components/ui/referenceSearch"
const references:Record<string,ReferenceKind>={
  defaultWarehouseCode:"warehouse",defaultSupplierCode:"supplier",defaultWorkshop:"workshop",category:"productCategory"
}
const groups = [
  { title:"目录与业务默认值", keys:["catalogVisible","defaultWarehouseCode","defaultSupplierCode","defaultWorkshop"] },
  { title:"品牌与工艺", keys:["brand","surfaceTreatment"] },
  { title:"收货与生产比例", keys:overrideFields },
  { title:"物料分类、名称与业务资格", keys:["category","name","isPurchase","isSale","isInventory","isProduce","isSubcontract"] }
]
const keys=groups.flatMap(group=>group.keys)
const fields=computed(()=>keys.filter(k=>!overrideFields.includes(k)||maySetOverrides(session))
  .map(k=>productMasterFields.find(f=>f.name===k)!))
const sections=computed(()=>groups.map(group=>({
  title:group.title, fields:fields.value.filter(field=>group.keys.includes(field.name))
})).filter(group=>group.fields.length))
const picked=ref<string[]>([])
const values=reactive<Record<string,string>>({})
const modes=reactive<Record<string,string>>({})
watch(picked, (next,previous)=>{
  for (const key of previous) if (!next.includes(key) && references[key]) {
    delete modes[key]
    delete values[key]
  }
})
const result=ref<{succeeded:number,skipped:{code:string,reason:string}[]}>()
async function apply() {
  if (!session.hasPermission(PERMISSIONS.MASTER_PRODUCT_WRITE)) throw Error("物料维护权限已变化")
  const changes:Record<string,string|boolean|null>={}
  for (const field of fields.value) {
    const key=field.name
    if (!picked.value.includes(key)) continue
    const value=values[key]?.trim() || ""
    if (references[key]) {
      if (!field.required && modes[key]==="clear") changes[key]=null
      else {
        if (!value) throw Error("请从候选中选择"+field.label+(field.required?"":"，如需清除请明确选择清空"))
        changes[key==="category"?"categoryCode":key]=value
      }
      continue
    }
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
  <MasterDialog :dirty="picked.length > 0" :title="'批量修改属性 · '+rows.length+' 条物料'" :busy="busy" @close="emit('close')">
    <template v-if="result">
      <strong role="status">成功 {{ result.succeeded }} 条，跳过 {{ result.skipped.length }} 条</strong>
      <article v-for="(item,index) in result.skipped" :key="index">{{ item.code }} · {{ item.reason }}</article>
      <footer><button class="uc-btn" @click="emit('close')">完成</button></footer>
    </template>
    <form v-else class="price-form" @submit.prevent="run(apply)">
      <div class="batch-notes">仅修改勾选项。默认仓库、供应商和车间须选资料或明确选择清空。其他可选值留空清除，比例留空继承账套设置。<br>
        已审核物料保留审核状态。有业务引用时，系统会跳过更名、改类和取消资格的物料，并列出原因。
      </div>
      <fieldset v-for="section in sections" :key="section.title" class="attributes" :disabled="busy">
        <legend>{{ section.title }}</legend>
        <div v-for="field in section.fields" :key="field.name">
          <label><input type="checkbox" v-model="picked" :value="field.name">{{ field.label }}</label>
          <div class="batch-reference" v-if="references[field.name]">
            <AppSelect v-if="!field.required" :model-value="modes[field.name] || 'select'" :aria-label="field.label+'操作'"
              :disabled="busy || !picked.includes(field.name)" @update:model-value="modes[field.name]=$event || 'select'; delete values[field.name]">
              <option value="select">选择新值</option>
              <option value="clear">清空</option>
            </AppSelect>
            <AppReferenceInput v-if="modes[field.name]!=='clear'" v-model="values[field.name]" :kind="references[field.name]"
              :label="field.label" :required="field.required" :allow-clear="false" :disabled="busy || !picked.includes(field.name)" />
          </div>
          <select v-else-if="field.type==='checkbox'||field.suggestions" v-model="values[field.name]" :aria-label="field.label" :disabled="!picked.includes(field.name)">
            <option value="">{{ field.suggestions?'清空':'请选择' }}</option>
            <template v-if="field.suggestions"><option v-for="s in field.suggestions" :key="s">{{ s }}</option></template>
            <template v-else><option value="true">是</option><option value="false">否</option></template>
          </select>
          <AppInput v-else v-model="values[field.name]" :disabled="!picked.includes(field.name)" :aria-label="field.label"
            :placeholder="field.name==='name'?'输入新物料名称':field.placeholder||'留空清除'" />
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
.master-panel fieldset.attributes {display:grid;grid-template-columns:repeat(auto-fit,minmax(min(320px,100%),1fr));gap:8px 24px}
.batch-notes {padding:8px 12px;background:#f1f6fe;color:#234269;line-height:1.65}
.batch-reference {display:flex; gap:6px; min-width:0}
.batch-reference :deep(.reference-picker) {flex:1}
.attributes legend {font-weight:600;margin-bottom:6px;padding:0}
.attributes>div {display:grid;grid-template-columns:minmax(140px,1fr) minmax(0,1fr);align-items:center;gap:8px}
.attributes label {display:flex;gap:6px;align-items:center}
.attributes :disabled {opacity:1;color:#475569;-webkit-text-fill-color:#475569}
.attributes input::placeholder {opacity:1;color:#53657a}
</style>
