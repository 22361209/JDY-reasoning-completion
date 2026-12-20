import { computed, createApp, onBeforeUnmount, watch } from "vue";
import type { DeliveryEntryPolicy } from "../../app/deliveryEntryPolicy";
import type { DocumentDetail } from "../../services/documentApi";
import { useSessionStore } from "../../stores/session";
import SourceTraceWindow from "./SourceTraceWindow.vue";

// Use the opener's Vue runtime. No document data, IDs or credentials travel through a URL or storage.
export function useSourceTraceWindows(context: () => string) {
  const session = useSessionStore();
  const active = new Set<() => void>();
  const closeAll = () => active.forEach(close => close());
  watch(context, closeAll, { flush: "sync" });
  window.addEventListener("pagehide", closeAll);
  onBeforeUnmount(() => {
    window.removeEventListener("pagehide", closeAll);
    closeAll();
  });

  return (page: string, title: string, detail: DocumentDetail, sourceLineNo: number | null, policy?: DeliveryEntryPolicy) => {
    if (policy?.accessible === false || !session.masterDataSessionKey.value) return false;
    const child = window.open("", "_blank");
    if (!child) return false;
    child.opener = null;
    const doc = child.document;
    doc.documentElement.lang = "zh-CN";
    doc.title = `${title} ${detail.document.billNo}`;
    const revealLine = () => doc.querySelector(".source-highlight")?.scrollIntoView({ block: "center", inline: "nearest" });
    for (const style of document.querySelectorAll("style, link[rel=stylesheet]")) {
      const copy = style.cloneNode(true);
      if (style.tagName === "LINK") copy.addEventListener("load", revealLine, { once: true });
      doc.head.appendChild(copy);
    }
    const app = createApp(SourceTraceWindow, {
      title, detail, sourceLineNo, policy,
      tenantName: session.tenantName.value,
      accountSetCode: session.accountSetCode.value
    });
    app.provide("erp-table-document", doc);
    app.provide("erp-table-layout-page", computed(() => page));
    const dispose = () => {
      if (!active.delete(close)) return;
      child.removeEventListener("pagehide", dispose);
      app.unmount();
    };
    const close = () => {
      dispose();
      if (!child.closed) child.close();
    };
    child.addEventListener("pagehide", dispose, { once: true });
    active.add(close);
    const root = doc.createElement("div");
    doc.body.appendChild(root);
    try {
      app.mount(root);
      child.requestAnimationFrame(revealLine);
    } catch (error) {
      close();
      throw error;
    }
    return true;
  };
}
