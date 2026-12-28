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
  // Some WebViews advertise BarcodeDetector but never resolve detection.
  async function deadline<T>(job: Promise<T>, ms: number) {
    let timeout: number | undefined;
    let cancel: () => void = () => {};
    try {
      const limit = new Promise<never>((_, reject) => {
        cancel = () => reject(signal.reason);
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
  let photoUrl = "";
  let timer: number | undefined;

  function releasePhoto() {
    if (photoUrl) URL.revokeObjectURL(photoUrl);
    photoUrl = "";
  }
  signal.addEventListener("abort", () => {
    clearTimeout(timer);
    stream?.getTracks().forEach(track => track.stop());
    if (video) video.srcObject = null;
    worker?.terminate();
    releasePhoto();
    canvas.width = canvas.height = 0;
  }, {once:true});

  async function offline(image: ImageData) {
    // Keep perspective sampling and error correction off the UI thread.
    const decoder = worker ??= new Worker(new URL("./qrWorker.ts", import.meta.url), {type:"module"});
    return deadline(new Promise<string | null>((resolve, reject) => {
      decoder.onmessage = event => resolve(event.data);
      decoder.onerror = reject;
      decoder.postMessage(image, [image.data.buffer]);
    }), 5000);
  }

  async function frame(source: HTMLVideoElement | HTMLImageElement, width: number, height: number, crop = 1) {
    signal.throwIfAborted();
    if (!context || !width || !height) return null;
    const limit = source === video ? 800 : 1280;
    const scale = Math.min(1, limit / Math.max(width, height));
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    context.filter = crop < 1 ? "contrast(145%)" : "none";
    context.drawImage(source, width*(1-crop)/2, height*(1-crop)/2, width*crop, height*crop,
      0, 0, canvas.width, canvas.height);
    if (detector) {
      try {
        const match = (await deadline(detector.detect(canvas), 800))[0];
        if (match?.rawValue) return match.rawValue;
      } catch { detector = undefined; }
    }
    signal.throwIfAborted();
    return offline(context.getImageData(0, 0, canvas.width, canvas.height));
  }

  async function photo(file: File) {
    const image = new Image();
    try {
      photoUrl = URL.createObjectURL(file);
      image.src = photoUrl;
      await deadline(image.decode(), 10000);
      signal.throwIfAborted();
      detector = await deadline(nativeDetector(), 600).catch(() => undefined);
      return await frame(image, image.naturalWidth, image.naturalHeight)
        || await frame(image, image.naturalWidth, image.naturalHeight, 0.65);
    } finally {
      releasePhoto();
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
    signal.throwIfAborted();
    detector = await deadline(nativeDetector(), 600).catch(() => undefined);
    async function sample() {
      try {
        const result = await frame(target, target.videoWidth, target.videoHeight);
        if (signal.aborted) return;
        if (result) found(result);
        else timer = window.setTimeout(sample, 200);
      } catch { if (!signal.aborted) fail(); }
    }
    if (!signal.aborted) void sample();
  }
  return {photo, live};
}
