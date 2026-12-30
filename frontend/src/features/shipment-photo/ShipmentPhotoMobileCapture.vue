<script setup lang="ts">
import ActionBar from "../../components/ActionBar.vue"
import { defineAction } from "../../components/actions/actionRegistry"
import StatusBadge from "../../components/ui/StatusBadge.vue"
import { computed, ref, watch } from 'vue'
import { canUpload, contextKey, labels, layers, required, type PhotoProps, type Slot } from './model'
import { usePhotos } from './usePhotos'
import './photos.css'

const props = defineProps<PhotoProps>()
const { doc, reading, writing, error, sections, refresh, save } = usePhotos(props)
const emit = defineEmits<{ back:[]; writing:[boolean] }>()
watch(writing, busy => emit('writing',busy), { flush:'sync' })
const input = ref<HTMLInputElement>()
const rejected = computed(() => doc.value?.slots.filter(s => s.enabled && s.status === 'REJECTED') ?? [])
const lists = computed(() => [
  { title: '优先重拍', slots: rejected.value },
  ...sections.value.map(g => ({ title: g.title, slots: g.slots.filter(s => s.status !== 'REJECTED') }))
].filter(g => g.slots.length))
let target: { id: string; slot: Slot; context: string } | undefined
function capture(slot: Slot) {
  if (!doc.value || !input.value) return
  target = { id: doc.value.id, slot, context: contextKey(props) }
  input.value.value = ''
  input.value.click()
}
async function upload() {
  if (!props.capture || !props.active) return
  const file = input.value?.files?.[0]
  if (!target || !file) return
  const { id, slot, context } = target
  target = undefined
  const current = doc.value?.slots.find(s => s.id === slot.id)
  if (context !== contextKey(props) || id !== doc.value?.id || !current || current.revision !== slot.revision) {
    error.value = '拍摄项已变化，请重新选择'
    return
  }
  if (file.size > 10 * 1024 * 1024) {
    error.value = '单张图片不可超过 10 MiB'
    return
  }
  await save({ kind: 'upload', slotId: slot.id, file })
}
</script>

<template>
  <section class="sp-photo sp-mobile" aria-label="现场拍照">
    <header class="sp-bar">
      <strong>{{ doc?.shipmentNo || '现场拍照' }}</strong>
      <ActionBar v-if="role==='desktopCapture'" document-mode desk :actions="[
        defineAction('showList', { label: '返回列表', enabled: !writing, run: () => emit('back') }),
        defineAction('refresh', { enabled: !reading && !writing, run: () => refresh() })
      ]" />
      <Teleport v-else to="#mw-actions"><button type="button" :disabled="reading || writing" @click="refresh">刷新</button></Teleport>
    </header>
    <div v-if="error" class="sp-alert" role="alert">{{ error }}</div>
    <template v-if="doc">
      <div class="sp-customer">{{ doc.customer }} · {{ doc.orderNo }}</div>
      <p v-if="!sections.some(s => s.slots.length)">当前任务全部拍照环节已关闭</p>
      <template v-else-if="required(doc)">
        <div class="sp-progress">
          <section v-for="g in sections" :key="g.layer">
            <div class="sp-line"><strong>{{ g.title }}</strong><b>{{ g.count('APPROVED') }} / {{ g.slots.length }}</b></div>
            <div class="sp-track"><div :style="{ width: (100 * g.count('APPROVED') / (g.slots.length || 1)) + '%' }" /></div>
            <div class="sp-line">
              <StatusBadge v-for="(label, state) in labels" :key="state" domain="shipment" appearance="text"
                :status="state" :label="label + ' ' + g.count(state)" />
            </div>
          </section>
        </div>
        <details v-if="doc.requirements.length">
          <summary><svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="m7 4 6 6-6 6"/></svg>包装与打标要求</summary>
          <p v-for="(item, index) in doc.requirements" :key="index">{{ item.label }} · {{ item.text }}</p>
        </details>
        <input ref="input" hidden type="file" accept="image/jpeg,image/png,image/webp" capture="environment" @change="upload">
        <section v-for="group in lists" :key="group.title">
          <h3>{{ group.title }} · {{ group.slots.length }}</h3>
          <article v-for="slot in group.slots" :key="slot.id" :data-state="slot.status">
            <div>
              <small>{{ slot.status === 'REJECTED' ? layers[slot.layer] + ' · ' : '' }}{{ slot.target }}</small>
              <strong>{{ slot.label }}</strong>
              <div v-if="slot.status === 'REJECTED'" class="sp-alert">{{ slot.reason }}</div>
            </div>
            <button v-if="props.capture && canUpload(slot.status) && doc.status !== 'RELEASED'" type="button" class="uc-btn" :disabled="writing"
              :data-kind="slot.status === 'REJECTED' ? 'primary' : undefined" @click="capture(slot)">
              {{ slot.status === 'REJECTED' ? '重拍上传' : '拍照' }}
            </button>
            <StatusBadge v-else domain="shipment" :status="slot.status" />
          </article>
        </section>
      </template>
      <p v-else>本票已关闭拍照要求</p>
    </template>
  </section>
</template>
