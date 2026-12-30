<script setup lang="ts">
import StatusBadge from "../../components/ui/StatusBadge.vue"
import AppEmpty from "../../components/ui/AppEmpty.vue"
import AppLoading from "../../components/ui/AppLoading.vue"
import { formatDateTime } from "../../shared/ui-constitution/dateFormat"
import FeedbackToast from "../../components/FeedbackToast.vue"
import ActionBar from "../../components/ActionBar.vue"
import { defineAction } from "../../components/actions/actionRegistry"
import { computed, reactive, ref, watch } from 'vue'
import ShipmentDialog from './ShipmentDialog.vue'
import { canReview, contextKey, draftKey, layers, stages, type Stage, type PhotoProps } from './model'
import { usePhotoPreview } from './usePhotoPreview'
import { usePhotos } from './usePhotos'
import './photos.css'

const props = defineProps<PhotoProps>()
const { doc, reading, writing, downloading, policy, error, save, refresh, download } = usePhotos(props)
const localTime = (iso?:string) => iso ? formatDateTime(iso) : ''
const selection = ref('')
const current = computed(() => doc.value?.slots.find(s => s.id === selection.value))
const key = computed(() => doc.value && current.value ? draftKey(doc.value, current.value) : '')
const notes = reactive(new Map<string, string>())
const draft = computed({
  get: () => notes.get(key.value) ?? '',
  set: value => notes.set(key.value, value)
})
const zoom = ref(false)
const closing = ref(false)
const emit = defineEmits<{ back:[]; writing:[boolean]; dirty:[boolean] }>()
const rejecting = ref(false)
const stage = ref<Stage>('PACKING')
const released = computed(() => doc.value?.status === 'RELEASED')
watch(writing, busy => emit('writing', busy), { flush:'sync' })
const comment = ref('')
watch(() => !!comment.value || Array.from(notes.values()).some(Boolean), dirty => emit('dirty', dirty))
const loaded = ref(false)
const { image, failed, retry } = usePhotoPreview(key, () => props.active && props.manage ? current.value?.imageUrl : undefined, props.api.image)
watch([() => props.shipmentId, () => contextKey(props)], ([, scope], [, previous]) => {
  if (scope !== previous) notes.clear()
  selection.value = comment.value = ''
  closing.value = false
}, { flush: 'sync' })
const preview = ref<HTMLImageElement>()
const reviewing = computed(() => props.manage && !released.value && current.value?.enabled && canReview(current.value.status))
watch(doc, value => {
  if (!value || !value.required || value.isNewCustomer) closing.value = false
  if (!value || value.slots.some(s => s.id === selection.value)) return
  selection.value = (value.slots.find(s => s.enabled && canReview(s.status)) ?? value.slots[0])?.id ?? ''
}, { immediate: true })
watch([key, image], () => {
  loaded.value = zoom.value = false
}, { flush: 'sync' })
watch(key, () => { rejecting.value = closing.value = false; comment.value = '' })
function imageReady(event: Event) {
  if (event.target === preview.value) loaded.value = true
}
async function review(approve: boolean) {
  if (!current.value || !reviewing.value || !loaded.value) return
  const slotId = current.value.id
  const submitted = key.value
  if (await save({ kind: 'review', slotId, approve, reason: approve ? '' : draft.value.trim() })) {
    rejecting.value = false
    notes.delete(submitted)
    const next = doc.value?.slots.find(s => s.enabled && canReview(s.status))
    if (selection.value === slotId && next) selection.value = next.id
  }
}
async function toggle(enabled: boolean) {
  if (!doc.value || !current.value) return
  if (await save({ kind: 'switch', slotId:current.value.id, enabled, stage: stage.value, reason: enabled ? '' : comment.value.trim() })) {
    closing.value = false
    comment.value = ''
  }
}
</script>

