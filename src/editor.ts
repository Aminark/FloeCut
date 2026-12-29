import { create } from 'zustand'
import {
  deleteProject,
  loadSnapshot,
  markOpened,
  recentProjects,
  saveProject,
  StaleProject,
  type Recent,
} from './storage'
import { makeFont, prepareFont, syncFonts } from './fonts'
import { t } from './i18n'
import {
  clamp,
  dimensions,
  duration,
  end,
  frame,
  inside,
  lockedTrack,
  makeClip,
  music,
  place,
  sample,
  split,
  uid,
} from './model'
import type { Project, Clip, Asset, TrackKind } from './model'
import { changeClip } from './keyframes'
import { duplicateGroup, removeClips } from './groups'
import { labelsFor, toggleMarker } from './markers'

type SaveState = 'saved' | 'saving' | 'failed'
type State = {
  project: Project
  time: number
  playing: boolean
  exporting: boolean
  muted: boolean
  selection: string
  undo: Project[]
  redo: Project[]
  recent: Recent[]
  revision?: string
  saveState: SaveState
  toast: string
  busy: boolean
  loop: boolean
  clipboard?: Clip[]
  group: string[]
}

const demo = sample()
export const useEditor = create<State>(() => ({
  project: demo,
  time: 3.4,
  playing: false,
  exporting: false,
  muted: false,
  selection: demo.clips[0].id,
  undo: [],
  redo: [],
  recent: [],
  revision: undefined,
  saveState: 'saving',
  toast: '',
  busy: false,
  loop: false,
  group: [],
}))
export const current = useEditor.getState
export const update = useEditor.setState
useEditor.subscribe(({ project }, prev) => {
  if (project.fonts !== prev.project.fonts) syncFonts(project.fonts, prev.project.fonts)
})
export const selected = (s: State) => s.project.clips.find((c) => c.id === s.selection)
export const locked = lockedTrack
export function selectedClips() {
  const { project, selection, group } = current()
  const ids = new Set([selection, ...group])
  return project.clips.filter((c) => ids.has(c.id))
}
export function toggleInGroup(id: string) {
  const { selection, group } = current()
  const ids = [selection, ...group].filter(Boolean)
  const next = ids.includes(id) ? ids.filter((it) => it !== id) : [id, ...ids]
  update({ selection: next[0] ?? '', group: next.slice(1), playing: false })
}
export function selectAll() {
  const { project } = current()
  const clips = project.clips.filter((c) => !locked(project, c))
  update({ selection: clips[0]?.id ?? '', group: clips.slice(1).map((c) => c.id), playing: false })
}
export function insertGroup(items: Clip[], time: number) {
  const result = duplicateGroup(current().project, items, time)
  if (!result)
    return tell(
      t(
        '请确保轨道没有锁定，并将播放头移到片段之间',
        'Unlock the tracks and move the playhead between clips.',
      ),
    )
  commit({ clips: result.clips }, result.duplicate[0].id)
  update({ group: result.duplicate.slice(1).map((c) => c.id) })
  seek(time)
}
let toastTimer: number
export function tell(message: string) {
  clearTimeout(toastTimer)
  update({ toast: message })
  toastTimer = window.setTimeout(() => update({ toast: '' }), 3000)
}

let origin: Project | undefined
export function beginEdit() {
  origin ??= current().project
}
export function finishEdit() {
  const start = origin
  origin = undefined
  if (start && start !== current().project) checkpoint(start)
}

// Snapshots often share an asset list, and renaming a file can also share its URL.
function releaseMedia(discarded: Project[], kept: Project[] = []) {
  const removed = new Set(discarded.map((p) => p.assets))
  const retained = new Set(kept.map((p) => p.assets))
  for (const assets of retained) removed.delete(assets)
  if (!removed.size) return
  const urls = new Set<string>()
  for (const assets of removed) for (const a of assets) if (a.file) urls.add(a.src)
  for (const assets of retained) for (const a of assets) urls.delete(a.src)
  for (const url of urls) URL.revokeObjectURL(url)
}

