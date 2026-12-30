<script setup lang="ts">
import AppDialog from "../../components/ui/AppDialog.vue"
import AppDrawer from "../../components/ui/AppDrawer.vue"
withDefaults(defineProps<{ title: string; busy?: boolean; dirty?: boolean; active?: boolean; drawer?: boolean }>(), { active: true, dirty: undefined })
const emit = defineEmits<{ close: [] }>()
</script>
<template>
  <component :title="title" :busy="busy" :dirty="dirty" :is="drawer ? AppDrawer : AppDialog" class="master-panel query-page" size="lg" :active="active" @close="emit('close')">
    <slot />
  </component>
</template>

<style>
.master-panel { box-sizing:border-box; max-width:calc(100vw - 2 * var(--rail-gap,0px) - 24px); max-height:94dvh; overflow:auto; background:white; color:var(--uc-ink); padding:0 16px 14px; font-size:13px; border-radius:5px }
.master-panel.app-drawer { max-height:100dvh; border-radius:0 }
.master-panel > header { display:flex; justify-content:space-between; align-items:center; position:sticky; top:0; z-index:6; background:white; height:42px; border-bottom:1px solid var(--uc-border); margin-bottom:10px }
.master-panel :is(.price-form,.price-edit) { display:flex; flex-direction:column; gap:12px }
.master-panel fieldset { display:flex; flex-wrap:wrap; align-items:center; gap:8px; border:0; margin:0; padding:0; min-width:0 }
.master-panel fieldset.body { display:grid; grid-template-columns:minmax(0,1fr) }
.master-panel :is(.price-form,.price-edit) :is(input:not([type=checkbox]),select,textarea) { font:inherit; min-width:0; max-width:100%; padding:5px; border:0; border-bottom:1px solid #79899d; color:var(--uc-ink); background:white }
.master-panel textarea { min-height:58px; resize:both }
.master-panel footer { position:sticky; bottom:-14px; display:flex; gap:8px; justify-content:flex-end; background:white; padding:10px 0; z-index:5 }
.master-panel article { padding-block:10px; border-bottom:1px solid var(--uc-border); overflow-wrap:anywhere }
.master-panel [role=alert] { color:var(--uc-danger) }
</style>
