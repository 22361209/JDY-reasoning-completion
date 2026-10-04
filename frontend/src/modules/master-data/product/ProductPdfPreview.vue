<template>
  <section class="product-pdf-preview" data-testid="product-pdf-preview" :data-state="state" :aria-busy="state === 'loading' || state === 'rendering'">
    <div v-if="pageCount" class="product-pdf-toolbar">
      <button type="button" data-testid="product-pdf-previous" :disabled="state !== 'ready' || pageNumber <= 1" @click="changePage(-1)">上一页</button>
      <span data-testid="product-pdf-page" aria-live="polite">第 {{ pageNumber }} / {{ pageCount }} 页</span>
      <button type="button" data-testid="product-pdf-next" :disabled="state !== 'ready' || pageNumber >= pageCount" @click="changePage(1)">下一页</button>
    </div>
    <p v-if="state === 'loading' || state === 'rendering'" data-testid="product-pdf-loading" role="status">正在绘制图纸…</p>
    <p v-if="state === 'error'" class="product-pdf-error" data-testid="product-pdf-error" role="alert">{{ errorMessage }}</p>
    <div ref="canvasContainer" class="product-pdf-page-surface">
      <canvas ref="canvas" v-show="state === 'ready'" data-testid="product-pdf-canvas" :data-page="renderedPage" :aria-label="`${file.name}，第${renderedPage}页`" role="img" />
    </div>
    <span v-if="state === 'ready'" class="product-pdf-ready" data-testid="product-pdf-ready" role="status">图纸已显示</span>
  </section>
</template>

<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, watch } from "vue";
import { AnnotationMode, getDocument, GlobalWorkerOptions, type PDFDocumentLoadingTask, type PDFDocumentProxy, type RenderTask } from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.mjs?url";
import { productAttachmentBlob, validateProductAttachment, type ProductAttachmentFile } from "./attachments";

const props = defineProps<{ file: ProductAttachmentFile }>();
const canvas = ref<HTMLCanvasElement | null>(null);
const canvasContainer = ref<HTMLElement | null>(null);
const state = ref<"loading" | "rendering" | "ready" | "error">("loading");
const pageNumber = ref(1);
const pageCount = ref(0);
const renderedPage = ref(0);
const errorMessage = ref("");
const maxCanvasSide = 4096;
const maxCanvasPixels = 8_000_000;
const operationTimeoutMs = 20_000;
let epoch = 0;
let renderSequence = 0;
let loadingTask: PDFDocumentLoadingTask | null = null;
let document: PDFDocumentProxy | null = null;
let renderTask: RenderTask | null = null;
let timeout: ReturnType<typeof setTimeout> | undefined;
let disposal: Promise<void> = Promise.resolve();

GlobalWorkerOptions.workerSrc = workerUrl;

function stopPreview() {
  epoch += 1;
  renderSequence += 1;
  clearTimeout(timeout);
  timeout = undefined;
  const previousRender = renderTask;
  previousRender?.cancel();
  renderTask = null;
  const previous = loadingTask;
  loadingTask = null;
  document = null;
  disposal = Promise.all([
    disposal,
    previous?.destroy().catch(() => {}),
    previousRender?.promise.catch(() => {})
  ]).then(() => {});
  if (canvas.value) {
    canvas.value.width = 1;
    canvas.value.height = 1;
  }
  renderedPage.value = 0;
  return disposal;
}

function failPreview(expectedEpoch: number, message = "图纸预览失败，请下载原文件查看。") {
  if (expectedEpoch !== epoch) return;
  stopPreview();
  errorMessage.value = message;
  state.value = "error";
}

function startDeadline(expectedEpoch: number) {
  clearTimeout(timeout);
  timeout = setTimeout(() => failPreview(expectedEpoch, "图纸绘制超时，请下载原文件查看。"), operationTimeoutMs);
}

