import { describe, expect, it } from 'vitest'
import { duration, end, music, sample, type Asset, type Project } from '../src/model'
import { buildSequence, moveShot, themes } from '../src/sequence'
import { createBackup, readBackup } from '../src/backup'

const shots = sample().assets.filter((a) => a.kind === 'image')
const video: Asset = {
  kind: 'video',
  id: 'local',
  src: 'blob:old',
  name: 'local.webm',
  duration: 1.117,
  file: new File(['local'], 'local.webm', { type: 'video/webm' }),
}
const settings = {
  shots,
  title: '我的第一支短片',
  theme: themes[0],
  ratio: '9:16' as const,
  seconds: 4,
  soundtrack: music[0],
  original: false,
}
function lane(p: Project, kind: string) {
  return p.clips.filter((c) => p.tracks.find((t) => t.id === c.track)?.kind === kind)
}

describe('一键成片', () => {
  it('三种风格分配独立的转场、运镜、文字和配乐', () => {
    for (const theme of themes) {
      const p = buildSequence({ ...settings, theme })
      const visual = lane(p, 'visual')
      expect(p.ratio).toBe('9:16')
      expect(visual.map((c) => c.start)).toEqual([0, 4, 8, 12, 16])
      expect(visual[0].transition).toBeUndefined()
      expect(visual[1].transition?.type).toBe(theme.join)
      expect(visual[1].motion).toBe(theme.motion[1])
      expect(lane(p, 'text')[0]).toMatchObject({ text: settings.title, caption: theme.caption })
      expect(lane(p, 'audio')[0]).toMatchObject({ length: 20, asset: music[0].id })
    }
  })
  it('不改变原始顺序，越界时不移动', () => {
    const next = moveShot(shots, 1, -1)
    expect(next.slice(0, 2)).toEqual([shots[1], shots[0]])
    expect(moveShot(next, 0, -1)).toBe(next)
    expect(moveShot(next, 0, 1)).toEqual(shots)
  })
  it('短视频有效时长向下对齐帧，镜头之间无缝，配乐循环至片尾', () => {
    const p = buildSequence({ ...settings, shots: [video, ...shots], seconds: 6, original: true })
    const visual = lane(p, 'visual')
    const audio = lane(p, 'audio')
    expect(visual[0]).toMatchObject({ length: 1.1, volume: 100 })
    visual.slice(1).forEach((c, i) => expect(c.start).toBe(end(visual[i])))
    expect(audio.map((c) => c.start)).toEqual([0, 24])
    expect(end(audio.at(-1)!)).toBeCloseTo(end(visual.at(-1)!))
    expect(audio[0].volume).toBeLessThan(visual[0].volume)
    expect(duration(p)).toBeCloseTo(31.1)
  })
  it('整帧素材和循环配乐不会因浮点误差被少算一帧', () => {
    const p = buildSequence({
      ...settings,
      shots: [{ ...video, duration: 4.1 }, shots[0]],
      seconds: 6,
      soundtrack: { ...music[0], duration: 4.1 },
    })
    expect(lane(p, 'visual')[1].start).toBe(123 / 30)
    expect(lane(p, 'audio').map((c) => c.start)).toEqual([0, 123 / 30, 246 / 30])
  })
  it('不添加标题和配乐时只保留画面轨上的静音片段', () => {
    const p = buildSequence({ ...settings, shots: [video], soundtrack: undefined, title: '  ' })
    expect(p.clips).toHaveLength(1)
    expect(p.clips[0].volume).toBe(0)
    expect(p.assets).toHaveLength(1)
  })
  it('新项目保存原文件，不沿用旧地址，项目备份可独立恢复', async () => {
    const p = buildSequence({ ...settings, shots: [video, shots[0]] })
    expect(p.assets[0].id).not.toBe(video.id)
    expect(p.assets[0].src).toBe('')
    expect(p.assets[0].file).toBe(video.file)
    const restored = await readBackup(createBackup(p), async (file) => ({ ...video, file }))
    expect(await restored.assets[0].file?.text()).toBe('local')
    expect(lane(restored, 'visual')[0].asset).toBe(restored.assets[0].id)
    expect(video.src).toBe('blob:old')
  })
  it('拒绝空工程、没有完整帧的视频及过短的循环音频', () => {
    expect(() => buildSequence({ ...settings, shots: [] })).toThrow()
    expect(() => buildSequence({ ...settings, shots: [{ ...video, duration: 0.002 }] })).toThrow()
    expect(() => buildSequence({ ...settings, soundtrack: { ...music[0], duration: 0.08 } })).toThrow()
  })
})
