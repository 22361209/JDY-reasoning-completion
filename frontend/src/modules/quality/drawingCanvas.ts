export type Rotation = 0 | 90 | 180 | 270
export type Page = { naturalWidth: number; naturalHeight: number; rotation: Rotation }
export type ViewState = Page & { scale: number; offsetX: number; offsetY: number }
export type Point = { nx: number; ny: number }
export type Balloon = Point & { id: string; bubble?: number }

// SVG matrix(a b c d e f), in CSS pixels, for both image and markers.
export function matrix(v: ViewState) {
  const { scale: s, offsetX: x, offsetY: y, naturalWidth: w, naturalHeight: h } = v
  if (![s, x, y, w, h].every(Number.isFinite) || s <= 0 || w <= 0 || h <= 0) throw new Error("图纸尺寸无效")
  switch (v.rotation) {
    case 0: return [s, 0, 0, s, x, y]
    case 90: return [0, s, -s, 0, x + h*s, y]
    case 180: return [-s, 0, 0, -s, x + w*s, y + h*s]
    case 270: return [0, -s, s, 0, x, y + w*s]
    default: throw new Error("旋转角度无效")
  }
}

export function normalizedToViewport(nx: number, ny: number, v: ViewState) {
  const [a,b,c,d,e,f] = matrix(v)
  return { x: a*nx*v.naturalWidth + c*ny*v.naturalHeight + e,
    y: b*nx*v.naturalWidth + d*ny*v.naturalHeight + f }
}

export function viewportToNormalized(vx: number, vy: number, v: ViewState, clamp = false) {
  const [a,b,c,d,e,f] = matrix(v)
  const det = a*d - b*c
  const nx = (d*(vx-e) - c*(vy-f)) / det / v.naturalWidth
  const ny = (a*(vy-f) - b*(vx-e)) / det / v.naturalHeight
  if (![nx,ny].every(Number.isFinite) || (!clamp && [nx,ny].some(n => n < -1e-12 || n > 1+1e-12))) return null
  return { nx: Math.max(0, Math.min(nx,1)), ny: Math.max(0, Math.min(ny,1)) }
}

export function hitTest(x: number, y: number, markers: Balloon[], view: ViewState, radius = 18) {
  let hit: Balloon | undefined
  for (const marker of markers) {
    const p = normalizedToViewport(marker.nx, marker.ny, view)
    const distance = Math.hypot(p.x-x, p.y-y)
    if (distance <= radius) {
      radius = distance
      hit = marker
    }
  }
  return hit
}

// A pinch owns both pointers. Once either ends, a new down is required to edit.
export function drawingGesture() {
  type XY = { x: number; y: number }
  const pointers = new Map<number, XY>()
  let edit: { start: XY; target?: Balloon; moved: boolean } | undefined
  function cancel() {
    pointers.clear()
    edit = undefined
  }
  return {
    pointers, cancel,
    begin(id: number, start: XY, target?: Balloon) {
      pointers.set(id, start)
      edit = pointers.size === 1 ? { start, target: target && { ...target }, moved: false } : undefined
    },
    drag(id: number, point: XY) {
      if (!edit || !pointers.has(id)) return
      if (!edit.moved && Math.hypot(edit.start.x-point.x, edit.start.y-point.y) < 4) return
      edit.moved = true
      pointers.set(id, point)
      return edit
    },
    end(id: number) {
      if (!pointers.has(id)) return
      const tap = edit?.moved ? undefined : edit
      cancel()
      return tap
    }
  }
}
