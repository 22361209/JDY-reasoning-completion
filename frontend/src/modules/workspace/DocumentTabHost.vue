<template>
  <div ref="host" class="document-tab-host" :data-tab-id="tab.id" :data-entry-id="tab.entryId ?? tab.id" @focusin="remember">
    <div v-if="tab.documentType" data-slot="collaboration-banner" :class="{filled:co?.banner.value}">
      <slot name="collaboration-banner" :context="tab.collaborationContext">
        <template v-if="co?.banner.value">
          <span><ControlIcon v-if="co.urgent.value?.urgentPriority && co.dismissed.value !== co.urgent.value.id" name="urgent" />{{ co.banner.value }}</span><button type="button" @click="co.drawer.value=true">查看待办</button>
          <ModalClose inline aria-label="关闭协同提示" @close="dismissBanner" />
        </template>
      </slot>
    </div>
    <div v-if="tab.loadingDetail || tab.loadFailed || tab.externalConflict" class="warning" role="alert">
      <AppLoading v-if="tab.loadingDetail" label="正在加载单据" />
      <template v-else>{{ tab.externallyDeleted ? "该单据已在其他页面被删除，当前未保存内容已保留只读，请另存新单或手动关闭。" : tab.loadFailed ? "单据加载失败，请重新加载。" : "该单据已在其他页面变更，请重新加载最新数据后再操作" }}</template>
      <button v-if="!tab.loadingDetail && !tab.externallyDeleted" type="button" @click="emit('reload')">{{ tab.loadFailed ? "重新加载" : "刷新最新单据" }}</button>
    </div>
    <div style="display:contents" :inert="tab.loadingDetail || tab.loadFailed || tab.externalConflict"><EntryTools :tab="tab"><slot /></EntryTools></div>
  </div>
</template>
<script setup lang="ts">
import AppLoading from "../../components/ui/AppLoading.vue"
import ControlIcon from "../../components/ui/ControlIcon.vue";
import {inject as injectCo} from "vue";
import {collaborationKey} from "../collaboration/collaboration";
const co=injectCo(collaborationKey,null);
import EntryTools from "../entry/EntryTools.vue";
import { ref, onBeforeUnmount, onMounted, nextTick, provide, watch } from "vue";
import { tabSessions, useTabStore, type WorkTab } from "../../stores/tabs";
const props = defineProps<{tab:WorkTab}>();
const emit = defineEmits<{dismiss:[];create:[];reload:[]}>();
const host = ref<HTMLElement>();
const slot = tabSessions.slot(props.tab.id);
const tabs = useTabStore();
provide("workspace-new", props.tab.documentType ? () => {
  if (tabs.activeTabId.value === props.tab.id) emit("create");
} : undefined);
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
let scrollRestored=false;
onBeforeUnmount(()=>{
  if (!scrollRestored) return;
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
  scrollRestored=true;
});
function dismissBanner(){
  if(co)co.dismissed.value=co.urgent.value?.id||"";
  emit("dismiss");
}
</script>
<style scoped>
.warning {padding:10px;background:#fff0d6;color:#862e05;font-weight:600}
.document-tab-host {display:contents}
/* Keep document geometry stable while collaboration and reload notices change. */
.filled, .warning {
  position:fixed; left:50%; position-anchor:--work-area; left:anchor(center,50%); transform:translateX(-50%); z-index:100;
  max-width:min(90vw,640px); border-radius:8px; box-shadow:0 4px 16px #10334230;
  pointer-events:none;
}
.filled { bottom:16px; }
.warning { top:96px; top:calc(anchor(top,90px) + 6px); }
.filled button, .warning button { pointer-events:auto; }
[data-slot="collaboration-banner"]:empty {display:none}
.filled {display:flex;align-items:center;gap:10px;height:32px;padding:0 12px;background:#e9f4ff;color:#154372;flex-shrink:0}
.filled span {flex:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
</style>
