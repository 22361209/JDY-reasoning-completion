import { computed, inject, type InjectionKey } from "vue"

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
