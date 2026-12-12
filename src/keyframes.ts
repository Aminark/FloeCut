import type { Clip } from './model'

export const properties = ['x', 'y', 'scale', 'rotation', 'opacity', 'volume'] as const
export type Keyframe = Pick<Clip, (typeof properties)[number]> & { time: number }
export type Easing = 'linear' | 'smooth' | 'hold'
const tolerance = 1 / 60 - 1e-7

export function keyTime(c: Clip, time: number) {
  const local = Math.min(c.length, Math.max(0, time - c.start))
  return c.keyframes?.find((k) => Math.abs(local - k.time) < tolerance)?.time ?? local
}

export function pose(c: Clip, time: number): Keyframe {
  const { x, y, scale, rotation, opacity, volume } = c
  return { time, x, y, scale, rotation, opacity, volume }
}

export function evaluateClip(c: Clip, local: number): Clip {
  const keys = c.keyframes
  if (!keys?.length) return c
  const i = keys.findIndex((k) => k.time > local)
  const a = keys[i < 0 ? keys.length - 1 : Math.max(0, i - 1)]
  const b = i > 0 ? keys[i] : a
  const t = a === b ? 0 : (local - a.time) / (b.time - a.time)
  const weight = c.easing === 'hold' ? 0 : c.easing === 'smooth' ? t * t * (3 - 2 * t) : t
  const result = { ...c }
  for (const k of properties) result[k] = a[k] + (b[k] - a[k]) * weight
  return result
}

export function insertKey(c: Clip, time: number, changes: Partial<Clip> = {}) {
  const key = pose({ ...evaluateClip(c, time), ...changes }, time)
  return [...(c.keyframes ?? []).filter((k) => Math.abs(k.time - time) >= tolerance), key].sort(
    (a, b) => a.time - b.time,
  )
}

export function sliceKeys(c: Clip, from: number, to: number) {
  const keys = c.keyframes
  if (!keys?.length) return
  const inRange = keys.filter((k) => k.time >= from && k.time <= to)
  // Only synthesize a boundary when a cut intersects an interpolation.
  for (const time of [from, to]) {
    if (
      time > keys[0].time &&
      time < keys.at(-1)!.time &&
      !inRange.some((k) => Math.abs(k.time - time) < 1e-7)
    )
      inRange.push(pose(evaluateClip(c, time), time))
  }
  if (!inRange.length) return [pose(evaluateClip(c, from), 0)]
  return inRange.sort((a, b) => a.time - b.time).map((k) => ({ ...k, time: k.time - from }))
}

export function changeClip(c: Clip, props: Partial<Clip>, time: number): Clip {
  const next = { ...c, ...props }
  if (props.motion !== undefined) next.motionRange = undefined
  if (c.keyframes?.length && !('keyframes' in props)) {
    if (properties.some((name) => name in props)) next.keyframes = insertKey(c, keyTime(c, time), props)
    if (props.length !== undefined) {
      next.keyframes =
        props.rate !== undefined
          ? c.keyframes.map((k) => ({ ...k, time: (k.time * next.length) / c.length }))
          : sliceKeys(c, 0, next.length)
    }
  }
  return next
}
