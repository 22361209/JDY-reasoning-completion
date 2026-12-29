<script setup lang="ts">
import ControlIcon from "../../components/ui/ControlIcon.vue";
import { computed } from 'vue'
import './constitution.css'
import { actionVariant, getRegisteredAction } from '../../components/actions/actionRegistry'

interface Action {
  key: string
  label: string
  title?: string
  icon?: string
  enabled: boolean
  visible?: boolean
  testId?: string
}
const props = defineProps<{ actions: readonly Action[]; selectedCount?: number }>()
defineEmits<{ action: [key: string] }>()
const order = ['primary', 'create', 'source', 'default']
const documentMode = computed(() => props.actions.some(a => a.key === 'save'))
function kind(key: string) {
  if (props.selectedCount != null) return 'default'
  return actionVariant(key, documentMode.value)
}
const actions = computed(() => props.actions.filter(a => a.visible !== false)
  .map(a => ({ ...a, variant: kind(a.key) }))
  .sort((a, b) => documentMode.value
    ? getRegisteredAction(a.key).order - getRegisteredAction(b.key).order
    : order.indexOf(a.variant) - order.indexOf(b.variant)))
</script>

<template>
  <div class="uc-bar" :class="{ 'uc-batch': selectedCount != null }" role="group" aria-label="操作">
    <span v-if="selectedCount != null" role="status">已选中 {{ selectedCount }} 条</span>
    <button v-for="a in actions" :key="a.key" type="button" class="uc-btn" :data-kind="a.variant"
      :disabled="!a.enabled" :title="a.title" :data-testid="a.testId" :data-action="a.key" @click="$emit('action', a.key)">
      <span v-if="selectedCount != null" class="uc-icon" aria-hidden="true"><ControlIcon :name="a.icon ?? a.key" /></span>
      {{ a.key === 'create' && !documentMode ? '+ 新增' : a.label }}
    </button>
    <slot />
  </div>
</template>
