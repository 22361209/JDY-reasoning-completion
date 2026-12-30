<script setup lang="ts">
import AppSearchTagInput from "../../components/ui/AppSearchTagInput.vue"
import AppSearchEmpty from "../../components/ui/AppSearchEmpty.vue"
import { computed, ref, watch } from 'vue'
import PickerDialog from './PickerDialog.vue'
import RecordPager from './RecordPager.vue'
import { formatNumber } from './numberFormat'
import { sourceKey, sourcePool, summarize, toggleSource, validateBasket, type SourceLine, type Guard } from './sourcePickerModel'

// Mount once per picker session. A remote host validates snapshots by selected keys, not by the visible page.
const searchBox = ref<InstanceType<typeof AppSearchTagInput>>()
const props = defineProps<{
  types: readonly { key: string; label: string }[]
  rows: readonly SourceLine[]
  guard?: Guard
  keyword?: string
  single?: boolean
  loading?: boolean
  description?: string
  message?: string
  testPrefix?: string
  remotePages?: { page:number; hasNext:boolean }
}>()
const emit = defineEmits<{ close: []; edit: []; search: [terms:string[]]; page: [page:number]; confirm: [rows: SourceLine[]] }>()
const type = ref(props.types[0]?.key ?? '')
const terms = ref(props.keyword?.trim() ? [props.keyword.trim()] : []), query = ref<string[]>([]), onlyRemaining = ref(true)
const page = ref(1), pageSize = 20
const selected = ref<SourceLine[]>([])
const notice = ref('')
const pool = computed(() => props.rows.filter(row => props.types.some(t => t.key === row.type)))
const showPacking = computed(() => pool.value.some(row => row.pending || row.packed) ||
  selected.value.some(row => row.pending || row.packed))
const filtered = computed(() => sourcePool(pool.value, type.value, query.value, onlyRemaining.value))
const pages = computed(() => Math.ceil(filtered.value.length / pageSize))
const visible = computed(() => props.remotePages ? filtered.value : filtered.value.slice((page.value - 1) * pageSize, page.value * pageSize))
const keys = computed(() => new Set(selected.value.map(sourceKey)))
const totals = computed(() => summarize(selected.value))
const stale = computed(() => validateBasket(selected.value, props.testPrefix ? selected.value : pool.value, props.guard))
watch(selected,()=>emit('edit'),{flush:'sync'})
watch([type, onlyRemaining], () => { page.value = 1; notice.value = '' })
watch(pages, n => { page.value = Math.min(page.value, n || 1) })
watch(() => props.types.map(t => t.key), types => {
  if (!types.includes(type.value)) type.value = types[0] ?? ''
})
function search() {
  if (props.loading) return
  if (props.testPrefix) emit('search',terms.value)
  else query.value = terms.value
  page.value = 1
  notice.value = ''
}
function toggle(row: SourceLine) {
  if (props.loading) return
  const replace = props.single && !keys.value.has(sourceKey(row))
  const result = toggleSource(replace ? [] : selected.value, row, props.guard)
  if (result.error) { notice.value = result.error; return }
  selected.value = result.rows
  notice.value = result.error
}
function togglePage(checked: boolean) {
  if (props.loading || props.single) return
  let next = selected.value
  let reason = ''
  for (const row of visible.value) {
    if (checked === keys.value.has(sourceKey(row))) continue
    const result = toggleSource(next, row, props.guard)
    if (result.error) reason = result.error
    else next = result.rows
  }
  selected.value = next
  notice.value = reason
}
function select(event: Event, row: SourceLine) {
  toggle(row)
  const checkbox = event.target as HTMLInputElement
  checkbox.checked = keys.value.has(sourceKey(row))
}
function confirm() {
  if (!stale.value && selected.value.length) {
    if (props.testPrefix) { emit('confirm', [...selected.value]); return }
    const live = new Map(pool.value.map(row => [sourceKey(row), row]))
    emit('confirm', selected.value.map(row => ({ ...live.get(sourceKey(row))! })))
  }
}
</script>

