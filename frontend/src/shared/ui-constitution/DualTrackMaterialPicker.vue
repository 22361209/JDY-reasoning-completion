<script setup lang="ts">
import { permissionReason } from "../../shared/standards/permissions/permissionReason.ts"
import { PERMISSIONS } from "../../shared/standards/permissions/permissionCatalog.generated.ts"
import AppSearchTagInput from "../../components/ui/AppSearchTagInput.vue"
import AppSearchEmpty from "../../components/ui/AppSearchEmpty.vue"
import { computed, nextTick, onBeforeUnmount, ref, useId, watch } from 'vue'
import ProductCategorySidebar from '../../components/ProductCategorySidebar.vue'
import PickerDialog from './PickerDialog.vue'
import RecordPager from './RecordPager.vue'
import { formatNumber } from './numberFormat'
import { categoryTree, filterMaterials, lookupKey, matches, materialColumns, resolveMaterials, toggleMaterial,
  type Material, type Category } from './materialPickerModel'

const searchBox = ref<InstanceType<typeof AppSearchTagInput>>()
const props = defineProps<{
  single?: boolean
  singleTrigger?: boolean
  items: readonly Material[]
  categories: readonly Category[]
  modelValue?: string
  testId?: string
  selectorId?: string
  message?: string
  dialogOnly?: boolean
  canStock?: boolean
  pickerTitle?: string
  canCreate?: boolean
  disabled?: boolean
  maxlength?: number
}>()
const emit = defineEmits<{
  'update:modelValue': [string]
  choose: [rows: Material[]]
  focusQuantity: []
  load: []
  cancel: []
  paste: [event:ClipboardEvent]
  navigate: [event:KeyboardEvent]
  create: [accept: (item: Material) => void]
}>()
const id = useId()
const input = ref<HTMLInputElement>(), panel = ref<HTMLElement>()
const text = ref(props.modelValue ?? '')
let request = 0
let composing = false
// Invalidate an outstanding create before notifying the host, even for an edit back to the same code.
function setText(value: string) {
  request++
  text.value = value
}
watch(() => props.modelValue, value => setText(value ?? ''), { flush: 'sync' })
function beginComposition() {
  composing = true
  request++
}
function endComposition(event: CompositionEvent) {
  composing = false
  onInput(event)
}
function onInput(event: Event) {
  if (composing || (event as InputEvent).isComposing) { request++; return }
  setText((event.target as HTMLInputElement).value)
  emit('update:modelValue', text.value)
  open()
}
const expanded = ref(false), active = ref(0)
const columns = computed(() => props.single ? materialColumns.slice(0, 3) : materialColumns)
const searchHint = '编码、名称、规格、单位、物料分类、条码'
const suggestions = computed(() => !expanded.value ? [] : props.items.filter(x => !x.disabled && (props.single || matches(x, text.value))).slice(0, 8))
const batch = ref(!!props.dialogOnly), drawer = ref(false)
const drawerTrigger = ref<HTMLButtonElement>(), hideDrawer = ref<Pick<HTMLButtonElement, "focus">>()
const category = ref(''), query = ref(props.dialogOnly && text.value.trim() ? [text.value.trim()] : [])
const descendants = ref(true), available = ref(true), inStock = ref(false), showDisabled = ref(false)
const page = ref(1), pageSize = 20
const ids = ref<string[]>([])
const tree = computed(() => categoryTree(props.categories))
const nodes = computed(() => !batch.value ? [] : tree.value.filter(node => !available.value || !node.disabled))
const filtered = computed(() => !batch.value ? [] : filterMaterials(props.items, tree.value, {
  category: category.value, descendants: descendants.value, query: query.value,
  inStock: inStock.value, showDisabled: showDisabled.value
}))
const pages = computed(() => Math.ceil(filtered.value.length / pageSize))
const visible = computed(() => filtered.value.slice((page.value - 1) * pageSize, page.value * pageSize))
const selection = computed(() => resolveMaterials(ids.value, props.items))
const basket = computed(() => {
  if (!ids.value.length) return []
  const live = new Map(props.items.map(x => [x.id, x]))
  return ids.value.map(id => ({ id, item: live.get(id) }))
})
watch(nodes, list => { if (!list.some(x => x.id === category.value)) category.value = '' })
watch([category, descendants, query, inStock, showDisabled], () => { page.value = 1 })
watch(pages, n => { page.value = Math.min(page.value, n || 1) })
watch(suggestions, () => { active.value = 0; nextTick(position) })

