import { expect, it } from 'vitest'
import { readBackup, createBackup } from '../src/backup'
import { mosaicBounds } from '../src/effects'
import { gifBudget, gifDelay } from '../src/gif'
import { end, sample, type Clip } from '../src/model'
import { frameDifference, sourceEdit, type SourceEdit } from '../src/sourceEdits'

function fixture() {
  const p = sample()
  const edit: SourceEdit = {
    asset: p.assets[1],
    from: 0.5,
    to: 3.5,
    cuts: [],
    at: 2,
    track: p.clips[0].track,
    selection: p.clips[0].id,
    mode: '插入',
  }
  return { p, edit }
}
const ordered = (clips: Clip[], track: string) =>
  clips.filter((c) => c.track === track).sort((a, b) => a.start - b.start)

it('插入选区时切开原片，保留源偏移与其它轨道', () => {
  const { p, edit } = fixture()
  p.clips[0].rate = 1.5
  const result = sourceEdit(p, { ...edit, cuts: [2, 1.5, 1.5, 6] })
  const lane = ordered(result.clips, edit.track)
  expect(lane[0].length).toBe(2)
  expect(result.added.map((c) => c.offset)).toEqual([0.5, 1.5, 2])
  expect(lane[4].start).toBe(5)
  expect(lane[4].offset).toBe(3)
  expect(end(lane.at(-1)!)).toBe(27)
  expect(ordered(result.clips, 'titles')).toEqual(ordered(p.clips, 'titles'))
})
it('覆盖跨越原切点时，保留两边可见画面并清除被覆盖的转场', () => {
  const { p, edit } = fixture()
  const { clips } = sourceEdit(p, { ...edit, mode: '覆盖', at: 5 })
  const lane = ordered(clips, edit.track)
  expect(end(lane[0])).toBe(5)
  expect(lane[2].start).toBe(8)
  expect(lane[2].offset).toBeCloseTo(1.6)
  expect(lane[2].transition).toBeUndefined()
  expect(end(lane.at(-1)!)).toBe(24)
})
it('覆盖或插入刚好抵达切点时，不因浮点误差移除相邻片段的淡入和转场', () => {
  const { p, edit } = fixture()
  const next = { ...p.clips[1], start: 0.3, fadeIn: 0.5 }
  p.clips = [next]
  const overwrite = sourceEdit(p, { ...edit, mode: '覆盖', at: 0.1, from: 0, to: 0.2 })
  expect(overwrite.clips).toContainEqual(next)
  const insert = sourceEdit(p, { ...edit, mode: '插入', at: 0.1 + 0.2 })
  expect(insert.clips).toContainEqual({ ...next, start: 3.3 })
})
it('只给可替换且未锁定的片段换素材，并保留原有调色和时长', () => {
  const { p, edit } = fixture()
  edit.mode = '替换所选'
  p.clips[0].saturation = 155
  const { added } = sourceEdit(p, { ...edit, from: 0 })
  expect(added[0]).toMatchObject({ saturation: 155, asset: edit.asset.id, length: p.clips[0].length })
  expect(added[0].id).not.toBe(edit.selection)
  expect(() => sourceEdit(p, { ...edit, asset: { ...edit.asset, kind: 'video' } })).toThrow()
  p.tracks.find((t) => t.id === edit.track)!.locked = true
  expect(() => sourceEdit(p, edit)).toThrow()
})
it('画中画保留原轨并建立上层', () => {
  const { p, edit } = fixture()
  const { tracks, added, clips } = sourceEdit(p, { ...edit, mode: '画中画' })
  expect(tracks.find((t) => t.kind === 'visual')?.id).toBe(added[0].track)
  expect(added[0].scale).toBeLessThan(40)
  expect(clips.slice(0, -1)).toEqual(p.clips)
})
it('检测相同画面、同色平移、整幅换色', () => {
  const red = [255, 0, 0, 255],
    green = [0, 255, 0, 255]
  const a = new Uint8ClampedArray([...red, ...green])
  expect(frameDifference(a, a)).toBe(0)
  expect(frameDifference(a, new Uint8ClampedArray([...green, ...red]))).toBeLessThan(0.39)
  expect(frameDifference(new Uint8ClampedArray(red), new Uint8ClampedArray(green))).toBeGreaterThan(0.54)
})
it('马赛克不会超出片段，导出分辨率不改变格数', () => {
  const area = { left: 80, top: 0, width: 40, height: 30, block: 20 }
  const bounds = mosaicBounds(area, 1280, 720)
  expect(bounds.w + bounds.x).toBeCloseTo(1)
  expect(bounds.rows).toBe(11)
})
it('GIF 延迟按百分之一秒取整，12 帧合计一秒', () => {
  expect(Array.from({ length: 12 }, (_, i) => gifDelay(i, 12, 1)).reduce((n, x) => n + x, 0)).toBe(1000)
  expect(gifBudget(480, 270, 24, 12)).toBe(true)
  expect(gifBudget(640, 360, 30, 20)).toBe(false)
  expect(gifBudget(320, 180, 31, 8)).toBe(false)
})
it('工程迁移保留收藏、改名、轨道名称和效果参数', async () => {
  const { p } = fixture()
  p.assets[0].name = '海岸日出'
  p.assets[0].favorite = true
  p.tracks[1].name = '旅途'
  p.clips[0].mosaic = { left: 30, top: 30, width: 35, height: 40, block: 15 }
  p.clips[0].sound = { low: 2, mid: 3, high: 0, pan: -15, highpass: true }
  const recovered = await readBackup(createBackup(p))
  expect(recovered.assets[0]).toMatchObject({ name: '海岸日出', favorite: true })
  expect(recovered.tracks[1].name).toBe('旅途')
  expect(recovered.clips[0].mosaic).toEqual(p.clips[0].mosaic)
  expect(recovered.clips[0].sound).toEqual(p.clips[0].sound)
})
