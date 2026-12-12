import { t } from './i18n'
import {
  clamp,
  dimensions,
  end,
  frame,
  makeClip,
  motionProgress,
  uid,
  type Asset,
  type Clip,
  type Project,
} from './model'
import { sliceKeys } from './keyframes'

export type EditMode = '追加' | '插入' | '覆盖' | '替换所选' | '画中画'
export interface SourceEdit {
  asset: Asset
  from: number
  to: number
  cuts: number[]
  at: number
  track: string
  selection: string
  mode: EditMode
}

const epsilon = 1e-6
const min = 1 / 30 - epsilon
function outside(clip: Clip, start: number, stop: number, insert: boolean) {
  if (end(clip) <= start + epsilon) return [clip]
  const distance = stop - start
  if (clip.start >= (insert ? start : stop) - epsilon)
    return [insert ? { ...clip, start: clip.start + distance } : clip]
  const leftLength = start - clip.start
  const left: Clip | undefined =
    leftLength >= min
      ? {
          ...clip,
          length: leftLength,
          fadeOut: 0,
          motionRange: [motionProgress(clip, 0), motionProgress(clip, leftLength)],
          keyframes: sliceKeys(clip, 0, leftLength),
        }
      : undefined
  const edge = insert ? start : stop
  const offset = edge - clip.start
  const right: Clip | undefined =
    end(clip) - edge >= min
      ? {
          ...clip,
          id: uid(),
          start: stop,
          length: end(clip) - edge,
          offset: clip.offset + offset * clip.rate,
          transition: undefined,
          fadeIn: 0,
          keyframes: sliceKeys(clip, offset, clip.length),
          motionRange: [motionProgress(clip, offset), motionProgress(clip, clip.length)],
        }
      : undefined
  return [left, right].filter((c): c is Clip => !!c)
}

// 源监视器的入出点独立于项目区间。一次提交，包含拆开旧片段和放置全部新镜头。
export function sourceEdit(project: Project, options: SourceEdit) {
  const { asset, from, to, at, cuts, selection, mode } = options
  const kind = asset.kind === 'audio' ? 'audio' : 'visual'
  const overlay = mode === '画中画'
  let tracks = project.tracks
  let lane = tracks.find((t) => t.id === options.track && t.kind === kind)
  if (overlay && kind === 'visual') {
    lane = { id: uid(), kind: 'visual', name: t('画中画', 'Picture in picture') }
    const i = tracks.findIndex((t) => t.kind === 'visual')
    tracks = [...tracks.slice(0, i), lane, ...tracks.slice(i)]
  }
  if (!lane || lane.locked)
    throw new Error(t('请选择未锁定的目标轨道', 'Choose an unlocked destination track'))
  const track = lane.id
  if (!(from >= 0 && to - from >= min) || (asset.kind !== 'image' && to > asset.duration + 1e-6))
    throw new Error(t('请至少选择一帧有效素材', 'Select at least one frame of valid media'))
  if (mode === '替换所选') {
    const old = project.clips.find((c) => c.id === selection && c.track === track)
    if (!old)
      throw new Error(t('请选择目标轨上同类型的片段', 'Select a matching clip on the destination track'))
    if (asset.kind !== 'image' && to - from < old.length * old.rate - 1e-6)
      throw new Error(
        t(
          '素材选区不够长，无法保持原片段的时长和速度',
          'Selection too short to keep the original clip’s duration and speed',
        ),
      )
    const clip = { ...old, id: uid(), asset: asset.id, offset: from }
    return { tracks, clips: project.clips.map((c) => (c === old ? clip : c)), added: [clip] }
  }
  const neighbors = project.clips.filter((c) => c.track === track)
  const start = mode === '追加' ? Math.max(0, ...neighbors.map(end)) : at
  const stop = start + (to - from)
  const clips = project.clips.flatMap((c) =>
    c.track !== track || mode === '追加' ? [c] : outside(c, start, stop, mode === '插入'),
  )
  const [w, h] = dimensions(project.ratio)
  const boundaries = [from]
  for (const cut of [...cuts].sort((a, b) => a - b)) {
    if (cut - boundaries.at(-1)! >= min && to - cut >= min) boundaries.push(cut)
  }
  boundaries.push(to)
  const added = boundaries.slice(0, -1).map((offset, i) =>
    makeClip(track, start + (offset - from), boundaries[i + 1] - offset, {
      asset: asset.id,
      offset,
      ...(overlay
        ? {
            scale: 30,
            x: 400,
            y: Math.round((400 * h) / w),
            fit: 'contain' as const,
            mask: 'rounded' as const,
          }
        : {}),
    }),
  )
  return { tracks, clips: [...clips, ...added], added }
}