function position() {
  const el = panel.value, rect = input.value?.getBoundingClientRect()
  if (!expanded.value || !el || !rect) return
  const bottom = innerHeight - rect.bottom, top = rect.top
  const below = bottom >= el.scrollHeight || bottom >= top
  el.style.maxHeight = Math.max(90, (below ? bottom : top) - 8) + 'px'
  el.style.left = Math.max(4, Math.min(rect.left, innerWidth - el.offsetWidth - 4)) + 'px'
  el.style.top = Math.max(0, below ? rect.bottom + 2 : rect.top - el.offsetHeight - 2) + 'px'
}
function open() {
  if (props.disabled || batch.value || expanded.value) return
  if (props.single) emit('load')
  expanded.value = true
  active.value = 0
  panel.value?.showPopover()
  position()
  window.addEventListener('scroll', position, true)
  window.addEventListener('resize', position)
}
function close() {
  expanded.value = false
  panel.value?.hidePopover()
  window.removeEventListener('scroll', position, true)
  window.removeEventListener('resize', position)
}
function escapeLookup(event: KeyboardEvent) {
  if (!expanded.value || event.isComposing || event.repeat) return
  event.stopPropagation()
  event.preventDefault()
  close()
  input.value?.focus()
}
function leave(e: FocusEvent) {
  if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node | null)) close()
}
function more() {
  if (props.single) { input.value?.focus(); open(); return }
  close()
  input.value?.focus()
  emit("load")
  query.value = !text.value.trim() || props.items.some(x=>x.code===text.value) ? [] : [text.value.trim()]
  category.value = ''
  page.value = 1
  batch.value = true
}
function cancel() {
  dismiss()
  if (props.dialogOnly) emit("cancel")
}
function dismiss() {
  batch.value = false
  drawer.value = false
  ids.value = []
}
function choose(rows: Material[] | undefined) {
  if (props.disabled || !rows?.length || rows.some(x => x.disabled)) return
  if (props.single) {
    close()
    emit('choose', [{ ...rows[0] }])
    return
  }
  setText(rows[0].code)
  close()
  dismiss()
  emit('update:modelValue', text.value)
  emit('choose', rows.map(x => ({ ...x })))
  nextTick(() => emit('focusQuantity'))
}
function pick(item: Material) {
  choose(resolveMaterials([item.id], props.items))
}
function keyboard(e: KeyboardEvent) {
  if (e.isComposing || e.keyCode === 229 || props.disabled) return
  if (!expanded.value && !['ArrowDown', 'ArrowUp', 'F7'].includes(e.key)) return
  if (!expanded.value && e.key !== "F7") {
    e.preventDefault()
    e.stopPropagation()
    open()
    return
  }
  const result = lookupKey(e.key, active.value, suggestions.value.length)
  if (result === undefined) {
    if (e.key === 'Enter' && expanded.value && text.value.trim()) {
      e.preventDefault()
      e.stopPropagation()
    }
    return
  }
  e.preventDefault()
  e.stopPropagation()
  if (result === 'more') more()
  else if (result === 'close') close()
  else if (result === 'choose') pick(suggestions.value[active.value])
  else {
    active.value = result
    nextTick(() => panel.value?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' }))
  }
}
function toggleDrawer() {
  drawer.value = !drawer.value
  nextTick(() => (drawer.value ? hideDrawer : drawerTrigger).value?.focus())
}
function escapeDrawer(event: KeyboardEvent) {
  if (drawer.value && event.key === 'Escape' && !event.isComposing) {
    event.preventDefault()
    event.stopPropagation()
    toggleDrawer()
  }
}
function create() {
  if (!props.canCreate || props.disabled) return
  close()
  if (!batch.value) input.value?.focus()
  const token = ++request
  const fromBatch = batch.value
  emit('create', item => {
    if (token !== request || fromBatch !== batch.value || !props.canCreate || props.disabled || item.disabled) return
    request++
    if (!item.id.trim()) return
    if (!fromBatch) choose([item])
    else if (props.dialogOnly) ids.value = [item.id]
    else if (!ids.value.includes(item.id)) ids.value = toggleMaterial(ids.value, item)
  })
}
watch(batch, () => { request++ })
watch(() => props.disabled, disabled => { if (disabled) { request++; close(); dismiss() } })
onBeforeUnmount(() => { request++; close() })
</script>

<template>
  <div v-if="!dialogOnly" class="uc-lookup" @focusout="leave" @keydown.esc="escapeLookup">
    <input ref="input" :data-entry-selector="selectorId" :data-testid="testId" @focus="emit('load')" @paste="emit('paste',$event)"
      @compositionstart="beginComposition" @compositionend="endComposition" role="combobox" :placeholder="single ? '物料编码、名称或规格' : undefined"
      :aria-label="single ? '物料编码、名称或规格' : '查找物料，' + searchHint" aria-autocomplete="list"
      :aria-expanded="expanded" :aria-controls="id" :disabled="disabled" :maxlength="maxlength" :value="text" :title="disabled ? text : undefined" autocomplete="off"
      :aria-activedescendant="expanded && suggestions.length ? id + '-' + active : undefined"
      @input="onInput"
      @keydown="keyboard($event); if (!$event.defaultPrevented) emit('navigate',$event)" @click="open">
    <button v-if="(!single || singleTrigger) && !disabled" type="button" class="selector-trigger" :data-testid="testId ? testId+'-open-selector' : undefined" aria-label="更多物料 F7" :disabled="disabled" @click="more">…</button>
    <div ref="panel" popover="manual" class="uc-suggest" :class="{ single }" @mousedown.prevent>
      <div :id="id" role="listbox" aria-label="物料候选" class="options">
        <div class="uc-row uc-head" aria-hidden="true"><span v-for="{ field, label } in columns" :key="field">{{ label }}</span></div>
        <div v-for="(item, i) in suggestions" :id="id + '-' + i" :key="item.id"
          role="option" :aria-selected="active === i" class="uc-row" @click="pick(item)">
          <span v-for="{ field } in columns" :key="field" :title="item[field]">{{ item[field] }}</span>
        </div>
        <p v-if="!suggestions.length" class="uc-empty" :data-testid="testId+'-candidate-message'">{{ message || '未找到物料' }}</p>
      </div>
      <footer v-if="!single" class="uc-footer">
        <AppButton size="sm" variant="link" icon="add" :disabled="!canCreate" :title="canCreate ? undefined : permissionReason(PERMISSIONS.MASTER_PRODUCT_WRITE)" @click="create">新增</AppButton>
        <AppButton size="xs" variant="link" type="button" class="uc-end" @click="more">… 更多 (F7)</AppButton>
      </footer>
    </div>
  </div>
  <PickerDialog v-if="batch" :title="pickerTitle || '选择物料'" @dismiss="cancel" :data-testid="dialogOnly ? 'master-selector-source-selector-dialog' : 'material-batch-dialog'" @keydown.capture="escapeDrawer">
    <div class="uc-tools">
      <AppSearchTagInput ref="searchBox" v-model="query" autofocus aria-label="查找物料" :placeholder="searchHint" />
      <AppButton size="sm" @click="searchBox?.submit()">查询</AppButton>
      <label><input :disabled="canStock===false" v-model="inStock" type="checkbox">仅显示有货</label>
      <label><input v-model="showDisabled" type="checkbox">显示已停用</label>
      <RecordPager :current="page" :total="pages" show-count @change="page = $event" />
    </div>
    <div v-if="message" role="status">{{ message }}</div>
    <div class="uc-split">
      <aside class="categories">
        <ProductCategorySidebar :nodes="nodes" :selected-category="category" @select="category=$event" />
        <label><input v-model="descendants" type="checkbox">包含下级</label>
        <label><input v-model="available" type="checkbox">仅显示可用分类</label>
        <button type="button" class="uc-btn" :disabled="!canCreate" :title="canCreate ? undefined : permissionReason(PERMISSIONS.MASTER_PRODUCT_WRITE)" @click="create">+ 新增</button>
      </aside>
      <div class="uc-grid products" role="table" aria-label="物料列表">
        <div class="uc-row uc-head" role="row">
          <span role="columnheader">选</span>
          <span v-for="{ field, label } in columns" :key="field" role="columnheader">{{ label }}</span>
          <span role="columnheader">可用量</span>
        </div>
        <div v-for="item in visible" :key="item.id" role="row" class="uc-row" :class="{ selected: ids.includes(item.id) }">
          <span role="cell"><input type="checkbox" :aria-label="item.code + ' ' + item.name" :disabled="item.disabled"
            :checked="ids.includes(item.id)" @change="ids = toggleMaterial(dialogOnly && !ids.includes(item.id) ? [] : ids, item)"></span>
          <span v-for="{ field } in columns" :key="field" role="cell" :title="item[field]">
            {{ field === 'name' && item.disabled ? '已停用 · ' : '' }}{{ item[field] }}
          </span>
          <span role="cell" class="uc-num" :title="item.stock">{{ formatNumber(item.stock) }}</span>
        </div>
        <AppSearchEmpty v-if="!visible.length" :terms="query" @clear="searchBox?.clear()"><p class="uc-empty">没有符合条件的物料</p></AppSearchEmpty>
      </div>
      <button ref="drawerTrigger" class="uc-btn drawer-trigger" data-kind="source" :aria-expanded="drawer"
        type="button" @click="toggleDrawer">已选 [{{ ids.length }}]</button>
      <aside v-if="drawer" class="uc-basket drawer">
        <h3>已选 [{{ ids.length }}]
          <AppButton size="xs" variant="link" type="button" class="uc-end" @click="ids = []">清空</AppButton>
          <AppButton size="xs" variant="link" ref="hideDrawer" type="button" @click="toggleDrawer">收起</AppButton>
        </h3>
        <article v-for="row in basket" :key="row.id">
          <AppButton size="xs" variant="link" tone="danger" type="button" @click="ids = ids.filter(id => id !== row.id)">移除</AppButton>
          {{ row.item?.code }} {{ row.item?.name ?? '已失效' }} {{ row.item?.disabled ? '（已停用）' : '' }}
        </article>
      </aside>
    </div>
    <footer class="uc-footer">
      <span v-if="!selection" role="alert" class="uc-urgent">物料已变更，请移除失效或已停用项</span>
      <button type="button" class="uc-btn" @click="cancel">取消</button>
      <button type="button" class="uc-btn" data-kind="primary" :disabled="!selection?.length" @click="choose(selection)">
        确定带回（{{ ids.length }} 行）
      </button>
    </footer>
  </PickerDialog>
</template>

<style scoped>
input::placeholder { color:#465e76; opacity:1 }
.uc-lookup { display: flex; width: 100%; min-width: 0; }
.uc-lookup input { flex: 1; min-width: 0; }
.uc-suggest {
  position: fixed; inset: auto; margin: 0; padding: 0; width: min(690px,96vw);
  border: 1px solid var(--uc-border); border-radius: 6px; color: var(--uc-ink);
  box-shadow: 0 8px 30px #152e5326; font-size: 12px; --uc-columns: 1.1fr 1.5fr 1.25fr .55fr 1fr;
}
.uc-suggest.single { width:min(460px,96vw); --uc-columns:1fr 1.6fr 1fr }
.uc-suggest:popover-open { display: flex; flex-direction: column; }
.options { overflow: auto; scroll-padding-top: var(--uc-row); }
.options [role=option] { cursor: pointer; }
.categories { display: flex; flex-direction: column; gap: 6px; width: 164px; border-right: 1px solid var(--uc-border); padding: 8px; }
.categories label { display:flex; flex-direction:row; align-items:center; gap:5px; font-size:12px; }
.categories label input { width:auto; height:auto; margin:0; }
.uc-tools { flex-wrap:wrap; }
.uc-split { min-width:0; }
.products { --uc-columns: 36px 1.1fr 1.5fr 1.25fr .55fr 1fr .8fr; margin-right: 34px; }
.uc-row { height:auto; min-height:var(--uc-row); }
.uc-row > span {
  min-width:0; white-space:normal; overflow-wrap:anywhere; line-height:18px;
  padding-block:6px; align-content:center; text-align:left;
}
.uc-row > .uc-num { text-align:right; }
.uc-head > span { text-wrap:balance; }
.uc-row input[type="checkbox"] { margin:0; }
.drawer-trigger { position: absolute; right: 0; top: 25%; writing-mode: vertical-rl; padding: 10px 5px; }
.drawer { position: absolute; inset: 0 0 0 auto; z-index: 2; box-shadow: -5px 0 20px #13274320; }
@media (max-width: 800px) {
  .uc-split { flex-direction:column; min-height:300px; }
  .categories { width:100%; flex-flow:row wrap; align-items:center; }
  .categories :deep(nav) { flex:1 0 100%; max-height:72px; }
  .categories :deep(nav button) { white-space:normal; overflow-wrap:anywhere; }
  .products { --uc-columns:24px 1fr 1.2fr 1fr .7fr 1fr 1fr; margin-right:0; }
  .uc-row > span { padding-inline:3px; }
  .drawer-trigger { position:static; align-self:flex-end; writing-mode:horizontal-tb; padding:0 10px; margin:4px 8px; }
}
</style>
