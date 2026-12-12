import { t } from './i18n'
import { end, lockedTrack, uid, type Asset, type Clip, type Project, type Track } from './model'
import { evaluateClip, properties } from './keyframes'

const names = () => ({ text: t('文字', 'Text'), visual: t('视频', 'Video'), audio: t('音频', 'Audio') })

export function laneName(tracks: Track[], track: Track) {
  const peers = tracks.filter((t) => t.kind === track.kind)
  return track.name || names()[track.kind] + ' ' + (peers.findIndex((t) => t.id === track.id) + 1)
}

export function adjacentTrack(tracks: Track[], track: Track, direction: -1 | 1) {
  const i = tracks.findIndex((t) => t.id === track.id)
  const next = tracks[i + direction]
  if (i < 0 || track.locked || !next || next.locked || next.kind !== track.kind) return
  return next
}

type TrackOperation = 'up' | 'down' | 'duplicate' | 'remove' | 'clear' | { name: string }

export function changeTrack(p: Project, id: string, op: TrackOperation) {
  const tracks = p.tracks.slice()
  const i = tracks.findIndex((track) => track.id === id)
  const track = tracks[i]
  if (!track || track.locked) return
  if (typeof op === 'object') {
    const name = op.name.trim() || undefined
    if (name === track.name) return
    tracks[i] = { ...track, name }
    return { tracks }
  }
  if (op === 'up' || op === 'down') {
    const peer = adjacentTrack(tracks, track, op === 'up' ? -1 : 1)
    if (!peer) return
    tracks[tracks.indexOf(peer)] = track
    tracks[i] = peer
    return { tracks }
  }
  if (op === 'clear') return { clips: p.clips.filter((c) => c.track !== id), tracks }
  if (op === 'remove') {
    // Keep one lane of each kind available for future inserts.
    if (!tracks.some((other) => other !== track && other.kind === track.kind)) return
    tracks.splice(i, 1)
    return { tracks, clips: p.clips.filter((c) => c.track !== id) }
  }
  const suffix = t(' 副本', ' copy')
  const copy = {
    ...track,
    id: uid(),
    name: laneName(tracks, track).slice(0, 32 - suffix.length) + suffix,
    muted: track.kind !== 'text',
  }
  tracks.splice(i, 0, copy)
  const extra = p.clips.filter((c) => c.track === id).map((c) => ({ ...c, id: uid(), track: copy.id }))
  return { tracks, clips: [...p.clips, ...extra] }
}

export function trackGap(p: Project, id: string, time: number) {
  if (!p.tracks.some((track) => track.id === id && !track.locked) || time < 0) return
  let left = 0
  let right = Infinity
  for (const c of p.clips) {
    if (c.track !== id) continue
    if (end(c) <= time) left = Math.max(left, end(c))
    else if (c.start > time) right = Math.min(right, c.start)
    else return
  }
  if (!Number.isFinite(right) || right - left < 1e-6) return
  return {
    left,
    right,
    clips: p.clips.map((c) =>
      c.track === id && c.start >= right ? { ...c, start: left + (c.start - right) } : c,
    ),
  }
}

export function nextPoint(p: Project, from: number, direction: -1 | 1, markers: boolean) {
  const times = markers ? p.markers : p.clips.flatMap((c) => [c.start, end(c)])
  let nearest: number | undefined
  for (const at of times) {
    if (direction * (at - from) > 1e-6 && (nearest === undefined || direction * (at - nearest) < 0))
      nearest = at
  }
  return nearest
}

type Kind = Asset['kind'] | 'text'
export interface Sample {
  kind: Kind
  clip: Clip
  label: string
}

export function sampleProperties(p: Project, c: Clip, time: number): Sample {
  const source = p.assets.find((a) => a.id === c.asset)
  return {
    kind: source?.kind ?? 'text',
    clip: evaluateClip(c, time - c.start),
    label: source?.name ?? c.text,
  }
}

const styleKeys = {
  调色与滤镜: ['look', 'brightness', 'contrast', 'saturation', 'hue', 'blur', 'vignette'],
  裁剪与合成: ['crop', 'mask', 'fit', 'blend', 'chroma', 'tolerance', 'backdrop', 'mosaic'],
  镜头移动: ['motion', 'motionRange'],
  变换与不透明度: ['x', 'y', 'rotation', 'scale', 'flipX', 'flipY', 'opacity'],
  声音: ['volume', 'sound'],
  淡入淡出: ['fadeIn', 'fadeOut'],
  文字样式: [
    'font',
    'size',
    'color',
    'bold',
    'shadow',
    'backing',
    'stroke',
    'strokeColor',
    'tracking',
    'align',
  ],
  文字入场: ['textMotion', 'motionTime'],
  整段关键帧: [...properties, 'keyframes', 'easing'],
} as const satisfies Record<string, readonly (keyof Clip)[]>
export type Category = keyof typeof styleKeys

function categories(source: Sample, kind: Kind) {
  const shared = (a: Kind, b = a) =>
    (source.kind === a || source.kind === b) && (kind === a || kind === b)
  const list: Category[] = []
  if (shared('video', 'image')) list.push('调色与滤镜', '裁剪与合成', '镜头移动')
  if (shared('text')) list.push('文字样式', '文字入场')
  if (source.kind !== 'audio' && kind !== 'audio') list.push('变换与不透明度')
  if (shared('audio', 'video')) list.push('声音')
  list.push('淡入淡出')
  if (source.kind === kind && source.clip.keyframes?.length) list.push('整段关键帧')
  return list
}

export function propertyTargets(p: Project, source: Sample, ids: Set<string>) {
  const kinds = new Map(p.assets.map((a) => [a.id, a.kind]))
  const targets = new Map<Clip, Category[]>()
  for (const c of p.clips) {
    if (!ids.has(c.id) || lockedTrack(p, c)) continue
    const kind = c.asset ? kinds.get(c.asset) : 'text'
    if (kind) targets.set(c, categories(source, kind))
  }
  return targets
}

function transfer(c: Clip, source: Clip, fields: Category[]) {
  const keys = new Set(fields.flatMap((option) => styleKeys[option]))
  const patch = Object.fromEntries([...keys].map((key) => [key, source[key]]))
  const result: Clip = { ...c, ...patch }
  if (fields.includes('淡入淡出')) {
    result.fadeIn = Math.min(c.length, source.fadeIn)
    result.fadeOut = Math.min(c.length, source.fadeOut)
  }
  if (fields.includes('整段关键帧')) {
    result.keyframes = source.keyframes?.map((k) => ({
      ...k,
      time: (k.time / source.length) * c.length,
    }))
  } else if (c.keyframes && (keys.has('x') || keys.has('volume'))) {
    // Static attributes take effect throughout the clip. Keep unrelated animated channels intact.
    result.keyframes = c.keyframes.map((k) => {
      const point = { ...k }
      for (const prop of properties) if (keys.has(prop)) point[prop] = source[prop]
      return point
    })
  }
  return result
}

export function pasteProperties(p: Project, source: Sample, ids: Set<string>, chosen: Category[]) {
  const targets = propertyTargets(p, source, ids)
  let count = 0
  const clips = p.clips.map((c) => {
    const fields = targets.get(c)?.filter((key) => chosen.includes(key))
    if (!fields?.length) return c
    count++
    return transfer(c, source.clip, fields)
  })
  return { count, clips }
}
