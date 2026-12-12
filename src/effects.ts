import { clamp, filters, type Clip } from './model'
import { t } from './i18n'

export const uncropped = { top: 0, bottom: 0, left: 0, right: 0 }
export const blends = () => ({
  'source-over': t('正常', 'Normal'),
  multiply: t('正片叠底', 'Multiply'),
  screen: t('滤色', 'Screen'),
  overlay: t('叠加', 'Overlay'),
  lighter: t('线性减淡', 'Linear dodge'),
  difference: t('差值', 'Difference'),
})
export const effects = (): Record<string, Partial<Clip>> => ({
  [t('柔焦', 'Soft focus')]: { blur: 4 },
  [t('暗角', 'Vignette')]: { vignette: 80 },
  [t('幻彩', 'Prism')]: { hue: 120 },
  [t('旧照', 'Vintage')]: { look: 'film', vignette: 85 },
  [t('朦胧', 'Haze')]: { blur: 2, look: 'fade' },
  [t('蓝调', 'Blues')]: { hue: 28, look: 'breeze' },
  [t('冷光', 'Cool light')]: { look: 'dusk', vignette: 50 },
  [t('默片', 'Silent film')]: { look: 'mono', vignette: 90 },
})
export const noEffect = { hue: 0, blur: 0, vignette: 0, look: 'none' } as const

export function croppedRect(c: Clip, w: number, h: number) {
  const crop = c.crop ?? uncropped
  const x = (w * clamp(crop.left, 0, 95)) / 100
  const y = (h * clamp(crop.top, 0, 95)) / 100
  return {
    x,
    y,
    sw: Math.max(0.05 * w, w - x - (w * crop.right) / 100),
    sh: Math.max(0.05 * h, h - y - (h * crop.bottom) / 100),
  }
}

function maskPath(g: CanvasRenderingContext2D, mask: Clip['mask'], w: number, h: number) {
  const r = Math.min(w, h) / 2
  g.beginPath()
  if (mask === 'circle') g.arc(0, 0, r, 0, 2 * Math.PI)
  else if (mask === 'diamond') {
    g.moveTo(-w / 2, 0)
    g.lineTo(0, -h / 2)
    g.lineTo(w / 2, 0)
    g.lineTo(0, h / 2)
    g.closePath()
  } else if (mask === 'heart') {
    g.moveTo(0, r * 0.93)
    g.bezierCurveTo(-r * 1.96, -r * 0.52, -r * 0.58, -r * 1.37, 0, -r * 0.53)
    g.bezierCurveTo(r * 0.58, -r * 1.37, r * 1.96, -r * 0.52, 0, r * 0.93)
  } else if (mask === 'rounded') g.roundRect(-w / 2, -h / 2, w, h, r * 0.22)
  else g.rect(-w / 2, -h / 2, w, h)
  g.clip()
}

export function keyPixels(data: Uint8ClampedArray, color: string, tolerance: number) {
  const key = parseInt(color.slice(1), 16)
  const r = key >> 16,
    g = (key >> 8) & 255,
    b = key & 255
  const radius = tolerance * 2.7
  for (let i = 0; i < data.length; i += 4) {
    const dr = data[i] - r,
      dg = data[i + 1] - g,
      db = data[i + 2] - b
    const d2 = dr * dr + dg * dg + db * db
    if (d2 < (radius + 32) ** 2) data[i + 3] *= clamp((Math.sqrt(d2) - radius) / 32, 0, 1)
  }
}

let buffer: HTMLCanvasElement | undefined
let tiles: HTMLCanvasElement | undefined

export function mosaicBounds(area: NonNullable<Clip['mosaic']>, width: number, height: number) {
  const x = clamp(area.left, 0, 100) / 100
  const y = clamp(area.top, 0, 100) / 100
  return {
    x,
    y,
    w: clamp(area.width / 100, 0, 1 - x),
    h: clamp(area.height / 100, 0, 1 - y),
    columns: Math.max(1, Math.round((width * area.width) / (100 * area.block))),
    rows: Math.max(1, Math.round((height * area.height) / (100 * area.block))),
  }
}
function keyedImage(
  source: HTMLVideoElement | HTMLImageElement,
  clip: Clip,
  rect: ReturnType<typeof croppedRect>,
) {
  buffer ??= document.createElement('canvas')
  const { x, y, sw, sh } = rect
  const ratio = Math.min(1, 1920 / Math.max(sw, sh))
  const w = Math.max(1, Math.round(sw * ratio)),
    h = Math.max(1, Math.round(sh * ratio))
  if (buffer.width !== w || buffer.height !== h) {
    buffer.width = w
    buffer.height = h
  }
  const g = buffer.getContext('2d', { willReadFrequently: true })!
  g.clearRect(0, 0, w, h)
  g.drawImage(source, x, y, sw, sh, 0, 0, w, h)
  const pixels = g.getImageData(0, 0, w, h)
  keyPixels(pixels.data, clip.chroma!, clip.tolerance ?? 35)
  g.putImageData(pixels, 0, 0)
  return buffer
}

