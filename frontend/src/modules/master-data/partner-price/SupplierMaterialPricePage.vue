<script setup lang="ts">
import PartnerPricePage from "./PartnerPricePage.vue";
defineProps<{ account: string; manage: boolean; revision?: number }>();
const emit = defineEmits<{ import: []; dirty: [value: boolean] }>();
</script>

<template>
  <PartnerPricePage side="supplier" :account="account" :revision="revision" :manage="manage" @import="emit('import')" @dirty="emit('dirty', $event)" />
</template>
