<script setup lang="ts">
import { watch } from "vue"
import { useAppFeedback, type Tone } from "./ui/useAppFeedback"

const props = defineProps<{ message?: string; attempt?: number; persistent?: boolean; tone?: Tone }>()
const feedback = useAppFeedback()
watch(() => [props.message, props.attempt, props.persistent, props.tone], (_, __, cleanup) => {
  if (!props.message) return
  const remove = feedback[props.tone ?? (props.persistent ? "error" : "info")](props.message, { persistent: props.persistent })
  if (remove) cleanup(remove)
}, { immediate: true })
</script>
<template></template>
