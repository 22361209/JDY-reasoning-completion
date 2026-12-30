<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watchPostEffect } from "vue"
import { appFeedback, connectNotices, type Notice } from "./useAppFeedback"

const hosts = ref<HTMLElement[]>([])
const target = shallowRef<HTMLElement>(document.body)
const items = shallowRef<Notice[]>([])
const groups = computed(() => [undefined, "right"].map(position => ({
  position, notices: items.value.filter(item => item.position === position)
})).filter(group => group.notices.length))
const timers = new Map<Notice, number>()
function remove(item: Notice) {
  window.clearTimeout(timers.get(item))
  timers.delete(item)
  items.value = items.value.filter(entry => entry !== item)
}
const disconnect = connectNotices(item => {
  if (target.value !== document.body && (!target.value.isConnected || !(target.value as HTMLDialogElement).open)) retarget()
  const previous = items.value.find(entry => entry.position === item.position && entry.tone === item.tone && entry.message === item.message &&
    entry.action?.label === item.action?.label && !!entry.persistent === !!item.persistent)
  if (previous) remove(previous)
  if (items.value.length >= 5) remove(items.value.find(entry => !entry.persistent) ?? items.value[0])
  items.value = [...items.value, item]
  if (!item.persistent) timers.set(item, window.setTimeout(() => remove(item), 3800))
  return () => remove(item)
})
// A sibling of a modal is inert even in the top layer. Keep the controls
// inside the most recently opened dialog, including when it closes first.
const dialogs: HTMLDialogElement[] = []
function retarget() {
  const active = dialogs.filter(dialog => dialog.isConnected && dialog.open)
  for (const dialog of document.querySelectorAll<HTMLDialogElement>("dialog[open]"))
    if (!active.includes(dialog)) active.push(dialog)
  dialogs.splice(0, dialogs.length, ...active)
  target.value = dialogs.at(-1) ?? document.body
}
const observer = new MutationObserver(records => {
  // A detached v-if panel can disappear without an "open" mutation. Ordinary
  // table cell updates should not rescan every dialog on the page.
  if (!target.value.isConnected || records.some(record => record.type === "attributes" &&
      record.target instanceof HTMLDialogElement)) retarget()
})
onMounted(() => {
  try {
    const time = sessionStorage.getItem("erp.feedback.accountConflict")
    if (time) {
      sessionStorage.removeItem("erp.feedback.accountConflict")
      if (Math.abs(Date.now() - Number(time)) < 60000) appFeedback.warn("账套已切换，页面已刷新，请核对当前账套后重试。")
    }
  } catch { /* Storage is optional. */ }
  observer.observe(document.body, { childList: true, attributes: true, attributeFilter: ["open"], subtree: true })
  retarget()
})
watchPostEffect(cleanup => {
  for (const el of hosts.value) {
    if (!el?.showPopover || !el.isConnected) continue
    if (el.parentElement === target.value && items.value.length) {
      if (!el.matches(":popover-open")) el.showPopover()
    } else el.hidePopover()
  }
  const center = hosts.value.find(el => !el.classList.contains("right"))
  const right = hosts.value.find(el => el.classList.contains("right"))
  if (!right) {
    if (center) center.style.marginTop = ""
    return
  }
  // The rail can be mounted after a breakpoint change or replaced by its collapsed strip.
  const commands = ".document-head,.list-toolbar,.action-bar"
  const anchors = ".co-overlay,.co-drawer,.co-rail,.compose-trigger,.co-section:first-child .quiet,.co-section:first-child h3," + commands
  const observed = new Set<Element>()
  const align = () => {
    const shell = target.value === document.body && window.innerWidth > 640
      ? document.querySelector(".erp-shell") : null
    const rail = shell?.querySelector(":scope > .co-rail")
    const width = rail?.clientWidth ?? 0
    const compose = rail?.querySelector(".compose-trigger")
    const docked = width >= 160 && compose
    const elements = new Set<Element>()
    if (rail) elements.add(rail)
    if (docked) {
      elements.add(compose)
      const heading = rail?.querySelector(".co-section:first-child .quiet") ?? rail?.querySelector(".co-section h3")
      if (heading) elements.add(heading)
    }
    const drawer = shell?.querySelector<HTMLElement>(".co-overlay .co-drawer")
    if (drawer) elements.add(drawer)
    for (const bar of shell?.querySelectorAll(commands) ?? []) elements.add(bar)
    for (const el of observed) {
      if (!elements.has(el)) {
        resize.unobserve(el)
        observed.delete(el)
      }
    }
    let edge = 0
    for (const el of elements) {
      if (!observed.has(el)) {
        resize.observe(el)
        observed.add(el)
      }
      if (el === rail || el === drawer) continue
      const rect = el.getBoundingClientRect()
      if (rect.width && rect.height && rect.bottom > 0 && rect.top < window.innerHeight &&
          rect.right > 0 && rect.left < window.innerWidth && getComputedStyle(el).visibility === "visible")
        edge = Math.max(edge, rect.bottom)
    }
    const inset = drawer?.offsetWidth ?? 0
    right.style.marginRight = inset ? inset + 8 + "px" : ""
    right.style.top = edge ? Math.min(Math.ceil(edge), Math.max(12, window.innerHeight - 120)) + "px" : ""
    right.style.maxWidth = inset ? window.innerWidth - inset - 16 + "px" : docked ? width - 8 + "px" : ""
    if (!center) return
    const side = right.getBoundingClientRect()
    const box = center.getBoundingClientRect()
    const bottom = box.bottom - parseFloat(getComputedStyle(center).marginTop)
    center.style.marginTop = box.right > side.left && side.top < bottom
      ? Math.ceil(side.bottom - (bottom - box.height)) + "px" : ""
  }
  const resize = new ResizeObserver(align)
  const mounts = new MutationObserver(records => {
    if (records.some(record => [...record.addedNodes, ...record.removedNodes].some(node =>
      node instanceof Element && (node.matches(anchors) || node.querySelector(anchors))))) align()
  })
  mounts.observe(document.body, { childList:true, subtree:true })
  if (center) resize.observe(center)
  resize.observe(right)
  resize.observe(document.documentElement)
  window.addEventListener("scroll", align, true)
  cleanup(() => {
    window.removeEventListener("scroll", align, true)
    resize.disconnect()
    mounts.disconnect()
  })
  align()
})
onBeforeUnmount(() => {
  disconnect()
  observer.disconnect()
  timers.forEach(id => window.clearTimeout(id))
})
</script>
<template>
  <Teleport :to="target">
    <div v-for="group in groups" :key="group.position ?? 'center'" ref="hosts" class="app-feedback" :class="{right:group.position==='right'}" popover="manual" role="status" aria-live="polite">
      <div v-for="(item,index) in group.notices" :key="index" class="app-notice" :data-tone="item.tone">
        <span>{{ item.message }}</span>
        <AppButton v-if="item.action" variant="secondary" @click="remove(item); item.action.run()">{{ item.action.label }}</AppButton>
        <ModalClose inline aria-label="关闭提示" @close="remove(item)" />
      </div>
    </div>
  </Teleport>
