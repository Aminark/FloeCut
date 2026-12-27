import { t } from './i18n'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties, MouseEvent, PointerEvent as ReactPointer } from 'react'
import {
  Undo2,
  Redo2,
  Scissors,
  Copy,
  Trash2,
  Magnet,
  Plus,
  Minus,
  Type,
  Music2,
  Film,
  Eye,
  EyeOff,
  Volume2,
  VolumeX,
  LockKeyhole,
  LockKeyholeOpen,
  Maximize,
  BookmarkPlus,
  ListVideo,
  FoldHorizontal,
  ChevronDown,
  MousePointer2,
  Camera,
  Repeat,
  Snowflake,
  Ellipsis,
  CopyPlus,
  ClipboardPaste,
  ScissorsLineDashed,
  X,
  AlignHorizontalSpaceAround,
  SquareDashedMousePointer,
} from 'lucide-react'
import {
  setRange,
  toggleLoop,
  copyClip,
  pasteClip,
  splitAll,
  closeGaps,
  freeze,
  snapshot,
} from './actions'
import { jumpKey } from './Keybar'
import { shiftClips } from './groups'
import { previousClip, transitionNames, transitionLength } from './transitions'
import {
  addMedia,
  addTrack,
  commit,
  current,
  edit,
  getAsset,
  history,
  locked,
  mark,
  seek,
  selected,
  tell,
  toggleInGroup,
  update,
  useEditor,
} from './editor'
import { clamp, duration, end, frame, nearest, place, timecode, trim, workRange } from './model'
import type { Asset, Clip, Track, TrackKind } from './model'
import { pause } from './player'
import { Popup, Tool, Wave } from './ui'
import { addFiles } from './Library'
import { useTrackMenu } from './TrackMenu'
import { laneName, nextPoint } from './trackTools'
import { waveform } from './media'
import './timeline-ux.css'

const types = {
  text: { icon: Type, label: () => t('添加文字轨道', 'Add text track') },
  visual: { icon: Film, label: () => t('添加视频轨道', 'Add video track') },
  audio: { icon: Music2, label: () => t('添加音频轨道', 'Add audio track') },
}
const steps = [0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800, 3600]
function rulerLabel(n: number) {
  return timecode(n, false) + (n % 1 ? (n % 1).toFixed(2).slice(1) : '')
}

// pointerX is relative to the visible time axis, excluding the sticky track labels.
export function anchoredZoom(zoom: number, scrollLeft: number, pointerX: number, deltaPixels: number) {
  const next = clamp(zoom * 2 ** (-deltaPixels / 320), 0.5, 8)
  const x = Math.max(0, pointerX)
  return { zoom: next, scrollLeft: Math.max(0, ((scrollLeft + x) * next) / zoom - x) }
}

type Bounds = Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom'>
export function marqueeIntersects(a: Bounds, b: Bounds) {
  return a.left <= b.right && a.right >= b.left && a.top <= b.bottom && a.bottom >= b.top
}

function TrackLabel({ track, open }: { track: Track; open: (e: MouseEvent) => void }) {
  const { icon: Icon } = types[track.kind]
  const tracks = useEditor((s) => s.project.tracks)
  const label = laneName(tracks, track) + t(' · 轨道操作', ' · Track options')
  function set(values: Partial<Track>) {
    commit({ tracks: current().project.tracks.map((t) => (t === track ? { ...t, ...values } : t)) })
  }
  return (
    <div
      className={'track-label track-options' + (track.name && track.kind !== 'text' ? ' named' : '')}
      onContextMenu={open}
    >
      <button
        className="track-trigger"
        onClick={open}
        title={label}
        aria-label={label}
        aria-haspopup="dialog"
      >
        {track.name ? <span>{track.name}</span> : <Icon />}
        <ChevronDown />
      </button>
      <Tool
        title={track.locked ? t('解锁轨道', 'Unlock track') : t('锁定轨道', 'Lock track')}
        onClick={() => set({ locked: !track.locked })}
      >
        {track.locked ? <LockKeyhole className="on" /> : <LockKeyholeOpen />}
      </Tool>
      {track.kind !== 'audio' && (
        <Tool
          title={track.hidden ? t('显示轨道', 'Show track') : t('隐藏轨道', 'Hide track')}
          onClick={() => set({ hidden: !track.hidden })}
        >
          {track.hidden ? <EyeOff className="on" /> : <Eye />}
        </Tool>
      )}
      {track.kind !== 'text' && (
        <Tool
          title={track.muted ? t('取消轨道静音', 'Unmute track') : t('轨道静音', 'Mute track')}
          onClick={() => set({ muted: !track.muted })}
        >
          {track.muted ? <VolumeX className="on" /> : <Volume2 />}
        </Tool>
      )}
    </div>
  )
}

