import { t } from './i18n'
import { end, frame, lockedTrack, split, type Clip, type Project } from './model'

type Pcm = Pick<AudioBuffer, 'sampleRate' | 'length' | 'numberOfChannels' | 'getChannelData'>
export type Pause = { start: number; stop: number }
const minFrame = 1 / 30 - 1e-6

// 在时间线上每 10 毫秒测一次原声。采用最响声道，防止左右声道抵消造成误剪。
export function envelope(pcm: Pcm, c: Clip) {
  const speed = pcm.sampleRate * c.rate
  const length = Math.min(c.length, (pcm.length / pcm.sampleRate - c.offset) / c.rate)
  if (length <= 0)
    throw new Error(t('所选范围内没有可分析的声音', 'No audio to analyze in the selected range'))
  const count = Math.ceil(length * 100)
  const levels = new Float32Array(count)
  const attacks = new Float32Array(count)
  const lowPass = 1 - Math.exp((-2 * Math.PI * 160) / pcm.sampleRate)
  for (let ch = 0; ch < pcm.numberOfChannels; ch++) {
    const data = pcm.getChannelData(ch)
    let index = Math.round(c.offset * pcm.sampleRate)
    let low = 0,
      last = 0
    for (let i = 0; i < count; i++) {
      const from = index
      const to = Math.round(c.offset * pcm.sampleRate + Math.min(length, (i + 1) / 100) * speed)
      let total = 0,
        bass = 0
      for (; index < to; index++) {
        const x = data[index]
        total += x * x
        low += lowPass * (x - low)
        bass += low * low
      }
      const size = Math.max(1, to - from)
      const power = Math.sqrt(total / size)
      levels[i] = Math.max(levels[i], power)
      const energy = power + 1.5 * Math.sqrt(bass / size)
      attacks[i] = Math.max(attacks[i], energy - last)
      last = energy
    }
  }
  return { length, levels, attacks, clipLength: c.length }
}
export type Signal = ReturnType<typeof envelope>

export function findPauses(signal: Signal, db: number, minimum: number, padding: number) {
  const { levels, length } = signal
  const threshold = 10 ** (db / 20)
  const cuts: Pause[] = []
  let i = 0
  while (i < levels.length) {
    if (levels[i] >= threshold) {
      i++
      continue
    }
    const from = i / 100
    while (i < levels.length && levels[i] < threshold) i++
    const to = Math.min(i / 100, length)
    if (to - from + 1e-6 < minimum || (!from && to === length)) continue
    // 只向静音内部取整，留下可编辑的间隙，避免伤及相邻人声。
    const left = from ? Math.ceil((from + padding) * 30 - 1e-6) / 30 : 0
    const right = to === length ? length : Math.floor((to - padding) * 30 + 1e-6) / 30
    const stop =
      to === length && signal.clipLength === length
        ? length
        : Math.min(signal.clipLength - 1 / 30, right)
    if (stop - left >= minFrame) cuts.push({ start: left, stop })
  }
  return cuts
}

// 使用与手动切割相同的规则，分割完成后一次性移动同轨后续片段。
export function closePauses(p: Project, clip: Clip, cuts: Pause[]) {
  if (!cuts.length || !p.clips.includes(clip) || lockedTrack(p, clip)) return
  const kept: Clip[] = []
  let tail: Clip | undefined = clip
  let removed = 0
  for (const cut of cuts) {
    const start = clip.start + cut.start
    const stop = clip.start + cut.stop
    if (!tail || start < tail.start - 1e-6 || stop - start < minFrame || stop > end(clip) + 1e-6) return
    if (start > tail.start + 1e-6) {
      const pair = split(tail, start)
      if (!pair) return
      kept.push({ ...pair[0], start: pair[0].start - removed })
      tail = pair[1]
    }
    if (stop < end(clip) - 1e-6) {
      const next = split(tail, stop)
      if (!next) return
      tail = next[1]
    } else tail = undefined
    removed += stop - start
  }
  if (tail) kept.push({ ...tail, start: tail.start - removed })
  if (!kept.length) return
  Object.assign(kept[0], {
    id: clip.id,
    start: clip.start,
    fadeIn: clip.fadeIn,
    transition: clip.transition,
  })
  kept[kept.length - 1].fadeOut = clip.fadeOut
  return p.clips.flatMap((c) => {
    if (c === clip) return kept
    return c.track === clip.track && c.start >= end(clip) - 1e-6 ? { ...c, start: c.start - removed } : c
  })
}

