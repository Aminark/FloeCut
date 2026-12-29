import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { copyProject } from '../src/backup'
import {
  commit,
  current,
  history,
  init,
  openProject,
  removeProject,
  save,
  update,
  useEditor,
} from '../src/editor'
import { makeFont } from '../src/fonts'
import { blankProject, makeClip, sample, type Project } from '../src/model'
import { deleteProject, loadProject, recentProjects, saveProject, StaleProject } from '../src/storage'

// Async IDB requests let the tests observe actual writes without a browser or a codec.
function request(result: unknown) {
  const req = { result, onsuccess: () => {}, onupgradeneeded: () => {} }
  queueMicrotask(() => {
    req.onupgradeneeded()
    req.onsuccess()
  })
  return req
}

function store() {
  const data = new Map<string, unknown>()
  return {
    data,
    put: vi.fn((value: unknown, key: string) => data.set(key, value)),
    get: vi.fn((key: string) => request(data.get(key))),
    delete: vi.fn((key: string) => data.delete(key)),
  }
}

const edits = store()
const media = store()
const db = {
  objectStoreNames: { contains: (name: string) => name === 'edits' },
  createObjectStore: vi.fn(),
  onclose: () => {},
  close: vi.fn(),
  transaction: () => ({
    objectStore: (name: 'edits' | 'media') => ({ edits, media })[name],
    set oncomplete(done: () => void) {
      queueMicrotask(done)
    },
    abort: vi.fn(),
  }),
}

beforeEach(() => {
  vi.stubGlobal('indexedDB', { open: () => request(db) })
  vi.stubGlobal('document', { addEventListener() {}, fonts: new Set() })
  vi.stubGlobal('window', globalThis)
  vi.useFakeTimers()
  edits.data.clear()
  media.data.clear()
})

