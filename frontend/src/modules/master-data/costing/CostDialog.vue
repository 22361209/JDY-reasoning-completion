<script setup lang="ts">
import AppDialog from "../../../components/ui/AppDialog.vue"
import { inject, ref } from "vue"
const visible = inject("costVisible", ref(true))
withDefaults(defineProps<{ title: string; busy?: boolean; dirty?: boolean; wide?: boolean }>(), { dirty: undefined })
const emit = defineEmits<{ close: [] }>()
</script>
<template>
  <AppDialog :title="title" :busy="busy" :dirty="dirty" class="cost cost-panel" header-class="cost-bar" :class="{ wide }" :active="visible" :size="wide ? 'full' : 'md'" @close="emit('close')">
    <slot />
  </AppDialog>
</template>

<style src="./cost.css"></style>
