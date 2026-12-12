import { afterEach, expect, it, vi } from 'vitest'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
})

it.each([
  ['zh-CN', null, 'zh'],
  ['zh-Hant', 'de', 'zh'],
  ['fr-FR', null, 'en'],
  ['en-US', 'zh', 'zh'],
  ['zh', 'en', 'en'],
])('selects the language for %s with stored preference %s', async (locale, saved, expected) => {
  vi.stubGlobal('navigator', { language: locale })
  vi.stubGlobal('localStorage', { getItem: () => saved })
  const { language } = await import('../src/i18n')
  expect(language()).toBe(expected)
})

it('persists the choice and updates the document and new project defaults without editing old content', async () => {
  const page = { documentElement: { lang: '' }, title: '' }
  const storage = { getItem: () => 'zh', setItem: vi.fn() }
  vi.stubGlobal('document', page)
  vi.stubGlobal('localStorage', storage)
  const { setLanguage, t } = await import('../src/i18n')
  const { blankProject, sample } = await import('../src/model')
  const original = sample()
  expect(page.documentElement.lang).toBe('zh-CN')
  expect(page.title).toContain('浮剪')
  expect(t('中文', 'English')).toBe('中文')
  expect(blankProject().name).toBe('未命名项目')
  setLanguage('en')
  expect(storage.setItem).toHaveBeenCalledWith('floecut.language', 'en')
  expect(page.documentElement.lang).toBe('en')
  expect(page.title).toContain('Video Editor')
  expect(t('中文', 'English')).toBe('English')
  expect(blankProject().name).toBe('Untitled project')
  expect(sample().name).toContain('California')
  expect(original.name).toContain('加州海岸')
  expect(original.assets[0].name).toContain('海岸线')
})

it('keeps switching and error translation available when storage is blocked', async () => {
  const blocked = () => {
    throw new Error('blocked')
  }
  vi.stubGlobal('navigator', { language: 'en-GB' })
  vi.stubGlobal('localStorage', { getItem: blocked, setItem: blocked })
  const { language, setLanguage } = await import('../src/i18n')
  const { parseSubtitles } = await import('../src/subtitles')
  const { readBackup } = await import('../src/backup')
  expect(language()).toBe('en')
  expect(() => parseSubtitles('')).toThrow('No valid subtitles')
  await expect(readBackup(new Blob())).rejects.toThrow('Choose a supported')
  setLanguage('zh')
  expect(() => parseSubtitles('')).toThrow('未找到有效字幕')
  await expect(readBackup(new Blob())).rejects.toThrow('请选择支持的')
})