const historyLimit = 60
function checkpoint(p: Project) {
  const { project, undo, redo } = current()
  const next = [...undo, p]
  const expired = next.splice(0, Math.max(0, next.length - historyLimit))
  if (redo.length || expired.length) releaseMedia([...redo, ...expired], [project, ...next])
  update({ undo: next, redo: [] })
}
export function commit(changes: Partial<Project>, selection?: string) {
  const s = current()
  const project = { ...s.project, ...changes }
  if (changes.markers || changes.markerLabels) project.markerLabels = labelsFor(project)
  if (project.ratio !== s.project.ratio) {
    const [w, h] = dimensions(s.project.ratio)
    const [newW, newH] = dimensions(project.ratio)
    const resize = (y: number) => Math.round((y * newH * w) / (newW * h))
    project.clips = project.clips.map((c) =>
      c.asset
        ? c
        : { ...c, y: resize(c.y), keyframes: c.keyframes?.map((k) => ({ ...k, y: resize(k.y) })) },
    )
  }
  update({ project, selection: selection ?? s.selection, time: Math.min(s.time, duration(project)) })
  if (!origin) checkpoint(s.project)
  save()
}

export function history(forward = false) {
  finishEdit()
  const s = current(),
    stack = forward ? s.redo : s.undo
  const project = stack.at(-1)
  if (!project) return
  const way = forward
    ? { undo: [...s.undo, s.project], redo: stack.slice(0, -1) }
    : { undo: stack.slice(0, -1), redo: [...s.redo, s.project] }
  update({ ...way, project, group: [], playing: false, time: Math.min(s.time, duration(project)) })
  save()
}

export function seek(time: number) {
  update({ time: clamp(time, 0, duration(current().project)), playing: false })
}
export function patch(props: Partial<Clip>) {
  const s = current(),
    c = selected(s)
  if (!c || locked(s.project, c)) return
  const changes = changeClip(c, props, s.time)
  const clips =
    props.length !== undefined
      ? place(s.project.clips, changes)
      : s.project.clips.map((old) => (old === c ? changes : old))
  commit({ clips })
}

export function addTrack(kind: TrackKind) {
  const { tracks } = current().project
  const track = { id: uid(), kind }
  const first = tracks.findIndex((t) => t.kind === kind)
  const next = tracks.slice()
  next.splice(first === -1 ? tracks.length : first, 0, track)
  commit({ tracks: next })
  return track
}

function insert(
  kind: TrackKind,
  props: Partial<Clip>,
  length: number,
  at?: number,
  trackId?: string,
  source?: Asset,
) {
  let { tracks, clips, assets } = current().project
  if (source && !assets.some((a) => a.id === source.id)) assets = [...assets, source]
  let lane = tracks.find((t) => t.kind === kind && (trackId ? t.id === trackId : !t.locked))
  if (!lane || lane.locked)
    return tell(t('请先解锁轨道，或添加一条新轨道', 'Unlock a track or add a new one.'))
  const neighbors = clips.filter((c) => c.track === lane!.id)
  const start = at ?? (kind === 'text' ? current().time : Math.max(0, ...neighbors.map(end)))
  if (!trackId && kind === 'text' && neighbors.some((c) => c.start < start + length && end(c) > start)) {
    lane = { id: uid(), kind }
    tracks = [lane, ...tracks]
  }
  const clip = makeClip(lane.id, start, length, props)
  commit({ clips: place(clips, clip), tracks, assets }, clip.id)
  seek(start)
}
export function addMedia(a: Asset, at?: number, track?: string) {
  insert(a.kind === 'audio' ? 'audio' : 'visual', { asset: a.id }, a.duration, at, track, a)
}
export function addText(props: Partial<Clip> = {}) {
  const { project, time } = current()
  const remaining = duration(project) - time
  insert(
    'text',
    { text: t('添加文字', 'Add text'), ...props },
    remaining >= 1 / 30 ? Math.min(3, remaining) : 3,
  )
}

