<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import PickerDialog from './PickerDialog.vue'
import RecordPager from './RecordPager.vue'
import { formatNumber } from './numberFormat'
import { sourceKey, sourcePool, summarize, toggleSource, validateBasket, type SourceLine, type Guard } from './sourcePickerModel'

// Mount once per picker session. rows is the complete authorized projection, before local paging.
const props = defineProps<{
  types: readonly { key: string; label: string }[]
  rows: readonly SourceLine[]
  guard?: Guard
}>()
const emit = defineEmits<{ close: []; confirm: [rows: SourceLine[]] }>()
const type = ref(props.types[0]?.key ?? '')
const text = ref(''), query = ref(''), onlyRemaining = ref(true)
const page = ref(1), pageSize = 20
const selected = ref<SourceLine[]>([])
const notice = ref('')
const pool = computed(() => props.rows.filter(row => props.types.some(t => t.key === row.type)))
const filtered = computed(() => sourcePool(pool.value, type.value, query.value, onlyRemaining.value))
const pages = computed(() => Math.ceil(filtered.value.length / pageSize))
const visible = computed(() => filtered.value.slice((page.value - 1) * pageSize, page.value * pageSize))
const keys = computed(() => new Set(selected.value.map(sourceKey)))
const totals = computed(() => summarize(selected.value))
const stale = computed(() => validateBasket(selected.value, pool.value, props.guard))
watch([type, onlyRemaining], () => { page.value = 1; notice.value = '' })
watch(pages, n => { page.value = Math.min(page.value, n || 1) })
watch(() => props.types.map(t => t.key), types => {
  if (!types.includes(type.value)) type.value = types[0] ?? ''
})
function search() {
  query.value = text.value
  page.value = 1
  notice.value = ''
}
function toggle(row: SourceLine) {
  const result = toggleSource(selected.value, row, props.guard)
  selected.value = result.rows
  notice.value = result.error
}
function select(event: Event, row: SourceLine) {
  toggle(row)
  const checkbox = event.target as HTMLInputElement
  checkbox.checked = keys.value.has(sourceKey(row))
}
function confirm() {
  if (!stale.value && selected.value.length) {
    const live = new Map(pool.value.map(row => [sourceKey(row), row]))
    emit('confirm', selected.value.map(row => ({ ...live.get(sourceKey(row))! })))
  }
}
</script>

<template>
  <PickerDialog title="选源单" @dismiss="emit('close')">
    <template #tabs>
      <nav class="uc-tabs" aria-label="来源单据">
        <button v-for="t in types" :key="t.key" type="button" class="uc-link"
          :aria-pressed="type === t.key" @click="type = t.key">{{ t.label }}</button>
      </nav>
    </template>
    <div class="uc-tools">
      <input v-model="text" type="search" autofocus placeholder="单号、物料、往来单位 · 回车查询"
        aria-label="筛选源单" @keydown.enter.prevent="!$event.isComposing && search()" @search="search">
      <label><input v-model="onlyRemaining" type="checkbox">仅看有可引余量</label>
      <span>限同一往来单位、同币别 {{ selected[0]?.partyName }} {{ guard?.currency ?? selected[0]?.currency }}</span>
      <RecordPager :current="page" :total="pages" show-count @change="page = $event" />
    </div>
    <div class="uc-split">
      <div class="uc-grid pool" role="table" aria-label="待选明细">
        <div class="uc-row uc-head" role="row">
          <span v-for="title in ['选','单号 / 往来单位','物料','交期','原单量','已下推','可引余量']"
            :key="title" role="columnheader">{{ title }}</span>
        </div>
        <div v-for="row in visible" :key="sourceKey(row)" class="uc-row" role="row"
          :class="{ selected: keys.has(sourceKey(row)) }">
          <span role="cell"><input type="checkbox" :aria-label="row.billNo + ' ' + row.material"
            :checked="keys.has(sourceKey(row))" @change="select($event, row)"></span>
          <span role="cell" :title="row.billNo + ' ' + row.partyName">{{ row.billNo }} · {{ row.partyName }}</span>
          <span role="cell" :title="row.material">{{ row.material }}</span>
          <span role="cell" :class="{ 'uc-urgent': row.urgent }">{{ row.urgent ? '急 ' : '' }}{{ row.due }}</span>
          <span role="cell" class="uc-num" :title="row.original">{{ formatNumber(row.original) }}</span>
          <span role="cell" class="uc-num" :title="row.pushed">{{ formatNumber(row.pushed) }}</span>
          <span role="cell" class="uc-num uc-remaining" :title="row.remaining">{{ formatNumber(row.remaining) }}</span>
        </div>
        <p v-if="!visible.length" class="uc-empty">没有符合条件的明细</p>
      </div>
      <aside class="uc-basket">
        <h3>已选明细 [{{ selected.length }}]
          <button type="button" class="uc-link uc-end" @click="selected = []; notice = ''">清空</button>
        </h3>
        <article v-for="row in selected" :key="sourceKey(row)">
          <button type="button" class="uc-link" :aria-label="'移除 ' + row.material" @click="toggle(row)">移除</button>
          {{ row.material }}<br>{{ row.billNo }} · <strong class="uc-remaining">{{ formatNumber(row.remaining) }}</strong>
        </article>
        <p v-if="!selected.length" class="uc-empty">勾选左侧明细加入</p>
      </aside>
    </div>
    <footer class="uc-footer uc-total">
      <span role="alert" class="uc-urgent">{{ stale || notice }}</span>
      <strong class="uc-end" aria-live="polite">共 {{ totals.documents }} 张 · {{ formatNumber(totals.total) }} 件</strong>
      <button class="uc-btn" data-kind="primary" type="button" :disabled="!selected.length || !!stale"
        @click="confirm">确定带回（{{ selected.length }} 行）</button>
    </footer>
  </PickerDialog>
</template>

<style scoped>
.pool { --uc-min: 735px; --uc-columns: 36px 1.4fr 1.2fr 104px repeat(3, minmax(96px, 1fr)); }
.pool .uc-head > :nth-last-child(-n+3) { text-align: right; }
</style>