<template>
  <PickerDialog class="source-picker" title="选源单" :data-testid="testPrefix+'-source-selector-dialog'" @dismiss="emit('close')">
    <template #tabs>
      <nav class="uc-tabs" aria-label="来源单据">
        <AppButton size="xs" variant="link" v-for="t in types" :key="t.key" type="button"
          :aria-pressed="type === t.key" @click="type = t.key">{{ t.label }}</AppButton>
      </nav>
    </template>
    <div class="uc-tools">
      <AppSearchTagInput ref="searchBox" v-model="terms" :disabled="loading" :data-testid="testPrefix+'-source-selector-search'"
        autofocus placeholder="单号、物料、往来单位" aria-label="筛选源单" @query="search" />
      <AppButton type="button" variant="secondary" :data-testid="testPrefix+'-source-selector-query'" :disabled="loading" @click="searchBox?.submit()">查询</AppButton>
      <label><input v-model="onlyRemaining" type="checkbox">仅看有可引余量</label>
      <span>{{ single ? '单选' : '限同一往来单位、同币别' }} {{ selected[0]?.partyName }} {{ guard?.currency ?? selected[0]?.currency }}</span>
      <RecordPager v-if="remotePages" :current="remotePages.page" :total="remotePages.page + Number(remotePages.hasNext)" :busy="loading" @change="emit('page',$event)" />
      <RecordPager v-else :current="page" :total="pages" show-count @change="page = $event" />
    </div>
    <div v-if="description" class="uc-hint">{{ description }}</div>
    <div class="uc-split" :inert="loading || undefined">
      <div class="uc-grid pool" :class="{ packing: showPacking }" :data-testid="testPrefix+'-source-selector-table-core'" role="table" aria-label="待选明细">
        <div class="uc-row uc-head" role="row">
          <span role="columnheader"><input v-if="!single" type="checkbox" aria-label="选择本页" :data-testid="testPrefix+'-source-selector-select-all'"
            :checked="!!visible.length && visible.every(row=>keys.has(sourceKey(row)))"
            @change="togglePage(($event.target as HTMLInputElement).checked)"><template v-else>选</template></span>
          <span v-for="title in ['单号 / 往来单位','行号','物料','仓库','交期',...(showPacking ? ['待拣','已包'] : []),'原单量','已下推','可引余量']"
            :key="title" role="columnheader">{{ title }}</span>
        </div>
        <div v-for="row in visible" :key="sourceKey(row)" class="uc-row" role="row"
          :class="{ selected: keys.has(sourceKey(row)) }">
          <span role="cell"><input type="checkbox" :data-testid="testPrefix+'-source-line-'+row.lineId" :aria-label="[row.billNo,row.lineNo,row.warehouse,row.material].join(' ')"
            :checked="keys.has(sourceKey(row))" @change="select($event, row)"></span>
          <span role="cell" :title="row.billNo + ' ' + row.partyName">{{ row.billNo }} · {{ row.partyName }}</span>
          <span role="cell" :title="row.lineNo">{{ row.lineNo || '—' }}</span>
          <span role="cell" :title="row.material">{{ row.material }}</span>
          <span role="cell" :title="row.warehouse">{{ row.warehouse || '—' }}</span>
          <span role="cell" :class="{ 'uc-urgent': row.urgent }">{{ row.urgent ? '急 ' : '' }}{{ row.due }}</span>
          <template v-if="showPacking">
            <span role="cell" class="uc-num" :title="row.pending">{{ formatNumber(row.pending) || '—' }}</span>
            <span role="cell" class="uc-num" :title="row.packed">{{ formatNumber(row.packed) || '—' }}</span>
          </template>
          <span role="cell" class="uc-num" :title="row.original">{{ formatNumber(row.original) }}</span>
          <span role="cell" class="uc-num" :title="row.pushed">{{ formatNumber(row.pushed) }}</span>
          <span role="cell" class="uc-num uc-remaining" :title="row.remaining">{{ formatNumber(row.remaining) }}</span>
        </div>
        <AppSearchEmpty v-if="!loading && !visible.length" :terms="terms" @clear="searchBox?.clear()"><p class="uc-empty">没有符合条件的明细</p></AppSearchEmpty>
      </div>
      <aside class="uc-basket">
        <h3>已选明细 [{{ selected.length }}]
          <AppButton size="xs" variant="link" type="button" class="uc-end" @click="selected = []; notice = ''">清空</AppButton>
        </h3>
        <article v-for="row in selected" :key="sourceKey(row)">
          <AppButton size="xs" variant="link" tone="danger" type="button" :aria-label="'移除 ' + row.material" @click="toggle(row)">移除</AppButton>
          {{ row.material }}<br>{{ row.billNo }} · 行号 {{ row.lineNo || '—' }}
          <br>仓库 {{ row.warehouse || '—' }} · 可引 <strong class="uc-remaining">{{ formatNumber(row.remaining) }}</strong>
          <div v-if="row.pending || row.packed">待拣 {{ formatNumber(row.pending) || '—' }} · 已包 {{ formatNumber(row.packed) || '—' }}</div>
        </article>
        <p v-if="!selected.length" class="uc-empty">勾选左侧明细加入</p>
      </aside>
    </div>
    <footer class="uc-footer uc-total" :data-testid="testPrefix+'-source-selector-summary'">
      <span role="alert" class="uc-urgent" :data-testid="testPrefix+'-source-selector-message'">{{ loading ? '正在核对来源…' : stale || notice || message }}</span>
      <strong class="uc-end" :data-testid="testPrefix+'-source-selector-count'" aria-live="polite">共 {{ totals.documents }} 张 · {{ formatNumber(totals.total) }} 件</strong>
      <button class="uc-btn" type="button" :data-testid="testPrefix+'-source-selector-cancel'" @click="emit('close')">取消</button>
      <button class="uc-btn" data-kind="primary" type="button" :disabled="loading || !selected.length || !!stale" :data-testid="testPrefix+'-source-selector-ok'"
        @click="confirm">确定带回（{{ selected.length }} 行）</button>
    </footer>
  </PickerDialog>
</template>

<style scoped>
.uc-hint { font-size:12px; padding:4px 12px; color:#475569 }
:global(.uc-modal.source-picker:not(.uc-full)) { width: min(1540px,96vw); }
.uc-basket { width: clamp(250px, 21vw, 310px); }
.pool { --uc-min: 910px; --identity: 36px 1.4fr 54px 1.25fr minmax(96px,.75fr) 120px;
  --uc-columns: var(--identity) repeat(3, minmax(90px,.6fr)); }
.pool.packing { --uc-min: 1040px; --uc-columns: var(--identity) repeat(5,minmax(76px,.57fr)); }
.pool.packing .uc-head > :nth-last-child(-n+5),
.pool .uc-head > :nth-last-child(-n+3) { text-align: right; }
</style>
