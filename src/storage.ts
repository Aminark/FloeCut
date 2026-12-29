import { promisifyRequest } from 'idb-keyval'
import { builtins } from './media'
import { duration, normalizeClip, uid, type Asset, type Project, type ProjectFont } from './model'

export type Recent = Pick<Project, 'id' | 'name'> & {
  media?: string[]
  revision?: string
  summary?: { savedAt: number; duration: number; ratio: Project['ratio']; clips: number }
}
export class StaleProject extends Error {}
type Media = Pick<Asset, 'thumb' | 'frames' | 'peaks'> & { file: File }
type Metadata = Omit<Project, 'assets' | 'fonts'> & {
  assets: Omit<Asset, 'src' | keyof Media>[]
  fonts?: Omit<ProjectFont, 'file'>[]
}

// One database lets the edit, its media references and any GC commit atomically.
let connection: Promise<IDBDatabase> | undefined
function database(onBlocked?: () => void) {
  if (!connection) {
    const request = indexedDB.open('floecut', 2)
    request.onblocked = onBlocked ?? null
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains('edits')) db.createObjectStore('edits')
      db.createObjectStore('media')
    }
    connection = promisifyRequest(request).then(
      (db) => {
        db.onclose = db.onversionchange = () => {
          connection = undefined
          db.close()
        }
        return db
      },
      (error) => {
        connection = undefined
        throw error
      },
    )
  }
  return connection
}

function splitProject(p: Project) {
  const media = new Map<string, Media>()
  const edits: Metadata = {
    ...p,
    assets: p.assets.map(({ file, src: _src, thumb, frames, peaks, ...asset }) => {
      if (file) {
        asset.blobKey ??= asset.id
        media.set(asset.blobKey, { file, thumb, frames, peaks })
      }
      return asset
    }),
    fonts: p.fonts?.map(({ id, name, file }) => {
      media.set(id, { file })
      return { id, name }
    }),
  }
  return { edits, media }
}

async function recent(store: IDBObjectStore): Promise<Recent[]> {
  return (await promisifyRequest(store.get('recent'))) ?? []
}

export async function recentProjects(onBlocked?: () => void) {
  const db = await database(onBlocked)
  return recent(db.transaction('edits').objectStore('edits'))
}

// Opening a saved project changes its position in the list, not its contents.
// Keep its revision and last edit time stable for other tabs.
export async function markOpened(id: string) {
  const db = await database()
  const tx = db.transaction('edits', 'readwrite')
  const edits = tx.objectStore('edits')
  const list = await recent(edits)
  const index = list.findIndex((p) => p.id === id)
  if (index > 0) {
    const ordered = list.slice()
    ordered.unshift(...ordered.splice(index, 1))
    edits.put(ordered, 'recent')
    await promisifyRequest(tx)
    return ordered
  }
  return list
}

// Read the index inside the write transaction, even when another tab is editing.
// Legacy entries have no media references until their inline files are migrated.
async function write(id: string, project?: Project, expected?: string) {
  const next = project && splitProject(project)
  const db = await database()
  const tx = db.transaction(['edits', 'media'], 'readwrite')
  const edits = tx.objectStore('edits')
  const media = tx.objectStore('media')
  const list = await recent(edits)
  const entry = list.find((p) => p.id === id)
  // A legacy entry with no token still exists. A missing entry may have
  // been deleted in another tab. Compare before changing any media keys.
  if (expected !== undefined && (!entry || (entry.revision ?? '') !== expected)) throw new StaleProject()
  const rest = list.filter((p) => p.id !== id)
  const previous = entry?.media ?? []
  const shared = new Set(rest.flatMap((p) => p.media ?? []))
  try {
    if (next && project) {
      const known = new Set(previous)
      for (const [key, data] of next.media) {
        if (!known.has(key) && !shared.has(key)) media.put(data, key)
      }
      edits.put(next.edits, id)
      rest.unshift({
        id,
        name: next.edits.name,
        media: [...next.media.keys()],
        revision: uid(),
        summary: {
          savedAt: Date.now(),
          duration: duration(project),
          ratio: next.edits.ratio,
          clips: next.edits.clips.length,
        },
      })
    } else edits.delete(id)
    for (const key of previous) {
      if (!next?.media.has(key) && !shared.has(key)) media.delete(key)
    }
    edits.put(rest, 'recent')
  } catch (error) {
    tx.abort()
    throw error
  }
  await promisifyRequest(tx)
  return rest
}

export const saveProject = (p: Project, expected?: string) => write(p.id, p, expected)
export const deleteProject = (id: string, expected?: string) => write(id, undefined, expected)

export async function loadProject(id: string): Promise<Project | undefined> {
  return (await loadSnapshot(id))?.project
}

export async function loadSnapshot(id: string) {
  const db = await database()
  const tx = db.transaction(['edits', 'media'])
  const edits = tx.objectStore('edits')
  const p: Metadata | Project | undefined = await promisifyRequest(edits.get(id))
  if (!p) return
  const revision = (await recent(edits)).find((row) => row.id === id)?.revision ?? ''
  async function read(key: string): Promise<Media> {
    const data = await promisifyRequest(tx.objectStore('media').get(key))
    if (!data?.file) throw new Error()
    return data
  }
  const clips = p.clips.map(normalizeClip)
  const assets = p.assets.map(async (a): Promise<Asset> => {
    if ('file' in a && a.file) {
      const data: Blob = a.file
      const file = data instanceof File ? data : new File([data], a.name, { type: data.type })
      return { ...a, file, src: '' }
    }
    if (a.blobKey) return { ...a, ...(await read(a.blobKey)), src: '' }
    const source = builtins.get(a.id)
    if (!source) throw new Error()
    return { ...source, ...a }
  })
  const fonts = p.fonts?.map(async (f) => ({ ...f, file: (await read(f.id)).file }))
  const [loaded, faces] = await Promise.all([Promise.all(assets), fonts && Promise.all(fonts)])
  return { project: { ...p, clips, assets: loaded, fonts: faces }, revision }
}