</template>
<style scoped>
.app-feedback { position:fixed; inset: max(12px,env(safe-area-inset-top)) 0 auto; margin:0 auto; padding:4px;
  width:fit-content; max-width:94vw; max-height:45dvh; border:0; background:transparent; z-index:var(--z-toast);
  pointer-events:none; overflow:auto; font:14px/1.5 var(--erp-font-family); }
.app-feedback.right { margin-right:max(8px,env(safe-area-inset-right)); }
.app-notice { display:flex; align-items:center; gap:10px; padding:6px 10px; margin:4px;
  pointer-events:auto; background:white; color:#123e79; border:1px solid currentColor; border-radius:6px;
  box-shadow:var(--erp-shadow-popover); overflow-wrap:anywhere; white-space:pre-line; text-align:left; }
.app-notice[data-tone=error] { color:#942417 }
.app-notice[data-tone=warn] { color:#754300 }
.app-notice[data-tone=success] { color:#075738 }
@media (max-width: 640px) {
  .app-feedback.right { top:auto; bottom:calc(64px + env(safe-area-inset-bottom)); }
  .app-notice :deep(button.app-button) { min-height:44px }
  .app-notice :deep(button.modal-close.modal-close-inline) { width:44px; min-width:44px; height:44px; min-height:44px }
}
</style>