// 同时比较空间色差和色彩分布，减少摇镜、平移造成的误判。
export function frameDifference(a: Uint8ClampedArray, b: Uint8ClampedArray) {
  const bins = new Int32Array(512)
  let delta = 0
  const index = (v: Uint8ClampedArray, i: number) =>
    ((v[i] >> 5) << 6) + ((v[i + 1] >> 5) << 3) + (v[i + 2] >> 5)
  for (let i = 0; i < a.length; i += 4) {
    bins[index(a, i)]++
    bins[index(b, i)]--
    for (let j = 0; j < 3; j++) delta += Math.abs(a[i + j] - b[i + j])
  }
  const pixels = a.length / 4
  return (
    (0.55 * delta) / (pixels * 3 * 255) +
    (0.45 * bins.reduce((sum, n) => sum + Math.abs(n), 0)) / (2 * pixels)
  )
}

export async function findScenes(
  asset: Asset,
  from: number,
  to: number,
  threshold: number,
  signal: AbortSignal,
  progress: (value: number) => void,
) {
  const video = document.createElement('video')
  video.muted = true
  video.preload = 'auto'
  const canvas = document.createElement('canvas')
  canvas.width = 48
  canvas.height = 27
  const g = canvas.getContext('2d', { willReadFrequently: true })!
  const wait = (event: string) =>
    new Promise<void>((resolve, reject) => {
      const ctrl = new AbortController()
      const finish = (err?: Error) => {
        ctrl.abort()
        clearTimeout(timer)
        if (err) reject(err)
        else resolve()
      }
      const timer = window.setTimeout(
        () =>
          finish(
            new Error(
              t(
                '读取画面超时，请缩短选区后重试',
                'Frame loading timed out. Select a shorter range and try again.',
              ),
            ),
          ),
        10000,
      )
      signal.addEventListener('abort', () => finish(signal.reason), { signal: ctrl.signal })
      video.addEventListener(event, () => finish(), { signal: ctrl.signal })
      video.addEventListener(
        'error',
        () => finish(new Error(t('无法读取视频画面', 'Could not load the video frame'))),
        { signal: ctrl.signal },
      )
    })
  const read = async (time: number) => {
    signal.throwIfAborted()
    video.currentTime = time
    if (video.seeking) await wait('seeked')
    g.drawImage(video, 0, 0, 48, 27)
    return g.getImageData(0, 0, 48, 27).data
  }
  try {
    video.src = asset.src
    await wait('loadeddata')
    let before = await read(from)
    const cuts: number[] = []
    const step = Math.max(1 / 6, (to - from) / 900)
    for (let t = from + step; t < to; t += step) {
      const after = await read(t)
      if (t - (cuts.at(-1) ?? from) >= 0.3 && frameDifference(before, after) > threshold) {
        let lo = t - step,
          hi = t
        while (hi - lo > 1 / 60) {
          const mid = (hi + lo) / 2
          if (frameDifference(before, await read(mid)) > threshold * 0.8) hi = mid
          else lo = mid
        }
        const cut = clamp(frame(hi), from, to)
        if (cut - from >= min && to - cut >= min) cuts.push(cut)
      }
      before = after
      progress((t - from) / (to - from))
    }
    return cuts
  } finally {
    video.removeAttribute('src')
    video.load()
  }
}
