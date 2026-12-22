<script setup lang="ts">
import PartnerPricePage from "./PartnerPricePage.vue";
defineProps<{ account: string; manage: boolean }>();
const emit = defineEmits<{ dirty: [value: boolean] }>();
</script>

<template>
  <PartnerPricePage side="customer" :account="account" :manage="manage" @dirty="emit('dirty', $event)" />
</template>
