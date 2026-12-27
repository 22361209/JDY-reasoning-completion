<script setup lang="ts">
import { computed } from "vue"
import { useSessionStore } from "../../../stores/session"
const props=defineProps<{code?:string}>()
const session=useSessionStore()
const href=computed(()=>props.code && session.hasPermission("production.welding_sop.view")
  ? "#welding-sop?code="+encodeURIComponent(props.code) : "")
</script>
<template>
  <a v-if="href" class="uc-link" :href="href" target="_blank" rel="noopener">现行焊接 SOP</a>
</template>
