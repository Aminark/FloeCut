import { describe, expect, it, vi } from 'vitest'
import {
  boxExtents,
  clipBox,
  hitTestPoint,
  loadNaturalSize,
  naturalSize,
  rotateFromHandle,
  scaleFromCorner,
  snapPosition,
  visibleClips,
} from '../src/gizmo'
import { pose } from '../src/keyframes'
import { blankProject, makeClip } from '../src/model'

const media = makeClip('main', 0, 4, { asset: 'image' })

describe('预览画面中的片段边界', () => {
  it('只读取一次素材尺寸，替换相同 ID 的素材后重新测量，视频使用缩略图', async () => {
    const sources: string[] = []
    class Probe {
      naturalWidth = 0
      naturalHeight = 0
      onload!: () => void
      set src(url: string) {
        sources.push(url)
        this.naturalWidth = url === 'blob:photo' ? 1200 : 320
        this.naturalHeight = url === 'blob:photo' ? 1600 : 180
        queueMicrotask(() => this.onload())
      }
    }
    vi.stubGlobal('Image', Probe)
    try {
      const photo = { id: 'a', kind: 'image' as const, name: 'a', duration: 4, src: 'blob:photo' }
      const request = loadNaturalSize(photo)
      expect(naturalSize(photo)).toBeUndefined()
      expect(loadNaturalSize(photo)).toBe(request)
      await request
      expect(naturalSize(photo)).toEqual([1200, 1600])
      await loadNaturalSize(photo)
      const video = { ...photo, kind: 'video' as const, src: 'blob:video', thumb: 'thumb' }
      await loadNaturalSize(video)
      expect(naturalSize(video)).toEqual([320, 180])
      expect(sources).toEqual(['blob:photo', 'thumb'])
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('按裁剪后的宽高比填充或适应画面，保留超出画布的部分', () => {
    const size = [1600, 1200] as const
    const cover = clipBox(media, 1280, 720, 0, size)
    expect(cover.w).toBeCloseTo(1)
    expect(cover.h).toBeCloseTo(4 / 3)
    const contain = { ...media, fit: 'contain' as const }
    expect(clipBox(contain, 1280, 720, 0, size)).toMatchObject({ w: 0.75, h: 1 })
    const crop = { left: 25, right: 25, top: 10, bottom: 15 }
    expect(clipBox({ ...contain, crop }, 1280, 720, 0, size)).toMatchObject({ w: 0.5, h: 1 })
  })

  it('竖屏两轴位移都以画布宽度换算，素材尺寸未知时使用画布比例', () => {
    const c = { ...media, x: 128, y: 256, scale: 50, rotation: -25, flipX: true, flipY: true }
    const box = clipBox(c, 720, 1280, 0)
    expect(box).toMatchObject({ w: 0.5, h: 0.5, rotation: -25 })
    expect(box.cx).toBeCloseTo(0.6)
    expect(box.cy).toBeCloseTo(0.6125)
  })

  it('文字采用实测中心和已缩放的宽高，另计入场动效', () => {
    const c = makeClip('titles', 0, 4, { text: '字幕', scale: 150, rotation: 30, motionTime: 1 })
    const bounds = { x: 320, y: 450, w: 240, h: 90 }
    const box = clipBox(c, 1280, 720, 0.5, undefined, bounds)
    expect(box).toEqual({ cx: 0.25, cy: 0.625, w: 0.1875, h: 0.125, rotation: 30 })
    const zoom = clipBox({ ...c, textMotion: 'zoom' }, 1280, 720, 0.5, undefined, bounds)
    expect(zoom.w).toBeCloseTo(box.w * 0.875)
    const bounce = clipBox({ ...c, textMotion: 'bounce' }, 1280, 720, 0.5, undefined, bounds)
    expect(bounce.h).toBeCloseTo(box.h * (1 - Math.cos(4.5) / 8))
  })

  it('分割后的推拉、平移动效继承原始进度范围', () => {
    const clip = { ...media, scale: 50, motionRange: [0.125, 0.625] as [number, number] }
    const frame = (motion: typeof media.motion) => clipBox({ ...clip, motion }, 1280, 720, 1)
    expect(frame('zoom-in').w).toBeCloseTo(0.5125)
    expect(frame('zoom-out').h).toBeCloseTo(0.5375)
    expect(frame('pan-left').cx).toBeCloseTo(0.5225)
    expect(frame('pan-right').cx).toBeCloseTo(0.4775)
    expect(frame('pan-right').w).toBeCloseTo(0.55)
  })
})

describe('预览图层与点选顺序', () => {
  it('从上层开始，同轨后画的优先，跳过隐藏、锁定、音频及非当前片段', () => {
    const p = blankProject()
    p.assets.push({ id: 'image', name: 'image', kind: 'image', duration: 4, src: 'blob:image' })
    p.tracks.unshift(
      { id: 'hidden', kind: 'text', hidden: true },
      { id: 'locked', kind: 'visual', locked: true },
    )
    const title = makeClip('titles', 1, 2, { text: '标题' })
    const sticker = makeClip('titles', 1, 2, { text: '🌞' })
    const keyframes = [pose(media, 0), pose({ ...media, x: 200, scale: 40 }, 4)]
    p.clips = [
      title,
      makeClip('hidden', 0, 4, { text: '隐藏' }),
      makeClip('locked', 0, 4, { asset: 'image' }),
      makeClip('titles', 0, 4, { text: '透明', opacity: 0 }),
      makeClip('music', 0, 4, { asset: 'audio' }),
      sticker,
      { ...media, keyframes },
    ]
    const ids = (time: number) => visibleClips(p, time).map(({ clip }) => clip.id)
    expect(ids(0)).toEqual([media.id])
    expect(ids(1)).toEqual([sticker.id, title.id, media.id])
    expect(visibleClips(p, 2)[2]).toMatchObject({ local: 2, clip: { x: 100, scale: 70 } })
    expect(ids(3)).toEqual([media.id])
    expect(visibleClips(p, 4)[0].local).toBeCloseTo(3.999, 5)
  })

  it('在非正方形画布上按实际像素反向旋转，未命中时继续检查下层', () => {
    const top = { box: { cx: 0.5, cy: 0.5, w: 0.4, h: 0.2, rotation: 90 } }
    const back = { box: clipBox(media, 800, 400, 0) }
    const hit = (x: number, y: number) => hitTestPoint({ x, y }, [top, back], 2)
    expect(hit(0.5, 0.5)).toBe(top)
    expect(hit(0.5, 0.8)).toBe(top)
    expect(hit(0.58, 0.5)).toBe(back)
    top.box.rotation = 45
    expect(hit(0.6, 0.7)).toBe(top)
    expect(hit(0.6, 0.3)).toBe(back)
    expect(hitTestPoint({ x: 0.1, y: 0.1 }, [top], 2)).toBeUndefined()
  })
})

describe('磁吸和辅助线', () => {
  it('分别吸附两轴的中心和三分线，只显示命中的辅助线', () => {
    const snap = (x: number, y: number) => snapPosition(x, y, 1280, 720, 200, 100, 6)
    expect(snap(3, -5)).toEqual({ x: 0, y: 0, guides: { x: [0.5], y: [0.5] } })
    expect(snap(7, -7)).toEqual({ x: 7, y: -7, guides: {} })
    const thirds = snap(215, -116)
    expect(thirds.x).toBeCloseTo(1280 / 6)
    expect(thirds.y).toBeCloseTo(-120)
    expect(thirds.guides.x?.[0]).toBeCloseTo(2 / 3)
    expect(thirds.guides.y?.[0]).toBeCloseTo(1 / 3)
  })

  it('按画布像素宽高对齐四边，按住 Alt 临时关闭吸附', () => {
    const snap = (x: number, y: number, alt = false) => snapPosition(x, y, 640, 960, 160, 320, 6, alt)
    expect(snap(-478, 644)).toEqual({ x: -480, y: 640, guides: { x: [0], y: [1] } })
    expect(snap(482, -636)).toEqual({ x: 480, y: -640, guides: { x: [1], y: [0] } })
    expect(snap(-478, 2, true)).toEqual({ x: -478, y: 2, guides: {} })
  })

  it('旋转后的外接矩形用于贴边，整幅画面居中时两边同时对齐', () => {
    const box = clipBox({ ...media, rotation: 90, scale: 50 }, 1280, 720, 0)
    const { w, h } = boxExtents(box, 1280, 720)
    const snapped = snapPosition(457, -38, 1280, 720, w, h, 6)
    expect(snapped.x).toBeCloseTo(460)
    expect(snapped.y).toBeCloseTo(-40)
    const full = snapPosition(2, 30, 1280, 720, 1280, 720, 6)
    expect(full.guides.x).toEqual(expect.arrayContaining([0, 0.5, 1]))
    expect(full.guides.y).toBeUndefined()
  })
})

describe('等比缩放和旋转', () => {
  const start = { scale: 50, rotation: 0, box: { w: 0.5, h: 0.25 } }
  it.each(['nw', 'ne', 'sw', 'se'] as const)('拖动 %s 角按实测尺寸等比缩放', (corner) => {
    const x = corner.endsWith('w') ? -100 : 100
    const y = corner.startsWith('n') ? -37.5 : 37.5
    expect(scaleFromCorner(start, corner, { x, y }, 800, 600)).toBeCloseTo(75)
  })

  it('沿旋转后的对角线投影，垂直拖动不改变缩放，限制范围为 1 到 300', () => {
    const rotated = { ...start, rotation: 90 }
    const resize = (x: number, y: number) => scaleFromCorner(rotated, 'se', { x, y }, 800, 600)
    expect(resize(-37.5, 100)).toBeCloseTo(75)
    expect(resize(200, 75)).toBeCloseTo(50)
    expect(resize(150, -400)).toBe(1)
    expect(resize(-750, 2000)).toBe(300)
  })

  it('从正上方顺时针旋转，保留抓取偏移并按 Shift 吸附到 15°', () => {
    const center = { x: 100, y: 100 }
    const angle = (x: number, y: number, offset = 0, shift = false) =>
      rotateFromHandle(center, { x, y }, offset, shift)
    expect(angle(100, 50)).toBeCloseTo(0)
    expect(angle(150, 100, 20)).toBeCloseTo(70)
    expect(angle(50, 100)).toBeCloseTo(-90)
    expect(angle(130, 60)).toBeCloseTo(36.87)
    expect(angle(130, 60, 0, true)).toBe(30)
    expect(angle(70, 60, 0, true)).toBe(-30)
    expect(angle(100, 150, -15)).toBeCloseTo(-165)
  })
})
