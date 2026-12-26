<script setup lang="ts">
import { computed, nextTick, reactive, ref } from "vue"
import { facets, filterCatalog, label, numbers, packagingLabels, related, savePackaging,
  type Language, type Packaging, type Product, type SavePackaging, type Selection } from "./catalogModel"

const props = defineProps<{
  products: Product[]
  canEditMaterial?: boolean
  canViewCatalogPrice?: boolean
  canDownloadDrawing?: boolean
  saveMaterialPackaging?: SavePackaging
}>()
const emit = defineEmits<{ drawing: [productId: string], exportCatalog: [ids: string[], language: Language] }>()
const lang = ref<Language>("zh")
const code = ref("")
const keyword = ref("")
const selected = reactive<Selection>({ brand: [], name: [], status: [] })
const result = computed(() => filterCatalog(props.products,code.value,keyword.value,selected,lang.value))
const titles = { brand: "品牌", name: "品名", status: "产品状态" }
const dialog = ref<HTMLDialogElement>()
const current = ref<Product>()
const draft = ref<Packaging>()
const busy = ref(false)
const message = ref("")
const editable = computed(() => props.canEditMaterial && !!props.saveMaterialPackaging)
const links = computed(() => related(props.products.filter(p => p.visible?.[lang.value] !== false),current.value?.bld ?? ""))
const fieldKeys = Object.keys(packagingLabels) as (keyof Packaging)[]

function reset() {
  code.value = keyword.value = ""
  for (const f of facets) selected[f] = []
}
async function open(product: Product, edit = false) {
  // Keep the version that was displayed when the user began editing.
  current.value = { ...product }
  draft.value = edit && editable.value ? { ...product.packaging } : undefined
  message.value = ""
  await nextTick()
  if (!dialog.value?.open) dialog.value?.showModal()
}
async function save() {
  if (busy.value || !current.value || !draft.value) return
  busy.value = true
  try {
    await savePackaging(!!props.canEditMaterial,props.saveMaterialPackaging,current.value,draft.value)
    dialog.value?.close()
  } catch (error) {
    message.value = error instanceof Error ? error.message : "保存失败，请刷新物料后重试"
  } finally {
    busy.value = false
  }
}
async function copy(value: string) {
  try {
    await navigator.clipboard.writeText(value)
    message.value = "已复制 " + value
  } catch {
    // A modal makes the rest of the document inert. Keep the fallback inside it.
    const field = document.createElement("textarea")
    const previous = document.activeElement
    field.value = value
    field.style.cssText = "position:fixed;left:-9999px"
    dialog.value?.append(field)
    try {
      field.select()
      message.value = document.execCommand("copy") ? "已复制 " + value : "请手动复制 " + value
    } catch {
      message.value = "请手动复制 " + value
    } finally {
      field.remove()
      if (previous instanceof HTMLElement) previous.focus()
    }
  }
}
</script>
<template>
  <section class="catalog" aria-label="产品目录">
    <header>
      <strong>产品目录</strong>
      <input type="search" aria-label="查号码" v-model="code" placeholder="BLD / OE / 品牌号">
      <input type="search" aria-label="查产品" v-model="keyword" placeholder="品牌、品名或适用车型">
      <button @click="reset">清空筛选</button>
      <select aria-label="目录语言" v-model="lang">
        <option value="zh">中文</option><option value="en">English</option>
      </select>
      <span>{{ result.rows.length }} 项</span>
      <button class="primary" :disabled="!result.rows.length"
        @click="emit('exportCatalog', result.rows.map(p => p.productId), lang)">导出带图目录</button>
    </header>
    <div class="scroll">
      <table>
        <thead><tr>
          <th>图片</th><th>BLD NO.</th>
          <th v-for="f in facets" :key="f">
            <details>
              <summary>{{ titles[f] }} {{ selected[f].length || "" }}</summary>
              <div class="picker">
                <button @click="selected[f] = []">全部</button>
                <label v-for="[id, text] of result.options[f]" :key="id">
                  <input v-model="selected[f]" type="checkbox" :value="id">
                  {{ text }} ({{ result.counts[f].get(id) ?? 0 }})
                </label>
              </div>
            </details>
          </th>
          <th>适用车型</th><th v-if="canViewCatalogPrice">含税单价</th>
          <th v-for="k in fieldKeys" :key="k">{{ packagingLabels[k] }}</th>
          <th v-if="editable">物料维护</th>
        </tr></thead>
        <tbody>
          <tr v-for="p in result.rows" :key="p.productId">
            <td><img v-if="p.image" loading="lazy" :src="p.image" alt="" width="44" height="36"></td>
            <td><button class="link" @click="open(p)">{{ p.bld }}</button></td>
            <td v-for="f in facets" :key="f">{{ label(p[f],lang) }}</td>
            <td>{{ label(p.models,lang) }}</td>
            <td v-if="canViewCatalogPrice">{{ p.includedPrice ?? "—" }}</td>
            <td v-for="k in fieldKeys" :key="k">{{ p.packaging[k] || "—" }}</td>
            <td v-if="editable"><button @click="open(p,true)">修改包装</button></td>
          </tr>
        </tbody>
      </table>
      <p v-if="!result.rows.length">没有匹配的产品，请调整筛选条件。</p>
    </div>
    <dialog ref="dialog" aria-label="产品详情" @cancel="busy && $event.preventDefault()" @close="current = undefined">
      <template v-if="current">
        <header>
          <strong>{{ current.bld }} · {{ label(current.name,lang) }}</strong>
          <button v-if="canDownloadDrawing && current.hasDrawing" @click="emit('drawing',current.productId)">下载图纸</button>
          <button :disabled="busy" @click="dialog?.close()">关闭</button>
        </header>
        <img v-if="current.image" :src="current.image" :alt="current.bld" width="144" height="130">
        <p>{{ label(current.brand,lang) }} · {{ label(current.status,lang) }} · {{ label(current.models,lang) }}</p>
        <p v-for="(list,i) in [current.oeNo1,current.oeNo2]" :key="i">
          {{ i ? "品牌号" : "OE 号" }}
          <button class="chip" v-for="oe in numbers(list)" :key="oe" :title="'复制 '+oe" @click="copy(oe)">{{ oe }}</button>
        </p>
        <template v-if="!draft">
          <p v-for="(group,key) in links" :key="key">{{ key === "opposite" ? "对侧件" : "状态变体" }}
            <button v-for="p in group" :key="p.productId" @click="open(p)">{{ p.bld }}</button>
            {{ group.length ? "" : "—" }}
          </p>
        </template>
        <form @submit.prevent="save">
          <div class="pack">
            <label v-for="k in fieldKeys" :key="k">{{ packagingLabels[k] }}
              <input v-if="editable && draft" v-model.trim="draft[k]" :disabled="busy" maxlength="60">
              <b v-else>{{ current.packaging[k] || "—" }}</b>
            </label>
          </div>
          <button v-if="editable && draft" class="primary" type="submit" :disabled="busy">保存到物料资料</button>
        </form>
        <span role="status">{{ message }}</span>
      </template>
    </dialog>
  </section>
