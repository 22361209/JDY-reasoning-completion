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
  try {
    await new Promise<void>(resolve=>{
      const timer=setTimeout(resolve,120);
      controller.signal.addEventListener("abort",()=>{clearTimeout(timer);resolve();},{once:true});
    });
    if (controller.signal.aborted) return;
    const result=await query(controller.signal);
    if (requests.get(owner)===controller) return result;
  } catch (error) {
    if (!controller.signal.aborted) throw error;
  } finally {
    if (requests.get(owner)===controller) requests.delete(owner);
  }
}
