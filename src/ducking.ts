import { decodeSound, gainAt } from './audio'
import { evaluateClip, pose, properties, type Keyframe } from './keyframes'
import { clamp, end, lockedTrack, type Asset, type Clip, type Project } from './model'
import { envelope } from './roughAudio'
import type { Span } from './scriptTiming'

export const duckingDefaults = {
  duckLevel: 25, // Percentage of the music clip's base volume
  threshold: -36, // dBFS
  attack: 0.25,
  release: 0.45,
  hold: 0.5,
}
export type DuckingOptions = Partial<typeof duckingDefaults>
type SpeechSignal = { start: number; length: number; levels: Float32Array }
type Source = { clip: Clip; asset: Asset }

// Keep just 100 RMS values per second so adjustments never require another decode.
export function speechSignal(pcm: Parameters<typeof envelope>[0], clip: Clip): SpeechSignal {
  const { start } = clip
  if (clip.volume <= 0 || clip.offset * pcm.sampleRate >= pcm.length)
    return { start, length: 0, levels: new Float32Array() }
  const { levels, length } = envelope(pcm, clip)
  for (let i = 0; i < levels.length; i++) {
    const midpoint = (i / 100 + Math.min(length, (i + 1) / 100)) / 2
    levels[i] *= gainAt(clip, midpoint)
  }
  return { start, length, levels }
}

export async function analyzeSpeech(sources: Source[], signal?: AbortSignal) {
  const assets = new Map<Asset, Clip[]>()
  for (const { asset, clip } of sources) {
    if (clip.volume <= 0) continue
    if (!assets.has(asset)) assets.set(asset, [])
    assets.get(asset)!.push(clip)
  }
  const signals: SpeechSignal[] = []
  let skipped = 0
  // A split track can reuse one recording many times. Decode one file at a time.
  for (const [asset, clips] of assets) {
    signal?.throwIfAborted()
    const pcm = await decodeSound(asset).catch(() => undefined)
    signal?.throwIfAborted()
    if (!pcm) {
      skipped += clips.length
      continue
    }
    for (const clip of clips) signals.push(speechSignal(pcm, clip))
  }
  return { signals, skipped }
}

export function mergeSpeechSpans(spans: readonly Span[], hold = duckingDefaults.hold) {
  const merged: Span[] = []
  const sorted = spans
    .filter((s) => Number.isFinite(s.start) && Number.isFinite(s.end) && s.end > s.start)
    .sort((a, b) => a.start - b.start)
  for (const span of sorted) {
    const last = merged.at(-1)
    if (last && (span.start <= last.end || span.start - last.end < hold - 1e-7))
      last.end = Math.max(last.end, span.end)
    else merged.push({ ...span })
  }
  return merged
}

export function detectSpeech(signals: SpeechSignal[], options: DuckingOptions = {}) {
  const threshold = 10 ** ((options.threshold ?? duckingDefaults.threshold) / 20)
  const spans: Span[] = []
  for (const { start, length, levels } of signals) {
    let i = 0
    while (i < levels.length) {
      if (levels[i] < threshold) {
        i++
        continue
      }
      const from = i++
      while (i < levels.length && levels[i] >= threshold) i++
      spans.push({ start: start + from / 100, end: start + Math.min(length, i / 100) })
    }
  }
  return mergeSpeechSpans(spans, options.hold)
}

// Preview counts the portion of speech that actually overlaps the selected music.
export function duckingSummary(targets: Clip[], spans: Span[]) {
  const music = mergeSpeechSpans(
    targets.map((c) => ({ start: c.start, end: end(c) })),
    0,
  )
  const speech = mergeSpeechSpans(spans, 0)
  let count = 0,
    seconds = 0,
    i = 0
  for (const m of music) {
    while (i < speech.length && speech[i].end <= m.start) i++
    for (let j = i; j < speech.length && speech[j].start < m.end; j++) {
      seconds += Math.min(m.end, speech[j].end) - Math.max(m.start, speech[j].start)
      count++
    }
  }
  const total = music.reduce((sum, s) => sum + (s.end - s.start), 0)
  return { count, seconds, coverage: total ? seconds / total : 0 }
}

const tolerance = 1 / 60 - 1e-7