afterEach(() => {
  for (const a of current().project.assets) if (a.file) URL.revokeObjectURL(a.src)
  db.onclose()
  update(useEditor.getInitialState())
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

function project() {
  const p = blankProject()
  const file = new File(['bytes'], 'shot.mp4', { type: 'video/mp4' })
  p.assets = [
    {
      id: 'shot',
      name: 'Shot',
      src: 'blob:old',
      kind: 'video',
      duration: 3,
      file,
      thumb: 'data:preview',
      frames: ['frame'],
      peaks: [0.8],
    },
  ]
  p.clips = [makeClip('main', 0, 3, { asset: 'shot' })]
  return p
}

it('upgrades the existing edits store and migrates inline media and legacy enums on startup', async () => {
  const p = project()
  Object.assign(p.clips[0], { look: '胶片', motion: '向左', mask: '圆形', textMotion: '浮入' })
  edits.data.set(p.id, p)
  edits.data.set('recent', [{ id: p.id, name: p.name }])
  await init()
  expect(db.createObjectStore).toHaveBeenCalledWith('media')
  expect(db.createObjectStore).toHaveBeenCalledTimes(1)
  expect(current().saveState).toBe('saved')
  const stored = edits.data.get(p.id) as Project
  expect(stored.clips[0]).toMatchObject({
    look: 'film',
    motion: 'pan-left',
    mask: 'circle',
    textMotion: 'rise',
  })
  expect(stored.assets[0]).toEqual({
    id: 'shot',
    name: 'Shot',
    kind: 'video',
    duration: 3,
    blobKey: 'shot',
  })
  const { src, file } = current().project.assets[0]
  expect(src).toMatch(/^blob:/)
  expect(src).not.toBe('blob:old')
  expect(await file?.text()).toBe('bytes')
  expect(media.put).toHaveBeenCalledTimes(1)
  await save(true)
  expect(media.put).toHaveBeenCalledTimes(1)
})

it('creates both stores for a fresh install and reopens the connection after a close', async () => {
  const fresh = vi.spyOn(db.objectStoreNames, 'contains').mockReturnValue(false)
  await init()
  expect(db.createObjectStore.mock.calls).toEqual([['edits'], ['media']])
  fresh.mockRestore()
  db.onclose()
  expect(db.close).toHaveBeenCalledOnce()
  expect((await recentProjects())[0]).toMatchObject({ id: current().project.id, media: [] })
})

it('restores a legacy unnamed Blob as a File without changing the bytes', async () => {
  const p = project()
  Object.assign(p.assets[0], { file: new Blob(['original'], { type: 'video/mp4' }) })
  edits.data.set(p.id, p)
  const loaded = await loadProject(p.id)
  const file = loaded!.assets[0].file!
  expect(file).toBeInstanceOf(File)
  expect(file.name).toBe('Shot')
  expect(file.type).toBe('video/mp4')
  expect(await file.text()).toBe('original')
})

it('never reads or rewrites media during edits and restores cached previews and built-ins', async () => {
  const p = project()
  p.assets.push(...sample().assets)
  await saveProject(p)
  for (let x = 1; x <= 10; x++) await saveProject({ ...p, clips: [{ ...p.clips[0], x }] })
  expect(media.put).toHaveBeenCalledTimes(1)
  expect(media.get).not.toHaveBeenCalled()
  expect(JSON.stringify(edits.data.get(p.id))).not.toMatch(/"file"|"src"|"frames"|"peaks"|"thumb"/)
  const loaded = await loadProject(p.id)
  expect(loaded?.assets[0]).toMatchObject({ thumb: 'data:preview', frames: ['frame'], peaks: [0.8] })
  expect(loaded?.assets.slice(1)).toEqual(p.assets.slice(1))
  expect(loaded?.clips[0].x).toBe(10)
  expect(await loaded?.assets[0].file?.text()).toBe('bytes')
})

it('shares media and fonts across generations of copies and collects only the final reference', async () => {
  const p = project()
  const font = makeFont(new File(['font'], 'title.otf'))
  p.fonts = [font]
  const copy = copyProject(p)
  const third = copyProject(copy)
  expect(copy.assets[0].id).not.toBe(p.assets[0].id)
  for (const item of [p, copy, third]) await saveProject(item)
  expect(media.put).toHaveBeenCalledTimes(2)
  expect((edits.data.get(p.id) as Project).fonts).toEqual([{ id: font.id, name: 'title' }])
  await removeProject(copy.id)
  await deleteProject(p.id)
  expect(media.delete).not.toHaveBeenCalled()
  expect(await loadProject(p.id)).toBeUndefined()
  expect(await (await loadProject(third.id))?.fonts?.[0].file.text()).toBe('font')
  await saveProject({ ...third, clips: [], assets: [] })
  expect([...media.data.keys()]).toEqual([font.id])
  await saveProject(third) // Undo of asset removal reintroduces the file.
  expect(media.data.size).toBe(2)
  await deleteProject(third.id)
  expect(media.data.size).toBe(0)
  expect(await recentProjects()).toEqual([])
})

it('migrates a different legacy project on open and refuses to drop missing media', async () => {
  const p = project()
  edits.data.set('recent', [{ id: p.id, name: p.name }])
  edits.data.set(p.id, p)
  await openProject(p.id)
  expect(current().project.id).toBe(p.id)
  const src = current().project.assets[0].src
  await openProject(blankProject())
  await openProject(p.id)
  expect(current().project.assets[0].src).not.toBe(src)
  await removeProject(p.id)
  expect(media.data.size).toBe(1)
  media.data.clear()
  await expect(loadProject(p.id)).rejects.toThrow()
  expect(edits.data.has(p.id)).toBe(true)
})

it('keeps the original inline project when media cannot be saved', async () => {
  const p = project()
  edits.data.set('recent', [{ id: p.id, name: p.name }])
  edits.data.set(p.id, p)
  media.put.mockImplementationOnce(() => {
    throw new Error('quota')
  })
  await init()
  expect(current().saveState).toBe('failed')
  expect(edits.data.get(p.id)).toBe(p)
  expect(current().project.assets[0].file).toBe(p.assets[0].file)
  await save(true)
  expect(current().saveState).toBe('saved')
  expect((edits.data.get(p.id) as Project).assets[0].file).toBeUndefined()
})

it('keeps edits made while switching projects and lets autosave finish', async () => {
  const original = current().project
  const target = copyProject(original)
  const switching = openProject(target)
  commit({ name: 'Latest edit' })
  await switching
  await vi.advanceTimersByTimeAsync(300)
  expect(current().project.id).toBe(original.id)
  expect(current().saveState).toBe('saved')
  expect((await loadProject(original.id))?.name).toBe('Latest edit')
  expect(await loadProject(target.id)).toBeUndefined()
})

it('never overwrites newer edits or deletes from a stale project list', async () => {
  const p = project()
  const [first] = await saveProject(p)
  await saveProject({ ...p, name: 'Other tab' }, first.revision)
  await expect(saveProject(p, first.revision)).rejects.toBeInstanceOf(StaleProject)
  await expect(deleteProject(p.id, first.revision)).rejects.toBeInstanceOf(StaleProject)
  expect((await loadProject(p.id))?.name).toBe('Other tab')
  expect(media.delete).not.toHaveBeenCalled()
})

it('lists summaries without loading media and reorders opened projects without rewriting them', async () => {
  const original = project()
  const [before] = await saveProject(original)
  expect(before.summary).toEqual({ savedAt: Date.now(), duration: 3, ratio: '16:9', clips: 1 })
  await saveProject(sample())
  await init()
  expect((await recentProjects())[1]).toEqual(before)
  expect(media.get).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(500)
  await openProject(original.id)
  expect(current().recent[0]).toEqual(before)
  expect(current().revision).toBe(before.revision)
  expect(media.get).toHaveBeenCalledTimes(1)
})

it.each(['edit', 'delete'])(
  'saves local work to a separate project on another tab’s %s and keeps undo on the copy',
  async (action) => {
    const p = project()
    await saveProject(p)
    await init()
    const revision = current().revision
    await save(true)
    expect(current().revision).toBe(revision)
    if (action === 'delete') await deleteProject(p.id)
    else await saveProject({ ...p, name: 'Other tab' })
    commit({ name: 'My edit' })
    await Promise.all([save(true), save(true)])
    const id = current().project.id
    expect(id).not.toBe(p.id)
    expect(current().saveState).toBe('saved')
    expect((await loadProject(id))?.name).toContain('My edit')
    expect((await loadProject(id))?.assets[0].file?.size).toBe(5)
    history()
    await save(true)
    expect(current().project.id).toBe(id)
    expect((await loadProject(p.id))?.name).toBe(action === 'delete' ? undefined : 'Other tab')
    expect(await recentProjects()).toHaveLength(action === 'delete' ? 1 : 2)
  },
)

it('retains the previous revision after a quota failure and retries safely', async () => {
  const p = project()
  await saveProject(p)
  await init()
  const revision = current().revision
  edits.put.mockImplementationOnce(() => {
    throw new Error('quota')
  })
  commit({ name: 'Retry' })
  await save(true)
  expect(current().saveState).toBe('failed')
  expect(current().revision).toBe(revision)
  await save(true)
  expect((await loadProject(p.id))?.name).toBe('Retry')
})

it('releases media after discarding redo without revoking a shared URL', () => {
  const kept = project()
  update({ project: kept })
  const extra = { ...kept.assets[0], id: 'extra', src: 'blob:extra' }
  const revoke = vi.spyOn(URL, 'revokeObjectURL')
  try {
    commit({ assets: [...kept.assets, extra] })
    history()
    expect(revoke).not.toHaveBeenCalled()
    commit({ name: 'New branch' })
    expect(revoke.mock.calls).toEqual([[extra.src]])
  } finally {
    revoke.mockRestore()
  }
})

it('releases removed media only when the last undo snapshot referencing it expires', () => {
  const p = project()
  update({ project: p })
  const revoke = vi.spyOn(URL, 'revokeObjectURL')
  try {
    commit({ assets: [], clips: [] })
    for (let i = 0; i < 59; i++) commit({ name: String(i) })
    expect(revoke).not.toHaveBeenCalled()
    commit({ name: 'One more edit' })
    expect(revoke.mock.calls).toEqual([[p.assets[0].src]])
  } finally {
    revoke.mockRestore()
  }
})
