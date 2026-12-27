<script setup lang="ts">
defineProps<{ index: number; count: number }>()
defineEmits<{ move: [target: number | null] }>()
</script>

<template>
  <div class="row">
    <strong>第 {{ index+1 }} 项</strong>
    <button type="button" :disabled="!index" @click="$emit('move', index-1)">上移</button>
    <button type="button" :disabled="index+1 === count" @click="$emit('move', index+1)">下移</button>
    <button type="button" @click="$emit('move', null)">移除</button>
  </div>
</template>
<style scoped src="./welding.css"></style>
