<script setup lang="ts">
import { permissionReason } from "../../shared/standards/permissions/permissionReason.ts"
import { PERMISSIONS } from "../../shared/standards/permissions/permissionCatalog.generated.ts"
import StatusBadge from "../../components/ui/StatusBadge.vue"
import AppEmpty from "../../components/ui/AppEmpty.vue"
import AppLoading from "../../components/ui/AppLoading.vue"
import { appFeedback } from "../../components/ui/useAppFeedback.ts";
import FeedbackToast from "../../components/FeedbackToast.vue"
import AppSearchTagInput from "../../components/ui/AppSearchTagInput.vue"
import AppSearchEmpty from "../../components/ui/AppSearchEmpty.vue"
import ActionBar from "../../components/ActionBar.vue"
import { defineAction } from "../../components/actions/actionRegistry"
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { clientUuid } from '../../services/clientUuid'
import TableCore from '../../components/table/TableCore.vue'
import ShipmentPhotoReviewDesk from './ShipmentPhotoReviewDesk.vue'
import ShipmentPhotoMobileCapture from './ShipmentPhotoMobileCapture.vue'
import ShipmentCreate from './ShipmentCreate.vue'
import { readLane, statuses, shipmentFilterValue } from './model'
import { shipmentPhotoApi, type Options, type Summary } from './shipmentPhotoApi'
import './photos.css'

const searchBox = ref<InstanceType<typeof AppSearchTagInput>>()
const props = defineProps<{ account:string; active:boolean; manage?:boolean; capture?:boolean; view?:boolean; canExport?:boolean; mobile?:boolean }>()
const emit = defineEmits<{ dirty:[boolean]; writing:[boolean]; conflict:[] }>()
const lane = readLane()
const locked = ref(false)
const rows = ref<Summary[]>([])
const options = ref<Options>()
const shipmentId = ref('')
const creating = ref(false)
const query = ref<string[]>([]), status = ref(''), sourceQuery = ref<string[]>([]), error = ref('')
const reading = ref(false), writing = ref(false), edited = ref(false)
const visible = computed(() => rows.value.filter(r => !status.value || r.status === status.value))
const columns = computed(() => [
  {key:'shipmentNo',title:'货照单号',width:props.capture && props.view ? 246 : 166}, {key:'orderNo',title:'来源单号 / 批次',width:150},
  {key:'customer',title:'客户名称',width:170}, {key:'type',title:'客户类型',width:95},
  {key:'status',title:'放行状态',width:98}, {key:'createdAt',title:'创建时间',width:150}
])
let epoch = 0
function cancel() {
  epoch++
  lane.cancel()
  reading.value = false
}
let unmounted = false
let createRequestId = ''
function resetEditor() {
  cancel()
  createRequestId = ''
  creating.value = edited.value = writing.value = false
  emit('dirty',false)
  emit('writing',false)
}
const api = shipmentPhotoApi(props.account, () => {
  if (unmounted || locked.value) return
  locked.value = true
  rows.value = []
  options.value = undefined
  resetEditor()
  emit('conflict')
})
function dirty(value:boolean) {
  if (unmounted || locked.value) return
  edited.value = value
  emit('dirty',value)
}
function fail(e:unknown) { error.value = e instanceof Error ? e.message : '请刷新后核对货照任务' }
async function load() {
  cancel()
  if (unmounted || !props.active || locked.value || shipmentId.value) return
  const ticket = epoch
  reading.value = true
  error.value = ''
  try {
    if (creating.value) {
      const value = await lane.run(signal => api.options(sourceQuery.value, signal))
      if (value && ticket === epoch) options.value = value
    } else {
      const value = await lane.run(signal => api.list(query.value, signal))
      if (value && ticket === epoch) rows.value = value
    }
  } catch (e) { if (ticket === epoch) fail(e) }
  finally { if (ticket === epoch) reading.value = false }
}
function toggleCreate(show:boolean) {
  if (writing.value) return
  cancel()
  options.value = undefined
  sourceQuery.value = []
  error.value = ''
  createRequestId = show ? clientUuid() : ''
  creating.value = show
  emit('dirty', show)
  if (show) void load()
}
const captureSelected = ref(false)
async function open(id:string, capture=false) {
  if (writing.value || locked.value || (edited.value && !await appFeedback.confirm({ title: "确认操作", message: '放弃未提交的审核原因并返回列表？', danger: true }))) return
  if (unmounted || writing.value || locked.value) return
  cancel()
  edited.value = false
  emit('dirty',false)
  captureSelected.value = capture
  shipmentId.value = id
  error.value = ''
  if (!id) void load()
}
function busy(value:boolean) {
  if (unmounted || locked.value) return
  writing.value = value
  emit('writing',value)
}
async function create(input:object) {
  if (!props.manage || unmounted || writing.value || locked.value || !props.active || !createRequestId) return
  busy(true)
  error.value = ''
  try {
    const result = await api.create(input, createRequestId)
    if (unmounted || locked.value) return
    createRequestId = ''
    creating.value = false
    shipmentId.value = result.id
    emit('dirty',false)
  } catch (e) { if (!unmounted && !locked.value) fail(e) }
  finally { busy(false) }
}
const captureMode = computed(() => props.mobile || (props.capture && (!props.view || captureSelected.value)))
const detail = computed(() => ({ api, shipmentId:shipmentId.value, accountSetId:props.account,
  manage:!!props.manage, canExport:!!props.canExport, capture:!!props.capture, active:props.active,
  role:captureMode.value ? (props.mobile ? 'capture' : 'desktopCapture') : 'review', tab:'sales-shipment-photos' }))