export async function importFont(file: File) {
  const state = current()
  const clip = selected(state)
  if (state.busy || state.exporting || !clip || clip.asset || locked(state.project, clip)) return
  update({ busy: true })
  try {
    const font = makeFont(file)
    await prepareFont(font)
    const { project, selection } = current()
    if (project.id !== state.project.id || selection !== clip.id || locked(project, clip)) return
    commit({
      fonts: [...(project.fonts ?? []), font],
      clips: project.clips.map((c) => (c.id === clip.id ? { ...c, font: font.id } : c)),
    })
  } catch {
    tell(
      t(
        '无法载入字体，请选择有效的 TTF、OTF、WOFF 或 WOFF2 文件',
        'Could not load this font. Choose a valid TTF, OTF, WOFF or WOFF2 file.',
      ),
    )
  } finally {
    update({ busy: false })
  }
}

export function edit(action: 'split' | 'duplicate' | 'delete' | 'ripple') {
  const s = current(),
    p = s.project
  const c =
    selected(s) ??
    (action === 'split' ? p.clips.find((c) => inside(c, s.time) && !locked(p, c)) : undefined)
  if (!c) return tell(t('请先选择时间线上的片段', 'Select a clip on the timeline first.'))
  if (locked(p, c)) return tell(t('轨道已锁定', 'Track locked'))
  const items = selectedClips()
  if (items.length > 1) {
    if (items.some((it) => locked(p, it)))
      return tell(t('所选片段包含已锁定的轨道', 'Some selected clips are on locked tracks.'))
    if (action === 'duplicate') return insertGroup(items, Math.max(...items.map(end)))
    if (action === 'split') {
      const clips = p.clips.flatMap((it) =>
        items.includes(it) ? (split(it, frame(s.time)) ?? [it]) : [it],
      )
      if (clips.length === p.clips.length)
        return tell(t('播放头处没有可分割的选中片段', 'No selected clip can be split at the playhead.'))
      return commit({ clips }, '')
    }
    return commit({ clips: removeClips(p.clips, items, action === 'ripple') }, '')
  }
  if (action === 'split') {
    const parts = split(c, frame(s.time))
    if (!parts)
      return tell(t('请将播放头移到所选片段内部', 'Move the playhead inside the selected clip.'))
    commit({ clips: p.clips.flatMap((clip) => (clip === c ? parts : clip)) }, parts[1].id)
  } else if (action === 'duplicate') {
    const copy = { ...c, id: uid(), start: end(c) }
    commit({ clips: place(p.clips, copy) }, copy.id)
    seek(copy.start)
  } else {
    const clips = removeClips(p.clips, [c], action === 'ripple')
    commit({ clips }, '')
  }
}

export function mark() {
  const { project, time } = current()
  commit({ markers: toggleMarker(project.markers, time, duration(project)) })
}

let saveTimer: number
let lastWrite = Promise.resolve()
async function writeCurrent(): Promise<void> {
  const { project, revision } = current()
  try {
    const recent = await saveProject(project, revision)
    // Edits made while IDB was writing share the same on-disk predecessor.
    if (current().project.id === project.id)
      update({
        recent,
        revision: recent[0]?.revision,
        ...(current().project === project && { saveState: 'saved' as const }),
      })
  } catch (error) {
    const state = current()
    if (state.project.id !== project.id) return
    if (error instanceof StaleProject && revision !== undefined) {
      // Keep live URLs, selection and clip IDs. Undo must stay on this new
      // project too, including any drag that was in progress during the save.
      const id = uid()
      const fork = (p: Project) => ({ ...p, id, name: p.name + t(' · 冲突副本', ' · Conflict copy') })
      if (origin) origin = fork(origin)
      update({
        project: fork(state.project),
        undo: state.undo.map(fork),
        redo: state.redo.map(fork),
        revision: undefined,
      })
      await writeCurrent()
      tell(
        current().saveState === 'failed'
          ? t(
              '其他标签页已修改项目，副本保存失败，请下载备份',
              'Another tab changed the project. Saving a copy failed. Download a backup.',
            )
          : t(
              '其他标签页已修改或删除项目，本页已转为独立副本',
              'Another tab changed or deleted the project. This tab now has its own copy.',
            ),
      )
    } else if (state.project === project) update({ saveState: 'failed' })
  }
}
function persist() {
  lastWrite = lastWrite.then(writeCurrent)
  return lastWrite
}
export function save(immediate = false) {
  if (immediate && current().saveState === 'saved' && current().revision) return lastWrite
  clearTimeout(saveTimer)
  update({ saveState: 'saving' })
  if (immediate) return persist()
  saveTimer = window.setTimeout(persist, 240)
}

