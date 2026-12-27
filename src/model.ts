import { sliceKeys, type Keyframe, type Easing } from './keyframes'
import type { TransitionType } from './transitions'
import { t } from './i18n'

export type TrackKind = 'visual' | 'audio' | 'text'
export interface Track {
  id: string
  name?: string
  kind: TrackKind
  locked?: boolean
  hidden?: boolean
  muted?: boolean
}

export interface Asset {
  id: string
  blobKey?: string
  favorite?: boolean
  kind: 'image' | 'video' | 'audio'
  name: string
  src: string
  duration: number
  thumb?: string
  frames?: string[]
  peaks?: number[]
  file?: File
}

export interface ProjectFont {
  id: string
  name: string
  file: File
}

export const ratios = ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'] as const
export type Ratio = (typeof ratios)[number]
export function dimensions(ratio: Ratio, shortSide = 720) {
  const [w, h] = ratio.split(':').map(Number)
  return [w, h].map((n) => 2 * Math.round((n * shortSide) / Math.min(w, h) / 2))
}

// The first label is also the legacy on-disk value, independent of the UI locale.
function choices<K extends string>(labels: Record<K, [string, string]>) {
  const ids = Object.keys(labels) as K[]
  return {
    ids,
    label: (id: K) => t(labels[id][0], labels[id][1]),
    normalize(value: unknown): K {
      const id = ids.find((key) => key === value || labels[key][0] === value)
      if (!id) throw new Error(t('片段包含未知的效果选项', 'Unknown clip effect setting'))
      return id
    },
  }
}

export const lookOptions = choices({
  none: ['原片', 'Original'],
  film: ['胶片', 'Film'],
  breeze: ['海风', 'Breeze'],
  sunset: ['日落', 'Sunset'],
  mono: ['黑白', 'Mono'],
  fade: ['褪色', 'Fade'],
  vivid: ['鲜明', 'Vivid'],
  dusk: ['暮色', 'Dusk'],
})
export const motions = choices({
  none: ['无', 'None'],
  'zoom-in': ['渐近', 'Zoom in'],
  'zoom-out': ['渐远', 'Zoom out'],
  'pan-left': ['向左', 'Pan left'],
  'pan-right': ['向右', 'Pan right'],
})
export const masks = choices({
  none: ['无', 'None'],
  circle: ['圆形', 'Circle'],
  rounded: ['圆角', 'Rounded'],
  diamond: ['菱形', 'Diamond'],
  heart: ['爱心', 'Heart'],
})
export const textMotions = choices({
  none: ['无', 'None'],
  typewriter: ['打字机', 'Typewriter'],
  rise: ['浮入', 'Rise'],
  bounce: ['弹跳', 'Bounce'],
  slide: ['滑入', 'Slide'],
  zoom: ['放大', 'Zoom'],
})
export type Look = (typeof lookOptions.ids)[number]
export type Motion = (typeof motions.ids)[number]
export const looks: Record<Look, string> = {
  none: '',
  film: 'sepia(25%) saturate(125%) contrast(108%)',
  breeze: 'hue-rotate(-14deg) saturate(128%)',
  sunset: 'sepia(42%) saturate(157%)',
  mono: 'grayscale(100%) contrast(120%)',
  fade: 'saturate(75%) contrast(83%) brightness(115%)',
  vivid: 'saturate(145%) contrast(115%)',
  dusk: 'hue-rotate(25deg) saturate(77%) brightness(85%)',
}
export const fonts = ['Manrope', 'Mr Dafoe', 'Caveat', 'Yellowtail', 'Georgia', 'monospace']
export interface Clip {
  id: string
  track: string
  asset?: string
  start: number
  length: number
  offset: number
  rate: number
  x: number
  y: number
  scale: number
  rotation: number
  flipX: boolean
  flipY: boolean
  fit: 'cover' | 'contain'
  opacity: number
  brightness: number
  contrast: number
  saturation: number
  look: Look
  volume: number
  fadeIn: number
  fadeOut: number
  motion: Motion
  motionRange?: [number, number]
  transition?: { type: TransitionType; duration: number }
  keyframes?: Keyframe[]
  easing?: Easing
  crop?: { left: number; right: number; top: number; bottom: number }
  mask?: (typeof masks.ids)[number]
  blend?: 'source-over' | 'multiply' | 'screen' | 'overlay' | 'lighter' | 'difference'
  hue?: number
  blur?: number
  vignette?: number
  backdrop?: boolean
  mosaic?: { left: number; top: number; width: number; height: number; block: number }
  sound?: { low: number; mid: number; high: number; pan: number; highpass: boolean }
  chroma?: string
  tolerance?: number
  textMotion?: (typeof textMotions.ids)[number]
  motionTime?: number
  stroke?: number
  strokeColor?: string
  tracking?: number
  align?: 'left' | 'center' | 'right'
  text: string
  caption: string
  font: string
  size: number
  color: string
  bold: boolean
  shadow: boolean
  backing: boolean
}
export interface Project {
  id: string
  name: string
  ratio: Ratio
  background: string
  clips: Clip[]
  tracks: Track[]
  assets: Asset[]
  fonts?: ProjectFont[]
  markers: number[]
  markerLabels?: Record<number, string>
  range?: { start?: number; end?: number }
}

