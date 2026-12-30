<script setup lang="ts">
import { nextTick, ref, toRaw, watch, type StyleValue } from "vue"
import AppButton from "./AppButton.vue"
import { addTerm, searchKey } from "./searchTerms"

defineOptions({ inheritAttrs: false })
const props = defineProps<{ modelValue: string[]; placeholder?: string; disabled?: boolean; size?: "sm" | "md" }>()
const emit = defineEmits<{ "update:modelValue": [terms: string[]]; query: [terms: string[]] }>()
function inputAttrs({ class: _class, style: _style, ...attrs }: Record<string, unknown>) { return attrs }
const input = ref<HTMLInputElement>()
const draft = ref("")
const warning = ref("")
const warningRevision = ref(0)
const composing = ref(false)
const phrases = ref<HTMLElement>()
const notice = ref<HTMLElement>()
let removed: string[] | undefined

// Native top layer keeps the hint above scrolling toolbars and modal dialogs.
watch([warning, warningRevision], ([message], _, cleanup) => {
  const node = notice.value
  if (!message || !node || !input.value) return
  const anchor = input.value.parentElement!
  node.showPopover?.()
  function position() {
    if (!node) return
    const box = anchor.getBoundingClientRect()
    const x = Math.max(4, Math.min(box.left, innerWidth - node.offsetWidth - 4))
    const y = box.bottom + node.offsetHeight + 6 <= innerHeight ? box.bottom + 3 : box.top - node.offsetHeight - 3
    node.style.left = x + "px"
    node.style.top = Math.max(4, y) + "px"
  }
  position()
  const dismiss = () => { warning.value = "" }
  const timer = window.setTimeout(dismiss, 3200)
  window.addEventListener("resize", position)
  window.addEventListener("scroll", position, true)
  cleanup(() => {
    window.clearTimeout(timer)
    window.removeEventListener("resize", position)
    window.removeEventListener("scroll", position, true)
  })
}, { flush: "post" })

function publish(terms: string[], reset = true) {
  if (props.disabled || composing.value) return
  warning.value = ""
  if (reset) draft.value = ""
  removed = reset ? undefined : terms
  emit("update:modelValue", terms)
  emit("query", terms)
  nextTick(() => {
    removed = undefined
    input.value?.focus({ preventScroll: true })
    if (phrases.value) phrases.value.scrollLeft = phrases.value.scrollWidth
  })
}
function submit() {
  if (props.disabled || composing.value) return
  const result = addTerm(props.modelValue, draft.value)
  if (result.terms) publish(result.terms)
  else {
    if (result.duplicate) draft.value = ""
    warning.value = result.warning
    warningRevision.value++
  }
}
function remove(index: number) {
  publish(props.modelValue.filter((_, i) => i !== index), false)
}
function clear() { publish([]) }
function keydown(event: KeyboardEvent) {
  if (event.key === "Escape" && (composing.value || event.isComposing || event.keyCode === 229)) {
    event.stopPropagation()
    return
  }
  if (event.key === "Escape") warning.value = ""
  if (event.key === "Enter") event.stopPropagation()
  const action = searchKey(event, composing.value, draft.value)
  if (!action || (action === "remove" && !props.modelValue.length)) return
  event.preventDefault()
  if (action === "submit") submit()
  else remove(props.modelValue.length - 1)
}
watch(() => props.modelValue, value => {
  warning.value = ""
  if (!value.length && toRaw(value) !== removed) draft.value = ""
})
defineExpose({ submit, clear })
</script>

<template>
  <div class="search-tags" :data-disabled="!!disabled" :class="[$attrs.class, { regular: size === 'md' }]" :style="$attrs.style as StyleValue" @click.self="input?.focus()">
    <div v-if="modelValue.length" ref="phrases" class="phrases">
      <span v-for="(term, index) in modelValue" :key="term" class="phrase" :title="term">
        <span>{{ term }}</span>
        <AppButton size="xs" variant="link" icon="cross" icon-only :disabled="disabled"
          :aria-label="'移除搜索条件 ' + term" @click="remove(index)" />
      </span>
    </div>
    <input ref="input" v-model="draft" v-bind="inputAttrs($attrs)" :disabled="disabled" autocomplete="off"
      :placeholder="modelValue.length ? '继续输入缩小范围' : (placeholder || '输入关键词') + '，回车加条件'"
      @compositionstart="composing = true" @compositionend="composing = false"
      @keydown="keydown" @input="warning = ''" />
    <AppButton v-if="modelValue.length || draft" class="clear" size="xs" variant="link" icon="clearSearch"
      icon-only aria-label="一键清空" title="一键清空" :disabled="disabled" @click="clear" />
    <span v-if="warning" ref="notice" popover="manual" role="status" class="limit">{{ warning }}</span>
  </div>
</template>

<style scoped>
.search-tags {
  display: flex; position: relative; align-items: center; gap: 3px; box-sizing: border-box;
  flex: 1 1 260px; min-width: min(150px,100%); max-width: min(100%,440px);
  height: var(--erp-control-height-compact); padding: 1px 4px;
  border: 1px solid var(--doc-field-line, #718299); border-radius: var(--erp-radius-sm);
  background: var(--erp-color-surface); color: var(--erp-color-text); font-size: var(--erp-font-size-sm);
}
.search-tags.regular { height: var(--erp-control-height-regular); }
.search-tags:focus-within { border-color: var(--erp-color-primary); box-shadow: 0 0 0 2px var(--erp-color-focus-ring); }
.search-tags .phrases { display:flex; gap:3px; max-width:65%; overflow-x:auto; scrollbar-width:none; }
.phrase {
  display:flex; flex:none; max-width:100%; align-items:center; padding-left:5px;
  border-radius:var(--erp-radius-sm); background:var(--erp-color-surface-subtle);
  box-shadow:inset 0 0 0 1px var(--doc-field-line, #718299); color:var(--erp-color-primary);
}
.phrase > span { white-space:pre; overflow:hidden; text-overflow:ellipsis; }
.search-tags .clear, .phrase > .app-button { flex:none; }
.search-tags > input {
  flex:1 1 70px; width:0; min-width:0; min-height:0; height:100%; padding:0 3px; font:inherit;
  color:inherit; border:0; background:transparent; outline:none; box-shadow:none;
}
.search-tags > input::placeholder { color:var(--erp-color-text-muted); opacity:1; }
.search-tags[data-disabled=true] {
  background:var(--erp-color-disabled); border-color:var(--uc-disabled-border);
  color:var(--erp-color-text-disabled); cursor:not-allowed;
}
.search-tags[data-disabled=true] > input { cursor:not-allowed; }
.limit {
  position:fixed; inset:auto; margin:0; max-width:calc(100vw - 8px); box-sizing:border-box;
  pointer-events:none; color:var(--erp-color-text); white-space:normal; z-index:1605; padding:4px 8px;
  background:var(--erp-color-surface); border:1px solid var(--doc-field-line, #718299); border-radius:var(--erp-radius-sm);
}
</style>
