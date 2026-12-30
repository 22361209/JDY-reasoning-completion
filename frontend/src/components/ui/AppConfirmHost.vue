<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from "vue"
import ActionConfirm from "../ActionConfirm.vue"
import { connectConfirmation, type Confirmation } from "./useAppFeedback"

import { useSessionStore } from "../../stores/session"

const dialog = ref<InstanceType<typeof ActionConfirm>>()
const session = useSessionStore()
let revision = 0
watch(() => JSON.stringify([session.loginEpoch.value, session.accountSetId.value, session.permissionCodes.value]), () => {
  revision++
  dialog.value?.cancel()
}, { flush: "sync" })
let stopped = false
let tail = Promise.resolve()
const pending = new Set<string>()
async function show(options: Confirmation, owner: number) {
  const reason = !!(options.requireReason || options.reasonLabel)
  const cancel = reason ? null : false
  if (stopped || owner !== revision || !dialog.value) return cancel
  const result = await dialog.value.ask(options.message, reason, options.danger ? "danger" : "primary", options)
  if (stopped || owner !== revision) return cancel
  return result ? reason ? result.trim() : true : cancel
}
const disconnect = connectConfirmation(options => {
  // A repeated click must never authorize a second write.
  const key = JSON.stringify(options)
  if (pending.has(key)) return Promise.resolve(options.requireReason || options.reasonLabel ? null : false)
  pending.add(key)
  const owner = revision
  const result = tail.then(() => show(options, owner)).finally(() => pending.delete(key))
  tail = result.then(() => {}, () => {})
  return result
})
onBeforeUnmount(() => {
  stopped = true
  disconnect()
  dialog.value?.cancel()
})
</script>
<template><ActionConfirm ref="dialog" /></template>