// 比较局部起音能量，用附近最明显的瞬态作为打点位置，允许乐曲中途变速。
export function accents({ attacks }: Signal, sensitivity: number) {
  const sums = new Float64Array(attacks.length + 1)
  for (let i = 0; i < attacks.length; i++) sums[i + 1] = sums[i] + attacks[i] ** 2
  const peaks: number[] = []
  for (let i = 0; i < attacks.length; i++) {
    const lo = Math.max(i - 50, 0)
    const hi = Math.min(i + 51, attacks.length)
    const rms = Math.sqrt((sums[hi] - sums[lo]) / Math.max(hi - lo, 50))
    if (attacks[i] < Math.max(0.002, rms * (4 - sensitivity * 0.032))) continue
    const prev = peaks.at(-1)
    if (prev === undefined || i - prev >= 22) peaks.push(i)
    else if (attacks[i] > attacks[prev]) peaks[peaks.length - 1] = i
  }
  return peaks.map((i) => i / 100)
}

export function beatGrid(length: number, bpm: number, offset: number) {
  const times: number[] = []
  if (
    !Number.isFinite(length) ||
    !Number.isFinite(bpm) ||
    bpm <= 0 ||
    offset < 0 ||
    !Number.isFinite(offset)
  )
    return times
  for (let i = 0; ; i++) {
    const time = offset + (i * 60) / bpm
    if (time >= length) break
    times.push(time)
  }
  return times
}

export function beatMarkers(markers: number[], times: number[]) {
  const seen = new Set(markers.map(frame))
  const result = [...markers]
  for (const t of times) {
    if (seen.has(frame(t))) continue
    result.push(frame(t))
    seen.add(frame(t))
  }
  return result.sort((a, b) => a - b)
}

function editableVideo(p: Project, id: string) {
  return p.tracks.some((t) => t.id === id && !t.locked && t.kind === 'visual')
}

export function splitBeats(p: Project, track: string, times: number[]) {
  if (!editableVideo(p, track)) return p.clips
  const lane = p.clips.filter((c) => c.track === track).sort((a, b) => a.start - b.start)
  const pieces = new Map<Clip, Clip[]>()
  let cursor = 0
  for (const c of lane) {
    let tail = c
    const parts = []
    while (cursor < times.length && times[cursor] < end(c)) {
      const pair = split(tail, frame(times[cursor++]))
      if (!pair) continue
      parts.push(pair[0])
      tail = pair[1]
    }
    if (parts.length) pieces.set(c, [...parts, tail])
  }
  return p.clips.flatMap((c) => pieces.get(c) ?? c)
}

// 用距离理想分镜时长最近的节拍来换图，为后面的照片各留一个切点。
export function alignPhotos(p: Project, track: string, times: number[]) {
  if (!editableVideo(p, track)) return
  const photos = new Set(p.assets.filter((a) => a.kind === 'image').map((a) => a.id))
  const lane = p.clips.filter((c) => c.track === track).sort((a, b) => a.start - b.start)
  if (lane.length < 2 || lane.some((c) => !c.asset || !photos.has(c.asset))) return
  const start = lane[0].start
  const stop = end(lane.at(-1)!)
  const points = [...new Set(times.map(frame))].filter(
    (t) => t - start >= minFrame && stop - t >= minFrame,
  )
  if (points.length < lane.length - 1) return
  const aligned = new Map<Clip, Clip>()
  let prev = start,
    cursor = 0
  for (const [i, c] of lane.entries()) {
    const ideal = start + ((stop - start) * (i + 1)) / lane.length
    const last = Math.min(points.length - 1, points.length - (lane.length - 1 - i))
    while (cursor < last && Math.abs(points[cursor + 1] - ideal) < Math.abs(points[cursor] - ideal))
      cursor++
    const next = i === lane.length - 1 ? stop : points[cursor++]
    const length = next - prev
    const keyframes = c.keyframes?.map((k) => ({ ...k, time: (k.time * length) / c.length }))
    aligned.set(c, { ...c, start: prev, length, keyframes })
    prev = next
  }
  return p.clips.map((c) => aligned.get(c) ?? c)
}
