import { builtins, importFile } from './media'
import { fontExtension, makeFont } from './fonts'
import { t } from './i18n'
import { makeClip, normalizeClip, ratios, uid, type Asset, type Clip, type Project } from './model'
import { properties } from './keyframes'
import { transitionNames } from './transitions'

// A short signature and the byte count of the JSON manifest precede the original
// media bytes. Slicing the Blob avoids decoding large videos into JS memory.
const signature = 'FLOECUT1'
const headerSize = signature.length + 4
const maxManifestSize = 32 * 1024 * 1024

interface Entry {
  id: string
  name?: string
  favorite?: boolean
  file?: { name: string; type: string; size: number; kind: Asset['kind'] }
}
type Manifest = Omit<Project, 'id' | 'assets' | 'fonts'> & {
  assets: Entry[]
  fonts?: { id: string; name: string; file: { name: string; type: string; size: number } }[]
}

function check(
  valid: unknown,
  error = t('项目文件不完整或格式不正确', 'The project file is incomplete or invalid.'),
): asserts valid {
  if (!valid) throw new Error(error)
}

export function createBackup(project: Project) {
  const files: File[] = []
  const { id: _id, assets, fonts, ...edits } = project
  const manifest: Manifest = {
    ...edits,
    assets: assets.map(({ id, src, file, kind, name, favorite }) => {
      if (!file) {
        check(
          builtins.get(id)?.src === src,
          t('找不到素材原文件，请重新导入素材', 'Source file missing. Import the media again.'),
        )
        return { id, name, favorite }
      }
      files.push(file)
      return { id, name, favorite, file: { name: file.name, type: file.type, size: file.size, kind } }
    }),
    fonts: fonts?.map(({ id, name, file }) => {
      files.push(file)
      return { id, name, file: { name: file.name, type: file.type, size: file.size } }
    }),
  }
  const json = new TextEncoder().encode(JSON.stringify(manifest))
  check(
    json.length <= maxManifestSize,
    t(
      '项目编辑数据过大，请分成多个项目备份',
      'Too much editing data. Split this project before backing it up.',
    ),
  )
  const header = new Uint8Array(headerSize)
  header.set(new TextEncoder().encode(signature))
  new DataView(header.buffer).setUint32(signature.length, json.length, true)
  return new Blob([header, json, ...files], { type: 'application/octet-stream' })
}

function uniqueIds(rows: { id: string }[]) {
  check(Array.isArray(rows))
  const ids = new Set<string>()
  for (const row of rows) {
    check(row && typeof row.id === 'string' && row.id.length && !ids.has(row.id))
    ids.add(row.id)
  }
  return ids
}

const defaults = makeClip('', 0, 0)
function validateClip(c: Clip) {
  for (const key of Object.keys(defaults) as (keyof Clip)[]) {
    check(typeof c[key] === typeof defaults[key])
  }
  check(c.start >= 0 && c.length > 0 && c.offset >= 0 && c.rate >= 0.25 && c.rate <= 4)
  check(c.fit === 'cover' || c.fit === 'contain')
  if (c.motionRange) {
    check(
      Array.isArray(c.motionRange) && c.motionRange.length === 2 && c.motionRange.every(Number.isFinite),
    )
  }
  if (c.keyframes !== undefined) {
    check(Array.isArray(c.keyframes))
    for (const point of c.keyframes) {
      check(point && Number.isFinite(point.time) && properties.every((k) => Number.isFinite(point[k])))
    }
  }
  if (c.transition !== undefined) {
    const t = c.transition
    check(
      t &&
        typeof t.type === 'string' &&
        Object.hasOwn(transitionNames, t.type) &&
        Number.isFinite(t.duration) &&
        t.duration > 0,
    )
  }
  if (c.crop !== undefined) {
    const crop = c.crop
    check(crop && [crop.top, crop.left, crop.bottom, crop.right].every(Number.isFinite))
  }
  for (const n of [c.hue, c.blur, c.vignette, c.tolerance, c.motionTime, c.stroke, c.tracking])
    check(n === undefined || Number.isFinite(n))
  for (const color of [c.strokeColor, c.chroma]) check(color === undefined || typeof color === 'string')
  if (c.mosaic !== undefined) {
    const m = c.mosaic
    check(
      m &&
        [m.left, m.top, m.width, m.height].every((v) => Number.isFinite(v) && v >= 0 && v <= 100) &&
        Number.isFinite(m.block) &&
        m.block >= 2 &&
        m.block <= 120,
    )
  }
  if (c.sound !== undefined) {
    const s = c.sound
    check(
      s &&
        [s.low, s.mid, s.high].every((v) => Number.isFinite(v) && Math.abs(v) <= 12) &&
        Number.isFinite(s.pan) &&
        Math.abs(s.pan) <= 100 &&
        typeof s.highpass === 'boolean',
    )
  }
  check(c.backdrop === undefined || typeof c.backdrop === 'boolean')
}

