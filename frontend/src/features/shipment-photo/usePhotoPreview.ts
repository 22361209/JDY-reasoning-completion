import { ref, watch, type Ref } from 'vue'
import { readLane } from './model'

// Only the same-origin, permission-checked image endpoint is exposed to the browser.
export function usePhotoPreview(key: Ref<string>, source: () => string | undefined, read: (path: string, signal: AbortSignal) => Promise<Blob>) {
  const lane = readLane()
  const image = ref('')
  const failed = ref('')
  const attempt = ref(0)
  watch([key, source, attempt], async ([, url], _, cleanup) => {
    image.value = ''
    failed.value = ''
    if (!url) return
    let active = true
    let objectUrl = ''
    cleanup(() => {
      active = false
      lane.cancel()
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    })
    try {
      const blob = await lane.run(signal => read(url, signal))
      if (!active || !blob) return
      objectUrl = /* image-preview */ URL.createObjectURL(blob)
      image.value = objectUrl
    } catch (error) {
      if (active) failed.value = error instanceof Error && error.name === 'PhotoError' ? error.message : '图片读取失败'
    }
  }, { flush: 'sync', immediate: true })
  return { image, failed, retry: () => { attempt.value++ } }
}
