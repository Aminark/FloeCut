import { describe, it, expect } from 'vitest'
import { blankProject, makeClip, split, trim, workRange } from '../src/model'
import { changeClip, evaluateClip, insertKey, pose } from '../src/keyframes'
import { croppedRect, keyPixels } from '../src/effects'
import { duplicateGroup, removeClips, shiftClips } from '../src/groups'

describe('关键帧', () => {
  const a = makeClip('main', 10, 4)
  const c = { ...a, keyframes: [pose(a, 0), pose({ ...a, x: 120, scale: 200, volume: 0 }, 4)] }

  it('两个关键帧间可以变速、平滑移动或保持上一个值', () => {
    expect(evaluateClip(c, 2)).toMatchObject({ x: 60, scale: 150, volume: 50 })
    expect(evaluateClip({ ...c, easing: 'smooth' }, 1).x).toBeCloseTo(18.75)
    expect(evaluateClip({ ...c, easing: 'hold' }, 2).scale).toBe(100)
    expect(evaluateClip(c, 6).scale).toBe(200)
    expect(evaluateClip(c, -3).volume).toBe(100)
  })
  it('修改动画属性会在当前位置写入关键帧，重复修改不会添加重叠帧', () => {
    const changed = changeClip(c, { y: 300 }, 12)
    expect(changed.keyframes?.[1]).toMatchObject({ time: 2, y: 300, x: 60, scale: 150, volume: 50 })
    expect(insertKey(changed, 2.001)).toHaveLength(3)
    expect(changeClip(changed, { length: 2, rate: 2 }, 11).keyframes?.map((k) => k.time)).toEqual([
      0, 1, 2,
    ])
  })
  it('切点两侧初值一致，裁剪后局部时间从新入点重算', () => {
    const [left, right] = split(c, 11)!
    expect(evaluateClip(left, 1).x).toBe(evaluateClip(right, 0).x)
    expect(evaluateClip(right, 2).x).toBe(90)
    const cut = trim(c, 'left', 11, undefined, [])
    expect(cut.keyframes?.map((k) => k.time)).toEqual([0, 3])
    expect(evaluateClip(cut, 0).volume).toBe(75)
    expect(evaluateClip(trim(cut, 'right', 12, undefined, []), 1).x).toBe(60)
  })
})

describe('多选与导出范围', () => {
  const a = makeClip('main', 1, 3),
    b = makeClip('titles', 2, 2),
    d = makeClip('main', 5, 1)
  const p = { ...blankProject(), clips: [a, b, d] }
  const ids = new Set([a.id, b.id])
  it('多轨移动保持相对间距，并被零点和未选片段阻挡', () => {
    expect(shiftClips(p, ids, -20).map((c) => c.start)).toEqual([0, 1, 5])
    expect(shiftClips(p, ids, 3).map((c) => c.start)).toEqual([2, 3, 5])
    const tracks = p.tracks.map((t) => ({ ...t, locked: t.id === 'titles' }))
    expect(shiftClips({ ...p, tracks }, ids, 1)).toBe(p.clips)
  })
  it('批量复制生成独立片段，批量删除只闭合对应轨道', () => {
    const group = duplicateGroup(p, [a, b], 4)!
    expect(group.duplicate.map((c) => c.start)).toEqual([4, 5])
    expect(group.duplicate[0].id).not.toBe(a.id)
    expect(group.clips.find((c) => c.id === d.id)?.start).toBe(8)
    expect(removeClips(p.clips, [a, b], true)[0].start).toBe(2)
    expect(removeClips(p.clips, [a, b], false)[0].start).toBe(5)
  })
  it('选段自动限制在当前项目总时长内，忽略无效区间', () => {
    expect(workRange({ ...p, range: { start: 2 } })).toEqual({ start: 2, end: 6 })
    expect(workRange({ ...p, range: { end: 4 } })).toEqual({ start: 0, end: 4 })
    expect(workRange({ ...p, range: { start: 2, end: 90 } })).toEqual({ start: 2, end: 6 })
    expect(workRange({ ...p, range: { start: 4, end: 2 } })).toBeUndefined()
  })
})
it('按百分比裁剪源画面，抠像保留非目标色和原有透明像素', () => {
  const c = makeClip('main', 0, 1, { crop: { top: 10, bottom: 15, left: 25, right: 10 } })
  expect(croppedRect(c, 200, 100)).toEqual({ x: 50, y: 10, sw: 130, sh: 75 })
  const pixels = new Uint8ClampedArray([0, 255, 0, 255, 255, 0, 0, 180, 0, 0, 0, 0])
  keyPixels(pixels, '#00ff00', 35)
  expect([...pixels]).toEqual([0, 255, 0, 0, 255, 0, 0, 180, 0, 0, 0, 0])
})
