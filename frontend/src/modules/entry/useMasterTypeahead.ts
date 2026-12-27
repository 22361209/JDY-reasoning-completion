const requests=new Map<object,AbortController>();
export function cancelSearch(owner?:object) {
  for (const [key,c] of requests) if (!owner || owner===key) {
    c.abort();
    requests.delete(key);
  }
}

export async function masterSearch<T>(owner:object, query:(signal:AbortSignal)=>Promise<T>) {
  cancelSearch(owner);
  const controller=new AbortController();
  requests.set(owner,controller);
  const timeout = setTimeout(() => controller.abort(), 15_000);
  try {
    await new Promise<void>(resolve=>{
      const timer=setTimeout(resolve,120);
      controller.signal.addEventListener("abort",()=>{clearTimeout(timer);resolve();},{once:true});
    });
    if (controller.signal.aborted) return;
    const result=await query(controller.signal);
    if (!controller.signal.aborted && requests.get(owner)===controller) return result;
  } catch (error) {
    if (!controller.signal.aborted) throw error;
  } finally {
    clearTimeout(timeout);
    if (requests.get(owner)===controller) requests.delete(owner);
  }
}

// One independent read per picker. Bound both the fetch and response decoding,
// even if a transport ignores abort or turns it into a normal failure result.
export function createCandidateRead(loading: { value: boolean }) {
  let active: AbortController | undefined;

  function cancel() {
    const previous = active;
    active = undefined;
    previous?.abort();
    loading.value = false;
  }

  async function run<T>(read: (signal: AbortSignal) => Promise<T>, apply: (value: T) => void,
                        fail: (timedOut: boolean) => void) {
    cancel();
    const controller = new AbortController();
    const { signal } = controller;
    active = controller;
    loading.value = true;
    const timer = setTimeout(() => controller.abort(), 15_000);
    try {
      const aborted = new Promise<never>((_, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      });
      const result = await Promise.race([aborted, read(signal)]);
      if (active === controller && !signal.aborted) apply(result);
    } catch {
      if (active === controller) fail(signal.aborted);
    } finally {
      clearTimeout(timer);
      if (active === controller) {
        active = undefined;
        loading.value = false;
      }
    }
  }

  return { run, cancel };
}
