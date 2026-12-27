import { t } from './i18n'
import { useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent } from 'react'
import {
  Maximize,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
  Camera,
  Grid3x3,
} from 'lucide-react'
import { snapshot } from './actions'
import {
  boxExtents,
  clipBox,
  handleAngle,
  hitTestPoint,
  loadNaturalSize,
  naturalSize,
  rotateFromHandle,
  rotateVector,
  scaleFromCorner,
  snapPosition,
  visibleClips,
  type ClipBox,
  type Corner,
  type Guides,
  type Point,
} from './gizmo'
import './gizmo.css'
import { beginEdit, commit, current, finishEdit, patch, seek, tell, update, useEditor } from './editor'
import { clamp, dimensions, duration, end, ratios, timecode, type Clip, type Ratio } from './model'
import { attach, pause, playPause, textBounds } from './player'
import { Tool, Select } from './ui'
import { addFiles } from './Library'
import { TimeJump } from './TimeJump'

function skip(next: boolean) {
  const { project, time } = current()
  const points = [
    0,
    ...project.clips
      .filter((c) => project.tracks.some((t) => t.id === c.track && t.kind === 'visual'))
      .flatMap((c) => [c.start, end(c)]),
    ...project.markers,
    duration(project),
  ]
  seek(
    next
      ? Math.min(...points.filter((t) => t > time + 0.01), duration(project))
      : Math.max(...points.filter((t) => t < time - 0.01), 0),
  )
}

type Layer = { clip: Clip; box: ClipBox }
type Handle = Corner | 'rotate'
type Feedback = { guides?: Guides; label?: string }