async function renderPage(number: number, expectedEpoch: number) {
  const currentDocument = document;
  if (!currentDocument || expectedEpoch !== epoch) return;
  const sequence = ++renderSequence;
  const previous = renderTask;
  renderTask = null;
  previous?.cancel();
  if (previous) await previous.promise.catch(() => {});
  if (expectedEpoch !== epoch || sequence !== renderSequence) return;
  state.value = "rendering";
  renderedPage.value = 0;
  pageNumber.value = number;
  try {
    const page = await currentDocument.getPage(number);
    if (expectedEpoch !== epoch || sequence !== renderSequence) return;
    await nextTick();
    if (expectedEpoch !== epoch || sequence !== renderSequence) return;
    const target = canvas.value;
    if (!target) throw new Error("PDF canvas unavailable");
    const original = page.getViewport({ scale: 1 });
    if (![original.width, original.height].every(value => Number.isFinite(value) && value > 0)) {
      throw new Error("PDF page dimensions invalid");
    }
    const width = Math.max(1, Math.min(1200, canvasContainer.value?.clientWidth || 960));
    const density = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
    const scale = Math.min(width * density / original.width,
      maxCanvasSide / original.width, maxCanvasSide / original.height,
      Math.sqrt(maxCanvasPixels / (original.width * original.height)));
    if (!Number.isFinite(scale) || scale <= 0) throw new Error("PDF page scale invalid");
    const viewport = page.getViewport({ scale });
    target.width = Math.max(1, Math.floor(viewport.width));
    target.height = Math.max(1, Math.floor(viewport.height));
    if (target.width > maxCanvasSide || target.height > maxCanvasSide || target.width * target.height > maxCanvasPixels) {
      throw new Error("PDF canvas dimensions exceeded");
    }
    target.style.width = `${target.width / density}px`;
    // Only page pixels are displayed. Never build document HTML, annotations,
    // interactive forms, links, or scripting layers from the uploaded PDF.
    const rendering = page.render({ canvas: target, viewport, annotationMode: AnnotationMode.DISABLE, background: "rgb(255,255,255)" });
    renderTask = rendering;
    await rendering.promise;
    if (expectedEpoch !== epoch || sequence !== renderSequence) return;
    renderTask = null;
    page.cleanup();
    clearTimeout(timeout);
    timeout = undefined;
    renderedPage.value = number;
    state.value = "ready";
  } catch {
    if (sequence === renderSequence) failPreview(expectedEpoch);
  }
}

async function loadFile() {
  const disposed = stopPreview();
  const expectedEpoch = epoch;
  state.value = "loading";
  errorMessage.value = "";
  pageNumber.value = 1;
  pageCount.value = 0;
  startDeadline(expectedEpoch);
  try {
    await disposed;
    if (expectedEpoch !== epoch) return;
    const verified = validateProductAttachment(props.file, "drawing");
    const data = new Uint8Array(await productAttachmentBlob(verified).arrayBuffer());
    if (expectedEpoch !== epoch) return;
    const assetRoot = new URL(`${import.meta.env.BASE_URL}pdfjs/`, window.location.href);
    const task = getDocument({
      data,
      cMapUrl: new URL("cmaps/", assetRoot).href,
      cMapPacked: true,
      standardFontDataUrl: new URL("standard_fonts/", assetRoot).href,
      iccUrl: new URL("iccs/", assetRoot).href,
      wasmUrl: new URL("wasm/", assetRoot).href,
      useWorkerFetch: true,
      // Pinned PDF.js 6 has removed the eval option/code path. Scripting is a
      // separate viewer layer, which this pixels-only component never imports.
      enableXfa: false,
      stopAtErrors: true,
      canvasMaxAreaInBytes: maxCanvasPixels * 4
    });
    loadingTask = task;
    task.onPassword = () => failPreview(expectedEpoch, "该PDF需要密码，暂不支持在线预览。请下载原文件查看。");
    const loaded = await task.promise;
    if (expectedEpoch !== epoch) return;
    if (!Number.isSafeInteger(loaded.numPages) || loaded.numPages < 1) throw new Error("PDF has no pages");
    document = loaded;
    pageCount.value = loaded.numPages;
    await renderPage(1, expectedEpoch);
  } catch {
    failPreview(expectedEpoch);
  }
}

function changePage(offset: number) {
  const nextPage = pageNumber.value + offset;
  if (state.value !== "ready" || !document || nextPage < 1 || nextPage > pageCount.value) return;
  state.value = "rendering";
  startDeadline(epoch);
  void renderPage(nextPage, epoch);
}

watch(() => props.file, loadFile, { immediate: true });
onBeforeUnmount(() => { void stopPreview(); });
</script>
