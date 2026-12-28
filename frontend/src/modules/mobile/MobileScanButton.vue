<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import { isDeliveryEntryAccessible } from "../../app/deliveryEntryPolicy";
import { useSessionStore } from "../../stores/session";
import { dialogDismiss, showLayer } from "../workspace/overlayStack";
import { mobileRights, mobileScope } from "./mobileModel";
import { routeMobileQr } from "./mobileQrRouter";
import { canStream, createScanner } from "./qrScanner";

const props = defineProps<{ compact?: boolean; disabled?: boolean }>();
const emit = defineEmits<{ receive: [ticket:string]; notice: [message:string] }>();
const session = useSessionStore();
const rights = computed(() => mobileRights(session.hasPermission, isDeliveryEntryAccessible));
const scope = computed(() => mobileScope(session.masterDataSessionKey.value, session.accountSetId.value, rights.value));
const camera = ref<HTMLInputElement>();
const preview = ref<HTMLVideoElement>();
const dialog = ref<HTMLDialogElement>();
const fallback = ref(false);
const processing = ref(false);
const owner = shallowRef<AbortController>();
let waitingForFile = false;

function stop() {
  owner.value?.abort();
  owner.value = undefined;
  waitingForFile = false;
  processing.value = fallback.value = false;
}
function cancel() {
  stop();
  emit("notice", "已取消扫码");
}
const dismiss = dialogDismiss(cancel);
watch([scope, () => props.disabled], stop, {flush:"sync"});
watch(dialog, (panel, _, cleanup) => {
  if (!panel) return;
  try { cleanup(showLayer(panel, cancel)); }
  catch {
    stop();
    emit("notice", "无法打开扫码窗口，请重试");
  }
}, {flush:"post"});

function start() {
  stop();
  emit("notice", "");
  const current = owner.value = new AbortController();
  const scanner = createScanner(current.signal);
  function found(text: string) {
    if (current.signal.aborted || props.disabled) return;
    stop();
    const message = routeMobileQr(text, rights.value, {receive: ticket => emit("receive", ticket)});
    if (message) emit("notice", message);
  }
  return { current, scanner, found };
}
function photograph() {
  stop();
  emit("notice", "");
  waitingForFile = true;
  if (camera.value) camera.value.value = "";
  camera.value?.click();
}
async function selected() {
  const input = camera.value;
  if (!input) return;
  const file = input.files?.[0];
  input.value = "";
  if (!waitingForFile || props.disabled) return;
  if (!file) return cancel();
  const {current, scanner, found} = start();
  processing.value = true;
  try {
    const result = await scanner.photo(file);
    if (current.signal.aborted) return;
    if (result) return found(result);
    emit("notice", "照片中未找到二维码，请对准完整二维码重新拍摄");
  } catch {
    if (!current.signal.aborted) emit("notice", "照片识别失败，请重新拍摄清晰的二维码");
  } finally {
    if (owner.value === current) stop();
  }
}
function open() {
  if (!canStream()) return photograph();
  const {current, scanner, found} = start();
  function unavailable() {
    if (current.signal.aborted) return;
    current.abort();
    fallback.value = true;
  }
  void nextTick(() => {
    const target = preview.value;
    if (target && !current.signal.aborted) void scanner.live(target, found, unavailable).catch(unavailable);
  });
}
function hide() {
  if (document.hidden && !waitingForFile) stop();
}
document.addEventListener("visibilitychange", hide);
window.addEventListener("pagehide", stop);
onBeforeUnmount(() => {
  document.removeEventListener("visibilitychange", hide);
  window.removeEventListener("pagehide", stop);
  stop();
});
</script>

<template>
  <button type="button" class="qr-scan" :class="{compact}" :disabled="disabled" @click="open">
    <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.8"
      stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M3 8V4a1 1 0 0 1 1-1h4m8 0h4a1 1 0 0 1 1 1v4M3 16v4a1 1 0 0 0 1 1h4m8 0h4a1 1 0 0 0 1-1v-4M2 12h20M8 7v1m4-1v1m4-1v1M8 16v1m4-1v1m4-1v1"/>
    </svg>扫一扫
  </button>
  <input ref="camera" hidden type="file" accept="image/*" capture="environment" @change="selected" @cancel="cancel">
  <Teleport to="body">
    <dialog v-if="owner" ref="dialog" role="dialog" aria-modal="true" aria-label="扫一扫"
      class="qr-panel" @cancel.prevent @pointerdown.capture="dismiss.pointerdown" @pointercancel="dismiss.pointercancel" @click="dismiss.click">
      <ModalClose @close="cancel" />
      <h2>扫一扫</h2>
      <p v-if="processing" role="status">正在识别照片…</p>
      <template v-else>
        <p v-if="fallback" role="status">摄像头不可用，请拍照识码或在签收页输入跟车码。</p>
        <template v-else>
          <video ref="preview" playsinline muted autoplay></video>
          <p>将完整二维码放入取景框内</p>
        </template>
        <button type="button" class="qr-scan" @click="photograph">拍照识码</button>
      </template>
    </dialog>
  </Teleport>
</template>

<style scoped>
button.qr-scan {
  display:flex; justify-content:center; align-items:center; gap:9px;
  border:1px solid #104fa8; border-radius:12px; color:white; background:#104fa8;
  font:600 16px/1.4 var(--erp-font-family); min-height:48px; padding:0 12px;
}
button.qr-scan:enabled:hover { background:#0d428e; color:white; }
button.qr-scan.compact { flex:none; width:auto; min-height:48px; gap:5px; margin:0; padding:0 9px; font-size:15px; border-radius:10px; }
button.qr-scan.compact:enabled { color:#104fa8; background:white; border-color:#7191bd; }
button.qr-scan.compact:enabled:hover { background:#e9f2ff; color:#0d428e; }
button.qr-scan:disabled { background:#dfe7eb; color:#334956; border-color:#83959e; }
.qr-panel { width:min(92vw,420px); padding:16px; border:0; border-radius:14px; color:#162d49; background:white; }
.qr-panel::backdrop { background:rgb(12 35 53 / 55%); }
.qr-panel h2 { font-size:19px; margin:0 0 14px; }
.qr-panel video { display:block; width:100%; max-height:52dvh; aspect-ratio:1; object-fit:contain; background:#132642; border-radius:10px; }
.qr-panel p { text-align:center; font-size:16px; }
.qr-panel .qr-scan { width:100%; }
.qr-panel :deep(button.modal-close.modal-close) { top:6px; right:6px; width:44px; height:44px; }
</style>