export function resetTargetVolume(clip: Clip): Clip {
  const keys = clip.keyframes
  if (!keys?.some((k) => k.volume !== clip.volume)) return clip
  const animated = keys.some((k) => properties.some((p) => p !== 'volume' && k[p] !== clip[p]))
  return {
    ...clip,
    keyframes: animated ? keys.map((k) => ({ ...k, volume: clip.volume })) : undefined,
  }
}

// A whole music lane is one edit. Reapplying the same settings should not add
// another undo step, and a stale preview cannot update a replaced clip.
export function duckingEdits(project: Project, targets: Clip[], preview?: Map<Clip, Keyframe[]>) {
  const selected = new Set(targets)
  if (targets.some((c) => lockedTrack(project, c))) return
  const clips = project.clips.map((clip) => {
    if (!selected.has(clip)) return clip
    if (!preview) return resetTargetVolume(clip)
    const keyframes = preview.get(clip)
    if (!keyframes) return clip
    const old = clip.keyframes
    if (
      old?.length === keyframes.length &&
      old.every(
        (k, i) => k.time === keyframes[i].time && properties.every((p) => k[p] === keyframes[i][p]),
      )
    )
      return clip
    return { ...clip, keyframes }
  })
  if (clips.some((clip, i) => clip !== project.clips[i])) return clips
}

export function buildDuckingKeyframes(
  target: Clip,
  speechSpans: readonly Span[],
  options: DuckingOptions = {},
): Keyframe[] {
  const settings = { ...duckingDefaults, ...options }
  const attack = Math.max(1 / 60, settings.attack)
  const release = Math.max(1 / 60, settings.release)
  const base = target.volume
  const low = (base * clamp(settings.duckLevel, 0, 90)) / 100
  // Include ramp tails across a cut between consecutive music clips.
  const spans = mergeSpeechSpans(speechSpans, settings.hold)
    .filter((s) => s.start - attack < end(target) && s.end + release > target.start)
    .map((s) => ({ start: s.start - target.start, end: s.end - target.start }))
  if (!spans.length || base <= 0) return target.keyframes ?? []

  // Clip-local knots of the lower envelope of the attack and release ramps.
  // When ramps overlap there is just one partial recovery, never a spike to full volume.
  const knots = [
    { time: 0, priority: 1 },
    { time: target.length, priority: 1 },
  ]
  function add(time: number, priority: number) {
    if (time >= 0 && time <= target.length) knots.push({ time, priority })
  }
  let previous: Span | undefined
  for (const span of spans) {
    if (previous && span.start - previous.end < attack + release) {
      const gap = span.start - previous.end
      add(previous.end + (gap * release) / (attack + release), 0)
    } else {
      if (previous) add(previous.end + release, 0)
      add(span.start - attack, 0)
    }
    add(span.start, 2)
    add(span.end, 2)
    previous = span
  }
  add(spans.at(-1)!.end + release, 0)
  const clip = resetTargetVolume(target)
  for (const key of clip.keyframes ?? []) add(key.time, 3)
  knots.sort((a, b) => a.time - b.time)
  const distinct: typeof knots = []
  for (const knot of knots) {
    const last = distinct.at(-1)
    if (!last || knot.time - last.time >= tolerance) distinct.push(knot)
    else if (knot.priority > last.priority) distinct[distinct.length - 1] = knot
  }

  const result: Keyframe[] = []
  let index = 0
  for (const { time } of distinct) {
    while (index < spans.length && spans[index].end < time) index++
    const before = spans[index - 1]
    const after = spans[index]
    const recovery = before ? (time - before.end) / release : 1
    const lead = after ? (after.start - time) / attack : 1
    const volume = low + (base - low) * clamp(Math.min(recovery, lead), 0, 1)
    // Easing is shared across channels. Sample ramps at project frame rate for
    // hold interpolation so a gain change never alters the other channels' easing.
    const last = result.at(-1)
    if (clip.easing === 'hold' && last && Math.abs(last.volume - volume) > 1e-7) {
      const steps = Math.ceil((time - last.time) * 30)
      for (let j = 1; j < steps; j++) {
        const at = last.time + ((time - last.time) * j) / steps
        const level = last.volume + ((volume - last.volume) * j) / steps
        result.push({ ...pose(evaluateClip(clip, at), at), volume: level })
      }
    }
    result.push({ ...pose(evaluateClip(clip, time), time), volume })
  }
  return result
}
