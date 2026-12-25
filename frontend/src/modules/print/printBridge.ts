const stylesheet = new URL("./printRenderer.css?no-inline", import.meta.url).href;
const active = new WeakSet<HTMLElement>();

export function printSheets(host: HTMLElement, done: (failed:boolean) => void) {
  if (active.has(host)) return () => {};
  active.add(host);
  const frame = document.createElement("iframe");
  const abort = new AbortController();
  const {signal} = abort;
  const timeout = window.setTimeout(() => dispose(true), 120_000);
  function dispose(failed:boolean) {
    if (signal.aborted) return;
    window.clearTimeout(timeout);
    abort.abort();
    active.delete(host);
    frame.remove();
    done(failed);
  }
  const cancel = () => dispose(true);
  async function run() {
    try {
      frame.title = "打印单据";
      frame.style.cssText = "position:fixed;width:0;height:0;border:0;visibility:hidden";
      document.body.append(frame);
      const target = frame.contentWindow!;
      const doc = target.document;
      const link = doc.createElement("link");
      target.addEventListener("afterprint", () => dispose(false), {signal});
      window.addEventListener("pagehide", cancel, {signal});
      link.rel = "stylesheet";
      link.href = stylesheet;
      host.querySelectorAll(".erp-paper").forEach(sheet => doc.body.append(sheet.cloneNode(true)));
      await new Promise<void>((resolve,reject) => {
        link.addEventListener("load", () => resolve(), {signal});
        link.addEventListener("error", reject, {signal});
        signal.addEventListener("abort", () => reject(), {once:true});
        doc.head.append(link);
      });
      await doc.fonts.ready;
      if (signal.aborted) return;
      target.focus();
      if (!signal.aborted) target.print();
    } catch { cancel(); }
  }
  void run();
  return cancel;
}
