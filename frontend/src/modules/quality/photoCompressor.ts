export const photoLimit = 6
export const byteLimit = 400000
export function dimensions(width: number, height: number, longest = 1600) {
  if (![width,height,longest].every(n => Number.isInteger(n) && n > 0)) throw new Error("照片尺寸无效")
  const scale = Math.min(1, longest / Math.max(width,height))
  return { width: Math.max(1, Math.round(width*scale)), height: Math.max(1, Math.round(height*scale)) }
}

export async function compressPhoto(file: File): Promise<Blob> {
  if (!["image/jpeg","image/png","image/webp","image/heic","image/heif"].includes(file.type))
    throw new Error("请使用相机照片或 JPEG、PNG、WebP 图片")
  const bitmap = await createImageBitmap(file).catch(() => { throw new Error("无法读取照片，请改用 JPEG") })
  const canvas = document.createElement("canvas")
  try {
    const ctx = canvas.getContext("2d")
    if (!ctx) throw new Error("设备无法处理照片")
    for (const edge of [1600,1280,960,640]) {
      Object.assign(canvas, dimensions(bitmap.width, bitmap.height, edge))
      ctx.fillStyle = "#fff"
      ctx.fillRect(0,0,canvas.width,canvas.height)
      ctx.drawImage(bitmap,0,0,canvas.width,canvas.height)
      for (const quality of [0.85,0.7,0.55]) {
        const blob = await new Promise<Blob|null>(resolve => canvas.toBlob(resolve,"image/jpeg",quality))
        if (blob?.type === "image/jpeg" && blob.size && blob.size <= byteLimit) return blob
      }
    }
    throw new Error("无法压缩至 400 KB，请重新拍照")
  } finally {
    bitmap.close()
    canvas.width = canvas.height = 0
  }
}
