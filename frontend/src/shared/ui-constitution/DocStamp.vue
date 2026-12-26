<script setup lang="ts">
import './constitution.css'
defineProps<{ label: string; tone: 'success' | 'pending' | 'danger' | 'muted' }>()
</script>
<template>
  <strong role="status" class="uc-status uc-stamp" :data-tone="tone">{{ label }}</strong>
</template>