function validate(p: Manifest, bodySize: number) {
  check(p && typeof p.name === 'string' && p.name.trim().length && ratios.includes(p.ratio))
  check(typeof p.background === 'string' && /^#[a-f\d]{6}$/i.test(p.background))
  check(Array.isArray(p.markers) && p.markers.every((n) => Number.isFinite(n) && n >= 0))
  if (p.markerLabels !== undefined) {
    const labels = p.markerLabels
    check(labels && typeof labels === 'object' && !Array.isArray(labels))
    const times = new Set(p.markers.map(String))
    for (const [key, name] of Object.entries(labels)) {
      check(times.has(key) && typeof name === 'string' && name.length <= 120 && !/[\r\n]/.test(name))
    }
  }
  if (p.range !== undefined)
    check(p.range && typeof p.range === 'object' && Object.values(p.range).every(Number.isFinite))
  uniqueIds(p.tracks)
  check(p.tracks.every((t) => t.name === undefined || typeof t.name === 'string'))
  uniqueIds(p.assets)
  uniqueIds(p.clips)
  const lanes = new Map(p.tracks.map((t) => [t.id, t.kind]))
  check(p.tracks.every((t) => ['text', 'audio', 'visual'].includes(t.kind)))
  check(['text', 'audio', 'visual'].every((kind) => p.tracks.some((t) => t.kind === kind)))
  const kinds = new Map<string, Asset['kind']>()
  for (const entry of p.assets) {
    check(entry.name === undefined || typeof entry.name === 'string')
    check(entry.favorite === undefined || typeof entry.favorite === 'boolean')
    if (entry.file === undefined) {
      const local = builtins.get(entry.id)
      check(local, t('项目包含无法识别的内置素材', 'Unknown built-in media in this project.'))
      kinds.set(entry.id, local.kind)
    } else {
      const f = entry.file
      check(
        f &&
          typeof f.name === 'string' &&
          typeof f.type === 'string' &&
          ['image', 'audio', 'video'].includes(f.kind),
      )
      check(Number.isSafeInteger(f.size) && f.size > 0)
      bodySize -= f.size
      kinds.set(entry.id, f.kind)
    }
  }
  if (p.fonts !== undefined) {
    uniqueIds(p.fonts)
    for (const { name, file } of p.fonts) {
      check(typeof name === 'string' && file && typeof file.type === 'string')
      check(typeof file.name === 'string' && fontExtension.test(file.name))
      check(Number.isSafeInteger(file.size) && file.size > 0)
      bodySize -= file.size
    }
  }
  check(
    bodySize === 0,
    t('素材数据不完整，请重新选择备份文件', 'Incomplete media data. Select a complete backup.'),
  )
  p.clips = p.clips.map(normalizeClip)
  for (const clip of p.clips) {
    validateClip(clip)
    const kind = clip.asset === undefined ? 'text' : kinds.get(clip.asset)
    check(
      kind && lanes.get(clip.track) === (kind === 'image' || kind === 'video' ? 'visual' : kind),
      t('片段缺少对应素材或轨道', 'A clip is missing its media or track.'),
    )
  }
}

// New clip identities ensure the player never reuses a source from the old project.
export function copyProject(p: Project, label = t('副本', 'Copy')): Project {
  const tracks = new Map(p.tracks.map((t) => [t.id, uid()]))
  const assets = new Map(p.assets.map((a) => [a.id, a.file ? uid() : a.id]))
  return {
    ...p,
    id: uid(),
    name: p.name + ' · ' + label,
    tracks: p.tracks.map((t) => ({ ...t, id: tracks.get(t.id)! })),
    assets: p.assets.map((a) =>
      a.file ? { ...a, id: assets.get(a.id)!, blobKey: a.blobKey ?? a.id, src: '' } : { ...a },
    ),
    fonts: p.fonts?.slice(),
    clips: p.clips.map((c) => ({
      ...c,
      id: uid(),
      track: tracks.get(c.track)!,
      asset: c.asset === undefined ? undefined : assets.get(c.asset),
    })),
    markers: [...p.markers],
    markerLabels: p.markerLabels && { ...p.markerLabels },
  }
}

export async function readBackup(blob: Blob, decode = importFile): Promise<Project> {
  const header = await blob.slice(0, headerSize).arrayBuffer()
  check(
    header.byteLength === headerSize &&
      new TextDecoder().decode(header.slice(0, signature.length)) === signature,
    t('请选择支持的 .floecut 项目文件', 'Choose a supported .floecut project file.'),
  )
  const size = new DataView(header).getUint32(signature.length, true)
  let offset = headerSize + size
  check(size <= maxManifestSize && offset <= blob.size)
  let manifest: Manifest
  try {
    manifest = JSON.parse(await blob.slice(headerSize, offset).text(), (key, value) => {
      check(key !== '__proto__' && key !== 'constructor' && key !== 'prototype')
      check(typeof value !== 'number' || Number.isFinite(value))
      return value
    })
  } catch {
    throw new Error(
      t('无法解析项目数据，请检查备份文件', 'Could not read project data. Check the backup file.'),
    )
  }
  validate(manifest, blob.size - offset)
  const assets: Asset[] = []
  for (const { id, file, name, favorite } of manifest.assets) {
    if (!file) {
      const source = builtins.get(id)!
      assets.push({ ...source, name: name ?? source.name, favorite })
      continue
    }
    const data = blob.slice(offset, offset + file.size)
    offset += file.size
    // Regenerate thumbnails and waveforms locally, never use URLs from an archive.
    const source = await decode(new File([data], file.name, { type: file.type }))
    URL.revokeObjectURL(source.src)
    check(
      source.kind === file.kind && source.file,
      t('备份中的媒体类型与项目不一致', 'Media type does not match the backup manifest.'),
    )
    assets.push({ ...source, id, blobKey: uid(), name: name ?? source.name, favorite, src: '' })
  }
  // Archive identifiers are private to the file. Never reuse them as local media keys.
  const families = new Map<string, string>()
  const fonts = manifest.fonts?.map(({ id, name, file }) => {
    const data = blob.slice(offset, offset + file.size)
    offset += file.size
    const font = makeFont(new File([data], file.name, { type: file.type }))
    families.set(id, font.id)
    return { ...font, name }
  })
  for (const c of manifest.clips) c.font = families.get(c.font) ?? c.font
  return copyProject({ ...manifest, assets, fonts, id: '' }, t('已恢复', 'Restored'))
}
