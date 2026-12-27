// Bound the entire read, including body parsing. Never apply this deadline to a write.
export async function readWithin<T>(read: (signal: AbortSignal) => Promise<T>, parent?: AbortSignal): Promise<T> {
  parent?.throwIfAborted();
  const request = new AbortController();
  const cancel = () => request.abort(parent?.reason);
  parent?.addEventListener("abort", cancel, { once: true });
  const timer = setTimeout(() => request.abort(new Error("读取超时，请刷新重试。")), 15_000);
  try {
    const stopped = new Promise<never>((_, reject) => {
      request.signal.addEventListener("abort", () => reject(request.signal.reason), { once: true });
    });
    return await Promise.race([read(request.signal), stopped]);
  } finally {
    clearTimeout(timer);
    parent?.removeEventListener("abort", cancel);
    request.abort();
  }
}
