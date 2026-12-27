<script setup lang="ts">
import PartnerPricePage from "./PartnerPricePage.vue";
defineProps<{ active?: boolean; account: string; manage: boolean; revision?: number }>();
const emit = defineEmits<{ import: []; dirty: [value: boolean] }>();
</script>

<template>
  <PartnerPricePage :active="active" side="customer" :account="account" :revision="revision" :manage="manage" @import="emit('import')" @dirty="emit('dirty', $event)" />
</template>
