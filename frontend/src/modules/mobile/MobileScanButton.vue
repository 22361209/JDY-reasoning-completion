<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from "vue";
import { isDeliveryEntryAccessible } from "../../app/deliveryEntryPolicy";
import { useSessionStore } from "../../stores/session";
import { dialogDismiss, showLayer } from "../workspace/overlayStack";
import { mobileRights, mobileScope } from "./mobileModel";
import { routeMobileQr } from "./mobileQrRouter";
import { canStream, createScanner } from "./qrScanner";

const props = defineProps({
  compact: Boolean,
  products: Boolean,
  disabled: Boolean,
  active: { type: Boolean, default: true }
});
const emit = defineEmits<{ routing:[code:string]; receive: [ticket:string]; notice: [message:string] }>();
const session = useSessionStore();
const rights = computed(() => mobileRights(session.hasPermission, isDeliveryEntryAccessible));
const scope = computed(() => mobileScope(session.masterDataSessionKey.value, session.accountSetId.value, rights.value));
const camera = ref<HTMLInputElement>();
const preview = ref<HTMLVideoElement>();
const dialog = ref<HTMLDialogElement>();
const fallback = ref(false);
const processing = ref(false);
const owner = shallowRef<AbortController>();
// A system file picker can hide the whole page. Only live video owns background cleanup.
function identity() {
  return [session.masterDataSessionKey.value, session.accountSetId.value] as const;
}
let waitingForFile: ReturnType<typeof identity> | undefined;

// A discarded tab cannot recover the file. Keep only a short-lived timestamp, never the QR or photo.
const pendingKey = "erp.mobile.scan.pending";
function markPicker(open:boolean) {
  try {
    if (open) sessionStorage.setItem(pendingKey, String(Date.now()));
    else sessionStorage.removeItem(pendingKey);
  } catch { /* Storage is optional in private browsing. */ }
}
onMounted(() => {
  if (props.active === false) return;
  let started: number;
  try { started = Number(sessionStorage.getItem(pendingKey)); }
  catch { return; }
  if (!started) return;
  markPicker(false);
  const age = Date.now() - started;
  if (age >= 0 && age < 120000) emit("notice", "拍照期间页面已重新加载，请重新点击扫一扫拍照");
});

function stopLive() {
  if (owner.value && !processing.value && !fallback.value) stop();
}

function stop() {
  owner.value?.abort();
  owner.value = undefined;
  if (waitingForFile) markPicker(false);
  waitingForFile = undefined;
  processing.value = fallback.value = false;
}
function cancel() {
  if (!owner.value && !waitingForFile) return;
  stop();
  emit("notice", "已取消扫码");
}
const dismiss = dialogDismiss(cancel);
// A retained business tab can outlive its scan. A system camera handoff cannot invalidate it.
watch(() => props.active, active => {
  if (active === false) stop();
}, {flush:"sync"});
watch([scope, () => props.disabled], () => {
  if (props.disabled && fallback.value) stop();
  else stopLive();
}, {flush:"sync"});
watch(dialog, (panel, _, cleanup) => {
  if (!panel) return;
  try { cleanup(showLayer(panel, cancel)); }
  catch {
    if (processing.value) return emit("notice", "正在识别二维码…");
    stop();
    emit("notice", "无法打开扫码窗口，请重试");
  }
}, {flush:"post"});

