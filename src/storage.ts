import { promisifyRequest } from 'idb-keyval'
import { builtins } from './media'
import { normalizeClip, type Asset, type Project, type ProjectFont } from './model'

type Recent = Pick<Project, 'id' | 'name'> & { media?: string[] }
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

// Read the index inside the write transaction, even when another tab is editing.
// Legacy entries have no media references until their inline files are migrated.
async function write(id: string, project?: Project) {
  const next = project && splitProject(project)
  const db = await database()
  const tx = db.transaction(['edits', 'media'], 'readwrite')
  const edits = tx.objectStore('edits')
  const media = tx.objectStore('media')
  const list = await recent(edits)
  const rest = list.filter((p) => p.id !== id)
  const previous = list.find((p) => p.id === id)?.media ?? []
  const shared = new Set(rest.flatMap((p) => p.media ?? []))
  try {
    if (next) {
      const known = new Set(previous)
      for (const [key, data] of next.media) {
        if (!known.has(key) && !shared.has(key)) media.put(data, key)
      }
      edits.put(next.edits, id)
      rest.unshift({ id, name: next.edits.name, media: [...next.media.keys()] })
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

export const saveProject = (p: Project) => write(p.id, p)
export const deleteProject = (id: string) => write(id)

export async function loadProject(id: string): Promise<Project | undefined> {
  const db = await database()
  const tx = db.transaction(['edits', 'media'])
  const p: Metadata | Project | undefined = await promisifyRequest(tx.objectStore('edits').get(id))
  if (!p) return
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
  return { ...p, clips, assets: loaded, fonts: faces }
}