<template>
  <section class="sp-photo sp-desk" aria-label="货照审核">
    <header class="sp-bar">
      <strong :title="doc?.shipmentNo">{{ doc?.shipmentNo || '出货单' }}</strong>
      <template v-if="doc && policy">
        <StatusBadge v-if="doc.isNewCustomer" status="shipment.REQUIRED" />
        <span v-else>老客户</span>
        <StatusBadge domain="shipment" :status="released ? 'RELEASED' : policy.allowed ? 'READY' : 'BLOCKED'"
          :label="!released && !policy.allowed ? policy.message : undefined" />
      </template>
      <ActionBar desk :actions="[
        defineAction('releasePhotos', { visible: manage && !released, enabled: !writing && !!policy?.allowed, run: () => save({kind:'release'}) }),
        defineAction('refresh', { label: reading ? '刷新中' : '刷新', enabled: !reading, order: 130, run: () => refresh() }),
        defineAction('photoZip', { visible: canExport, enabled: released && !!policy?.exportable && !downloading, run: () => download('ZIP') }),
        defineAction('photoPdf', { visible: canExport, enabled: released && !!policy?.exportable && !downloading, run: () => download('PDF') }),
        defineAction('showList', { enabled: !writing, run: () => emit('back') })
      ]" />
    </header>
    <FeedbackToast :message="rejecting || closing ? '' : error" tone="error" />
    <div v-if="doc" class="sp-body">
      <aside>
        <section class="sp-requirements">
          <div class="sp-line"><strong>{{ doc.customer }}</strong><span>{{ doc.orderNo }}</span></div>
          <h3>包装与激光打标要求</h3>
          <dl>
            <template v-for="(item, i) in doc.requirements" :key="i">
              <dt>{{ item.label }}</dt><dd>{{ item.text }}</dd>
            </template>
          </dl>
        </section>
        <div class="uc-grid">
          <section v-for="(title, layer) in layers" :key="layer">
            <div class="sp-line sp-section"><strong>{{ title }}</strong><span>已通过 {{ doc.slots.filter(s => s.layer === layer && s.enabled && s.status === 'APPROVED').length }} / {{ doc.slots.filter(s => s.layer === layer && s.enabled).length }}</span></div>
            <button v-for="(slot, i) in doc.slots.filter(s => s.layer === layer)" :key="slot.id" type="button" class="uc-row"
              :aria-pressed="slot.id === selection" :class="{ selected: slot.id === selection }"
              @click="selection = slot.id">
              <span>{{ i + 1 }}</span><span :title="slot.target">{{ slot.target }}</span>
              <span :title="slot.label">{{ slot.label }}</span><span><StatusBadge domain="shipment" appearance="text" :status="slot.enabled ? slot.status : 'doc.CLOSED'" /></span>
            </button>
          </section>
        </div>
      </aside>
      <section v-if="current" class="sp-review">
        <div class="sp-line sp-caption">
          <strong>{{ current.label }}</strong><span>{{ current.target }}</span>
          <StatusBadge class="sp-caption-result" domain="shipment" :status="current.enabled ? current.status : 'doc.CLOSED'" />
          <button v-if="!doc.isNewCustomer && manage && !released" class="uc-btn" :disabled="writing"
            @click="error = ''; closing = true">{{ current.enabled ? '关闭该环节' : '重启该环节' }}</button>
        </div>
        <button v-if="image && !failed" type="button" class="sp-image" aria-label="放大货照"
          :disabled="!loaded" @click="error = ''; zoom = true">
          <img ref="preview" :key="image" :src="image" :alt="current.label"
            @load="imageReady" @error="failed = '图片读取失败'">
          <span>放大查看</span>
        </button>
        <AppLoading v-else-if="!failed && manage && current.status !== 'MISSING' && current.imageUrl" class="sp-empty" variant="spinner" label="图片加载中" />
        <AppEmpty v-else class="sp-empty">
          <button v-if="failed" class="uc-btn" type="button" @click="retry">{{ failed }}，重新加载</button>
          <span v-else>{{ !manage ? '需审核权限查看原图' : current.status === 'MISSING' ? '等待现场拍照' : '图片不可用，请刷新' }}</span>
        </AppEmpty>
        <div class="sp-meta" v-if="current.revision">
          第 {{ current.revision }} 版　拍摄 {{ current.photographer }}　{{ localTime(current.takenAt) }}
          <span v-if="current.reviewer">　审核 {{ current.reviewer }}　{{ localTime(current.reviewedAt) }}</span>
        </div>
        <div v-if="current.status === 'REJECTED'" class="sp-alert sp-error">驳回原因　{{ current.reason }}</div>
        <div v-if="reviewing" class="sp-controls">
          <AppButton variant="danger-outline" type="button" :disabled="writing || !loaded" @click="error = ''; rejecting = true">驳回重拍</AppButton>
          <AppButton variant="secondary" type="button" :disabled="writing || !loaded" @click="review(true)">通过</AppButton>
        </div>
      </section>
    </div>
    <ShipmentDialog v-if="active && zoom && current" :title="current.label + ' · ' + current.target" class="sp-zoom"
      :busy="writing" @close="zoom=false">
      <div><img :src="image" :alt="current.label"></div>
    </ShipmentDialog>
    <ShipmentDialog v-if="active && rejecting && current" title="驳回重拍" class="sp-switch" :dirty="!!draft.trim()"
      :busy="writing" :error="error" @close="rejecting=false">
      <form @submit.prevent="review(false)">
        <label>{{ current.label }} · 驳回原因<input v-model="draft" :disabled="writing" required autofocus maxlength="240"></label>
        <button class="uc-btn sp-danger" :disabled="writing || !loaded || !draft.trim()">确认驳回</button>
      </form>
    </ShipmentDialog>
    <ShipmentDialog v-if="active && closing && current" :title="(current.enabled ? '关闭' : '重启') + current.label" class="sp-switch"
      :busy="writing" :error="error" @close="closing=false">
      <form @submit.prevent="toggle(!current.enabled)">
        <label>操作环节<select v-model="stage" :disabled="writing"><option v-for="(label, id) in stages" :key="id" :value="id">{{ label }}</option></select></label>
        <label v-if="current.enabled">关闭原因<input v-model="comment" :disabled="writing" required autofocus maxlength="240"></label>
        <button class="uc-btn sp-danger" :disabled="writing || (current.enabled && !comment.trim())">{{ current.enabled ? '确认关闭' : '确认重启' }}</button>
      </form>
    </ShipmentDialog>
  </section>
</template>
