import { expect, it } from 'vitest'
import { copyProject, createBackup, readBackup } from '../src/backup'
import { makeClip, sample, type Asset } from '../src/model'
import { pose } from '../src/keyframes'
import { makeFont } from '../src/fonts'
import { setLanguage } from '../src/i18n'

setLanguage('zh')

function customAsset(id: string, kind: Asset['kind'], bytes: string): Asset {
  const name = id + '.' + kind
  const file = new File([bytes], name, { type: kind + '/webm' })
  return {
    id,
    name,
    file,
    kind,
    duration: 4,
    src: 'blob:source-' + id,
    thumb: 'data:image/jpeg,temporary',
  }
}

it('副本有独立编号，重建片段与素材、轨道的关联', () => {
  const p = sample()
  const copy = copyProject(p)
  expect(copy.id).not.toBe(p.id)
  expect(copy.clips[0].id).not.toBe(p.clips[0].id)
  expect(copy.clips[0].track).toBe(copy.tracks[1].id)
  expect(copy.clips[0].asset).toBe(copy.assets[0].id)
  expect(copy.assets[0].src).toBe(p.assets[0].src)
})

it('工程文件保留剪辑参数并按顺序封装本地媒体，不导出预览或临时 URL', async () => {
  const project = sample()
  project.assets.push(customAsset('旁白', 'audio', '声音123'), customAsset('相机', 'video', '🎬456'))
  project.clips.push(
    makeClip('music', 24, 4, { asset: '旁白' }),
    makeClip('main', 24, 4, { asset: '相机' }),
  )
  project.clips[0].keyframes = [pose(project.clips[0], 1)]
  project.clips[1].transition = { type: 'push', duration: 0.5 }
  project.range = { start: 1, end: 12 }
  const archive = createBackup(project)
  expect(await archive.text()).not.toMatch(/blob:source-|data:image/)
  const decoded: string[] = []
  const restored = await readBackup(archive, async (file) => {
    decoded.push(await file.text())
    return {
      file,
      id: 'temp',
      src: URL.createObjectURL(file),
      name: file.name,
      duration: 4,
      kind: file.type.startsWith('audio') ? 'audio' : 'video',
    }
  })
  expect(decoded).toEqual(['声音123', '🎬456'])
  expect(restored.id).not.toBe(project.id)
  expect(restored.range).toEqual(project.range)
  expect(restored.clips[0].keyframes).toEqual(project.clips[0].keyframes)
  expect(restored.clips[1].transition).toEqual(project.clips[1].transition)
  expect(restored.clips.at(-1)?.asset).toBe(restored.assets.at(-1)?.id)
  expect(restored.assets.at(-1)?.id).not.toBe('相机')
  expect(await restored.assets.at(-1)?.file?.text()).toBe('🎬456')
})

it('拒绝不完整的文件、非项目文件及无配对的素材', async () => {
  const project = sample()
  project.assets.push(customAsset('test', 'video', 'video'))
  const blob = createBackup(project)
  await expect(readBackup(blob.slice(0, blob.size - 1))).rejects.toThrow('素材数据不完整')
  await expect(readBackup(new Blob(['{}']))).rejects.toThrow('.floecut')
  project.clips[0].asset = '不存在'
  await expect(readBackup(createBackup(project))).rejects.toThrow('片段缺少')
})

it('拒绝未知内置素材、重复编号和错误的动画数据', async () => {
  const project = sample()
  const backup = createBackup(project)
  const text = await backup.slice(12).text()
  await expect(
    readBackup(new Blob([backup.slice(0, 12), text.replaceAll('"coast"', '"other"')])),
  ).rejects.toThrow('内置素材')
  project.tracks[1].id = project.tracks[0].id
  await expect(readBackup(createBackup(project))).rejects.toThrow('格式不正确')
  const badClip = sample()
  badClip.clips[0].keyframes = [pose(badClip.clips[0], NaN)]
  await expect(readBackup(createBackup(badClip))).rejects.toThrow('格式不正确')
})

it('reads legacy Chinese effect values and only exports normalized IDs afterwards', async () => {
  const p = sample()
  Object.assign(p.clips[0], { look: '黑白', motion: '渐远', mask: '爱心', textMotion: '浮入' })
  const restored = await readBackup(createBackup(p))
  expect(restored.clips[0]).toMatchObject({
    look: 'mono',
    motion: 'zoom-out',
    mask: 'heart',
    textMotion: 'rise',
  })
  const json = await createBackup(restored).slice(12).text()
  expect(json).not.toMatch(/黑白|渐远|爱心|浮入/)
})

it.each(['look', 'motion', 'mask', 'textMotion'])(
  'rejects an unknown or null %s in backups',
  async (key) => {
    for (const value of ['unsupported', null]) {
      const p = sample()
      Object.assign(p.clips[0], { [key]: value })
      await expect(readBackup(createBackup(p))).rejects.toThrow('未知的效果选项')
    }
  },
)

it('reads fonts after media bytes and rejects unsupported or truncated font entries', async () => {
  const p = sample()
  const asset = customAsset('sound', 'audio', 'media')
  p.assets.push(asset)
  p.fonts = [makeFont(new File(['letters'], 'Lettering.ttf'))]
  const archive = createBackup(p)
  const restored = await readBackup(archive, async (file) => ({ ...asset, file }))
  expect(await restored.assets.at(-1)?.file?.text()).toBe('media')
  expect(await restored.fonts?.[0].file.text()).toBe('letters')
  expect(restored.assets.at(-1)?.blobKey).not.toBe(asset.id)
  await expect(readBackup(archive.slice(0, -1))).rejects.toThrow('素材数据不完整')
  p.fonts = [makeFont(new File(['bad'], 'unknown.txt'))]
  await expect(readBackup(createBackup(p))).rejects.toThrow('格式不正确')
})