// Split clips share a decode. Limit peak extraction to one video buffer at a time.
const videoWaves = new WeakMap<Asset, Promise<Asset | undefined>>()
let waveQueue = Promise.resolve()

function VideoWave({ asset, clip }: { asset: Asset; clip: Clip }) {
  const [decoded, setDecoded] = useState<Asset>()
  useEffect(() => {
    if (asset.peaks || !(asset.duration > 0 && asset.duration <= 600)) return
    if (asset.file && asset.file.size > 32 * 1024 * 1024) return
    if (!asset.src && !asset.file) return
    let job = videoWaves.get(asset)
    if (!job) {
      job = waveQueue.then(async () => {
        let src = asset.src
        try {
          if (!src && asset.file) src = URL.createObjectURL(asset.file)
          const peaks = await waveform(src)
          if (peaks.some((v) => v > 0)) return { ...asset, peaks }
        } catch {
          // Videos without a decodable audio stream simply retain the filmstrip.
        } finally {
          if (src && !asset.src) URL.revokeObjectURL(src)
        }
      })
      videoWaves.set(asset, job)
      waveQueue = job.then(() => {})
    }
    let active = true
    job.then((result) => {
      if (active) setDecoded(result)
    })
    return () => {
      active = false
    }
  }, [asset])
  const source = asset.peaks ? asset : decoded
  if (source?.id !== asset.id || source.src !== asset.src || !source.peaks?.some((v) => v > 0))
    return null
  return <Wave asset={source} offset={clip.offset} span={clip.length * clip.rate} />
}

function ClipContent({ c, a, width }: { c: Clip; a?: Asset; width: number }) {
  if (!a)
    return (
      <span className="clip-name">
        <Type />
        {c.text}
      </span>
    )
  if (a.kind === 'audio')
    return (
      <>
        <span className="clip-name">
          <Music2 />
          {a.name}
        </span>
        <Wave asset={a} offset={c.offset} span={c.length * c.rate} />
      </>
    )
  const frames = a.frames
  const count = Math.min(120, Math.max(1, Math.ceil(width / 85)))
  return (
    <>
      <div className="strip" style={frames ? {} : { backgroundImage: 'url("' + a.thumb + '")' }}>
        {frames &&
          Array.from({ length: count }, (_, i) => (
            <img
              key={i}
              alt=""
              draggable={false}
              src={
                frames[
                  Math.min(
                    frames.length - 1,
                    Math.floor(
                      ((c.offset + (i * c.length * c.rate) / count) * frames.length) / a.duration,
                    ),
                  )
                ]
              }
            />
          ))}
      </div>
      {a.kind === 'video' && c.volume > 0 && <VideoWave asset={a} clip={c} />}
      <span className="clip-name">{a.name}</span>
    </>
  )
}

export function followPointer(
  pointerId: number,
  move: (e: PointerEvent) => void,
  done?: (apply: boolean) => void,
) {
  const project = current().project
  const control = new AbortController()
  const options = { signal: control.signal }
  function stop(apply: boolean) {
    control.abort()
    done?.(apply)
  }
  function handle(e: PointerEvent) {
    if (e.pointerId !== pointerId) return
    // A keyboard edit during a drag invalidates the clip snapshot used by its preview.
    const valid = current().project === project && !current().exporting
    if (valid && e.type === 'pointermove') return move(e)
    stop(valid && e.type === 'pointerup')
  }
  window.addEventListener('pointermove', handle, options)
  window.addEventListener('pointerup', handle, options)
  window.addEventListener('pointercancel', handle, options)
  window.addEventListener('blur', () => stop(false), options)
}

function Head({ scale }: { scale: number }) {
  const time = useEditor((s) => s.time)
  return (
    <div className="head-line" style={{ left: 'calc(var(--gutter) + ' + time * scale + 'px)' }}>
      <i />
    </div>
  )
}

