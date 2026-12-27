<script setup lang="ts">
import { useSessionStore } from "../../../stores/session"
defineProps<{code?:string}>()
const session=useSessionStore()
</script>
<template>
  <a v-if="code && session.hasPermission('production.welding_sop.view')" class="uc-link"
    :href="'#welding-sop?code='+encodeURIComponent(code)" target="_blank" rel="noopener">现行焊接 SOP</a>
</template>
