<script setup lang="ts">
import { PERMISSIONS } from "../../../shared/standards/permissions/permissionCatalog.generated.ts"
import { computed } from "vue"
import { useSessionStore } from "../../../stores/session"
const props=defineProps<{code?:string}>()
const session=useSessionStore()
const href=computed(()=>props.code && session.hasPermission(PERMISSIONS.PRODUCTION_WELDING_SOP_VIEW)
  ? "#welding-sop?code="+encodeURIComponent(props.code) : "")
</script>
<template>
  <a v-if="href" :href="href" target="_blank" rel="noopener">现行焊接 SOP</a>
</template>