function start([user, account] = identity()) {
  stop();
  emit("notice", "");
  const current = owner.value = new AbortController();

  function found(text: string) {
    if (current.signal.aborted) return;
    stop();
    if (user !== session.masterDataSessionKey.value || account !== session.accountSetId.value) {
      return emit("notice", "登录或账套已切换，请重新扫码");
    }
    const message = routeMobileQr(text, rights.value, {
      routing:props.products && !props.disabled ? code=>emit("routing",code) : undefined,
      receive(ticket) {
        if (props.disabled) return emit("notice", "当前无法签收，请稍后重新扫码");
        emit("notice", "");
        emit("receive", ticket);
      }
    });
    if (message) emit("notice", message);
  }
  return { current, found };
}
function photograph() {
  if (props.active === false || props.disabled) return;
  stop();
  emit("notice", "");
  waitingForFile = identity();
  markPicker(true);
  try {
    if (!camera.value) throw new Error();
    camera.value.value = "";
    camera.value.click();
  } catch {
    stop();
    emit("notice", "无法打开系统相机，请检查浏览器拍照权限");
  }
}
async function selected(event?: Event) {
  const input = camera.value;
  if (!input || (event && event.currentTarget !== input)) return;
  const file = input.files?.[0];
  input.value = "";
  if (!waitingForFile) return;
  if (!file) return cancel();
  const {current, found} = start(waitingForFile);
  processing.value = true;
  try {
    const result = await createScanner(current.signal).photo(file);
    if (current.signal.aborted) return;
    if (result) return found(result);
    emit("notice", "未在照片中识别到清晰二维码，请靠近对焦后重拍");
  } catch {
    if (!current.signal.aborted) emit("notice", "二维码识别出错，请重新拍照或更换浏览器重试");
  } finally {
    if (owner.value === current) stop();
  }
}
function open() {
  if (props.active === false || props.disabled) return;
  if (!canStream()) return photograph();
  const {current, found} = start();
  function unavailable() {
    if (current.signal.aborted) return;
    current.abort();
    fallback.value = true;
  }
  void nextTick(() => {
    const target = preview.value;
    if (!target || current.signal.aborted) return;
    try { void createScanner(current.signal).live(target, found, unavailable).catch(unavailable); }
    catch { unavailable(); }
  });
}
function hide() {
  if (document.hidden) stopLive();
}
document.addEventListener("visibilitychange", hide);
window.addEventListener("pagehide", stopLive);
onBeforeUnmount(() => {
  document.removeEventListener("visibilitychange", hide);
  window.removeEventListener("pagehide", stopLive);
  stop();
});
</script>

<template>
  <button type="button" class="qr-scan" :class="{compact}" :disabled="!active || disabled" @click="open">
    <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.8"
      stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M3 8V4a1 1 0 0 1 1-1h4m8 0h4a1 1 0 0 1 1 1v4M3 16v4a1 1 0 0 0 1 1h4m8 0h4a1 1 0 0 0 1-1v-4M2 12h20M8 7v1m4-1v1m4-1v1M8 16v1m4-1v1m4-1v1"/>
    </svg>扫一扫
  </button>
  <input v-if="active" ref="camera" class="qr-file" tabindex="-1" aria-hidden="true" type="file" accept="image/*" capture="environment"
    @change="selected" @cancel="waitingForFile && $event.currentTarget === camera && cancel()">
  <Teleport to="body">
    <dialog v-if="owner" ref="dialog" role="dialog" aria-modal="true" aria-label="扫一扫"
      class="qr-panel" @cancel.prevent @pointerdown.capture="dismiss.pointerdown" @pointercancel="dismiss.pointercancel" @click="dismiss.click">
      <ModalClose @close="cancel" />
      <h2>扫一扫</h2>
      <p v-if="processing" role="status">正在识别二维码…</p>
      <template v-else>
        <p v-if="fallback" role="status">摄像头不可用，请拍照识码或在签收页输入跟车码。</p>
        <template v-else>
          <video ref="preview" playsinline muted autoplay></video>
          <p>将完整二维码放入取景框内</p>
        </template>
        <button type="button" class="qr-scan" :disabled="props.disabled" @click="photograph">拍照识码</button>
      </template>
    </dialog>
  </Teleport>
</template>

<style scoped>
input.qr-file {
  position:fixed; top:0; left:0; width:1px; height:1px; min-height:0; padding:0; border:0;
  opacity:0; pointer-events:none;
}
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