watch(() => props.active, () => void load(), { immediate:true })
onBeforeUnmount(() => {
  unmounted = true
  resetEditor()
})
defineExpose({goBack(){
  if(!shipmentId.value) return false
  open('')
  return true
}})
</script>
<template>
  <section class="sp-photo sp-page" :class="{ 'sp-hand':mobile }" aria-label="出货货照">
    <p v-if="locked" role="alert" class="sp-alert">账套已切换，请刷新后再操作</p>
    <template v-else-if="shipmentId">
      <ShipmentPhotoMobileCapture v-if="captureMode" v-bind="detail" @back="open('')" @writing="busy" />
      <ShipmentPhotoReviewDesk v-else v-bind="detail" @back="open('')" @writing="busy" @dirty="dirty" />
    </template>
    <template v-else>
      <form class="sp-bar" @submit.prevent="searchBox?.submit()">
        <AppSearchTagInput ref="searchBox" v-model="query" :disabled="reading" aria-label="搜索货照" placeholder="货照单号、来源单号或客户" @query="load()" />
        <select v-if="!mobile" v-model="status" aria-label="放行状态">
          <option value="">全部状态</option><option v-for="(label,k) in statuses" :key="k" :value="k">{{ label }}</option>
        </select>
        <AppLoading v-if="reading" label="查询中" />
        <span v-else>{{ visible.length }} 条</span>
        <ActionBar desk :actions="[
          defineAction('create', { label: '+ 新建货照任务', visible: !mobile && !creating, enabled: !!manage, title: manage ? undefined : permissionReason(view === false ? PERMISSIONS.SALES_SHIPMENT_PHOTO_VIEW : PERMISSIONS.SALES_SHIPMENT_PHOTO_REVIEW), run: () => toggleCreate(true) }),
          defineAction('query', { label: '查询', enabled: !reading, run: () => searchBox?.submit() })
        ]" />
      </form>
      <AppEmpty v-if="!reading && !error && !visible.length && query.length >= 2" kind="filter-empty" variant="inline">
        <AppSearchEmpty :terms="query" @clear="searchBox?.clear()" />
      </AppEmpty>
      <FeedbackToast :message="(error && !creating) ? (error) : ''" tone="error" />
      <div v-if="mobile" class="sp-cards">
        <button v-for="row in visible" :key="row.id" @click="open(row.id)">
          <strong>{{ row.customer }}</strong><StatusBadge class="sp-card-result" domain="shipment" :status="row.status" />
          <div>{{ row.shipmentNo }} · {{ row.orderNo }}</div>
        </button>
      </div>
      <TableCore v-else class="sp-list" test-id="shipment-photo-list" layout-key="sales-shipment-photos" fill-column="customer"
        :min-width="0" :columns="columns" :rows="visible" :filter-value="shipmentFilterValue" :row-key="row => row.id">
        <template #cell="{row,column:{key}}">
          <template v-if="key==='shipmentNo'">
            <AppButton size="xs" variant="link" @click="open(row.id)">{{ row.shipmentNo }}</AppButton>
            <AppButton v-if="capture && view" size="xs" variant="link" @click="open(row.id,true)">拍照上传</AppButton>
          </template>
          <span v-else-if="key==='type'">{{ row.isNewCustomer ? '新客户' : '老客户' }}</span>
          <StatusBadge v-else-if="key==='status'" domain="shipment" appearance="text" :status="row.status" />
          <span v-else :title="String(row[key])">{{ row[key] }}</span>
        </template>
      </TableCore>
      <ShipmentCreate v-if="creating" :options="options" :active="active" :reading="reading" :writing="writing" :error="error"
        @search="sourceQuery=$event;load()" @close="toggleCreate(false)" @create="create" />
    </template>
  </section>
</template>
