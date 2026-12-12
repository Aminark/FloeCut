import { describe, expect, it } from 'vitest'
import { panels, papers, placeGraphic } from '../src/graphicLayers'
import { blankProject, sample, type Asset } from '../src/model'

const asset: Asset = { id: 'arrow', name: '箭头.png', kind: 'image', src: 'blob:arrow', duration: 4 }

describe('图形和背景轨道', () => {
  it('标注从播放头开始，在画面上层持续三秒，不推移任何原片段', () => {
    const project = sample()
    const { clip, changes } = placeGraphic(project, asset, '箭头', 2.5)
    expect(clip).toMatchObject({ start: 2.5, length: 3, fit: 'contain', asset: asset.id })
    expect(changes.tracks.map((t) => t.id)).toEqual(['titles', clip.track, 'main', 'music'])
    expect(changes.assets[0]).toBe(asset)
    expect(changes.clips.slice(0, -1)).toEqual(project.clips)
    expect(project.tracks).toHaveLength(3)
    expect(project.assets).not.toContain(asset)
  })

  it('相邻标注复用空闲上层，重叠时增加新轨，片尾附近不延长项目', () => {
    const project = sample()
    const first = placeGraphic(project, asset, '序号', 18)
    const p = { ...project, ...first.changes }
    const next = { ...asset, id: 'next' }
    expect(placeGraphic(p, next, '箭头', 20).clip.track).not.toBe(first.clip.track)
    expect(placeGraphic(p, next, '箭头', 21).clip.track).toBe(first.clip.track)
    expect(placeGraphic(p, next, '圈选', 23).clip.length).toBe(1)
  })

  it('各类背景都放在最下方的画面轨，持续到原片尾', () => {
    for (const name of panels.背景) {
      expect(Object.hasOwn(papers, name)).toBe(true)
      const { changes, clip } = placeGraphic(sample(), asset, name, 4)
      expect(changes.tracks.map((t) => t.id)).toEqual(['titles', 'main', clip.track, 'music'])
      expect(clip).toMatchObject({ start: 4, length: 20, scale: 100, fit: 'cover' })
    }
  })

  it('跳过已锁定或隐藏的空闲画面轨', () => {
    for (const flag of ['hidden', 'locked']) {
      const p = sample()
      p.tracks.unshift({ id: 'overlay', kind: 'visual', [flag]: true })
      const { changes, clip } = placeGraphic(p, asset, '手绘', 1)
      expect(changes.tracks[0].id).toBe(clip.track)
      expect(changes.tracks[1].id).toBe('overlay')
    }
  })

  it('空项目的首个背景有默认时长，保留主画面轨给后续导入', () => {
    const { changes, clip } = placeGraphic(blankProject(), asset, '方格', 0)
    expect(clip.length).toBe(4)
    expect(changes.tracks.filter((t) => t.kind === 'visual').map((t) => t.id)).toEqual([
      'main',
      clip.track,
    ])
  })
})