export function normalizeClip(clip: Clip): Clip {
  return {
    ...clip,
    look: lookOptions.normalize(clip.look),
    motion: motions.normalize(clip.motion),
    mask: clip.mask === undefined ? undefined : masks.normalize(clip.mask),
    textMotion: clip.textMotion === undefined ? undefined : textMotions.normalize(clip.textMotion),
  }
}

export const uid = () => crypto.randomUUID?.() ?? Date.now() + '-' + Math.random().toString(36).slice(2)
export const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(n, max))
export const end = (clip: Clip) => clip.start + clip.length
export const lockedTrack = (p: Project, c: Clip) => !!p.tracks.find((t) => t.id === c.track)?.locked
export const duration = (p: Project) => p.clips.reduce((max, c) => Math.max(max, end(c)), 0)
export function workRange(p: Project) {
  const total = duration(p)
  const start = clamp(p.range?.start ?? 0, 0, total)
  const stop = clamp(p.range?.end ?? total, 0, total)
  return p.range && stop - start >= 1 / 30 - 1e-7 ? { start, end: stop } : undefined
}
export const frame = (s: number) => Math.round(s * 30) / 30
export const inside = (clip: Clip, s: number) => s >= clip.start && s < end(clip)
export function timecode(seconds: number, frames = true) {
  const f = Math.max(0, Math.round(seconds * 30))
  const values = [Math.floor(f / 1800) % 60, Math.floor(f / 30) % 60]
  if (frames) values.push(f % 30)
  if (f >= 108000 || frames) values.unshift(Math.floor(f / 108000))
  return values.map((v) => String(v).padStart(2, '0')).join(':')
}

export function makeClip(track: string, start: number, length: number, props: Partial<Clip> = {}): Clip {
  return {
    id: uid(),
    track,
    start,
    length,
    offset: 0,
    rate: 1,
    x: 0,
    y: 0,
    scale: 100,
    rotation: 0,
    flipX: false,
    flipY: false,
    fit: 'cover',
    opacity: 100,
    brightness: 100,
    contrast: 100,
    saturation: 100,
    look: 'none',
    volume: 100,
    fadeIn: 0,
    fadeOut: 0,
    motion: 'none',
    text: '',
    caption: '',
    font: fonts[0],
    size: 72,
    color: '#ffffff',
    bold: true,
    shadow: true,
    backing: false,
    ...props,
  }
}

export function blankProject(name = t('未命名项目', 'Untitled project')): Project {
  return {
    id: uid(),
    name,
    ratio: '16:9',
    background: '#000000',
    assets: [],
    clips: [],
    markers: [],
    tracks: [
      { id: 'titles', kind: 'text' },
      { id: 'main', kind: 'visual' },
      { id: 'music', kind: 'audio' },
    ],
  }
}

export const music: Asset[] = ['tide', 'dawn', 'drift'].map((id, i) => ({
  id,
  name: ['Ocean Tide', 'First Light', 'Drift Away'][i] + '.mp3',
  kind: 'audio',
  duration: 24,
  src: './demo/' + id + '.mp3',
}))

