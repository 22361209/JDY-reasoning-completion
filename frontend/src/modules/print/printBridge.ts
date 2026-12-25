const stylesheet = new URL("./printRenderer.css?no-inline", import.meta.url).href;

export function printSheets(host: HTMLElement, done: (failed:boolean) => void) {
  const frame = document.createElement("iframe");
  frame.title = "打印单据";
  frame.style.cssText = "position:fixed;width:0;height:0;border:0;visibility:hidden";
  document.body.append(frame);
  const target = frame.contentWindow!;
  const doc = target.document;
  const link = doc.createElement("link");
  const abort = new AbortController();
  const {signal} = abort;
  function dispose(failed = false) {
    if (signal.aborted) return;
    abort.abort();
    frame.remove();
    done(failed);
  }
  target.addEventListener("afterprint", () => dispose(), {signal});
  window.addEventListener("pagehide", () => dispose(), {signal});
  link.rel = "stylesheet";
  link.href = stylesheet;
  link.addEventListener("error", () => dispose(true), {signal});
  link.addEventListener("load", async () => {
    await doc.fonts.ready;
    if (!signal.aborted) {
      try { target.print(); } catch { dispose(true); }
    }
  }, {signal});
  host.querySelectorAll(".erp-paper").forEach(sheet => doc.body.append(sheet.cloneNode(true)));
  doc.head.append(link);
  return dispose;
}
