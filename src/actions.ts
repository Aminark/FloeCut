import { t } from './i18n'
import {
  commit,
  current,
  locked,
  seek,
  selected,
  selectedClips,
  insertGroup,
  tell,
  update,
} from './editor'
import { clamp, duration, end, frame, makeClip, place, split, timecode, uid, workRange } from './model'
import { grabStill } from './player'
import { triggerDownload } from './download'
import { importFile } from './media'
import { evaluateClip } from './keyframes'

export function setRange(edge: 'start' | 'end' | 'clear' | 'clip') {
  const { project, time } = current()
  if (edge === 'clear') {
    if (project.range) commit({ range: undefined })
    return
  }
  if (edge === 'clip') {
    const items = selectedClips()
    if (!items.length) return tell(t('请先选择片段', 'Select a clip first'))
    const start = items.reduce((at, c) => Math.min(at, c.start), Infinity)
    const stop = items.reduce((at, c) => Math.max(at, end(c)), 0)
    if (stop - start < 1 / 30 - 1e-7)
      return tell(t('区间至少需要一帧', 'Select a range of at least one frame.'))
    if (project.range?.start !== start || project.range.end !== stop)
      commit({ range: { start, end: stop } })
    seek(start)
    return
  }
  const range = { ...project.range, [edge]: clamp(frame(time), 0, duration(project)) }
  if (range[edge] === project.range?.[edge]) return
  if (!workRange({ ...project, range }))
    return tell(
      edge === 'start'
        ? t('入点需要在出点之前', 'Set the in point before the out point')
        : t('出点需要在入点之后', 'Set the out point after the in point'),
    )
  commit({ range })
}
export function toggleLoop() {
  const { loop, project, time } = current()
  const range = workRange(project)
  update({ loop: !loop })
  if (!loop && range && (time >= range.end || time < range.start)) seek(range.start)
}
export function copyClip() {
  const c = selected(current())
  if (!c) return tell(t('请先选择片段', 'Select a clip first'))
  update({ clipboard: selectedClips() })
  tell(
    t('已复制片段，移动播放头后按 Ctrl+V 粘贴', 'Copied. Move the playhead and press Ctrl+V to paste.'),
  )
}
export function pasteClip() {
  const { project: p, clipboard, time } = current()
  if (!clipboard?.length) return tell(t('请先复制片段', 'Copy a clip first'))
  if (clipboard.some((c) => c.asset && !p.assets.some((a) => a.id === c.asset)))
    return tell(t('原始素材已移除', 'The source media has been removed'))
  if (clipboard.length > 1) return insertGroup(clipboard, time)
  const src = clipboard[0]
  const a = p.assets.find((a) => a.id === src.asset)
  const kind = !a ? 'text' : a.kind === 'audio' ? 'audio' : 'visual'
  const target = selected(current())?.track
  const available = p.tracks.filter((t) => t.kind === kind && !t.locked)
  const lane =
    available.find((t) => t.id === target) ?? available.find((t) => t.id === src.track) ?? available[0]
  if (!lane) return tell(t('请先解锁相应轨道', 'Unlock a compatible track first'))
  const clip = { ...src, id: uid(), track: lane.id, start: time }
  commit({ clips: place(p.clips, clip) }, clip.id)
  seek(clip.start)
}
export function splitAll() {
  const { project: p, time } = current()
  const clips = p.clips.flatMap((c) => (locked(p, c) ? [c] : (split(c, frame(time)) ?? [c])))
  if (clips.length === p.clips.length)
    return tell(t('播放头处没有可分割的片段', 'No clips to split at the playhead'))
  commit({ clips })
}
export function closeGaps() {
  const { project: p } = current()
  const c = selected(current())
  if (!c) return tell(t('请先选择一条轨道上的片段', 'Select a clip on the track first'))
  if (locked(p, c)) return tell(t('轨道已锁定', 'Track is locked'))
  let at = 0
  const lane = p.clips.filter((clip) => clip.track === c.track).sort((a, b) => a.start - b.start)
  const starts = new Map(
    lane.map((clip) => {
      const start = at
      at += clip.length
      return [clip.id, start]
    }),
  )
  commit({
    clips: p.clips.map((clip) =>
      clip.track === c.track ? { ...clip, start: starts.get(clip.id)! } : clip,
    ),
  })
  seek(starts.get(c.id)!)
}
export async function snapshot() {
  if (current().exporting || !duration(current().project)) return
  try {
    const name = current().project.name + '-' + timecode(current().time).replaceAll(':', '-') + '.png'
    const href = URL.createObjectURL(await grabStill())
    triggerDownload(href, name)
    window.setTimeout(() => URL.revokeObjectURL(href), 30000)
  } catch (e) {
    tell(e instanceof Error ? e.message : t('截图失败', 'Could not save snapshot'))
  }
}
export async function freeze() {
  const { project: p, time, busy } = current(),
    c = selected(current())
  if (busy || !c || locked(p, c) || p.assets.find((a) => a.id === c.asset)?.kind !== 'video')
    return tell(t('请先选择未锁定的视频', 'Select a video on an unlocked track'))
  update({ busy: true })
  try {
    const data = await grabStill(c)
    const a = await importFile(
      new File([data], t('定格 ', 'Freeze frame ') + timecode(time).replaceAll(':', '-') + '.png', {
        type: 'image/png',
      }),
    )
    if (current().project !== p) {
      URL.revokeObjectURL(a.src)
      return tell(t('项目已修改，请重试', 'The project has changed. Try again.'))
    }
    const cuts = split(c, time)
    const at = cuts ? time : time - c.start < c.length / 2 ? c.start : end(c)
    const props = evaluateClip(c, time - c.start)
    const still = makeClip(c.track, at, 2, {
      ...props,
      id: uid(),
      asset: a.id,
      start: at,
      length: 2,
      rate: 1,
      offset: 0,
      motion: 'none',
      keyframes: undefined,
      transition: undefined,
      fadeIn: 0,
      fadeOut: 0,
    })
    const clips = p.clips
      .flatMap((old) => (old === c && cuts ? cuts : [old]))
      .map((other) =>
        other.track === c.track && other.start >= at ? { ...other, start: other.start + 2 } : other,
      )
    commit({ clips: [...clips, still], assets: [a, ...p.assets] }, still.id)
    seek(at)
    tell(
      t(
        '已插入 2 秒定格，可拖动边缘调整时长',
        'Added a 2-second freeze frame. Drag its edges to adjust the duration.',
      ),
    )
  } catch (e) {
    tell(e instanceof Error ? e.message : t('无法生成定格画面', 'Could not create a freeze frame'))
  } finally {
    update({ busy: false })
  }
}