export function drawMedia(
  g: CanvasRenderingContext2D,
  c: Clip,
  source: HTMLVideoElement | HTMLImageElement,
  w: number,
  h: number,
) {
  const sw = source instanceof HTMLImageElement ? source.naturalWidth : source.videoWidth
  const sh = source instanceof HTMLImageElement ? source.naturalHeight : source.videoHeight
  if (!sw || !sh) return
  const rect = croppedRect(c, sw, sh)
  const fit = c.fit === 'cover' ? Math.max(w / rect.sw, h / rect.sh) : Math.min(w / rect.sw, h / rect.sh)
  const dw = rect.sw * fit,
    dh = rect.sh * fit
  if (c.blend && c.blend !== 'source-over' && g.globalCompositeOperation !== 'lighter')
    g.globalCompositeOperation = c.blend
  const image = c.chroma ? keyedImage(source, c, rect) : source
  const src = c.chroma ? { x: 0, y: 0, sw: image.width, sh: image.height } : rect
  if (c.backdrop && c.fit === 'contain') {
    g.save()
    g.beginPath()
    g.rect(-w / 2, -h / 2, w, h)
    g.clip()
    const cover = 1.18 * Math.max(w / dw, h / dh)
    g.filter = 'brightness(72%) blur(' + Math.max(2, Math.min(w, h) * 0.035) + 'px)'
    g.drawImage(
      image,
      src.x,
      src.y,
      src.sw,
      src.sh,
      (-dw * cover) / 2,
      (-dh * cover) / 2,
      dw * cover,
      dh * cover,
    )
    g.restore()
  }
  if (c.mask && c.mask !== 'none') maskPath(g, c.mask, Math.min(w, dw), Math.min(h, dh))
  const filter = filters(c)
  g.filter = c.blur
    ? (filter === 'none' ? '' : filter + ' ') + 'blur(' + (c.blur * w) / 1280 + 'px)'
    : filter
  g.save()
  if (c.mosaic) {
    const vw = Math.min(dw, w),
      vh = Math.min(dh, h)
    const area = mosaicBounds(c.mosaic, (1280 * vw) / w, (1280 * vh) / w)
    const x = (area.x - 0.5) * vw,
      y = (area.y - 0.5) * vh,
      width = area.w * vw,
      height = area.h * vh
    if (width > 0 && height > 0) {
      tiles ??= document.createElement('canvas')
      tiles.width = area.columns
      tiles.height = area.rows
      const small = tiles.getContext('2d')!
      small.drawImage(
        image,
        src.x + src.sw * (0.5 + x / dw),
        src.y + src.sh * (0.5 + y / dh),
        (src.sw * width) / dw,
        (src.sh * height) / dh,
        0,
        0,
        tiles.width,
        tiles.height,
      )
      g.save()
      g.imageSmoothingEnabled = false
      g.drawImage(tiles, x, y, width, height)
      g.restore()
      g.beginPath()
      g.rect(-dw / 2, -dh / 2, dw, dh)
      g.rect(x, y, width, height)
      g.clip('evenodd')
    }
  }
  g.drawImage(image, src.x, src.y, src.sw, src.sh, -dw / 2, -dh / 2, dw, dh)
  g.restore()
  if (c.vignette && !c.chroma) {
    g.filter = 'none'
    g.scale(Math.min(w, dw), Math.min(h, dh))
    const grad = g.createRadialGradient(0, 0, 0.18, 0, 0, 0.69)
    grad.addColorStop(0, 'transparent')
    grad.addColorStop(1, 'rgba(0,0,0,' + c.vignette / 100 + ')')
    g.fillStyle = grad
    g.fillRect(-0.5, -0.5, 1, 1)
  }
}
