import { captureOutputSession, triggerBrowserPrint } from "../../services/outputPipeline.ts"
const stylesheet = new URL("./printRenderer.css?no-inline", import.meta.url).href;
const active = new WeakSet<HTMLElement>();

export function printSheets(host: HTMLElement, done: (failed:boolean,reason?:string) => void, paper?:{width:number;height:number;title:string;marginMm?:number;onPrint?:()=>void}) {
  if (active.has(host)) return () => {};
  active.add(host);
  const {current,onSwitch} = captureOutputSession();
  if (!current()) {
    active.delete(host);
    done(true);
    return () => {};
  }
  const frame = document.createElement("iframe");
  const abort = new AbortController();
  const {signal} = abort;
  const timeout = window.setTimeout(() => dispose(true), 120_000);
  function dispose(failed:boolean,reason?:string) {
    if (signal.aborted) return;
    window.clearTimeout(timeout);
    stop();
    abort.abort();
    active.delete(host);
    frame.remove();
    done(failed,reason);
  }
  const cancel = () => dispose(true);
  const stop = onSwitch(cancel);
  async function run() {
    try {
      frame.title = "打印单据";
      frame.style.cssText = "position:fixed;width:0;height:0;border:0;visibility:hidden";
      document.body.append(frame);
      const target = frame.contentWindow!;
      const doc = target.document;
      if(paper) {
        const {width,height}=paper;
        if(![width,height].every(n=>Number.isFinite(n)&&n>=60&&n<=500&&Math.round(n*100)/100===n)) throw new Error();
        const margin=paper.marginMm??0;
        if(!Number.isFinite(margin)||margin<0||margin>25)throw new Error();
        const rule=doc.createElement("style");
        rule.textContent="@page { size: "+width+"mm "+height+"mm; margin: "+(margin?margin+"mm":"0")+"; }";
        doc.head.append(rule);
      }
      const link = doc.createElement("link");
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
      if(paper) {
        for(const sheet of doc.querySelectorAll<HTMLElement>(".mm-paper .erp-sheet")) {
          const footer=sheet.querySelector("footer");
          if((footer && footer.scrollWidth>footer.clientWidth+1) || sheet.scrollHeight>sheet.clientHeight+1 || sheet.querySelector("table")!.getBoundingClientRect().right>sheet.getBoundingClientRect().right+1)
            throw new Error("打印版面溢出");
        }
      }
      target.focus();
      if (!signal.aborted) {
        const printed = await triggerBrowserPrint({target, signal, title:paper?.title ?? "打印单据", current});
        if (printed && !signal.aborted && current()) paper?.onPrint?.();
        dispose(!printed);
      }
    } catch(e) { dispose(true,e instanceof Error && e.message==="打印版面溢出"?e.message:undefined); }
  }
  void run();
  return cancel;
}
