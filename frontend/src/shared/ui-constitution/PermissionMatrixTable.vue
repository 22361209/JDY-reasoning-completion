<script setup lang="ts">
import ControlIcon from "../../components/ui/ControlIcon.vue";
import { computed } from 'vue'
import { columns, matrix, selectPermissions, type Mode, type Permission, type Scope } from './permissionMatrixModel'
import './constitution.css'

const props = defineProps<{
  catalog: readonly Permission[]
  assignable: readonly string[]
  modelValue: readonly string[]
  disabled?: boolean
}>()
const emit = defineEmits<{ 'update:modelValue': [string[]] }>()
const groups = computed(() => matrix(props.catalog, props.assignable))
const modes = { all: '全选', read: '只读', none: '清空' }
function apply(mode: Mode, scope: Scope = {}) {
  if (!props.disabled) emit('update:modelValue',
    selectPermissions(props.catalog, props.assignable, props.modelValue, mode, scope))
}
</script>

<template>
  <small class="matrix-tip">左右滚动查看其他权限与行操作 <ControlIcon name="horizontal" /></small>
  <div class="uc-matrix" tabindex="0" role="table" aria-label="单据与功能权限">
    <div class="matrix-line heading" role="row">
      <strong role="columnheader">单据 / 功能</strong>
      <strong v-for="title in columns" :key="title" role="columnheader">{{ title }}</strong>
      <div role="columnheader">全表
        <button v-for="(label, mode) in modes" :key="mode" type="button" class="uc-link"
          :disabled="disabled" @click="apply(mode)">{{ label }}</button>
      </div>
    </div>
    <section v-for="group in groups" :key="group.name" role="rowgroup">
      <div role="row" class="module">
        <div role="rowheader" aria-colspan="8">{{ group.name }}
          <button v-for="(label, mode) in modes" :key="mode" class="uc-link" type="button"
            :disabled="disabled" @click="apply(mode, { module: group.name })">{{ label }}</button>
        </div>
      </div>
      <div v-for="row in group.rows" :key="row.object" class="matrix-line" role="row">
        <span role="rowheader" :title="row.label">{{ row.label }}</span>
        <div v-for="title in columns" :key="title" role="cell">
          <label v-for="(cell, i) in row.cells.filter(x => x.column === title)" :key="i" :title="cell.permissionName">
            <input type="checkbox" :disabled="disabled || !cell.editable"
              :aria-label="cell.permissionName" :checked="modelValue.includes(cell.permissionCode)"
              @change="apply('toggle', { code: cell.permissionCode })">
            <span v-if="title === '其他' || row.cells.filter(x => x.column === title).length > 1">{{ cell.permissionName }}</span>
          </label>
        </div>
        <div role="cell">
          <button v-for="(label, mode) in modes" :key="mode" class="uc-link" type="button"
            :disabled="disabled" @click="apply(mode, { module: group.name, object: row.object })">{{ label }}</button>
        </div>
      </div>
    </section>
  </div>
</template>

<style scoped>
.uc-matrix { overflow: auto; color: #233550; font-size: 12px; white-space: nowrap; display: grid; grid-template-columns: minmax(145px,1fr) repeat(6,minmax(85px,max-content)) minmax(220px,max-content); }
.matrix-line > :last-child { gap: 10px; padding-inline: 14px; }
section, .matrix-line, .module { display: grid; grid-template-columns: subgrid; grid-column: 1/-1; }
.module > div { grid-column: 1/-1; background: #ecf5ff; padding: 4px 10px; font-weight: bold; }
.matrix-line > * { display: flex; align-items: center; justify-content: center; min-height: 31px; border-bottom: 1px solid #dfe6ed; padding-inline: 6px; }
.matrix-line > :first-child { justify-content: start; overflow: auto; }
.heading { position: sticky; top: 0; background: #f5f7fb; z-index: 1; }
.uc-matrix .matrix-line label { display:inline-flex; align-items:center; flex-wrap:nowrap; white-space:nowrap; gap:4px; }
.matrix-tip { display:none; }
@media(max-width:1150px) {
  .matrix-tip { display:block; color:#45617f; text-align:right; margin-block:4px; }
  .uc-matrix { grid-template-columns:minmax(102px,1fr) repeat(5,minmax(54px,max-content)) minmax(86px,max-content) minmax(172px,max-content); }
  .matrix-line > * { padding-inline:3px; }
  .matrix-line > :last-child { gap:5px; padding-inline:5px; }
}
</style>
