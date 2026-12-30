interface Detector {
  detect(image: HTMLCanvasElement): Promise<{rawValue: string}[]>;
}
type DetectorConstructor = {
  new(options: {formats: string[]}): Detector;
  getSupportedFormats?(): Promise<string[]>;
};

export function canStream() {
  return window.isSecureContext && typeof navigator.mediaDevices?.getUserMedia === "function";
}

async function nativeDetector() {
  const Detector = (window as Window & {BarcodeDetector?: DetectorConstructor}).BarcodeDetector;
  if (!Detector || (Detector.getSupportedFormats && !(await Detector.getSupportedFormats()).includes("qr_code"))) return;
  return new Detector({formats:["qr_code"]});
}

export function createScanner(signal: AbortSignal) {
  function checkActive() {
    if (signal.aborted) throw signal.reason ?? new DOMException("已取消扫码", "AbortError");
  }

  // Some WebViews advertise BarcodeDetector but never resolve detection.
  async function deadline<T>(job: Promise<T>, ms: number) {
    let timeout: number | undefined;
    let cancel: () => void = () => {};
    try {
      const limit = new Promise<never>((_, reject) => {
        cancel = () => reject(signal.reason ?? new DOMException("已取消扫码", "AbortError"));
        if (signal.aborted) return cancel();
        signal.addEventListener("abort", cancel, {once:true});
        timeout = window.setTimeout(() => reject(new Error("识别超时")), ms);
      });
      return await Promise.race([job, limit]);
    } finally {
      clearTimeout(timeout);
      signal.removeEventListener("abort", cancel);
    }
  }

  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d", {willReadFrequently:true});
  let detector: Detector | undefined;
  let worker: Worker | undefined;
  let stream: MediaStream | undefined;
  let video: HTMLVideoElement | undefined;
  let workerFailed = false;
  let timer: number | undefined;

  signal.addEventListener("abort", () => {
    clearTimeout(timer);
    stream?.getTracks().forEach(track => track.stop());
    if (video) video.srcObject = null;
    worker?.terminate();
    canvas.width = canvas.height = 0;
  }, {once:true});

  async function offline(context: CanvasRenderingContext2D) {
    function pixels() {
      return context.getImageData(0, 0, canvas.width, canvas.height);
    }
    if (!workerFailed) {
      try {
        const decoder = worker ??= new Worker(new URL("./qrWorker.ts", import.meta.url), {type:"module"});
        const image = pixels();
        return await deadline(new Promise<string | null>((resolve, reject) => {
          decoder.onmessage = event => resolve(event.data);
          decoder.onerror = decoder.onmessageerror = reject;
          decoder.postMessage(image, [image.data.buffer]);
        }), 5000);
      } catch {
        checkActive();
        worker?.terminate();
        worker = undefined;
        workerFailed = true;
      }
    }
    // Transfer detaches the original buffer. Yield and read this same frame again.
    const { decodeQr } = await deadline(import("./qrDecoderCore.ts"), 5000);
    await new Promise(resolve => window.setTimeout(resolve, 0));
    checkActive();
    return decodeQr(pixels());
  }

  async function frame(source: CanvasImageSource, width: number, height: number, limit: number, crop = 1) {
    checkActive();
    if (!context) throw new Error("无法读取照片像素");
    if (!width || !height) return null;
    const w = width * crop, h = height * crop;
    const scale = Math.min(1, limit / Math.max(w, h));
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(h * scale);
    // The smallest full frame smooths screen moiré when native detection is unavailable.
    if (limit === 600) {
      context.imageSmoothingEnabled = true;
      context.imageSmoothingQuality = "high";
    }
    context.drawImage(source, (width-w)/2, (height-h)/2, w, h, 0, 0, canvas.width, canvas.height);
    if (detector) {
      try {
        const match = (await deadline(detector.detect(canvas), 3000))[0];
        if (match?.rawValue) return match.rawValue;
      } catch { detector = undefined; }
    }
    checkActive();
    return offline(context);
  }

  async function scanPhoto(source: CanvasImageSource, width: number, height: number) {
    detector = await deadline(nativeDetector(), 3000).catch(() => undefined);
    let failure: unknown;
    for (const [limit, crop] of [[1600, 1], [960, 1], [600, 1], [1280, 0.65], [1280, 0.4]]) {
      try {
        const value = await frame(source, width, height, limit, crop);
        if (value) return value;
      } catch (error) {
        checkActive();
        failure = error;
      }
    }
    if (failure) throw failure;
    return null;
  }

  async function photo(file: File) {
    checkActive();
    if (typeof createImageBitmap === "function") {
      const pending = Promise.resolve().then(() => createImageBitmap(file));
      const bitmap = await deadline(pending, 10000).catch(() => {
        // The browser may finish decoding after cancellation or timeout.
        void pending.then(late => late.close(), () => {});
        checkActive();
      });
      if (bitmap) {
        try {
          return await scanPhoto(bitmap, bitmap.width, bitmap.height);
        } finally {
          bitmap.close();
        }
      }
    }
    const image = new Image();
    const url = /* image-preview */ URL.createObjectURL(file);
    try {
      image.src = url;
      await deadline(image.decode(), 10000);
      return await scanPhoto(image, image.naturalWidth, image.naturalHeight);
    } finally {
      URL.revokeObjectURL(url);
      image.removeAttribute("src");
    }
  }

  async function live(target: HTMLVideoElement, found: (value:string) => void, fail: () => void) {
    const media = await navigator.mediaDevices.getUserMedia({
      audio:false, video:{facingMode:{ideal:"environment"}, width:{ideal:1280}, height:{ideal:720}}
    });
    // The permission prompt may resolve after the user has dismissed the dialog.
    if (signal.aborted) {
      media.getTracks().forEach(track => track.stop());
      return;
    }
    stream = media;
    video = target;
    stream.getVideoTracks()[0]?.addEventListener("ended", fail, {signal});
    target.srcObject = media;
    await deadline(target.play(), 5000);
    checkActive();
    detector = await deadline(nativeDetector(), 3000).catch(() => undefined);
    async function sample() {
      try {
        const result = await frame(target, target.videoWidth, target.videoHeight, 800);
        if (signal.aborted) return;
        if (result) found(result);
        else timer = window.setTimeout(sample, 200);
      } catch { if (!signal.aborted) fail(); }
    }
    if (!signal.aborted) void sample();
  }
  return {photo, live};
}