export function Timeline({
  showTransitions,
  showMarkers,
}: {
  showTransitions: () => void
  showMarkers?: () => void
}) {
  const p = useEditor((s) => s.project)
  const chosen = useEditor(selected)
  const canUndo = useEditor((s) => s.undo.length > 0),
    canRedo = useEditor((s) => s.redo.length > 0)
  const [view, setView] = useState({ zoom: 1, scrollLeft: 0 })
  const { zoom } = view
  const wheelView = useRef<typeof view | null>(null)
  const [viewport, setViewport] = useState(1000)
  const [snap, setSnap] = useState(true)
  const [menu, setMenu] = useState(false)
  const [more, setMore] = useState(false)
  const tools = useTrackMenu()
  const loop = useEditor((s) => s.loop)
  const hasClipboard = useEditor((s) => !!s.clipboard)
  const region = workRange(p)
  const [blade, setBlade] = useState(false)
  const [temp, setTemp] = useState<Clip>()
  const [batch, setBatch] = useState<Clip[]>()
  const group = useEditor((s) => s.group)
  const [over, setOver] = useState('')
  const scroll = useRef<HTMLDivElement>(null),
    ruler = useRef<HTMLDivElement>(null),
    marquee = useRef<HTMLDivElement>(null)
  const total = duration(p)
  const scale = Math.max(0.01, (viewport - 40) / Math.max(total, 6)) * zoom
  // Leave room for the anchor even when a short project still fits in the viewport.
  const width = Math.max(
    viewport + Math.ceil(Math.min(view.scrollLeft, total * scale)),
    total * scale + 24,
  )
  const step = steps.find((n) => n * scale >= 72) ?? 3600
  const usable = chosen && !locked(p, chosen)
  const [scrollX, setScrollX] = useState(0)
  const first = Math.max(0, Math.floor(scrollX / scale / step) - 1)
  const ticks = Array.from(
    { length: Math.ceil(viewport / step / scale) + 3 },
    (_, i) => step * (first + i),
  ).filter((n) => n < width / scale)
  useEffect(() => {
    const el = scroll.current!
    const resize = new ResizeObserver(() => setViewport(el.clientWidth - ruler.current!.offsetLeft))
    resize.observe(el)
    return () => resize.disconnect()
  }, [])
  useLayoutEffect(() => {
    const el = scroll.current!
    const followHead = () => {
      const x = current().time * scale
      if (x > el.scrollLeft + viewport - 2 || x < el.scrollLeft) el.scrollLeft = x - viewport * 0.38
    }
    if (wheelView.current === view) {
      el.scrollLeft = view.scrollLeft
      wheelView.current = null
    } else followHead()
    const unsubscribe = useEditor.subscribe((s, old) => {
      if (s.time !== old.time) followHead()
    })
    function wheel(e: WheelEvent) {
      const zooming = e.ctrlKey || e.metaKey || e.altKey
      if (!zooming && !e.shiftKey) return
      e.preventDefault()
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? viewport : 1
      if (!zooming) {
        el.scrollLeft += (Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY) * unit
        return
      }
      if (!marquee.current!.hidden) return
      const x = e.clientX - el.getBoundingClientRect().left - ruler.current!.offsetLeft
      const from = wheelView.current ?? { zoom, scrollLeft: el.scrollLeft }
      const next = anchoredZoom(from.zoom, from.scrollLeft, x, (e.deltaY || e.deltaX) * unit)
      if (next.zoom === from.zoom) return
      wheelView.current = next
      // Render the new ruler ticks together with the zoomed clips.
      setScrollX(next.scrollLeft)
      setView(next)
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => {
      el.removeEventListener('wheel', wheel)
      unsubscribe()
    }
  }, [scale, viewport, view])

  function offset(x: number) {
    return (x - ruler.current!.getBoundingClientRect().left) / scale
  }
  function scrub(e: ReactPointer) {
    if (e.button !== 0 || !e.isPrimary) return
    e.preventDefault()
    const move = (ev: { clientX: number }) => seek(frame(offset(ev.clientX)))
    move(e)
    followPointer(e.pointerId, move)
  }

  function selectLane(e: ReactPointer<HTMLDivElement>) {
    if (e.button !== 0 || !e.isPrimary || e.target !== e.currentTarget) return
    e.preventDefault()
    pause()
    const lane = e.currentTarget
    lane.setPointerCapture(e.pointerId)
    const box = marquee.current!
    const content = box.parentElement!
    const origin = content.getBoundingClientRect()
    const x = e.clientX - origin.left
    const y = e.clientY - origin.top
    const at = frame(offset(e.clientX))
    const { selection, group } = current()
    let base: string[] = []
    const threshold = e.shiftKey ? 1 : 5
    let clips: { id: string; bounds: Bounds }[] | undefined

    function move(ev: PointerEvent) {
      if (ev.pointerId !== e.pointerId || current().project !== p) return
      if (
        !clips &&
        Math.max(Math.abs(ev.clientX - e.clientX), Math.abs(ev.clientY - e.clientY)) <= threshold
      )
        return
      const rect = content.getBoundingClientRect()
      // Measure once in content coordinates, so both axes continue to work while scrolled.
      if (!clips) {
        const unlocked = new Set(p.clips.filter((c) => !locked(p, c)).map((c) => c.id))
        if (e.shiftKey) base = [selection, ...group].filter((id) => unlocked.has(id))
        clips = Array.from(content.querySelectorAll<HTMLElement>('[data-clip]'))
          .filter((el) => unlocked.has(el.dataset.clip!))
          .map((el) => {
            const { left, top, right, bottom } = el.getBoundingClientRect()
            return {
              id: el.dataset.clip!,
              bounds: {
                left: left - rect.left,
                top: top - rect.top,
                right: right - rect.left,
                bottom: bottom - rect.top,
              },
            }
          })
      }
      const toX = clamp(ev.clientX - rect.left, ruler.current!.offsetLeft, rect.width)
      const toY = clamp(ev.clientY - rect.top, ruler.current!.offsetHeight, rect.height)
      const bounds = {
        left: Math.min(x, toX),
        top: Math.min(y, toY),
        right: Math.max(x, toX),
        bottom: Math.max(y, toY),
      }
      box.hidden = false
      box.style.left = bounds.left + 'px'
      box.style.top = bounds.top + 'px'
      box.style.width = bounds.right - bounds.left + 'px'
      box.style.height = bounds.bottom - bounds.top + 'px'
      const ids = new Set(base)
      for (const clip of clips) if (marqueeIntersects(bounds, clip.bounds)) ids.add(clip.id)
      const [first = '', ...rest] = ids
      const state = current()
      if (
        first !== state.selection ||
        rest.length !== state.group.length ||
        rest.some((id, i) => id !== state.group[i])
      )
        update({ selection: first, group: rest })
    }
    function finish(ev: PointerEvent) {
      if (ev.pointerId !== e.pointerId) return
      if (ev.type === 'pointerup') move(ev)
      lane.onpointermove = lane.onpointerup = lane.onpointercancel = lane.onlostpointercapture = null
      box.hidden = true
      if (current().project !== p) return
      if (ev.type !== 'pointerup') update({ selection, group })
      else if (!clips) {
        if (!e.shiftKey) update({ selection: '', group: [] })
        seek(at)
      }
    }
    lane.onpointermove = move
    lane.onpointerup = lane.onpointercancel = lane.onlostpointercapture = finish
  }

  function grab(e: ReactPointer, c: Clip) {
    if (e.button !== 0 || !e.isPrimary) return
    e.preventDefault()
    e.stopPropagation()
    pause()
    if ((e.shiftKey || e.ctrlKey || e.metaKey) && !blade) {
      if (locked(p, c)) return tell(t('轨道已锁定', 'Track is locked'))
      toggleInGroup(c.id)
      return
    }
    if (!blade && group.length && chosen && (c === chosen || group.includes(c.id))) {
      const ids = new Set([...group, chosen.id])
      const start = e.clientX
      const points = [
        0,
        current().time,
        ...p.markers,
        ...p.clips.filter((it) => !ids.has(it.id)).flatMap((it) => [it.start, end(it)]),
      ]
      let dragged: Clip[] | undefined
      followPointer(
        e.pointerId,
        (ev) => {
          if (!dragged && Math.abs(ev.clientX - start) < 3) return
          const at = frame(c.start + (ev.clientX - start) / scale)
          dragged = shiftClips(p, ids, (snap ? nearest(at, points, scale) : at) - c.start)
          setBatch(dragged)
        },
        (apply) => {
          setBatch(undefined)
          if (!apply) return
          if (!dragged) {
            update({ selection: c.id, group: [] })
            seek(frame(offset(start)))
          } else if (dragged !== p.clips) commit({ clips: dragged })
          else tell(t('已到达轨道边界或相邻片段', 'Reached the track boundary or an adjacent clip'))
        },
      )
      return
    }
    update({ selection: c.id, group: [] })
    if (locked(p, c)) return tell(t('轨道已锁定', 'Track is locked'))
    const edge = (e.target as HTMLElement).dataset.edge as 'left' | 'right' | undefined
    if (blade && !edge) {
      seek(frame(offset(e.clientX)))
      edit('split')
      return
    }
    const points = [
      0,
      current().time,
      ...p.markers,
      ...p.clips.filter((it) => it.id !== c.id).flatMap((it) => [it.start, end(it)]),
    ]
    const kind = p.tracks.find((t) => t.id === c.track)!.kind
    const from = offset(e.clientX)
    const magnet = (n: number) => (snap ? nearest(frame(n), points, scale) : frame(n))
    let moved: Clip | undefined
    followPointer(
      e.pointerId,
      (ev) => {
        const delta = offset(ev.clientX) - from
        if (!moved && Math.abs(delta * scale) < 3 && Math.abs(ev.clientY - e.clientY) < 6) return
        if (edge) {
          const next = magnet((edge === 'left' ? c.start : end(c)) + delta)
          moved = trim(c, edge, next, getAsset(c.asset ?? ''), p.clips)
        } else {
          const dest = document
            .elementFromPoint(ev.clientX, ev.clientY)
            ?.closest<HTMLElement>('[data-track]')?.dataset.track
          const lane = p.tracks.find((t) => t.id === dest && t.kind === kind && !t.locked)
          let start = magnet(c.start + delta)
          if (start === frame(c.start + delta) && snap) {
            const right = nearest(start + c.length, points, scale)
            start = right - c.length
          }
          moved = { ...c, start: Math.max(0, start), track: lane?.id ?? c.track }
        }
        setTemp(moved)
      },
      (apply) => {
        setTemp(undefined)
        if (!apply) return
        if (moved) commit({ clips: place(p.clips, moved) })
        else if (!edge) seek(clamp(frame(offset(e.clientX)), c.start, end(c) - 0.001))
      },
    )
  }
  const setFactor = (n: number) => setView({ zoom: clamp(n, 0.5, 8), scrollLeft: 0 })
  const clips = temp ? p.clips.map((c) => (c.id === temp.id ? temp : c)) : (batch ?? p.clips)
  return (
    <section className="timeline" aria-label={t('时间线', 'Timeline')}>
      <header className="toolbar">
        <Tool
          title={t('选择工具 (V)', 'Selection tool (V)')}
          aria-pressed={!blade}
          onClick={() => setBlade(false)}
        >
          <MousePointer2 fill="currentColor" />
        </Tool>
        <i />
        <Tool title={t('撤销 (Ctrl+Z)', 'Undo (Ctrl+Z)')} disabled={!canUndo} onClick={() => history()}>
          <Undo2 />
        </Tool>
        <Tool
          title={t('重做 (Ctrl+Shift+Z)', 'Redo (Ctrl+Shift+Z)')}
          disabled={!canRedo}
          onClick={() => history(true)}
        >
          <Redo2 />
        </Tool>
        <i />
        <Tool title={t('分割 (S)', 'Split (S)')} onClick={() => edit('split')} aria-pressed={blade}>
          <Scissors />
        </Tool>
        <Tool
          title={t('复制片段 (Ctrl+D)', 'Duplicate clip (Ctrl+D)')}
          disabled={!usable}
          onClick={() => edit('duplicate')}
        >
          <Copy />
        </Tool>
        <Tool
          title={t('删除 (Delete)', 'Delete clip (Delete)')}
          disabled={!usable}
          onClick={() => edit('delete')}
        >
          <Trash2 />
        </Tool>
        <Tool
          title={t('删除并闭合空隙 (Shift+Delete)', 'Ripple delete (Shift+Delete)')}
          disabled={!usable}
          onClick={() => edit('ripple')}
        >
          <FoldHorizontal />
        </Tool>
        <Tool
          title={t('定格视频 (Shift+F)', 'Freeze frame (Shift+F)')}
          disabled={!usable || p.assets.find((a) => a.id === chosen.asset)?.kind !== 'video'}
          onClick={freeze}
        >
          <Snowflake />
        </Tool>
        <div className="extra-ops">
          <Tool
            title={t('更多剪辑工具', 'More editing tools')}
            aria-expanded={more}
            onClick={() => setMore(!more)}
          >
            <Ellipsis />
          </Tool>
          {more && (
            <Popup close={() => setMore(false)} className="edit-options">
              <button
                disabled={!chosen}
                onClick={(e) => {
                  if (chosen)
                    tools.open(
                      e,
                      p.tracks.find((t) => t.id === chosen.track)!,
                      current().time,
                      chosen,
                    )
                  setMore(false)
                }}
              >
                <Ellipsis />
                {t('片段操作与属性粘贴', 'Clip options')}
              </button>
              <button
                onClick={() => {
                  splitAll()
                  setMore(false)
                }}
              >
                <ScissorsLineDashed />
                {t('分割全部未锁定轨道', 'Split unlocked tracks')}
              </button>
              <button
                disabled={!usable}
                onClick={() => {
                  copyClip()
                  setMore(false)
                }}
              >
                <CopyPlus />
                {t('复制到剪贴板', 'Copy to clipboard')}
              </button>
              <button
                disabled={!hasClipboard}
                onClick={() => {
                  pasteClip()
                  setMore(false)
                }}
              >
                <ClipboardPaste />
                {t('粘贴到播放头', 'Paste at playhead')}
              </button>
              <button
                disabled={!usable}
                onClick={() => {
                  closeGaps()
                  setMore(false)
                }}
              >
                <AlignHorizontalSpaceAround />
                {t('删除本轨道所有间隙', 'Close track gaps')}
              </button>
              <button
                disabled={!chosen}
                onClick={() => {
                  setRange('clip')
                  setMore(false)
                }}
              >
                <SquareDashedMousePointer />
                {t('以选中片段设定区间', 'Set range to clip')}
              </button>
              <button
                disabled={!total}
                onClick={() => {
                  snapshot()
                  setMore(false)
                }}
              >
                <Camera />
                {t('保存当前画面', 'Save frame')}
              </button>
            </Popup>
          )}
        </div>
        <i />
        <Tool title={t('添加或移除标记 (M)', 'Add or remove marker (M)')} onClick={mark}>
          <BookmarkPlus />
        </Tool>
        <Tool title={t('标记与章节', 'Markers and chapters')} onClick={showMarkers}>
          <ListVideo />
        </Tool>
        <Tool
          title={t('设置入点 (I)', 'Set In (I)')}
          onClick={() => setRange('start')}
          aria-pressed={region?.start !== undefined && p.range?.start !== undefined}
        >
          <span className="brace">[</span>
        </Tool>
        <Tool
          title={t('设置出点 (O)', 'Set Out (O)')}
          onClick={() => setRange('end')}
          aria-pressed={region?.end !== undefined && p.range?.end !== undefined}
        >
          <span className="brace">]</span>
        </Tool>
        <Tool title={t('循环播放 (L)', 'Loop playback (L)')} onClick={toggleLoop} aria-pressed={loop}>
          <Repeat />
        </Tool>
        {p.range && (
          <button
            className="clear-range"
            title={t('清除入点和出点', 'Clear In and Out')}
            onClick={() => setRange('clear')}
          >
            {region ? +(region.end - region.start).toFixed(2) + ' s' : t('清除区间', 'Clear range')}
            <X />
          </button>
        )}
        <div className="grow" />
        {!!group.length && (
          <button
            className="clear-range"
            title={t('取消多选', 'Clear selection')}
            onClick={() => update({ group: [] })}
          >
            {t('已选', 'Selected')} {1 + group.length} <X />
          </button>
        )}
        <Tool
          title={t('磁吸对齐 (N)', 'Snapping (N)')}
          aria-pressed={snap}
          onClick={() => setSnap(!snap)}
        >
          <Magnet />
        </Tool>
        <i />
        <Tool title={t('缩小时间线', 'Zoom out')} onClick={() => setFactor(zoom / 1.3)}>
          <Minus />
        </Tool>
        <input
          type="range"
          min={-1}
          max={3}
          step={0.01}
          aria-label={t('时间线缩放', 'Timeline zoom')}
          value={Math.log2(zoom)}
          style={{ '--fill': (Math.log2(zoom) + 1) * 25 + '%' } as CSSProperties}
          onChange={(e) => setFactor(2 ** +e.target.value)}
        />
        <Tool title={t('放大时间线', 'Zoom in')} onClick={() => setFactor(zoom * 1.3)}>
          <Plus />
        </Tool>
        <Tool
          title={t('适配时间线', 'Fit timeline')}
          onClick={() => {
            setFactor(1)
            scroll.current!.scrollLeft = 0
          }}
        >
          <Maximize />
        </Tool>
      </header>
      <div
        className={'tracks ' + (blade ? 'blade' : '')}
        ref={scroll}
        onScroll={(e) => setScrollX(e.currentTarget.scrollLeft)}
      >
        <div className="track-content" style={{ width: 'calc(var(--gutter) + ' + width + 'px)' }}>
          <div className="track-row scale-row">
            <div className="track-label">
              <button className="add-track" onClick={() => setMenu(!menu)}>
                <Plus />
                {t('轨道', 'Track')}
                <ChevronDown />
              </button>
              {menu && (
                <Popup close={() => setMenu(false)}>
                  {(Object.keys(types) as TrackKind[]).map((k) => (
                    <button
                      key={k}
                      onClick={() => {
                        addTrack(k)
                        setMenu(false)
                      }}
                    >
                      {types[k].label()}
                    </button>
                  ))}
                  <button
                    onClick={() => {
                      commit({
                        tracks: p.tracks.filter(
                          (t, i) =>
                            t.locked ||
                            p.tracks.findLastIndex((l) => l.kind === t.kind) === i ||
                            p.clips.some((c) => c.track === t.id),
                        ),
                      })
                      setMenu(false)
                    }}
                  >
                    {t('清理多余空轨', 'Remove empty tracks')}
                  </button>
                </Popup>
              )}
            </div>
            <div className="ruler" ref={ruler} onPointerDown={scrub}>
              {region && (
                <div
                  className="range-highlight"
                  style={{ left: region.start * scale, width: (region.end - region.start) * scale }}
                />
              )}
              {ticks.map((n) => (
                <div key={n} className="tick" style={{ left: n * scale, width: scale * step }}>
                  <span>{rulerLabel(n)}</span>
                </div>
              ))}
              {p.markers.map((m) => (
                <button
                  className={p.markerLabels?.[m] ? 'marker named' : 'marker'}
                  key={m}
                  title={
                    (p.markerLabels?.[m] ? p.markerLabels[m] + ' · ' : '') +
                    timecode(m) +
                    ' · ' +
                    t('跳转到标记，双击删除', 'Jump to marker. Double-click to remove.')
                  }
                  style={{ left: m * scale }}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={() => seek(m)}
                  onDoubleClick={() => commit({ markers: p.markers.filter((n) => n !== m) })}
                />
              ))}
            </div>
          </div>
          {p.tracks.map((track) => (
            <div
              className={
                'track-row ' +
                track.kind +
                (track.hidden || (track.kind === 'audio' && track.muted) ? ' off' : '')
              }
              key={track.id}
            >
              <TrackLabel track={track} open={(e) => tools.open(e, track)} />
              <div
                data-track={track.id}
                className={'lane ' + (over === track.id ? 'over' : '')}
                onContextMenu={(e) => tools.open(e, track, offset(e.clientX))}
                onPointerDown={selectLane}
                onDragOver={(e) => {
                  e.preventDefault()
                  setOver(track.id)
                }}
                onDragLeave={() => setOver('')}
                onDrop={(e) => {
                  e.preventDefault()
                  setOver('')
                  if (e.dataTransfer.files.length) return void addFiles([...e.dataTransfer.files], true)
                  const asset = getAsset(e.dataTransfer.getData('asset'))
                  if (asset) {
                    if (track.kind !== (asset.kind === 'audio' ? 'audio' : 'visual'))
                      return tell(
                        t(
                          '请拖到相应的视频或音频轨道',
                          'Drop the clip on a matching video or audio track',
                        ),
                      )
                    addMedia(asset, Math.max(0, frame(offset(e.clientX))), track.id)
                  }
                }}
              >
                {clips
                  .filter((c) => c.track === track.id)
                  .map((c) => {
                    const a = p.assets.find((a) => a.id === c.asset)
                    return (
                      <div
                        key={c.id}
                        className={
                          'clip ' +
                          (chosen?.id === c.id || group.includes(c.id) ? 'selected ' : '') +
                          (temp?.id === c.id ? 'dragging' : '')
                        }
                        data-clip={c.id}
                        aria-label={a?.name ?? c.text}
                        role="button"
                        tabIndex={0}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            update({ selection: c.id })
                            seek(c.start)
                          }
                        }}
                        style={{ left: c.start * scale, width: Math.max(3, c.length * scale - 2) }}
                        onPointerDown={(e) => grab(e, c)}
                        onContextMenu={(e) => tools.open(e, track, offset(e.clientX), c)}
                      >
                        <ClipContent c={c} a={a} width={c.length * scale} />
                        {c.keyframes?.map((k) => (
                          <button
                            key={k.time}
                            className="key-point"
                            title={t('跳转关键帧 ', 'Jump to keyframe ') + timecode(c.start + k.time)}
                            style={{ left: Math.min(96, Math.max(4, (100 * k.time) / c.length)) + '%' }}
                            onPointerDown={(e) => e.stopPropagation()}
                            onClick={() => jumpKey(c, k.time)}
                          />
                        ))}
                        <div data-edge="left" />
                        <div data-edge="right" />
                      </div>
                    )
                  })}
                {track.kind === 'visual' &&
                  clips
                    .filter((c) => c.track === track.id && c.transition && previousClip(c, clips))
                    .map((c) => (
                      <button
                        key={c.id}
                        className="junction"
                        title={
                          t('编辑转场 · ', 'Edit transition · ') + transitionNames[c.transition!.type]
                        }
                        style={{ left: c.start * scale - 1 }}
                        onPointerDown={(e) => e.stopPropagation()}
                        onClick={() => {
                          update({ selection: c.id })
                          seek(c.start + transitionLength(c) / 2)
                          showTransitions()
                        }}
                      >
                        <svg viewBox="0 0 18 16">
                          <path fill="currentColor" d="M1 2 9 8 1 14ZM17 2 9 8 17 14Z" />
                        </svg>
                      </button>
                    ))}
              </div>
            </div>
          ))}
          <div className="marquee" ref={marquee} hidden aria-hidden="true" />
          <Head scale={scale} />
        </div>
      </div>
      <TimelineKeys snap={() => setSnap(!snap)} blade={setBlade} zoom={setFactor} value={zoom} />
      {tools.menu}
    </section>
  )
}

