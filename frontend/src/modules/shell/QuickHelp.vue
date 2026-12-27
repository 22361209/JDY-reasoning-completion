<template>
  <div class="quick-help">
    <button ref="trigger" type="button" title="快捷键与帮助 (?)" aria-label="快捷键与帮助" :aria-expanded="open" @click="open = !open">?</button>
    <section v-if="open" ref="card" role="dialog" aria-label="快捷键速查" tabindex="-1">
      <strong>快捷键速查</strong>
      <p>工作台 · 搜索 <kbd>Ctrl / ⌘ + K</kbd></p>
      <p>工作台 · 切换页签 <kbd>Alt + [ / ]</kbd></p>
      <p>可编辑单据 · 保存 <kbd>Ctrl / ⌘ + S</kbd></p>
      <p>明细表 · 确认候选 <kbd>Enter</kbd></p>
      <p>明细表 · 右移 / 左移 <kbd>Enter / Shift+Enter</kbd></p>
      <p>行末换行，允许增行时在末行插入</p>
      <p>明细表 · 同列上下移动 <kbd>上 / 下方向键</kbd></p>
      <p>帮助 · 打开 / 关闭 <kbd>? / Esc</kbd></p>
      <p>速览抽屉 · 上一单 / 下一单 <kbd>上 / 下方向键</kbd></p>
      <button type="button" @click="open = false; $emit('rules')">功能 / 规则说明 <ControlIcon name="right" /></button>
    </section>
  </div>
</template>
<script setup lang="ts">
import ControlIcon from "../../components/ui/ControlIcon.vue";
import { ref, watch, onMounted, onBeforeUnmount } from "vue";
import { useSessionStore } from "../../stores/session";
import { pushOverlay, restoreFocus } from "../workspace/overlayStack";
defineEmits<{ rules: [] }>();
const trigger = ref<HTMLButtonElement>();
const card = ref<HTMLElement>();
const open = ref(false);
const session = useSessionStore();
watch([session.masterDataSessionKey, session.accountSetId], () => { open.value = false; });
function outside(event: PointerEvent) {
  if (!event.composedPath().includes(trigger.value!) && !event.composedPath().includes(card.value!)) open.value = false;
}
function help(event: KeyboardEvent) {
  if (event.key !== "?" || event.defaultPrevented || event.repeat || event.isComposing || event.keyCode === 229 || event.ctrlKey || event.metaKey || event.altKey
    || (event.target as HTMLElement)?.closest?.("input,textarea,select,[contenteditable],[inert]")
    || document.querySelector("dialog[open],.modal-mask,[aria-modal=true]")) return;
  event.preventDefault();
  open.value = !open.value;
}
watch(card, (node, _, cleanup) => {
  if (!node) return;
  const prior = document.activeElement === document.body ? trigger.value ?? null : document.activeElement;
  const pop = pushOverlay(() => { open.value = false; }, node);
  document.addEventListener("pointerdown", outside, true);
  cleanup(() => {
    document.removeEventListener("pointerdown", outside, true);
    pop();
    restoreFocus(prior);
  });
  node.focus();
}, {flush:"post"});
onMounted(() => window.addEventListener("keydown", help));
onBeforeUnmount(() => window.removeEventListener("keydown", help));
</script>
<style scoped>
.quick-help { position: relative; }
.erp-shell .global-bar .quick-help > button { text-align:center; padding:0; display:grid; place-items:center; width: 28px; height: 28px; border-radius: 50%; font-size: 17px; font-weight: 700; color: var(--erp-color-primary); background: var(--erp-accent-soft); }
section { position: absolute; top: 36px; right: 0; z-index: 100; background: white; padding: 18px; width: min(368px, 88vw); box-shadow: 0 6px 26px #193c5530; border-radius: 10px; outline: none; }
kbd { float: right; padding: 2px 6px; background: #eef4f7; border-radius: 4px; }
.erp-shell .global-bar .quick-help section button { color: var(--erp-color-primary); font-weight: 600; }
</style>
