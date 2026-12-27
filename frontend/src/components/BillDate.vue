<script setup lang="ts">
defineOptions({ inheritAttrs: false });
defineProps<{ placeholder?: string }>();
const value = defineModel<string>({ required: true });
</script>

<template>
  <span class="bill-date">
    <input type="date" v-model="value" v-bind="$attrs" />
    <span aria-hidden="true">{{ value || placeholder || 'YYYY-MM-DD' }}</span>
  </span>
</template>

<style scoped>
.bill-date { display:block; position:relative; flex:1; min-width:0; width:100%; }
.bill-date input:not(:focus) { color:transparent !important; -webkit-text-fill-color:transparent; }
.bill-date span { position:absolute; inset:0 20px 0 5px; display:flex; align-items:center; pointer-events:none; white-space:nowrap; }
.bill-date input:focus + span { display:none; }
</style>