function TimelineKeys({
  snap,
  blade,
  zoom,
  value,
}: {
  snap: () => void
  blade: (b: boolean) => void
  zoom: (n: number) => void
  value: number
}) {
  useEffect(() => {
    function handle(e: KeyboardEvent) {
      if (e.ctrlKey || e.metaKey || e.altKey || shortcutsBlocked(e)) return
      if (e.code === 'Comma' || e.code === 'Period') {
        e.preventDefault()
        const { project, time } = current()
        const at = nextPoint(project, time, e.code === 'Comma' ? -1 : 1, e.shiftKey)
        if (at !== undefined) seek(at)
        else
          tell(
            e.shiftKey
              ? t('该方向已无标记', 'No more markers in this direction')
              : t('该方向已无剪辑点', 'No more edits in this direction'),
          )
        return
      }
      switch (e.key.toLowerCase()) {
        case 'n':
          snap()
          break
        case 'b':
          blade(true)
          break
        case 'v':
          blade(false)
          break
        case '=':
        case '+':
          zoom(value * 1.3)
          break
        case '-':
          zoom(value / 1.3)
          break
      }
    }
    window.addEventListener('keydown', handle)
    return () => window.removeEventListener('keydown', handle)
  })
  return null
}
export function shortcutsBlocked(e: KeyboardEvent) {
  return (
    !!document.querySelector('dialog[open]') ||
    current().exporting ||
    (e.target as Element)?.matches?.('input:not([type=range]),textarea,select,[contenteditable=true]') ||
    ((e.target as Element)?.matches?.('input[type=range]') &&
      ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key))
  )
}