async function activate(p: Project, isDemo: boolean, expected?: Project, revision?: string) {
  await Promise.all((p.fonts ?? []).map(prepareFont))
  // An edit during save, loading or font preparation still needs its own autosave.
  const previous = current()
  if (expected && previous.project !== expected) {
    tell(t('项目已修改，请重新打开目标项目', 'Project changed. Open the target project again.'))
    return false
  }
  const assets = p.assets.map((a) => (a.file ? { ...a, src: URL.createObjectURL(a.file) } : a))
  origin = undefined
  update({
    project: { ...p, assets },
    revision,
    saveState: 'saving',
    selection: p.clips[0]?.id ?? '',
    playing: false,
    time: isDemo ? 3.4 : 0,
    loop: false,
    clipboard: undefined,
    group: [],
    undo: [],
    redo: [],
  })
  releaseMedia([previous.project, ...previous.undo, ...previous.redo])
  return true
}

export async function openProject(target: Project | string, isDemo = false) {
  finishEdit()
  update({ playing: false })
  const original = current().project
  await save(true)
  if (current().saveState === 'failed')
    return tell(
      t(
        '本地保存失败，切换项目前请检查浏览器存储空间',
        'Save failed. Check browser storage before switching projects.',
      ),
    )
  try {
    const loaded =
      typeof target === 'string' ? await loadSnapshot(target) : { project: target, revision: undefined }
    if (!loaded) throw new Error()
    if (!(await activate(loaded.project, isDemo, original, loaded.revision))) return
    if (loaded.revision) {
      update({ saveState: 'saved' })
      const previous = current().recent
      // A failure to update recency does not make the loaded snapshot unusable.
      const recent = await markOpened(loaded.project.id).catch(() => previous)
      if (current().recent === previous) update({ recent })
      return
    }
    await save(true)
  } catch {
    tell(t('无法读取此项目', 'Could not open this project.'))
  }
}
export async function removeProject(id: string) {
  if (id === current().project.id) return
  const row = current().recent.find((p) => p.id === id)
  lastWrite = lastWrite
    .then(() => deleteProject(id, row && (row.revision ?? '')))
    .then((recent) => update({ recent }))
    .catch((error) =>
      tell(
        error instanceof StaleProject
          ? t(
              '项目在其他标签页已变更，已取消删除',
              'Another tab changed the project. Deletion cancelled.',
            )
          : t('无法删除项目，请重试', 'Could not delete this project. Try again.'),
      ),
    )
  await lastWrite
}

export async function init(onBlocked?: () => void) {
  try {
    const recent = await recentProjects(onBlocked)
    update({ recent })
    const snapshot = recent.length ? await loadSnapshot(recent[0].id) : undefined
    const p = snapshot?.project
    if (p)
      await activate(
        p,
        p.clips[0]?.asset === 'coast' && duration(p) > 3.4,
        undefined,
        snapshot?.revision,
      )
    // Version 1 had inline files and no media index. Migrate only after a full read.
    if (!p || !recent[0].media) await save(true)
    else update({ saveState: 'saved' })
  } catch {
    update({ saveState: 'failed' })
  }
  useEditor.subscribe((s, prev) => {
    if (s.selection !== prev.selection) {
      finishEdit()
      if (s.group.length && s.group === prev.group) update({ group: [] })
    }
  })
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && current().saveState === 'saving') save(true)
  })
}

export function getAsset(id: string) {
  return current().project.assets.find((a) => a.id === id) ?? music.find((a) => a.id === id)
}
