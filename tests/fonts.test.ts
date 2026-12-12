import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { copyProject, createBackup, readBackup } from '../src/backup'
import { current, history, importFont, openProject, update, useEditor } from '../src/editor'
import { makeFont, prepareFont } from '../src/fonts'
import { blankProject, makeClip } from '../src/model'

vi.mock('../src/storage', () => ({ saveProject: async () => [] }))

const registered = new Set<FontFace>()
const load = vi.fn()
class Face {
  constructor(
    readonly family: string,
    readonly data: ArrayBuffer,
  ) {}
  async load() {
    load()
    return this
  }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('window', globalThis)
  vi.stubGlobal('document', { fonts: registered })
  vi.stubGlobal('FontFace', Face)
  const project = blankProject()
  const clip = makeClip('titles', 0, 1, { text: 'Title' })
  project.clips = [clip]
  update({ project, selection: clip.id })
})

afterEach(() => {
  update(useEditor.getInitialState())
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

it.each(['ttf', 'OTF', 'woff', 'woff2'])('loads, applies, undoes and redoes a .%s font', async (ext) => {
  const file = new File(['font-data'], 'Local Font.' + ext)
  await importFont(file)
  const p = current().project
  const font = p.fonts![0]
  expect(font.name).toBe('Local Font')
  expect(p.clips[0].font).toBe(font.id)
  expect(registered.size).toBe(1)
  expect([...registered][0]).toMatchObject({ family: font.id, data: await file.arrayBuffer() })
  expect(current().undo).toHaveLength(1)
  history()
  expect(registered.size).toBe(0)
  expect(current().project.fonts).toBeUndefined()
  history(true)
  expect(registered.size).toBe(1)
  expect(load).toHaveBeenCalledTimes(1)
  await openProject(blankProject())
  expect(registered.size).toBe(0)
})

it('restores embedded font bytes and maps clips to unique local families before activation', async () => {
  const file = new File(['font-data'], '本地字体.woff2', { type: 'font/woff2' })
  await importFont(file)
  const p = current().project
  const copy = copyProject(p)
  expect(copy.fonts?.[0].file).toBe(file)
  expect(copy.clips[0].font).toBe(copy.fonts?.[0].id)
  const restored = await readBackup(createBackup(copy))
  const font = restored.fonts![0]
  expect(font.id).not.toBe(copy.fonts?.[0].id)
  expect(restored.clips[0].font).toBe(font.id)
  expect(font.file.name).toBe(file.name)
  expect(font.file.type).toBe(file.type)
  expect(await font.file.text()).toBe('font-data')
  await openProject(restored)
  expect(load).toHaveBeenCalledTimes(2)
  expect([...registered].map((face) => face.family)).toEqual([font.id])
})

it('rejects malformed fonts and never mutates the selected clip on a failed load', async () => {
  const p = current().project
  for (const file of [new File([], 'empty.ttf'), new File(['bad'], 'bad.png')])
    await expect(prepareFont(makeFont(file))).rejects.toThrow()
  load.mockImplementationOnce(() => {
    throw new Error()
  })
  await importFont(new File(['bad'], 'bad.ttf'))
  expect(current().project).toBe(p)
  expect(current().busy).toBe(false)
  expect(current().toast).toContain('WOFF2')
  expect(registered.size).toBe(0)
})

it('ignores a pending import if the selection changes', async () => {
  const p = current().project
  const pending = importFont(new File(['font'], 'title.otf'))
  update({ selection: '' })
  await pending
  expect(current().project).toBe(p)
  expect(registered.size).toBe(0)
  expect(current().busy).toBe(false)
})
