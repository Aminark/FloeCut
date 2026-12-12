import { afterEach, expect, it, vi } from 'vitest'
import { sanitizeDownloadName, triggerDownload } from '../src/download'

afterEach(() => {
  vi.unstubAllGlobals()
})

it('preserves Chinese names and extensions while cleaning controls, spaces and edge dots', () => {
  const controls = String.fromCharCode(...Array.from({ length: 32 }, (_, i) => i))
  expect(sanitizeDownloadName(' ..旅' + controls + '行   日记.mp4.. ')).toBe('旅行 日记.mp4')
})

it('replaces Windows filename separators and forbidden characters with hyphens', () => {
  expect(sanitizeDownloadName('a<b>c:d"e/f\\g|h?i*j.webm')).toBe('a-b-c-d-e-f-g-h-i-j.webm')
})

it('uses the default or supplied fallback when nothing remains', () => {
  expect(sanitizeDownloadName(' ...\0 ')).toBe('floecut-export')
  expect(sanitizeDownloadName('', '字幕.srt')).toBe('字幕.srt')
})

function mockDocument() {
  const anchor = { style: {}, click: vi.fn(), remove: vi.fn() }
  const createElement = vi.fn(() => anchor)
  const appendChild = vi.fn()
  vi.stubGlobal('document', { createElement, body: { appendChild } })
  return { anchor, createElement, appendChild }
}

it('attaches a hidden download link, clicks it once and removes it', () => {
  const { anchor, createElement, appendChild } = mockDocument()
  triggerDownload('blob:video', '旅行/日记.mp4')
  expect(createElement).toHaveBeenCalledWith('a')
  expect(anchor).toMatchObject({
    href: 'blob:video',
    download: '旅行-日记.mp4',
    rel: 'noopener',
    style: { display: 'none' },
  })
  expect(appendChild).toHaveBeenCalledWith(anchor)
  expect(appendChild).toHaveBeenCalledBefore(anchor.click)
  expect(anchor.click).toHaveBeenCalledTimes(1)
  expect(anchor.click).toHaveBeenCalledBefore(anchor.remove)
  expect(anchor.remove).toHaveBeenCalledTimes(1)
})

it('removes the link even when clicking fails', () => {
  const { anchor } = mockDocument()
  anchor.click.mockImplementation(() => {
    throw new Error('click failed')
  })
  expect(() => triggerDownload('blob:video', 'video.mp4')).toThrow('click failed')
  expect(anchor.remove).toHaveBeenCalledTimes(1)
})

it('skips downloads without a document or body', () => {
  vi.stubGlobal('document', undefined)
  expect(() => triggerDownload('blob:video', 'video.mp4')).not.toThrow()
  const createElement = vi.fn()
  vi.stubGlobal('document', { body: null, createElement })
  triggerDownload('blob:video', 'video.mp4')
  expect(createElement).not.toHaveBeenCalled()
})