</template>
<style scoped>
.catalog,dialog { color:#173252; background:#fff; font-size:14px }
header { display:flex; gap:9px; flex-wrap:wrap; align-items:center; padding:12px 0 }
strong { font-size:17px; margin-right:auto }
input,select,button { border:1px solid #bccdde; color:inherit; border-radius:5px; padding:6px 9px; background:white }
button,summary { cursor:pointer }
button:disabled { opacity:.6 }
.link { color:#075ea6; border:0; font-weight:bold }
.primary { background:#1565af; color:white }
.scroll { overflow:auto; min-height:290px; max-height:72vh }
table { border-collapse:collapse; min-width:100%; white-space:nowrap }
td,th { border-bottom:1px solid #e0e7ef; text-align:left; padding:6px 10px }
th { background:#eff5fa; position:sticky; top:0 }
th:has(details[open]) { z-index:2 }
.picker { display:grid; gap:6px; position:absolute; top:100%; left:0; padding:10px; background:white;
  box-shadow:0 5px 18px #20375726; max-height:200px; overflow:auto; min-width:155px }
tr:hover,.chip { background:#eef6ff }
.chip { margin:2px; border-radius:20px }
dialog { width:min(720px,88vw); border:1px solid #c8d8e6; border-radius:10px; padding:14px 20px }
dialog::backdrop { background:#132c4a55 }
img { object-fit:contain }
dialog img { float:right }
.pack { clear:both; display:grid; grid-template-columns:repeat(auto-fit,minmax(165px,1fr)); gap:12px;
  padding:14px; margin:10px 0; background:#f3f7fb }
.pack label { display:grid; gap:5px }
.pack input { min-width:0 }
</style>
