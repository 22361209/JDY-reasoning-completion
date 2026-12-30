import { computed, onBeforeUnmount, onDeactivated, shallowReactive, watch } from "vue"
import { useSessionStore } from "../stores/session.ts"
import { useTabStore } from "../stores/tabs.ts"

export function useOutputTask() {
  const session = useSessionStore()
  const { activeTabId } = useTabStore()
  const requests = shallowReactive(new Map<string, AbortController>())
  function cancel() {
    for (const controller of requests.values()) controller.abort()
    requests.clear()
  }
  watch([activeTabId, session.accountSetId, session.masterDataSessionKey, session.workspaceSwitching], cancel, { flush:"sync" })
  onDeactivated(cancel)
  onBeforeUnmount(cancel)

  async function run<T>(key:string, action:(signal:AbortSignal) => Promise<T>, parent?:AbortSignal) {
    if (session.workspaceSwitching.value || requests.has(key) || parent?.aborted) return
    const controller = new AbortController()
    requests.set(key, controller)
    const signal = parent ? AbortSignal.any([parent, controller.signal]) : controller.signal
    const release = () => {
      if (requests.get(key) === controller) requests.delete(key)
    }
    signal.addEventListener("abort", release, { once:true })
    try {
      const result = await action(signal)
      if (!signal.aborted) return result
    } catch (error) {
      if (!signal.aborted && (error as Error)?.name !== "AbortError") throw error
    } finally {
      signal.removeEventListener("abort", release)
      release()
    }
  }
  return { run, cancel, busy:computed(() => requests.size > 0), isBusy:(key:string) => requests.has(key) }
}