function useLayers(w: number, h: number) {
  const project = useEditor((s) => s.project)
  const time = useEditor((s) => (s.playing || s.exporting ? null : s.time))
  const visible = useMemo(() => (time === null ? [] : visibleClips(project, time)), [project, time])
  const [, refresh] = useReducer((n) => n + 1, 0)
  useLayoutEffect(() => {
    document.fonts.addEventListener('loadingdone', refresh)
    return () => document.fonts.removeEventListener('loadingdone', refresh)
  }, [])

  const layers: Layer[] = []
  const pending: string[] = []
  for (const { clip, local, asset } of visible) {
    const text = textBounds.get(clip.id)
    if (!clip.asset && !text) {
      pending.push(clip.id)
      continue
    }
    const box = clipBox(clip, w, h, local, asset && naturalSize(asset), text)
    if (box.w > 0 && box.h > 0) layers.push({ clip, box })
  }
  useLayoutEffect(() => {
    let cancelled = false
    for (const { asset } of visible) {
      if (asset)
        loadNaturalSize(asset)?.then(() => {
          if (!cancelled) refresh()
        })
    }
    // The player clears textBounds during a seek, then paints asynchronously
    // once all sources are ready. Wait only for missing measurements.
    let timer: number
    let delay = 16
    function check() {
      if (pending.some((id) => textBounds.has(id))) refresh()
      else {
        timer = window.setTimeout(check, delay)
        delay = Math.min(500, delay * 2)
      }
    }
    if (pending.length) check()
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [visible])
  return layers
}

const corners = ['nw', 'ne', 'sw', 'se'] as const
const percent = (n: number) => n * 100 + '%'

function Gizmo({
  layer,
  feedback,
  start,
}: {
  layer: Layer
  feedback: Feedback
  start: (e: PointerEvent, layer: Layer, handle: Handle) => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [{ width, height }, measure] = useState({ width: 0, height: 0 })
  useLayoutEffect(() => {
    const el = ref.current!
    const observer = new ResizeObserver(([entry]) => measure(entry.contentRect))
    measure(el.getBoundingClientRect())
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  const { box, clip } = layer
  const { cx, cy, w, h, rotation } = box
  // Keep controls in reach even when a cover crop or a zoom extends off stage.
  function anchor(x: number, y: number) {
    const v = rotateVector(x, y, rotation)
    return {
      left: clamp(cx * width + v.x, 6, width - 6),
      top: clamp(cy * height + v.y, 6, height - 6),
    }
  }
  // Leave a draggable center on small stickers, even with touch-sized controls.
  const cornerX = Math.max(18, (w * width) / 2)
  const cornerY = Math.max(18, (h * height) / 2)
  const stem = anchor(0, (-h * height) / 2)
  const tip = rotateVector(0, -26, rotation)
  const inward =
    stem.left + tip.x < 10 ||
    stem.left + tip.x > width - 10 ||
    stem.top + tip.y < 10 ||
    stem.top + tip.y > height - 10
  const labels = {
    nw: t('从左上角缩放', 'Resize from top left'),
    ne: t('从右上角缩放', 'Resize from top right'),
    sw: t('从左下角缩放', 'Resize from bottom left'),
    se: t('从右下角缩放', 'Resize from bottom right'),
    rotate: t('旋转（按住 Shift 吸附到 15°）', 'Rotate (hold Shift for 15° steps)'),
  }
  function handleProps(handle: Handle) {
    const rotate = handle === 'rotate'
    return {
      className: 'gizmo-handle ' + handle,
      'aria-label': labels[handle],
      title: labels[handle],
      role: 'slider',
      'aria-valuemin': rotate ? -360 : 1,
      'aria-valuemax': rotate ? 360 : 300,
      'aria-valuenow': rotate ? rotation : clip.scale,
      onPointerDown: (e: PointerEvent) => start(e, layer, handle),
      onKeyDown(e: ReactKeyboardEvent) {
        if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return
        e.preventDefault()
        e.stopPropagation()
        const step = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : -1
        if (rotate) patch({ rotation: clamp(rotation + step * (e.shiftKey ? 15 : 1), -360, 360) })
        else patch({ scale: clamp(clip.scale + step * (e.shiftKey ? 10 : 1), 1, 300) })
      },
    }
  }
  return (
    <div className="preview-gizmo" ref={ref}>
      <div
        className="gizmo-box"
        style={{
          left: percent(cx - w / 2),
          top: percent(cy - h / 2),
          width: percent(w),
          height: percent(h),
          transform: 'rotate(' + rotation + 'deg)',
        }}
      />
      {feedback.guides?.x?.map((x) => (
        <i key={x} className="gizmo-x" style={{ left: percent(x) }} />
      ))}
      {feedback.guides?.y?.map((y) => (
        <i key={y} className="gizmo-y" style={{ top: percent(y) }} />
      ))}
      {corners.map((corner) => {
        const west = corner[1] === 'w',
          north = corner[0] === 'n'
        const axis = (Math.round(rotation / 45) + (west === north ? 1 : 3) + 8) % 4
        return (
          <button
            key={corner}
            {...handleProps(corner)}
            style={{
              ...anchor(west ? -cornerX : cornerX, north ? -cornerY : cornerY),
              cursor: ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize'][axis],
            }}
          />
        )
      })}
      <div
        className="gizmo-stem"
        style={{ ...stem, transform: 'rotate(' + (rotation + (inward ? 180 : 0)) + 'deg)' }}
      >
        <button {...handleProps('rotate')} />
      </div>
      {feedback.label && <output className="gizmo-readout">{feedback.label}</output>}
    </div>
  )
}

function Clock() {
  const [jump, setJump] = useState(false)
  const seconds = useEditor((s) => s.time),
    length = useEditor((s) => duration(s.project))
  return (
    <div className="time">
      <button
        title={t('跳转到时间', 'Go to time')}
        onClick={() => {
          pause()
          setJump(true)
        }}
      >
        <strong>{timecode(seconds)}</strong>
      </button>
      <span>/</span>
      {timecode(length)}
      {jump && <TimeJump close={() => setJump(false)} />}
    </div>
  )
}

type Drag = {
  id: string
  time: number
  pointerId: number
  move: (e: PointerEvent) => void
  stop: () => void
}

function Preview({ ratio, guides }: { ratio: Ratio; guides: boolean }) {
  const [w, h] = dimensions(ratio)
  const view = useRef<HTMLCanvasElement>(null)
  const drag = useRef<Drag | null>(null)
  const [feedback, show] = useState<Feedback>({})
  useLayoutEffect(() => attach(view.current!), [])
  const layers = useLayers(w, h)
  const selection = useEditor((s) => s.selection)
  const selected = layers.find(({ clip }) => clip.id === selection)
  useLayoutEffect(() => {
    const active = drag.current
    if (active && (active.id !== selected?.clip.id || active.time !== current().time)) active.stop()
  })
  useLayoutEffect(() => () => drag.current?.stop(), [])

  function hit(e: PointerEvent) {
    const rect = view.current!.getBoundingClientRect()
    const x = (e.clientX - rect.left) / rect.width
    const y = (e.clientY - rect.top) / rect.height
    return hitTestPoint({ x, y }, layers, w / h)
  }

  function startDrag(e: PointerEvent, layer?: Layer, handle?: Handle) {
    if (e.button !== 0 || !e.isPrimary || drag.current || current().exporting) return
    if (current().playing) return pause()
    if (!layer) return update({ selection: '', group: [] })
    const { clip, box } = layer
    update({ selection: clip.id, group: [] })
    const canvas = view.current!
    const rect = canvas.getBoundingClientRect()
    const factor = 1280 / rect.width
    const center = { x: rect.left + box.cx * rect.width, y: rect.top + box.cy * rect.height }
    const origin = { x: e.clientX, y: e.clientY }
    const angleOffset = handleAngle(center, origin) - clip.rotation
    const extent = boxExtents(box, w, h)
    const startX = (box.cx - 0.5) * 1280
    const startY = ((box.cy - 0.5) * 1280 * h) / w
    const { pointerId } = e
    let moved = false
    let pointer: Point = origin
    let previous = clip
    function change(props: Partial<Clip>) {
      const next = { ...previous, ...props }
      if (
        next.x === previous.x &&
        next.y === previous.y &&
        next.scale === previous.scale &&
        next.rotation === previous.rotation
      )
        return
      previous = next
      patch(props)
    }
    function apply({ altKey, shiftKey }: { altKey: boolean; shiftKey: boolean }) {
      const dx = pointer.x - origin.x,
        dy = pointer.y - origin.y
      if (!moved) {
        if (Math.hypot(dx, dy) < (handle ? 1 : 4)) return
        beginEdit()
        moved = true
      }
      if (handle === 'rotate') {
        const rotation = rotateFromHandle(center, pointer, angleOffset, shiftKey)
        change({ rotation })
        show({ label: Math.round(rotation) + '°' })
      } else if (handle) {
        const delta = { x: (dx * w) / rect.width, y: (dy * h) / rect.height }
        const scale = scaleFromCorner(
          { scale: clip.scale, rotation: clip.rotation, box },
          handle,
          delta,
          w,
          h,
        )
        change({ scale })
        show({ label: Math.round(scale) + '%' })
      } else {
        // Snap the painted center, then remove any pan or text entrance offset.
        const snap = snapPosition(
          startX + dx * factor,
          startY + dy * factor,
          w,
          h,
          extent.w,
          extent.h,
          6 * factor,
          altKey,
        )
        change({
          x: clamp(clip.x + (snap.x - startX), -2500, 2500),
          y: clamp(clip.y + (snap.y - startY), -3000, 3000),
        })
        show({ guides: snap.guides })
      }
    }
    function modifier(e: KeyboardEvent) {
      if (
        moved &&
        !e.repeat &&
        ((!handle && e.key === 'Alt') || (handle === 'rotate' && e.key === 'Shift'))
      )
        apply(e)
    }
    function stop() {
      drag.current = null
      window.removeEventListener('keydown', modifier)
      window.removeEventListener('keyup', modifier)
      window.removeEventListener('blur', stop)
      if (canvas.hasPointerCapture(pointerId)) canvas.releasePointerCapture(pointerId)
      canvas.style.cursor = ''
      if (moved) finishEdit()
      show({})
    }
    // Capture on the stable canvas even if a rotating handle moves or disappears.
    canvas.setPointerCapture(pointerId)
    canvas.style.cursor =
      handle === 'rotate' ? 'grabbing' : handle ? (e.currentTarget as HTMLElement).style.cursor : 'move'
    drag.current = {
      pointerId,
      id: clip.id,
      time: current().time,
      stop,
      move(event) {
        pointer = { x: event.clientX, y: event.clientY }
        apply(event)
      },
    }
    window.addEventListener('keydown', modifier)
    window.addEventListener('keyup', modifier)
    window.addEventListener('blur', stop)
  }
  function finish(e: PointerEvent) {
    if (drag.current?.pointerId === e.pointerId) drag.current.stop()
  }
  return (
    <div
      className="preview-surface"
      style={{ width: 'min(100cqw, ' + (100 * w) / h + 'cqh)', aspectRatio: w + '/' + h }}
    >
      <canvas
        aria-label={t('视频预览', 'Video preview')}
        ref={view}
        onPointerDown={(e) => startDrag(e, hit(e))}
        onPointerMove={(e) => {
          if (!drag.current) e.currentTarget.style.cursor = hit(e) ? 'move' : 'pointer'
          else if (drag.current.pointerId === e.pointerId) drag.current.move(e)
        }}
        onPointerUp={finish}
        onPointerCancel={finish}
        onLostPointerCapture={finish}
      />
      {guides && <div className="guides" />}
      {selected && <Gizmo layer={selected} feedback={feedback} start={startDrag} />}
    </div>
  )
}

export function Monitor() {
  const [guides, setGuides] = useState(false)
  const player = useRef<HTMLDivElement>(null)
  const empty = useEditor((s) => !s.project.clips.length)
  const playing = useEditor((s) => s.playing),
    muted = useEditor((s) => s.muted)
  const ratio = useEditor((s) => s.project.ratio)
  async function full() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen()
      else await player.current?.requestFullscreen()
    } catch {
      tell(t('当前浏览器不支持全屏预览', 'This browser does not support full-screen preview'))
    }
  }
  return (
    <main
      ref={player}
      className="monitor"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault()
        addFiles([...e.dataTransfer.files], true)
      }}
    >
      <div className="stage">
        <Preview ratio={ratio} guides={guides} />
        {empty && (
          <div className="empty-preview">
            {t('拖入视频或图片，开始剪辑', 'Drop a video or image here to start editing')}
          </div>
        )}
      </div>
      <div className="transport">
        <Clock />
        <div className="playback">
          <Tool title={t('上一个剪辑点', 'Previous edit')} onClick={() => skip(false)}>
            <SkipBack fill="currentColor" />
          </Tool>
          <Tool
            title={playing ? t('暂停 (空格)', 'Pause (Space)') : t('播放 (空格)', 'Play (Space)')}
            onClick={playPause}
          >
            {playing ? <Pause fill="currentColor" /> : <Play fill="currentColor" />}
          </Tool>
          <Tool title={t('下一个剪辑点', 'Next edit')} onClick={() => skip(true)}>
            <SkipForward fill="currentColor" />
          </Tool>
        </div>
        <div className="monitor-tools">
          <Tool
            title={t('构图辅助线', 'Composition guides')}
            aria-pressed={guides}
            onClick={() => setGuides(!guides)}
          >
            <Grid3x3 />
          </Tool>
          <Tool
            title={t('保存当前画面为 PNG (Shift+P)', 'Save current frame as PNG (Shift+P)')}
            onClick={snapshot}
            disabled={empty}
          >
            <Camera />
          </Tool>
          <Tool
            title={muted ? t('打开预览声音', 'Unmute preview') : t('预览静音', 'Mute preview')}
            onClick={() => update({ muted: !muted })}
          >
            {muted ? <VolumeX /> : <Volume2 />}
          </Tool>
          <Select
            aria-label={t('画面比例', 'Aspect ratio')}
            value={ratio}
            onChange={(e) => commit({ ratio: e.target.value as Ratio })}
          >
            {ratios.map((r) => (
              <option key={r}>{r}</option>
            ))}
          </Select>
          <Tool title={t('全屏预览', 'Full-screen preview')} onClick={full}>
            <Maximize />
          </Tool>
        </div>
      </div>
    </main>
  )
}
