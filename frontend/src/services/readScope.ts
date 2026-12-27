/** One replaceable read per owner. Writes never share this signal or deadline. */
export function readScope() {
  let active: AbortController | undefined;
  function cancel() {
    const pending = active;
    active = undefined;
    pending?.abort();
  }
  async function run<T>(read: (signal: AbortSignal) => Promise<T>): Promise<T | undefined> {
    cancel();
    const controller = new AbortController();
    active = controller;
    const { signal } = controller;
    const timer = setTimeout(() => controller.abort(), 15_000);
    try {
      const stopped = new Promise<undefined>(resolve =>
        signal.addEventListener("abort", () => resolve(undefined), { once:true }));
      const result = await Promise.race([read(signal), stopped]);
      return active === controller && !signal.aborted ? result : undefined;
    } finally {
      clearTimeout(timer);
      if (active === controller) active = undefined;
    }
  }
  return { run, cancel };
}
