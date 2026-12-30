<script setup lang="ts">
import AppDialog from "../../../components/ui/AppDialog.vue"
import { provide } from "vue"
provide("kit-dialog", true)
withDefaults(defineProps<{ title: string; busy?: boolean; dirty?: boolean; wide?: boolean }>(), { dirty: undefined })
const emit = defineEmits<{ close: [] }>()
</script>
<template>
  <AppDialog :title="title" :busy="busy" :dirty="dirty" class="kit-dialog" header-class="kit-bar" :class="{ wide }" :size="wide ? 'xl' : 'md'" @close="emit('close')">
    <slot />
  </AppDialog>
</template>
