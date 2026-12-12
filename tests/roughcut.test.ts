import { describe, expect, it } from 'vitest'
import { blankProject, end, makeClip, sample } from '../src/model'
import { pose } from '../src/keyframes'
import {
  accents,
  alignPhotos,
  beatGrid,
  beatMarkers,
  closePauses,
  envelope,
  findPauses,
  splitBeats,
} from '../src/roughAudio'

const samples = (...channels: Float32Array<ArrayBuffer>[]) => ({
  numberOfChannels: channels.length,
  length: channels[0].length,
  sampleRate: 1000,
  getChannelData: (n: number) => channels[n],
})

describe('检测和剪掉静音', () => {
  it('按变速后的时间检测选区，不会将仅有一个声道发声的部分误剪', () => {
    const left = new Float32Array(9000)
    const right = left.slice().fill(0.3, 1000, 3000).fill(0.3, 5000, 7000)
    const c = makeClip('music', 3, 3, { offset: 1, rate: 2 })
    const signal = envelope(samples(left, right), c)
    expect(findPauses(signal, -38, 0.45, 0.1)).toEqual([{ start: 1.1, stop: 1.9 }])
    expect(findPauses(signal, -38, 1.1, 0)).toEqual([])
    expect(findPauses(signal, -38, 0.5, 0.5)).toEqual([])
  })
  it('首尾留白只在靠近声音的一侧生效，整段无声不删除', () => {
    const c = makeClip('music', 3, 3)
    const pcm = new Float32Array(3000)
    expect(findPauses(envelope(samples(pcm), c), -40, 0.3, 0)).toEqual([])
    pcm.fill(0.08, 1000, 2000)
    const gaps = findPauses(envelope(samples(pcm), c), -40, 0.3, 0.1)
    expect(gaps).toEqual([
      { start: 0, stop: 0.9 },
      { start: 2.1, stop: 3 },
    ])
    const p = blankProject()
    p.clips = [c]
    const clips = closePauses(p, c, gaps)!
    expect(clips).toHaveLength(1)
    expect(clips[0].id).toBe(c.id)
    expect(clips[0].offset).toBeCloseTo(0.9)
    expect(clips[0].length).toBeCloseTo(1.2)
    expect(clips[0].start).toBe(3)
  })
  it('所选停顿一次合拢，保留原始偏移、速率、关键帧和后续片段间距', () => {
    const p = blankProject()
    const a = makeClip('main', 2, 5, { offset: 1, rate: 2 })
    a.keyframes = [pose(a, 0), { ...pose(a, 5), scale: 200 }]
    const b = makeClip('main', 9, 3)
    const other = makeClip('music', 8, 2)
    p.clips = [a, b, other]
    const cuts = [
      { start: 1, stop: 2 },
      { start: 3, stop: 4 },
    ]
    const result = closePauses(p, a, cuts)!
    expect(result.map((c) => c.start)).toEqual([2, 3, 4, 7, 8])
    expect(result.map((c) => c.offset)).toEqual([1, 5, 9, 0, 0])
    expect(result[2].keyframes?.[0].scale).toBeCloseTo(180)
    expect(result[4]).toBe(other)
    expect(p.clips[1].start).toBe(9)
    expect(p.clips[0].length).toBe(5)
    expect(closePauses(p, a, [{ start: 0, stop: 5 }])).toBeUndefined()
    p.tracks[1].locked = true
    expect(closePauses(p, a, cuts)).toBeUndefined()
  })
})

describe('音乐卡点', () => {
  it('重拍检测排除裁掉的声音，支持非等距节拍和静音', () => {
    const pcm = new Float32Array(4000)
    const c = makeClip('music', 10, 2, { offset: 1 })
    expect(accents(envelope(samples(pcm), c), 55)).toEqual([])
    for (const hit of [300, 1100, 1700, 2100, 2800, 3300]) pcm.fill(0.8, hit, hit + 10)
    expect(accents(envelope(samples(pcm), c), 55)).toEqual([0.1, 0.7, 1.1, 1.8])
  })
  it('固定速度支持首拍偏移，重复加标记时保留现有点', () => {
    const times = beatGrid(2, 120, 0.2)
    expect(times).toEqual([0.2, 0.7, 1.2, 1.7])
    expect(beatMarkers([0.1, 0.2], times)).toEqual([0.1, ...times])
    expect(beatMarkers(times, times)).toEqual(times)
  })
  it('分割只作用于指定未锁定的画面轨，跳过空隙、重复点和接缝', () => {
    const p = blankProject()
    const other = makeClip('music', 0, 10)
    p.clips = [makeClip('main', 0, 2, { rate: 2, offset: 1 }), makeClip('main', 3, 2), other]
    const clips = splitBeats(p, 'main', [0, 1, 1, 2, 2.5, 3, 4, 5])
    expect(clips.map((c) => c.start)).toEqual([0, 1, 3, 4, 0])
    expect(clips[1].offset).toBe(3)
    expect(clips[4]).toBe(other)
    p.tracks[1].locked = true
    expect(splitBeats(p, 'main', [1])).toBe(p.clips)
    expect(splitBeats(p, 'music', [1])).toBe(p.clips)
  })
  it('照片切换对齐节拍，保留首尾、顺序和动画时长比例，节拍不足时不改工程', () => {
    const p = sample()
    p.clips[0].keyframes = [pose(p.clips[0], 3.2)]
    const clips = alignPhotos(p, 'main', [0, 1, 5, 9, 14, 20, 24])!
    const lane = clips.filter((c) => c.track === 'main')
    expect(lane.map((c) => c.start)).toEqual([0, 5, 9, 14, 20])
    expect(end(lane[4])).toBeCloseTo(24)
    expect(lane[0].keyframes?.[0].time).toBeCloseTo(2.5)
    expect(clips.map((c) => c.id)).toEqual(p.clips.map((c) => c.id))
    expect(alignPhotos(p, 'main', [0, 1, 1, 2, 3, 24])).toBeUndefined()
    p.assets[0].kind = 'video'
    expect(alignPhotos(p, 'main', [1, 5, 9, 14, 20])).toBeUndefined()
  })
})