export function sample(): Project {
  const project = blankProject(t('加州海岸 · 旅行短片', 'California Coast · Travel film'))
  const cuts = [0, 6.4, 10.8, 15.2, 19.2, 24]
  const moves: Motion[] = ['zoom-in', 'pan-left', 'zoom-out', 'pan-right', 'zoom-in']
  const names = [
    t('海岸线', 'Coastline'),
    t('公路旅行', 'Road trip'),
    t('浪花', 'Breaking waves'),
    t('追浪者', 'Surfer'),
    t('落日余晖', 'Afterglow'),
  ]
  const images: Asset[] = ['coast', 'road', 'beach', 'surf', 'sunset'].map((id, i) => ({
    id,
    src: './demo/' + id + '.webp',
    thumb: './demo/' + id + '.webp',
    name: names[i] + '.webp',
    kind: 'image',
    duration: cuts[i + 1] - cuts[i],
  }))
  project.assets = [...images, music[0]]
  project.clips = [
    ...images.map((asset, i) =>
      makeClip('main', cuts[i], asset.duration, {
        asset: asset.id,
        motion: moves[i],
        transition: i === 1 || i === 4 ? { type: 'dissolve', duration: 0.65 } : undefined,
      }),
    ),
    makeClip('titles', 0.5, 5.4, {
      text: 'California',
      caption: 'PACIFIC COAST',
      font: 'Mr Dafoe',
      bold: false,
      size: 164,
      y: -24,
      fadeIn: 0.45,
      fadeOut: 0.45,
    }),
    makeClip('titles', 19.8, 3.7, {
      text: 'Golden Hour',
      textMotion: 'rise',
      font: 'Mr Dafoe',
      bold: false,
      size: 132,
      fadeIn: 0.6,
      fadeOut: 0.6,
    }),
    makeClip('music', 0, 24, { asset: music[0].id, volume: 75 }),
  ]
  return project
}

export function motionProgress(clip: Clip, localTime: number) {
  const [from, to] = clip.motionRange ?? [0, 1]
  return from + ((to - from) * localTime) / clip.length
}

export function split(clip: Clip, at: number): [Clip, Clip] | null {
  const left = at - clip.start
  const right = clip.length - left
  if (Math.min(left, right) < 1 / 30 - 1e-6) return null
  const mid = motionProgress(clip, left)
  const [from, to] = clip.motionRange ?? [0, 1]
  return [
    { ...clip, length: left, fadeOut: 0, motionRange: [from, mid], keyframes: sliceKeys(clip, 0, left) },
    {
      ...clip,
      id: uid(),
      start: at,
      offset: clip.offset + left * clip.rate,
      length: right,
      transition: undefined,
      keyframes: sliceKeys(clip, left, clip.length),
      fadeIn: 0,
      motionRange: [mid, to],
    },
  ]
}

export function nearest(value: number, targets: number[], pxPerSec: number) {
  let best = value,
    distance = Infinity
  for (const target of targets) {
    const dx = Math.abs(target - value) * pxPerSec
    if (dx <= 7 && dx < distance) {
      best = target
      distance = dx
    }
  }
  return best
}

// An edit to one lane never shifts clips on a different lane.
export function place(clips: Clip[], incoming: Clip) {
  let after = end(incoming)
  const lane = clips
    .filter((c) => c.track === incoming.track && c.id !== incoming.id)
    .sort((a, b) => a.start - b.start)
  const changed = new Map<string, Clip>()
  for (const c of lane) {
    if (end(c) <= incoming.start + 1e-6) continue
    if (c.start >= after - 1e-6) break
    changed.set(c.id, { ...c, start: after })
    after += c.length
  }
  return [...clips.filter((c) => c.id !== incoming.id).map((c) => changed.get(c.id) ?? c), incoming]
}

export function trim(
  c: Clip,
  side: 'left' | 'right',
  at: number,
  asset: Asset | undefined,
  clips: Clip[],
): Clip {
  const limited = asset && asset.kind !== 'image'
  if (side === 'left') {
    let min = limited ? c.start - c.offset / c.rate : 0
    for (const other of clips)
      if (other.track === c.track && end(other) <= c.start + 1e-6) min = Math.max(min, end(other))
    const start = clamp(at, Math.max(min, 0), end(c) - 1 / 30)
    return {
      ...c,
      start,
      keyframes: sliceKeys(c, start - c.start, c.length),
      length: end(c) - start,
      offset: limited ? Math.max(0, c.offset + (start - c.start) * c.rate) : 0,
    }
  }
  let max = limited ? c.start + (asset.duration - c.offset) / c.rate : Infinity
  for (const other of clips)
    if (other.track === c.track && other.start >= end(c) - 1e-6) max = Math.min(max, other.start)
  const length = clamp(at, c.start + 1 / 30, max) - c.start
  return { ...c, length, keyframes: sliceKeys(c, 0, length) }
}

export function filters(c: Clip) {
  return (
    [
      looks[c.look],
      c.brightness !== 100 && 'brightness(' + c.brightness + '%)',
      c.contrast !== 100 && 'contrast(' + c.contrast + '%)',
      c.saturation !== 100 && 'saturate(' + c.saturation + '%)',
      c.hue && 'hue-rotate(' + c.hue + 'deg)',
    ]
      .filter(Boolean)
      .join(' ') || 'none'
  )
}
