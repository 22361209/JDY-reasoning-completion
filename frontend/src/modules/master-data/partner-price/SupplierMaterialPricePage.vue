<script setup lang="ts">
import AppNoPermission from "../../../components/ui/AppNoPermission.vue"
import { usePermission } from "../../../shared/standards/permissions/usePermission"
import { PERMISSIONS } from "../../../shared/standards/permissions/permissionCatalog.generated.ts"
import PartnerPricePage from "./PartnerPricePage.vue";

const pageAllowed = usePermission().canAny([PERMISSIONS.MASTER_SUPPLIER_MATERIAL_PRICE_READ, PERMISSIONS.MASTER_SUPPLIER_MATERIAL_PRICE_MANAGE])
const writable = usePermission().can(PERMISSIONS.MASTER_SUPPLIER_MATERIAL_PRICE_MANAGE)
defineProps<{ active?: boolean; account: string; manage: boolean; revision?: number }>();
const emit = defineEmits<{ import: []; dirty: [value: boolean] }>();
</script>

<template>
  <AppNoPermission v-if="!pageAllowed" :code="PERMISSIONS.MASTER_SUPPLIER_MATERIAL_PRICE_READ" />
  <template v-else>
  <PartnerPricePage :active="active" side="supplier" :account="account" :revision="revision" :manage="manage && writable" @import="emit('import')" @dirty="emit('dirty', $event)" />
  </template>
</template>
