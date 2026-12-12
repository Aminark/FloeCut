import { t } from './i18n'
import { clamp, end, type Clip } from './model'

export const transitionNames = {
  get dissolve() {
    return t('叠化', 'Dissolve')
  },
  get push() {
    return t('左推', 'Push left')
  },
  get wipe() {
    return t('擦除', 'Wipe')
  },
  get circle() {
    return t('圆形展开', 'Iris')
  },
  get rise() {
    return t('上推', 'Push up')
  },
  get blinds() {
    return t('百叶窗', 'Blinds')
  },
  get flash() {
    return t('闪白', 'Flash')
  },
  get black() {
    return t('淡至黑', 'Fade to black')
  },
}
export type TransitionType = keyof typeof transitionNames

// 转场在后一个镜头内生效，切点和两边的源入点都不移动。
export function previousClip(clip: Clip, clips: Clip[]) {
  return clips.find(
    (c) => c.id !== clip.id && c.track === clip.track && Math.abs(end(c) - clip.start) < 1e-6,
  )
}
export function nextClip(clip: Clip, clips: Clip[]) {
  return clips.find(
    (c) => c.id !== clip.id && c.track === clip.track && Math.abs(c.start - end(clip)) < 1e-6,
  )
}
export function transitionLength(clip: Clip) {
  const duration = clip.transition?.duration
  return duration && Number.isFinite(duration) ? clamp(duration, 0, Math.min(3, clip.length)) : 0
}

export function transitionFrame(clip: Clip, clips: Clip[], local: number) {
  const length = transitionLength(clip)
  if (!clip.transition || local < 0 || local >= length) return
  const previous = previousClip(clip, clips)
  if (previous) return { previous, progress: local / length, type: clip.transition.type }
}

export function applyTrackTransitions(clips: Clip[], track: string, transition?: Clip['transition']) {
  const lane = clips.filter((c) => c.track === track).sort((a, b) => a.start - b.start)
  const changed = new Set<Clip>()
  for (const [i, c] of lane.entries()) {
    if (!transition ? c.transition : i > 0 && Math.abs(end(lane[i - 1]) - c.start) < 1e-6) changed.add(c)
  }
  return clips.map((c) => (changed.has(c) ? { ...c, transition } : c))
}

type Paint = (g: CanvasRenderingContext2D) => void
let composite: HTMLCanvasElement | undefined

/** 预览缩略图、监视器和导出使用同一套转场合成。 */
export function paintTransition(
  g: CanvasRenderingContext2D,
  type: TransitionType,
  progress: number,
  outgoing: Paint,
  incoming: Paint,
) {
  if (progress <= 0) return outgoing(g)
  if (progress >= 1) return incoming(g)
  const { width: w, height: h } = g.canvas
  const p = progress * progress * (3 - 2 * progress)
  if (type === 'dissolve') {
    // 仅在当前轨道内叠加预乘颜色，保留下层轨道和画中画的透明区域。
    composite ??= document.createElement('canvas')
    if (composite.width !== w || composite.height !== h) {
      composite.width = w
      composite.height = h
    }
    const layer = composite.getContext('2d')!
    layer.clearRect(0, 0, w, h)
    layer.save()
    layer.globalAlpha = 1 - progress
    outgoing(layer)
    layer.globalCompositeOperation = 'lighter'
    layer.globalAlpha = progress
    incoming(layer)
    layer.restore()
    g.drawImage(composite, 0, 0)
    return
  }
  if (type === 'flash' || type === 'black') {
    if (progress < 0.5) outgoing(g)
    else incoming(g)
    g.save()
    g.globalAlpha = 1 - Math.abs(2 * progress - 1)
    g.fillStyle = type === 'flash' ? '#fff' : '#000'
    g.fillRect(0, 0, w, h)
    g.restore()
    return
  }
  if (type === 'push' || type === 'rise') {
    const dx = type === 'push' ? w : 0,
      dy = type === 'rise' ? h : 0
    const bounds = new Path2D()
    bounds.rect(0, 0, w, h)
    ;[outgoing, incoming].forEach((paint, i) => {
      g.save()
      g.translate(i * dx - Math.round(dx * p), i * dy - Math.round(dy * p))
      g.clip(bounds)
      paint(g)
      g.restore()
    })
    return
  }
  const reveal = new Path2D()
  if (type === 'circle') reveal.arc(w / 2, h / 2, (Math.hypot(w, h) * p) / 2, 0, 2 * Math.PI)
  else if (type === 'blinds') {
    for (let i = 0; i < 8; i++) reveal.rect((i * w) / 8, 0, (w * p) / 8, h)
  } else reveal.rect(0, 0, Math.round(w * p), h)
  const rest = new Path2D(reveal)
  rest.rect(0, 0, w, h)
  g.save()
  g.clip(rest, 'evenodd')
  outgoing(g)
  g.restore()
  g.save()
  g.clip(reveal)
  incoming(g)
  g.restore()
}
