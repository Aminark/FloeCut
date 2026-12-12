import { describe, expect, it } from 'vitest'
import { audioInsert, gainAt, peakVolume, wavFile } from '../src/audio'
import { pose } from '../src/keyframes'
import { blankProject, makeClip, music } from '../src/model'
import { setLanguage } from '../src/i18n'

setLanguage('zh')

describe('独立音轨', () => {
  it('分离时保留原始入点、速度、淡入淡出、音量关键帧和音效，原片静音', () => {
    const p = blankProject()
    const sound = { low: -2, mid: 4, high: 3, highpass: true, pan: 65 }
    const video = makeClip('main', 2, 3, { offset: 4, rate: 2, fadeIn: 0.4, fadeOut: 1, sound })
    video.keyframes = [pose(video, 0), { ...pose(video, 3), volume: 40 }]
    p.clips = [video]
    const { clip, changes } = audioInsert(p, music[0], 2, video)
    expect(clip).toMatchObject({
      track: 'music',
      start: 2,
      offset: 4,
      rate: 2,
      length: 3,
      fadeIn: 0.4,
      fadeOut: 1,
      keyframes: video.keyframes,
      sound,
    })
    expect(changes.clips[0].volume).toBe(0)
    expect(changes.clips[0].keyframes!.map((k) => k.volume)).toEqual([0, 0])
    expect(gainAt(clip, 0.2)).toBeCloseTo(0.48)
    expect(gainAt(clip, 2.5)).toBeCloseTo(0.25)
    expect(p.clips[0].volume).toBe(100)
  })
  it('同一时间已有音乐时新建音轨，避免推动已有音乐', () => {
    const p = blankProject()
    p.clips = [makeClip('music', 0, 6)]
    const { changes, clip } = audioInsert(p, music[0], 4)
    expect(clip.track).not.toBe('music')
    expect(clip.start).toBe(4)
    expect(changes.clips[0]).toBe(p.clips[0])
    expect(audioInsert(p, music[0], 6).clip.track).toBe('music')
    p.tracks[2].locked = true
    expect(audioInsert(p, music[0], 6).clip.track).not.toBe('music')
  })
})

describe('音频处理', () => {
  const channels = [new Float32Array([1, 0.25, 0.2, 0]), new Float32Array([-1, 0.5, -0.4, 0])]
  const pcm = {
    getChannelData: (ch: number) => channels[ch],
    numberOfChannels: 2,
    length: 4,
    sampleRate: 48000,
  }
  it('按声道交错写入带精确长度的 16 位 WAV，必要时补静音', async () => {
    const file = wavFile(pcm, '音轨', 5)
    expect(file.name).toBe('音轨.wav')
    const data = new DataView(await file.arrayBuffer())
    expect(data.getUint32(4, true)).toBe(file.size - 8)
    expect(data.getUint16(22, true)).toBe(2)
    expect(data.getUint32(24, true)).toBe(48000)
    expect(data.getUint32(40, true)).toBe(20)
    expect(data.getInt16(44, true)).toBe(32767)
    expect(data.getInt16(46, true)).toBe(-32768)
    expect(data.getUint32(60, true)).toBe(0)
  })
  it('仅统计裁剪范围内两声道的峰值，并检测无声片段', () => {
    const clip = makeClip('music', 0, 1 / 48000, { offset: 1 / 48000, rate: 2 })
    expect(peakVolume(pcm, clip)).toBe(178)
    expect(() => peakVolume(pcm, { ...clip, offset: 3 / 48000 })).toThrow('没有可检测的声音')
  })
})
