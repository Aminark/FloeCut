import { describe, expect, it } from 'vitest'
import { blankProject, makeClip } from '../src/model'
import { envelope } from '../src/roughAudio'
import { captionTrack, manualTiming, sentences, spokenSpans, timeScript } from '../src/scriptTiming'

describe('文稿配字幕', () => {
  it('中英文按标点或换行断句，保留小数、短句和原文标点', () => {
    const script = '今天，\n出发！\nGo now. A 3.5 hour drive.'
    expect(sentences(script)).toEqual(['今天，', '出发！', 'Go now.', 'A 3.5 hour drive.'])
    expect(sentences(script, false)).toEqual(['今天，', '出发！', 'Go now. A 3.5 hour drive.'])
    expect(sentences('剪'.repeat(44))).toEqual(['剪'.repeat(22), '剪'.repeat(22)])
    expect(sentences('她说“出发！”公里数 1,234.5。')).toEqual(['她说“出发！”', '公里数 1,234.5。'])
    expect(sentences('\n  ')).toEqual([])
  })
  it('字幕计时尊重选区起止，按字数或平均分配时长，拒绝不足一帧的片段', () => {
    const lines = ['短句', '一条相对更长的句子']
    const range = { start: 0.5, end: 6.5 }
    const result = timeScript(lines, [range])
    expect(result[0].start).toBe(0.5)
    expect(result[0].length).toBeLessThan(result[1].length)
    expect(result[1].start + result[1].length).toBe(6.5)
    expect(timeScript(lines, [range], true).map((c) => c.length)).toEqual([3, 3])
    expect(timeScript(lines, [{ start: 0, end: 0.04 }])).toEqual([])
  })
  it('按原声停顿配时，跳过首尾静音、留出句间休止', () => {
    const data = new Float32Array(5000).fill(0.25, 500, 1500).fill(0.35, 2300, 4100)
    const signal = envelope(
      { sampleRate: 1000, length: 5000, numberOfChannels: 1, getChannelData: () => data },
      makeClip('music', 8, 5),
    )
    const spans = spokenSpans(signal, 8)
    expect(spans).toHaveLength(2)
    const [first, last] = timeScript(['第一句', '第二句'], spans)
    expect(first.start).toBeGreaterThan(8.4)
    expect(first.start + first.length).toBeLessThan(9.6)
    expect(last.start).toBeGreaterThan(10.2)
    expect(last.start + last.length).toBeLessThan(12.2)
    const split = timeScript(['第一句', '第二句', '第三句', '第四句'], spans)
    expect(split).toHaveLength(4)
    expect(split.at(-1)!.start + split.at(-1)!.length).toBeCloseTo(spans.at(-1)!.end)
    expect(spokenSpans({ ...signal, levels: new Float32Array(500) }, 8)).toEqual([])
  })
  it('逐句打点保留最后一句到结束，拒绝重复或未打完的点', () => {
    const range = { start: 2, end: 10 }
    const lines = ['甲', '乙', '丙']
    expect(manualTiming(lines, range, [3, 7]).map((c) => c.length)).toEqual([1, 4, 3])
    expect(manualTiming(lines, range, [3])).toEqual([])
    expect(manualTiming(lines, range, [3, 3])).toEqual([])
  })
  it('新建独立字幕轨道，避让已有字幕，保留已锁定轨道', () => {
    const p = blankProject()
    p.tracks[0].locked = true
    p.clips = [makeClip('titles', 3, 5, { text: 'existing', size: 42, y: 259 })]
    const added = captionTrack(p, [{ text: '新字幕', start: 4, length: 2 }])
    expect(added.tracks[1]).toBe(p.tracks[0])
    expect(added.clips[0]).toBe(p.clips[0])
    expect(added.first.track).not.toBe('titles')
    expect(added.first.y).toBeLessThan(259)
  })
})
