import { ref, watch, type Ref } from 'vue'
import { readLane } from './model'

// Only the same-origin, permission-checked image endpoint is exposed to the browser.
export function usePhotoPreview(key: Ref<string>, source: () => string | undefined) {
  const lane = readLane()
  const image = ref('')
  const failed = ref(false)
  const attempt = ref(0)
  watch([key, source, attempt], async ([, url], _, cleanup) => {
    image.value = ''
    failed.value = false
    if (!url) return
    let active = true
    let objectUrl = ''
    cleanup(() => {
      active = false
      lane.cancel()
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    })
    try {
      const blob = await lane.run(async signal => {
        const response = await fetch(url, { signal, mode: 'same-origin', cache: 'no-store', redirect: 'error' })
        if (!response.ok) throw new Error()
        return response.blob()
      })
      if (!active || !blob) return
      objectUrl = URL.createObjectURL(blob)
      image.value = objectUrl
    } catch {
      if (active) failed.value = true
    }
  }, { flush: 'sync', immediate: true })
  return { image, failed, retry: () => { attempt.value++ } }
}
