import { croppedRect } from './effects'
import { evaluateClip } from './keyframes'
import { clamp, duration, inside, motionProgress, type Asset, type Clip, type Project } from './model'

export type Point = { x: number; y: number }
export type ClipBox = { cx: number; cy: number; w: number; h: number; rotation: number }
export type Corner = 'nw' | 'ne' | 'sw' | 'se'
export type Guides = { x?: number[]; y?: number[] }
type Size = readonly [number, number]
type TextBox = Point & { w: number; h: number }

// Keep dimensions only. Project replacement and undo can change the URL behind an asset ID.
const sizes = new WeakMap<Asset, Size>()
const requests = new WeakMap<Asset, Promise<void>>()

export function naturalSize(asset: Asset) {
  return sizes.get(asset)
}

export function loadNaturalSize(asset: Asset) {
  const src = asset.kind === 'image' ? asset.src || asset.thumb : (asset.thumb ?? asset.frames?.[0])
  if (!src || sizes.has(asset)) return
  let request = requests.get(asset)
  if (!request) {
    request = new Promise<void>((resolve) => {
      const image = new Image()
      image.onload = () => {
        if (image.naturalWidth && image.naturalHeight)
          sizes.set(asset, [image.naturalWidth, image.naturalHeight])
        resolve()
      }
      image.onerror = () => resolve()
      image.src = src
    })
    requests.set(asset, request)
  }
  return request
}

// Reverse the player's painting order, including the order within each lane.
export function visibleClips(project: Project, time: number) {
  const drawnTime = Math.min(time, Math.max(0, duration(project) - 0.001))
  const active = project.clips.filter((c) => inside(c, drawnTime)).reverse()
  const layers = []
  for (const lane of project.tracks) {
    if (lane.hidden || lane.locked || lane.kind === 'audio') continue
    for (const raw of active) {
      if (raw.track !== lane.id) continue
      const local = drawnTime - raw.start
      const clip = evaluateClip(raw, local)
      if (clip.opacity <= 0 || (clip.fadeIn && !local)) continue
      if (!local && !clip.asset && (clip.textMotion === 'rise' || clip.textMotion === 'slide')) continue
      const asset = clip.asset ? project.assets.find((a) => a.id === clip.asset) : undefined
      layers.push({ clip, local, asset })
    }
  }
  return layers
}

// Like paintClip, take the pose evaluated at localTime. Normalized extents may exceed
// the canvas for cover crops, pans and zooms. Flips leave the centered rectangle intact.
export function clipBox(
  c: Clip,
  canvasW: number,
  canvasH: number,
  localTime: number,
  naturalSize: Size = [canvasW, canvasH],
  textBox?: TextBox,
): ClipBox {
  const progress = motionProgress(c, localTime)
  const pan = c.motion === 'pan-left' || c.motion === 'pan-right'
  const zoom = pan
    ? 1.1
    : 1 + (c.motion === 'zoom-in' ? progress : c.motion === 'zoom-out' ? 1 - progress : 0) * 0.1
  const rotation = c.rotation
  if (textBox) {
    // drawText records the translated center and includes clip scale, but its
    // measured line widths do not include the entrance animation or camera zoom.
    const t = clamp(localTime / Math.min(c.length, c.motionTime ?? 0.65), 0, 1)
    const remaining = (1 - t) ** 3
    const k =
      c.textMotion === 'bounce'
        ? 1 - Math.cos(t * 9) * remaining
        : c.textMotion === 'zoom'
          ? 1 - remaining
          : 1
    return {
      cx: textBox.x / canvasW,
      cy: textBox.y / canvasH,
      w: (textBox.w * zoom * k) / canvasW,
      h: (textBox.h * zoom * k) / canvasH,
      rotation,
    }
  }
  const dx = pan ? (c.motion === 'pan-left' ? -1 : 1) * (progress - 0.5) * 0.09 : 0
  const { sw, sh } = croppedRect(c, ...naturalSize)
  const fit = (c.fit === 'cover' ? Math.max : Math.min)(canvasW / sw, canvasH / sh)
  const scale = (c.scale / 100) * zoom
  return {
    cx: 0.5 + c.x / 1280 + dx,
    cy: 0.5 + (c.y * canvasW) / (1280 * canvasH),
    w: (sw * fit * scale) / canvasW,
    h: (sh * fit * scale) / canvasH,
    rotation,
  }
}

