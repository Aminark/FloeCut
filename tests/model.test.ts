import { describe, expect, it } from 'vitest'
import {
  dimensions,
  end,
  inside,
  makeClip,
  motionProgress,
  nearest,
  place,
  split,
  timecode,
  trim,
  type Asset,
} from '../src/model'

describe('分割', () => {
  it('连续切分同一镜头后推拉进度不中断', () => {
    const original = makeClip('main', 1, 10, { motion: 'zoom-in' })
    const [, rest] = split(original, 4)!
    const [middle, last] = split(rest, 8)!
    expect(motionProgress(middle, 0)).toBeCloseTo(0.3)
    expect(motionProgress(middle, 4)).toBeCloseTo(motionProgress(last, 0))
    expect(motionProgress(last, 1)).toBeCloseTo(0.8)
  })
  it.each([0.5, 2])('%s 倍速下切点两侧的原素材连续，淡入淡出只保留在外侧', (rate) => {
    const clip = makeClip('main', 5, 6, { offset: 3, rate, fadeIn: 1, fadeOut: 1 })
    const [left, right] = split(clip, 7)!
    expect(left).toMatchObject({ length: 2, offset: 3, fadeIn: 1, fadeOut: 0 })
    expect(right).toMatchObject({ start: 7, length: 4, offset: 3 + 2 * rate, fadeIn: 0, fadeOut: 1 })
    expect(right.id).not.toBe(left.id)
    expect(inside(left, 7)).toBe(false)
    expect(inside(right, 7)).toBe(true)
    expect(end(right)).toBe(end(clip))
  })

  it('两侧至少各保留一帧', () => {
    const clip = makeClip('main', 3, 2)
    expect(split(clip, 3)).toBeNull()
    expect(split(clip, 5 - 1 / 60)).toBeNull()
    expect(split(clip, 3 + 1 / 30)).not.toBeNull()
  })
})

describe('裁剪', () => {
  const video: Asset = { id: 'sea', name: 'sea.mp4', kind: 'video', src: 'sea.mp4', duration: 16 }
  const clip = makeClip('main', 5, 4, { asset: video.id, offset: 4, rate: 2 })

  it('按播放速度限制可延展的源范围', () => {
    expect(trim(clip, 'left', 0, video, [])).toMatchObject({ start: 3, length: 6, offset: 0 })
    expect(trim(clip, 'right', 20, video, [])).toMatchObject({ start: 5, length: 6, offset: 4 })
  })

  it('遇到同轨相邻片段时停止，不受其他轨道限制', () => {
    const clips = [makeClip('main', 0, 4), makeClip('main', 10, 1), makeClip('music', 0, 5)]
    expect(trim(clip, 'left', 0, video, clips)).toMatchObject({ start: 4, length: 5, offset: 2 })
    expect(trim(clip, 'right', 20, video, clips).length).toBe(5)
  })

  it('拖过另一端时仍保留一帧', () => {
    expect(trim(clip, 'left', 12, video, []).length).toBeCloseTo(1 / 30)
    expect(trim(clip, 'right', 0, video, []).length).toBeCloseTo(1 / 30)
  })
})

it('插入时只顺延同轨碰到的片段，到足够大的空隙为止', () => {
  const first = makeClip('main', 2, 3)
  const second = makeClip('main', 5, 1)
  const last = makeClip('main', 10, 2)
  const music = makeClip('music', 2, 8)
  const added = makeClip('main', 2, 2)
  const result = place([last, second, music, first], added)
  expect(result).toHaveLength(5)
  expect(result).toEqual(
    expect.arrayContaining([added, music, last, { ...first, start: 4 }, { ...second, start: 7 }]),
  )
  expect(first.start).toBe(2)
})

it('精确吸附优先，缩放后按屏幕距离决定是否吸附', () => {
  expect(nearest(2, [2, 2.1], 50)).toBe(2)
  expect(nearest(2, [1.9, 2.05], 50)).toBe(2.05)
  expect(nearest(2, [2.05], 200)).toBe(2)
})

it('按每秒 30 帧进位，长视频简略时码保留小时', () => {
  expect(timecode(60 - 1 / 30)).toBe('00:00:59:29')
  expect(timecode(59.999)).toBe('00:01:00:00')
  expect(timecode(62, false)).toBe('01:02')
  expect(timecode(3662, false)).toBe('01:01:02')
})

it('按短边计算横屏、竖屏与方形画幅，输出尺寸取偶数', () => {
  expect(dimensions('16:9')).toEqual([1280, 720])
  expect(dimensions('9:16', 1080)).toEqual([1080, 1920])
  expect(dimensions('1:1')).toEqual([720, 720])
  expect(dimensions('21:9', 640)).toEqual([1494, 640])
})
