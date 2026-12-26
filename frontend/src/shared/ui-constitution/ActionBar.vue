<script setup lang="ts">
import { computed } from 'vue'
import './constitution.css'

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
const variants = new Map([
  ['save', 'primary'], ['query', 'primary'], ['confirm', 'primary'], ['submit', 'primary'],
  ['create', 'create'], ['sourceSelect', 'source']
])
const icons = new Map([['audit','✓'], ['reverse','↶'], ['delete','−'], ['print','⎙'], ['pushDown','↓'], ['more','⋯']])
const order = ['primary', 'create', 'source', 'default']
const actions = computed(() => props.actions.filter(a => a.visible !== false)
  .map(a => ({ ...a, variant: props.selectedCount == null ? variants.get(a.key) ?? 'default' : 'default' }))
  .sort((a, b) => order.indexOf(a.variant) - order.indexOf(b.variant)))
</script>

<template>
  <div class="uc-bar" :class="{ 'uc-batch': selectedCount != null }" role="group" aria-label="操作">
    <span v-if="selectedCount != null" role="status">已选中 {{ selectedCount }} 条</span>
    <button v-for="a in actions" :key="a.key" type="button" class="uc-btn" :data-kind="a.variant"
      :disabled="!a.enabled" :title="a.title" :data-testid="a.testId" :data-action="a.key" @click="$emit('action', a.key)">
      <span v-if="selectedCount != null" class="uc-icon" aria-hidden="true">{{ a.icon ?? icons.get(a.key) ?? '◇' }}</span>
      {{ a.variant === 'create' ? '+ 新增' : a.label }}
    </button>
    <slot />
  </div>
</template>
