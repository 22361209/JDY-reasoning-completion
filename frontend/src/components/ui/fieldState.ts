import { computed, inject, ref, watch, type InjectionKey } from "vue"

export interface FieldState { disabled?: boolean; readonly?: boolean; required?: boolean; invalid?: boolean }
export const fieldKey: InjectionKey<FieldState & { error?: string; label?: string }> = Symbol("app-field")

export function useField(props: FieldState) {
  const field = inject(fieldKey, {})
  return computed(() => ({
    disabled: props.disabled || field.disabled,
    readonly: props.readonly || field.readonly,
    required: props.required || field.required,
    "aria-invalid": props.invalid || !!field.error || undefined,
    "aria-label": field.label
  }))
}

// Keep whitespace and the caret in the native editor until change/blur.
// Native v-model still handles compositionstart/end and external model updates.
export function useTextModel(
  props: { modelValue?: string | number; modelModifiers?: { trim?: boolean } },
  update: (value: string) => void
) {
  const draft = ref<string>()
  watch(() => props.modelValue, value => {
    if (draft.value?.trim() !== value) draft.value = undefined
  })
  const text = computed({
    get: () => draft.value ?? String(props.modelValue ?? ""),
    set: (value: string) => {
      const trim = props.modelModifiers?.trim
      draft.value = trim ? value : undefined
      update(trim ? value.trim() : value)
    }
  })
  function normalize(event: Event) {
    if (!props.modelModifiers?.trim) return
    const el = event.target as HTMLInputElement | HTMLTextAreaElement
    el.value = el.value.trim()
    draft.value = undefined
  }
  return { text, normalize }
}
