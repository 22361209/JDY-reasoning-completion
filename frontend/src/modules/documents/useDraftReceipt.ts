import { appFeedback } from "../../components/ui/useAppFeedback.ts";
import { provide, ref, shallowRef, type InjectionKey, type Ref } from "vue";
import type { DocumentDetail } from "../../services/documentApi";

export const retryDraftKey: InjectionKey<Ref<(() => Promise<boolean>) | null>> = Symbol("retryDraft");

export function useDraftReceipt(message: Ref<string>) {
  const writing = ref(false);
  const needsDetail = ref(false);
  const retry = shallowRef<(() => Promise<boolean>) | null>(null);
  provide(retryDraftKey, retry);
  const validation = ref(0);
  provide("document-validation", validation);
  function fail(reason: string) {
    message.value = reason;
    validation.value++;
  }

  // Keep the lock until the mutation and its authoritative detail refresh both settle.
  async function runLifecycle(action: () => Promise<void>) {
    if (writing.value) return;
    writing.value = true;
    try {
      await action();
    } finally {
      writing.value = false;
    }
  }

  async function refresh(
    billNo: string,
    current: () => boolean,
    contents: () => string,
    fetchDetail: () => Promise<{ ok: boolean; data?: DocumentDetail; message: string }>,
    apply: (detail: DocumentDetail) => void,
    success: string,
    loadFailure?: string
  ) {
    const saved = contents();
    async function load(): Promise<boolean> {
      if (!current()) return false;
      if (saved !== contents() && !await appFeedback.confirm({ title: "确认操作", message: "重新加载将覆盖后续修改，是否继续？", danger: true })) return false;
      if (!current()) return false;
      const before = contents();
      retry.value = null;
      const result = await fetchDetail();
      if (!current()) return false;
      if (!result.ok || result.data?.document.billNo !== billNo || before !== contents()) {
        message.value = loadFailure ? loadFailure + result.message : needsDetail.value
          ? `操作已完成，但详情刷新失败。请重试加载详情后再操作。${result.message}`
          : `单据已保存（单号 ${billNo}），但加载完整详情失败。已保留当前内容。${result.message}`;
        retry.value = async () => {
          if (writing.value) return false;
          writing.value = true;
          try {
            return await load();
          } finally {
            writing.value = false;
          }
        };
        return false;
      }
      apply(result.data);
      message.value = success;
      return true;
    }
    return load();
  }
  return {
    writing, needsDetail, retry, refresh, runLifecycle, fail,
    get blocked() { return writing.value || needsDetail.value; }
  };
}
