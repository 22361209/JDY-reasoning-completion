<template>
  <div ref="host" class="document-tab-host" :data-tab-id="tab.id" :data-entry-id="tab.entryId ?? tab.id" @focusin="remember">
    <div v-if="tab.documentType" data-slot="collaboration-banner" :class="{filled:tab.collaborationContext?.summary}">
      <slot name="collaboration-banner" :context="tab.collaborationContext">
        <template v-if="tab.collaborationContext?.summary">
          <span>{{ tab.collaborationContext.summary }}</span>
          <button type="button" aria-label="关闭协同提示" @click="emit('dismiss')">×</button>
        </template>
      </slot>
    </div>
    <slot />
  </div>
</template>
<script setup lang="ts">
import { ref, onBeforeUnmount, onMounted, nextTick, provide, watch } from "vue";
import { tabSessions, type WorkTab } from "../../stores/tabs";
const props = defineProps<{tab:WorkTab}>();
const emit = defineEmits<{dismiss:[];create:[]}>();
const host = ref<HTMLElement>();
const slot = tabSessions.slot(props.tab.id);
provide("workspace-new", props.tab.documentType ? () => emit("create") : undefined);
function remember(e:FocusEvent) {
  const target = e.target as HTMLElement;
  if (target.matches("input:not([type=password]),textarea,select,[contenteditable=true]"))
    slot.set("focus",target.dataset.testid);
}
// A save temporarily disables some controls, which moves browser focus to body.
// Wait for the same control to be enabled, without stealing focus after navigation.
watch(() => props.tab.documentKey, (key, oldKey, cleanup) => {
  if (!key || oldKey || !host.value) return;
  const field = slot.get("focus");
  if (typeof field !== "string") return;
  const target = host.value.querySelector<HTMLElement>('[data-testid="'+CSS.escape(field)+'"]');
  if (!target) return;
  const observer = new MutationObserver(restore);
  function restore() {
    if (!target?.isConnected || target.matches(":disabled")) return;
    observer.disconnect();
    if (document.activeElement === document.body || document.activeElement?.matches('[data-testid="save-sales-order"]'))
      target.focus({preventScroll:true});
  }
  observer.observe(target,{attributes:true,attributeFilter:["disabled"]});
  cleanup(()=>observer.disconnect());
  restore();
}, {flush:"post"});
const scrollers = () => Array.from(host.value?.querySelectorAll<HTMLElement>("div,section,main,tbody") ?? [])
  .filter(el => /(auto|scroll)/.test(getComputedStyle(el).overflow + getComputedStyle(el).overflowY));
onBeforeUnmount(()=>{
  if (props.tab.documentType || props.tab.kind==="list")
    slot.set("scroll",scrollers().map(el=>[el.scrollLeft,el.scrollTop]));
});
onMounted(async()=>{
  await nextTick();
  if (!host.value) return;
  const key=slot.get("focus");
  if (typeof key==="string") host.value.querySelector<HTMLElement>('[data-testid="'+CSS.escape(key)+'"]')?.focus({preventScroll:true});
  const offsets=slot.get("scroll") as number[][] | undefined;
  if (offsets) scrollers().forEach((el,i)=>{ if(offsets[i]) el.scrollTo(offsets[i][0],offsets[i][1]); });
});
</script>
<style scoped>
.document-tab-host {display:contents}
[data-slot="collaboration-banner"]:empty {display:none}
.filled {display:flex;align-items:center;gap:10px;height:32px;padding:0 12px;background:#e9f4ff;color:#154372;flex-shrink:0}
.filled span {flex:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
</style>
