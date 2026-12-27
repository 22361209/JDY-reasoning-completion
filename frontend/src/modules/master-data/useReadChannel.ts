import { onScopeDispose, ref } from "vue";

// A cancelled request may still resolve, even after a new dialog has opened.
export function useReadChannel(timeoutMs?: number) {
  const loading = ref(false);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let current: AbortController | undefined;
  function cancel() {
    clearTimeout(timer);
    const previous = current;
    current = undefined;
    loading.value = false;
    previous?.abort();
  }
  onScopeDispose(cancel);

  async function run<T>(load: (signal: AbortSignal) => Promise<T>, apply: (value: T) => void, fail: (error: unknown) => void) {
    cancel();
    const request = new AbortController();
    current = request;
    loading.value = true;
    if (timeoutMs) timer = setTimeout(() => {
      if (current !== request) return;
      cancel();
      fail(new Error("读取超时，请重试。"));
    }, timeoutMs);
    try {
      const data = await load(request.signal);
      if (current === request) apply(data);
    } catch (error) {
      if (current === request) fail(error);
    } finally {
      if (current === request) {
        clearTimeout(timer);
        current = undefined;
        loading.value = false;
      }
    }
  }
  return { loading, run, cancel };
}
