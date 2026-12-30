<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from "vue"
import DualTrackMaterialPicker from "./DualTrackMaterialPicker.vue"
import type { Material } from "./materialPickerModel"

const props = defineProps<{
  strict?: boolean
  selected?: Material
  showTrigger?: boolean
  disabled?: boolean
  maxlength?: number
  search: (word:string, signal:AbortSignal) => Promise<Material[]>
}>()
const emit = defineEmits<{ select:[item:Material]; clear:[]; searching:[active:boolean]; rollback:[] }>()
const word = ref("")
const candidates = ref<Material[]>([])
const message = ref("")
const editing = ref(false)
watch(() => props.selected, item => {
  if (item || !editing.value) word.value = item?.code ?? ""
}, { immediate:true })
watch([word, editing, () => props.disabled], ([query, active, disabled], _, cleanup) => {
  candidates.value = []
  if (!active || disabled) return
  message.value = "查询中…"
  const controller = new AbortController()
  const timer = setTimeout(async () => {
    try {
      const rows = await props.search(query.trim(), controller.signal)
      if (!controller.signal.aborted) { candidates.value = rows; message.value = "" }
    } catch (error) {
      if (!controller.signal.aborted) message.value = error instanceof Error ? error.message : "查询失败"
    }
  }, 180)
  cleanup(() => { clearTimeout(timer); controller.abort() })
})
watch(() => props.disabled, d => {
  if (d && editing.value) reset()
}, { flush: "sync" })
onBeforeUnmount(() => {
  if (editing.value) emit("searching", false)
})
function update(value:string) {
  editing.value = true
  word.value = value
  emit("searching",true)
  if (!props.strict && props.selected && props.selected.code !== value) emit("clear")
}
function blur() {
  if (props.strict && editing.value && word.value !== (props.selected?.code ?? "")) emit("rollback")
  reset()
}
function reset() {
  editing.value = false
  word.value = props.selected?.code ?? ""
  emit("searching",false)
}
function escape(event:KeyboardEvent) {
  if (event.isComposing || event.keyCode === 229 || event.repeat) return
  reset()
}
function select([item]:Material[]) {
  editing.value = false
  emit("select",item)
  emit("searching",false)
  word.value = props.selected?.code ?? item.code
}
</script>
<template>
  <div class="single-material" @focusout="blur" @keydown.esc.capture="escape">
    <DualTrackMaterialPicker single :single-trigger="showTrigger" :disabled="disabled" :maxlength="maxlength" :items="candidates" :categories="[]" :model-value="word"
      :message="message" @load="editing=true" @update:model-value="update" @choose="select" />
    <small v-if="selected">{{ selected.name }} {{ selected.spec }}</small>
  </div>
</template>
<style scoped>
.single-material { min-width:0; width:240px; max-width:100%; color:#34516e }
.single-material :deep(input) { width:100%; box-sizing:border-box; padding:6px 9px; border:1px solid #9eb7d5; border-radius:6px; font:inherit }
</style>
