import { describe, expect, it } from 'vitest'
import { blankProject, makeClip, sample, type Project } from '../src/model'
import { pose } from '../src/keyframes'
import {
  changeTrack,
  laneName,
  nextPoint,
  pasteProperties,
  sampleProperties,
  trackGap,
} from '../src/trackTools'
import { setLanguage } from '../src/i18n'

setLanguage('zh')

describe('轨道管理', () => {
  it('轨道改名、复制和换序不会改原轨，副本静音且每个片段有自己的标识', () => {
    const project = sample()
    const named = { ...project, ...changeTrack(project, 'main', { name: '  海岸线  ' }) }
    const p = { ...named, ...changeTrack(named, 'main', 'duplicate') }
    const [, copy, main] = p.tracks
    expect(laneName(p.tracks, main)).toBe('海岸线')
    expect(copy).toMatchObject({ name: '海岸线 副本', muted: true })
    expect(p.clips.filter((c) => c.track === copy.id).map((c) => c.start)).toEqual(
      project.clips.filter((c) => c.track === 'main').map((c) => c.start),
    )
    expect(new Set(p.clips.map((c) => c.id)).size).toBe(p.clips.length)
    expect(changeTrack(p, copy.id, 'down')!.tracks[1]).toBe(main)
    expect(changeTrack(p, main.id, 'up')!.tracks[2]).toBe(copy)
    expect(changeTrack(p, copy.id, 'remove')).toEqual({ tracks: named.tracks, clips: project.clips })
    expect(project.tracks).toEqual(blankProject().tracks)
  })
  it('拒绝删除最后一条同类轨道、跨类型换序或修改锁定轨道', () => {
    const p = blankProject()
    p.clips.push(makeClip('titles', 0, 1), makeClip('main', 0, 1))
    expect(changeTrack(p, 'main', 'clear')).toMatchObject({ tracks: p.tracks, clips: [p.clips[0]] })
    expect(changeTrack(p, 'main', 'remove')).toBeUndefined()
    expect(changeTrack(p, 'main', 'up')).toBeUndefined()
    p.tracks.splice(1, 0, { kind: 'visual', id: 'top', locked: true })
    expect(changeTrack(p, 'main', 'up')).toBeUndefined()
    expect(changeTrack(p, 'top', 'remove')).toBeUndefined()
    expect(changeTrack(p, 'top', { name: 'a' })).toBeUndefined()
    expect(changeTrack(p, 'top', 'duplicate')).toBeUndefined()
  })
  it('只合拢点击的间隙，后续片段同步左移，其他轨道保持原位', () => {
    const p = blankProject()
    p.clips = [
      makeClip('main', 3, 1),
      makeClip('titles', 4, 2),
      makeClip('main', 8, 1),
      makeClip('main', 7, 1),
    ]
    expect(trackGap(p, 'main', 5)?.clips.map((c) => c.start)).toEqual([3, 4, 5, 4])
    expect(trackGap(p, 'main', 1)?.clips.map((c) => c.start)).toEqual([0, 4, 5, 4])
    expect(trackGap(p, 'main', 3.5)).toBeUndefined()
    expect(trackGap(p, 'main', 10)).toBeUndefined()
    p.tracks[1].locked = true
    expect(trackGap(p, 'main', 4)).toBeUndefined()
  })
  it('从无序标记及剪辑点向两侧查找最近位置，越界时停止', () => {
    const p = blankProject()
    p.clips = [makeClip('main', 3, 2), makeClip('titles', 1, 2)]
    p.markers = [6, 3, 2]
    expect(nextPoint(p, 3, -1, false)).toBe(1)
    expect(nextPoint(p, 3, 1, false)).toBe(5)
    expect(nextPoint(p, 3, -1, true)).toBe(2)
    expect(nextPoint(p, 3, 1, true)).toBe(6)
    expect(nextPoint(p, 2, -1, true)).toBeUndefined()
  })
})

