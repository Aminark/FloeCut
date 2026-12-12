import { expect, it } from 'vitest'
import { makeClip, split } from '../src/model'
import {
  applyTrackTransitions,
  nextClip,
  previousClip,
  transitionFrame,
  transitionLength,
} from '../src/transitions'

const transition = { type: 'push', duration: 1.5 } as const
const left = makeClip('main', 0, 3, { offset: 1.2, rate: 1.5 })
const right = makeClip('main', 3, 2, { transition, offset: 0.7 })
const overlay = makeClip('overlay', 0, 3)
const gap = makeClip('main', 5.01, 2, { transition })
const clips = [overlay, gap, right, left]

it('只连接同一轨道上首尾相接的镜头，无视数组顺序', () => {
  expect(previousClip(right, clips)).toBe(left)
  expect(nextClip(left, clips)).toBe(right)
  expect(nextClip(right, clips)).toBeUndefined()
  expect(transitionFrame(gap, clips, 0.5)).toBeUndefined()
})

it('转场从切点开始，结束后不再合成上一帧', () => {
  expect(transitionFrame(right, clips, -0.01)).toBeUndefined()
  expect(transitionFrame(right, clips, 0)?.progress).toBe(0)
  expect(transitionFrame(right, clips, 0.75)).toEqual({ previous: left, type: 'push', progress: 0.5 })
  expect(transitionFrame(right, clips, 1.5)).toBeUndefined()
})

it('片段变短后转场不越界，分割不会给新切点重复添加转场', () => {
  const [head, tail] = split(right, 3.5)!
  expect(transitionLength(head)).toEqual(0.5)
  expect(transitionLength(tail)).toEqual(0)
})

it('批量替换与清空限于目标轨道，保留时间、源入点和非相邻片段', () => {
  const replacement = { type: 'dissolve', duration: 0.6 } as const
  const next = applyTrackTransitions(clips, 'main', replacement)
  expect(next).toEqual([overlay, gap, { ...right, transition: replacement }, left])
  expect(right.transition).toEqual(transition)
  const cleared = applyTrackTransitions(next, 'main')
  expect(cleared.every((c) => !c.transition)).toBe(true)
})
