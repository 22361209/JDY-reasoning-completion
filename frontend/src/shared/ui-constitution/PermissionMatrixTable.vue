<script setup lang="ts">
import { computed } from 'vue'
import { batchModes, columns, matrix, selectPermissions, type BatchMode, type Mode, type Permission, type Scope } from './permissionMatrixModel'
import './constitution.css'

const props = defineProps<{
  catalog: readonly Permission[]
  assignable: readonly string[]
  modelValue: readonly string[]
  disabled?: boolean
}>()
const emit = defineEmits<{ 'update:modelValue': [string[]] }>()
const groups = computed(() => matrix(props.catalog, props.assignable))
const allModes = computed(() => props.disabled ? [] : batchModes(groups.value.flatMap(group => group.rows)))
const sections = computed(() => [true, false].map(standard => {
  const modules = groups.value.map(group => {
    const rows = group.rows.filter(row => row.standard === standard).map(row => ({
      ...row,
      batchModes: props.disabled ? [] : batchModes([row])
    }))
    return { ...group, rows, batchModes: props.disabled ? [] : batchModes(rows) }
  }).filter(group => group.rows.length)
  return {
    standard, title: standard ? '标准单据权限' : '专项功能权限', modules,
    batchModes: props.disabled ? [] : batchModes(modules.flatMap(group => group.rows))
  }
}).filter(section => section.modules.length))
const modes: Record<BatchMode, string> = { all: '全选', read: '只读', none: '清空' }
function apply(mode: Mode, scope: Scope = {}) {
  if (!props.disabled) emit('update:modelValue',
    selectPermissions(props.catalog, props.assignable, props.modelValue, mode, scope))
}
</script>

<template>
  <div class="uc-matrix" tabindex="0" role="table" aria-label="单据与功能权限">
    <section v-for="section in sections" :key="section.title" role="rowgroup">
    <div class="section-heading">{{ section.title }}
      <AppButton size="xs" variant="link" v-for="mode in section.batchModes" :key="mode" type="button"
        :disabled="disabled" @click="apply(mode, { standard: section.standard })">{{ modes[mode] }}</AppButton>
    </div>
    <div v-if="section.standard" class="matrix-line heading" role="row">
      <strong role="columnheader">单据 / 功能</strong>
      <strong v-for="title in columns" :key="title" role="columnheader">{{ title }}</strong>
      <div role="columnheader" class="row-actions">全表
        <AppButton size="xs" variant="link" v-for="mode in allModes" :key="mode" type="button"
          :disabled="disabled" @click="apply(mode)">{{ modes[mode] }}</AppButton>
      </div>
    </div>
    <section v-for="group in section.modules" :key="group.name" role="rowgroup">
      <div role="row" class="module">
        <div role="rowheader" aria-colspan="7">{{ group.name }}
          <AppButton size="xs" variant="link" v-for="mode in group.batchModes" :key="mode" type="button"
            :disabled="disabled" @click="apply(mode, { module: group.name, standard: section.standard })">{{ modes[mode] }}</AppButton>
        </div>
      </div>
      <div v-for="row in group.rows" :key="row.object" class="matrix-line" role="row">
        <span role="rowheader" :title="row.label">{{ row.label }}</span>
        <div v-for="(field, index) in row.fields" :key="index" role="cell"
          :class="{ actions: !row.standard }" :aria-colspan="row.standard ? undefined : columns.length">
          <label v-for="(cell, i) in field" :key="cell.permissionCode + ':' + i" :title="cell.permissionName"
            :class="{ 'action-card': !row.standard }">
            <input type="checkbox" :disabled="disabled || !cell.editable" :aria-label="cell.permissionName"
              :checked="modelValue.includes(cell.permissionCode)" @change="apply('toggle', { code: cell.permissionCode })">
            <span v-if="!row.standard">{{ cell.actionLabel }}</span>
          </label>
        </div>
        <div role="cell" class="row-actions">
          <AppButton size="xs" variant="link" v-for="mode in row.batchModes" :key="mode" type="button"
            :disabled="disabled" @click="apply(mode, { module: group.name, object: row.object })">{{ modes[mode] }}</AppButton>
        </div>
      </div>
    </section>
    </section>
  </div>
</template>

<style scoped>
.uc-matrix {
  container-type: inline-size; overflow: auto; min-width: 0; min-height: 0; color: #233550; font-size: 12px;
  display: grid; grid-template-columns: clamp(112px, 14%, 180px) repeat(5, minmax(0, 1fr)) max-content;
  align-content: start; scroll-padding-top: 36px; border: 1px solid #dfe6ed; border-radius: 5px;
}
section, .matrix-line, .module { display: grid; grid-template-columns: subgrid; grid-column: 1/-1; }
.module > div { grid-column: 1/-1; background: #ecf5ff; padding: 3px 10px; font-weight: bold; }
.matrix-line > * {
  display: flex; align-items: center; justify-content: center; min-height: 34px;
  min-width: 0; border-bottom: 1px solid #dfe6ed; padding-inline: 3px;
}
.matrix-line > :first-child { justify-content: start; padding-left: 10px; overflow-wrap: anywhere; }
.matrix-line > .row-actions { padding-inline: 6px; gap: 3px; }
.section-heading { grid-column:1/-1; font-weight:700; padding:6px 10px; color:#084886; background:#dcecff; position:sticky; top:0; z-index:2 }
.heading { position: sticky; top: 36px; background: #f5f7fb; z-index: 1; }
.matrix-line > .actions { grid-column: 2 / span 5; justify-content: start; flex-wrap: wrap; gap: 8px; padding-block: 6px; }
.uc-matrix label { cursor: pointer; min-height: 32px; justify-content: center; min-width: 32px; }
.uc-matrix input { accent-color: #095dbd; flex: none; cursor: inherit; }
.uc-matrix .action-card {
  box-sizing: border-box; border: 1px solid #bacadb; border-radius: 5px; padding: 5px 9px;
  flex-wrap: nowrap; gap: 7px; max-width: 100%; background: #f8fafc; color: #24364d;
  line-height: 1.5; white-space: normal; overflow-wrap: anywhere;
}
.action-card:has(:checked) { background: #e8f1fc; color: #084886; border-color: #095dbd; }
.action-card:has(:enabled):hover { border-color: #095dbd; }
.uc-matrix label:has(:disabled) { cursor: not-allowed; color: #475569; }
.action-card:has(:disabled) { background: #eef1f5; border-color: #8796aa; border-style: dashed; }
.uc-matrix label:has(:focus-visible) { outline: 2px solid #154fa0; outline-offset: 1px; }
@container (max-width: 760px) {
  .matrix-line > .row-actions { gap: 0; padding-inline: 2px; }
  .module > div { padding-block: 1px; }
  .heading strong:not(:first-child) { padding-inline: 0; }
  .matrix-line > .actions { padding-block: 3px; }
  .uc-matrix .action-card { padding-inline: 7px; }
}
</style>