export function rotateVector(x: number, y: number, degrees: number) {
  const radians = (degrees * Math.PI) / 180
  const cos = Math.cos(radians),
    sin = Math.sin(radians)
  return { x: x * cos - y * sin, y: x * sin + y * cos }
}

/** Normalized stage coordinates, topmost first. Rotate in equal units on both axes. */
export function hitTestPoint<T extends { box: ClipBox }>(
  point: Point,
  layers: readonly T[],
  aspect = 1,
) {
  return layers.find(({ box }) => {
    if (box.w <= 0 || box.h <= 0) return false
    const local = rotateVector((point.x - box.cx) * aspect, point.y - box.cy, -box.rotation)
    return Math.abs(local.x) <= (box.w * aspect) / 2 && Math.abs(local.y) <= box.h / 2
  })
}

// The visible edges are the extrema of the rotated rectangle, in canvas pixels.
export function boxExtents(box: ClipBox, canvasW: number, canvasH: number) {
  const u = rotateVector(box.w * canvasW, 0, box.rotation)
  const v = rotateVector(0, box.h * canvasH, box.rotation)
  return { w: Math.abs(u.x) + Math.abs(v.x), h: Math.abs(u.y) + Math.abs(v.y) }
}

/** Position and threshold use the editor's 1280-wide units. Sizes use canvas pixels. */
export function snapPosition(
  x: number,
  y: number,
  canvasW: number,
  canvasH: number,
  boxW: number,
  boxH: number,
  thresholdUnits: number,
  altPressed = false,
) {
  const guides: Guides = {}
  if (altPressed || thresholdUnits <= 0) return { x, y, guides }
  const unit = canvasW / 1280
  function snap(axis: keyof Guides, value: number, size: number, extent: number) {
    const third = size / (6 * unit)
    const edge = (size - extent) / (2 * unit)
    const targets = [
      [0, 0.5],
      [-third, 1 / 3],
      [third, 2 / 3],
      [-edge, 0],
      [edge, 1],
    ]
    let best = value,
      distance = Infinity
    for (const [target, line] of targets) {
      const delta = Math.abs(target - value)
      if (delta > thresholdUnits) continue
      if (Math.abs(target - best) < 1e-7 && guides[axis]) guides[axis].push(line)
      else if (delta < distance) {
        best = target
        distance = delta
        guides[axis] = [line]
      }
    }
    return best
  }
  return { x: snap('x', x, canvasW, boxW), y: snap('y', y, canvasH, boxH), guides }
}

/** Project the canvas-pixel drag onto the starting center-to-corner diagonal.
 * The optional measured box accounts for fit, motion and text metrics. */
export function scaleFromCorner(
  startClip: Pick<Clip, 'scale' | 'rotation'> & { box?: Pick<ClipBox, 'w' | 'h'> },
  corner: Corner,
  delta: Point,
  canvasW: number,
  canvasH: number,
) {
  const { scale, rotation, box } = startClip
  const x = ((box?.w ?? scale / 100) * canvasW) / 2
  const y = ((box?.h ?? scale / 100) * canvasH) / 2
  const v = rotateVector(corner[1] === 'w' ? -x : x, corner[0] === 'n' ? -y : y, rotation)
  const length2 = x * x + y * y
  const change = length2 ? (v.x * delta.x + v.y * delta.y) / length2 : 0
  return clamp(scale * (1 + change), 1, 300)
}

export function handleAngle(center: Point, pointer: Point) {
  return (Math.atan2(pointer.y - center.y, pointer.x - center.x) * 180) / Math.PI + 90
}

export function rotateFromHandle(
  center: Point,
  pointer: Point,
  startAngleOffset: number,
  shiftPressed: boolean,
) {
  const angle = handleAngle(center, pointer) - startAngleOffset
  const degrees = shiftPressed ? Math.round(angle / 15) * 15 : angle
  return ((((degrees + 180) % 360) + 360) % 360) - 180
}