describe('选择性粘贴属性', () => {
  const source = makeClip('main', 10, 4, {
    asset: 'source',
    look: 'breeze',
    hue: 23,
    fadeIn: 2,
    mask: 'circle',
    backdrop: true,
    mosaic: { left: 20, top: 30, width: 30, height: 15, block: 12 },
    sound: { low: 1, mid: 2, high: 3, pan: -1, highpass: false },
    easing: 'smooth',
  })
  source.keyframes = [pose(source, 0), pose({ ...source, x: 40, volume: 50 }, 4)]
  const target = makeClip('main', 0, 1, { asset: 'target', rate: 2, offset: 3, x: 80 })
  target.keyframes = [pose(target, 0), pose({ ...target, volume: 70, x: 100 }, 1)]
  const audio = makeClip('music', 0, 1, { asset: 'sound' })
  const text = makeClip('titles', 0, 1, { text: '第一节', caption: '你好' })
  const p: Project = {
    ...blankProject(),
    assets: [
      { id: 'source', name: 'source', kind: 'video', src: 'a', duration: 10 },
      { id: 'target', name: 'target', kind: 'video', src: 'b', duration: 10 },
      { id: 'sound', name: 'sound', kind: 'audio', src: 'c', duration: 10 },
    ],
    clips: [target, audio, text],
  }
  const all = new Set(p.clips.map((c) => c.id))
  const copied = sampleProperties(p, source, 12)
  it('只改兼容的所选属性，保留原素材、裁切位置和时长', () => {
    const { count, clips } = pasteProperties(p, copied, all, ['调色与滤镜', '裁剪与合成'])
    expect(count).toBe(1)
    expect(clips[0]).toMatchObject({
      ...target,
      look: 'breeze',
      hue: 23,
      mask: 'circle',
      backdrop: true,
      mosaic: source.mosaic,
    })
    expect(clips[1]).toBe(audio)
    expect(clips[2]).toBe(text)
    expect(target.look).toBe('none')
  })
  it('静态声音或变换按所在时间采样，其他通道的关键帧不变', () => {
    const volumes = pasteProperties(p, copied, all, ['声音'])
    expect(volumes.count).toBe(2)
    expect(volumes.clips[1]).toMatchObject({ volume: 75, sound: source.sound })
    expect(volumes.clips[0].keyframes?.map((k) => [k.volume, k.x])).toEqual([
      [75, 80],
      [75, 100],
    ])
    const poseOnly = pasteProperties(p, copied, all, ['变换与不透明度'])
    expect(poseOnly.clips[0].keyframes?.map((k) => [k.volume, k.x])).toEqual([
      [100, 20],
      [70, 20],
    ])
    expect(poseOnly.clips[1]).toBe(audio)
  })
  it('整段动画按目标时长换算，锁定轨道和异类素材不受影响', () => {
    const result = pasteProperties(p, copied, all, ['整段关键帧', '淡入淡出'])
    expect(result.clips[0].keyframes?.map((k) => k.time)).toEqual([0, 1])
    expect(result.clips[0]).toMatchObject({ easing: 'smooth', fadeIn: 1 })
    expect(result.clips[1].keyframes).toBeUndefined()
    const locked = { ...p, tracks: p.tracks.map((t) => ({ ...t, locked: t.id === 'main' })) }
    expect(pasteProperties(locked, copied, all, ['整段关键帧']).count).toBe(0)
  })
  it('文字样式不改变字幕正文', () => {
    const other = makeClip('titles', 1, 1, {
      text: '标题',
      size: 110,
      bold: false,
      stroke: 4,
      textMotion: 'rise',
    })
    const result = pasteProperties(p, sampleProperties(p, other, 1), all, ['文字样式'])
    expect(result.count).toBe(1)
    expect(result.clips[2]).toMatchObject({ ...text, size: 110, bold: false, stroke: 4 })
    expect(result.clips[2].textMotion).toBeUndefined()
  })
})
