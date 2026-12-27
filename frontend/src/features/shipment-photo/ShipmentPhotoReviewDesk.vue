<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import SalesDialog from '../../modules/sales/catalog-core/SalesDialog.vue'
import { canReview, contextKey, dialogDismiss, draftKey, labels, required, stages, type PhotoProps } from './model'
import { usePhotoPreview } from './usePhotoPreview'
import { usePhotos } from './usePhotos'
import './photos.css'

const props = defineProps<PhotoProps>()
const { doc, reading, writing, downloading, policy, sections, error, save, refresh, download } = usePhotos(props)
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
const zoomDialog = dialogDismiss(() => { zoom.value = false })
const switchDialog = dialogDismiss(() => { closing.value = false }, () => writing.value)
const comment = ref('')
const loaded = ref(false)
const { image, failed, retry } = usePhotoPreview(key, () => current.value?.imageUrl)
watch([() => props.shipmentId, () => contextKey(props)], ([, scope], [, previous]) => {
  if (scope !== previous) notes.clear()
  selection.value = comment.value = ''
  closing.value = false
}, { flush: 'sync' })
const preview = ref<HTMLImageElement>()
const reviewing = computed(() => doc.value && required(doc.value) && current.value && canReview(current.value.status))
watch(doc, value => {
  if (!value || !value.required || value.isNewCustomer) closing.value = false
  if (!value || value.slots.some(s => s.id === selection.value)) return
  selection.value = (value.slots.find(s => canReview(s.status)) ?? value.slots[0])?.id ?? ''
}, { immediate: true })
watch([key, image], () => {
  loaded.value = zoom.value = false
}, { flush: 'sync' })
function imageReady(event: Event) {
  if (event.target === preview.value) loaded.value = true
}
async function review(approve: boolean) {
  if (!current.value || !reviewing.value || !loaded.value) return
  const slotId = current.value.id
  const submitted = key.value
  if (await save({ kind: 'review', slotId, approve, reason: approve ? '' : draft.value.trim() })) {
    notes.delete(submitted)
    const next = doc.value?.slots.find(s => canReview(s.status))
    if (selection.value === slotId && next) selection.value = next.id
  }
}
async function toggle(enabled: boolean) {
  if (!doc.value) return
  if (await save({ kind: 'switch', enabled, stage: doc.value.stage, reason: enabled ? '' : comment.value.trim() })) {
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
        <span v-if="doc.isNewCustomer" class="sp-lock">新客户 · 必拍锁定</span>
        <button v-else type="button" class="uc-btn" role="switch" :aria-checked="doc.required"
          :disabled="writing" @click="doc.required ? closing = true : toggle(true)">
          老客户 · {{ doc.required ? '关闭拍照' : '开启拍照' }}
        </button>
        <b :class="policy.allowed ? 'sp-ok' : 'sp-alert'">{{ policy.message }}</b>
      </template>
      <div class="sp-actions">
        <button type="button" class="uc-btn" :disabled="reading" @click="refresh">{{ reading ? '刷新中' : '刷新' }}</button>
        <button type="button" class="uc-btn" :disabled="!policy?.exportable || downloading" @click="download('ZIP')">导出 ZIP 货照包</button>
        <button type="button" class="uc-btn" :disabled="!policy?.exportable || downloading" @click="download('PDF')">导出 PDF 确认书</button>
      </div>
    </header>
    <div v-if="error" class="sp-alert sp-error" role="alert">{{ error }}</div>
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
          <section v-for="g in sections" :key="g.layer">
            <div class="sp-line sp-section"><strong>{{ g.title }}</strong><span>已通过 {{ g.count('APPROVED') }} / {{ g.slots.length }}</span></div>
            <button v-for="(slot, i) in g.slots" :key="slot.id" type="button" class="uc-row"
              :aria-pressed="slot.id === selection" :class="{ selected: slot.id === selection }"
              @click="selection = slot.id">
              <span>{{ i + 1 }}</span><span :title="slot.target">{{ slot.target }}</span>
              <span :title="slot.label">{{ slot.label }}</span><span :data-state="slot.status">{{ labels[slot.status] }}</span>
            </button>
          </section>
        </div>
      </aside>
      <section v-if="current" class="sp-review">
        <div class="sp-line sp-caption">
          <strong>{{ current.label }}</strong><span>{{ current.target }}</span>
          <b :data-state="current.status">{{ labels[current.status] }}</b>
        </div>
        <button v-if="image && !failed" type="button" class="sp-image" aria-label="放大货照"
          :disabled="!loaded" @click="zoom = true">
          <img ref="preview" :key="image" :src="image" :alt="current.label"
            @load="imageReady" @error="failed = true">
          <span>放大查看</span>
        </button>
        <div v-else class="sp-empty">
          <button v-if="failed" class="uc-btn" type="button" @click="retry">图片读取失败，重新加载</button>
          <span v-else>{{ current.status === 'MISSING' ? '等待现场拍照' : current.imageUrl ? '图片加载中' : '图片不可用，请刷新' }}</span>
        </div>
        <div class="sp-meta" v-if="current.revision">
          第 {{ current.revision }} 版　拍摄 {{ current.photographer }}　{{ current.takenAt }}
          <span v-if="current.reviewer">　审核 {{ current.reviewer }}　{{ current.reviewedAt }}</span>
        </div>
        <div v-if="current.status === 'REJECTED'" class="sp-alert sp-error">驳回原因　{{ current.reason }}</div>
        <div v-if="reviewing" class="sp-controls">
          <label>驳回原因<input v-model="draft" :disabled="writing" maxlength="240" placeholder="驳回时必填"></label>
          <button type="button" class="uc-btn sp-danger" :disabled="writing || !loaded || !draft.trim()" @click="review(false)">驳回重拍</button>
          <button type="button" class="uc-btn" data-kind="primary" :disabled="writing || !loaded" @click="review(true)">通过</button>
        </div>
      </section>
    </div>
    <SalesDialog v-if="zoom && current" :title="current.label + ' · ' + current.target" class="sp-zoom uc-modal"
      v-on="zoomDialog">
      <div><img :src="image" :alt="current.label"></div>
    </SalesDialog>
    <SalesDialog v-if="closing && doc" title="关闭拍照要求" class="sp-switch uc-modal"
      :busy="writing" v-on="switchDialog">
      <form @submit.prevent="toggle(false)">
        <label>{{ stages[doc.stage] }} · 关闭原因<input v-model="comment" :disabled="writing" required maxlength="240"></label>
        <p v-if="error" role="alert" class="sp-alert">{{ error }}</p>
        <button type="submit" class="uc-btn sp-danger" :disabled="writing || !comment.trim()">确认关闭</button>
      </form>
    </SalesDialog>
  </section>
</template>
